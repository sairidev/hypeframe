// Chrome for rendering: use an installed Chrome/Edge; when there is none, download Chrome for Testing (stable) once
// into the engine cache. On Android (Termux) there is no download: Chromium comes from pkg (the installer sets it up).
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Browser, detectBrowserPlatform, getInstalledBrowsers, install, resolveBuildId } from '@puppeteer/browsers';
import puppeteer, { type Browser as PBrowser, type Page } from 'puppeteer-core';
import { chromiumWrapper, linuxChromiumReady } from '../agent/linux.js';
import { dataDir } from '../config/paths.js';
import { isAndroid, onPath } from '../util/which.js';

/** Android: Termux has no Chromium sandbox (no setuid helper, no user namespaces) and no /dev/shm. */
const ANDROID_ARGS = ['--no-sandbox', '--disable-dev-shm-usage'];
/**
 * Android: extra flags tried in turn when Chromium cannot open a page with the usual ones (a phone's Chromium builds
 * differ, and Android limits what apps may do): the network service inside the browser process, then everything in one
 * process. The first set that works is remembered (<data>/chrome-flags.json) and used for every render.
 */
/**
 * Ways to start Chrome on Android, tried in turn: extra flags, and `pipe` (puppeteer talks to Chrome over stdin/stdout
 * instead of the DevTools WebSocket: "socket hang up" = Chromium closed before the socket answered).
 */
export interface CaraChrome {
  args: string[];
  pipe: boolean;
}
export const ANDROID_FALLBACKS: readonly CaraChrome[] = [
  { args: [], pipe: false },
  { args: [], pipe: true },
  // Termux's Chromium often dies starting its GPU process (no GPU driver it can reach): without the GPU process,
  // canvas and the video encoder run in software, which is what renders on a phone use anyway
  { args: ['--disable-gpu'], pipe: true },
  { args: ['--enable-features=NetworkServiceInProcess2'], pipe: true },
  { args: ['--disable-gpu', '--single-process', '--no-zygote'], pipe: true },
  { args: ['--single-process', '--no-zygote'], pipe: true },
  { args: ['--enable-features=NetworkServiceInProcess2'], pipe: false },
  { args: ['--single-process', '--no-zygote'], pipe: false },
  // last: no GPU process and no software GPU at all (Chromium in the Linux mini can quit with "GPU process isn't
  // usable" when SwiftShader cannot start under proot); WebGL scenes then have no GPU, plain pages still render
  { args: ['--disable-gpu', '--disable-software-rasterizer', '--in-process-gpu'], pipe: true },
];
const flagsFile = () => path.join(dataDir(), 'chrome-flags.json');
const sameCara = (a: CaraChrome, b: CaraChrome) => a.pipe === b.pipe && a.args.length === b.args.length && a.args.every((x, i) => x === b.args[i]);
function savedCara(): CaraChrome {
  try {
    const j = JSON.parse(fs.readFileSync(flagsFile(), 'utf8'));
    const c = { args: Array.isArray(j.args) ? j.args.map(String) : [], pipe: j.pipe === true };
    // only a way from the list above: the file never adds anything else to Chrome's command line
    return ANDROID_FALLBACKS.some((f) => sameCara(f, c)) ? c : { args: [], pipe: false };
  } catch {
    return { args: [], pipe: false };
  }
}
function saveCara(c: CaraChrome) {
  try {
    if (c.args.length || c.pipe) fs.writeFileSync(flagsFile(), JSON.stringify(c));
    else fs.rmSync(flagsFile(), { force: true });
  } catch {
    // not remembered: the next check tries again
  }
}

/**
 * Linux as root (Google Colab, Docker, a VPS logged in as root): Chrome refuses to start there without --no-sandbox
 * ("Running as root without --no-sandbox is not supported"), and such machines often have a tiny /dev/shm. Render pages
 * stay locked to 127.0.0.1 by the host resolver rules and request filter either way.
 */
const ROOT_ARGS = ['--no-sandbox', '--disable-dev-shm-usage'];
export const runsAsRoot = (platform: string = process.platform, uid: number | undefined = process.getuid?.()) => platform === 'linux' && uid === 0;

