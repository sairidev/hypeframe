// AgentSessions safety and lifecycle (findings of the 2026-12-02 review): a stuck agent times out instead of wedging,
// an open session is re-attached without session/load (no replay storm), a permission request whose location cannot be
// checked must be asked on the web, permissive agent modes are switched back to "default", and a dangling symlink
// cannot be used to write outside the project folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-sesi-'));
process.env.HYPEFRAME_DIR = DIR;
const { AgentSessions, insideFolder } = await import('../src/agent/session.js');

const agent = (id: string) => ({ id, name: 'Agen Uji', version: '0.0.1', launch: { cmd: process.execPath, args: [path.join(HERE, 'fixtures', 'fake-agent.mjs')], env: {} }, ready: true });
function sessions(env: Record<string, string>, extra: Record<string, unknown> = {}) {
  const updates: { sessionId: string; u: any }[] = [];
  const asked: { mustAsk: boolean; title: string }[] = [];
  const s = new AgentSessions({
    agent: (id) => agent(id),
    env: () => env,
    mcpServers: () => [],
    onUpdate: (sessionId, list) => list.forEach((u) => updates.push({ sessionId, u })),
    onPermission: async (_sid, req, info) => (asked.push({ mustAsk: !!info?.mustAsk, title: String(req.toolCall.title) }), req.options[0]?.optionId ?? null),
    onExit: () => undefined,
    flushMs: 20,
    ...extra,
  });
  return { s, updates, asked };
}

test('a stuck agent (no answer to initialize) fails within the start timeout and is stopped', async () => {
  const { s } = sessions({ FAKE_HANG: 'init' }, { startTimeoutMs: 800 });
  const t0 = Date.now();
  await assert.rejects(s.open({ agentId: 'hang-init', projectId: 'p1' }), /initialize/);
  // far below the 180 s default (not wedged); generous for a busy machine starting and stopping Node
  assert.ok(Date.now() - t0 < 15_000);
  assert.deepEqual(s.running(), []);
  await s.stopAll();
});

test('a stuck session/new fails within the session timeout; the next open starts a fresh process', async () => {
  const { s } = sessions({ FAKE_HANG: 'new' }, { sessionTimeoutMs: 800 });
  await assert.rejects(s.open({ agentId: 'hang-new', projectId: 'p1' }), /session\/new/);
  assert.deepEqual(s.running(), []);
  await s.stopAll();
});

test('re-opening a live session re-attaches it without session/load; a dead one is loaded', async () => {
  const { s, updates } = sessions({ FAKE_LOAD: '1', FAKE_NOLOC: '1' });
  const a = await s.open({ agentId: 'muat', projectId: 'p1' });
  assert.equal(a.dimuat, 'baru');
  const b = await s.open({ agentId: 'muat', projectId: 'p1', resumeId: a.sessionId });
  assert.equal(b.sessionId, a.sessionId);
  assert.equal(b.dimuat, 'hidup');
  const r = await s.prompt(a.sessionId, 'x');
  assert.equal((r as any)._hasil.loads, 0, 'no session/load for a live session');
  assert.ok(!updates.some((x) => x.u?.sessionUpdate === 'user_message_chunk'), 'no replay');
  assert.equal(s.busy(a.sessionId), false);
  await s.stopAll();
  // after the agent restarted the session is not live any more: it is loaded (and replayed)
  const c = await s.open({ agentId: 'muat', projectId: 'p1', resumeId: a.sessionId });
  assert.equal(c.dimuat, 'load');
  await s.stopAll();
});

test('a permission request without locations reaches the web marked mustAsk', async () => {
  const { s, asked } = sessions({ FAKE_NOLOC: '1' });
  const a = await s.open({ agentId: 'tanpa-lokasi', projectId: 'p1' });
  await s.prompt(a.sessionId, 'x');
  assert.deepEqual(asked, [{ mustAsk: true, title: 'Read some file' }]);
  await s.stopAll();
});

test('a permissive agent mode (acceptEdits, bypassPermissions) is switched to "default" on every new session', async () => {
  for (const mode of ['bypassPermissions', 'acceptEdits']) {
    const { s, updates } = sessions({ FAKE_MODE: mode });
    const a = await s.open({ agentId: `mode-${mode.toLowerCase()}`, projectId: 'p1' });
    const deadline = Date.now() + 3000;
    while (!updates.some((x) => x.u?.sessionUpdate === 'current_mode_update') && Date.now() < deadline) await new Promise((ok) => setTimeout(ok, 50));
    assert.ok(updates.some((x) => x.sessionId === a.sessionId && x.u?.currentModeId === 'default'), mode);
    await s.stopAll();
  }
  const { s, updates } = sessions({ FAKE_MODE: 'default' });
  await s.open({ agentId: 'mode-default', projectId: 'p1' });
  await new Promise((ok) => setTimeout(ok, 300));
  assert.ok(!updates.some((x) => x.u?.sessionUpdate === 'current_mode_update'), 'a safe mode is left alone');
  await s.stopAll();
});

