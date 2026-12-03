// Agents driven from the web: install + login (agent method) from a local registry, start a chat, stream to the web,
// permissions answered from the web, HypeFrame tools reached through the real stdio MCP bridge, tab gone -> clear error.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-flow-'));
process.env.HYPEFRAME_DIR = DIR;
process.env.FAKE_AUTH = JSON.stringify([{ id: 'agent-login', name: 'Log in' }]);
process.env.FAKE_TOOL = '1';
const DUMP = path.join(DIR, 'mcp.json');
process.env.FAKE_DUMP = DUMP;
const REG = path.join(DIR, 'registry.json');
const fake = { local: { cmd: process.execPath, args: [path.join(HERE, 'fixtures', 'fake-agent.mjs')] } };
fs.writeFileSync(REG, JSON.stringify({ version: '1', agents: [{ id: 'agen-uji', name: 'Agen Uji', version: '0.0.1', distribution: fake }, { id: 'agen-pelan', name: 'Agen Pelan', version: '0.0.1', distribution: fake }, { id: 'agen-pilih', name: 'Agen Pilih', version: '0.0.1', distribution: fake }, { id: 'agen-masuk', name: 'Agen Masuk', version: '0.0.1', distribution: fake }, { id: 'agen-kunci', name: 'Agen Kunci', version: '0.0.1', distribution: fake }, { id: 'agen-terminal', name: 'Agen Terminal', version: '0.0.1', distribution: fake }, { id: 'agen-tautan', name: 'Agen Tautan', version: '0.0.1', distribution: fake }, { id: 'agen-keluar', name: 'Agen Keluar', version: '0.0.1', distribution: fake }, { id: 'agen-kode', name: 'Agen Kode', version: '0.0.1', distribution: fake }, { id: 'agen-mcp', name: 'Agen Mcp', version: '0.0.1', distribution: fake }] }));
process.env.HYPEFRAME_ACP_REGISTRY = new URL(`file:///${REG.replace(/\\/g, '/')}`).href;

const { installAgent, saveAgentEnv } = await import('../src/agent/install.js');
const { loginAgent, logoutAgent } = await import('../src/agent/login.js');
const { createAgentService, packUpdates, commandText } = await import('../src/agent/service.js');
const { openFile, watchOpenRequests } = await import('../src/agent/linux.js');
const { bridgeLaunch } = await import('../src/agent/mcp-bridge.js');
/** The HypeFrame tool address the fake agent got with its last session (from FAKE_DUMP). */
const toolUrl = () => {
  const env = Object.fromEntries((JSON.parse(fs.readFileSync(DUMP, 'utf8'))[0].env as { name: string; value: string }[]).map((e) => [e.name, e.value]));
  return String(env.HF_MCP_URL);
};
const callTool = async (url: string, args: unknown = {}) =>
  (await (await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${svc.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'list_projects', arguments: args } }) })).json()) as any;

const news: { kind: string; body: any }[] = [];
const requests: { ke: string; kind: string; body: any }[] = [];
let answer: Record<string, unknown> = { isError: false, content: [{ type: 'text', text: 'proyek dibuat' }] };
const conn = {
  news: (kind: string, body: any) => void news.push({ kind, body }),
  request: async (ke: string, kind: 'alat', body: any) => (requests.push({ ke, kind, body }), answer),
};
let port = 0;
const toolErrors: string[] = [];
// the real bridge file the engine writes (plain JS, started by the agent with this Node)
const svc = createAgentService({ conn, port: () => port, bridge: bridgeLaunch(), flushMs: 20, newsMs: 200, onToolError: (e) => void toolErrors.push(e) });
const srv = http.createServer(async (q, r) => {
  if (!(await svc.route(q, r, new URL(q.url || '/', 'http://x')))) r.writeHead(404).end();
});
await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
port = (srv.address() as AddressInfo).port;
const until = async <T>(fn: () => T | undefined | Promise<T | undefined>, ms = 15_000): Promise<T> => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((ok) => setTimeout(ok, 50))) {
    const v = await fn();
    if (v) return v;
  }
  throw new Error('timeout');
};
const readInstalledReady = (id: string) => JSON.parse(fs.readFileSync(path.join(DIR, 'agen', id, 'agent.json'), 'utf8')).ready === true;

test('every agent command the service handles is on the engine allow-list (else the connection drops it as "jenis")', async () => {
  const { ALLOWED_KINDS } = await import('../../protocol/src/index.js');
  for (const k of Object.keys(svc.work)) assert.ok((ALLOWED_KINDS as readonly string[]).includes(k), `${k} missing from ALLOWED_KINDS`);
});

