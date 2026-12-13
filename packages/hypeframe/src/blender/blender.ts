// Blender for HypeFrame (2026-12-13): Studio Blender scripts and Studio 3D scenes rendered with Cycles/EEVEE on this
// device (computer, Google Colab, server). Blender is a separate GPL program: it is found where the user installed it,
// or downloaded once from download.blender.org into ~/.hypeframe/blender (checked against the sha256 pinned below), and
// always started as its own process. HypeFrame never bundles or links Blender code.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import { readSettings } from '../config/settings.js';
import { dataDir } from '../config/paths.js';
import { onPath } from '../util/which.js';

export const BLENDER_VERSION = '5.3.1';
const BASE = `https://download.blender.org/release/Blender5.3/`;
/** sha256 from https://download.blender.org/release/Blender5.3/blender-5.3.1.sha256 (read 2026-12-13). */
export const BLENDER_PINNED: Record<string, { file: string; sha256: string }> = {
  'linux-x64': { file: 'blender-5.3.1-linux-x64.tar.xz', sha256: '32949925325bb85ee4273ea4c05841aa7abad81c5549c1543409f6824bc182fe' },
  'win32-x64': { file: 'blender-5.3.1-windows-x64.zip', sha256: '7545c1e6e505297e8ba63d2cd6939daeba6c90c91946a8f6b7ef741e334b8005' },
  'win32-arm64': { file: 'blender-5.3.1-windows-arm64.zip', sha256: '0519b2b280885396e6a509defa1262b43216243bc89a10c0b6c0c6959a61fbc2' },
  'darwin-arm64': { file: 'blender-5.3.1-macos-arm64.dmg', sha256: '06033f8b57a87dc29cd93ad0046cb9b8aabfdcc7f03414bf31d652670da7288f' },
};
const thisPlatform = () => `${process.platform}-${process.arch}`;
export const blenderDir = () => path.join(dataDir(), 'blender');

export interface BlenderInfo {
  path: string;
  version: string;
  /** Cycles GPU backend that works here (OPTIX, CUDA, HIP, METAL, ONEAPI), or null = CPU */
  gpu: string | null;
  gpuName?: string;
}

function exists(f: string) {
  try {
    return fs.statSync(f).isFile();
  } catch {
    return false;
  }
}

/** Places to look, most specific first (an empty list entry is skipped). */
function candidates(): string[] {
  const s = readSettings() as { blenderPath?: string };
  const list = [process.env.HYPEFRAME_BLENDER || '', s.blenderPath || ''];
  // our own download
  const own = blenderDir();
  if (fs.existsSync(own))
    for (const d of fs.readdirSync(own)) {
      const base = path.join(own, d);
      list.push(path.join(base, 'blender.exe'), path.join(base, 'blender'), path.join(base, 'Blender.app', 'Contents', 'MacOS', 'Blender'));
    }
  list.push(onPath('blender') || '');
  if (process.platform === 'win32') {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    const foundation = path.join(pf, 'Blender Foundation');
    if (fs.existsSync(foundation))
      for (const d of fs.readdirSync(foundation).sort().reverse()) list.push(path.join(foundation, d, 'blender.exe'));
  } else if (process.platform === 'darwin') list.push('/Applications/Blender.app/Contents/MacOS/Blender');
  else list.push('/snap/bin/blender', '/usr/bin/blender', '/usr/local/bin/blender', '/opt/blender/blender');
  return list.filter(Boolean);
}

/** Runs Blender headless and returns its output (stdout + stderr, last 200 KB). */
export function runBlender(blender: string, args: string[], o: { timeoutSec?: number; env?: NodeJS.ProcessEnv; onLine?: (line: string) => void; signal?: AbortSignal } = {}) {
  return new Promise<{ code: number | null; out: string }>((ok, fail) => {
    const p = spawn(blender, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...(o.env || {}) }, windowsHide: true });
    let out = '';
    let rest = '';
    const take = (d: Buffer) => {
      const s = d.toString('utf8');
      out = (out + s).slice(-200_000);
      if (!o.onLine) return;
      const parts = (rest + s).split(/\r?\n/);
      rest = parts.pop() ?? '';
      for (const ln of parts) o.onLine(ln);
    };
    p.stdout.on('data', take);
    p.stderr.on('data', take);
    const timer = setTimeout(() => p.kill('SIGKILL'), (o.timeoutSec ?? 60) * 1000);
    const abort = () => p.kill('SIGKILL');
    o.signal?.addEventListener('abort', abort);
    p.on('close', (code) => (clearTimeout(timer), o.signal?.removeEventListener('abort', abort), ok({ code, out })));
    p.on('error', (e) => (clearTimeout(timer), o.signal?.removeEventListener('abort', abort), fail(e)));
  });
}

