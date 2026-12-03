// Agent sessions on this engine: one ACP process per agent, any number of sessions, each working in the folder of one
// HypeFrame project. What the engine itself enforces: permission requests that name a path outside the folder are
// refused without asking, requests that name no path are marked "must ask" for the web, file reads/writes through the
// client outside it are errors, terminals are never offered (see acp.ts), and agent modes that skip asking are switched
// back to "default". An agent's own built-in tools that never ask (its own settings) are outside the engine's reach.
// Streamed session/update notifications are packed and handed on (see service.ts for the engine-wide budget).
// Session ids given out are "<agentId>/<agent's own id>", so two agents that pick the same id never share a chat.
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
  mcpServers: (cwd: string, projectId: string, routeId: string, agent?: InstalledAgent) => McpServerStdio[];
  /** `replay`: the agent is replaying an old chat (session/load), not saying something new */
  onUpdate: (sessionId: string, updates: unknown[], info?: { replay: boolean }) => void;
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

/** Modes that let an agent act without asking (an agent can read them from the user's own settings): switched back,
 *  never offered to the web and never accepted from it. */
const UNSAFE_MODE = /bypass|dont.?ask|accept.?edits|yolo|full.?access|danger/i;
const SAFE_MODES = ['default', 'ask'];
const MAX_READ = 10 * 1024 * 1024;
/** model/mode lists bigger than this are not sent to the web (the relay message limit) */
const MAX_OPTIONS = 48 * 1024;

type ConfigOption = { id?: unknown; category?: unknown; currentValue?: unknown; options?: { value?: unknown }[]; [k: string]: unknown };
const isModeOption = (c: ConfigOption | undefined) => !!c && (c.category === 'mode' || /mode/i.test(String(c.id ?? '')));
const safeConfig = (list: ConfigOption[]) =>
  list.filter((c) => c && typeof c === 'object').map((c) => (isModeOption(c) && Array.isArray(c.options) ? { ...c, options: c.options.filter((o) => !UNSAFE_MODE.test(String(o?.value ?? ''))) } : c));

/** Models, modes and other choices of a session for the web, without modes that skip asking. */
export function safeOptions(raw: any): { models?: unknown; modes?: unknown; configOptions?: unknown[] } {
  const out: { models?: unknown; modes?: unknown; configOptions?: unknown[] } = {};
  if (Array.isArray(raw?.models?.availableModels) && raw.models.availableModels.length) out.models = raw.models;
  if (Array.isArray(raw?.modes?.availableModes) && raw.modes.availableModes.length)
    out.modes = { ...raw.modes, availableModes: raw.modes.availableModes.filter((m: { id?: unknown }) => !UNSAFE_MODE.test(String(m?.id ?? ''))) };
  if (Array.isArray(raw?.configOptions)) out.configOptions = safeConfig(raw.configOptions);
  return Buffer.byteLength(JSON.stringify(out)) > MAX_OPTIONS ? {} : out;
}

