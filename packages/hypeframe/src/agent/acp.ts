// One agent process spoken to over ACP v1: JSON-RPC 2.0, one JSON object per line on stdin/stdout (stderr is kept for
// diagnostics only). The engine is the client: it answers the agent's requests (permissions, files) through onRequest.
import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import { VERSION } from '../config/version.js';
import { onPath } from '../util/which.js';
import { restoreExecBits } from './execbits.js';
import { linuxCommand, shQuote } from './linux.js';
import type { InstalledAgent } from './store.js';

export interface AuthMethod {
  id: string;
  name?: string;
  description?: string;
  type?: string;
  args?: string[];
  env?: Record<string, string>;
  varName?: string;
}
export interface InitResult {
  protocolVersion: number;
  /** `auth.logout` present (ACP v1, stable since 2026-05): the agent signs out with the `logout` method */
  agentCapabilities?: { loadSession?: boolean; promptCapabilities?: Record<string, unknown>; mcpCapabilities?: Record<string, unknown>; auth?: { logout?: unknown } };
  authMethods?: AuthMethod[];
  agentInfo?: { name?: string; title?: string; version?: string };
  [k: string]: unknown;
}

export class RpcError extends Error {
  constructor(
    public code: number,
    message: string,
    public data?: unknown,
  ) {
    super(message);
  }
}

type Pending = { ok: (v: any) => void; fail: (e: Error) => void };

/**
 * How to start an agent: as it is, or (launch.linux, Android) inside the Linux mini, where its variables go through
 * env(1) because proot-distro starts commands with a clean environment. `extraArgs` follow the agent's own arguments.
 */
export function agentSpawn(agent: InstalledAgent, env: Record<string, string> = {}, extraArgs: string[] = [], opts: { pty?: boolean } = {}): [string, string[], Record<string, string | undefined>] {
  // folders unpacked by engines up to 0.14.0 lost the executable flag of helper programs (execbits.ts)
  restoreExecBits(agent.launch.cmd);
  const all = [...agent.launch.args, ...extraArgs];
  // `pty`: a terminal for programs that only ask in a terminal (Antigravity's login), with pipes on our side: util-linux
  // `script` (in every Ubuntu/Debian, so always in the Linux mini) gives the program a terminal 400 columns wide, so a
  // long sign-in link is never broken into lines. Windows has no such tool, and macOS's BSD `script` needs a real
  // terminal on its own input (it stalls on a pipe, seen in CI): pipes as they are there.
  const inTerminal = (cmd: string) => `stty cols 400 rows 50 2>/dev/null; exec ${[cmd, ...all].map(shQuote).join(' ')}`;
  if (agent.launch.linux) {
    const [cmd, args] = opts.pty ? linuxCommand('/usr/bin/script', ['-qfec', inTerminal(agent.launch.cmd), '/dev/null'], { ...agent.launch.env, ...env }) : linuxCommand(agent.launch.cmd, all, { ...agent.launch.env, ...env });
    return [cmd, args, { ...process.env }];
  }
  const childEnv = { ...process.env, ...agent.launch.env, ...env };
  if (opts.pty && process.platform === 'linux' && onPath('script')) return ['script', ['-qfec', inTerminal(agent.launch.cmd), '/dev/null'], childEnv];
  return [agent.launch.cmd, all, childEnv];
}

export class AcpProcess extends EventEmitter {
  private child?: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, Pending>();
  private stderrTail = '';
  /** Requests from the agent to the client. Throw RpcError to answer with an error. */
  onRequest: (method: string, params: any) => Promise<unknown> = async (method) => {
    throw new RpcError(-32601, `Method not found: ${method}`);
  };
  /** Notifications from the agent (session/update). */
  onNotification: (method: string, params: any) => void = () => undefined;

  get alive() {
    return !!this.child && this.child.exitCode === null && !this.child.killed;
  }
  get stderr() {
    return this.stderrTail;
  }