/** Extra Chrome arguments for this platform (Android: see ANDROID_ARGS, plus the flags that worked on this phone; Linux as root: ROOT_ARGS). */
export function chromePlatformArgs(android = isAndroid(), root = runsAsRoot()): string[] {
  if (android) return [...ANDROID_ARGS, ...savedCara().args];
  return root ? [...ROOT_ARGS] : [];
}
/** Talk to Chrome over a pipe instead of the DevTools socket (Android, when that is what worked). */
export function chromePipe(android = isAndroid()): boolean {
  return android && savedCara().pipe;
}

/**
 * Run `attempt` with a way to start Chrome: elsewhere once, as it is; on Android the remembered way first, then the
 * others, remembering the first that works. All failing: one error naming each different reason, the usual way's
 * first ("socket hang up" alone said nothing about why the pipe ways failed too).
 */
export async function probeChrome<T>(attempt: (cara: CaraChrome) => Promise<T>, android = isAndroid()): Promise<T> {
  if (!android) return attempt({ args: [], pipe: false });
  const saved = savedCara();
  const errors: unknown[] = [];
  for (const cara of [saved, ...ANDROID_FALLBACKS.filter((f) => !sameCara(f, saved))]) {
    try {
      const r = await attempt({ args: [...cara.args], pipe: cara.pipe });
      if (!sameCara(cara, saved)) saveCara(cara);
      return r;
    } catch (e) {
      errors.push(e);
    }
  }
  const reasons = [...new Set(errors.map(errorText))];
  if (reasons.length === 1 && errors[0] instanceof Error) throw errors[0];
  throw new Error(reasons.slice(0, 4).join(' / '));
}

/**
 * The text of anything thrown. puppeteer rejects a failed DevTools WebSocket with the socket's ErrorEvent, which is
 * not an Error: String() of it printed "[object Object]" (photo 2026-12-04); its message (or its error's) says why.
 */
export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; error?: { message?: unknown }; type?: unknown };
    if (typeof o.message === 'string' && o.message) return o.message;
    if (typeof o.error?.message === 'string' && o.error.message) return o.error.message;
    if (typeof o.type === 'string') return o.type;
    try {
      return JSON.stringify(e).slice(0, 200);
    } catch {
      // fall through
    }
  }
  return String(e);
}

/**
 * Lines every headless Chromium in a container logs and that never explain a failure (no udev, no D-Bus, no sound,
 * no fonts config): left out, so the lines shown are the ones that say something (photo 2026-12-04 13:43 showed
 * only "Failed to initialize a udev monitor" / "Failed to connect to the bus").
 */
const CHROME_NOISE = /udev|connect to the bus|D-?Bus|org\.freedesktop|Fontconfig|ALSA|PulseAudio|pulse|bluez|Floss|power_save|upower|inotify|Gtk|libva|vaInitialize|xdg-settings|mpris/i;

/** Chrome's own log lines worth showing: without the [pid:tid:time:LEVEL:file] prefix and the noise above, last `n`. */
export function chromeLines(log: string, n = 4): string[] {
  return log
    .split('\n')
    .map((l) => l.replace(/^\[[^\]]*\]\s*/, '').trim())
    .filter((l) => l && !CHROME_NOISE.test(l))
    .slice(-n)
    .map((l) => l.slice(0, 200));
}

/** What one start of Chrome on its own did: whether it printed the page, how it ended, what it said. */
export interface ChromeAlone {
  page: boolean;
  end: string;
  /** its first stdout line when that is not the page (e.g. "Opening in existing browser session.") */
  said: string;
  lines: string[];
}

function runChromeAlone(chrome: string, args: string[], timeoutMs: number): Promise<ChromeAlone> {
  // a profile of its own, like puppeteer's: another Chromium (or a stale lock) never takes the start over
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-chrome-cek-'));
  return new Promise((done) => {
    let out = '';
    let err = '';
    let finished = false;
    let p: ChildProcess;
    const finish = (end: string) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      fs.rm(profile, { recursive: true, force: true, maxRetries: 3 }, () => undefined);
      const page = out.includes('hf-siap');
      const said = page ? '' : (out.split('\n').map((l) => l.trim()).find(Boolean) ?? '').slice(0, 160);
      done({ page, end, said, lines: chromeLines(err) });
    };
    const timer = setTimeout(() => {
      try {
        if (p?.pid) process.kill(process.platform === 'win32' ? p.pid : -p.pid, 'SIGKILL');
      } catch {
        p?.kill('SIGKILL');
      }
      finish(`no answer in ${Math.round(timeoutMs / 1000)} s`);
    }, timeoutMs);
    try {
      p = spawn(chrome, [...args, `--user-data-dir=${profile}`, '--headless=new', '--enable-logging=stderr', '--dump-dom', 'data:text/html,<p>hf-siap</p>'], {
        stdio: ['ignore', 'pipe', 'pipe'],
        // its own group: the wrapper's proot and Chromium's helpers stop with it
        detached: process.platform !== 'win32',
        windowsHide: true,
      });
    } catch (e) {
      finish(`could not start (${errorText(e)})`);
      return;
    }
    p.stdout?.on('data', (d) => (out = (out + d).slice(-4000)));
    p.stderr?.on('data', (d) => (err = (err + d).slice(-32000)));
    p.on('error', (e) => finish(`could not start (${errorText(e)})`));
    p.on('close', (code, signal) => finish(`exit ${signal ?? code}`));
  });
}

