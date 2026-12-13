// Blender jobs without Blender: blender.json checks (readConfig), the render service accepting a 'blender' package
// (blender.json + skrip.py + aset/), serving PNG/GLB/.blend results with their type, and the wrapper's contract.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { readConfig, WRAPPER } from '../src/blender/job.js';
import { createRenderService, RESULT_EXT, type RenderTask } from '../src/render/service.js';
import { makeZip } from './helpers/zip.js';

const task = { width: 1280, height: 720, fps: 24, seconds: 2 };

test('readConfig: defaults, clamps, and must match the ticket', () => {
  const c = readConfig({ lebar: 1280, tinggi: 720, fps: 24, frameAwal: 1, frameAkhir: 48, sampel: 99999, keluaran: 'apa', mesin: 'X', aset: { a_1: 'logo.svg', 'bad id': 'x', a_2: '../../etc/passwd', a_3: '.hidden' } }, task);
  assert.equal(c.keluaran, 'video');
  assert.equal(c.mesin, 'CYCLES');
  assert.equal(c.sampel, 4096);
  assert.equal(c.gpu, true);
  // path tricks are neutralised: ../ becomes .._ and a name starting with a dot is dropped
  assert.deepEqual(c.aset, { a_1: 'logo.svg' });
  assert.throws(() => readConfig({ lebar: 1920, tinggi: 1080, fps: 24 }, task), /tiket/);
  // video longer than the ticket allows
  assert.throws(() => readConfig({ lebar: 1280, tinggi: 720, fps: 24, frameAwal: 1, frameAkhir: 200 }, task), /melebihi/);
  // an image ignores the length check
  assert.equal(readConfig({ keluaran: 'gambar', lebar: 1280, tinggi: 720, fps: 24, frameAwal: 1, frameAkhir: 999 }, task).keluaran, 'gambar');
  const kebalik = readConfig({ lebar: 1280, tinggi: 720, fps: 24, frameAwal: 10, frameAkhir: 3, keluaran: 'model' }, task);
  assert.equal(kebalik.frameAkhir, 10);
});

test('wrapper: settings before and after the script, script errors marked, camera check, all outputs', () => {
  assert.ok(WRAPPER.indexOf('atur(bpy.context.scene)') < WRAPPER.indexOf('exec(compile('));
  assert.ok(WRAPPER.indexOf('exec(compile(') < WRAPPER.indexOf('atur(sc)'));
  for (const s of ['HF_GALAT_SKRIP', 'HF_SELESAI', 'HFP %d %d', 'export_scene.gltf', 'save_as_mainfile', 'film_transparent', 'compute_device_type', 'hf_aset']) assert.ok(WRAPPER.includes(s), s);
});

test('RESULT_EXT covers every Blender output', () => {
  assert.deepEqual(Object.keys(RESULT_EXT).sort(), ['application/x-blender', 'image/png', 'model/gltf-binary', 'video/mp4', 'video/webm']);
});

const KEY = crypto.randomBytes(32).toString('base64url');
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-blender-svc-'));
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
function ticket(extra: Record<string, unknown> = {}) {
  const now = Date.now();
  const b = Buffer.from(JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: 1280, h: 720, fps: 24, menit: 0, maksMb: 50, buat: now, exp: now + 3600_000, jenis: 'blender', ...extra })).toString('base64url');
  return `v1.${b}.${crypto.createHmac('sha256', KEY).update(`tiket.${b}`).digest('base64url')}`;
}
const seen: (RenderTask & { isi: string[] })[] = [];
const service = await createRenderService({
  folder: FOLDER,
  key: KEY,
  origin: 'https://hf.contoh.id',
  partMb: 1,
  renderer: async (t) => {
    // the package is cleaned when the job ends: look at it while the job runs
    seen.push({ ...t, isi: [fs.existsSync(path.join(t.packageDir, 'skrip.py')) ? 'skrip.py' : '', fs.existsSync(path.join(t.packageDir, 'aset', 'a_1')) ? 'aset/a_1' : ''] });
    // like runBlenderJob: the result ends up in the job folder; the "blender" work folder is cleaned later
    fs.mkdirSync(path.join(t.dir, 'blender', 'keluar'), { recursive: true });
    const file = path.join(t.dir, 'hasil.png');
    fs.writeFileSync(file, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 1)]));
    return { file, type: 'image/png' };
  },
});
const BASE = `http://127.0.0.1:${service.port}`;
const jobOf = (tk: string) => JSON.parse(Buffer.from(tk.split('.')[1], 'base64url').toString()).job as string;
const call = (tk: string, route: string, o: RequestInit & { headers?: Record<string, string> } = {}) => fetch(`${BASE}${route}`, { ...o, headers: { ...(o.headers || {}), authorization: `Bearer ${tk}` } });
async function run(tk: string, zip: Buffer) {
  assert.equal((await call(tk, '/tugas', { method: 'POST' })).status, 201);
  assert.equal((await call(tk, `/tugas/${jobOf(tk)}/potongan/0`, { method: 'PUT', headers: { 'x-sha256': sha(zip) }, body: new Uint8Array(zip) })).status, 200);
  await call(tk, `/tugas/${jobOf(tk)}/mulai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: 1, ukuran: zip.length, sha256: sha(zip) }) });
  for (let i = 0; i < 100; i++) {
    const s = await (await call(tk, `/tugas/${jobOf(tk)}`)).json();
    if (['selesai', 'gagal', 'batal'].includes(s.status)) return s;
    await new Promise((ok) => setTimeout(ok, 50));
  }
  throw new Error('timeout');
}

test('service: a blender package without skrip.py fails clearly', async () => {
  const s = await run(ticket(), makeZip([['blender.json', '{}']]));
  assert.equal(s.status, 'gagal');
  assert.match(s.galat, /skrip\.py/);
});

test('service: blender package runs and the PNG comes back as image/png', async () => {
  const tk = ticket();
  const s = await run(tk, makeZip([['blender.json', JSON.stringify({ keluaran: 'gambar' })], ['skrip.py', 'import bpy\n'], ['aset/a_1', 'svg']]));
  assert.equal(s.status, 'selesai', s.galat);
  const t = seen.at(-1)!;
  assert.equal(t.kind, 'blender');
  assert.deepEqual(t.isi, ['skrip.py', 'aset/a_1']);
  const r = await call(tk, `/tugas/${jobOf(tk)}/hasil`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.match(r.headers.get('content-disposition') || '', /\.png/);
  assert.equal(Buffer.from(await r.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
});

test('service: other files than blender.json, skrip.py and aset/ are refused', async () => {
  const s = await run(ticket(), makeZip([['blender.json', '{}'], ['skrip.py', 'x'], ['lain.sh', 'rm -rf /']]));
  assert.equal(s.status, 'gagal');
});

test.after(async () => {
  await service.stop();
  fs.rmSync(FOLDER, { recursive: true, force: true });
});
