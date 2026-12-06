// Real render: Chrome + the HypeFrame render page (dist-render, served as a local "web") + ffmpeg. Slow; runs only with
// HF_TEST_CHROME=1 (HF_UJI_CHROME=1 still works). dist-render comes from HF_DIST_RENDER (default
// ../video-ai-apk/dist-render next to this repo); its versi.json is made first by tools/versi-render.cjs.
// HF_TEST_SIZE=1080x1920 renders full size; the default is small so it passes on low-memory laptops.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ffmpegStatic from 'ffmpeg-static';
import { makeZip } from './helpers/zip.js';

const RUN = process.env.HF_TEST_CHROME === '1' || process.env.HF_UJI_CHROME === '1';
const DIST = process.env.HF_DIST_RENDER || path.resolve(import.meta.dirname, '..', '..', '..', '..', 'video-ai-apk', 'dist-render');
const ffmpeg = ffmpegStatic as unknown as string;
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const [W, H] = (process.env.HF_TEST_SIZE || process.env.HF_UJI_UKURAN || '360x640').split('x').map(Number);

test('a real code clip renders on the engine', { skip: !RUN && 'HF_TEST_CHROME is not 1', timeout: 600_000 }, async (t) => {
  execFileSync(process.execPath, [path.resolve(DIST, '..', 'tools', 'versi-render.cjs'), DIST]);
  const version = JSON.parse(fs.readFileSync(path.join(DIST, 'versi.json'), 'utf8'));
  assert.match(version.versi, /^[0-9a-f]{12}$/);
  assert.ok(version.utama.includes('render.html'));

  // local "web": serves dist-render under /render/ and counts the files the engine asks for
  const asked: string[] = [];
  const web = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url || '/', 'http://x').pathname);
    asked.push(p);
    const f = path.join(DIST, p.replace(/^\/render\//, ''));
    if (!p.startsWith('/render/') || !f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404), res.end();
    res.writeHead(200);
    fs.createReadStream(f).pipe(res);
  });
  await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok));
  t.after(() => web.close());
  const WEB = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;

  const { prepareChrome, checkChrome } = await import('../src/render/chrome.js');
  const { createPage } = await import('../src/render/page.js');
  const { createJobRunner } = await import('../src/render/job.js');
  const { createRenderService } = await import('../src/render/service.js');
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-render-'));
  const chrome = await prepareChrome(path.join(DIR, 'cache'));
  // H.264 is required; VP9 with alpha (transparent clips) is not in every Chrome
  const info = await checkChrome(chrome);
  assert.match(info.version, /^\d+\.\d+/);
  assert.equal(info.avc, true);
  assert.equal(typeof info.transparent, 'boolean');
  const page = createPage({ web: WEB, cacheDir: path.join(DIR, 'cache') });
  assert.equal((await page.prepare()).version, version.versi);
  const notes: string[] = [];
  const runner = createJobRunner({ chrome, ffmpeg, page, transparent: info.transparent, note: (s) => notes.push(s) });
  t.after(() => void (notes.length && console.log(`Chrome notes:\n${notes.slice(-20).join('\n')}`)));
  const KEY = crypto.randomBytes(32).toString('base64url');
  const service = await createRenderService({ folder: path.join(DIR, 'tugas'), key: KEY, origin: WEB, renderer: runner.renderer, extraRoute: runner.route });
  runner.setPort(service.port);

  const ticket = () => {
    const now = Date.now();
    const b = Buffer.from(
      JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: W, h: H, fps: 30, menit: 0, maksMb: 100, buat: now, exp: now + 3600_000, jenis: 'klip' }),
    ).toString('base64url');
    return { tk: `v1.${b}.${crypto.createHmac('sha256', KEY).update(`tiket.${b}`).digest('base64url')}`, job: JSON.parse(Buffer.from(b, 'base64url').toString()).job as string };
  };
  async function renderClip(clip: Record<string, unknown>, L = `http://127.0.0.1:${service.port}`) {
    const { tk, job } = ticket();
    const h = { authorization: `Bearer ${tk}` };
    assert.equal((await fetch(`${L}/tugas`, { method: 'POST', headers: h })).status, 201);
    const zip = makeZip([['klip.json', JSON.stringify({ klip: { durationInFrames: 60, fps: 30, width: W, height: H, engine: 'html', code: '', css: '', html: '', transparent: false, assetIds: [], pustaka: [], ...clip } })]]);
    await fetch(`${L}/tugas/${job}/potongan/0`, { method: 'PUT', headers: { ...h, 'x-sha256': sha(zip) }, body: new Uint8Array(zip) });
    await fetch(`${L}/tugas/${job}/mulai`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: 1, ukuran: zip.length, sha256: sha(zip) }) });
    let s: Record<string, unknown> = {};
    for (const end = Date.now() + 300_000; Date.now() < end; await sleep(500)) {
      s = await (await fetch(`${L}/tugas/${job}`, { headers: h })).json();
      if (['selesai', 'gagal', 'batal'].includes(String(s.status))) break;
    }
    const r = s.status === 'selesai' ? await fetch(`${L}/tugas/${job}/hasil`, { headers: h }) : null;
    return { s, type: r?.headers.get('content-type'), body: r ? Buffer.from(await r.arrayBuffer()) : null };
  }
  const probe = (body: Buffer, ext: string) => {
    const f = path.join(DIR, `hasil.${ext}`);
    fs.writeFileSync(f, body);
    const o = spawnSync(ffmpeg, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;
    const d = o.match(/Duration: (\d+):(\d+):([\d.]+)/);
    return { seconds: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : NaN, size: o.match(/, (\d{3,5})x(\d{3,5})/)?.slice(1, 3).join('x') };
  };

  try {
    await t.test(`2-second HTML clip -> MP4 ${W}x${H} of about 2 seconds`, async () => {
      const r = await renderClip({
        html: '<div class="kotak"></div>',
        css: 'html,body{margin:0;width:100%;height:100%}.kotak{position:absolute;inset:0;background:#ff0000;animation:ganti 2s linear forwards}@keyframes ganti{to{background:#0000ff}}',
      });
      assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
      assert.equal(r.type, 'video/mp4');
      const p = probe(r.body!, 'mp4');
      assert.ok(Math.abs(p.seconds - 2) <= 0.1, `duration ${p.seconds}`);
      assert.equal(p.size, `${W}x${H}`);
    });
    await t.test('transparent clip -> WebM, or refused quickly with a clear message when this Chrome cannot', async () => {
      const t0 = Date.now();
      const r = await renderClip({ transparent: true, html: '<div style="width:100px;height:100px;background:#3dd6c3;border-radius:50%"></div>', css: 'html,body{margin:0;background:transparent}' });
      if (info.transparent) {
        assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
        assert.equal(r.type, 'video/webm');
      } else {
        assert.equal(r.s.status, 'gagal', JSON.stringify(r.s));
        assert.equal(r.s.galat, 'Klip transparan belum bisa dibuat di mesin ini.');
        assert.ok(Date.now() - t0 < 15_000, 'the refusal must be quick, not hang');
      }
    });
    await t.test('code that calls the internet still finishes (Chrome network is blocked)', async () => {
      const r = await renderClip({ html: '<div id="x">hai</div>', code: "fetch('https://contoh.id/bocor').catch(function(){document.getElementById('x').textContent='terblokir'})" });
      assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
    });
    await t.test("the phone's Chrome (connect): a new tab of a running Chrome renders, the tab closes, that Chrome stays open, other hosts are blocked", async () => {
      const puppeteer = (await import('puppeteer-core')).default;
      // stands in for the phone's Chrome: already running, the engine only connects to it
      const ext = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-first-run'] });
      // another local server the scene must not reach (a Chrome of its own allows all of 127.0.0.1; the phone's Chrome
      // only this engine)
      let leaked = 0;
      const other = http.createServer((_q, r) => (leaked++, r.end('x')));
      await new Promise<void>((ok) => other.listen(0, '127.0.0.1', ok));
      try {
        const tabsBefore = (await ext.pages()).length;
        const notes2: string[] = [];
        const r2 = createJobRunner({ chrome: '', ffmpeg, page, transparent: info.transparent, connect: async () => ext.wsEndpoint(), note: (s) => notes2.push(s) });
        const svc2 = await createRenderService({ folder: path.join(DIR, 'tugas-hp'), key: KEY, origin: WEB, renderer: r2.renderer, extraRoute: r2.route });
        r2.setPort(svc2.port);
        try {
          const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/bocor`;
          const r = await renderClip(
            {
              html: '<div class="kotak"></div>',
              css: 'html,body{margin:0;width:100%;height:100%}.kotak{position:absolute;inset:0;background:#00ff00}',
              code: `fetch('${otherUrl}').catch(function(){}); fetch('https://contoh.id/bocor').catch(function(){})`,
            },
            `http://127.0.0.1:${svc2.port}`,
          );
          assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
          assert.equal(r.type, 'video/mp4');
          const p = probe(r.body!, 'mp4');
          assert.ok(Math.abs(p.seconds - 2) <= 0.1, `duration ${p.seconds}`);
          assert.equal(leaked, 0, 'the scene reached another local server');
          // the scene did ask (so 0 above is the block, not silence): Chrome logs the blocked request
          assert.ok(notes2.some((n) => /ERR_BLOCKED_BY_CLIENT/.test(n)), `no blocked request seen:\n${notes2.join('\n')}`);
          assert.equal(ext.connected, true, 'the running Chrome was closed');
          assert.equal((await ext.pages()).length, tabsBefore, 'the render tab was left open');
        } finally {
          await svc2.stop();
        }
      } finally {
        other.close();
        await ext.close();
      }
    });
    // a whole video (2 s, 360x640: a gradient circle, text, a 440 Hz tone), with Chrome's encoder or with ffmpeg's
    for (const viaFfmpeg of [false, true])
      await t.test(viaFfmpeg ? 'a whole video with --ffmpeg-encode: Chrome draws, ffmpeg (x264 here) encodes, audio kept' : 'a whole video, encoded in Chrome (every engine before 0.13): MP4 with audio', async () => {
      const { findEncoder } = await import('../src/render/encoder.js');
      const encoder = viaFfmpeg ? await findEncoder(ffmpeg, { nvidia: false }) : null;
      if (viaFfmpeg) assert.equal(encoder?.codec, 'libx264');
      const r3 = createJobRunner({ chrome, ffmpeg, page, transparent: info.transparent, encoder, note: (s) => notes.push(s) });
      const svc3 = await createRenderService({ folder: path.join(DIR, viaFfmpeg ? 'tugas-encode' : 'tugas-video'), key: KEY, origin: WEB, renderer: r3.renderer, extraRoute: r3.route });
      r3.setPort(svc3.port);
      try {
        // the project (2 s, 360x640: a gradient circle, text, a 440 Hz tone) was made with the web's own schema
        const pkg = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'proyek-video.json'));
        const wav = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-f', 'wav', '-']).stdout;
        const zip = makeZip([['proyek.json', pkg.toString()], ['aset/nada', wav]]);
        const now = Date.now();
        const b = Buffer.from(JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: 360, h: 640, fps: 30, menit: 0, maksMb: 100, buat: now, exp: now + 3600_000, jenis: 'video' })).toString('base64url');
        const job = JSON.parse(Buffer.from(b, 'base64url').toString()).job as string;
        const h = { authorization: `Bearer v1.${b}.${crypto.createHmac('sha256', KEY).update(`tiket.${b}`).digest('base64url')}` };
        const L = `http://127.0.0.1:${svc3.port}`;
        assert.equal((await fetch(`${L}/tugas`, { method: 'POST', headers: h })).status, 201);
        await fetch(`${L}/tugas/${job}/potongan/0`, { method: 'PUT', headers: { ...h, 'x-sha256': sha(zip) }, body: new Uint8Array(zip) });
        await fetch(`${L}/tugas/${job}/mulai`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: 1, ukuran: zip.length, sha256: sha(zip) }) });
        let s: Record<string, unknown> = {};
        for (const end = Date.now() + 300_000; Date.now() < end; await sleep(500)) {
          s = await (await fetch(`${L}/tugas/${job}`, { headers: h })).json();
          if (['selesai', 'gagal', 'batal'].includes(String(s.status))) break;
        }
        assert.equal(s.status, 'selesai', JSON.stringify(s));
        const body = Buffer.from(await (await fetch(`${L}/tugas/${job}/hasil`, { headers: h })).arrayBuffer());
        // with --ffmpeg-encode made by this engine's x264 (its version string is in the stream); without it by Chrome
        assert.equal(body.includes('x264 - core'), viaFfmpeg, viaFfmpeg ? 'the video was not encoded by ffmpeg' : 'the video was encoded by ffmpeg without --ffmpeg-encode');
        const f = path.join(DIR, viaFfmpeg ? 'hasil-encode.mp4' : 'hasil-video.mp4');
        fs.writeFileSync(f, body);
        const o = spawnSync(ffmpeg, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;
        const d = o.match(/Duration: (\d+):(\d+):([\d.]+)/)!;
        assert.ok(Math.abs(Number(d[3]) - 2) <= 0.15, `duration ${d[0]}`);
        assert.match(o, /Video: h264 .*360x640/);
        assert.match(o, /Audio: aac/);
        assert.ok(!fs.existsSync(path.join(DIR, 'tugas-encode', job, 'audio.f32')), 'the audio of the encode was left behind');
      } finally {
        await svc3.stop();
      }
      });
    assert.ok(asked.length > 0 && asked.length < 400, `render page files fetched: ${asked.length} (on demand, not everything)`);
  } finally {
    await service.stop();
    fs.rmSync(DIR, { recursive: true, force: true });
  }
});
