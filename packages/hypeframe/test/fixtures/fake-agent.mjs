// A tiny ACP v1 agent for tests: JSON-RPC 2.0, one message per line on stdin/stdout.
//   FAKE_AUTH   JSON authMethods to advertise
//   FAKE_CRASH  "1" = exit in the middle of a prompt
//   FAKE_TOOL   "1" = during a prompt, call the HypeFrame MCP server from session/new (command + args) once
//   FAKE_TOOL_ARGS   JSON arguments for that create_project call (default {"name":"Dari Agen"})
//   FAKE_TOOL_DELAY  ms to wait before the tool call, from the session's 2nd prompt on (web e2e: close the tab first)
//   FAKE_KIND   kind of the in-folder permission: "edit" (default, "Edit a.txt") or "execute" ("echo halo")
//   FAKE_DUMP   file to write the session's mcpServers to (web e2e: call the HypeFrame tool route outside a turn)
//   FAKE_HANG   "init" or "new": never answer initialize / session/new (a stuck agent)
//   FAKE_NEWFAIL  session/new answers an error with this message (data { reason: "uji" }) after printing a stderr line
//   FAKE_MODE   current mode in session/new results (modes: default, acceptEdits, bypassPermissions); set_mode is
//               echoed back as a current_mode_update
//   FAKE_LOAD   "1": supports session/load (replays one message; loads are counted in the prompt result)
//   FAKE_NOLOC  "1": the prompt's first permission request has no locations (kind "read")
//   FAKE_SLOW   ms between 150 single-letter chunks ("y") instead of 2000 at once (message budget test)
//   FAKE_SID    every session/new answers this same session id (two agents returning the same id)
//   FAKE_MODELS "1": session/new also reports models (m1, m2) and configOptions (thought_level, and a "mode" select
//               that offers bypassPermissions); set_model / set_config_option are answered
//   FAKE_QUICK  "1": a prompt answers end_turn at once (no permissions, no files)
//   FAKE_FILE   "1": in the first prompt, after the create_project call, write gambar.png (a 1x1 PNG with 200 KB of
//               padding) in the project folder and call add_file_from_computer on it
//   FAKE_LINK   with --masuk (terminal login): append this link to FAKE_OPEN_FILE (like xdg-open in the Linux mini)
//               and wait until the file FAKE_OPENED exists (the browser "finished"); exit 0, or 1 after 5 s
//   FAKE_ERRLINK  authenticate prints this link on stderr, then waits for FAKE_OPENED (up to 5 s) before answering
//   FAKE_LOGOUT  "1": advertises auth.logout (ACP v1) and answers `logout` by writing the file FAKE_LOGOUT_FILE
//   FAKE_MCP_AT_NEW  file: like OpenCode, connects to the MCP server during session/new (initialize + tools/list)
//                    and writes the tool names it got there, before answering
//   HYPEFRAME_TUI  "1" (set by the engine's full terminal, 0.9.3): act as a terminal program instead of ACP: print
//                  "TUI siap <cols>x<rows> tty=<0|1> alat=<ada|tidak>", echo each line as "dapat: <line>", print
//                  "ukuran <cols>x<rows>" on resize, exit 3 on the line "keluar"
// The prompt result carries _hasil so tests can see what the client answered, and _pid (which process answered).
// initialize answers _cwd (the working folder the process was started in).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const waitOpened = async () => {
  for (const end = Date.now() + 5000; Date.now() < end; await new Promise((ok) => setTimeout(ok, 50))) if (fs.existsSync(process.env.FAKE_OPENED)) return true;
  return false;
};
if (process.env.HYPEFRAME_TUI === '1') {
  // asked from the terminal each time (Windows does not always announce a new size to a program reading lines)
  const size = () => {
    const [c, r] = process.stdout.getWindowSize?.() ?? [process.stdout.columns ?? 0, process.stdout.rows ?? 0];
    return `${c}x${r}`;
  };
  process.stdout.write(`TUI siap ${size()} tty=${process.stdout.isTTY ? 1 : 0} alat=${process.env.HF_MCP_URL ? 'ada' : 'tidak'}\r\n`);
  process.stdout.on('resize', () => process.stdout.write(`ukuran ${size()}\r\n`));
  readline.createInterface({ input: process.stdin }).on('line', (l) => {
    if (l.trim() === 'keluar') process.exit(3);
    process.stdout.write(`dapat: ${l.trim()} ${size()}\r\n`);
  });
  await new Promise(() => undefined);
}
if (process.argv.includes('--masuk')) {
  fs.appendFileSync(process.env.FAKE_OPEN_FILE, `${process.env.FAKE_LINK}\n`);
  process.exit((await waitOpened()) ? 0 : 1);
}
// --masuk-kode: like Antigravity's terminal login: a Google link, then "paste the authorization code" and one line in
if (process.argv.includes('--masuk-kode')) {
  process.stdout.write(`Open this link in a browser to log in with Google:\n\n  https://accounts.google.com/o/oauth2/auth?client_id=uji&state=abc\n\nThen paste the authorization code, or the full URL of the page you land on, and press Enter: `);
  const baris = await new Promise((ok) => readline.createInterface({ input: process.stdin }).once('line', ok));
  if (String(baris).trim() === 'KODE-BENAR') (process.stdout.write('\nLogged in as uji@contoh.id.\n'), process.exit(0));
  process.stdout.write('\nError: invalid authorization code\n');
  process.exit(1);
}

