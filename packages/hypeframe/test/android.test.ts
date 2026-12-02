// The engine on Android (Termux): Chromium and ffmpeg come from pkg (found on PATH, without `which`), Chromium starts
// without its sandbox, links open with termux-open-url, missing parts name the pkg command, and `hypeframe update`
// runs the installer again (it knows how to install on Termux).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-android-'));
process.env.HYPEFRAME_DIR = DIR;
const { findChrome, prepareChrome, chromePlatformArgs } = await import('../src/render/chrome.js');
const { findFfmpeg, prepareFfmpeg } = await import('../src/render/ffmpeg.js');
const { openCommand } = await import('../src/util/open.js');
const { updateCommand } = await import('../src/cli/commands/maintenance.js');

const withPath = <T>(dir: string, fn: () => T): T => {
  const old = process.env.PATH;
  process.env.PATH = dir;
  try {
    return fn();
  } finally {
    process.env.PATH = old;
  }
};
const program = (dir: string, name: string) => {
  const f = path.join(dir, process.platform === 'win32' ? `${name}.exe` : name);
  fs.writeFileSync(f, '#!/bin/sh\n', { mode: 0o755 });
  return f;
};

test('Chromium from pkg (chromium-browser) is found on PATH even without a `which` program', (t) => {
  // the PATH search is the Linux / Android branch: Windows looks in Program Files, macOS in /Applications
  if (process.platform !== 'linux' && process.platform !== 'android') return t.skip('PATH search is for Linux and Android');
  const bin = fs.mkdtempSync(path.join(DIR, 'bin-'));
  const chromium = program(bin, 'chromium-browser');
  assert.equal(withPath(bin, () => findChrome()), chromium);
});

test('on Android Chromium starts without its sandbox (there is none in Termux); elsewhere nothing changes', () => {
  assert.ok(chromePlatformArgs(true).includes('--no-sandbox'));
  assert.deepEqual(chromePlatformArgs(false), []);
});

test('on Android without Chromium the error names the pkg command instead of trying a download', async () => {
  const old = process.env.HYPEFRAME_CHROME;
  process.env.HYPEFRAME_CHROME = path.join(DIR, 'tidak-ada');
  try {
    await assert.rejects(prepareChrome(path.join(DIR, 'cache'), () => undefined, { android: true }), /pkg install x11-repo && pkg install chromium/);
  } finally {
    if (old === undefined) delete process.env.HYPEFRAME_CHROME;
    else process.env.HYPEFRAME_CHROME = old;
  }
});

test('on Android the system ffmpeg (pkg) is used; without it the error names pkg install ffmpeg', async () => {
  const bin = fs.mkdtempSync(path.join(DIR, 'ff-'));
  const ff = program(bin, 'ffmpeg');
  const cache = path.join(DIR, 'cache');
  const old = process.env.PATH;
  process.env.PATH = bin;
  try {
    assert.equal(await findFfmpeg(cache, 'android-arm64'), ff);
    process.env.PATH = path.join(DIR, 'kosong');
    assert.equal(await findFfmpeg(cache, 'android-arm64'), null);
    await assert.rejects(prepareFfmpeg(cache, () => undefined, 'android-arm64'), /pkg install ffmpeg/);
  } finally {
    process.env.PATH = old;
  }
});

test('links and folders open with termux-open-url / termux-open on Android', () => {
  assert.deepEqual(openCommand('https://hype-frame.com/sambung?kode=ABCD-EFGH', 'android', true), ['termux-open-url', ['https://hype-frame.com/sambung?kode=ABCD-EFGH']]);
  assert.deepEqual(openCommand('/data/data/com.termux/files/home', 'android', false), ['termux-open', ['/data/data/com.termux/files/home']]);
  assert.deepEqual(openCommand('https://x.y/', 'linux', true), ['xdg-open', ['https://x.y/']]);
  assert.deepEqual(openCommand('https://x.y/', 'win32', true), ['explorer.exe', ['https://x.y/']]);
});

test('hypeframe update on Android runs the installer again (npm alone would fail on ffmpeg-static)', () => {
  const [cmd, args] = updateCommand({ standalone: false, android: true, windows: false });
  assert.equal(cmd, 'bash');
  assert.match(args.join(' '), /curl -fsSL https:\/\/hype-frame\.com\/install \| bash/);
  assert.deepEqual(updateCommand({ standalone: false, android: false, windows: false }).slice(0, 2), ['npm', ['i', '-g', 'hypeframe@latest']]);
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
