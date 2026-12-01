// Local render service: same API as the server worker (render-server/pekerja.mjs); tickets v1.<body>.<sig> are signed
// by the web with the engine's local key. Fake renderer (no Chrome).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRenderService, type JobEvent } from '../src/render/service.js';
import { makeZip } from './helpers/zip.js';

const KEY = crypto.randomBytes(32).toString('base64url');
const ORIGIN = 'https://hf.contoh.id';
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-service-'));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

/** A ticket as the web makes it: HMAC-SHA256 with the local key over "tiket.<body>". */
function ticket(extra: Record<string, unknown> = {}) {
  const now = Date.now();
  const b = Buffer.from(
    JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: 1080, h: 1920, fps: 30, menit: 0, maksMb: 50, buat: now, exp: now + 3600_000, jenis: 'klip', ...extra }),
  ).toString('base64url');
  return `v1.${b}.${crypto.createHmac('sha256', KEY).update(`tiket.${b}`).digest('base64url')}`;
}
const clipJson = (other: Record<string, unknown> = {}) => JSON.stringify({ klip: { durationInFrames: 60, fps: 30, width: 1080, height: 1920, engine: 'html', assetIds: ['a1'], ...other } });

let rendered = 0;
const events: JobEvent[] = [];
const service = await createRenderService({
  folder: FOLDER,
  key: KEY,
  origin: ORIGIN,
  partMb: 1,
  onJob: (e) => events.push(e),
  renderer: async (task, { progress }) => {
    rendered++;
    progress(50, 'Membuat klip');
    await sleep(150);
    const file = path.join(task.dir, 'hasil.mp4');
    fs.writeFileSync(file, Buffer.alloc(4096, 7));
    return { file, type: 'video/mp4' };
  },
});
const BASE = `http://127.0.0.1:${service.port}`;
const call = (tk: string | null, route: string, o: RequestInit & { headers?: Record<string, string> } = {}) =>
  fetch(`${BASE}${route}`, { ...o, headers: { ...(o.headers || {}), ...(tk ? { authorization: `Bearer ${tk}` } : {}) } });
const jobOf = (tk: string) => JSON.parse(Buffer.from(tk.split('.')[1], 'base64url').toString()).job as string;