let nextId = 1000;
let loads = 0;
const pending = new Map();
const sessions = new Map();
const send = (m) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
const request = (method, params) => new Promise((ok) => (pending.set(++nextId, ok), send({ id: nextId, method, params })));

/** Call one MCP tool through the stdio MCP server the client configured (initialize, tools/list, tools/call). */
function callMcp(server, name, args) {
  return new Promise((ok) => {
    const env = { ...process.env };
    for (const e of server.env || []) env[e.name] = e.value;
    const p = spawn(server.command, server.args || [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    const rl = readline.createInterface({ input: p.stdout });
    const results = new Map();
    rl.on('line', (l) => {
      const m = JSON.parse(l);
      results.set(m.id, m);
      if (m.id === 3) (p.kill(), ok({ init: results.get(1), list: results.get(2), call: m }));
    });
    const w = (m) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...m })}\n`);
    w({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '1' } } });
    w({ method: 'notifications/initialized' });
    w({ id: 2, method: 'tools/list', params: {} });
    w({ id: 3, method: 'tools/call', params: { name, arguments: args } });
  });
}

/** initialize + tools/list on an MCP server (what an agent does when it connects at session/new). */
function listMcp(server) {
  return new Promise((ok) => {
    const env = { ...process.env };
    for (const e of server.env || []) env[e.name] = e.value;
    const p = spawn(server.command, server.args || [], { env, stdio: ['pipe', 'pipe', 'inherit'] });
    readline.createInterface({ input: p.stdout }).on('line', (l) => {
      const r = JSON.parse(l);
      if (r.id === 2) (p.kill(), ok(r));
    });
    const w = (x) => p.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...x })}\n`);
    w({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'fake', version: '1' } } });
    w({ method: 'notifications/initialized' });
    w({ id: 2, method: 'tools/list', params: {} });
  });
}

