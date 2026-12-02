// ffmpeg for rendering (Opus -> AAC and the final MP4 mux). The npm package gets it from ffmpeg-static; the standalone
// binary has no node_modules, so it downloads the same ffmpeg-static build once into the engine cache. The download
// is checked against the sha256 pinned below before it is unpacked, so a swapped file is refused.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import zlib from 'node:zlib';
import { onPath } from '../util/which.js';

export const FFMPEG_RELEASE = 'b6.0';
const BASE = `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_RELEASE}/`;

/** sha256 of ffmpeg-<platform>-<arch>.gz in the b6.0 release, computed 2026-12-01. */
export const FFMPEG_PINNED: Record<string, { sha256: string; size: number }> = {
  'win32-x64': { sha256: '450d66226c79405c724e821f291cab0911e934bfa9fa2231adcab587f3e07b50', size: 28894894 },
  'linux-x64': { sha256: '17c1ae10b52ac499180679fe6ba77e17642390c4eedb0f1e3b0ac045da55128f', size: 28928723 },
  'linux-arm64': { sha256: '2b708b2d15041d2a192c1db24c7a8a1d24f645a8242dce1c744ff2392b86ada1', size: 25131803 },
  'darwin-x64': { sha256: 'a12354fce7eb62361473bbe10d53a1893695babd35869ec8e92e5dfea8d0440b', size: 25067704 },
  'darwin-arm64': { sha256: '6be74d6f449889c2e87a75873894f8520cad56c08ac76f2a628d85b0519daaca', size: 19253088 },
};

const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
const cached = (cacheDir: string) => path.join(cacheDir, 'ffmpeg', FFMPEG_RELEASE, exe);

const thisPlatform = () => `${process.platform}-${process.arch}`;

/**
 * An ffmpeg that is already here: HYPEFRAME_FFMPEG, ffmpeg-static from npm, or the cached download. Where no pinned
 * build exists (Android/Termux, where the installer adds ffmpeg with pkg) it is the system ffmpeg on PATH. Never
 * downloads.
 */
export async function findFfmpeg(cacheDir: string, key = thisPlatform()): Promise<string | null> {
  const forced = process.env.HYPEFRAME_FFMPEG;
  if (forced) return fs.existsSync(forced) ? forced : null;
  if (!FFMPEG_PINNED[key]) return onPath('ffmpeg');
  try {
    const mod = (await import('ffmpeg-static')) as { default?: unknown };
    const p = typeof mod.default === 'string' ? mod.default : null;
    if (p && fs.existsSync(p)) return p;
  } catch {
    // standalone binary: no ffmpeg-static
  }
  const c = cached(cacheDir);
  return fs.existsSync(c) ? c : null;
}

/** Downloads url to dest only when its sha256 matches; the file appears atomically or not at all. */
export async function downloadVerified(url: string, sha256: string, dest: string, progress: (percent: number) => void = () => undefined, gunzip = false) {
  const r = await fetch(url, { signal: AbortSignal.timeout(15 * 60_000) });
  if (!r.ok || !r.body) throw new Error(`download ${r.status}`);
  const total = Number(r.headers.get('content-length')) || 0;
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.download`;
  const hash = crypto.createHash('sha256');
  let got = 0;
  let last = -10;
  const body = Readable.fromWeb(r.body as import('node:stream/web').ReadableStream).on('data', (c: Buffer) => {
    hash.update(c);
    got += c.length;
    const pct = total ? Math.floor((got / total) * 100) : 0;
    if (pct - last >= 10) (last = pct), progress(pct);
  });
  await pipeline(body, fs.createWriteStream(tmp));
  if (hash.digest('hex') !== sha256) {
    await fsp.rm(tmp, { force: true });
    throw new Error('ffmpeg: sidik unduhan tidak cocok, berkas ditolak.');
  }
  if (gunzip) {
    await pipeline(fs.createReadStream(tmp), zlib.createGunzip(), fs.createWriteStream(`${tmp}.raw`));
    await fsp.rm(tmp, { force: true });
    await fsp.rename(`${tmp}.raw`, dest);
  } else await fsp.rename(tmp, dest);
  if (process.platform !== 'win32') await fsp.chmod(dest, 0o755);
}

/** A usable ffmpeg; downloads and verifies the pinned build when none is here. progress(percent). */
export async function prepareFfmpeg(cacheDir: string, progress: (percent: number) => void = () => undefined, key = thisPlatform()): Promise<string> {
  const found = await findFfmpeg(cacheDir, key);
  if (found) return found;
  const pin = FFMPEG_PINNED[key];
  if (!pin) throw new Error(key.startsWith('android') ? 'ffmpeg belum terpasang. Di Termux jalankan: pkg install ffmpeg' : `ffmpeg tidak tersedia untuk ${key}`);
  progress(0);
  await downloadVerified(`${BASE}ffmpeg-${key}.gz`, pin.sha256, cached(cacheDir), progress, true);
  return cached(cacheDir);
}
