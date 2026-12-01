// Halaman render HypeFrame diambil dari web ({web}/render/), tidak dibundel di paket npm: web dan mesin selalu memakai
// mesin motion yang sama, dan pustaka pihak ketiga tidak ikut didistribusikan lewat npm. versi.json {versi, utama}:
// berkas utama diunduh saat versi berganti; berkas lain (huruf, efek, stiker) diambil saat Chrome memintanya, lalu
// disimpan di cache per versi. Paling banyak 2 versi disimpan. Chrome sendiri tidak punya internet (lihat kerja.js).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const JENIS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' };
const JALUR_AMAN = /^[\w@.+-]+(?:\/[\w@.+-]+)*$/;

export function buatHalaman({ web, folderCache }) {
  const DASAR = `${String(web || '').replace(/\/+$/, '')}/render/`;
  const akar = path.join(folderCache, 'halaman');
  let versi = null;
  const dirVersi = () => path.join(akar, versi);
  const sedang = new Map(); // jalur -> Promise unduhan (permintaan bersamaan untuk berkas yang sama digabung)

  async function unduh(rel) {
    const tujuan = path.join(dirVersi(), rel);
    if (fs.existsSync(tujuan)) return tujuan;
    if (!sedang.has(rel)) {
      sedang.set(
        rel,
        (async () => {
          const r = await fetch(DASAR + rel.split('/').map(encodeURIComponent).join('/'));
          if (!r.ok) throw Object.assign(new Error(`halaman ${rel}: ${r.status}`), { status: r.status });
          const isi = Buffer.from(await r.arrayBuffer());
          await fsp.mkdir(path.dirname(tujuan), { recursive: true });
          await fsp.writeFile(`${tujuan}.tmp`, isi);
          await fsp.rename(`${tujuan}.tmp`, tujuan);
          return tujuan;
        })().finally(() => sedang.delete(rel)),
      );
    }
    return sedang.get(rel);
  }

  /** Ambil versi.json; versi baru -> unduh berkas utama dan buang versi lama (sisakan 2). -> {versi} */
  async function siapkan() {
    if (!web) throw new Error('Alamat HypeFrame Web belum diatur (--web atau HYPEFRAME_WEB_URL).');
    const r = await fetch(`${DASAR}versi.json`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`Halaman render tidak bisa diambil dari web (${r.status}).`);
    const v = await r.json();
    if (!/^[0-9a-f]{12}$/.test(String(v.versi)) || !Array.isArray(v.utama)) throw new Error('versi.json halaman render tidak sah.');
    const lama = versi;
    versi = v.versi;
    for (const f of v.utama) if (JALUR_AMAN.test(f)) await unduh(f);
    if (lama !== versi) {
      const semua = (await fsp.readdir(akar).catch(() => [])).filter((d) => /^[0-9a-f]{12}$/.test(d));
      const urut = await Promise.all(semua.map(async (d) => ({ d, t: (await fsp.stat(path.join(akar, d))).mtimeMs })));
      for (const { d } of urut.sort((a, b) => b.t - a.t).slice(2)) if (d !== versi) await fsp.rm(path.join(akar, d), { recursive: true, force: true });
    }
    return { versi };
  }

  /** Layani GET /render/* dari cache (mengunduh dari web bila belum ada). true bila ditangani. */
  async function rute(req, res, url) {
    if (!url.pathname.startsWith('/render/')) return false;
    const rel = decodeURIComponent(url.pathname.slice('/render/'.length));
    if (!versi || !JALUR_AMAN.test(rel) || rel.includes('..')) return res.writeHead(404), res.end(), true;
    try {
      const f = await unduh(rel);
      res.writeHead(200, { 'content-type': JENIS[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(f).pipe(res);
    } catch (e) {
      res.writeHead(e.status === 404 ? 404 : 502);
      res.end();
    }
    return true;
  }

  return { siapkan, rute, get versi() { return versi; } };
}
