// Agents on this engine, driven from HypeFrame Web:
//   web -> engine commands agen.mulai / agen.kirim / agen.izin / agen.batal (handler work below)
//   engine -> every tab of the account: kabar 'agen' {sessionId, update | izin | selesai | galat} and {agentId, berhenti}
//   agent -> HypeFrame tools: the bridge (mcp-bridge.ts, stdio) -> POST /agen/mcp/<projectId>/<routeId> on the local
//   service -> conn.request(<tab of that session>, 'alat', ...) -> the tab runs the tool (sambungan.jalankan).
// Each session has its own tool address (routeId) bound to one browser tab: the tab that sent the last message, or the
// same browser tab again after a reload/reconnect (`tab` id). Another tab opening the chat does not take the tools.
// Messages to the gateway stay within its limits (300 per minute, 256 KB each): streamed updates of all sessions share
// one message per tick, are slimmed (no images or raw tool input/output) and are measured in bytes.
// Since 0.5.0: model/mode choices from the web (agen.opsi), the chat history kept in the project folder
// (riwayat/<hash>.jsonl, read back with agen.riwayat), and add_file_from_computer, which sends a file the agent made
// in the project folder to the tab in pieces (alat '_berkas'), where it becomes a project asset.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import type { AgentReady, Command } from '../../../protocol/src/index.js';
import { agentDir, dataDir, projectDir } from '../config/paths.js';
import { VERSION } from '../config/version.js';
import { MCP_INSTRUCTIONS } from './instructions.js';
import { isSupported } from './registry.js';
import { bridgeScript } from './linux.js';
import { cancelRemoteLogin, checkReady, logoutAgent, remoteLoginState, sendRemoteCode, startRemoteLogin } from './login.js';
import { OPENCODE, fetchApiModels, opencodeApi, removeOpencodeApi, saveOpencodeApi } from './opencode.js';
import { AgentSessions, insideFolder, type McpServerStdio, type PermissionRequest } from './session.js';
import { agentEnv, readInstalled, type InstalledAgent } from './store.js';
import { createTerminals, hasTerminal } from './terminal.js';

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u.slice(0, 60);
  }
};

export interface AgentConn {
  news(kind: string, body: Record<string, unknown>): void;
  request(ke: string, kind: 'alat', body: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
  /** terminal output to one tab (engine 0.9.3, see terminal.ts) */
  tty?(ke: string, body: Record<string, unknown>): void;
}
export interface AgentServiceOptions {
  conn: AgentConn;
  /** port of the local render service (known once it listens) */
  port: () => number;
  /** how an agent starts the HypeFrame MCP bridge (bridgeLaunch() in mcp-bridge.ts) */
  bridge: { command: string; args: string[]; env: { name: string; value: string }[] };
  /** how often sessions hand their streamed updates on (default 100 ms) */
  flushMs?: number;
  /** at most one update message per this many ms, for all sessions together (default 400 ms = 150 per minute) */
  newsMs?: number;
  /** an agent's HypeFrame tool call did not reach a web tab: 'tab' | 'terputus' | 'waktu' (shown in the terminal) */
  onToolError?: (error: string) => void;
  /** what the agents do, for the terminal log (agent = the agent's name) */
  onEvent?: (e: AgentEvent) => void;
}

/** One thing an agent did, reported to the terminal so the person running the engine can follow along. */
export type AgentEvent =
  | { type: 'starting'; agent: string }
  | { type: 'ready'; agent: string; ms: number }
  | { type: 'chat'; agent: string; resumed: boolean }
  | { type: 'message'; agent: string; text: string }
  | { type: 'done'; agent: string; reason: string; ms: number }
  | { type: 'error'; agent: string; message: string }
  | { type: 'tool'; agent: string; tool: string; ok: boolean }
  | { type: 'permission'; agent: string; title: string; command?: string }
  | { type: 'answer'; agent: string; allowed: boolean }
  | { type: 'option'; agent: string; what: string; value: string }
  | { type: 'stopped'; agent: string; code: number | null }
  /** its account changed on this device: restarted so the next chat uses the new one */
  | { type: 'account'; agent: string }
  /** its full terminal was opened from the web, or ended (engine 0.9.3) */
  | { type: 'terminal'; agent: string }
  | { type: 'terminalClosed'; agent: string; code: number | null };

const MAX_NEWS = 180 * 1024;
/** tool arguments sent on to the tab: the gateway refuses messages over 256 KB */
const MAX_TOOL_ARGS = 200 * 1024;
/** longest single text piece in one update (a huge chunk is split, not dropped) */
const MAX_TEXT = 48 * 1024;
const NOT_OPEN = 'HypeFrame Web is not open (the tab that started this chat was closed or reloaded). Ask the user to open HypeFrame Web and send the message again.';
const ERRORS: Record<string, string> = {
  tab: NOT_OPEN,
  terputus: 'The HypeFrame engine is offline right now. Try again in a moment.',
  waktu: 'HypeFrame Web did not answer in time. Make sure the HypeFrame Web tab is open, then try again.',
};

/** History file per chat: at most this big; when it grows past it, the older half is dropped. */
const MAX_HISTORY = 2 * 1024 * 1024;
/** How much of the history goes back to a tab in one answer. */
const HISTORY_ANSWER = 170 * 1024;
/** Files sent to the tab: at most this big (the relay carries them in pieces of PIECE base64 characters). */
const MAX_FILE = 4 * 1024 * 1024;
const PIECE = 150 * 1024;
const MEDIA: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
  json: 'application/json', lottie: 'application/zip', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};