async function upload(tk: string, zip: Buffer, parts = 3) {
  const size = Math.ceil(zip.length / parts);
  for (let i = 0; i < parts; i++) {
    const part = zip.subarray(i * size, (i + 1) * size);
    const r = await call(tk, `/tugas/${jobOf(tk)}/potongan/${i}`, { method: 'PUT', headers: { 'x-sha256': sha(part) }, body: new Uint8Array(part) });
    assert.equal(r.status, 200);
  }
  return call(tk, `/tugas/${jobOf(tk)}/mulai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: parts, ukuran: zip.length, sha256: sha(zip) }) });
}
async function waitDone(tk: string, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) {
    const s = await (await call(tk, `/tugas/${jobOf(tk)}`)).json();
    if (['selesai', 'gagal', 'batal'].includes(s.status) || Date.now() > end) return s;
    await sleep(50);
  }
}

test('no ticket 401; a ticket signed with another key 401', async () => {
  assert.equal((await call(null, '/tugas', { method: 'POST' })).status, 401);
  const fake = `v1.${Buffer.from('{}').toString('base64url')}.${'x'.repeat(43)}`;
  assert.equal((await call(fake, '/tugas', { method: 'POST' })).status, 401);
});

test('full flow: create, upload 3 parts, start, finish, partial download (Range)', async () => {
  const tk = ticket();
  const created = await call(tk, '/tugas', { method: 'POST' });
  assert.equal(created.status, 201);
  const b = await created.json();
  assert.equal(b.status, 'unggah');
  assert.equal(b.potonganMb, 1);
  assert.equal(b.kwitansi, null);
  const started = await upload(tk, makeZip([['klip.json', clipJson()], ['aset/a1', Buffer.alloc(3000, 1)]]));
  assert.equal(started.status, 200);
  assert.ok(['antre', 'jalan'].includes((await started.json()).status));
  const s = await waitDone(tk);
  assert.equal(s.status, 'selesai', JSON.stringify(s));
  assert.equal(s.persen, 100);
  const r = await call(tk, `/tugas/${jobOf(tk)}/hasil`, { headers: { range: 'bytes=0-9' } });
  assert.equal(r.status, 206);
  assert.equal((await r.arrayBuffer()).byteLength, 10);
  // the same job can be read again (does not depend on the gateway connection)
  assert.equal((await (await call(tk, `/tugas/${jobOf(tk)}`)).json()).status, 'selesai');
  assert.deepEqual(events.slice(0, 3), ['queued', 'started', 'done']);
  // status.json keeps the 0.1.0 field names
  const saved = JSON.parse(fs.readFileSync(path.join(FOLDER, jobOf(tk), 'status.json'), 'utf8'));
  assert.equal(saved.status, 'selesai');
  assert.equal(saved.hasilBerkas, 'hasil.mp4');
});

test('wrong part digest -> 400', async () => {
  const tk = ticket();
  await call(tk, '/tugas', { method: 'POST' });
  const r = await call(tk, `/tugas/${jobOf(tk)}/potongan/0`, { method: 'PUT', headers: { 'x-sha256': 'ab'.repeat(32) }, body: new Uint8Array(100) });
  assert.equal(r.status, 400);
});

test('a ZIP containing ../outside -> job fails with a clear message, renderer not called', async () => {
  const before = rendered;
  const tk = ticket();
  await call(tk, '/tugas', { method: 'POST' });
  const r = await (await upload(tk, makeZip([['klip.json', clipJson()], ['aset/a1', 'x'], ['../luar', 'jahat']]), 1)).json();
  assert.equal(r.status, 'gagal');
  assert.equal(r.galat, 'Paket berisi berkas yang tidak diizinkan.');
  assert.equal(rendered, before);
  assert.equal(fs.existsSync(path.join(FOLDER, '..', 'luar')), false);
});

test('clip size differs from the ticket -> fails', async () => {
  const tk = ticket();
  await call(tk, '/tugas', { method: 'POST' });
  const r = await (await upload(tk, makeZip([['klip.json', clipJson({ width: 720 })], ['aset/a1', 'x']]), 1)).json();
  assert.equal(r.status, 'gagal');
  assert.match(r.galat, /Ukuran atau fps/);
});

test('cancel a job that is still uploading', async () => {
  const tk = ticket();
  await call(tk, '/tugas', { method: 'POST' });
  const r = await (await call(tk, `/tugas/${jobOf(tk)}`, { method: 'DELETE' })).json();
  assert.equal(r.status, 'batal');
});

test('a ticket for another job -> 403', async () => {
  const a = ticket();
  await call(a, '/tugas', { method: 'POST' });
  const b = ticket();
  assert.equal((await call(b, `/tugas/${jobOf(a)}`)).status, 403);
});

test('CORS: only the web origin, plus Private Network Access', async () => {
  const pre = await fetch(`${BASE}/tugas`, { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'PUT', 'access-control-request-private-network': 'true' } });
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  assert.equal(pre.headers.get('access-control-allow-private-network'), 'true');
  assert.match(pre.headers.get('access-control-allow-headers') || '', /x-sha256/);
  const other = await fetch(`${BASE}/tugas`, { method: 'OPTIONS', headers: { origin: 'https://jahat.contoh.id', 'access-control-request-method': 'PUT' } });
  assert.equal(other.headers.get('access-control-allow-origin'), null);
});

test('the service listens on 127.0.0.1 only', () => {
  assert.equal(service.address, '127.0.0.1');
});

test('a job that was running when the engine stopped is reported as restarted', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-service-restart-'));
  const job = 'r_0123456789abcdef';
  fs.mkdirSync(path.join(dir, job));
  fs.writeFileSync(path.join(dir, job, 'status.json'), JSON.stringify({ job, tiket: { jenis: 'video' }, status: 'jalan', dibuat: Date.now(), diperbarui: Date.now(), terunggah: 0 }));
  const s2 = await createRenderService({ folder: dir, key: KEY, origin: ORIGIN, renderer: async () => ({ file: '', type: '' }) });
  assert.equal(s2.jobs.get(job)?.status, 'gagal');
  assert.equal(s2.jobs.get(job)?.galat, 'Mesin dimulai ulang saat videomu diproses. Coba render lagi.');
  await s2.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test.after(async () => {
  await service.stop();
  fs.rmSync(FOLDER, { recursive: true, force: true });
});