test('a dangling symlink inside the folder does not count as inside', (t) => {
  const folder = fs.mkdtempSync(path.join(DIR, 'f-'));
  const outside = path.join(DIR, 'luar-baru.txt');
  try {
    fs.symlinkSync(outside, path.join(folder, 'tautan.txt'));
  } catch {
    return t.skip('no permission to create symlinks here');
  }
  assert.equal(insideFolder(folder, 'tautan.txt'), false);
  assert.equal(insideFolder(folder, 'biasa.txt'), true);
});

test('two agents that answer the same session id keep separate chats', async () => {
  const { s, updates } = sessions({ FAKE_SID: 'sama', FAKE_QUICK: '1' });
  const a = await s.open({ agentId: 'kembar-a', projectId: 'p1' });
  const b = await s.open({ agentId: 'kembar-b', projectId: 'p2' });
  assert.notEqual(a.sessionId, b.sessionId);
  assert.equal(s.agentOf(a.sessionId), 'kembar-a');
  assert.equal(s.agentOf(b.sessionId), 'kembar-b');
  const ra = (await s.prompt(a.sessionId, 'x')) as any;
  const rb = (await s.prompt(b.sessionId, 'x')) as any;
  assert.notEqual(ra._pid, rb._pid, 'each prompt reaches its own agent');
  assert.ok(updates.some((x) => x.sessionId === b.sessionId && x.u?.content?.text === `jawab ${rb._pid}`), 'updates carry the id the web knows');
  assert.equal((await s.open({ agentId: 'kembar-b', projectId: 'p2', resumeId: b.sessionId })).dimuat, 'hidup');
  await s.stopAll();
});

test('models and modes for the web leave out modes that skip asking; such a mode cannot be chosen', async () => {
  const { s } = sessions({ FAKE_MODE: 'default', FAKE_MODELS: '1' });
  const a = await s.open({ agentId: 'pilihan', projectId: 'p1' });
  const opsi = a.opsi as any;
  assert.deepEqual(opsi.modes.availableModes.map((m: any) => m.id), ['default']);
  assert.deepEqual(opsi.models.availableModels.map((m: any) => m.modelId), ['m1', 'm2']);
  assert.deepEqual(opsi.configOptions.find((c: any) => c.id === 'mode').options.map((o: any) => o.value), ['default']);
  await assert.rejects(s.setOption(a.sessionId, { jenis: 'mode', id: 'mode', nilai: 'bypassPermissions' }), /not allowed/i);
  await assert.rejects(s.setOption(a.sessionId, { jenis: 'opsi', id: 'mode', nilai: 'bypassPermissions' }), /not allowed/i);
  assert.deepEqual(await s.setOption(a.sessionId, { jenis: 'model', id: 'model', nilai: 'm2' }), {});
  const r = (await s.setOption(a.sessionId, { jenis: 'opsi', id: 'thought_level', nilai: 'high' })) as any;
  assert.equal(r.configOptions.find((c: any) => c.id === 'thought_level').currentValue, 'high');
  assert.ok(!JSON.stringify(r).includes('bypassPermissions'));
  await assert.rejects(s.setOption('pilihan/tidak-ada', { jenis: 'model', id: 'model', nilai: 'm2' }), /session/i);
  await s.stopAll();
});

test('the agent process does not start in the folder that holds its saved keys', async () => {
  const { saveAgentEnv } = await import('../src/agent/store.js');
  saveAgentEnv('kerja', { KUNCI: 'rahasia' });
  const { s } = sessions({});
  const a = await s.open({ agentId: 'kerja', projectId: 'p1' });
  const cwd = path.resolve(String((a.init as any)._cwd));
  assert.notEqual(cwd, path.join(DIR, 'agen', 'kerja'));
  assert.ok(!fs.readdirSync(cwd).includes('env.json'), cwd);
  await s.stopAll();
});

test('Windows path forms (UNC share, \\\\?\\ prefix, 8.3 short name) never count an outside file as inside', (t) => {
  if (process.platform !== 'win32') return t.skip('Windows only');
  const folder = fs.mkdtempSync(path.join(DIR, 'win-'));
  const outside = fs.mkdtempSync(path.join(DIR, 'winluar-'));
  const secret = path.join(outside, 'rahasia.txt');
  fs.writeFileSync(secret, 'x');
  const unc = (p: string) => `\\\\localhost\\${p[0]}$${p.slice(2)}`;
  assert.equal(insideFolder(folder, unc(secret)), false);
  assert.equal(insideFolder(folder, `\\\\?\\${secret}`), false);
  assert.equal(insideFolder(folder, `${folder}\\..\\${path.basename(outside)}\\rahasia.txt`), false);
  assert.equal(insideFolder(folder, secret.toUpperCase()), false);
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${outside}") do @echo %~sI"`], { encoding: 'utf8', windowsVerbatimArguments: true });
  const short = String(r.stdout ?? '').trim();
  if (short && short.toLowerCase() !== outside.toLowerCase()) assert.equal(insideFolder(folder, path.join(short, 'rahasia.txt')), false, short);
  // the same forms of a file that IS inside: a plain yes/no, never an exception
  for (const p of [unc(path.join(folder, 'a.txt')), `\\\\?\\${path.join(folder, 'a.txt')}`]) assert.equal(typeof insideFolder(folder, p), 'boolean');
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
