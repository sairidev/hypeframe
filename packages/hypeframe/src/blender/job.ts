// One Blender job (ticket jenis 'blender'): the package holds blender.json + skrip.py + aset/<id>. The user's script (or
// the scene script made by HypeFrame from a Studio 3D scene) runs inside Blender with HypeFrame's wrapper around it:
// render settings first (size, fps, frames, engine, samples, GPU), then the script, then the output it asked for:
//   video  PNG frames -> MP4 (H.264) or WebM (VP9 with alpha when transparent)
//   gambar one PNG       model  .glb (glTF binary)       blend  the .blend file
// Progress comes from a frame handler in the wrapper ("HFP <done> <total>"), so the web shows real percentages.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { RenderTask } from '../render/service.js';
import { runBlender } from './blender.js';

export interface BlenderConfig {
  versi: 1;
  keluaran: 'video' | 'gambar' | 'model' | 'blend';
  mesin: 'CYCLES' | 'EEVEE' | 'WORKBENCH';
  sampel: number;
  lebar: number;
  tinggi: number;
  fps: number;
  frameAwal: number;
  frameAkhir: number;
  transparan: boolean;
  gpu: boolean;
  /** asset id -> file name with extension (importers need the extension) */
  aset: Record<string, string>;
}

const OUTPUT_TYPE: Record<BlenderConfig['keluaran'], string> = { video: 'video/mp4', gambar: 'image/png', model: 'model/gltf-binary', blend: 'application/x-blender' };

/** Reads and checks blender.json against the ticket (size, fps, length). Throws with a message the web shows. */
export function readConfig(raw: unknown, task: Pick<RenderTask, 'width' | 'height' | 'fps' | 'seconds'>): BlenderConfig {
  const j = (raw ?? {}) as Partial<BlenderConfig>;
  const n = (x: unknown, min: number, max: number, d: number) => (Number.isFinite(Number(x)) ? Math.min(max, Math.max(min, Number(x))) : d);
  const keluaran = (['video', 'gambar', 'model', 'blend'] as const).includes(j.keluaran as never) ? (j.keluaran as BlenderConfig['keluaran']) : 'video';
  const mesin = (['CYCLES', 'EEVEE', 'WORKBENCH'] as const).includes(j.mesin as never) ? (j.mesin as BlenderConfig['mesin']) : 'CYCLES';
  const c: BlenderConfig = {
    versi: 1,
    keluaran,
    mesin,
    sampel: Math.round(n(j.sampel, 1, 4096, 64)),
    lebar: Math.round(n(j.lebar, 16, 7680, task.width)),
    tinggi: Math.round(n(j.tinggi, 16, 7680, task.height)),
    fps: n(j.fps, 1, 120, task.fps),
    frameAwal: Math.round(n(j.frameAwal, 0, 1_000_000, 1)),
    frameAkhir: Math.round(n(j.frameAkhir, 0, 1_000_000, 1)),
    transparan: j.transparan === true,
    gpu: j.gpu !== false,
    aset: {},
  };
  if (c.frameAkhir < c.frameAwal) c.frameAkhir = c.frameAwal;
  if (c.lebar !== task.width || c.tinggi !== task.height || c.fps !== task.fps) throw new Error('Ukuran atau fps Blender tidak sama dengan tiket.');
  if (keluaran === 'video' && (c.frameAkhir - c.frameAwal + 1) / c.fps > task.seconds + 0.5) throw new Error('Panjang video Blender melebihi tiket.');
  const a = (j.aset ?? {}) as Record<string, unknown>;
  for (const [id, nama] of Object.entries(a).slice(0, 200)) {
    if (!/^[\w-]{1,80}$/.test(id) || typeof nama !== 'string') continue;
    const bersih = nama.replace(/[^\w .()-]+/g, '_').slice(0, 120);
    if (bersih && !bersih.startsWith('.')) c.aset[id] = bersih;
  }
  return c;
}

