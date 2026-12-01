// Chrome untuk render: pakai Chrome/Edge yang sudah terpasang; kalau tidak ada, unduh Chrome for Testing (stable)
// sekali ke cache mesin.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Browser, detectBrowserPlatform, install, resolveBuildId } from '@puppeteer/browsers';
import puppeteer from 'puppeteer-core';

function kandidat() {
  const e = process.env;
  if (process.platform === 'win32') {
    return [e.PROGRAMFILES, e['PROGRAMFILES(X86)'], e.LOCALAPPDATA]
      .filter(Boolean)
      .flatMap((d) => [path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]);
  }
  if (process.platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'];
  const dariPath = [];
  for (const n of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    try {
      const p = execFileSync('which', [n], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (p) dariPath.push(p);
    } catch {
      // tidak ada
    }
  }
  return dariPath;
}

/** Chrome/Edge/Chromium yang sudah terpasang, atau null. HYPEFRAME_CHROME menimpa pencarian. */
export function cariChrome() {
  const paksa = process.env.HYPEFRAME_CHROME;
  if (paksa) return fs.existsSync(paksa) ? paksa : null;
  return kandidat().find((p) => fs.existsSync(p)) || null;
}

/** Jalur Chrome yang siap dipakai; mengunduh Chrome for Testing bila belum ada. lapor(persen, teks). */
export async function siapkanChrome(folderCache, lapor = () => undefined) {
  const ada = cariChrome();
  if (ada) return ada;
  const platform = detectBrowserPlatform();
  if (!platform) throw new Error('Sistem ini belum didukung untuk render (Chrome tidak tersedia).');
  const cacheDir = path.join(folderCache, 'chrome');
  const buildId = await resolveBuildId(Browser.CHROME, platform, 'stable');
  lapor(0, `Mengunduh Chrome ${buildId} untuk render (sekali saja)`);
  const r = await install({ browser: Browser.CHROME, buildId, cacheDir, platform, downloadProgressCallback: (a, b) => b > 0 && lapor(Math.floor((a / b) * 100), 'Mengunduh Chrome') });
  return r.executablePath;
}

/**
 * Kemampuan Chrome ini untuk render HypeFrame, dengan argumen GPU yang sama dengan render: {versi, avc, transparan}.
 * avc = H.264 (wajib); transparan = VP9 dengan alpha (klip transparan). Chrome Windows tanpa layar, misalnya, tidak
 * punya VP9 alpha, dan mesin motion akan menunggu tanpa akhir bila diberi klip transparan.
 */
export async function periksaChrome(chrome, { gpu = false } = {}) {
  const http = await import('node:http');
  const srv = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end('<!doctype html><title>periksa</title>')));
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const b = await puppeteer.launch({ executablePath: chrome, headless: true, protocolTimeout: 60_000, args: ['--no-first-run', '--disable-extensions', ...(gpu ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])] });
  try {
    const p = await b.newPage();
    await p.goto(`http://127.0.0.1:${srv.address().port}/`);
    const coba = (c) =>
      p
        .evaluate(async (c2) => {
          const s = await VideoEncoder.isConfigSupported(c2).catch(() => ({ supported: false }));
          if (s.supported !== true) return false;
          return await new Promise((ok) => {
            const e = new VideoEncoder({ output: () => ok(true), error: () => ok(false) });
            e.configure(c2);
            const k = new OffscreenCanvas(c2.width, c2.height);
            k.getContext('2d').fillRect(0, 0, 8, 8);
            const f = new VideoFrame(k, { timestamp: 0 });
            e.encode(f, { keyFrame: true });
            f.close();
            e.flush().catch(() => ok(false));
            setTimeout(() => ok(false), 10_000);
          });
        }, c)
        .catch(() => false);
    return {
      versi: (await b.version()).replace(/^[^/]*\//, ''),
      avc: await coba({ codec: 'avc1.42001f', width: 320, height: 568, bitrate: 1e6, framerate: 30 }),
      transparan: await coba({ codec: 'vp09.00.10.08', width: 320, height: 568, bitrate: 1e6, framerate: 30, alpha: 'keep' }),
    };
  } finally {
    await b.close().catch(() => undefined);
    srv.close();
  }
}

/** Versi Chrome (mis. "131.0.6778.86"); sekaligus membuktikan Chrome bisa dijalankan tanpa layar. */
export async function versiChrome(chrome) {
  const b = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run', '--disable-extensions'] });
  try {
    return (await b.version()).replace(/^[^/]*\//, '');
  } finally {
    await b.close().catch(() => undefined);
  }
}
