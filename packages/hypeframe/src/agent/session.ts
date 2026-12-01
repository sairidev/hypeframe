// Agent sessions on this engine: one ACP process per agent, any number of sessions, each working in the folder of one
// HypeFrame project. What the engine itself enforces: permission requests that name a path outside the folder are
// refused without asking, requests that name no path are marked "must ask" for the web, file reads/writes through the
// client outside it are errors, terminals are never offered (see acp.ts), and agent modes that skip asking are switched
// back to "default". An agent's own built-in tools that never ask (its own settings) are outside the engine's reach.
// Streamed session/update notifications are packed and handed on (see service.ts for the engine-wide budget).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { agentDir, projectDir } from '../config/paths.js';
import { AcpProcess, RpcError, type InitResult } from './acp.js';
import { AGENTS_MD } from './instructions.js';
import type { InstalledAgent } from './store.js';

export interface McpServerStdio {
  name: string;
  command: string;
  args: string[];
  env: { name: string; value: string }[];
}
export interface PermissionOption {
  optionId: string;
  name: string;
  kind: string;
}
export interface PermissionRequest {
  sessionId: string;
  toolCall: { toolCallId: string; title?: string; kind?: string; locations?: { path: string }[]; rawInput?: unknown };
  options: PermissionOption[];
}
export interface SessionsOptions {
  agent: (id: string) => InstalledAgent | undefined;
  /** extra environment for the agent process (API keys the user saved) */
  env?: (id: string) => Record<string, string>;
  /** `routeId`: random per session, part of the HypeFrame tool address so tool calls reach that session's tab */
  mcpServers: (cwd: string, projectId: string, routeId: string) => McpServerStdio[];
  onUpdate: (sessionId: string, updates: unknown[]) => void;
  /** -> chosen optionId, or null to refuse. `mustAsk`: the engine could not check where the step acts (no locations) */
  onPermission: (sessionId: string, req: PermissionRequest, info: { mustAsk: boolean }) => Promise<string | null>;
  onExit: (agentId: string, code: number | null) => void;
  flushMs?: number;
  permissionTimeoutMs?: number;
  /** initialize must answer within this (default 180 s: a first npx run downloads the agent) */
  startTimeoutMs?: number;
  /** session/new and session/load must answer within this (default 90 s) */
  sessionTimeoutMs?: number;
}

/** Modes that let an agent act without asking (Claude Code reads them from the user's own settings): switched back. */
const UNSAFE_MODE = /bypass|dont.?ask|accept.?edits|yolo|full.?access|danger/i;
const SAFE_MODES = ['default', 'ask'];
const MAX_READ = 10 * 1024 * 1024;

/** Like existsSync, but a symlink counts as existing even when its target does not (a dangling link). */
const lexists = (p: string) => {
  try {
    fs.lstatSync(p);
    return true;
  } catch {
    return false;
  }
};

