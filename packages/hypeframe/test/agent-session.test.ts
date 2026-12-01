// AgentSessions safety and lifecycle (findings of the 2026-12-02 review): a stuck agent times out instead of wedging,
// an open session is re-attached without session/load (no replay storm), a permission request whose location cannot be
// checked must be asked on the web, permissive agent modes are switched back to "default", and a dangling symlink
// cannot be used to write outside the project folder.
import assert from 'node:assert/strict';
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
  assert.ok(Date.now() - t0 < 5000);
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

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
