// Uji layanan render lokal (Rencana 1 Tugas 7): API sama dengan worker server (render-server/pekerja.mjs), tiket
// v1.<isi>.<tanda> ditandatangani web dengan kunci lokal mesin. Perender tiruan (tanpa Chrome).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buatLayananRender } from '../src/render/layanan.js';
import { buatZip } from './bantu-zip.js';

const KUNCI = crypto.randomBytes(32).toString('base64url');
const ASAL = 'https://hf.contoh.id';
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), 'hfm-layanan-'));
const tidur = (ms) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');

/** Tiket seperti yang dibuat web: HMAC-SHA256 kunci lokal atas "tiket.<isi>". */
function tiket(isi) {
  const kini = Date.now();
  const b = Buffer.from(JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: 1080, h: 1920, fps: 30, menit: 0, maksMb: 50, buat: kini, exp: kini + 3600_000, jenis: 'klip', ...isi })).toString('base64url');
  return { teks: `v1.${b}.${crypto.createHmac('sha256', KUNCI).update(`tiket.${b}`).digest('base64url')}`, isi: JSON.parse(Buffer.from(b, 'base64url').toString()) };
}
const klipJson = (lain = {}) => JSON.stringify({ klip: { durationInFrames: 60, fps: 30, width: 1080, height: 1920, engine: 'html', assetIds: ['a1'], ...lain } });

let dirender = 0;
const layanan = await buatLayananRender({
  folder: FOLDER,
  kunci: KUNCI,
  asal: ASAL,
  potonganMb: 1,
  renderer: async (t, { lapor }) => {
    dirender++;
    lapor(50, 'Membuat klip');
    await tidur(150);
    const berkas = path.join(t.dir, 'hasil.mp4');
    fs.writeFileSync(berkas, Buffer.alloc(4096, 7));
    return { berkas, jenis: 'video/mp4' };
  },
});
const URL_L = `http://127.0.0.1:${layanan.port}`;
const minta = (t, jalur, opsi = {}) => fetch(`${URL_L}${jalur}`, { ...opsi, headers: { ...(opsi.headers || {}), ...(t ? { authorization: `Bearer ${t}` } : {}) } });

async function unggahPaket(t, zip, potong = 3) {
  const besar = Math.ceil(zip.length / potong);
  for (let i = 0; i < potong; i++) {
    const bagian = zip.subarray(i * besar, (i + 1) * besar);
    const r = await minta(t, `/tugas/${tiketJob(t)}/potongan/${i}`, { method: 'PUT', headers: { 'x-sha256': sha(bagian) }, body: bagian });
    assert.equal(r.status, 200);
  }
  return minta(t, `/tugas/${tiketJob(t)}/mulai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: potong, ukuran: zip.length, sha256: sha(zip) }) });
}
const tiketJob = (t) => JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()).job;
async function tungguSelesai(t, ms = 5000) {
  const akhir = Date.now() + ms;
  for (;;) {
    const s = await (await minta(t, `/tugas/${tiketJob(t)}`)).json();
    if (['selesai', 'gagal', 'batal'].includes(s.status) || Date.now() > akhir) return s;
    await tidur(50);
  }
}

test('tanpa tiket 401, tiket dengan kunci lain 401', async () => {
  assert.equal((await minta(null, '/tugas', { method: 'POST' })).status, 401);
  const palsu = `v1.${Buffer.from('{}').toString('base64url')}.${'x'.repeat(43)}`;
  assert.equal((await minta(palsu, '/tugas', { method: 'POST' })).status, 401);
});

test('alur lengkap: buat, unggah 3 potongan, mulai, selesai, unduh sebagian (Range)', async () => {
  const t = tiket().teks;
  const buat = await minta(t, '/tugas', { method: 'POST' });
  assert.equal(buat.status, 201);
  const b = await buat.json();
  assert.equal(b.status, 'unggah');
  assert.equal(b.potonganMb, 1);
  assert.equal(b.kwitansi, null);
  const mulai = await unggahPaket(t, buatZip([['klip.json', klipJson()], ['aset/a1', Buffer.alloc(3000, 1)]]));
  assert.equal(mulai.status, 200);
  assert.ok(['antre', 'jalan'].includes((await mulai.json()).status));
  const s = await tungguSelesai(t);
  assert.equal(s.status, 'selesai', JSON.stringify(s));
  assert.equal(s.persen, 100);
  const r = await minta(t, `/tugas/${tiketJob(t)}/hasil`, { headers: { range: 'bytes=0-9' } });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 10);
  // Review Focus 3: status tugas yang sama tetap bisa dibaca lagi (tidak bergantung pada sambungan gateway)
  assert.equal((await (await minta(t, `/tugas/${tiketJob(t)}`)).json()).status, 'selesai');
});

test('sidik potongan salah -> 400', async () => {
  const t = tiket().teks;
  await minta(t, '/tugas', { method: 'POST' });
  const r = await minta(t, `/tugas/${tiketJob(t)}/potongan/0`, { method: 'PUT', headers: { 'x-sha256': 'ab'.repeat(32) }, body: Buffer.alloc(100) });
  assert.equal(r.status, 400);
});

test('ZIP berisi ../luar -> tugas gagal dengan pesan yang jelas, renderer tidak dipanggil', async () => {
  const sebelum = dirender;
  const t = tiket().teks;
  await minta(t, '/tugas', { method: 'POST' });
  const r = await (await unggahPaket(t, buatZip([['klip.json', klipJson()], ['aset/a1', 'x'], ['../luar', 'jahat']]), 1)).json();
  assert.equal(r.status, 'gagal');
  assert.equal(r.galat, 'Paket berisi berkas yang tidak diizinkan.');
  assert.equal(dirender, sebelum);
  assert.equal(fs.existsSync(path.join(FOLDER, '..', 'luar')), false);
});

test('ukuran klip tidak sama dengan tiket -> gagal', async () => {
  const t = tiket().teks;
  await minta(t, '/tugas', { method: 'POST' });
  const r = await (await unggahPaket(t, buatZip([['klip.json', klipJson({ width: 720 })], ['aset/a1', 'x']]), 1)).json();
  assert.equal(r.status, 'gagal');
  assert.match(r.galat, /Ukuran atau fps/);
});

test('batalkan tugas yang sedang diunggah', async () => {
  const t = tiket().teks;
  await minta(t, '/tugas', { method: 'POST' });
  const r = await (await minta(t, `/tugas/${tiketJob(t)}`, { method: 'DELETE' })).json();
  assert.equal(r.status, 'batal');
});

test('CORS: hanya origin web, izin jaringan lokal (Private Network Access)', async () => {
  const pre = await fetch(`${URL_L}/tugas`, { method: 'OPTIONS', headers: { origin: ASAL, 'access-control-request-method': 'PUT', 'access-control-request-private-network': 'true' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), ASAL);
  assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
  assert.match(pre.headers.get('access-control-allow-headers'), /x-sha256/);
  const lain = await fetch(`${URL_L}/tugas`, { method: 'OPTIONS', headers: { origin: 'https://jahat.contoh.id', 'access-control-request-method': 'PUT' } });
  assert.equal(lain.headers.get('access-control-allow-origin'), null);
});

test('layanan hanya mendengarkan di 127.0.0.1', () => {
  assert.equal(layanan.alamat, '127.0.0.1');
});

test.after(async () => {
  await layanan.berhenti();
  fs.rmSync(FOLDER, { recursive: true, force: true });
});
