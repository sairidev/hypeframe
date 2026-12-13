// Uji contoh Studio Blender (bukan bagian `npm test`): tiap contoh dirender kecil (320x180, sampel sedikit) sebagai video
// lewat runBlenderJob, lalu 3 bingkai (awal, tengah, akhir) disusun jadi satu PNG untuk diperiksa mata.
// Pakai: HF_TEMPLAT=/k/templat.json HF_KELUAR=/keluar node --import tsx test/blender-templat.ts [id ...]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findBlender } from '../src/blender/blender.js';
import { runBlenderJob } from '../src/blender/job.js';
import type { RenderTask } from '../src/render/service.js';

type Templat = { id: string; nama: string; keluaran: string; mesin: string; detik: number; sampel: number; kode: string };
const semua = JSON.parse(fs.readFileSync(process.env.HF_TEMPLAT!, 'utf8')) as Templat[];
const pilih = process.argv.slice(2);
const daftar = pilih.length ? semua.filter((x) => pilih.includes(x.id)) : semua;
const keluar = process.env.HF_KELUAR || os.tmpdir();
fs.mkdirSync(keluar, { recursive: true });
const ffmpeg = (await import('ffmpeg-static')).default as unknown as string;
const info = await findBlender({ gpu: false });
if (!info) throw new Error('Blender belum terpasang');
const [W, H] = (process.env.HF_UKURAN || '320x180').split('x').map(Number);
const FPS = 24;
let gagal = 0;
for (const x of daftar) {
  const frame = Math.max(2, Math.round(Math.min(x.detik, 3) * FPS));
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `hf-tpl-${x.id}-`));
  const pkg = path.join(dir, 'paket');
  await fsp.mkdir(path.join(pkg, 'aset'), { recursive: true });
  let kode = x.kode;
  // contoh model dari berkas: pakai model uji bila ada
  if (kode.includes('ID_BERKAS') || kode.includes('hf_aset("uji")')) {
    const glb = process.env.HF_MODEL_UJI;
    if (!glb) { console.log(`LEWAT ${x.id}: tanpa HF_MODEL_UJI`); continue; }
    await fsp.copyFile(glb, path.join(pkg, 'aset', 'uji'));
    kode = kode.replace('ID_BERKAS', 'uji');
  }
  await fsp.writeFile(path.join(pkg, 'skrip.py'), kode);
  await fsp.writeFile(path.join(pkg, 'blender.json'), JSON.stringify({ versi: 1, keluaran: 'video', mesin: x.mesin, sampel: Math.min(16, x.sampel), lebar: W, tinggi: H, fps: FPS, frameAwal: 1, frameAkhir: frame, transparan: false, gpu: false, aset: kode.includes('hf_aset("uji")') ? { uji: 'uji.glb' } : {} }));
  const task: RenderTask = { job: 'r_0000000000000000', kind: 'blender', dir, packageDir: pkg, transparent: false, width: W, height: H, fps: FPS, seconds: frame / FPS };
  const t0 = Date.now();
  try {
    const r = await runBlenderJob(task, { blender: info.path, ffmpeg, progress: () => undefined, signal: new AbortController().signal });
    const png = path.join(keluar, `${x.id}.png`);
    const n = frame;
    spawnSync(ffmpeg, ['-y', '-v', 'error', '-i', r.file, '-vf', `select='eq(n\\,0)+eq(n\\,${Math.floor(n / 2)})+eq(n\\,${n - 1})',tile=3x1`, '-frames:v', '1', png]);
    console.log(`OK    ${x.id}: ${frame} bingkai, ${((Date.now() - t0) / 1000).toFixed(1)} s, ${Math.round(fs.statSync(r.file).size / 1024)} KB`);
  } catch (e) {
    gagal++;
    console.log(`GALAT ${x.id}: ${(e as Error).message.slice(0, 900)}`);
  }
}
console.log(gagal ? `CONTOH GAGAL: ${gagal}` : 'SEMUA CONTOH LULUS');
process.exit(gagal ? 1 : 0);
