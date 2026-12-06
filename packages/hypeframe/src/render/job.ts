// Runs one render in headless Chrome, the same way the server worker does (render-server/pekerja.mjs render()):
// a fresh Chrome profile per job, every host name blocked except 127.0.0.1, the HypeFrame render page reads the package
// through /lokal/<job>/... (one key per render) and posts the result back. Whole videos: Opus audio is converted to AAC
// with ffmpeg (Chrome has no AAC encoder). SwiftShader by default, like the server, so the output matches; --gpu uses
// the device GPU.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { EngineError, JOB_ID } from '../../../protocol/src/index.js';
import { chromePipe, chromePlatformArgs, gpuArgs, softwareGpuArgs } from './chrome.js';
import { EncodeSession, type Encoder } from './encoder.js';
import type { RenderPage, Route } from './page.js';
import type { Renderer, RenderTask } from './service.js';

const LIMIT_SECONDS = 1800;

function run(cmd: string, args: string[], limitSeconds = 600) {
  return new Promise<void>((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    const timer = setTimeout(() => p.kill('SIGKILL'), limitSeconds * 1000);
    p.on('close', (code) => (clearTimeout(timer), code === 0 ? ok() : fail(new Error(`ffmpeg keluar ${code}: ${err.split('\n').slice(-3).join(' ')}`))));
    p.on('error', (e) => (clearTimeout(timer), fail(e)));
  });
}

function saveBody(req: IncomingMessage, to: string, max: number) {
  return new Promise<number>((ok, fail) => {
    let n = 0;
    const out = fs.createWriteStream(to);
    req.on('data', (d: Buffer) => {
      n += d.length;
      if (n > max) req.destroy(), out.destroy(), fail(new Error('terlalu besar'));
    });
    req.pipe(out);
    out.on('finish', () => ok(n));
    out.on('error', fail);
  });
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let s = '';
  for await (const d of req) if ((s += d).length > 65536) break;
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
}

interface Running {
  key: string;
  task: RenderTask;
  progress: (percent: number, stage?: string) => void;
  /** `encoded`: ffmpeg wrote the final MP4 itself (--ffmpeg-encode), nothing to convert */
  finish: (r: { error?: string; audio?: string; encoded?: string }) => void;
  /** --ffmpeg-encode: the frames the page hands over go into this ffmpeg */
  enc?: EncodeSession;
}

export interface JobRunner {
  renderer: Renderer;
  route: Route;
  setPort(port: number): void;
}

/**
 * `connect` (phones, the phone's Chrome): renders in a new tab of a Chrome that is already running instead of a Chrome
 * of its own; returns that Chrome's DevTools browser endpoint (asked again for every render: Chrome may have been
 * closed, the forward redone). The tab may only reach this engine (every other request is blocked, like the
 * host-resolver rule of a Chrome of its own), is closed afterwards, and that Chrome is never closed.
 */