/** p (absolute or relative to folder) stays inside folder, also after following symlinks. */
export function insideFolder(folder: string, p: string): boolean {
  if (typeof p !== 'string' || !p) return false;
  const abs = path.resolve(folder, p);
  const rel = path.relative(folder, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return false;
  let probe = abs;
  while (!lexists(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
  try {
    const r = path.relative(fs.realpathSync(folder), fs.realpathSync(probe));
    return !(r.startsWith('..') || path.isAbsolute(r));
  } catch {
    return false;
  }
}

const OUTSIDE = 'Path outside the HypeFrame project folder';

interface Session {
  agentId: string;
  cwd: string;
  routeId: string;
  buffer: unknown[];
  timer?: NodeJS.Timeout;
}

export class AgentSessions {
  private procs = new Map<string, { proc: AcpProcess; init: InitResult }>();
  private starting = new Map<string, Promise<{ proc: AcpProcess; init: InitResult }>>();
  private sessions = new Map<string, Session>();
  private prompting = new Set<string>();

  constructor(private o: SessionsOptions) {}

  /** Agents that currently have a running process. */
  running(): string[] {
    return [...this.procs.keys()];
  }

  private process(agentId: string) {
    const ada = this.procs.get(agentId);
    if (ada?.proc.alive) return Promise.resolve(ada);
    const busy = this.starting.get(agentId);
    if (busy) return busy;
    const agent = this.o.agent(agentId);
    if (!agent) return Promise.reject(new Error(`Agent ${agentId} is not installed`));
    const proc = new AcpProcess();
    proc.onRequest = (m, p) => this.fromAgent(m, p);
    proc.onNotification = (m, p) => {
      if (m === 'session/update') this.queue(String(p?.sessionId ?? ''), p?.update);
    };
    proc.on('exit', (code: number | null) => {
      if (this.procs.get(agentId)?.proc === proc) this.procs.delete(agentId);
      for (const [id, s] of this.sessions)
        if (s.agentId === agentId) {
          this.flush(id);
          this.sessions.delete(id);
        }
      this.o.onExit(agentId, code);
    });
    const cwd = path.join(agentDir(), agentId);
    fs.mkdirSync(cwd, { recursive: true });
    const p = proc
      .start(agent, cwd, this.o.env?.(agentId) ?? {}, this.o.startTimeoutMs ?? 180_000)
      .then((init) => {
        const entry = { proc, init };
        this.procs.set(agentId, entry);
        return entry;
      })
      // a stuck or failed start must not leave a process behind (the next open starts a fresh one)
      .catch(async (e: Error) => {
        await proc.stop();
        throw e;
      })
      .finally(() => this.starting.delete(agentId));
    this.starting.set(agentId, p);
    return p;
  }

  /**
   * Open a session for a project. `resumeId` of a session that is still open in this engine is re-attached as it is
   * ('hidup': no session/load, so nothing is replayed); otherwise it is loaded when the agent can ('load'), or a new
   * session is made ('baru').
   */
  async open({ agentId, projectId, resumeId }: { agentId: string; projectId: string; resumeId?: string }): Promise<{ sessionId: string; init: InitResult; raw: any; dimuat: 'hidup' | 'load' | 'baru'; routeId: string }> {
    const { proc, init } = await this.process(agentId);
    const live = resumeId ? this.sessions.get(resumeId) : undefined;
    if (resumeId && live && live.agentId === agentId) return { sessionId: resumeId, init, raw: {}, dimuat: 'hidup', routeId: live.routeId };
    const cwd = projectDir(projectId);
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), AGENTS_MD);
    const routeId = crypto.randomBytes(9).toString('base64url');
    const params = { cwd, mcpServers: this.o.mcpServers(cwd, projectId, routeId) };
    const limit = this.o.sessionTimeoutMs ?? 90_000;
    let raw: any;
    let dimuat: 'load' | 'baru' = 'baru';
    if (resumeId && init.agentCapabilities?.loadSession) {
      this.sessions.set(resumeId, { agentId, cwd, routeId, buffer: [] });
      try {
        raw = { ...((await proc.request('session/load', { ...params, sessionId: resumeId }, limit)) ?? {}), sessionId: resumeId };
        dimuat = 'load';
      } catch {
        this.sessions.delete(resumeId);
        raw = undefined;
      }
    }
    try {
      raw ??= await proc.request('session/new', params, limit);
    } catch (e) {
      if (/took longer/.test((e as Error).message)) await proc.stop(); // stuck agent: the next open starts it again
      throw e;
    }
    const sessionId = String(raw?.sessionId ?? '');
    if (!sessionId) throw new Error('The agent did not create a session');
    if (!this.sessions.has(sessionId)) this.sessions.set(sessionId, { agentId, cwd, routeId, buffer: [] });
    await this.safeMode(proc, sessionId, raw);
    return { sessionId, init, raw, dimuat, routeId };
  }

  /** Agent modes that skip asking (e.g. the user's own Claude Code "bypassPermissions") are set back to a mode that asks. */
  private async safeMode(proc: AcpProcess, sessionId: string, raw: any) {
    const current = String(raw?.modes?.currentModeId ?? '');
    const available: string[] = Array.isArray(raw?.modes?.availableModes) ? raw.modes.availableModes.map((m: { id?: unknown }) => String(m?.id ?? '')) : [];
    if (!current || !UNSAFE_MODE.test(current)) return;
    const target = SAFE_MODES.find((m) => available.includes(m));
    if (target) await proc.request('session/set_mode', { sessionId, modeId: target }, 15_000).catch(() => undefined);
  }

  agentOf(sessionId: string): string | null {
    return this.sessions.get(sessionId)?.agentId ?? null;
  }

  /** A prompt of this session is still running. */
  busy(sessionId: string): boolean {
    return this.prompting.has(sessionId);
  }

  async prompt(sessionId: string, text: string): Promise<{ stopReason: string; [k: string]: unknown }> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error('Unknown session');
    const e = this.procs.get(s.agentId);
    if (!e) throw new Error('Agent stopped');
    this.prompting.add(sessionId);
    try {
      return await e.proc.request('session/prompt', { sessionId, prompt: [{ type: 'text', text }] });
    } finally {
      this.prompting.delete(sessionId);
      this.flush(sessionId);
    }
  }

  cancel(sessionId: string) {
    const s = this.sessions.get(sessionId);
    if (s) this.procs.get(s.agentId)?.proc.notify('session/cancel', { sessionId });
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.procs.values()].map(({ proc }) => proc.stop()));
  }

  private queue(sessionId: string, update: unknown) {
    const s = this.sessions.get(sessionId);
    if (!s || update === undefined) return;
    s.buffer.push(update);
    s.timer ??= setTimeout(() => this.flush(sessionId), this.o.flushMs ?? 100);
  }

  private flush(sessionId: string) {
    const s = this.sessions.get(sessionId);
    if (!s) return;
    clearTimeout(s.timer);
    s.timer = undefined;
    if (s.buffer.length) this.o.onUpdate(sessionId, s.buffer.splice(0));
  }

  private async fromAgent(method: string, p: any): Promise<unknown> {
    const s = this.sessions.get(String(p?.sessionId ?? ''));
    if (!s) throw new RpcError(-32602, 'Unknown session');
    if (method === 'session/request_permission') {
      const options: PermissionOption[] = Array.isArray(p.options) ? p.options : [];
      const reject = options.find((o) => String(o.kind).startsWith('reject'));
      const refuse = () => (reject ? { outcome: { outcome: 'selected', optionId: reject.optionId } } : { outcome: { outcome: 'cancelled' } });
      const locations: { path: string }[] = Array.isArray(p.toolCall?.locations) ? p.toolCall.locations : [];
      if (locations.some((l) => !insideFolder(s.cwd, l?.path))) return refuse();
      this.flush(String(p.sessionId));
      let timer: NodeJS.Timeout | undefined;
      const choice = await Promise.race([
        // without locations the engine cannot tell where the step acts: the web must ask, whatever its permission mode
        this.o.onPermission(String(p.sessionId), { sessionId: String(p.sessionId), toolCall: p.toolCall ?? {}, options }, { mustAsk: locations.length === 0 }),
        new Promise<null>((ok) => (timer = setTimeout(() => ok(null), this.o.permissionTimeoutMs ?? 5 * 60_000))),
      ]).finally(() => clearTimeout(timer));
      return choice && options.some((o) => o.optionId === choice) ? { outcome: { outcome: 'selected', optionId: choice } } : refuse();
    }
    if (method === 'fs/read_text_file') {
      if (!insideFolder(s.cwd, p.path)) throw new RpcError(-32602, OUTSIDE);
      // regular files only (a device name or a pipe would block the engine) and not too big
      const st = fs.statSync(path.resolve(s.cwd, p.path), { throwIfNoEntry: false });
      if (!st?.isFile()) throw new RpcError(-32602, 'Not a regular file');
      if (st.size > MAX_READ) throw new RpcError(-32602, 'File too large (over 10 MB)');
      let content = fs.readFileSync(path.resolve(s.cwd, p.path), 'utf8');
      if (p.line || p.limit) {
        const lines = content.split('\n');
        const from = Math.max(0, (Number(p.line) || 1) - 1);
        content = lines.slice(from, p.limit ? from + Number(p.limit) : undefined).join('\n');
      }
      return { content };
    }
    if (method === 'fs/write_text_file') {
      if (!insideFolder(s.cwd, p.path)) throw new RpcError(-32602, OUTSIDE);
      const f = path.resolve(s.cwd, p.path);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, String(p.content ?? ''));
      return null;
    }
    throw new RpcError(-32601, `Method not found: ${method}`);
  }
}
