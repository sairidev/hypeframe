// Mengerjakan satu render di Chrome tanpa layar, sama seperti worker server (render-server/pekerja.mjs render()):
// profil Chrome baru per tugas, semua nama host diblokir kecuali 127.0.0.1, halaman render HypeFrame membaca paket
// lewat /lokal/<job>/... (kunci per render) lalu mengirim hasilnya kembali. Video utuh: audio Opus diubah ke AAC oleh
// ffmpeg (Chrome tanpa encoder AAC). Bawaan memakai SwiftShader seperti server supaya hasil sama; --gpu = GPU perangkat.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import puppeteer from 'puppeteer-core';

const BATAS_DETIK = 1800;

function jalankan(perintah, arg, batasDetik = 600) {
  return new Promise((ok, gagal) => {
    const p = spawn(perintah, arg, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    const w = setTimeout(() => p.kill('SIGKILL'), batasDetik * 1000);
    p.on('close', (k) => (clearTimeout(w), k === 0 ? ok() : gagal(new Error(`ffmpeg keluar ${k}: ${err.split('\n').slice(-3).join(' ')}`))));
    p.on('error', (e) => (clearTimeout(w), gagal(e)));
  });
}
function simpanBadan(req, ke, maks) {
  return new Promise((ok, gagal) => {
    let n = 0;
    const tulis = fs.createWriteStream(ke);
    req.on('data', (d) => ((n += d.length), n > maks && (req.destroy(), tulis.destroy(), gagal(new Error('terlalu besar')))));
    req.pipe(tulis);
    tulis.on('finish', () => ok(n));
    tulis.on('error', gagal);
  });
}
const bacaJson = async (req) => {
  let s = '';
  for await (const d of req) if ((s += d).length > 65536) break;
  try {
    return JSON.parse(s || '{}');
  } catch {
    return {};
  }
};

/** -> {renderer, rute, aturPort}. halaman = buatHalaman(...) (melayani /render/*). */
export function buatKerja({ chrome, ffmpeg, halaman, gpu = false, transparan = true, catat = () => undefined }) {
  let port = 0;
  const berjalan = new Map(); // job -> {kunci, t, lapor, selesai}

  async function renderer(t, { lapor, signal }) {
    // Chrome tanpa VP9 alpha: tolak cepat (mesin motion akan menunggu tanpa akhir); web memakai server atau HP
    if (t.jenis === 'klip' && t.transparan && !transparan) throw new Error('Klip transparan belum bisa dibuat di mesin ini.');
    const kunci = crypto.randomBytes(16).toString('hex');
    let selesai;
    const tunggu = new Promise((ok) => (selesai = ok));
    berjalan.set(t.job, { kunci, t, lapor, selesai });
    const klip = t.jenis === 'klip';
    const batas = setTimeout(() => selesai({ galat: 'Render melebihi batas waktu dan dihentikan.' }), BATAS_DETIK * 1000);
    const henti = () => selesai({ galat: 'Dibatalkan.' });
    signal?.addEventListener('abort', henti);
    let browser;
    try {
      lapor(0, 'Menyiapkan');
      await fsp.mkdir(path.join(t.dir, 'profil', 'Default'), { recursive: true });
      await fsp.writeFile(path.join(t.dir, 'profil', 'Default', 'Preferences'), JSON.stringify({ webkit: { webprefs: { fonts: { standard: { Zyyy: 'Roboto' }, sansserif: { Zyyy: 'Roboto' }, serif: { Zyyy: 'Noto Serif' } } } } }));
      browser = await puppeteer.launch({
        executablePath: chrome,
        headless: true,
        userDataDir: path.join(t.dir, 'profil'),
        args: [
          '--no-first-run', '--mute-audio', '--disable-extensions', '--disable-background-networking', '--disable-sync',
          '--metrics-recording-only', '--autoplay-policy=no-user-gesture-required', '--disable-dev-shm-usage',
          ...(gpu ? [] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader']),
          '--enable-unsafe-webgpu', ...(gpu ? [] : ['--use-webgpu-adapter=swiftshader']), '--enable-features=Vulkan',
          '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1',
        ],
      });
      browser.on('disconnected', () => selesai({ galat: 'Chrome berhenti mendadak.' }));
      const hal = await browser.newPage();
      hal.on('pageerror', (e) => catat(`galat halaman ${t.job}: ${String(e?.message || e).slice(0, 300)}`));
      hal.on('console', (m) => m.type() === 'error' && catat(`konsol ${t.job}: ${m.text().slice(0, 300)}`));
      await hal.goto(`http://127.0.0.1:${port}/render/render.html?job=${t.job}&kunci=${kunci}${klip ? '&jenis=klip' : ''}`, { waitUntil: 'load', timeout: 120_000 });
      const h = await tunggu;
      if (h.galat) throw new Error(h.galat);
      lapor(99, klip ? 'Menyelesaikan klip' : 'Menyelesaikan video');
      const mentah = path.join(t.dir, 'mentah.mp4');
      const webm = klip && t.transparan;
      const berkas = path.join(t.dir, webm ? 'hasil.webm' : 'hasil.mp4');
      if (klip) await fsp.rename(mentah, berkas);
      else await jalankan(ffmpeg, ['-y', '-v', 'error', '-i', mentah, '-map', '0', '-c:v', 'copy', ...(h.audio === 'opus' ? ['-c:a', 'aac', '-b:a', '192k'] : ['-c:a', 'copy']), '-movflags', '+faststart', berkas]);
      return { berkas, jenis: webm ? 'video/webm' : 'video/mp4' };
    } finally {
      clearTimeout(batas);
      signal?.removeEventListener('abort', henti);
      berjalan.delete(t.job);
      await browser?.close().catch(() => undefined);
    }
  }

  /** /render/* (halaman) dan /lokal/<job>/... (hanya untuk Chrome render, butuh kunci per render). */
  async function rute(req, res, url) {
    if (await halaman.rute(req, res, url)) return true;
    const m = url.pathname.match(/^\/lokal\/(r_[a-f0-9]{16})\/(proyek\.json|klip\.json|aset\/([\w-]+)|kemajuan|hasil|galat)$/);
    if (!m) return false;
    const r = berjalan.get(m[1]);
    if (!r || url.searchParams.get('kunci') !== r.kunci) return res.writeHead(403), res.end(), true;
    const paket = r.t.paket;
    if (m[2] === 'proyek.json' || m[2] === 'klip.json' || m[3]) {
      const f = m[3] ? path.join(paket, 'aset', m[3]) : path.join(paket, m[2]);
      if (!fs.existsSync(f)) return res.writeHead(404), res.end(), true;
      res.writeHead(200, { 'content-type': m[3] ? 'application/octet-stream' : 'application/json', 'content-length': (await fsp.stat(f)).size });
      fs.createReadStream(f).pipe(res);
      return true;
    }
    if (m[2] === 'kemajuan') {
      const b = await bacaJson(req);
      if (Number(b.total) > 0) r.lapor(Math.min(98, Math.floor((Number(b.selesai) / Number(b.total)) * 98)), typeof b.tahap === 'string' ? b.tahap : '');
      else if (typeof b.tahap === 'string') r.lapor(r.t.persen ?? 0, b.tahap);
      return res.writeHead(204), res.end(), true;
    }
    if (m[2] === 'galat') {
      const b = await bacaJson(req);
      r.selesai({ galat: String(b.pesan || 'Render gagal.').slice(0, 300) });
      return res.writeHead(204), res.end(), true;
    }
    await simpanBadan(req, path.join(r.t.dir, 'mentah.mp4'), 8 * 1073741824);
    r.selesai({ audio: String(req.headers['x-kodek-audio'] || '') });
    res.writeHead(204);
    res.end();
    return true;
  }

  return { renderer, rute, aturPort: (p) => void (port = p) };
}
