// Agents on this engine, driven from HypeFrame Web:
//   web -> engine commands agen.mulai / agen.kirim / agen.izin / agen.batal (handler work below)
//   engine -> every tab of the account: kabar 'agen' {sessionId, update | izin | selesai | galat} and {agentId, berhenti}
//   agent -> HypeFrame tools: the bridge (mcp-bridge.ts, stdio) -> POST /agen/mcp/<projectId>/<routeId> on the local
//   service -> conn.request(<tab of that session>, 'alat', ...) -> the tab runs the tool (sambungan.jalankan).
// Each session has its own tool address (routeId) bound to one browser tab: the tab that sent the last message, or the
// same browser tab again after a reload/reconnect (`tab` id). Another tab opening the chat does not take the tools.
// Messages to the gateway stay within its limits (300 per minute, 256 KB each): streamed updates of all sessions share
// one message per tick, are slimmed (no images or raw tool input/output) and are measured in bytes.
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AgentReady, Command } from '../../../protocol/src/index.js';
import { VERSION } from '../config/version.js';
import { MCP_INSTRUCTIONS } from './instructions.js';
import { isSupported } from './registry.js';
import { AgentSessions, type PermissionRequest } from './session.js';
import { agentEnv, readInstalled } from './store.js';

export interface AgentConn {
  news(kind: string, body: Record<string, unknown>): void;
  request(ke: string, kind: 'alat', body: Record<string, unknown>, timeoutMs?: number): Promise<Record<string, unknown>>;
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
}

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

export function createAgentService(o: AgentServiceOptions) {
  const key = crypto.randomBytes(24).toString('base64url');
  /** routeId -> the tab that runs this session's HypeFrame tools */
  const routes = new Map<string, { dari: string; tab: string; alat: unknown[] }>();
  const sessionRoute = new Map<string, string>();
  const permissions = new Map<string, (optionId: string | null) => void>();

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

  const sessions = new AgentSessions({
    agent: (id) => readInstalled().find((a) => a.id === id),
    env: (id) => agentEnv(id),
    mcpServers: (_cwd, projectId, routeId) => [
      {
        name: 'hypeframe',
        command: o.bridge.command,
        args: o.bridge.args,
        env: [
          ...o.bridge.env,
          { name: 'HF_MCP_URL', value: `http://127.0.0.1:${o.port()}/agen/mcp/${projectId}/${routeId}` },
          { name: 'HF_MCP_KUNCI', value: key },
        ],
      },
    ],
    onUpdate: (sessionId, list) => {
      const p = pending.get(sessionId);
      if (p) p.push(...list);
      else pending.set(sessionId, [...list]);
    },
    onPermission: (sessionId, req, info) =>
      new Promise((ok) => {
        const id = `i${crypto.randomBytes(6).toString('hex')}`;
        const done = (v: string | null) => (permissions.delete(id), ok(v));
        permissions.set(id, done);
        setTimeout(() => permissions.has(id) && done(null), 5 * 60_000).unref();
        control(sessionId, { izin: { id, judul: String(req.toolCall.title ?? ''), jenis: String(req.toolCall.kind ?? ''), perintah: commandText(req), wajibTanya: info.mustAsk, opsi: req.options } });
      }),
    onExit: (agentId, code) => o.conn.news('agen', { agentId, berhenti: code }),
    flushMs: o.flushMs ?? 100,
  });

  const text = (c: Command, k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');

  const work = {
    'agen.mulai': async (c: Command) => {
      const agentId = text(c, 'agentId');
      const projectId = text(c, 'projectId');
      const tab = text(c, 'tab');
      const a = readInstalled().find((x) => x.id === agentId);
      if (!a) throw new Error('Agen belum dipasang di mesin ini.');
      if (!a.ready) throw new Error('Agen belum masuk akun di mesin ini.');
      const { sessionId, dimuat, routeId } = await sessions.open({ agentId, projectId, resumeId: text(c, 'resume') || undefined });
      const alat = Array.isArray(c.alat) ? c.alat : undefined;
      const r = routes.get(routeId);
      if (!r) routes.set(routeId, { dari: c.dari, tab, alat: alat ?? [] });
      else {
        // a live session re-attached: the tools move only to the same browser tab (reload / reconnect)
        if (tab && r.tab === tab) r.dari = c.dari;
        if (alat) r.alat = alat;
      }
      sessionRoute.set(sessionId, routeId);
      return { sessionId, nama: a.name, sibuk: sessions.busy(sessionId), dimuat };
    },
    'agen.kirim': async (c: Command) => {
      const sessionId = text(c, 'sessionId');
      const routeId = sessionRoute.get(sessionId);
      if (!routeId || !sessions.agentOf(sessionId)) throw new Error('Obrolan ini sudah berakhir. Mulai lagi.');
      if (sessions.busy(sessionId)) throw new Error('Agen masih mengerjakan pesan sebelumnya.');
      const r = routes.get(routeId);
      if (r) (r.dari = c.dari), (r.tab = text(c, 'tab') || r.tab);
      sessions.prompt(sessionId, text(c, 'teks')).then(
        (res) => control(sessionId, { selesai: res.stopReason }),
        (e: Error) => control(sessionId, { galat: e.message.slice(0, 300) }),
      );
      return {};
    },
    'agen.izin': async (c: Command) => {
      permissions.get(text(c, 'izinId'))?.(typeof c.optionId === 'string' ? c.optionId : null);
      return {};
    },
    'agen.batal': async (c: Command) => {
      sessions.cancel(text(c, 'sessionId'));
      return {};
    },
  };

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
    const target = routes.get(m[2]);
    switch (msg.method) {
      case 'initialize':
        return ok({ protocolVersion: String(msg.params?.protocolVersion || '2025-06-18'), capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'hypeframe', title: 'HypeFrame', version: VERSION }, instructions: MCP_INSTRUCTIONS }), true;
      case 'ping':
        return ok({}), true;
      case 'tools/list':
        return ok({ tools: target?.alat ?? [] }), true;
      case 'tools/call': {
        if (!target) return o.onToolError?.('tab'), ok({ isError: true, content: [{ type: 'text', text: NOT_OPEN }] }), true;
        const body = { nama: String(msg.params?.name ?? ''), arg: msg.params?.arguments ?? {} };
        if (bytes(body) > MAX_TOOL_ARGS) return ok({ isError: true, content: [{ type: 'text', text: `The arguments of ${body.nama} are too large to send to HypeFrame Web (over 200 KB). Split the work into smaller steps.` }] }), true;
        const a = await o.conn.request(target.dari, 'alat', body);
        if (a.ok === false) {
          const error = String(a.error) in ERRORS ? String(a.error) : 'tab';
          o.onToolError?.(error);
          return ok({ isError: true, content: [{ type: 'text', text: ERRORS[error] }] }), true;
        }
        return ok({ isError: !!a.isError, content: Array.isArray(a.content) ? a.content : [] }), true;
      }
      default:
        return reply(res, 200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } }), true;
    }
  }

  /** What the web sees in the device list: supported (and local test) agents with their ready state. */
  function capabilities(): AgentReady[] {
    return readInstalled()
      .filter((a) => isSupported(a.id) || process.env.HYPEFRAME_ACP_REGISTRY)
      .slice(0, 8)
      .map((a) => ({ id: a.id, nama: a.name, siap: a.ready === true }));
  }

  return { work, route, capabilities, key, stop: () => (clearInterval(ticker), sessions.stopAll()) };
}