test('an agent that lists the HypeFrame tools while the chat is being created (OpenCode) gets them, not an empty list', async () => {
  await installAgent('agen-mcp' as never);
  const dump = path.join(DIR, 'alat-saat-new.json');
  saveAgentEnv('agen-mcp', { FAKE_AUTH: JSON.stringify([{ id: 'agent-login', name: 'Log in' }]), FAKE_MCP_AT_NEW: dump });
  assert.equal(await loginAgent('agen-mcp', { ask: async () => null, say: () => undefined }), true);
  const tools = [{ name: 'create_project', description: 'x', inputSchema: { type: 'object' } }];
  await svc.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-mcp', projectId: 'mcp_1', alat: tools, tab: 'T1' }));
  // photo/report 2026-12-02: OpenCode had no HypeFrame tools: the tab's route was registered after session/new
  assert.deepEqual(JSON.parse(fs.readFileSync(dump, 'utf8')), ['create_project', 'add_file_from_computer']);
});

test('install + login (agent method) marks the agent ready', async () => {
  await installAgent('agen-uji' as never);
  assert.equal(await loginAgent('agen-uji', { ask: async () => null, say: () => undefined }), true);
  // terminal: true only where this engine has a pseudo terminal (Bun, or Linux with `script`; see terminal.test.ts)
  const { ptySupported } = await import('../src/agent/terminal.js');
  assert.deepEqual(svc.capabilities().find((x) => x.id === 'agen-uji'), { id: 'agen-uji', nama: 'Agen Uji', siap: true, ...(ptySupported() ? { terminal: true } : {}) });
});

test("login uses the agent's own account sign-in (Google, ChatGPT) before an API key it also offers", async () => {
  await installAgent('agen-masuk' as never);
  // like Antigravity / Codex: an API-key method listed first, and the account login
  saveAgentEnv('agen-masuk', { FAKE_AUTH: JSON.stringify([{ id: 'gemini-api-key', name: 'Use a Gemini API key', type: 'env_var', varName: 'GEMINI_API_KEY' }, { id: 'oauth-personal', name: 'Log in with Google' }]) });
  let asked = 0;
  assert.equal(await loginAgent('agen-masuk', { ask: async () => (asked++, null), say: () => undefined }), true);
  assert.equal(asked, 0, 'no API key asked for');
});

test('terminal login (Antigravity on a phone): the link the agent opens reaches the phone browser while the login still runs', async () => {
  await installAgent('agen-terminal' as never);
  const opened = path.join(DIR, 'dibuka-terminal');
  const link = 'https://accounts.google.com/o/oauth2/auth?client_id=x&redirect_uri=http%3A%2F%2Flocalhost%3A8085';
  saveAgentEnv('agen-terminal', { FAKE_AUTH: JSON.stringify([{ id: 'login', name: 'Sign in with Google', type: 'terminal', args: ['--masuk'] }]), FAKE_LINK: link, FAKE_OPEN_FILE: openFile(), FAKE_OPENED: opened });
  const got: string[] = [];
  // like loginOne on Android: the engine watches the file xdg-open writes to; the agent waits for the browser
  const stop = watchOpenRequests((url) => (got.push(url), fs.writeFileSync(opened, url)), 50);
  try {
    assert.equal(await loginAgent('agen-terminal', { ask: async () => null, say: () => undefined }), true);
  } finally {
    stop();
  }
  assert.deepEqual(got, [link]);
});

test("a sign-in link the agent only prints (on stderr) is passed on to be opened and shown", async () => {
  await installAgent('agen-tautan' as never);
  const opened = path.join(DIR, 'dibuka-tautan');
  const link = 'https://auth.openai.com/oauth/authorize?client_id=x&state=y';
  saveAgentEnv('agen-tautan', { FAKE_AUTH: JSON.stringify([{ id: 'oauth', name: 'Log in with ChatGPT' }]), FAKE_ERRLINK: link, FAKE_OPENED: opened });
  const links: string[] = [];
  const io = { ask: async () => null, say: () => undefined, link: (u: string) => void (links.push(u), fs.writeFileSync(opened, u)) };
  assert.equal(await loginAgent('agen-tautan', io), true);
  assert.deepEqual(links, [link]);
});