const describeAlone = (a: ChromeAlone) =>
  a.page ? 'opens a page' : `${a.end}, no page${a.said ? ` (says "${a.said}")` : ''}${a.lines.length ? `: ${a.lines.slice(-2).join(' / ')}` : ''}`;

/**
 * Start Chrome on its own, without the DevTools link puppeteer uses, and ask it to print a tiny page: whether Chrome
 * can open a page at all on this device, and what it logged when it cannot; when it cannot, once more in one process
 * without the GPU. Used when every way to start it for HypeFrame failed (Android), so the error says why Chrome quit
 * instead of only "Target closed". `lines`: the log lines of the first start, for the terminal.
 */
export async function chromeSelfCheck(chrome: string, args: string[], timeoutMs = 60_000): Promise<{ summary: string; lines: string[] }> {
  const a = await runChromeAlone(chrome, args, timeoutMs);
  if (a.page) return { summary: 'Chrome opens a page on its own; the link to it drops', lines: a.lines };
  const b = await runChromeAlone(chrome, [...args, '--single-process', '--no-zygote', '--disable-gpu'], timeoutMs);
  return { summary: `Chrome alone: ${describeAlone(a)} · one process: ${describeAlone(b)}`, lines: [...a.said ? [a.said] : [], ...a.lines] };
}

/**
 * What the web shows when render cannot start on this engine: the reason (short) and the one command that helps.
 * Android without the Linux mini Chromium: set it up (`hypeframe chromium`); otherwise `hypeframe doctor` checks why.
 */
export function renderHelp(message: string, { android, miniReady, chromeHp = false }: { android: boolean; miniReady: boolean; chromeHp?: boolean }): { renderGalat: string; renderSaran: string } {
  return {
    renderGalat: message.replace(/\s+/g, ' ').trim().slice(0, 300),
    // the phone's Chrome (Wireless debugging): connect it again
    renderSaran: chromeHp ? 'hypeframe chrome-hp' : android && !miniReady ? 'hypeframe chromium' : 'hypeframe doctor',
  };
}

/** The last error lines Chrome itself logged (e.g. "Network service crashed"), without the [pid:tid:time:ERROR:file] prefix. */
export function chromeLogHint(log: string): string {
  return log
    .split('\n')
    .filter((l) => /:(ERROR|FATAL):|crash/i.test(l))
    .slice(-2)
    .map((l) => l.replace(/^\[[^\]]*\]\s*/, '').trim().slice(0, 160))
    .join(' / ');
}

function candidates(): string[] {
  const e = process.env;
  if (process.platform === 'win32') {
    return [e.PROGRAMFILES, e['PROGRAMFILES(X86)'], e.LOCALAPPDATA]
      .filter((d): d is string => !!d)
      .flatMap((d) => [path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]);
  }
  if (process.platform === 'darwin') {
    return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
  }
  // a PATH search of our own: Termux does not always have `which` (chromium-browser is its Chromium)
  return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map((n) => onPath(n)).filter((p): p is string => !!p);
}

/**
 * An installed Chrome/Edge/Chromium, or null. HYPEFRAME_CHROME overrides the search. Android: the Linux mini Chromium
 * once it was set up (`hypeframe chromium`: the user's way out when Termux's own cannot render), else Termux's.
 */
