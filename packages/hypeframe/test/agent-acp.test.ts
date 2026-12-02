// ACP client: capabilities offered, streamed updates packed per 100 ms, permissions and file access limited to the
// project folder, agent crash reported and recoverable.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-acp-'));
process.env.HYPEFRAME_DIR = DIR;
const { AgentSessions } = await import('../src/agent/session.js');
const { projectDir } = await import('../src/config/paths.js');

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-agent.mjs');
const agent = { id: 'agen-uji', name: 'Agen Uji', version: '1', launch: { cmd: process.execPath, args: [FAKE], env: {} as Record<string, string> } };

function setup(env: Record<string, string> = {}) {
  const updates: { sessionId: string; n: number; text: string }[] = [];
  const permissions: string[] = [];
  const exits: number[] = [];
  const s = new AgentSessions({
    agent: () => ({ ...agent, launch: { ...agent.launch, env } }),
    mcpServers: () => [],
    onUpdate: (sessionId, list) => updates.push({ sessionId, n: list.length, text: list.map((u: any) => u?.content?.text ?? '').join('') }),
    onPermission: async (_sessionId, req) => (permissions.push(req.toolCall.toolCallId), 'ok'),
    onExit: (_id, code) => exits.push(code ?? -1),
  });
  return { s, updates, permissions, exits };
}

test('initialize offers terminal auth and file access, never terminals; the session runs in the project folder', async () => {
  const { s } = setup();
  const { sessionId, init, raw } = await s.open({ agentId: 'agen-uji', projectId: 'proyek_a' });
  const echo = raw._echo;
  assert.equal((init._echo as any).clientCapabilities.auth.terminal, true);
  assert.equal((init._echo as any).clientCapabilities.terminal, false);
  assert.deepEqual((init._echo as any).clientCapabilities.fs, { readTextFile: true, writeTextFile: true });
  assert.equal((init._echo as any).clientInfo.name, 'hypeframe');
  assert.equal(path.resolve(echo.cwd), path.resolve(projectDir('proyek_a')));
  assert.ok(fs.existsSync(path.join(projectDir('proyek_a'), 'AGENTS.md')));
  assert.ok(sessionId);
  await s.stopAll();
});

test('prompt: updates packed per 100 ms, permission inside asked, outside refused, files outside refused', async () => {
  const { s, updates, permissions } = setup();
  const { sessionId } = await s.open({ agentId: 'agen-uji', projectId: 'proyek_b' });
  const t0 = Date.now();
  const r = await s.prompt(sessionId, 'halo');
  assert.equal(r.stopReason, 'end_turn');
  assert.ok(updates.length >= 1 && updates.length <= 25, `onUpdate called ${updates.length} times`);
  assert.equal(updates.map((u) => u.text).join('').length, 2000);
  assert.ok(Date.now() - t0 < 5000);
  assert.deepEqual(permissions, ['t1'], 'only the in-folder permission reaches the user');
  assert.deepEqual((r._hasil as any).dalam, { outcome: { outcome: 'selected', optionId: 'ok' } });
  assert.deepEqual((r._hasil as any).luar, { outcome: { outcome: 'selected', optionId: 'no' } });
  assert.ok((r._hasil as any).tulisLuar.error, 'write outside the folder is an error');
  assert.ok(!fs.existsSync(path.join(projectDir('proyek_b'), '..', 'bocor.txt')));
  assert.ok(!(r._hasil as any).tulisDalam.error);
  assert.equal((r._hasil as any).baca.content, 'halo');
  await s.stopAll();
});

test('an agent that crashes is reported, and the next open starts a new process', async () => {
  const crash = setup({ FAKE_CRASH: '1' });
  const { sessionId } = await crash.s.open({ agentId: 'agen-uji', projectId: 'proyek_c' });
  await assert.rejects(crash.s.prompt(sessionId, 'halo'));
  await new Promise((ok) => setTimeout(ok, 200));
  assert.deepEqual(crash.exits, [3]);
  const again = await crash.s.open({ agentId: 'agen-uji', projectId: 'proyek_c' });
  assert.ok(again.sessionId);
  await crash.s.stopAll();
});

test('an agent that exits at once fails its start; the engine does not crash (EPIPE on its closed stdin)', async () => {
  const { AcpProcess } = await import('../src/agent/acp.js');
  // a program that closes stdin and exits before reading anything, started many times to hit the race
  const quitter = { ...agent, launch: { cmd: process.execPath, args: ['-e', 'process.stdin.destroy(); process.exit(0)'], env: {} } };
  let uncaught: unknown = null;
  const catcher = (e: unknown) => (uncaught = e);
  process.on('uncaughtException', catcher);
  try {
    for (let i = 0; i < 5; i++) {
      const p = new AcpProcess();
      await assert.rejects(p.start(quitter, DIR, {}, 10_000));
    }
    await new Promise((ok) => setTimeout(ok, 300));
    assert.equal(uncaught, null, String(uncaught));
  } finally {
    process.off('uncaughtException', catcher);
  }
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