test("signing an agent out uses the agent's own logout (ACP); saved keys go too; without logout the user is told how to switch", async () => {
  await installAgent('agen-keluar' as never);
  const tanda = path.join(DIR, 'agen-keluar-logout');
  saveAgentEnv('agen-keluar', { FAKE_AUTH: JSON.stringify([{ id: 'oauth', name: 'Log in' }]), FAKE_LOGOUT: '1', FAKE_LOGOUT_FILE: tanda, OPENAI_API_KEY: 'sk-rahasia' });
  assert.equal(await loginAgent('agen-keluar', { ask: async () => null, say: () => undefined }), true);
  const env = () => JSON.parse(fs.readFileSync(path.join(DIR, 'agen', 'agen-keluar', 'env.json'), 'utf8'));
  const siap = () => JSON.parse(fs.readFileSync(path.join(DIR, 'agen', 'agen-keluar', 'agent.json'), 'utf8')).ready;
  assert.equal(await logoutAgent('agen-keluar'), 'signed-out');
  assert.ok(fs.existsSync(tanda), 'the agent was asked to log out');
  assert.equal(env().OPENAI_API_KEY, undefined, 'the saved key is gone');
  assert.equal(env().FAKE_LOGOUT, '1', 'other settings stay');
  assert.equal(siap(), false, 'needs a login again');
  // an agent without logout and without saved keys: nothing to do here, the answer says so
  saveAgentEnv('agen-keluar', { FAKE_LOGOUT: '0' });
  assert.equal(await logoutAgent('agen-keluar'), 'unsupported');
});