/** The one HypeFrame tool the engine itself answers (the others run in the tab). */
export const FILE_TOOL = {
  name: 'add_file_from_computer',
  description:
    'Add a file from the HypeFrame project folder on this computer (your working folder) to the HypeFrame project open in the web, as a project asset. Use it for images, audio, video, fonts or Lottie/JSON files you created or downloaded there. Files up to 4 MB. Returns the asset id to use in motion code as asset://<id>.',
  inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Path of the file, relative to the project folder (or absolute inside it).' } }, required: ['path'] },
};

type Update = { sessionUpdate?: string; content?: any; [k: string]: unknown };
const bytes = (v: unknown) => Buffer.byteLength(JSON.stringify(v) ?? '');
const cut = (s: unknown, n: number) => (typeof s === 'string' ? (s.length > n ? `${s.slice(0, n)}…` : s) : undefined);
const isChunk = (x?: Update) => !!x && (x.sessionUpdate === 'agent_message_chunk' || x.sessionUpdate === 'agent_thought_chunk' || x.sessionUpdate === 'user_message_chunk') && x.content?.type === 'text';

/** What the web shows of a tool step: title, status, kind and a little text. Images, raw input/output and diffs stay home. */
function slimTool(u: Update): Update {
  const texts = (Array.isArray(u.content) ? u.content : [])
    .map((c: any) => (c?.content?.type === 'text' ? String(c.content.text ?? '') : c?.type === 'text' ? String(c.text ?? '') : ''))
    .filter(Boolean)
    .join(' ');
  const out: Update = { sessionUpdate: u.sessionUpdate, toolCallId: u.toolCallId };
  for (const k of ['title', 'status', 'kind'] as const) if (typeof u[k] === 'string') out[k] = cut(u[k], 300);
  if (texts) out.content = [{ type: 'content', content: { type: 'text', text: cut(texts, 400) } }];
  return out;
}

/** One update made small enough for the relay; text chunks over MAX_TEXT become several chunks. */
function slim(raw: unknown): Update[] {
  if (!raw || typeof raw !== 'object') return [];
  const u = raw as Update;
  if (isChunk(u)) {
    const t = String(u.content.text ?? '');
    const out: Update[] = [];
    for (let i = 0; i < t.length || i === 0; i += MAX_TEXT) out.push({ sessionUpdate: u.sessionUpdate, content: { type: 'text', text: t.slice(i, i + MAX_TEXT) } });
    return out;
  }
  if (u.sessionUpdate === 'tool_call' || u.sessionUpdate === 'tool_call_update') return [slimTool(u)];
  if (u.sessionUpdate === 'agent_message_chunk' || u.sessionUpdate === 'agent_thought_chunk') return []; // images and other non-text content
  // plans, commands, modes: kept when they fit, dropped when absurdly big
  return bytes(u) > 64 * 1024 ? [] : [u];
}

