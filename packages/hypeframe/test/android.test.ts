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

test('Android: Chrome that cannot open a page with the usual flags is tried with safer ones; the set that works is remembered for renders', async () => {
  const { probeChrome, ANDROID_FALLBACKS, chromePipe } = await import('../src/render/chrome.js');
  const works = ANDROID_FALLBACKS[3];
  const tried: { args: string[]; pipe: boolean }[] = [];
  const r = await probeChrome(async (cara) => {
    tried.push(cara);
    if (JSON.stringify(cara) !== JSON.stringify(works)) throw new Error('net::ERR_ABORTED at http://127.0.0.1:39167/');
    return 'ok';
  }, true);
  assert.equal(r, 'ok');
  assert.deepEqual(tried, ANDROID_FALLBACKS.slice(0, 4));
  // remembered: renders start Chrome with it (flags and the pipe), and the next check tries it first
  assert.deepEqual(chromePlatformArgs(true).slice(-works.args.length), works.args);
  assert.equal(chromePipe(true), works.pipe);
  tried.length = 0;
  await probeChrome(async (cara) => (tried.push(cara), 'ok'), true);
  assert.deepEqual(tried, [works]);
});

test('Android: "socket hang up" (Chromium gone before the DevTools socket answers) leads to the pipe, without a socket', async () => {
  const { probeChrome, ANDROID_FALLBACKS } = await import('../src/render/chrome.js');
  // the first ways after the usual one talk to Chrome over a pipe
  assert.equal(ANDROID_FALLBACKS[0].pipe, false);
  assert.equal(ANDROID_FALLBACKS[1].pipe, true);
  assert.deepEqual(ANDROID_FALLBACKS[1].args, []);
  const tried: boolean[] = [];
  await probeChrome(async (cara) => {
    tried.push(cara.pipe);
    if (!cara.pipe) throw new Error('socket hang up');
    return 'ok';
  }, true);
  assert.ok(tried.includes(true));
});

test('Android: when no flags help, the error is the first failure; elsewhere Chrome is tried once, as it is', async () => {
  const { probeChrome, ANDROID_FALLBACKS } = await import('../src/render/chrome.js');
  let n = 0;
  await assert.rejects(
    probeChrome(async () => {
      n++;
      throw new Error(`gagal ${n}`);
    }, true),
    /gagal 1/,
  );
  assert.equal(n, ANDROID_FALLBACKS.length);
  n = 0;
  await assert.rejects(
    probeChrome(async () => {
      n++;
      throw new Error('x');
    }, false),
    /x/,
  );
  assert.equal(n, 1);
});

test('Android: ways without the GPU are tried too (Termux Chromium often dies starting its GPU process)', async () => {
  const { ANDROID_FALLBACKS } = await import('../src/render/chrome.js');
  const tanpaGpu = ANDROID_FALLBACKS.filter((c) => c.args.includes('--disable-gpu'));
  assert.ok(tanpaGpu.some((c) => c.pipe && c.args.length === 1), 'pipe + --disable-gpu');
  assert.ok(tanpaGpu.some((c) => c.pipe && c.args.includes('--single-process') && c.args.includes('--no-zygote')), 'pipe + --disable-gpu + one process');
});

test('Android: when every way fails, the error names each different reason (not only the first "socket hang up")', async () => {
  const { probeChrome } = await import('../src/render/chrome.js');
  await assert.rejects(
    probeChrome(async (cara) => {
      throw new Error(cara.pipe ? 'Protocol error: Target closed' : 'socket hang up');
    }, true),
    // (the way remembered by an earlier test is tried first, so the order of the two reasons is not fixed here)
    (e: Error) => e.message.includes('Target closed') && e.message.split('socket hang up').length === 2 && e.message.split('Target closed').length === 2,
  );
});

