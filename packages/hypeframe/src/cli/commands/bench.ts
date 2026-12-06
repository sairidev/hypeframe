// `hypeframe bench`: how fast this machine encodes video, measured in the same Chrome with the same GPU setting a real
// render uses. 150 animated frames (5 s at 30 fps) are drawn and encoded to H.264 at 720p and at 1080p; the result is an
// estimate of how long a 60-second video takes. Real projects with heavy effects take longer.
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { cacheDir } from '../../config/paths.js';
import { readSettings, renderHpMode, resolveSettings, saveSettings } from '../../config/settings.js';
import { chromeHp } from '../../render/chromeHp.js';
import { linuxChromiumReady } from '../../agent/linux.js';
import { checkChrome, chromePipe, chromePlatformArgs, errorText, gpuArgs, hasNvidia, prepareChrome } from '../../render/chrome.js';
import { isAndroid } from '../../util/which.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color } from '../../ui/theme.js';
import { seconds, table } from '../../util/format.js';
import type { Args } from '../args.js';

const FRAMES = 150;
const SIZES = [
  { label: '720p', w: 1280, h: 720, codec: 'avc1.64001f' },
  { label: '1080p', w: 1920, h: 1080, codec: 'avc1.640028' },
];

// Runs inside Chrome. Kept as plain JavaScript text so no bundler or transpiler helper ends up in the page.
// Draws a moving scene (gradient, shapes, text) per frame and encodes it. -> frames per second.
const ENCODE_BENCH = `async (cfg) => {
  const canvas = new OffscreenCanvas(cfg.w, cfg.h);
  const ctx = canvas.getContext('2d');
  let failed = null;
  const enc = new VideoEncoder({ output: () => {}, error: (e) => (failed = e) });
  enc.configure({ codec: cfg.codec, width: cfg.w, height: cfg.h, bitrate: cfg.w * cfg.h * 6, framerate: 30 });
  const t0 = performance.now();
  for (let i = 0; i < cfg.frames; i++) {
    const p = i / cfg.frames;
    const grad = ctx.createLinearGradient(0, 0, cfg.w, cfg.h);
    grad.addColorStop(0, 'hsl(' + (170 + p * 90) + ', 60%, 18%)');
    grad.addColorStop(1, 'hsl(' + (250 + p * 60) + ', 55%, 10%)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cfg.w, cfg.h);
    for (let k = 0; k < 40; k++) {
      const a = p * Math.PI * 2 + k * 0.6;
      ctx.beginPath();
      ctx.fillStyle = 'hsla(' + ((k * 37) % 360) + ', 80%, 65%, 0.55)';
      ctx.arc(cfg.w / 2 + Math.cos(a) * cfg.w * 0.35 * Math.sin(k), cfg.h / 2 + Math.sin(a * 1.3) * cfg.h * 0.35, 20 + (k % 7) * 12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fff';
    ctx.font = '600 ' + Math.round(cfg.h / 9) + 'px sans-serif';
    ctx.fillText('HypeFrame', cfg.w * 0.1 + p * cfg.w * 0.4, cfg.h * 0.55);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / 30) });
    enc.encode(frame, { keyFrame: i % 60 === 0 });
    frame.close();
    while (enc.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
    if (failed) throw new Error(String(failed));
  }
  await enc.flush();
  enc.close();
  return cfg.frames / ((performance.now() - t0) / 1000);
}`;

export async function bench(args: Args) {
  const s = resolveSettings(args.flags);
  // phones: the HypeFrame Web tab makes the videos (nothing to measure here), or the phone's own Chrome (its GPU)
  const hp = renderHpMode();
  console.log(`\n  ${color.bold(t('bench.title'))} ${color.muted(`(${s.gpu || hp === 'chrome' ? t('bench.gpu') : t('bench.cpu')})`)}\n`);
  if (hp === 'browser') {
    log.info(t('render.inBrowser'));
    return;
  }
  if (hp === 'chrome') {
    let endpoint: string;
    try {
      endpoint = (await chromeHp({ lastPort: readSettings().chromeHpPort, remember: (port) => saveSettings({ chromeHpPort: port }) })).endpoint;
    } catch (e) {
      log.error(t('hp.failed', { reason: errorText(e) }));
      log.detail('hypeframe chrome-hp');
      return;
    }
    const b = await puppeteer.connect({ browserWSEndpoint: endpoint, defaultViewport: null, protocolTimeout: 300_000 });
    return measure(b, true);
  }
  const chrome = await prepareChrome(cacheDir(), (percent, what) => void (percent === 0 ? log.info(`${t('render.downloading')} ${color.muted(what)}`) : percent % 20 === 0 && log.detail(`${what} ${percent}%`)));
  // Android: find the way this phone's Chromium starts (pipe instead of the DevTools socket, safer flags) before the
  // test, the same check the engine runs at start; without it the test used the plain way and stopped at
  // "socket hang up" (photo 2026-12-03)
  // Linux with an NVIDIA GPU and --gpu (Google Colab): find the way to the GPU first and say which GPU draws
  if (s.gpu && hasNvidia() && !isAndroid()) {
    const info = await checkChrome(chrome, { gpu: true });
    if (info.gpu) log.ok(t('render.gpuOn', { name: info.gpu }));
    else log.warn(t('render.gpuNotReached'));
  }
  if (isAndroid()) {
    try {
      await checkChrome(chrome, { gpu: s.gpu });
    } catch (e) {
      log.error(errorText(e).split('\n')[0].slice(0, 480));
      // what Chrome itself logged when started on its own (Android: checkChrome), line by line
      for (const l of (e as { chromeLog?: string[] }).chromeLog ?? []) log.detail(`Chrome: ${l}`);
      if (!linuxChromiumReady()) log.detail(t('doctor.tryChromiumMini'));
      return;
    }
  }
  const b = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    pipe: chromePipe(),
    protocolTimeout: 300_000,
    args: ['--no-first-run', '--disable-extensions', ...gpuArgs(s.gpu), ...chromePlatformArgs()],
  });
  return measure(b, false);
}

/** The test in a new tab of `b`; `shared` (the phone's Chrome): that tab is closed and Chrome stays open. */
async function measure(b: Browser, shared: boolean) {
  const srv = http.createServer((_q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end('<!doctype html><title>bench</title>')));
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const rows: [string, string][] = [];
  let page: Page | undefined;
  try {
    page = await b.newPage();
    await page.goto(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
    for (const size of SIZES) {
      log.info(t('bench.running', { size: size.label }));
      try {
        const fps = Number(await page.evaluate(`(${ENCODE_BENCH})(${JSON.stringify({ w: size.w, h: size.h, codec: size.codec, frames: FRAMES })})`));
        if (!(fps > 0)) throw new Error('encoder');
        const minute = (60 * 30) / fps;
        rows.push([color.muted(size.label), `${color.bold(fps.toFixed(0))} fps  ${color.muted(t('bench.estimate', { time: seconds(minute * 1000) }))}`]);
      } catch (e) {
        rows.push([color.muted(size.label), color.error(String((e as Error).message).split('\n')[0].slice(0, 80))]);
      }
    }
  } finally {
    if (shared) {
      await page?.close().catch(() => undefined);
      await b.disconnect().catch(() => undefined);
    } else await b.close().catch(() => undefined);
    srv.close();
  }
  console.log('');
  console.log(table(rows));
  console.log(`\n  ${color.muted(t('bench.note'))}\n`);
}