export function findChrome(android = isAndroid()): string | null {
  const forced = process.env.HYPEFRAME_CHROME;
  if (forced) return fs.existsSync(forced) ? forced : null;
  if (android && linuxChromiumReady()) return chromiumWrapper();
  return candidates().find((p) => fs.existsSync(p)) || null;
}

/** Chrome for Testing downloaded earlier into the engine cache, or null. Never downloads. */
export async function cachedChrome(cacheDir: string): Promise<string | null> {
  try {
    const all = await getInstalledBrowsers({ cacheDir: path.join(cacheDir, 'chrome') });
    return all.find((b) => b.browser === Browser.CHROME && fs.existsSync(b.executablePath))?.executablePath ?? null;
  } catch {
    return null;
  }
}

/** Path to a usable Chrome; downloads Chrome for Testing when none is installed. progress(percent, text). */
export async function prepareChrome(cacheDir: string, progress: (percent: number, text: string) => void = () => undefined, opts: { android?: boolean } = {}): Promise<string> {
  const found = findChrome();
  if (found) return found;
  // Chrome for Testing has no Android build: Chromium comes from Termux's own packages, or (when those are not there,
  // e.g. the Google Play build of Termux) Debian's chromium in the Linux mini, set up with `hypeframe chromium`
  if (opts.android ?? isAndroid()) {
    if (linuxChromiumReady()) return chromiumWrapper();
    throw new Error('Chromium belum terpasang. Jalankan: hypeframe chromium (atau di Termux: pkg install x11-repo && pkg install chromium)');
  }
  const platform = detectBrowserPlatform();
  if (!platform) throw new Error('Sistem ini belum didukung untuk render (Chrome tidak tersedia).');
  const dir = path.join(cacheDir, 'chrome');
  const buildId = await resolveBuildId(Browser.CHROME, platform, 'stable');
  progress(0, `Chrome ${buildId}`);
  const r = await install({
    browser: Browser.CHROME,
    buildId,
    cacheDir: dir,
    platform,
    downloadProgressCallback: (a, b) => void (b > 0 && progress(Math.floor((a / b) * 100), `Chrome ${buildId}`)),
  });
  return r.executablePath;
}

export interface ChromeInfo {
  version: string;
  /** H.264 encoding (required). */
  avc: boolean;
  /** VP9 with alpha (transparent clips). Headless Chrome on Windows, for one, has none. */
  transparent: boolean;
  /** Android: the fallback flags this phone's Chromium needed ("pipe" = no DevTools socket; empty: none) */
  extra?: string[];
  /** what draws WebGL in this Chrome (e.g. "ANGLE (NVIDIA, Vulkan 1.3 (NVIDIA Tesla T4 …))" or "… SwiftShader …") */
  renderer?: string;
  /** Linux with an NVIDIA GPU and --gpu: the GPU renders use (its renderer name), or '' when Chrome could not reach it */
  gpu?: string;
}

export const softwareGpuArgs: readonly string[] = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

/**
 * Ways to reach an NVIDIA GPU from headless Chrome on a Linux server without a screen (Google Colab T4/L4/A100):
 * ANGLE on Vulkan (needs NVIDIA's Vulkan driver; the Colab notebook sets it up), then ANGLE on EGL. Tried in turn with
 * --gpu; the first whose WebGL renderer is the GPU itself (not SwiftShader / llvmpipe) is remembered in
 * <data>/chrome-gpu.json and used for every render. Video encoding stays on the CPU either way (Chrome on Linux has no
 * NVIDIA encoder); the GPU speeds up drawing (WebGL, 3D, shaders, heavy effects).
 */
