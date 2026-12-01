// Uji render sungguhan (Rencana 1 Tugas 8): Chrome + halaman render HypeFrame (dist-render, disajikan sebagai "web"
// lokal) + ffmpeg. Lambat; hanya jalan bila HF_UJI_CHROME=1. dist-render diambil dari HF_DIST_RENDER (bawaan
// ../video-ai-apk/dist-render) dan versi.json-nya dibuat dulu oleh tools/versi-render.cjs.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import ffmpeg from 'ffmpeg-static';
import { buatZip } from './bantu-zip.js';

const JALAN = process.env.HF_UJI_CHROME === '1';
const DIST = process.env.HF_DIST_RENDER || path.resolve('..', 'video-ai-apk', 'dist-render');
const tidur = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// Ukuran klip uji: HF_UJI_UKURAN=1080x1920 untuk ukuran penuh. Bawaan kecil supaya lulus di laptop ber-RAM kecil.
const [W, H] = (process.env.HF_UJI_UKURAN || '360x640').split('x').map(Number);

test('render klip kode sungguhan di mesin', { skip: !JALAN && 'HF_UJI_CHROME belum 1', timeout: 600_000 }, async (t) => {
  execFileSync(process.execPath, [path.resolve(DIST, '..', 'tools', 'versi-render.cjs'), DIST]);
  const versi = JSON.parse(fs.readFileSync(path.join(DIST, 'versi.json'), 'utf8'));
  assert.match(versi.versi, /^[0-9a-f]{12}$/);
  assert.ok(versi.utama.includes('render.html'));

  // "web" lokal: menyajikan dist-render di /render/, menghitung berkas yang diminta mesin
  const diminta = [];
  const web = http.createServer((req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    diminta.push(p);
    const f = path.join(DIST, p.replace(/^\/render\//, ''));
    if (!p.startsWith('/render/') || !f.startsWith(DIST) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) return res.writeHead(404), res.end();
    res.writeHead(200);
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((ok) => web.listen(0, '127.0.0.1', ok));
  t.after(() => web.close());
  const WEB = `http://127.0.0.1:${web.address().port}`;

  const { siapkanChrome, versiChrome, periksaChrome } = await import('../src/render/chrome.js');
  const { buatHalaman } = await import('../src/render/halaman.js');
  const { buatKerja } = await import('../src/render/kerja.js');
  const { buatLayananRender } = await import('../src/render/layanan.js');
  const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hfm-kerja-'));
  const chrome = await siapkanChrome(path.join(DIR, 'cache'), () => undefined);
  assert.match(await versiChrome(chrome), /^\d+\.\d+/);
  // kemampuan encoder Chrome ini: H.264 wajib; VP9 dengan alpha (klip transparan) tidak ada di semua Chrome
  const info = await periksaChrome(chrome);
  assert.equal(info.avc, true);
  assert.equal(typeof info.transparan, 'boolean');
  const halaman = buatHalaman({ web: WEB, folderCache: path.join(DIR, 'cache') });
  assert.equal((await halaman.siapkan()).versi, versi.versi);
  const catatan = [];
  const kerja = buatKerja({ chrome, ffmpeg, halaman, transparan: info.transparan, catat: (s) => catatan.push(s) });
  t.after(() => catatan.length && console.log(`catatan Chrome:\n${catatan.slice(-20).join('\n')}`));
  const KUNCI = crypto.randomBytes(32).toString('base64url');
  const layanan = await buatLayananRender({ folder: path.join(DIR, 'tugas'), kunci: KUNCI, asal: WEB, renderer: kerja.renderer, tambahanRute: kerja.rute });
  kerja.aturPort(layanan.port);
  const L = `http://127.0.0.1:${layanan.port}`;

  const tiket = (isi) => {
    const kini = Date.now();
    const b = Buffer.from(JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: W, h: H, fps: 30, menit: 0, maksMb: 100, buat: kini, exp: kini + 3600_000, jenis: 'klip', ...isi })).toString('base64url');
    return { t: `v1.${b}.${crypto.createHmac('sha256', KUNCI).update(`tiket.${b}`).digest('base64url')}`, job: JSON.parse(Buffer.from(b, 'base64url').toString()).job };
  };
  async function renderKlip(klip) {
    const { t: tk, job } = tiket();
    const h = { authorization: `Bearer ${tk}` };
    assert.equal((await fetch(`${L}/tugas`, { method: 'POST', headers: h })).status, 201);
    const zip = buatZip([['klip.json', JSON.stringify({ klip: { durationInFrames: 60, fps: 30, width: W, height: H, engine: 'html', code: '', css: '', html: '', transparent: false, assetIds: [], pustaka: [], ...klip } })]]);
    await fetch(`${L}/tugas/${job}/potongan/0`, { method: 'PUT', headers: { ...h, 'x-sha256': sha(zip) }, body: zip });
    await fetch(`${L}/tugas/${job}/mulai`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: 1, ukuran: zip.length, sha256: sha(zip) }) });
    let s;
    for (const akhir = Date.now() + 300_000; Date.now() < akhir; await tidur(500)) {
      s = await (await fetch(`${L}/tugas/${job}`, { headers: h })).json();
      if (['selesai', 'gagal', 'batal'].includes(s.status)) break;
    }
    const r = s.status === 'selesai' ? await fetch(`${L}/tugas/${job}/hasil`, { headers: h }) : null;
    return { s, jenis: r?.headers.get('content-type'), isi: r ? Buffer.from(await r.arrayBuffer()) : null };
  }
  const periksa = (isi, akhiran) => {
    const f = path.join(DIR, `hasil.${akhiran}`);
    fs.writeFileSync(f, isi);
    const o = spawnSync(ffmpeg, ['-hide_banner', '-i', f], { encoding: 'utf8' }).stderr;
    const d = o.match(/Duration: (\d+):(\d+):([\d.]+)/);
    return { detik: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : NaN, ukuran: o.match(/, (\d{3,5})x(\d{3,5})/)?.slice(1, 3).join('x') };
  };

  try {
    await t.test(`klip HTML 2 detik -> MP4 ${W}x${H} sekitar 2 detik`, async () => {
      const r = await renderKlip({ html: '<div class="kotak"></div>', css: 'html,body{margin:0;width:100%;height:100%}.kotak{position:absolute;inset:0;background:#ff0000;animation:ganti 2s linear forwards}@keyframes ganti{to{background:#0000ff}}' });
      assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
      assert.equal(r.jenis, 'video/mp4');
      const p = periksa(r.isi, 'mp4');
      assert.ok(Math.abs(p.detik - 2) <= 0.1, `durasi ${p.detik}`);
      assert.equal(p.ukuran, `${W}x${H}`);
    });
    await t.test('klip transparan -> WebM, atau ditolak cepat dengan pesan jelas bila Chrome ini tidak bisa', async () => {
      const mulai = Date.now();
      const r = await renderKlip({ transparent: true, html: '<div style="width:100px;height:100px;background:#3dd6c3;border-radius:50%"></div>', css: 'html,body{margin:0;background:transparent}' });
      if (info.transparan) {
        assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
        assert.equal(r.jenis, 'video/webm');
      } else {
        assert.equal(r.s.status, 'gagal', JSON.stringify(r.s));
        assert.equal(r.s.galat, 'Klip transparan belum bisa dibuat di mesin ini.');
        assert.ok(Date.now() - mulai < 15_000, 'penolakan harus cepat, bukan menggantung');
      }
    });
    await t.test('kode yang memanggil internet tetap selesai (jaringan Chrome diblokir)', async () => {
      const r = await renderKlip({ html: '<div id="x">hai</div>', code: "fetch('https://contoh.id/bocor').catch(function(){document.getElementById('x').textContent='terblokir'})" });
      assert.equal(r.s.status, 'selesai', JSON.stringify(r.s));
    });
    assert.ok(diminta.length > 0 && diminta.length < 400, `berkas halaman diminta: ${diminta.length} (diambil sesuai kebutuhan, bukan semua)`);
  } finally {
    await layanan.berhenti();
    fs.rmSync(DIR, { recursive: true, force: true });
  }
});
