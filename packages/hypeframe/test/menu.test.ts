// The terminal menu for everyday users: few top-level choices in plain words, the technical ones under "Help &
// maintenance", a first-run guide shown once, agents described by the account they use, and short agent names.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-menu-'));
process.env.HYPEFRAME_DIR = DIR;
process.env.HYPEFRAME_LANG = 'id';
const { mainChoices, helpChoices, settingsChoices, needsGuide } = await import('../src/cli/menu.js');
const { resolveAgentId, agentHint } = await import('../src/cli/commands/agent.js');

test('the main menu has the everyday choices only; the technical ones are under help', () => {
  assert.deepEqual(mainChoices({ paired: true, running: false, agentsReady: 1 }).map((o) => o.value), ['start', 'open', 'agent', 'settings', 'help', 'exit']);
  assert.deepEqual(helpChoices().map((o) => o.value), ['guide', 'doctor', 'update', 'bench', 'history', 'clean', 'report', 'back']);
  assert.deepEqual(settingsChoices({ paired: true }).map((o) => o.value), ['config', 'autostart', 'logout', 'back']);
  assert.deepEqual(settingsChoices({ paired: false }).map((o) => o.value), ['config', 'autostart', 'login', 'back']);
});

test('phones get "Videos on the phone" in settings (browser by default, or the phone Chrome); computers do not', async () => {
  const { saveSettings } = await import('../src/config/settings.js');
  const hp = settingsChoices({ paired: true, android: true });
  assert.deepEqual(hp.map((o) => o.value), ['config', 'renderHp', 'autostart', 'logout', 'back']);
  assert.match(String(hp.find((o) => o.value === 'renderHp')?.hint), /browser HP/);
  saveSettings({ renderHp: 'chrome' });
  assert.match(String(settingsChoices({ paired: true, android: true }).find((o) => o.value === 'renderHp')?.hint), /Chrome HP/);
  saveSettings({ renderHp: 'browser' });
  assert.ok(!settingsChoices({ paired: true, android: false }).some((o) => o.value === 'renderHp'));
});

test('the main menu says what is missing in plain words', () => {
  const notPaired = mainChoices({ paired: false, running: false, agentsReady: 0 });
  assert.match(String(notPaired.find((o) => o.value === 'start')?.hint), /akun/);
  assert.match(String(notPaired.find((o) => o.value === 'agent')?.hint), /belum/);
  const ready = mainChoices({ paired: true, running: false, agentsReady: 2 });
  assert.match(String(ready.find((o) => o.value === 'agent')?.hint), /2/);
});

test('the first-run guide shows once, in a terminal only', () => {
  assert.equal(needsGuide({}, true), true);
  assert.equal(needsGuide({ guided: true }, true), false);
  assert.equal(needsGuide({}, false), false);
});

test('agents are described by the account they sign in with, and their state', () => {
  assert.match(agentHint('antigravity-acp', 'none'), /Google/);
  assert.match(agentHint('codex-acp', 'login'), /ChatGPT/);
  assert.match(agentHint('codex-acp', 'ready'), /siap/);
  assert.match(agentHint('opencode', 'none'), /belum dipasang/);
});

test('short agent names work in commands (hypeframe agent add codex)', () => {
  assert.equal(resolveAgentId('codex'), 'codex-acp');
  assert.equal(resolveAgentId('Antigravity'), 'antigravity-acp');
  assert.equal(resolveAgentId('agy'), 'antigravity-acp');
  assert.equal(resolveAgentId('opencode'), 'opencode');
  assert.equal(resolveAgentId('codex-acp'), 'codex-acp');
  assert.equal(resolveAgentId('agen-uji'), 'agen-uji');
});

test('after start, what agents do shows up as plain lines in the terminal', async () => {
  const { logAgentEvent } = await import('../src/cli/commands/start.js');
  const out: string[] = [];
  const write = process.stdout.write.bind(process.stdout);
  const log = console.log;
  process.stdout.write = ((s: string) => (out.push(String(s)), true)) as typeof process.stdout.write;
  console.log = (...a: unknown[]) => void out.push(a.join(' '));
  try {
    const agent = 'Antigravity';
    logAgentEvent({ type: 'starting', agent });
    logAgentEvent({ type: 'ready', agent, ms: 4200 });
    logAgentEvent({ type: 'chat', agent, resumed: false });
    logAgentEvent({ type: 'message', agent, text: 'buatkan video promo\ntoko kue 10 detik dengan musik ceria dan teks besar di tengah layar ya' });
    logAgentEvent({ type: 'tool', agent, tool: 'create_project', ok: true });
    logAgentEvent({ type: 'permission', agent, title: 'x', command: 'ls -la' });
    logAgentEvent({ type: 'answer', agent, allowed: true });
    logAgentEvent({ type: 'done', agent, reason: 'end_turn', ms: 12000 });
    logAgentEvent({ type: 'stopped', agent, code: 1 });
  } finally {
    process.stdout.write = write;
    console.log = log;
  }
  const text = out.join('').replace(/\x1b\[[0-9;]*m/g, '');
  for (const want of ['Menyalakan Antigravity', 'Antigravity siap', 'obrolan dibuka dari HypeFrame Web', 'menerima pesan: “buatkan video promo toko kue', 'memakai alat HypeFrame: create_project', 'minta izin menjalankan: ls -la', 'diizinkan', 'selesai menjawab', 'berhenti (kode 1)'])
    assert.ok(text.includes(want), `${want}\n---\n${text}`);
  assert.ok(!text.includes('\nlayar ya”'), 'a long message is shortened to one line');
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