test('signing in from HypeFrame Web (Antigravity-style): the Google link and the code prompt reach the web; the code is typed in for the user', async () => {
  await installAgent('agen-kode' as never);
  saveAgentEnv('agen-kode', { FAKE_AUTH: JSON.stringify([{ id: 'login', name: 'Sign in with Google', type: 'terminal', args: ['--masuk-kode'] }]) });
  const akun = (aksi: string, extra: Record<string, unknown> = {}) => svc.work['agen.akun'](cmd('agen.akun', { agentId: 'agen-kode', aksi, ...extra })) as Promise<any>;
  const tunggu = (tahap: string) =>
    until(async () => {
      const s = await akun('status');
      return s.tahap === tahap ? s : undefined;
    }, 20_000);
  // a wrong code: the login fails and says so
  await akun('masuk');
  const k1 = await tunggu('kode');
  assert.match(k1.tautan, /^https:\/\/accounts\.google\.com\//);
  await akun('kode', { kode: 'salah' });
  const g = await tunggu('gagal');
  assert.match(g.pesan, /invalid authorization code/i);
  // the right code: signed in, ready for chats
  await akun('masuk');
  await tunggu('kode');
  await akun('kode', { kode: 'KODE-BENAR' });
  await tunggu('selesai');
  assert.equal(readInstalledReady('agen-kode'), true);
});

test('signing out from HypeFrame Web; a running agent is restarted when its account changed on the device', async () => {
  const r = await svc.work['agen.akun'](cmd('agen.akun', { agentId: 'agen-kode', aksi: 'keluar' }));
  assert.equal((r as any).hasil, 'unsupported', 'the fake agent offers no logout and has no saved key');
  // a chat runs; the agent's account files change (another terminal logged in again): the agent restarts
  const from = news.length;
  await svc.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-kode', projectId: 'akun_1', alat: [], tab: 'T1' }));
  assert.deepEqual(svc.checkAccounts(), []);
  await new Promise((ok) => setTimeout(ok, 30));
  saveAgentEnv('agen-kode', { HF_UJI_AKUN: String(Date.now()) });
  assert.deepEqual(svc.checkAccounts(), ['Agen Kode']);
  // the web is told why (it starts the chat again by itself)
  const n = await until(() => news.slice(from).find((x) => x.kind === 'agen' && x.body.agentId === 'agen-kode' && 'berhenti' in x.body));
  assert.equal(n.body.akun, true);
});

test('OpenCode own API from HypeFrame Web: the model list is read on the device', async () => {
  const srv2 = http.createServer((q, r) => (q.url === '/v1/models' ? r.writeHead(200, { 'content-type': 'application/json' }).end('{"data":[{"id":"m-satu"},{"id":"m-dua"}]}') : r.writeHead(404).end()));
  await new Promise<void>((ok) => srv2.listen(0, '127.0.0.1', ok));
  try {
    const r = (await svc.work['agen.akun'](cmd('agen.akun', { agentId: 'opencode', aksi: 'api-model', url: `http://127.0.0.1:${(srv2.address() as AddressInfo).port}/v1`, kunci: '' }))) as any;
    assert.deepEqual(r.model, ['m-dua', 'm-satu']);
  } finally {
    srv2.close();
  }
});

test('an agent that only offers an API key: a key already in the shell is used only after the user agrees, or with a notice', async () => {
  await installAgent('agen-kunci' as never);
  saveAgentEnv('agen-kunci', { FAKE_AUTH: JSON.stringify([{ id: 'api-key', name: 'API key', type: 'env_var', varName: 'HF_UJI_KUNCI' }]) });
  const saved = () => JSON.parse(fs.readFileSync(path.join(DIR, 'agen', 'agen-kunci', 'env.json'), 'utf8')).HF_UJI_KUNCI;
  process.env.HF_UJI_KUNCI = 'dari-shell';
  const said: string[] = [];
  try {
    await loginAgent('agen-kunci', { ask: async () => 'diketik', say: (s) => void said.push(s), confirm: async () => false });
    assert.equal(saved(), 'diketik');
    await loginAgent('agen-kunci', { ask: async () => null, say: (s) => void said.push(s), confirm: async () => true });
    assert.equal(saved(), 'dari-shell');
    said.length = 0;
    saveAgentEnv('agen-kunci', { HF_UJI_KUNCI: 'lama' });
    await loginAgent('agen-kunci', { ask: async () => null, say: (s) => void said.push(s) });
    assert.equal(saved(), 'dari-shell');
    assert.ok(said.some((s) => /HF_UJI_KUNCI/.test(s)), 'without a way to ask, the user is told which key was used');
  } finally {
    delete process.env.HF_UJI_KUNCI;
  }
});

test('chat from the web: stream, permission, HypeFrame tool through the bridge, done', async () => {
  const tools = [{ name: 'create_project', description: 'x', inputSchema: { type: 'object' } }];
  const { sessionId, nama, sibuk, dimuat } = await svc.work['agen.mulai']({ t: 'perintah', dari: 'tabA', id: '1', jenis: 'agen.mulai', agentId: 'agen-uji', projectId: 'proyek_x', alat: tools, tab: 'T1' });
  assert.equal(nama, 'Agen Uji');
  assert.equal(sibuk, false);
  assert.equal(dimuat, 'baru');
  await svc.work['agen.kirim']({ t: 'perintah', dari: 'tabA', id: '2', jenis: 'agen.kirim', sessionId, teks: 'buat' });
  const izin = await until(() => news.find((n) => n.body.sessionId === sessionId && n.body.izin)?.body.izin);
  assert.equal(izin.judul, 'Edit a.txt');
  await svc.work['agen.izin']({ t: 'perintah', dari: 'tabA', id: '3', jenis: 'agen.izin', sessionId, izinId: izin.id, optionId: 'ok' });
  const selesai = await until(() => news.find((n) => n.body.sessionId === sessionId && n.body.selesai)?.body.selesai, 30_000);
  assert.equal(selesai, 'end_turn');
  const teks = news.filter((n) => n.body.sessionId === sessionId && n.body.update).flatMap((n) => n.body.update).map((u: any) => u?.content?.text ?? '').join('');
  assert.equal(teks.length, 2000);
  assert.ok(news.filter((n) => n.body.update).length <= 25);
  assert.equal(news.filter((n) => n.body.izin).length, 1, 'the out-of-folder permission never reached the web');
  assert.deepEqual(requests, [{ ke: 'tabA', kind: 'alat', body: { nama: 'create_project', arg: { name: 'Dari Agen' } } }]);
});

test('tab gone: the tool call answers with a clear error within 5 s', async () => {
  answer = { ok: false, error: 'tab' };
  const t0 = Date.now();
  const j = await callTool(toolUrl());
  assert.ok(Date.now() - t0 < 5000);
  assert.equal(j.result.isError, true);
  assert.match(j.result.content[0].text, /HypeFrame Web/);
  // the engine terminal says so too (the user may be looking there, not at the agent)
  assert.deepEqual(toolErrors, ['tab']);
  const j2 = await callTool(toolUrl().replace(/\/[^/]+$/, '/tidakada0000'));
  assert.equal(j2.result.isError, true);
  assert.deepEqual(toolErrors, ['tab', 'tab']);
  answer = { isError: false, content: [{ type: 'text', text: 'ok' }] };
});

test('the local MCP route needs the key', async () => {
  const r = await fetch(toolUrl(), { method: 'POST', headers: { authorization: 'Bearer salah', 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  assert.equal(r.status, 401);
});

test('tool calls follow the tab of their own session: a re-attach from another tab does not re-point, the same tab (reload) and a sent message do', async () => {
  const alat = [{ name: 'list_projects', description: 'x', inputSchema: { type: 'object' } }];
  const a = await svc.work['agen.mulai']({ t: 'perintah', dari: 'tabA', id: '1', jenis: 'agen.mulai', agentId: 'agen-uji', projectId: 'proyek_r', alat, tab: 'T1' });
  const url = toolUrl();
  const lagi = (dari: string, tab: string) => svc.work['agen.mulai']({ t: 'perintah', dari, id: '1', jenis: 'agen.mulai', agentId: 'agen-uji', projectId: 'proyek_r', alat, tab, resume: a.sessionId });
  const b = await lagi('tabB', 'T2');
  assert.equal(b.sessionId, a.sessionId);
  assert.equal(b.dimuat, 'hidup');
  requests.length = 0;
  await callTool(url);
  assert.equal(requests.at(-1)?.ke, 'tabA', 'another tab opening the chat does not take the tools');
  await lagi('tabC', 'T1');
  await callTool(url);
  assert.equal(requests.at(-1)?.ke, 'tabC', 'the same browser tab after a reload gets them back');
  // a second session in the same project has its own address: it does not steal the first one's tab
  const c = await svc.work['agen.mulai']({ t: 'perintah', dari: 'tabZ', id: '1', jenis: 'agen.mulai', agentId: 'agen-uji', projectId: 'proyek_r', alat, tab: 'T9' });
  assert.notEqual(c.sessionId, a.sessionId);
  await callTool(url);
  assert.equal(requests.at(-1)?.ke, 'tabC');
});

test('tool arguments too large for the relay are refused before they are sent', async () => {
  requests.length = 0;
  const j = await callTool(toolUrl(), { isi: 'x'.repeat(260 * 1024) });
  assert.equal(j.result.isError, true);
  assert.match(j.result.content[0].text, /too large/i);
  assert.equal(requests.length, 0);
});

test('packing measures bytes, slims tool results (images, raw input/output) and never sends a message over 180 KB', () => {
  const many = Array.from({ length: 5000 }, () => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'abc' } }));
  const parts = packUpdates([...many, { sessionUpdate: 'tool_call', toolCallId: 't', title: 'x'.repeat(200_000) }, ...many]);
  for (const p of parts) assert.ok(Buffer.byteLength(JSON.stringify(p)) <= 180 * 1024);
  const img = {
    sessionUpdate: 'tool_call_update',
    toolCallId: 't2',
    status: 'completed',
    title: 'preview_motion',
    content: [{ type: 'content', content: { type: 'image', data: 'A'.repeat(400_000), mimeType: 'image/png' } }, { type: 'content', content: { type: 'text', text: 'siap' } }],
    rawOutput: { x: 'y'.repeat(300_000) },
    rawInput: { code: 'z'.repeat(300_000) },
  };
  const wide = [{ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'é'.repeat(250_000) } }];
  const parts2 = packUpdates([img, ...wide]);
  for (const p of parts2) assert.ok(Buffer.byteLength(JSON.stringify(p)) <= 180 * 1024, String(Buffer.byteLength(JSON.stringify(p))));
  const u = parts2.flat().find((x: any) => x.sessionUpdate === 'tool_call_update') as any;
  assert.equal(u.status, 'completed');
  assert.ok(!JSON.stringify(u).includes('AAAA') && !('rawOutput' in u) && !('rawInput' in u));
  assert.match(JSON.stringify(u), /siap/);
  const text = parts2.flat().filter((x: any) => x.sessionUpdate === 'agent_message_chunk').map((x: any) => x.content.text).join('');
  assert.equal(text.length, 250_000, 'long text is split, not lost');
});