readline.createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.id !== undefined && !m.method) {
    const ok = pending.get(m.id);
    pending.delete(m.id);
    return ok?.(m);
  }
  if (m.method === 'initialize') {
    if (process.env.FAKE_HANG === 'init') return;
    return send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: process.env.FAKE_LOAD === '1', ...(process.env.FAKE_LOGOUT === '1' ? { auth: { logout: {} } } : {}) }, authMethods: process.env.FAKE_AUTH ? JSON.parse(process.env.FAKE_AUTH) : [], agentInfo: { name: 'fake', version: '1' }, _echo: m.params, _cwd: process.cwd() } });
  }
  if (m.method === 'logout' && process.env.FAKE_LOGOUT === '1') {
    fs.writeFileSync(process.env.FAKE_LOGOUT_FILE, 'keluar');
    return send({ id: m.id, result: {} });
  }
  if (m.method === 'authenticate') {
    if (process.env.FAKE_ERRLINK) {
      process.stderr.write(`Open this link to sign in:\n  ${process.env.FAKE_ERRLINK}\n`);
      if (!(await waitOpened())) return send({ id: m.id, error: { code: -32000, message: 'not signed in' } });
    }
    return send({ id: m.id, result: {} });
  }
  const config = (thought = 'low') => [
    { id: 'thought_level', name: 'Thinking', type: 'select', currentValue: thought, options: [{ value: 'low', name: 'Low' }, { value: 'high', name: 'High' }] },
    { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: 'default', options: [{ value: 'default', name: 'Ask' }, { value: 'bypassPermissions', name: 'Bypass' }] },
  ];
  const models = () => (process.env.FAKE_MODELS === '1' ? { models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'Model 1' }, { modelId: 'm2', name: 'Model 2' }] }, configOptions: config() } : {});
  const modes = () => ({ ...(process.env.FAKE_MODE ? { modes: { currentModeId: process.env.FAKE_MODE, availableModes: ['default', 'acceptEdits', 'bypassPermissions'].map((x) => ({ id: x, name: x })) } } : {}), ...models() });
  if (m.method === 'session/set_model') return send({ id: m.id, result: {} });
  if (m.method === 'session/set_config_option') return send({ id: m.id, result: { configOptions: config(m.params.configId === 'thought_level' ? m.params.value : 'low') } });
  if (m.method === 'session/new') {
    if (process.env.FAKE_HANG === 'new') return;
    if (process.env.FAKE_NEWFAIL) {
      process.stderr.write('agen palsu: sesi ditolak\n');
      return send({ id: m.id, error: { code: -32603, message: process.env.FAKE_NEWFAIL, data: { reason: 'uji' } } });
    }
    if (process.env.FAKE_MCP_AT_NEW && m.params.mcpServers?.[0]) {
      const r = await listMcp(m.params.mcpServers[0]);
      fs.writeFileSync(process.env.FAKE_MCP_AT_NEW, JSON.stringify((r?.result?.tools ?? []).map((t) => t.name)));
    }
    const id = process.env.FAKE_SID || `s${process.pid}-${sessions.size + 1}`; // unique across agent processes, like the UUIDs real agents use
    sessions.set(id, m.params);
    if (process.env.FAKE_DUMP) (await import('node:fs')).writeFileSync(process.env.FAKE_DUMP, JSON.stringify(m.params.mcpServers ?? []));
    return send({ id: m.id, result: { sessionId: id, ...modes(), _echo: m.params } });
  }
  if (m.method === 'session/load') {
    loads++;
    sessions.set(m.params.sessionId, { ...m.params, prompts: sessions.get(m.params.sessionId)?.prompts ?? 0 });
    send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'riwayat' } } } });
    return send({ id: m.id, result: { ...modes() } });
  }
  if (m.method === 'session/set_mode') {
    send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'current_mode_update', currentModeId: m.params.modeId } } });
    return send({ id: m.id, result: {} });
  }
  if (m.method === 'session/cancel') return;
  if (m.method === 'session/prompt') {
    const s = sessions.get(m.params.sessionId);
    s.prompts = (s.prompts ?? 0) + 1;
    if (process.env.FAKE_CRASH === '1') process.exit(3);
    if (process.env.FAKE_QUICK === '1') {
      send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `jawab ${process.pid}` } } } });
      return send({ id: m.id, result: { stopReason: 'end_turn', _pid: process.pid } });
    }
    if (process.env.FAKE_FILE === '1') send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'menimbang langkah' } } } });
    if (process.env.FAKE_SLOW)
      for (let i = 0; i < 150; i++) {
        send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'y' } } } });
        await new Promise((ok) => setTimeout(ok, Number(process.env.FAKE_SLOW)));
      }
    else for (let i = 0; i < 2000; i++) send({ method: 'session/update', params: { sessionId: m.params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } } } });
    const opsi = [{ optionId: 'ok', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }];
    if (process.env.FAKE_NOLOC === '1') {
      const r = await request('session/request_permission', { sessionId: m.params.sessionId, toolCall: { toolCallId: 't0', title: 'Read some file', kind: 'read' }, options: opsi });
      return send({ id: m.id, result: { stopReason: 'end_turn', _hasil: { tanpaLokasi: r.result, loads } } });
    }
    const exec = process.env.FAKE_KIND === 'execute';
    const tc = exec ? { title: 'echo halo', kind: 'execute', rawInput: { command: 'echo halo' } } : { title: 'Edit a.txt', kind: 'edit' };
    const dalam = await request('session/request_permission', { sessionId: m.params.sessionId, toolCall: { toolCallId: 't1', ...tc, locations: [{ path: path.join(s.cwd, 'a.txt') }] }, options: opsi });
    const luarPath = process.platform === 'win32' ? 'C:\\Windows\\win.ini' : '/etc/passwd';
    const luar = await request('session/request_permission', { sessionId: m.params.sessionId, toolCall: { toolCallId: 't2', title: 'Read secrets', kind: 'read', locations: [{ path: luarPath }] }, options: opsi });
    const tulisLuar = await request('fs/write_text_file', { sessionId: m.params.sessionId, path: path.join(s.cwd, '..', 'bocor.txt'), content: 'x' });
    const tulisDalam = await request('fs/write_text_file', { sessionId: m.params.sessionId, path: path.join(s.cwd, 'catatan.txt'), content: 'halo' });
    const baca = await request('fs/read_text_file', { sessionId: m.params.sessionId, path: path.join(s.cwd, 'catatan.txt') });
    if (s.prompts > 1 && process.env.FAKE_TOOL_DELAY) await new Promise((ok) => setTimeout(ok, Number(process.env.FAKE_TOOL_DELAY)));
    const args = process.env.FAKE_TOOL_ARGS ? JSON.parse(process.env.FAKE_TOOL_ARGS) : { name: 'Dari Agen' };
    const alat = process.env.FAKE_TOOL === '1' && s.mcpServers?.[0] ? await callMcp(s.mcpServers[0], 'create_project', args) : null;
    let berkas = null;
    if (process.env.FAKE_FILE === '1' && s.prompts === 1 && s.mcpServers?.[0]) {
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
      (await import('node:fs')).writeFileSync(path.join(s.cwd, 'gambar.png'), Buffer.concat([png, Buffer.alloc(200 * 1024)]));
      berkas = await callMcp(s.mcpServers[0], 'add_file_from_computer', { path: 'gambar.png' });
    }
    return send({ id: m.id, result: { stopReason: 'end_turn', _hasil: { dalam: dalam.result, luar: luar.result, tulisLuar, tulisDalam, baca: baca.result, alat, berkas } } });
  }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: `Method not found: ${m.method}` } });
});
