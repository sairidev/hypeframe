// Chromium for renders on Android when Termux's own package is not there (e.g. the Google Play build of Termux):
// Debian's chromium inside the Linux mini (a "debian" proot-distro container; Ubuntu ships chromium only as a snap,
// which cannot run under proot). The engine starts it through a wrapper that passes Chrome's arguments in a file.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-lchrome-'));
process.env.HYPEFRAME_DIR = DIR;
const { linuxCommand, prepareLinuxChromium, linuxChromiumReady, chromiumWrapper, CHROMIUM_DISTRO } = await import('../src/agent/linux.js');
const chromeMod = await import('../src/render/chrome.js');
const { prepareChrome } = chromeMod;

test('a command can run in the Debian container of the Linux mini', () => {
  const [cmd, args] = linuxCommand('/bin/true', [], {}, CHROMIUM_DISTRO);
  assert.equal(cmd, 'proot-distro');
  assert.deepEqual(args.slice(0, 2), ['login', 'debian']);
});

test('setting Chromium up: Debian container (made once), then apt install chromium; ready afterwards', async () => {
  const bin = fs.mkdtempSync(path.join(DIR, 'pd-'));
  fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'proot-distro.exe' : 'proot-distro'), '#!/bin/sh\n', { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = bin;
  try {
    assert.equal(linuxChromiumReady(), false);
    const calls: string[] = [];
    let made = false;
    prepareLinuxChromium(() => undefined, (cmd, args) => {
      const script = args.at(-1) && fs.existsSync(args.at(-1) as string) ? fs.readFileSync(args.at(-1) as string, 'utf8') : '';
      const what = cmd === 'proot-distro' && args[0] === 'install' ? `install ${args[1]}` : /apt-get install/.test(script) ? 'apt' : /exec '\/bin\/true'/.test(script) ? 'cek' : `${cmd} ${args.join(' ')}`;
      calls.push(what);
      if (what === 'install debian') made = true;
      if (what === 'apt') assert.match(script, /chromium/);
      return what === 'cek' ? made : true;
    });
    assert.deepEqual(calls, ['cek', 'install debian', 'apt']);
    assert.equal(linuxChromiumReady(), true);
  } finally {
    process.env.PATH = old;
  }
});

test("once set up with `hypeframe chromium`, the Linux mini Chromium is used on Android even when Termux's own is there", (t) => {
  if (process.platform !== 'linux' && process.platform !== 'android') return t.skip('PATH search is for Linux and Android');
  const { findChrome } = chromeMod;
  const bin = fs.mkdtempSync(path.join(DIR, 'termux-'));
  fs.writeFileSync(path.join(bin, 'chromium-browser'), '#!/bin/sh\n', { mode: 0o755 });
  const old = process.env.PATH;
  process.env.PATH = bin;
  try {
    assert.equal(linuxChromiumReady(), true);
    assert.equal(findChrome(true), chromiumWrapper());
    assert.equal(findChrome(false), path.join(bin, 'chromium-browser'));
  } finally {
    process.env.PATH = old;
  }
});

test('on Android without Termux Chromium the engine uses the Linux mini Chromium when it is set up, or says how', async () => {
  const old = process.env.HYPEFRAME_CHROME;
  process.env.HYPEFRAME_CHROME = path.join(DIR, 'tidak-ada');
  try {
    // ready (previous test): the wrapper
    assert.equal(await prepareChrome(path.join(DIR, 'cache'), () => undefined, { android: true }), chromiumWrapper());
    fs.rmSync(path.join(DIR, 'linux', 'chromium-siap'), { force: true });
    await assert.rejects(prepareChrome(path.join(DIR, 'cache'), () => undefined, { android: true }), /hypeframe chromium/);
  } finally {
    if (old === undefined) delete process.env.HYPEFRAME_CHROME;
    else process.env.HYPEFRAME_CHROME = old;
  }
});

test("the wrapper hands Chrome's arguments over unchanged (spaces, quotes, asterisks)", (t) => {
  if (process.platform === 'win32' || spawnSync('bash', ['--version']).status !== 0) return t.skip('needs bash');
  // a fake proot-distro that runs the command after "--" here, and a fake chromium that prints its arguments
  const bin = fs.mkdtempSync(path.join(DIR, 'fake-'));
  fs.writeFileSync(path.join(bin, 'proot-distro'), '#!/bin/bash\nwhile [ "$1" != "--" ]; do shift; done; shift; exec "$@"\n', { mode: 0o755 });
  const out = path.join(DIR, 'args.txt');
  fs.writeFileSync(path.join(bin, 'chromium'), `#!/bin/bash\nprintf '%s\\n' "$@" > "${out}"\n`, { mode: 0o755 });
  const wrapper = chromiumWrapper();
  const r = spawnSync(wrapper, ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1', "--x=it's", '--remote-debugging-port=0'], { encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HF_CHROMIUM: path.join(bin, 'chromium') } });
  assert.equal(r.status, 0, r.stderr);
  const got = fs.readFileSync(out, 'utf8').trim().split('\n');
  assert.ok(got.includes('--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'), got.join('|'));
  assert.ok(got.includes("--x=it's"));
  assert.ok(got.includes('--no-sandbox'));
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
