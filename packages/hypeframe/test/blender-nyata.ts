// Real Blender test (not part of `npm test`): installs Blender (once), then runs video/gambar/model/blend jobs and a
// broken script through runBlenderJob. Run: HF_TEST_BLENDER=1 node --import tsx test/blender-nyata.ts
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findBlender, installBlender } from '../src/blender/blender.js';
import { runBlenderJob } from '../src/blender/job.js';
import type { RenderTask } from '../src/render/service.js';

const ADEGAN = `
import bpy, math
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.mesh.primitive_cube_add(size=1.4, location=(0, 0, 0.7))
kubus = bpy.context.object
bpy.ops.object.modifier_add(type="BEVEL"); kubus.modifiers["Bevel"].width = 0.12; kubus.modifiers["Bevel"].segments = 4
m = bpy.data.materials.new("Emas"); m.use_nodes = True
b = m.node_tree.nodes["Principled BSDF"]; b.inputs["Base Color"].default_value = (1.0, 0.72, 0.2, 1); b.inputs["Metallic"].default_value = 1.0; b.inputs["Roughness"].default_value = 0.25
kubus.data.materials.append(m)
bpy.ops.mesh.primitive_plane_add(size=20)
kubus.rotation_euler = (0, 0, 0); kubus.keyframe_insert("rotation_euler", frame=sc.frame_start)
kubus.rotation_euler = (0, 0, math.radians(90)); kubus.keyframe_insert("rotation_euler", frame=sc.frame_end)
bpy.ops.object.light_add(type="AREA", location=(3, -3, 5)); bpy.context.object.data.energy = 800
bpy.ops.object.camera_add(location=(4.5, -4.5, 3.2), rotation=(math.radians(65), 0, math.radians(45)))
sc.camera = bpy.context.object
w = bpy.data.worlds.new("Dunia"); w.use_nodes = True; w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.05, 0.06, 0.1, 1); sc.world = w
`;

async function job(name: string, config: Record<string, unknown>, script: string, size = { w: 640, h: 360, fps: 24, s: 2 }) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `hf-blender-${name}-`));
  const pkg = path.join(dir, 'paket');
  await fsp.mkdir(path.join(pkg, 'aset'), { recursive: true });
  await fsp.writeFile(path.join(pkg, 'blender.json'), JSON.stringify({ versi: 1, lebar: size.w, tinggi: size.h, fps: size.fps, mesin: 'CYCLES', sampel: 8, gpu: true, aset: {}, ...config }));
  await fsp.writeFile(path.join(pkg, 'skrip.py'), script);
  const task: RenderTask = { job: 'r_0000000000000000', kind: 'blender', dir, packageDir: pkg, transparent: false, width: size.w, height: size.h, fps: size.fps, seconds: size.s };
  const t0 = Date.now();
  const steps: string[] = [];
  const ffmpeg = (await import('ffmpeg-static')).default as unknown as string;
  try {
    const r = await runBlenderJob(task, { blender: info!.path, ffmpeg, progress: (p, s) => steps.push(`${Math.round(p)}${s ? ` ${s}` : ''}`), signal: new AbortController().signal, note: (m) => console.log('   note', m) });
    const size2 = fs.statSync(r.file).size;
    console.log(`OK    ${name}: ${r.type} ${Math.round(size2 / 1024)} KB, ${((Date.now() - t0) / 1000).toFixed(1)} s, kemajuan ${steps.slice(-3).join(' | ')}`);
    return r;
  } catch (e) {
    console.log(`GALAT ${name}: ${(e as Error).message.slice(0, 600)}`);
    return null;
  }
}

let info = await findBlender({ gpu: true });
if (!info) {
  console.log('memasang Blender...');
  await installBlender((s, p) => p !== undefined && p % 20 === 0 && console.log('  ', s, p));
  info = await findBlender({ gpu: true });
}
console.log('Blender', info?.version, info?.gpu ?? 'CPU', info?.path);
if (!info) process.exit(1);
const v = await job('video', { keluaran: 'video', frameAwal: 1, frameAkhir: 24 }, ADEGAN);
const g = await job('gambar', { keluaran: 'gambar', frameAwal: 1, frameAkhir: 1 }, ADEGAN);
const mo = await job('model', { keluaran: 'model', frameAwal: 1, frameAkhir: 24 }, ADEGAN);
const bl = await job('blend', { keluaran: 'blend', frameAwal: 1, frameAkhir: 1 }, ADEGAN);
const salah = await job('salah', { keluaran: 'gambar', frameAwal: 1, frameAkhir: 1 }, 'import bpy\nbpy.ops.mesh.tidak_ada()\n');
const ee = await job('eevee', { keluaran: 'gambar', mesin: 'EEVEE', frameAwal: 1, frameAkhir: 1 }, ADEGAN);
const out = process.env.HF_KELUAR;
if (out) {
  fs.mkdirSync(out, { recursive: true });
  if (v) fs.copyFileSync(v.file, path.join(out, 'video.mp4'));
  if (g) fs.copyFileSync(g.file, path.join(out, 'gambar.png'));
  if (ee) fs.copyFileSync(ee.file, path.join(out, 'eevee.png'));
}
const lulus = [v, g, mo, bl].every(Boolean) && !salah;
console.log(lulus ? 'UJI BLENDER LULUS (video, gambar, model, blend; skrip salah ditolak)' : 'UJI BLENDER GAGAL');
console.log(`EEVEE tanpa layar: ${ee ? 'jalan' : 'tidak jalan (Cycles tetap bisa)'}`);
process.exit(lulus ? 0 : 1);