test('engine-wide budget: two sessions streaming slowly share one update message per tick; must-ask permissions say so', async () => {
  await installAgent('agen-pelan' as never);
  saveAgentEnv('agen-pelan', { FAKE_SLOW: '20', FAKE_NOLOC: '1' });
  assert.equal(await loginAgent('agen-pelan', { ask: async () => null, say: () => undefined }), true);
  const alat: unknown[] = [];
  const s1 = (await svc.work['agen.mulai']({ t: 'perintah', dari: 'tabA', id: '1', jenis: 'agen.mulai', agentId: 'agen-pelan', projectId: 'pelan_1', alat, tab: 'T1' })).sessionId;
  const s2 = (await svc.work['agen.mulai']({ t: 'perintah', dari: 'tabA', id: '1', jenis: 'agen.mulai', agentId: 'agen-pelan', projectId: 'pelan_2', alat, tab: 'T1' })).sessionId;
  const mine = (n: { body: any }) => n.body.sessionId === s1 || n.body.sessionId === s2;
  const t0 = Date.now();
  const from = news.length;
  await svc.work['agen.kirim']({ t: 'perintah', dari: 'tabA', id: '2', jenis: 'agen.kirim', sessionId: s1, teks: 'a', tab: 'T1' });
  await svc.work['agen.kirim']({ t: 'perintah', dari: 'tabA', id: '3', jenis: 'agen.kirim', sessionId: s2, teks: 'b', tab: 'T1' });
  for (const sid of [s1, s2]) {
    const izin = await until(() => news.slice(from).find((n) => n.body.sessionId === sid && n.body.izin)?.body.izin, 20_000);
    assert.equal(izin.wajibTanya, true, 'a request without locations must be asked on the web');
    await svc.work['agen.izin']({ t: 'perintah', dari: 'tabA', id: '4', jenis: 'agen.izin', sessionId: sid, izinId: izin.id, optionId: 'ok' });
  }
  for (const sid of [s1, s2]) await until(() => news.slice(from).find((n) => n.body.sessionId === sid && n.body.selesai), 20_000);
  const ms = Date.now() - t0;
  const updates = news.slice(from).filter((n) => mine(n) && n.body.update).length;
  const controls = news.slice(from).filter((n) => mine(n) && !n.body.update).length;
  // without a shared budget each session would send ~150 messages (one per 20 ms chunk)
  assert.ok(updates <= Math.ceil(ms / 200) + controls + 2, `${updates} update messages in ${ms} ms`);
  const text = news.slice(from).filter((n) => n.body.sessionId === s1 && n.body.update).flatMap((n) => n.body.update).map((u: any) => u?.content?.text ?? '').join('');
  assert.equal(text, 'y'.repeat(150), 'nothing is lost');
});

