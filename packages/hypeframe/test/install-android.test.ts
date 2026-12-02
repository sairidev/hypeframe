// The curl installer on Android (Termux): sets up Node.js, ffmpeg and Chromium with pkg by itself, then installs
// hypeframe with npm (without install scripts: ffmpeg-static has no Android build). Runs the real `install` script
// against stub pkg / npm / node commands that log what they were asked to do. Needs bash (skipped on Windows).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const INSTALL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'install');
const hasBash = process.platform !== 'win32' && spawnSync('bash', ['--version']).status === 0;

function termux(opts: { node?: string; have?: string[]; env?: Record<string, string>; args?: string[]; noVersion?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-termux-'));
  const stubs = path.join(dir, 'stubs');
  // the Termux data folder (both the F-Droid and the Google Play build are com.termux)
  const prefix = path.join(dir, 'data', 'data', 'com.termux', 'files', 'usr');
  fs.mkdirSync(stubs);
  fs.mkdirSync(path.join(prefix, 'bin'), { recursive: true });
  const log = path.join(dir, 'log.txt');
  const stub = (name: string, body: string) => fs.writeFileSync(path.join(stubs, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  stub('pkg', `echo "pkg $*" >> "${log}"\ncase "$*" in *chromium*) [ -n "$PKG_FAIL_CHROMIUM" ] && exit 1 ;; esac\nexit 0`);
  stub('npm', `echo "npm $*" >> "${log}"\nexit 0`);
  stub('apt-get', `echo "apt-get $*" >> "${log}"\nexit 0`);
  stub('hypeframe', `case "$1" in chromium) echo "hypeframe chromium" >> "${log}"; [ -n "$HF_CHROMIUM_FAIL" ] && exit 1; exit 0 ;; esac\necho 0.5.1`);
  if (opts.node) stub('node', `echo ${opts.node}`);
  for (const p of opts.have ?? []) fs.writeFileSync(path.join(prefix, 'bin', p), '#!/bin/sh\n', { mode: 0o755 });
  const r = spawnSync('bash', [INSTALL, ...(opts.args ?? [])], {
    encoding: 'utf8',
    env: { PATH: `${stubs}:/usr/bin:/bin`, HOME: dir, PREFIX: prefix, ...(opts.noVersion ? {} : { TERMUX_VERSION: '0.118.1' }), ...opts.env },
  });
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  fs.rmSync(dir, { recursive: true, force: true });
  return { status: r.status, out: `${r.stdout}${r.stderr}`, calls };
}

test('fresh Termux: Node.js, ffmpeg and Chromium come from pkg, then hypeframe from npm without install scripts', (t) => {
  if (!hasBash) return t.skip('needs bash');
  const r = termux({ node: '18.19.0' });
  assert.equal(r.status, 0, r.out);
  const pkg = r.calls.filter((c) => c.startsWith('pkg install'));
  assert.ok(pkg.some((c) => / nodejs-lts$/.test(c)), r.calls.join('\n'));
  assert.ok(pkg.some((c) => / ffmpeg$/.test(c)), r.calls.join('\n'));
  assert.ok(pkg.some((c) => / x11-repo$/.test(c)), r.calls.join('\n'));
  assert.ok(pkg.some((c) => / chromium$/.test(c)), r.calls.join('\n'));
  assert.ok(pkg.every((c) => c.includes(' -y ')), 'pkg never waits for a yes');
  const npm = r.calls.filter((c) => c.startsWith('npm install'));
  assert.equal(npm.length, 1, r.calls.join('\n'));
  assert.match(npm[0], /-g hypeframe@latest/);
  assert.match(npm[0], /--ignore-scripts/);
  assert.match(r.out, /termux-wake-lock/);
});

test('Termux with Node.js 22 and ffmpeg already there, renders turned off: only hypeframe is installed', (t) => {
  if (!hasBash) return t.skip('needs bash');
  const r = termux({ node: '22.11.0', have: ['ffmpeg'], env: { HYPEFRAME_NO_RENDER: '1' }, args: ['--version', '0.5.1'] });
  assert.equal(r.status, 0, r.out);
  assert.deepEqual(r.calls.filter((c) => c.startsWith('pkg install')), [], r.calls.join('\n'));
  assert.match(r.calls.find((c) => c.startsWith('npm install')) ?? '', /-g hypeframe@0\.5\.1 /);
});

test('a Termux build that does not set TERMUX_VERSION (Google Play) is recognised by its com.termux folder', (t) => {
  if (!hasBash) return t.skip('needs bash');
  const r = termux({ node: '22.11.0', have: ['ffmpeg'], env: { HYPEFRAME_NO_RENDER: '1' }, noVersion: true });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Termux/);
  assert.match(r.calls.find((c) => c.startsWith('npm install')) ?? '', /--ignore-scripts/);
});

test('Termux without a chromium package (Google Play build): Chromium in the Linux mini, after hypeframe is installed', (t) => {
  if (!hasBash) return t.skip('needs bash');
  const r = termux({ node: '22.11.0', have: ['ffmpeg'], env: { PKG_FAIL_CHROMIUM: '1' }, noVersion: true });
  assert.equal(r.status, 0, r.out);
  const npm = r.calls.findIndex((c) => c.startsWith('npm install'));
  const chromium = r.calls.indexOf('hypeframe chromium');
  assert.ok(npm >= 0 && chromium > npm, r.calls.join('\n'));
  assert.match(r.out, /Linux mini/);
});

test('Termux: Chromium that cannot be installed at all is a warning, not a failed install', (t) => {
  if (!hasBash) return t.skip('needs bash');
  const r = termux({ node: '22.11.0', have: ['ffmpeg'], env: { PKG_FAIL_CHROMIUM: '1', HF_CHROMIUM_FAIL: '1' } });
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /Try again later: hypeframe chromium/);
  assert.ok(r.calls.some((c) => c.startsWith('npm install')), r.calls.join('\n'));
});

test('Termux with renders turned off never sets Chromium up', (t) => {
  if (!hasBash) return t.skip('needs bash');
  const r = termux({ node: '22.11.0', have: ['ffmpeg'], env: { PKG_FAIL_CHROMIUM: '1', HYPEFRAME_NO_RENDER: '1' } });
  assert.equal(r.status, 0, r.out);
  assert.ok(!r.calls.includes('hypeframe chromium'), r.calls.join('\n'));
});
