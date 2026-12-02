// Chrome for rendering: use an installed Chrome/Edge; when there is none, download Chrome for Testing (stable) once
// into the engine cache. On Android (Termux) there is no download: Chromium comes from pkg (the installer sets it up).
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { Browser, detectBrowserPlatform, getInstalledBrowsers, install, resolveBuildId } from '@puppeteer/browsers';
import puppeteer from 'puppeteer-core';
import { chromiumWrapper, linuxChromiumReady } from '../agent/linux.js';
import { isAndroid, onPath } from '../util/which.js';

/** Extra Chrome arguments for this platform: Termux has no Chromium sandbox (no setuid helper, no user namespaces). */
export function chromePlatformArgs(android = isAndroid()): string[] {
  return android ? ['--no-sandbox'] : [];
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

/** An installed Chrome/Edge/Chromium, or null. HYPEFRAME_CHROME overrides the search. */
export function findChrome(): string | null {
  const forced = process.env.HYPEFRAME_CHROME;
  if (forced) return fs.existsSync(forced) ? forced : null;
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
}

export const softwareGpuArgs = ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];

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
export async function checkChrome(chrome: string, { gpu = false } = {}): Promise<ChromeInfo> {
  const srv = http.createServer((_q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end('<!doctype html><title>check</title>')));
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const b = await puppeteer.launch({ executablePath: chrome, headless: true, protocolTimeout: 60_000, args: ['--no-first-run', '--disable-extensions', ...(gpu ? [] : softwareGpuArgs), ...chromePlatformArgs()] });
  try {
    const p = await b.newPage();
    await p.goto(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
    const attempt = (cfg: Record<string, unknown>) =>
      p
        .evaluate(`(${TRY_ENCODER})(${JSON.stringify(cfg)})`)
        .then((r) => r === true)
        .catch(() => false);
    return {
      version: (await b.version()).replace(/^[^/]*\//, ''),
      avc: await attempt({ codec: 'avc1.42001f', width: 320, height: 568, bitrate: 1e6, framerate: 30 }),
      transparent: await attempt({ codec: 'vp09.00.10.08', width: 320, height: 568, bitrate: 1e6, framerate: 30, alpha: 'keep' }),
    };
  } finally {
    await b.close().catch(() => undefined);
    srv.close();
  }
}