  /** `timeoutMs`: initialize must answer within this time (a first npx run downloads the agent, so it is generous). */
  async start(agent: InstalledAgent, cwd: string, env: Record<string, string> = {}, timeoutMs = 180_000): Promise<InitResult> {
    const [cmd, args, childEnv] = agentSpawn(agent, env);
    const child = spawn(cmd, args, { cwd, env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    child.stderr?.on('data', (d) => {
      this.stderrTail = (this.stderrTail + d).slice(-4096);
      this.emit('stderr', String(d));
    });
    // an agent that exits at once closes its stdin: writing to it then fails with EPIPE, which must end this process
    // object (its requests fail via 'exit'), never the whole engine as an uncaught error
    child.stdin?.on('error', () => undefined);
    readline.createInterface({ input: child.stdout! }).on('line', (line) => this.receive(line));
    child.on('error', (e) => this.finish(e));
    child.on('exit', (code) => this.finish(null, code));
    return this.request<InitResult>(
      'initialize',
      {
        protocolVersion: 1,
        clientCapabilities: { auth: { terminal: true }, fs: { readTextFile: true, writeTextFile: true }, terminal: false },
        clientInfo: { name: 'hypeframe', title: 'HypeFrame', version: VERSION },
      },
      timeoutMs,
    );
  }

  private exited = false;
  private finish(err: Error | null, code: number | null = null) {
    if (this.exited) return;
    this.exited = true;
    const e = err ?? new Error(`Agent stopped (exit ${code})`);
    for (const p of this.pending.values()) p.fail(e);
    this.pending.clear();
    this.emit('exit', err ? -1 : code);
  }

  private send(m: Record<string, unknown>) {
    if (this.child?.stdin?.writable) this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
  }

  /** `timeoutMs`: fail with "<method> took longer than N s" when the agent does not answer in time (a stuck agent). */
  request<T = any>(method: string, params: unknown, timeoutMs?: number): Promise<T> {
    if (this.exited) return Promise.reject(new Error('Agent stopped'));
    const id = this.nextId++;
    return new Promise<T>((ok, fail) => {
      let timer: NodeJS.Timeout | undefined;
      const done = <V>(f: (v: V) => void) => (v: V) => (clearTimeout(timer), f(v));
      this.pending.set(id, { ok: done(ok), fail: done(fail) });
      if (timeoutMs)
        timer = setTimeout(() => {
          if (!this.pending.delete(id)) return;
          fail(new Error(`${method} took longer than ${Math.round(timeoutMs / 1000)} s`));
        }, timeoutMs);
      this.send({ id, method, params });
    });
  }

  notify(method: string, params: unknown) {
    this.send({ method, params });
  }

  private receive(line: string) {
    let m: any;
    try {
      m = JSON.parse(line);
    } catch {
      return; // agents may print stray lines; only JSON-RPC counts
    }
    if (!m || typeof m !== 'object') return;
    if (m.method === undefined && m.id !== undefined) {
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.error) p.fail(new RpcError(Number(m.error.code) || -32000, String(m.error.message || 'error'), m.error.data));
      else p.ok(m.result);
      return;
    }
    if (typeof m.method !== 'string') return;
    if (m.id === undefined || m.id === null) return this.onNotification(m.method, m.params);
    this.onRequest(m.method, m.params).then(
      (result) => this.send({ id: m.id, result: result ?? null }),
      (e: unknown) => this.send({ id: m.id, error: { code: e instanceof RpcError ? e.code : -32603, message: e instanceof Error ? e.message : String(e) } }),
    );
  }

  /** Stop the agent and wait until it has exited (at most 3 s), so its folder can be removed. */
  stop(): Promise<void> {
    if (!this.child || this.exited) return Promise.resolve();
    return new Promise<void>((ok) => {
      const t = setTimeout(ok, 3000);
      this.once('exit', () => (clearTimeout(t), ok()));
      // Windows: an npx agent is a tree (node -> npm -> agent); kill() would only stop the top process
      const pid = this.child?.pid;
      if (process.platform === 'win32' && pid) {
        const k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
        k.on('error', () => this.child?.kill());
      } else this.child?.kill();
    });
  }
}
