// Alat periksa (bukan uji otomatis): apakah encoder WebCodecs bisa dipakai di Chrome tanpa layar perangkat ini.
// Ukuran kecil + batas waktu pendek. Pakai: node uji/periksa-encoder.mjs [swiftshader|gpu]
import http from 'node:http';
import puppeteer from 'puppeteer-core';
import { cariChrome } from '../src/render/chrome.js';

const mode = process.argv[2] || 'swiftshader';
const srv = http.createServer((q, r) => (r.writeHead(200, { 'content-type': 'text/html' }), r.end('<!doctype html><title>x</title>')));
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const b = await puppeteer.launch({ executablePath: cariChrome(), headless: true, protocolTimeout: 40_000, args: ['--no-first-run', ...(mode === 'gpu' ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])] });
try {
  const p = await b.newPage();
  await p.goto(`http://127.0.0.1:${srv.address().port}/`);
  for (const [nama, c] of [
    ['avc bawaan', { codec: 'avc1.42001f', width: 360, height: 640, bitrate: 1e6, framerate: 30 }],
    ['avc prefer-software', { codec: 'avc1.42001f', width: 360, height: 640, bitrate: 1e6, framerate: 30, hardwareAcceleration: 'prefer-software' }],
    ['vp9 alpha', { codec: 'vp09.00.10.08', width: 360, height: 640, bitrate: 1e6, framerate: 30, alpha: 'keep' }],
  ]) {
    const h = await p
      .evaluate(async (c) => {
        const s = await VideoEncoder.isConfigSupported(c).catch((e) => ({ supported: 'galat ' + e.message }));
        if (s.supported !== true) return `didukung=${s.supported}`;
        return await new Promise((ok) => {
          const e = new VideoEncoder({ output: () => ok('encode ok'), error: (x) => ok('galat ' + x.message) });
          e.configure(c);
          const k = new OffscreenCanvas(c.width, c.height);
          k.getContext('2d').fillRect(0, 0, 10, 10);
          const f = new VideoFrame(k, { timestamp: 0 });
          e.encode(f, { keyFrame: true });
          f.close();
          e.flush().catch((x) => ok('galat flush ' + x.message));
          setTimeout(() => ok('habis waktu 10 dtk'), 10_000);
        });
      }, c)
      .catch((e) => `macet: ${e.message.slice(0, 80)}`);
    console.log(`${mode} | ${nama}: ${h}`);
  }
} finally {
  await b.close().catch(() => undefined);
  srv.close();
}