/** Merge neighbouring text chunks and split into messages of at most 180 KB (bytes, as the gateway counts). */
export function packUpdates(list: unknown[]): unknown[][] {
  const merged: Update[] = [];
  for (const u of list.flatMap(slim)) {
    const last = merged[merged.length - 1];
    if (isChunk(u) && isChunk(last) && last.sessionUpdate === u.sessionUpdate && String(last.content.text).length + String(u.content.text).length <= MAX_TEXT)
      last.content = { type: 'text', text: `${last.content.text}${u.content.text}` };
    else merged.push(isChunk(u) ? { ...u, content: { ...u.content } } : u);
  }
  const parts: unknown[][] = [];
  let part: unknown[] = [];
  let size = 0;
  for (const u of merged) {
    const n = bytes(u) + 1;
    if (n > MAX_NEWS - 1024) continue; // cannot happen after slim(); never risk the connection for one update
    if (part.length && size + n > MAX_NEWS - 1024) (parts.push(part), (part = []), (size = 0));
    part.push(u);
    size += n;
  }
  if (part.length) parts.push(part);
  return parts;
}

/** The command of a terminal step, as the agent will run it (arguments with spaces or quotes stay quoted). */
export function commandText(req: PermissionRequest): string | undefined {
  if (req.toolCall.kind !== 'execute') return undefined;
  const c = (req.toolCall.rawInput as { command?: unknown } | undefined)?.command;
  if (Array.isArray(c)) return c.map((a) => (typeof a === 'string' && /^[\w@%+=:,./-]+$/.test(a) ? a : JSON.stringify(String(a)))).join(' ');
  return typeof c === 'string' ? c : String(req.toolCall.title ?? '');
}

/**
 * The HypeFrame MCP server an agent starts: the bridge program at the tool address of its session. An agent in the
 * Linux mini (Android) cannot start the engine's own runtime, so it gets the bash + curl bridge inside instead.
 */
export function mcpServerFor(agent: InstalledAgent | undefined, url: string, key: string, bridge: AgentServiceOptions['bridge']): McpServerStdio {
  const env = [
    { name: 'HF_MCP_URL', value: url },
    { name: 'HF_MCP_KUNCI', value: key },
  ];
  if (agent?.launch.linux) return { name: 'hypeframe', command: bridgeScript(), args: [], env };
  return { name: 'hypeframe', command: bridge.command, args: bridge.args, env: [...bridge.env, ...env] };
}

/** Where the history of one chat is kept: the project folder, under a hash of the session id. */
export function historyFile(projectId: string, sessionId: string): string {
  return path.join(projectDir(projectId), 'riwayat', `${crypto.createHash('sha256').update(sessionId).digest('hex').slice(0, 32)}.jsonl`);
}