test('a shell command shown for approval keeps its quoting', () => {
  assert.equal(commandText({ sessionId: 's', options: [], toolCall: { toolCallId: 't', kind: 'execute', rawInput: { command: ['bash', '-lc', 'rm -rf "x y"'] } } }), 'bash -lc "rm -rf \\"x y\\""');
  assert.equal(commandText({ sessionId: 's', options: [], toolCall: { toolCallId: 't', kind: 'execute', rawInput: { command: 'ls -la' } } }), 'ls -la');
  assert.equal(commandText({ sessionId: 's', options: [], toolCall: { toolCallId: 't', kind: 'edit' } }), undefined);
});

// like the relay: the command kind always wins over a field of the same name in the body
const cmd = (jenis: string, body: Record<string, unknown>) => ({ t: 'perintah' as const, dari: 'tabA', id: 'x', ...body, jenis });

test('model and mode from the web: offered without modes that skip asking, changed with agen.opsi', async () => {
  await installAgent('agen-pilih' as never);
  saveAgentEnv('agen-pilih', { FAKE_MODELS: '1', FAKE_MODE: 'default', FAKE_QUICK: '1' });
  assert.equal(await loginAgent('agen-pilih', { ask: async () => null, say: () => undefined }), true);
  const a = await svc.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-pilih', projectId: 'pilih_1', alat: [], tab: 'T1' }));
  assert.deepEqual((a as any).opsi.models.availableModels.map((m: any) => m.modelId), ['m1', 'm2']);
  assert.ok(!JSON.stringify((a as any).opsi).includes('bypassPermissions'));
  assert.deepEqual(await svc.work['agen.opsi'](cmd('agen.opsi', { sessionId: a.sessionId, macam: 'model', id: 'model', nilai: 'm2' })), {});
  await assert.rejects(svc.work['agen.opsi'](cmd('agen.opsi', { sessionId: a.sessionId, macam: 'mode', id: 'mode', nilai: 'bypassPermissions' })), /not allowed/i);
  const r = (await svc.work['agen.opsi'](cmd('agen.opsi', { sessionId: a.sessionId, macam: 'opsi', id: 'thought_level', nilai: 'high' }))) as any;
  assert.equal(r.configOptions.find((c: any) => c.id === 'thought_level').currentValue, 'high');
});

