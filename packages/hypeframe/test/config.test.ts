// Data folder, local account, single-instance lock, settings precedence and argument parsing.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { parseArgs } from '../src/cli/args.js';
import { deleteAccount, maskEmail, readAccount, saveAccount } from '../src/config/account.js';
import { runningPid, singleInstance } from '../src/config/lock.js';
import { dataDir, renderDir } from '../src/config/paths.js';
import { resolveSettings, saveSettings } from '../src/config/settings.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-config-'));
process.env.HYPEFRAME_DIR = DIR;
delete process.env.HYPEFRAME_GATEWAY_URL;
delete process.env.HYPEFRAME_WEB_URL;

test('data folder follows HYPEFRAME_DIR; the 0.1.0 variable still works', () => {
  assert.equal(dataDir(), DIR);
  delete process.env.HYPEFRAME_DIR;
  process.env.HYPEFRAME_MESIN_DIR = DIR;
  assert.equal(dataDir(), DIR);
  process.env.HYPEFRAME_DIR = DIR;
  assert.equal(renderDir(), path.join(DIR, 'kerja', 'render'));
});

test('account is saved, read and deleted (same file name as 0.1.0)', () => {
  assert.equal(readAccount(), null);
  saveAccount({ token: 'hfm_x', id: 'm_1', email: 'a@contoh.id', gateway: 'https://gw' });
  assert.deepEqual(readAccount(), { token: 'hfm_x', id: 'm_1', email: 'a@contoh.id', gateway: 'https://gw' });
  assert.ok(fs.existsSync(path.join(DIR, 'akun.json')));
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(DIR, 'akun.json')).mode & 0o777, 0o600);
  deleteAccount();
  assert.equal(readAccount(), null);
});

test('email is shortened before printing', () => {
  assert.equal(maskEmail('rafi@gmail.com'), 'r***@gmail.com');
  assert.equal(maskEmail(''), '-');
});

test('single instance: the second is refused, then allowed after release', () => {
  const k = singleInstance();
  assert.throws(() => singleInstance(), (e: Error & { code?: string }) => e.code === 'SUDAH_JALAN');
  k.release();
  const k2 = singleInstance();
  k2.release();
});

test('a lock held by a dead process is taken over', () => {
  fs.writeFileSync(path.join(DIR, 'mesin.kunci'), '2147483646');
  assert.equal(runningPid(), null);
  const k = singleInstance();
  assert.equal(fs.readFileSync(path.join(DIR, 'mesin.kunci'), 'utf8'), String(process.pid));
  k.release();
  assert.equal(fs.existsSync(path.join(DIR, 'mesin.kunci')), false);
});

test('settings: flag > environment > settings.json > default', () => {
  assert.equal(resolveSettings().gateway, 'https://api.sairipedia.com');
  assert.equal(resolveSettings().web, 'https://hype-frame.com');
  saveSettings({ web: 'https://a.example', gpu: true, name: 'Studio' });
  assert.equal(resolveSettings().web, 'https://a.example');
  assert.equal(resolveSettings().gpu, true);
  process.env.HYPEFRAME_WEB_URL = 'https://b.example/';
  assert.equal(resolveSettings().web, 'https://b.example');
  assert.equal(resolveSettings({ web: 'https://c.example' }).web, 'https://c.example');
  assert.equal(resolveSettings({ gpu: false }).gpu, false);
  assert.equal(resolveSettings({ name: 'x'.repeat(80) }).name.length, 40);
  delete process.env.HYPEFRAME_WEB_URL;
});

test('arguments: commands, aliases, value flags and 0.1.0 spellings', () => {
  assert.deepEqual(parseArgs([]), { command: null, rest: [], flags: {} });
  assert.equal(parseArgs(['keluar']).command, 'logout');
  const a = parseArgs(['start', '--gpu', '--nama', 'PC', '--tanpa-browser', '--web=http://127.0.0.1:5173']);
  assert.equal(a.command, 'start');
  assert.deepEqual(a.flags, { gpu: true, name: 'PC', noBrowser: true, web: 'http://127.0.0.1:5173' });
  // 0.1.0 had no command: flags alone still start the engine
  const b = parseArgs(['--gateway', 'http://127.0.0.1:9', '--tanpa-browser']);
  assert.equal(b.command, null);
  assert.equal(b.flags.gateway, 'http://127.0.0.1:9');
  assert.deepEqual(parseArgs(['autostart', 'on']).rest, ['on']);
  assert.equal(parseArgs(['--no-gpu']).flags.gpu, false);
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
