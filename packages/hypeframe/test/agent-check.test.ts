// After signing in, the engine opens a test chat (session/new) before calling an agent ready. When that fails, the
// agent's own reason is kept (it went to the web as just "try again" before 0.12.2: Antigravity on Google Colab), and
// `hypeframe agent check <id>` shows it from a terminal or a notebook cell.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-cek-agen-'));
process.env.HYPEFRAME_DIR = DIR;
const { checkAgent, whyNotReady } = await import('../src/agent/login.js');
const { RpcError } = await import('../src/agent/acp.js');
const { writeInstalled, saveAgentEnv } = await import('../src/agent/store.js');

const ready = (id: string) => JSON.parse(fs.readFileSync(path.join(DIR, 'agen', id, 'agent.json'), 'utf8')).ready;
function install(id: string, env: Record<string, string>) {
  writeInstalled({ id, name: 'Agen Uji', version: '0.0.1', launch: { cmd: process.execPath, args: [path.join(HERE, 'fixtures', 'fake-agent.mjs')], env: {} }, ready: true } as never);
  saveAgentEnv(id, env);
}

test('the reason: the agent error with its data, the last lines it printed when the error says little, tokens cut', () => {
  assert.equal(whyNotReady(new RpcError(-32603, 'Project not found', { reason: 'uji' })), 'Project not found ({"reason":"uji"})');
  assert.equal(whyNotReady(new RpcError(-32603, 'Internal error'), 'memuat...\nError: GOOGLE_CLOUD_PROJECT is not set\n'), 'Internal error: memuat... Error: GOOGLE_CLOUD_PROJECT is not set');
  assert.equal(whyNotReady(new Error('session/new took longer than 90 s'), 'apa saja'), 'session/new took longer than 90 s');
  assert.equal(whyNotReady(new Error('Agent stopped (exit 1)'), '\x1b[31mlogin expired\x1b[0m\n'), 'Agent stopped (exit 1): login expired');
  const token = `ya29.${'a'.repeat(60)}`;
  assert.ok(!whyNotReady(new Error(`bad token ${token}`)).includes('aaaa'));
  // a settings file the agent names stays readable
  assert.match(whyNotReady(new Error('set `auth.type` in settings.json (/root/.gemini/antigravity-cli/settings.json)')), /\/root\/\.gemini\/antigravity-cli\/settings\.json/);
  assert.ok(whyNotReady(new Error('x'.repeat(50) + ' '.repeat(5) + 'y'.repeat(1000))).length <= 300);
});

test('an agent that cannot open a chat is not ready, and says why', async () => {
  install('agen-tolak', { FAKE_NEWFAIL: 'This account needs a Google Cloud project' });
  const r = await checkAgent('agen-tolak');
  assert.equal(r.ok, false);
  assert.match(r.why ?? '', /This account needs a Google Cloud project/);
  assert.match(r.why ?? '', /"reason":"uji"/);
  assert.equal(ready('agen-tolak'), false);
});

test('an agent that opens a chat is ready', async () => {
  install('agen-oke', {});
  assert.deepEqual(await checkAgent('agen-oke'), { ok: true });
  assert.equal(ready('agen-oke'), true);
  assert.deepEqual(await checkAgent('tidak-ada'), { ok: false, why: 'Agen belum dipasang di mesin ini.' });
  fs.rmSync(DIR, { recursive: true, force: true });
});