export const NVIDIA_WAYS: readonly (readonly string[])[] = [
  ['--use-angle=vulkan', '--enable-features=Vulkan', '--disable-vulkan-surface', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
  ['--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'],
];
/** An NVIDIA driver is loaded on this Linux machine (a Colab GPU runtime, a GPU server). */
export const hasNvidia = (): boolean => process.platform === 'linux' && (fs.existsSync('/proc/driver/nvidia/version') || fs.existsSync('/dev/nvidia0'));
const gpuFile = () => path.join(dataDir(), 'chrome-gpu.json');
const sameArgs = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** The remembered way to the NVIDIA GPU; only a way from NVIDIA_WAYS (the file never adds anything else to Chrome's command line). */
export function savedGpuWay(): readonly string[] | null {
  try {
    const j = JSON.parse(fs.readFileSync(gpuFile(), 'utf8'));
    const args = Array.isArray(j.args) ? (j.args as unknown[]).map(String) : null;
    return args ? (NVIDIA_WAYS.find((w) => sameArgs(w, args)) ?? null) : null;
  } catch {
    return null;
  }
}
function saveGpuWay(way: readonly string[] | null) {
  try {
    if (way) fs.writeFileSync(gpuFile(), JSON.stringify({ args: way }));
    else fs.rmSync(gpuFile(), { force: true });
  } catch {
    // not remembered: the next check tries again
  }
}
/** A short GPU name from a WebGL renderer ("ANGLE (NVIDIA, Vulkan 1.3 (NVIDIA Tesla T4 (0x1EB8)), NVIDIA)" -> "Tesla T4"). */
export function gpuName(renderer: string): string {
  const m = renderer.match(/((?:Tesla|GeForce|Quadro|RTX)\s[^,()]+|\b[ALHT]\d{1,3}\b[^,()]*)/i);
  return (m ? m[1] : renderer).trim().slice(0, 40);
}
/** A software WebGL renderer: the GPU was not reached. */
export const softwareRenderer = (r = '') => !r.trim() || /swiftshader|llvmpipe|softpipe|lavapipe|software|basic render/i.test(r);

/**
 * Chrome's GPU arguments for renders: software (SwiftShader) unless the GPU is on. With the GPU on: the system's own GPU
 * path (laptops, desktops), or on Linux with an NVIDIA GPU the remembered way to it, software when none worked.
 */
export function gpuArgs(gpu: boolean, nvidia = hasNvidia(), android = isAndroid()): readonly string[] {
  if (!gpu) return softwareGpuArgs;
  if (android || !nvidia) return [];
  return savedGpuWay() ?? softwareGpuArgs;
}

/**
 * Try each way to the NVIDIA GPU (the remembered one first) with `attempt` (a Chrome check with those flags); the first
 * whose renderer is not software is remembered and returned with `gpu` = its renderer. None: forgotten, null.
 */
export async function probeGpu(attempt: (way: readonly string[]) => Promise<ChromeInfo>): Promise<ChromeInfo | null> {
  const saved = savedGpuWay();
  for (const way of [...(saved ? [saved] : []), ...NVIDIA_WAYS.filter((w) => w !== saved)]) {
    try {
      const info = await attempt(way);
      if (!softwareRenderer(info.renderer)) {
        if (way !== saved) saveGpuWay(way);
        return { ...info, gpu: info.renderer ?? '' };
      }
    } catch {
      // this way does not start or does not draw: the next one
    }
  }
  saveGpuWay(null);
  return null;
}

// Runs inside Chrome; plain JavaScript text so no bundler or transpiler helper ends up in the page.
const TRY_ENCODER = `async (c) => {
  const s = await VideoEncoder.isConfigSupported(c).catch(() => ({ supported: false }));
  if (s.supported !== true) return false;
  return await new Promise((ok) => {
    const e = new VideoEncoder({ output: () => ok(true), error: () => ok(false) });
    e.configure(c);
    const k = new OffscreenCanvas(c.width, c.height);
    k.getContext('2d').fillRect(0, 0, 8, 8);
    const f = new VideoFrame(k, { timestamp: 0 });
    e.encode(f, { keyFrame: true });
    f.close();
    e.flush().catch(() => ok(false));
    setTimeout(() => ok(false), 10000);
  });
}`;

/**
 * What this Chrome can do for HypeFrame renders, launched with the same GPU arguments as a render. The motion engine
 * waits forever when handed a transparent clip on a Chrome without VP9 alpha, so the engine must know up front.
 */
export async function checkChrome(chrome: string, { gpu = false, android = isAndroid(), selfCheck = chromeSelfCheck, nvidia = hasNvidia() } = {}): Promise<ChromeInfo> {
  // Linux with an NVIDIA GPU and --gpu (Google Colab GPU runtimes): find a way to the GPU; none: renders in software
  if (gpu && nvidia && !android) {
    const found = await probeGpu((way) => checkOnce(chrome, true, [...chromePlatformArgs(false), ...way]));
    if (found) return found;
    return { ...(await checkOnce(chrome, false, chromePlatformArgs(false))), gpu: '' };
  }
  try {
    return await probeChrome(async (cara) => ({ ...(await checkOnce(chrome, gpu, android ? [...ANDROID_ARGS, ...cara.args] : chromePlatformArgs(false), cara.pipe)), extra: [...cara.args, ...(cara.pipe ? ['pipe'] : [])] }), android);
  } catch (e) {
    if (!android) throw e;
    // every way failed on this phone: what Chrome says when started on its own goes first (the web shows 300 letters),
    // its log lines go with the error for the terminal (doctor, render speed test)
    const own = await selfCheck(chrome, ['--no-first-run', '--disable-extensions', ...(gpu ? [] : softwareGpuArgs), ...ANDROID_ARGS]).catch(() => null);
    const err = new Error(own ? `${own.summary} · ${errorText(e)}` : errorText(e)) as Error & { chromeLog?: string[] };
    if (own?.lines.length) err.chromeLog = own.lines;
    throw err;
  }
}

async function checkOnce(chrome: string, gpu: boolean, platformArgs: string[], pipe = false): Promise<ChromeInfo> {
  const srv = http.createServer((_q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end('<!doctype html><title>check</title>')));
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  let b: Awaited<ReturnType<typeof puppeteer.launch>>;
  try {
    b = await puppeteer.launch({ executablePath: chrome, headless: true, pipe, protocolTimeout: 60_000, args: ['--no-first-run', '--disable-extensions', ...(gpu ? [] : softwareGpuArgs), ...platformArgs] });
    // (gpu here = no software flags: the caller passes the way to the GPU in platformArgs when there is one)
  } catch (e) {
    srv.close();
    throw e;
  }
  // what Chrome logs on its own (a crashed network service, a GPU process that gave up) goes with the error
  let log = '';
  b.process()?.stderr?.on('data', (d) => (log = (log + d).slice(-8000)));
  try {
    const p = await b.newPage();
    return await testEncoders(b, p, (srv.address() as AddressInfo).port);
  } catch (e) {
    const hint = chromeLogHint(log);
    throw hint ? new Error(`${errorText(e)} · Chrome: ${hint}`) : e;
  } finally {
    await b.close().catch(() => undefined);
    srv.close();
  }
}

/** H.264 and VP9 alpha in `p` (a page of browser `b`), on a page served from 127.0.0.1:`port` (a secure context). */
async function testEncoders(b: PBrowser, p: Page, port: number): Promise<ChromeInfo> {
  await p.goto(`http://127.0.0.1:${port}/`);
  const attempt = (cfg: Record<string, unknown>) =>
    p
      .evaluate(`(${TRY_ENCODER})(${JSON.stringify(cfg)})`)
      .then((r) => r === true)
      .catch(() => false);
  return {
    version: (await b.version()).replace(/^[^/]*\//, ''),
    avc: await attempt({ codec: 'avc1.42001f', width: 320, height: 568, bitrate: 1e6, framerate: 30 }),
    transparent: await attempt({ codec: 'vp09.00.10.08', width: 320, height: 568, bitrate: 1e6, framerate: 30, alpha: 'keep' }),
    renderer: String(await p.evaluate(WEBGL_RENDERER).catch(() => '')).slice(0, 160),
  };
}

// Runs inside Chrome: the name of what draws WebGL (the GPU, or SwiftShader / llvmpipe in software). Plain JavaScript text.
const WEBGL_RENDERER = `(() => {
  const c = document.createElement('canvas');
  const g = c.getContext('webgl2') || c.getContext('webgl');
  if (!g) return '';
  const d = g.getExtension('WEBGL_debug_renderer_info');
  return String(d ? g.getParameter(d.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER));
})()`;

/**
 * The same check on a Chrome that is already running (the phone's Chrome, over its forwarded DevTools): one new tab,
 * closed afterwards, and the connection is let go without closing that Chrome.
 */
export async function checkConnected(endpoint: string): Promise<ChromeInfo> {
  const srv = http.createServer((_q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end('<!doctype html><title>check</title>')));
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  let b: PBrowser | undefined;
  let p: Page | undefined;
  try {
    b = await puppeteer.connect({ browserWSEndpoint: endpoint, defaultViewport: null, protocolTimeout: 60_000 });
    p = await b.newPage();
    return await testEncoders(b, p, (srv.address() as AddressInfo).port);
  } finally {
    await p?.close().catch(() => undefined);
    await b?.disconnect().catch(() => undefined);
    srv.close();
  }
}