test('a choice id the web kept from an older chat (agents like OpenCode make new ids per session) is matched by its name', async () => {
  const a = await svc.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-pilih', projectId: 'pilih_2', alat: [], tab: 'T1' }));
  // photo 2026-12-02: "Model tidak bisa diganti: Invalid params: unknown config option: qtehukxfp52"
  const r = (await svc.work['agen.opsi'](cmd('agen.opsi', { sessionId: a.sessionId, macam: 'opsi', id: 'qtehukxfp52', nama: 'Thinking', nilai: 'high' }))) as any;
  assert.equal(r.configOptions.find((c: any) => c.id === 'thought_level').currentValue, 'high');
  // no choice of that name any more: a clear message instead of the agent's "unknown config option"
  await assert.rejects(svc.work['agen.opsi'](cmd('agen.opsi', { sessionId: a.sessionId, macam: 'opsi', id: 'zzz', nama: 'Gaya bicara', nilai: 'x' })), /new chat/i);
});

test('what agents do is reported for the terminal: starting, chat, message, choice, tool, done', async () => {
  const events: any[] = [];
  let p3 = 0;
  const svc3 = createAgentService({ conn, port: () => p3, bridge: bridgeLaunch(), onEvent: (e) => void events.push(e) });
  const srv3 = http.createServer(async (q, r) => {
    if (!(await svc3.route(q, r, new URL(q.url || '/', 'http://x')))) r.writeHead(404).end();
  });
  await new Promise<void>((ok) => srv3.listen(0, '127.0.0.1', ok));
  p3 = (srv3.address() as AddressInfo).port;
  try {
    const a = await svc3.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-pilih', projectId: 'lapor_1', alat: [{ name: 'list_projects', description: 'x', inputSchema: { type: 'object' } }], tab: 'T1' }));
    assert.deepEqual(events.map((e) => e.type), ['starting', 'ready', 'chat']);
    assert.ok(events.every((e) => e.agent === 'Agen Pilih'));
    assert.equal(typeof events[1].ms, 'number');
    // the same chat picked up again by the same tab (a reconnect) is not reported twice
    await svc3.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-pilih', projectId: 'lapor_1', alat: [], tab: 'T1', resume: a.sessionId }));
    assert.equal(events.filter((e) => e.type === 'chat').length, 1);
    await svc3.work['agen.kirim'](cmd('agen.kirim', { sessionId: a.sessionId, teks: 'buatkan video promo toko kue 10 detik', tab: 'T1' }));
    await until(() => events.find((e) => e.type === 'done'));
    assert.deepEqual(events.find((e) => e.type === 'message')?.text, 'buatkan video promo toko kue 10 detik');
    assert.equal(events.find((e) => e.type === 'done')?.reason, 'end_turn');
    await svc3.work['agen.opsi'](cmd('agen.opsi', { sessionId: a.sessionId, macam: 'model', id: 'model', nilai: 'm2' }));
    assert.deepEqual(events.find((e) => e.type === 'option'), { type: 'option', agent: 'Agen Pilih', what: 'model', value: 'm2' });
    const url = toolUrl();
    answer = { isError: false, content: [{ type: 'text', text: 'ok' }] };
    await (await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${svc3.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'list_projects', arguments: {} } }) })).json();
    assert.deepEqual(events.find((e) => e.type === 'tool'), { type: 'tool', agent: 'Agen Pilih', tool: 'list_projects', ok: true });
    assert.equal(svc3.activity().chats, 1);
  } finally {
    await svc3.stop();
    srv3.close();
  }
});