export function createJobRunner(o: { chrome: string; ffmpeg: string; page: RenderPage; gpu?: boolean; transparent?: boolean; note?: (s: string) => void; connect?: () => Promise<string>; encoder?: Encoder | null }): JobRunner {
  const { chrome, ffmpeg, page, gpu = false, transparent = true, note = () => undefined, connect, encoder = null } = o;
  let port = 0;
  const running = new Map<string, Running>();

  const renderer: Renderer = async (task, { progress, signal }) => {
    // Chrome without VP9 alpha: refuse quickly (the motion engine would wait forever); the web uses the server or phone
    if (task.kind === 'klip' && task.transparent && !transparent) throw new Error(EngineError.NoTransparent);
    const key = crypto.randomBytes(16).toString('hex');
    let finish!: Running['finish'];
    const finished = new Promise<{ error?: string; audio?: string; encoded?: string }>((ok) => (finish = ok));
    const clip = task.kind === 'klip';
    // whole videos only: code clips are made by the motion engine (its own encoder, VP9 alpha for transparent ones)
    const enc = encoder && !clip ? new EncodeSession(encoder, task.dir) : undefined;
    running.set(task.job, { key, task, progress, finish, enc });
    const timer = setTimeout(() => finish({ error: EngineError.Timeout }), LIMIT_SECONDS * 1000);
    const abort = () => finish({ error: 'Dibatalkan.' });
    signal?.addEventListener('abort', abort);
    let browser: Browser | undefined;
    let tab: Page | undefined;
    try {
      progress(0, 'Menyiapkan');
      if (connect) {
        browser = await puppeteer.connect({ browserWSEndpoint: await connect(), defaultViewport: null, protocolTimeout: 120_000 });
        browser.on('disconnected', () => finish({ error: EngineError.ChromeStopped }));
        tab = await browser.newPage();
        // only this engine: the render page, its package and its result (data: and blob: never leave the tab)
        await tab.setRequestInterception(true);
        tab.on('request', (r) => {
          if (r.isInterceptResolutionHandled()) return;
          let ok = false;
          try {
            const u = new URL(r.url());
            ok = u.protocol === 'data:' || u.protocol === 'blob:' || (u.hostname === '127.0.0.1' && u.port === String(port));
          } catch {
            ok = false;
          }
          void (ok ? r.continue() : r.abort('blockedbyclient')).catch(() => undefined);
        });
      } else {
        const profile = path.join(task.dir, 'profil');
        await fsp.mkdir(path.join(profile, 'Default'), { recursive: true });
        await fsp.writeFile(
          path.join(profile, 'Default', 'Preferences'),
          JSON.stringify({ webkit: { webprefs: { fonts: { standard: { Zyyy: 'Roboto' }, sansserif: { Zyyy: 'Roboto' }, serif: { Zyyy: 'Noto Serif' } } } } }),
        );
        browser = await puppeteer.launch({
          executablePath: chrome,
          headless: true,
          // Android: the way that worked in the Chrome check (pipe = no DevTools socket, see chrome.ts)
          pipe: chromePipe(),
          userDataDir: profile,
          args: [
            '--no-first-run', '--mute-audio', '--disable-extensions', '--disable-background-networking', '--disable-sync',
            '--metrics-recording-only', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage',
            // software, the system GPU, or (Linux + NVIDIA) the way to the GPU the Chrome check found
            ...gpuArgs(gpu),
            '--enable-unsafe-webgpu', ...(gpuArgs(gpu) === softwareGpuArgs ? ['--use-webgpu-adapter=swiftshader'] : []), '--enable-features=Vulkan',
            '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
            ...chromePlatformArgs(),
          ],
        });
        browser.on('disconnected', () => finish({ error: EngineError.ChromeStopped }));
        tab = await browser.newPage();
      }
      tab.on('pageerror', (e) => note(`page error ${task.job}: ${String((e as Error)?.message || e).slice(0, 300)}`));
      tab.on('console', (m) => void (m.type() === 'error' && note(`console ${task.job}: ${m.text().slice(0, 300)}`)));
      // encoder=mesin: the page hands its frames to this engine's ffmpeg (a render page without that mode ignores it
      // and sends a finished MP4 as before)
      await tab.goto(`http://127.0.0.1:${port}/render/render.html?job=${task.job}&kunci=${key}${clip ? '&jenis=klip' : ''}${enc ? '&encoder=mesin' : ''}`, { waitUntil: 'load', timeout: 120_000 });
      const result = await finished;
      if (result.error) throw new Error(result.error);
      if (result.encoded) return { file: result.encoded, type: 'video/mp4' };
      progress(99, clip ? 'Menyelesaikan klip' : 'Menyelesaikan video');
      const raw = path.join(task.dir, 'mentah.mp4');
      const webm = clip && task.transparent;
      const file = path.join(task.dir, webm ? 'hasil.webm' : 'hasil.mp4');
      if (clip) await fsp.rename(raw, file);
      else await run(ffmpeg, ['-y', '-v', 'error', '-i', raw, '-map', '0', '-c:v', 'copy', ...(result.audio === 'opus' ? ['-c:a', 'aac', '-b:a', '192k'] : ['-c:a', 'copy']), '-movflags', '+faststart', file]);
      return { file, type: webm ? 'video/webm' : 'video/mp4' };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      // a render that failed or was cancelled half-way leaves no ffmpeg behind (after success it has already ended)
      enc?.kill();
      running.delete(task.job);
      if (connect) {
        // the phone's own Chrome stays open: only the render tab is closed
        browser?.removeAllListeners('disconnected');
        await tab?.close().catch(() => undefined);
        await browser?.disconnect().catch(() => undefined);
      } else await browser?.close().catch(() => undefined);
    }
  };

  const LOCAL = new RegExp(`^/lokal/(${JOB_ID.source.slice(1, -1)})/(proyek\\.json|klip\\.json|aset/([\\w-]+)|kemajuan|hasil|galat|encode/(?:mulai|audio|bingkai|selesai))$`);

  /** /render/* (the page) and /lokal/<job>/... (only for the render Chrome, needs the per-render key). */
  const route: Route = async (req, res, url) => {
    if (await page.route(req, res, url)) return true;
    const m = url.pathname.match(LOCAL);
    if (!m) return false;
    const r = running.get(m[1]);
    if (!r || url.searchParams.get('kunci') !== r.key) return res.writeHead(403), res.end(), true;
    const pkg = r.task.packageDir;
    if (m[2] === 'proyek.json' || m[2] === 'klip.json' || m[3]) {
      const f = m[3] ? path.join(pkg, 'aset', m[3]) : path.join(pkg, m[2]);
      if (!fs.existsSync(f)) return res.writeHead(404), res.end(), true;
      res.writeHead(200, { 'content-type': m[3] ? 'application/octet-stream' : 'application/json', 'content-length': (await fsp.stat(f)).size });
      fs.createReadStream(f).pipe(res);
      return true;
    }
    if (m[2] === 'kemajuan') {
      const b = await readJson(req);
      const stage = typeof b.tahap === 'string' ? b.tahap : '';
      if (Number(b.total) > 0) r.progress(Math.min(98, Math.floor((Number(b.selesai) / Number(b.total)) * 98)), stage);
      else if (stage) r.progress(r.task.persen ?? 0, stage);
      return res.writeHead(204), res.end(), true;
    }
    if (m[2] === 'galat') {
      const b = await readJson(req);
      r.finish({ error: String(b.pesan || 'Render gagal.').slice(0, 300) });
      return res.writeHead(204), res.end(), true;
    }
    if (m[2].startsWith('encode/')) {
      // --ffmpeg-encode: settings, audio, frames and "done" from the page go into this render's ffmpeg
      if (!r.enc || req.method !== 'POST') return res.writeHead(409), res.end(), true;
      try {
        if (m[2] === 'encode/mulai') r.enc.start(await readJson(req));
        else if (m[2] === 'encode/audio') await r.enc.addAudio(req);
        else if (m[2] === 'encode/bingkai') await r.enc.addFrame(req);
        else r.finish({ encoded: await r.enc.finish() });
        res.writeHead(204);
        res.end();
      } catch (e) {
        const message = (e as Error).message.slice(0, 300);
        // a broken encode ends the render with the reason (the page would otherwise go on sending frames)
        if (m[2] !== 'encode/mulai') r.finish({ error: message });
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end(message);
      }
      return true;
    }
    await saveBody(req, path.join(r.task.dir, 'mentah.mp4'), 8 * 1073741824);
    r.finish({ audio: String(req.headers['x-kodek-audio'] || '') });
    res.writeHead(204);
    res.end();
    return true;
  };

  return { renderer, route, setPort: (p) => void (port = p) };
}