test('a render that cannot start tells the web why, and the command that fixes it', async () => {
  const { renderHelp } = await import('../src/render/chrome.js');
  const panjang = `socket hang up / Protocol error: Target closed ${'x'.repeat(400)}`;
  // Android without the Linux mini Chromium: the way out is hypeframe chromium
  const a = renderHelp(panjang, { android: true, miniReady: false });
  assert.equal(a.renderSaran, 'hypeframe chromium');
  assert.ok(a.renderGalat.startsWith('socket hang up') && a.renderGalat.length <= 300);
  // Android with it already: check the phone with hypeframe doctor; elsewhere too
  assert.equal(renderHelp('x', { android: true, miniReady: true }).renderSaran, 'hypeframe doctor');
  assert.equal(renderHelp('x', { android: false, miniReady: false }).renderSaran, 'hypeframe doctor');
});

test('a failed DevTools socket (an ErrorEvent, not an Error) is reported by its message, never "[object Object]" (photo 2026-12-04)', async () => {
  const { errorText, probeChrome } = await import('../src/render/chrome.js');
  const errorEvent = { type: 'error', message: 'socket hang up', error: new Error('socket hang up') };
  assert.equal(errorText(errorEvent), 'socket hang up');
  assert.equal(errorText({ type: 'error', error: new Error('ECONNRESET') }), 'ECONNRESET');
  assert.equal(errorText('teks'), 'teks');
  await assert.rejects(
    probeChrome(async (cara) => {
      if (cara.pipe) throw new Error('Protocol error (Target.setDiscoverTargets): Target closed');
      throw errorEvent;
    }, true),
    (e: Error) => e instanceof Error && !e.message.includes('[object Object]') && e.message.includes('socket hang up') && e.message.includes('Target closed'),
  );
  // one reason only, from a non-Error: still an Error with that message
  await assert.rejects(
    probeChrome(async () => {
      throw errorEvent;
    }, true),
    (e: Error) => e instanceof Error && e.message === 'socket hang up',
  );
});

// a stand-in for Chrome started on its own: node runs this with Chrome's arguments after the mode
const FAKE_CHROME = path.join(DIR, 'chrome-palsu.cjs');
fs.writeFileSync(
  FAKE_CHROME,
  `const mode = process.argv[2];
if (mode === 'siap') { const u = process.argv.find((a) => a.startsWith('data:text/html,')); process.stdout.write('<html><head></head><body>' + u.slice(15) + '</body></html>\\n'); }
else if (mode === 'gpu') { process.stderr.write('[1:2:1204/105850.1:INFO:x.cc(1)] mulai\\n[1:2:1204/105850.2:FATAL:gpu_data_manager_impl_private.cc(415)] GPU process isn\\'t usable. Goodbye.\\n'); process.exit(133); }
else if (mode === 'diam') { setInterval(() => {}, 1000); }
else if (mode === 'profil') { const p = process.argv.find((a) => a.startsWith('--user-data-dir=')); require('fs').writeFileSync(p.slice(16) + '/jejak', '1'); process.stderr.write('profil=' + p.slice(16) + '\\n'); process.exit(1); }
else { process.stdout.write('Opening in existing browser session.\\n'); process.stderr.write('[1:2:1204/134327.1:ERROR:udev_watcher.cc(52)] Failed to initialize a udev monitor.\\nproot warning: something odd\\nerror while loading shared libraries: libfoo.so\\n[1:2:1204/134327.2:ERROR:bus.cc(407)] Failed to connect to the bus: Could not parse server address\\n'); process.exit(0); }
`,
);