/** Append updates (already slimmed) to a chat's history; past MAX_HISTORY the older half is dropped. */
function record(file: string, updates: unknown[]) {
  if (!updates.length) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${updates.map((u) => JSON.stringify(u)).join('\n')}\n`);
    if (fs.statSync(file).size > MAX_HISTORY) {
      const text = fs.readFileSync(file, 'utf8');
      const from = text.indexOf('\n', text.length - MAX_HISTORY / 2);
      fs.writeFileSync(file, from >= 0 ? text.slice(from + 1) : '');
    }
  } catch {
    // history is a convenience: a full disk must not stop the chat
  }
}

/** The end of a chat's history, at most HISTORY_ANSWER bytes, oldest first. */
function readHistory(file: string): { update: unknown[]; potong: boolean } {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { update: [], potong: false };
  }
  const out: unknown[] = [];
  let size = 0;
  const lines = text.split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    size += Buffer.byteLength(lines[i]) + 1;
    if (size > HISTORY_ANSWER) return { update: out.reverse(), potong: true };
    try {
      out.push(JSON.parse(lines[i]));
    } catch {
      // a line cut by a crash
    }
  }
  return { update: out.reverse(), potong: false };
}

export function createAgentService(o: AgentServiceOptions) {
  const key = crypto.randomBytes(24).toString('base64url');
  /** routeId -> the tab that runs this session's HypeFrame tools (and the project folder and agent it belongs to) */
  const routes = new Map<string, { dari: string; tab: string; alat: unknown[]; projectId: string; agentId: string }>();
  const sessionRoute = new Map<string, string>();
  const permissions = new Map<string, (optionId: string | null) => void>();
  // terminal reports: the agent's name, when each turn began, what each permission request offered
  let stopping = false;
  const emit = (e: AgentEvent) => {
    if (!stopping) o.onEvent?.(e);
  };
  const nameOf = (agentId: string | null) => (agentId ? (readInstalled().find((a) => a.id === agentId)?.name ?? agentId) : '?');
  const turnStart = new Map<string, number>();
  const asked = new Map<string, { agent: string; options: { optionId: string; kind: string }[] }>();
  /** sessionId -> its history file */
  const histories = new Map<string, string>();

  // engine-wide budget for streamed updates: pending per session, one message per tick, round robin
  const pending = new Map<string, unknown[]>();
  let turn = 0;
  const sendUpdates = (sessionId: string) => {
    const list = pending.get(sessionId);
    pending.delete(sessionId);
    if (!list?.length) return;
    const parts = packUpdates(list);
    o.conn.news('agen', { sessionId, update: parts.shift() ?? [] });
    if (parts.length) pending.set(sessionId, parts.flat());
  };
  const ticker = setInterval(() => {
    const ids = [...pending.keys()];
    if (ids.length) sendUpdates(ids[turn++ % ids.length]);
  }, o.newsMs ?? 400);
  ticker.unref?.();
  /** Control messages (permission, done, error) go at once, after that session's pending updates (order matters). */
  const control = (sessionId: string, body: Record<string, unknown>) => {
    while (pending.has(sessionId)) sendUpdates(sessionId);
    o.conn.news('agen', { sessionId, ...body });
  };

  /** agents being stopped because their account changed (see onExit) */
  const accountRestart = new Set<string>();
  const restartForAccount = (agentId: string) => {
    if (!sessions.running().includes(agentId)) return Promise.resolve(false);
    accountRestart.add(agentId);
    return sessions.stopAgent(agentId);
  };
  const sessions = new AgentSessions({
    agent: (id) => readInstalled().find((a) => a.id === id),
    env: (id) => agentEnv(id),
    mcpServers: (_cwd, projectId, routeId, agent) => [mcpServerFor(agent, `http://127.0.0.1:${o.port()}/agen/mcp/${projectId}/${routeId}`, key, o.bridge)],
    onUpdate: (sessionId, list, info) => {
      const p = pending.get(sessionId);
      if (p) p.push(...list);
      else pending.set(sessionId, [...list]);
      // a replayed chat (session/load) is already in the history
      const file = histories.get(sessionId);
      if (file && !info?.replay) record(file, packUpdates(list).flat());
    },
    onPermission: (sessionId, req, info) =>
      new Promise((ok) => {
        const id = `i${crypto.randomBytes(6).toString('hex')}`;
        const done = (v: string | null) => (permissions.delete(id), asked.delete(id), ok(v));
        permissions.set(id, done);
        const agent = nameOf(sessions.agentOf(sessionId));
        asked.set(id, { agent, options: req.options });
        emit({ type: 'permission', agent, title: String(req.toolCall.title ?? ''), ...(commandText(req) ? { command: commandText(req) } : {}) });
        setTimeout(() => permissions.has(id) && done(null), 5 * 60_000).unref();
        control(sessionId, { izin: { id, judul: String(req.toolCall.title ?? ''), jenis: String(req.toolCall.kind ?? ''), perintah: commandText(req), wajibTanya: info.mustAsk, opsi: req.options } });
      }),
    // `akun`: stopped on purpose because its account changed: the web starts the chat again by itself
    onExit: (agentId, code) => {
      const akun = accountRestart.delete(agentId);
      o.conn.news('agen', { agentId, berhenti: code, ...(akun ? { akun: true } : {}) });
      if (!akun) emit({ type: 'stopped', agent: nameOf(agentId), code });
    },
    flushMs: o.flushMs ?? 100,
  });

  const text = (c: Command, k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');

  // full terminals (terminal.ts): the agent's own terminal program, with its HypeFrame tools bound to the opening tab
  const terminals = createTerminals({
    conn: { tty: (ke, b) => o.conn.tty?.(ke, b) },
    agent: (id) => readInstalled().find((a) => a.id === id),
    openRoute: (r) => {
      const routeId = `t${crypto.randomBytes(12).toString('base64url')}`;
      routes.set(routeId, { ...r });
      const agent = readInstalled().find((a) => a.id === r.agentId);
      return { routeId, mcp: mcpServerFor(agent, `http://127.0.0.1:${o.port()}/agen/mcp/${r.projectId}/${routeId}`, key, o.bridge) };
    },
    moveRoute: (id, dari, tab, alat) => {
      const r = routes.get(id);
      if (r) ((r.dari = dari), (r.tab = tab || r.tab), alat && (r.alat = alat));
    },
    dropRoute: (id) => void routes.delete(id),
    onEvent: (e) => emit(e.type === 'open' ? { type: 'terminal', agent: e.agent } : { type: 'terminalClosed', agent: e.agent, code: e.code ?? null }),
  });

  const work = {
    'terminal.buka': (c: Command) => terminals.work['terminal.buka'](c),
    'terminal.tutup': (c: Command) => terminals.work['terminal.tutup'](c),
    'agen.mulai': async (c: Command) => {
      const agentId = text(c, 'agentId');
      const projectId = text(c, 'projectId');
      const tab = text(c, 'tab');
      const a = readInstalled().find((x) => x.id === agentId);
      if (!a) throw new Error('Agen belum dipasang di mesin ini.');
      if (!a.ready) throw new Error('Agen belum masuk akun di mesin ini.');
      // starting an agent can take a while (a first npx run, the Linux mini on a phone): say so
      const fresh = !sessions.running().includes(agentId);
      const t0 = Date.now();
      if (fresh) emit({ type: 'starting', agent: a.name });
      const alat = Array.isArray(c.alat) ? c.alat : undefined;
      // the tab's tools are registered before the agent hears of the chat (OpenCode lists them during session/new)
      let early = '';
      const register = (id: string) => {
        early = id;
        routes.set(id, { dari: c.dari, tab, alat: alat ?? [], projectId, agentId });
      };
      let opened;
      try {
        opened = await sessions.open({ agentId, projectId, resumeId: text(c, 'resume') || undefined, onRoute: register });
      } catch (e) {
        if (early) routes.delete(early);
        throw e;
      }
      const { sessionId, dimuat, routeId, opsi } = opened;
      if (fresh) emit({ type: 'ready', agent: a.name, ms: Date.now() - t0 });
      // a live chat picked up again (reload, reconnect) is not news
      if (dimuat !== 'hidup') emit({ type: 'chat', agent: a.name, resumed: dimuat === 'load' });
      const r = routes.get(routeId);
      if (!r) routes.set(routeId, { dari: c.dari, tab, alat: alat ?? [], projectId, agentId });
      else if (routeId !== early) {
        // a live session re-attached: the tools move only to the same browser tab (reload / reconnect)
        if (tab && r.tab === tab) r.dari = c.dari;
        if (alat) r.alat = alat;
      }
      sessionRoute.set(sessionId, routeId);
      histories.set(sessionId, historyFile(projectId, sessionId));
      return { sessionId, nama: a.name, sibuk: sessions.busy(sessionId), dimuat, opsi };
    },
    'agen.kirim': async (c: Command) => {
      const sessionId = text(c, 'sessionId');
      const routeId = sessionRoute.get(sessionId);
      if (!routeId || !sessions.agentOf(sessionId)) throw new Error('Obrolan ini sudah berakhir. Mulai lagi.');
      if (sessions.busy(sessionId)) throw new Error('Agen masih mengerjakan pesan sebelumnya.');
      const r = routes.get(routeId);
      if (r) (r.dari = c.dari), (r.tab = text(c, 'tab') || r.tab);
      const file = histories.get(sessionId);
      if (file) record(file, packUpdates([{ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: text(c, 'teks') } }]).flat());
      const agent = nameOf(sessions.agentOf(sessionId));
      emit({ type: 'message', agent, text: text(c, 'teks').slice(0, 200) });
      turnStart.set(sessionId, Date.now());
      const took = () => Date.now() - (turnStart.get(sessionId) ?? Date.now());
      sessions.prompt(sessionId, text(c, 'teks')).then(
        (res) => (emit({ type: 'done', agent, reason: String(res.stopReason), ms: took() }), control(sessionId, { selesai: res.stopReason })),
        (e: Error) => (emit({ type: 'error', agent, message: e.message.slice(0, 300) }), control(sessionId, { galat: e.message.slice(0, 300) })),
      );
      return {};
    },
    'agen.izin': async (c: Command) => {
      const izinId = text(c, 'izinId');
      const optionId = typeof c.optionId === 'string' ? c.optionId : null;
      const q = asked.get(izinId);
      if (q && permissions.has(izinId)) emit({ type: 'answer', agent: q.agent, allowed: !!q.options.find((x) => x.optionId === optionId)?.kind?.startsWith('allow') });
      permissions.get(izinId)?.(optionId);
      return {};
    },
    'agen.batal': async (c: Command) => {
      sessions.cancel(text(c, 'sessionId'));
      return {};
    },
    /** A model, mode or other choice picked on the web (modes that skip asking are refused by the session). `macam`,
     *  not `jenis`: on the wire `jenis` is the command kind itself. */
    'agen.opsi': async (c: Command) => {
      const macam = text(c, 'macam');
      if (!['model', 'mode', 'opsi'].includes(macam)) throw new Error('Pilihan tidak dikenal.');
      // `nama`: the choice's name as the web shows it, to find it again when the web kept an older chat's id
      const r = await sessions.setOption(text(c, 'sessionId'), { jenis: macam, id: text(c, 'id'), nilai: text(c, 'nilai'), nama: text(c, 'nama') });
      emit({ type: 'option', agent: nameOf(sessions.agentOf(text(c, 'sessionId'))), what: macam === 'opsi' ? text(c, 'id') : macam, value: text(c, 'nilai') });
      return r;
    },
    /**
     * The agent's account from HypeFrame Web (engine 0.9.0): sign out, sign in (the web shows the sign-in page's link
     * and passes the code back), and OpenCode's own API. `aksi`, not `jenis`: on the wire `jenis` is the command kind.
     */
    'agen.akun': async (c: Command): Promise<Record<string, unknown>> => {
      const agentId = text(c, 'agentId');
      const aksi = text(c, 'aksi');
      if (aksi === 'api-model') return { model: await fetchApiModels(text(c, 'url'), text(c, 'kunci')) };
      if (!readInstalled().some((x) => x.id === agentId)) throw new Error('Agen belum dipasang di mesin ini.');
      switch (aksi) {
        case 'keluar': {
          const hasil = await logoutAgent(agentId);
          await restartForAccount(agentId);
          return { hasil };
        }
        case 'masuk':
          return { ...startRemoteLogin(agentId) };
        case 'status':
          return { ...(remoteLoginState(agentId) ?? { tahap: 'tidak-ada' }) };
        case 'kode':
          return { ...(await sendRemoteCode(agentId, text(c, 'kode'))) };
        case 'batal':
          return cancelRemoteLogin(agentId), {};
        case 'api-simpan': {
          if (agentId !== OPENCODE) throw new Error('API sendiri hanya untuk OpenCode.');
          const models = Array.isArray(c.model) ? (c.model as unknown[]).filter((m): m is string => typeof m === 'string') : [];
          saveOpencodeApi({ url: text(c, 'url'), key: text(c, 'kunci'), models, name: text(c, 'nama') || undefined });
          await restartForAccount(OPENCODE);
          return { siap: await checkReady(OPENCODE) };
        }
        case 'api-hapus':
          removeOpencodeApi();
          await restartForAccount(OPENCODE);
          return {};
        default:
          throw new Error('Pilihan tidak dikenal.');
      }
    },
    /** The saved history of a chat in this project folder (also after the engine restarted). */
    'agen.riwayat': async (c: Command) => {
      try {
        return readHistory(historyFile(text(c, 'projectId'), text(c, 'sessionId')));
      } catch {
        return { update: [], potong: false };
      }
    },
  };

  /** add_file_from_computer: the file goes to the session's tab in pieces; the tab adds it to the open project. */
  async function sendFile(target: { dari: string }, projectId: string, args: unknown): Promise<{ isError: boolean; content: unknown[] }> {
    const fail = (t: string) => ({ isError: true, content: [{ type: 'text', text: t }] });
    const p = typeof (args as { path?: unknown })?.path === 'string' ? String((args as { path: string }).path) : '';
    const folder = projectDir(projectId);
    if (!p || !insideFolder(folder, p)) return fail(`Only files inside the HypeFrame project folder (${folder}) can be added.`);
    const file = path.resolve(folder, p);
    const st = fs.statSync(file, { throwIfNoEntry: false });
    if (!st?.isFile()) return fail(`${p} is not a file in the project folder.`);
    const nama = path.basename(file).slice(0, 120);
    const mime = MEDIA[path.extname(file).slice(1).toLowerCase()];
    if (!mime) return fail(`${nama}: only images, audio, video, fonts and Lottie/JSON files can be added to a HypeFrame project.`);
    if (st.size > MAX_FILE) return fail(`${nama} is ${(st.size / 1048576).toFixed(1)} MB; files up to 4 MB can be sent to HypeFrame Web. Make it smaller (lower resolution or bitrate) and try again.`);
    const data = fs.readFileSync(file).toString('base64');
    const n = Math.max(1, Math.ceil(data.length / PIECE));
    const id = crypto.randomBytes(8).toString('hex');
    let last: Record<string, unknown> = {};
    for (let i = 0; i < n; i++) {
      last = await o.conn.request(target.dari, 'alat', { nama: '_berkas', arg: { id, i, n, nama, mime, ukuran: st.size, data: data.slice(i * PIECE, (i + 1) * PIECE) } });
      if (last.ok === false) {
        const error = String(last.error) in ERRORS ? String(last.error) : 'tab';
        o.onToolError?.(error);
        return fail(ERRORS[error]);
      }
      if (last.isError) return { isError: true, content: Array.isArray(last.content) ? last.content : [] };
    }
    return { isError: false, content: Array.isArray(last.content) ? last.content : [] };
  }

  const reply = (res: ServerResponse, status: number, body?: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  };

  /** POST /agen/mcp/<projectId>/<routeId> from the bridge. true when handled. */
  async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const m = url.pathname.match(/^\/agen\/mcp\/([A-Za-z0-9_-]{1,80})\/([A-Za-z0-9_-]{1,40})$/);
    if (!m) return false;
    const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (req.method !== 'POST' || auth.length !== key.length || !crypto.timingSafeEqual(Buffer.from(auth), Buffer.from(key))) return reply(res, 401, { error: 'unauthorized' }), true;
    let s = '';
    for await (const d of req) if ((s += d).length > 8 * 1024 * 1024) return reply(res, 413), true;
    let msg: { id?: unknown; method?: string; params?: Record<string, unknown> };
    try {
      msg = JSON.parse(s);
    } catch {
      return reply(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }), true;
    }
    if (msg.id === undefined || msg.id === null) return reply(res, 202), true;
    const ok = (result: unknown) => reply(res, 200, { jsonrpc: '2.0', id: msg.id, result });
    const found = routes.get(m[2]);
    // a route belongs to one project folder: the address must name that project
    const target = found && found.projectId === m[1] ? found : undefined;
    switch (msg.method) {
      case 'initialize':
        return ok({ protocolVersion: String(msg.params?.protocolVersion || '2025-06-18'), capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'hypeframe', title: 'HypeFrame', version: VERSION }, instructions: MCP_INSTRUCTIONS }), true;
      case 'ping':
        return ok({}), true;
      case 'tools/list':
        return ok({ tools: target ? [...target.alat, FILE_TOOL] : [] }), true;
      case 'tools/call': {
        if (!target) return o.onToolError?.('tab'), ok({ isError: true, content: [{ type: 'text', text: NOT_OPEN }] }), true;
        const tool = String(msg.params?.name ?? '');
        const agent = nameOf(target.agentId);
        const answered = (result: { isError: boolean; content: unknown[] }) => (emit({ type: 'tool', agent, tool, ok: !result.isError }), ok(result), true);
        if (tool === FILE_TOOL.name) return answered(await sendFile(target, target.projectId, msg.params?.arguments));
        const body = { nama: tool, arg: msg.params?.arguments ?? {} };
        if (bytes(body) > MAX_TOOL_ARGS) return answered({ isError: true, content: [{ type: 'text', text: `The arguments of ${body.nama} are too large to send to HypeFrame Web (over 200 KB). Split the work into smaller steps.` }] });
        const a = await o.conn.request(target.dari, 'alat', body);
        if (a.ok === false) {
          const error = String(a.error) in ERRORS ? String(a.error) : 'tab';
          o.onToolError?.(error);
          return answered({ isError: true, content: [{ type: 'text', text: ERRORS[error] }] });
        }
        return answered({ isError: !!a.isError, content: Array.isArray(a.content) ? a.content : [] });
      }
      default:
        return reply(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } }), true;
    }
  }

  /** What the web sees in the device list: supported (and local test) agents with their ready state. */
  function capabilities(): AgentReady[] {
    const api = opencodeApi();
    return readInstalled()
      .filter((a) => isSupported(a.id) || process.env.HYPEFRAME_ACP_REGISTRY)
      .slice(0, 8)
      .map((a) => ({ id: a.id, nama: a.name, siap: a.ready === true, ...(a.id === OPENCODE && api ? { api: hostOf(api.url) } : {}), ...(hasTerminal(a) ? { terminal: true } : {}) }));
  }

  // An agent's account files (signed in or out in a terminal, or from the web, a new key, OpenCode's own API): a running
  // agent still holds the old account, so it is stopped; the next chat starts it with the new one.
  const stamps = new Map<string, string>();
  const stampOf = (id: string) =>
    [path.join(agentDir(), id, 'agent.json'), path.join(agentDir(), id, 'env.json'), ...(id === OPENCODE ? [path.join(dataDir(), 'opencode.json')] : [])]
      .map((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0)
      .join(':');
  /** Returns the names of agents restarted because their account changed (called every few seconds by start). */
  function checkAccounts(): string[] {
    const running = sessions.running();
    const restarted: string[] = [];
    for (const id of running) {
      const now = stampOf(id);
      const before = stamps.get(id);
      stamps.set(id, now);
      if (before !== undefined && before !== now) {
        void restartForAccount(id);
        stamps.delete(id);
        restarted.push(nameOf(id));
        emit({ type: 'account', agent: nameOf(id) });
      }
    }
    for (const id of [...stamps.keys()]) if (!running.includes(id)) stamps.delete(id);
    return restarted;
  }

  /** For the status shown in the terminal: open chats, chats working on a message, agents running. */
  function activity() {
    return { chats: sessions.count(), working: sessions.working(), agents: sessions.running().map((id) => nameOf(id)) };
  }

  // stopping the engine stops every agent: that is not news
  return {
    work,
    route,
    capabilities,
    checkAccounts,
    activity,
    key,
    /** a terminal stream message from a tab (typing, size, still watching) */
    tty: terminals.input,
    stop: () => ((stopping = true), clearInterval(ticker), terminals.stopAll(), sessions.stopAll()),
  };
}