/** "Blender 5.3.1" from `blender --version`, or null when the file is not a working Blender. */
export async function blenderVersion(blender: string): Promise<string | null> {
  try {
    const r = await runBlender(blender, ['-b', '--factory-startup', '--version'], { timeoutSec: 60 });
    return /Blender\s+(\d+\.\d+(?:\.\d+)?)/.exec(r.out)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Which Cycles GPU backend works here (asked once per Blender path, kept in the cache). */
const PROBE = `
import bpy, json
hasil = {"gpu": None, "nama": ""}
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
            hasil = {"gpu": t, "nama": d[0].name}
            break
except Exception as e:
    hasil["galat"] = str(e)
print("HF_GPU " + json.dumps(hasil))
`;
export async function probeGpu(blender: string): Promise<{ gpu: string | null; name: string }> {
  const r = await runBlender(blender, ['-b', '--factory-startup', '--python-expr', PROBE], { timeoutSec: 120 }).catch(() => null);
  const m = r && /HF_GPU (\{.*\})/.exec(r.out);
  if (!m) return { gpu: null, name: '' };
  try {
    const j = JSON.parse(m[1]) as { gpu: string | null; nama: string };
    return { gpu: j.gpu, name: j.nama || '' };
  } catch {
    return { gpu: null, name: '' };
  }
}

const libsTried = new Set<string>();
/** The first working Blender on this device, with its version and GPU backend; null when there is none. */
export async function findBlender(o: { gpu?: boolean } = {}): Promise<BlenderInfo | null> {
  for (const c of candidates()) {
    if (!exists(c)) continue;
    let version = await blenderVersion(c);
    // Linux container/Colab restarted: Blender is still on disk but its system libraries are gone; put them back
    // (root only, quietly) and try once more instead of reporting "no Blender"
    if (!version && process.platform === 'linux' && !libsTried.has(c)) {
      // at most once per program per engine run (the engine looks for Blender every few minutes)
      libsTried.add(c);
      const ok = await ensureLinuxLibs(c, () => undefined).then(() => true).catch(() => false);
      if (ok) version = await blenderVersion(c);
    }
    if (!version) continue;
    const g = o.gpu === false ? { gpu: null, name: '' } : await probeGpu(c);
    return { path: c, version, gpu: g.gpu, ...(g.name ? { gpuName: g.name } : {}) };
  }
  return null;
}

async function download(url: string, sha256: string, dest: string, progress: (percent: number) => void) {
  const r = await fetch(url, { signal: AbortSignal.timeout(60 * 60_000) });
  if (!r.ok || !r.body) throw new Error(`Blender: unduhan gagal (${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.download`;
  const hash = crypto.createHash('sha256');
  let got = 0;
  let last = -5;
  const body = Readable.fromWeb(r.body as import('node:stream/web').ReadableStream).on('data', (c: Buffer) => {
    hash.update(c);
    got += c.length;
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct - last >= 5) (last = pct), progress(pct);
  });
  await pipeline(body, fs.createWriteStream(tmp));
  if (hash.digest('hex') !== sha256) {
    await fsp.rm(tmp, { force: true });
    throw new Error('Blender: sidik unduhan tidak cocok, berkas ditolak.');
  }
  await fsp.rename(tmp, dest);
}

function unzip(file: string, to: string) {
  return new Promise<void>((ok, fail) => {
    yauzl.open(file, { lazyEntries: true }, (e, zip) => {
      if (e || !zip) return fail(e ?? new Error('zip'));
      zip.on('entry', (en: yauzl.Entry) => {
        const target = path.join(to, en.fileName);
        if (!target.startsWith(to + path.sep)) return fail(new Error('zip: nama berkas tidak aman'));
        if (en.fileName.endsWith('/')) return fs.mkdirSync(target, { recursive: true }), zip.readEntry();
        fs.mkdirSync(path.dirname(target), { recursive: true });
        zip.openReadStream(en, (e2, s) => {
          if (e2 || !s) return fail(e2 ?? new Error('zip'));
          const out = fs.createWriteStream(target);
          s.pipe(out);
          out.on('finish', () => zip.readEntry());
          out.on('error', fail);
        });
      });
      zip.on('end', () => ok());
      zip.on('error', fail);
      zip.readEntry();
    });
  });
}

function run(cmd: string, args: string[]) {
  return new Promise<void>((ok, fail) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'], env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-1000)));
    p.on('close', (code) => (code === 0 ? ok() : fail(new Error(`${cmd} keluar ${code}: ${err.trim().split('\n').pop()}`))));
    p.on('error', fail);
  });
}

/**
 * Downloads and unpacks the official Blender build for this platform into ~/.hypeframe/blender/<version>. Linux needs
 * `tar` with xz (always present on Colab and desktop Linux); macOS mounts the .dmg with hdiutil.
 */
export async function installBlender(progress: (stage: string, percent?: number) => void = () => undefined): Promise<string> {
  const pin = BLENDER_PINNED[thisPlatform()];
  if (!pin) throw new Error(`Blender ${BLENDER_VERSION} belum tersedia otomatis untuk ${thisPlatform()}. Pasang Blender sendiri dari blender.org, lalu: hypeframe blender path <lokasi blender>`);
  const target = path.join(blenderDir(), BLENDER_VERSION);
  // already unpacked (e.g. only the Linux libraries were missing): do not download again
  const ada = [path.join(target, 'blender.exe'), path.join(target, 'blender'), path.join(target, 'Blender.app', 'Contents', 'MacOS', 'Blender')].find(exists);
  if (ada) {
    await ensureLinuxLibs(ada, progress);
    progress('selesai');
    return ada;
  }
  const archive = path.join(blenderDir(), pin.file);
  if (!exists(archive)) await download(BASE + pin.file, pin.sha256, archive, (p) => progress('unduh', p));
  progress('buka');
  const tmp = `${target}.buka`;
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  if (pin.file.endsWith('.zip')) await unzip(archive, tmp);
  else if (pin.file.endsWith('.tar.xz')) await run('tar', ['-xJf', archive, '-C', tmp]);
  else {
    const mount = path.join(os.tmpdir(), `hf-blender-${process.pid}`);
    await run('hdiutil', ['attach', '-nobrowse', '-readonly', '-mountpoint', mount, archive]);
    try {
      await run('cp', ['-R', path.join(mount, 'Blender.app'), tmp]);
    } finally {
      await run('hdiutil', ['detach', mount]).catch(() => undefined);
    }
  }
  // zip/tar hold one folder (blender-5.3.1-linux-x64/); its content becomes <version>/
  const inner = (await fsp.readdir(tmp)).filter((n) => !n.startsWith('.'));
  const from = inner.length === 1 && inner[0] !== 'Blender.app' ? path.join(tmp, inner[0]) : tmp;
  await fsp.rm(target, { recursive: true, force: true });
  await fsp.rename(from, target);
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.rm(archive, { force: true });
  const exe = [path.join(target, 'blender.exe'), path.join(target, 'blender'), path.join(target, 'Blender.app', 'Contents', 'MacOS', 'Blender')].find(exists);
  if (!exe) throw new Error('Blender: berkas program tidak ditemukan setelah dibuka.');
  if (process.platform !== 'win32') await fsp.chmod(exe, 0o755).catch(() => undefined);
  await ensureLinuxLibs(exe, progress);
  progress('selesai');
  return exe;
}

/** System libraries the official Linux build needs even headless (X11/GL client libs, no display). */
export const LINUX_LIBS = ['libxi6', 'libxxf86vm1', 'libxfixes3', 'libxrender1', 'libgl1', 'libxkbcommon0', 'libsm6', 'libice6', 'libegl1'];
/**
 * Linux: when Blender cannot start because a shared library is missing, install the libraries with apt-get when this
 * engine runs as root (Google Colab, servers); otherwise explain the command to run.
 */
async function ensureLinuxLibs(exe: string, progress: (stage: string, percent?: number) => void) {
  if (process.platform !== 'linux') return;
  const r = await runBlender(exe, ['-b', '--factory-startup', '--version'], { timeoutSec: 60 }).catch((e: Error) => ({ code: -1, out: e.message }));
  if (/Blender\s+\d/.test(r.out)) return;
  if (!/error while loading shared libraries|cannot open shared object/i.test(r.out)) throw new Error(`Blender tidak bisa dijalankan: ${r.out.trim().split('\n').pop()}`);
  const root = typeof process.getuid === 'function' && process.getuid() === 0;
  if (!root || !onPath('apt-get')) throw new Error(`Blender butuh pustaka sistem. Jalankan: sudo apt-get install -y ${LINUX_LIBS.join(' ')}`);
  progress('pustaka');
  await run('apt-get', ['update', '-qq']).catch(() => undefined);
  await run('apt-get', ['install', '-y', '-qq', '--no-install-recommends', ...LINUX_LIBS]);
}

/** Removes Blender downloaded by HypeFrame (a Blender the user installed is never touched). */
export async function removeBlender() {
  await fsp.rm(blenderDir(), { recursive: true, force: true });
}