test('Chrome started on its own tells whether it opens a page at all, and what it logged when it quits', async () => {
  const { chromeSelfCheck } = await import('../src/render/chrome.js');
  assert.equal((await chromeSelfCheck(process.execPath, [FAKE_CHROME, 'siap'])).summary, 'Chrome opens a page on its own; the link to it drops');
  const gpu = await chromeSelfCheck(process.execPath, [FAKE_CHROME, 'gpu']);
  // the first start, then once more in one process without the GPU
  assert.match(gpu.summary, /^Chrome alone: exit 133, no page: mulai \/ GPU process isn't usable\. Goodbye\. · one process: exit 133, no page/);
  assert.deepEqual(gpu.lines, ['mulai', "GPU process isn't usable. Goodbye."]);
  // container noise (udev, D-Bus) is left out; what it printed instead of the page is shown
  const lain = await chromeSelfCheck(process.execPath, [FAKE_CHROME, 'lain']);
  assert.match(lain.summary, /^Chrome alone: exit 0, no page \(says "Opening in existing browser session\."\): proot warning: something odd \/ error while loading shared libraries: libfoo\.so · /);
  assert.ok(!lain.summary.includes('udev') && !lain.summary.includes('bus'));
  assert.equal(lain.lines[0], 'Opening in existing browser session.');
  // hangs: stopped after the time limit (both starts)
  const t0 = Date.now();
  assert.match((await chromeSelfCheck(process.execPath, [FAKE_CHROME, 'diam'], 1500)).summary, /^Chrome alone: no answer in 2 s, no page · one process: no answer in 2 s/);
  assert.ok(Date.now() - t0 < 15_000);
  assert.match((await chromeSelfCheck(path.join(DIR, 'tidak-ada-chrome'), [])).summary, /^Chrome alone: could not start/);
});

test('Chrome on its own gets a profile folder of its own (a stale lock or another Chromium cannot take the start over), removed afterwards', async () => {
  const { chromeSelfCheck } = await import('../src/render/chrome.js');
  const r = await chromeSelfCheck(process.execPath, [FAKE_CHROME, 'profil']);
  const dir = /profil=(\S+)/.exec(r.summary)?.[1] ?? '';
  assert.ok(dir.includes('hf-chrome-cek-'), r.summary);
  await new Promise((ok) => setTimeout(ok, 300));
  assert.equal(fs.existsSync(dir), false);
});

test('Android: when every way fails, what Chrome says on its own comes first in the error (the web shows 300 letters)', async () => {
  const { checkChrome } = await import('../src/render/chrome.js');
  const asked: string[][] = [];
  await assert.rejects(
    checkChrome(path.join(DIR, 'tidak-ada-chrome'), {
      android: true,
      selfCheck: async (_c, args) => (asked.push(args), { summary: "Chrome alone: exit 133, no page: GPU process isn't usable. Goodbye.", lines: ['a', 'b'] }),
    }),
    // the log lines ride along for the terminal
    (e: Error & { chromeLog?: string[] }) => e.message.startsWith("Chrome alone: exit 133, no page: GPU process isn't usable. Goodbye. · ") && e.chromeLog?.join() === 'a,b',
  );
  assert.equal(asked.length, 1);
  assert.ok(asked[0].includes('--no-sandbox'));
  // elsewhere: no extra start, the error as it is
  await assert.rejects(
    checkChrome(path.join(DIR, 'tidak-ada-chrome'), { android: false, selfCheck: async () => (asked.push([]), { summary: 'x', lines: [] }) }),
    (e: Error) => !e.message.startsWith('x'),
  );
  assert.equal(asked.length, 1);
});

test("a Chrome failure carries what Chrome itself logged (its error line, without the log prefix)", async () => {
  const { chromeLogHint } = await import('../src/render/chrome.js');
  const log = '[1:2:1202/164512.123:INFO:x.cc(1)] hello\n[1:2:1202/164512.124:ERROR:network_service_instance_impl.cc(612)] Network service crashed, restarting service.\n';
  assert.equal(chromeLogHint(log), 'Network service crashed, restarting service.');
  assert.equal(chromeLogHint('DevTools listening on ws://127.0.0.1:1/x\n'), '');
});

test("Android: the GPU setting is off (Termux's Chromium cannot reach the phone's GPU)", async () => {
  const { saveSettings, resolveSettings } = await import('../src/config/settings.js');
  saveSettings({ gpu: true });
  assert.equal(resolveSettings({}, true).gpu, false);
  assert.equal(resolveSettings({ gpu: true }, true).gpu, false);
  assert.equal(resolveSettings({}, false).gpu, true);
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