/** "agent/session" -> [agentId, the agent's own session id]. An id without "/" (engine 0.4.0) has no agent part. */
function splitId(id: string): [string, string] {
  const i = id.indexOf('/');
  return i > 0 ? [id.slice(0, i), id.slice(i + 1)] : ['', id];
}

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
  /** the agent's own session id (what ACP calls use) */
  id: string;
  cwd: string;
  routeId: string;
  buffer: unknown[];
  timer?: NodeJS.Timeout;
  /** session/load is replaying the old chat */
  loading?: boolean;
  /** last model/mode choices sent to the web (a live re-attach gets them again) */
  opsi?: ReturnType<typeof safeOptions>;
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

  /** Open chats (sessions of running agents). */
  count(): number {
    return this.sessions.size;
  }

  /** Chats working on a message right now. */
  working(): number {
    return this.prompting.size;
  }

  private process(agentId: string) {
    const ada = this.procs.get(agentId);
    if (ada?.proc.alive) return Promise.resolve(ada);
    const busy = this.starting.get(agentId);
    if (busy) return busy;
    const agent = this.o.agent(agentId);
    if (!agent) return Promise.reject(new Error(`Agent ${agentId} is not installed`));
    const proc = new AcpProcess();
    proc.onRequest = (m, p) => this.fromAgent(agentId, m, p);
    proc.onNotification = (m, p) => {
      if (m !== 'session/update') return;
      const key = `${agentId}/${String(p?.sessionId ?? '')}`;
      // the agent's choices changed on its own: remember the current ones (their ids are what set_config_option takes)
      const u = p?.update;
      const s = this.sessions.get(key);
      if (s && /^config_options?_update$/.test(String(u?.sessionUpdate ?? '')) && Array.isArray(u?.configOptions)) s.opsi = { ...s.opsi, configOptions: safeConfig(u.configOptions) };
      this.queue(key, u);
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
    // an empty folder of its own: the agent's folder holds env.json (the keys the user saved)
    const cwd = path.join(agentDir(), agentId, 'kerja');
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
  /**
   * `onRoute`: called with the new chat's tool route before the agent hears of the chat: agents that connect to the
   * HypeFrame tools while the chat is being created (OpenCode lists them during session/new and keeps that list) must
   * find the route already there.
   */
  async open({ agentId, projectId, resumeId, onRoute }: { agentId: string; projectId: string; resumeId?: string; onRoute?: (routeId: string) => void }): Promise<{ sessionId: string; init: InitResult; raw: any; dimuat: 'hidup' | 'load' | 'baru'; routeId: string; opsi: ReturnType<typeof safeOptions> }> {
    const { proc, init } = await this.process(agentId);
    // a resume id of another agent is not this agent's chat: start a new one
    const [resumeAgent, resumeOwn] = resumeId ? splitId(resumeId) : ['', ''];
    const resume = resumeOwn && (!resumeAgent || resumeAgent === agentId) ? resumeOwn : '';
    const key = (own: string) => `${agentId}/${own}`;
    const live = resume ? this.sessions.get(key(resume)) : undefined;
    if (live) return { sessionId: key(resume), init, raw: {}, dimuat: 'hidup', routeId: live.routeId, opsi: live.opsi ?? {} };
    const cwd = projectDir(projectId);
    fs.writeFileSync(path.join(cwd, 'AGENTS.md'), AGENTS_MD);
    const routeId = crypto.randomBytes(9).toString('base64url');
    onRoute?.(routeId);
    const params = { cwd, mcpServers: this.o.mcpServers(cwd, projectId, routeId, this.o.agent(agentId)) };
    const limit = this.o.sessionTimeoutMs ?? 90_000;
    let raw: any;
    let dimuat: 'load' | 'baru' = 'baru';
    if (resume && init.agentCapabilities?.loadSession) {
      const s: Session = { agentId, id: resume, cwd, routeId, buffer: [], loading: true };
      this.sessions.set(key(resume), s);
      try {
        raw = { ...((await proc.request('session/load', { ...params, sessionId: resume }, limit)) ?? {}), sessionId: resume };
        dimuat = 'load';
        this.flush(key(resume)); // the replayed chat goes out marked as a replay
        s.loading = false;
      } catch {
        this.sessions.delete(key(resume));
        raw = undefined;
      }
    }
    try {
      raw ??= await proc.request('session/new', params, limit);
    } catch (e) {
      if (/took longer/.test((e as Error).message)) await proc.stop(); // stuck agent: the next open starts it again
      throw e;
    }
    const own = String(raw?.sessionId ?? '');
    if (!own) throw new Error('The agent did not create a session');
    let s = this.sessions.get(key(own));
    if (!s) this.sessions.set(key(own), (s = { agentId, id: own, cwd, routeId, buffer: [] }));
    const opsi = safeOptions(raw);
    const mode = await this.safeMode(proc, own, raw);
    if (mode && opsi.modes) opsi.modes = { ...(opsi.modes as object), currentModeId: mode };
    s.opsi = opsi;
    return { sessionId: key(own), init, raw, dimuat, routeId, opsi };
  }

  /**
   * Agent modes that skip asking (e.g. a "bypass permissions" or "full access" setting of the user's own) are set back to a mode that
   * asks, as a mode or as a "mode" choice. Returns the mode it switched to.
   */
  private async safeMode(proc: AcpProcess, own: string, raw: any): Promise<string | undefined> {
    const current = String(raw?.modes?.currentModeId ?? '');
    const available: string[] = Array.isArray(raw?.modes?.availableModes) ? raw.modes.availableModes.map((m: { id?: unknown }) => String(m?.id ?? '')) : [];
    let switched: string | undefined;
    if (current && UNSAFE_MODE.test(current)) {
      const target = SAFE_MODES.find((m) => available.includes(m));
      if (target && (await proc.request('session/set_mode', { sessionId: own, modeId: target }, 15_000).then(() => true, () => false))) switched = target;
    }
    for (const c of (Array.isArray(raw?.configOptions) ? raw.configOptions : []) as ConfigOption[]) {
      if (!isModeOption(c) || !UNSAFE_MODE.test(String(c.currentValue ?? ''))) continue;
      const values = (c.options ?? []).map((o) => String(o?.value ?? ''));
      const target = SAFE_MODES.find((m) => values.includes(m));
      if (target) await proc.request('session/set_config_option', { sessionId: own, configId: String(c.id), value: target }, 15_000).catch(() => undefined);
    }
    return switched;
  }

  /**
   * A model, mode or other choice picked on the web. A mode that skips asking is refused here, whatever the web sent.
   * Returns the agent's updated choices when it sends them (session/set_config_option).
   */
  async setOption(sessionId: string, o: { jenis: string; id: string; nilai: string; nama?: string }): Promise<Record<string, unknown>> {
    const s = this.sessions.get(sessionId);
    if (!s) throw new Error('Unknown session');
    const e = this.procs.get(s.agentId);
    if (!e) throw new Error('Agent stopped');
    let id = String(o.id ?? '').slice(0, 100);
    const value = String(o.nilai ?? '').slice(0, 200);
    const current = (s.opsi?.configOptions as ConfigOption[] | undefined) ?? [];
    let config = current.find((c) => c.id === id);
    if (!config && current.length && o.jenis !== 'model' && o.jenis !== 'mode') {
      // an id the web kept from an older chat (some agents, e.g. OpenCode, make new ids per session): the current
      // choice with the same name or category; none = say so instead of the agent's "unknown config option"
      const hint = String(o.nama ?? '').trim().toLowerCase();
      config = hint ? current.find((c) => String(c.name ?? '').trim().toLowerCase() === hint || String(c.category ?? '').toLowerCase() === hint) : undefined;
      if (!config) throw new Error('This choice is no longer offered by the agent. Start a new chat to see its current choices.');
      id = String(config.id);
    }
    const modeLike = o.jenis === 'mode' || (o.jenis !== 'model' && (isModeOption(config) || /mode/i.test(id)));
    if (modeLike && UNSAFE_MODE.test(value)) throw new Error('A mode that skips asking is not allowed in HypeFrame');
    if (o.jenis === 'model') return (await e.proc.request('session/set_model', { sessionId: s.id, modelId: value }, 15_000), {});
    if (o.jenis === 'mode') return (await e.proc.request('session/set_mode', { sessionId: s.id, modeId: value }, 15_000), {});
    const r: any = await e.proc.request('session/set_config_option', { sessionId: s.id, configId: id, value }, 15_000);
    if (!Array.isArray(r?.configOptions)) return {};
    const configOptions = safeConfig(r.configOptions);
    s.opsi = { ...s.opsi, configOptions };
    return { configOptions };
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
      return await e.proc.request('session/prompt', { sessionId: s.id, prompt: [{ type: 'text', text }] });
    } finally {
      this.prompting.delete(sessionId);
      this.flush(sessionId);
    }
  }

  cancel(sessionId: string) {
    const s = this.sessions.get(sessionId);
    if (s) this.procs.get(s.agentId)?.proc.notify('session/cancel', { sessionId: s.id });
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.procs.values()].map(({ proc }) => proc.stop()));
  }

  /** Stop one agent's process (its account changed): the next chat starts it again, with the new account. */
  async stopAgent(agentId: string): Promise<boolean> {
    const e = this.procs.get(agentId);
    if (!e) return false;
    await e.proc.stop();
    return true;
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
    if (s.buffer.length) this.o.onUpdate(sessionId, s.buffer.splice(0), { replay: !!s.loading });
  }

  private async fromAgent(agentId: string, method: string, raw: any): Promise<unknown> {
    const key = `${agentId}/${String(raw?.sessionId ?? '')}`;
    const s = this.sessions.get(key);
    if (!s) throw new RpcError(-32602, 'Unknown session');
    // the web knows the session by its full id
    const p = { ...raw, sessionId: key };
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