/** Python run by Blender: settings, the user's script, the output. Reads HF_* from the environment. */
export const WRAPPER = String.raw`
import bpy, json, os, sys, traceback, builtins
K = json.load(open(os.environ["HF_KONFIG"], encoding="utf-8"))
ASET = os.environ["HF_ASET"]
KELUAR = os.environ["HF_KELUAR"]

def hf_aset(i):
    """Path of a project file by its asset id (as listed in blender.json aset)."""
    return os.path.join(ASET, K["aset"].get(i, i))

builtins.hf_aset = hf_aset
builtins.HF_KELUAR = KELUAR
builtins.HF_KONFIG = K

def atur(scene):
    r = scene.render
    r.resolution_x = K["lebar"]; r.resolution_y = K["tinggi"]; r.resolution_percentage = 100
    r.fps = int(round(K["fps"])); r.fps_base = r.fps / K["fps"]
    scene.frame_start = K["frameAwal"]; scene.frame_end = K["frameAkhir"]
    r.film_transparent = bool(K["transparan"])
    nama = {"CYCLES": ["CYCLES"], "EEVEE": ["BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"], "WORKBENCH": ["BLENDER_WORKBENCH"]}[K["mesin"]]
    for n in nama:
        try:
            r.engine = n
            break
        except Exception:
            pass
    if r.engine == "CYCLES":
        scene.cycles.samples = K["sampel"]
        try:
            scene.cycles.use_denoising = True
        except Exception:
            pass
        if K["gpu"]:
            try:
                p = bpy.context.preferences.addons["cycles"].preferences
                for t in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
                    try:
                        p.compute_device_type = t
                    except Exception:
                        continue
                    p.get_devices()
                    d = [x for x in p.devices if x.type == t]
                    if d:
                        for x in p.devices:
                            x.use = x.type == t
                        scene.cycles.device = "GPU"
                        print("HF_INFO GPU " + t, flush=True)
                        break
            except Exception as e:
                print("HF_INFO GPU tidak dipakai: %s" % e, flush=True)
    elif r.engine.startswith("BLENDER_EEVEE"):
        try:
            scene.eevee.taa_render_samples = K["sampel"]
        except Exception:
            pass

atur(bpy.context.scene)
skrip = os.environ["HF_SKRIP"]
try:
    kode = open(skrip, encoding="utf-8").read()
    exec(compile(kode, "skrip.py", "exec"), {"__name__": "__main__", "bpy": bpy, "hf_aset": hf_aset, "HF_KELUAR": KELUAR, "HF_KONFIG": K})
except SystemExit:
    pass
except Exception:
    print("HF_GALAT_SKRIP\n" + traceback.format_exc(), flush=True)
    sys.exit(3)

sc = bpy.context.scene
atur(sc)
if sc.camera is None and K["keluaran"] in ("video", "gambar"):
    kam = [o for o in sc.objects if o.type == "CAMERA"]
    if kam:
        sc.camera = kam[0]
    else:
        print("HF_GALAT_SKRIP\nAdegan tidak punya kamera. Tambahkan kamera (bpy.ops.object.camera_add) atau set scene.camera.", flush=True)
        sys.exit(3)

total = max(1, sc.frame_end - sc.frame_start + 1)
selesai = [0]
def tiap_frame(scene, *a):
    selesai[0] += 1
    print("HFP %d %d" % (selesai[0], total), flush=True)
bpy.app.handlers.render_post.append(tiap_frame)

k = K["keluaran"]
if k == "video":
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA" if K["transparan"] else "RGB"
    sc.render.filepath = os.path.join(KELUAR, "f_")
    bpy.ops.render.render(animation=True)
elif k == "gambar":
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA" if K["transparan"] else "RGB"
    sc.frame_set(sc.frame_start)
    sc.render.filepath = os.path.join(KELUAR, "hasil.png")
    bpy.ops.render.render(write_still=True)
elif k == "model":
    bpy.ops.export_scene.gltf(filepath=os.path.join(KELUAR, "hasil.glb"), export_format="GLB", export_animations=True)
elif k == "blend":
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(KELUAR, "hasil.blend"), copy=True)
print("HF_SELESAI", flush=True)
`;