test('chat history is kept on the engine, in the project folder, and handed to a tab that has none', async () => {
  const a = await svc.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-pilih', projectId: 'pilih_2', alat: [], tab: 'T1' }));
  await svc.work['agen.kirim'](cmd('agen.kirim', { sessionId: a.sessionId, teks: 'halo riwayat', tab: 'T1' }));
  await until(() => news.find((n) => n.body.sessionId === a.sessionId && n.body.selesai));
  const r = (await svc.work['agen.riwayat'](cmd('agen.riwayat', { sessionId: a.sessionId, projectId: 'pilih_2' }))) as any;
  assert.equal(r.update[0].sessionUpdate, 'user_message_chunk');
  assert.equal(r.update[0].content.text, 'halo riwayat');
  assert.match(r.update.map((u: any) => u?.content?.text ?? '').join(''), /jawab \d+/);
  assert.ok(Buffer.byteLength(JSON.stringify(r)) <= 180 * 1024);
  assert.equal(fs.readdirSync(path.join(DIR, 'proyek', 'pilih_2', 'riwayat')).length, 1, 'saved in the project folder');
  // after the engine restarted the chat is not live, but its history is still on disk
  await svc.stop();
  const lagi = createAgentService({ conn, port: () => port, bridge: bridgeLaunch() });
  const r2 = (await lagi.work['agen.riwayat'](cmd('agen.riwayat', { sessionId: a.sessionId, projectId: 'pilih_2' }))) as any;
  assert.equal(r2.update[0].content.text, 'halo riwayat');
  // another project's chat is not found there, and an unknown chat is simply empty
  assert.deepEqual(((await lagi.work['agen.riwayat'](cmd('agen.riwayat', { sessionId: a.sessionId, projectId: 'pilih_1' }))) as any).update, []);
  assert.deepEqual(((await lagi.work['agen.riwayat'](cmd('agen.riwayat', { sessionId: 'agen-pilih/tidak-ada', projectId: 'pilih_2' }))) as any).update, []);
  await lagi.stop();
});

test('a file the agent made in the project folder reaches the tab as an asset, in pieces under the relay limit', async () => {
  let p2 = 0;
  const svc2 = createAgentService({ conn, port: () => p2, bridge: bridgeLaunch() });
  const srv2 = http.createServer(async (q, r) => {
    if (!(await svc2.route(q, r, new URL(q.url || '/', 'http://x')))) r.writeHead(404).end();
  });
  await new Promise<void>((ok) => srv2.listen(0, '127.0.0.1', ok));
  p2 = (srv2.address() as AddressInfo).port;
  try {
    await svc2.work['agen.mulai'](cmd('agen.mulai', { agentId: 'agen-pilih', projectId: 'proyek_f', alat: [{ name: 'create_project', description: 'x', inputSchema: { type: 'object' } }], tab: 'T1' }));
    const url = toolUrl();
    const call = async (args: unknown) =>
      (await (await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${svc2.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'add_file_from_computer', arguments: args } }) })).json()) as any;
    const list = (await (await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${svc2.key}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) })).json()) as any;
    assert.deepEqual(list.result.tools.map((t: any) => t.name), ['create_project', 'add_file_from_computer']);
    const folder = path.join(DIR, 'proyek', 'proyek_f');
    const big = (await import('node:crypto')).randomBytes(700 * 1024);
    fs.writeFileSync(path.join(folder, 'gambar.png'), big);
    requests.length = 0;
    answer = { isError: false, content: [{ type: 'text', text: 'asset://a1' }] };
    const j = await call({ path: 'gambar.png' });
    assert.equal(j.result.isError, false, JSON.stringify(j));
    assert.match(j.result.content[0].text, /asset:\/\/a1/);
    const parts = requests.filter((r) => r.body.nama === '_berkas');
    assert.ok(parts.length >= 4, String(parts.length));
    for (const p of parts) assert.ok(Buffer.byteLength(JSON.stringify(p.body)) <= 200 * 1024);
    assert.ok(Buffer.concat(parts.map((p) => Buffer.from(p.body.arg.data, 'base64'))).equals(big), 'the pieces add up to the file');
    assert.deepEqual([parts.at(-1)?.body.arg.nama, parts.at(-1)?.body.arg.mime, parts.at(-1)?.body.arg.n], ['gambar.png', 'image/png', parts.length]);
    // outside the folder, too large, or not a media file: refused before anything is sent
    fs.writeFileSync(path.join(DIR, 'luar.png'), 'x');
    const besar = path.join(folder, 'besar.mp4');
    fs.writeFileSync(besar, '');
    fs.truncateSync(besar, 5 * 1024 * 1024);
    fs.writeFileSync(path.join(folder, 'alat.exe'), 'x');
    requests.length = 0;
    for (const p of ['../../luar.png', path.join(DIR, 'luar.png'), 'besar.mp4', 'alat.exe', 'tidak-ada.png']) {
      const k = await call({ path: p });
      assert.equal(k.result.isError, true, p);
    }
    assert.equal(requests.length, 0);
  } finally {
    answer = { isError: false, content: [{ type: 'text', text: 'ok' }] };
    await svc2.stop();
    srv2.close();
  }
});

test.after(async () => {
  await svc.stop();
  srv.close();
  // Windows: a stopped agent can hold its working folder for a moment (EBUSY)
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