function ffmpegRun(ffmpeg: string, args: string[], signal?: AbortSignal) {
  return new Promise<void>((ok, fail) => {
    const p = spawn(ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    const abort = () => p.kill('SIGKILL');
    signal?.addEventListener('abort', abort);
    p.on('close', (code) => (signal?.removeEventListener('abort', abort), code === 0 ? ok() : fail(new Error(`ffmpeg keluar ${code}: ${err.split('\n').slice(-3).join(' ')}`))));
    p.on('error', fail);
  });
}

/** Runs one Blender job. `blender` = path of the program, `ffmpeg` for video output. */
export async function runBlenderJob(
  task: RenderTask,
  o: { blender: string; ffmpeg: string; progress: (percent: number, stage?: string) => void; signal: AbortSignal; note?: (s: string) => void; limitSec?: number },
): Promise<{ file: string; type: string }> {
  const pkg = task.packageDir;
  const cfg = readConfig(JSON.parse(await fsp.readFile(path.join(pkg, 'blender.json'), 'utf8')), task);
  const work = path.join(task.dir, 'blender');
  const asetDir = path.join(work, 'aset');
  const out = path.join(work, 'keluar');
  await fsp.mkdir(asetDir, { recursive: true });
  await fsp.mkdir(out, { recursive: true });
  // assets get their file names (with extension) so Blender's importers recognise them
  for (const id of await fsp.readdir(path.join(pkg, 'aset')).catch(() => [] as string[])) {
    const name = cfg.aset[id] || id;
    await fsp.copyFile(path.join(pkg, 'aset', id), path.join(asetDir, name));
  }
  await fsp.writeFile(path.join(work, 'konfig.json'), JSON.stringify(cfg));
  await fsp.writeFile(path.join(work, 'hf_pembungkus.py'), WRAPPER);
  o.progress(1, 'Menyiapkan Blender');
  let lastLines: string[] = [];
  let scriptError = '';
  const r = await runBlender(o.blender, ['-b', '--factory-startup', '--python-exit-code', '3', '--python', path.join(work, 'hf_pembungkus.py')], {
    timeoutSec: o.limitSec ?? 7200,
    signal: o.signal,
    env: { HF_KONFIG: path.join(work, 'konfig.json'), HF_ASET: asetDir, HF_KELUAR: out, HF_SKRIP: path.join(pkg, 'skrip.py'), PYTHONIOENCODING: 'utf-8' },
    onLine: (ln) => {
      lastLines = [...lastLines.slice(-30), ln];
      const m = /^HFP (\d+) (\d+)/.exec(ln);
      if (m) o.progress(Math.min(95, 2 + (Number(m[1]) / Number(m[2])) * 90), `Bingkai ${m[1]}/${m[2]}`);
      else if (/^HF_INFO /.test(ln)) o.note?.(ln.slice(8));
      else if (/^Fra:\d+/.test(ln) && /Sample|Rendering/.test(ln)) o.note?.(ln.slice(0, 120));
    },
  });
  if (o.signal.aborted) throw new Error('Dibatalkan.');
  const gi = r.out.indexOf('HF_GALAT_SKRIP');
  if (gi >= 0) scriptError = r.out.slice(gi + 'HF_GALAT_SKRIP'.length).trim().split('\n').slice(-8).join('\n');
  if (r.code !== 0 || !/HF_SELESAI/.test(r.out)) {
    const why = scriptError || lastLines.filter((l) => /Error|error|Traceback|EXCEPTION/.test(l)).slice(-5).join('\n') || lastLines.slice(-5).join('\n');
    throw new Error(`Blender gagal: ${why.slice(0, 900) || `kode ${r.code}`}`);
  }
  // the render service serves the result from the job folder and later removes the "blender" work folder
  const keep = async (name: string, type: string) => {
    const from = path.join(out, name);
    if (!fs.existsSync(from)) throw new Error(`Blender tidak menghasilkan ${name}.`);
    const to = path.join(task.dir, name);
    await fsp.rename(from, to);
    return { file: to, type };
  };
  if (cfg.keluaran === 'gambar') return keep('hasil.png', OUTPUT_TYPE.gambar);
  if (cfg.keluaran === 'model') return keep('hasil.glb', OUTPUT_TYPE.model);
  if (cfg.keluaran === 'blend') return keep('hasil.blend', OUTPUT_TYPE.blend);
  o.progress(96, 'Menyatukan video');
  const frames = (await fsp.readdir(out)).filter((f) => /^f_\d+\.png$/.test(f)).sort();
  if (!frames.length) throw new Error('Blender tidak menghasilkan bingkai.');
  const first = Number(/^f_(\d+)/.exec(frames[0])![1]);
  const digits = /^f_(\d+)/.exec(frames[0])![1].length;
  const input = ['-y', '-v', 'error', '-framerate', String(cfg.fps), '-start_number', String(first), '-i', path.join(out, `f_%0${digits}d.png`)];
  const file = path.join(task.dir, cfg.transparan ? 'hasil.webm' : 'hasil.mp4');
  if (cfg.transparan) await ffmpegRun(o.ffmpeg, [...input, '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '24', '-row-mt', '1', file], o.signal);
  else await ffmpegRun(o.ffmpeg, [...input, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '17', '-preset', 'medium', '-movflags', '+faststart', file], o.signal);
  await fsp.rm(out, { recursive: true, force: true }).catch(() => undefined);
  if (!fs.existsSync(file)) throw new Error('Video Blender tidak terbentuk.');
  return { file, type: cfg.transparan ? 'video/webm' : 'video/mp4' };
}
