// Layanan render lokal di 127.0.0.1 dengan API yang sama dengan "Render di server" HypeFrame (worker
// render-server/pekerja.mjs), supaya web memakai klien render yang sama:
//   POST   /tugas                     buat tugas dari tiket (Authorization: Bearer <tiket>)
//   PUT    /tugas/:job/potongan/:n    unggah potongan paket ZIP (x-sha256 per potongan)
//   POST   /tugas/:job/mulai          {jumlah, ukuran, sha256}: gabung, periksa, buka ZIP, antre
//   GET    /tugas/:job                status
//   GET    /tugas/:job/hasil          MP4/WebM (Range)
//   DELETE /tugas/:job                batalkan
// Bedanya dengan server: tiket v1.<isi>.<tanda> ditandatangani tab web dengan KUNCI LOKAL mesin (didapat lewat gateway,
// hanya untuk akun pemilik), bukan oleh gateway; tanpa jatah dan kwitansi; ZIP dibuka dengan yauzl (Windows tidak
// punya unzip); CORS hanya untuk origin web HypeFrame + izin jaringan lokal (Private Network Access).
// Render dikerjakan `renderer(t, {lapor, signal})` (render/kerja.js), satu per satu.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import yauzl from 'yauzl';

const POLA_JOB = /^r_[a-f0-9]{16}$/;
const AKTIF = new Set(['unggah', 'antre', 'jalan']);
const samaAman = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const TOLAK_PAKET = 'Paket berisi berkas yang tidak diizinkan.';

/** Daftar isi ZIP (nama + ukuran asli) tanpa membuka isinya. Nama jahat (absolut, ..) ditolak yauzl -> TOLAK_PAKET. */
function daftarZip(f) {
  return new Promise((ok, gagal) => {
    yauzl.open(f, { lazyEntries: true }, (e, zip) => {
      if (e) return gagal(/relative path|absolute path|invalid characters/i.test(e.message) ? new Error(TOLAK_PAKET) : e);
      const isi = [];
      zip.on('entry', (en) => (isi.push({ nama: en.fileName, ukuran: en.uncompressedSize }), zip.readEntry()));
      zip.on('end', () => ok(isi));
      zip.on('error', (e2) => gagal(/relative path|absolute path|invalid characters/i.test(e2.message) ? new Error(TOLAK_PAKET) : e2));
      zip.readEntry();
    });
  });
}
function bongkarZip(f, ke) {
  return new Promise((ok, gagal) => {
    yauzl.open(f, { lazyEntries: true }, (e, zip) => {
      if (e) return gagal(e);
      zip.on('entry', (en) => {
        if (en.fileName.endsWith('/')) return zip.readEntry();
        const tujuan = path.join(ke, en.fileName);
        if (!tujuan.startsWith(ke + path.sep)) return gagal(new Error(TOLAK_PAKET));
        fs.mkdirSync(path.dirname(tujuan), { recursive: true });
        zip.openReadStream(en, (e2, s) => {
          if (e2) return gagal(e2);
          const tulis = fs.createWriteStream(tujuan);
          s.pipe(tulis);
          tulis.on('finish', () => zip.readEntry());
          tulis.on('error', gagal);
        });
      });
      zip.on('end', ok);
      zip.on('error', gagal);
      zip.readEntry();
    });
  });
}

function simpanBadan(req, ke, maks) {
  return new Promise((ok, gagal) => {
    let n = 0;
    const tulis = fs.createWriteStream(ke);
    req.on('data', (d) => {
      n += d.length;
      if (n > maks) {
        req.destroy();
        tulis.destroy();
        fs.rm(ke, { force: true }, () => gagal(new Error('terlalu besar')));
      }
    });
    req.pipe(tulis);
    tulis.on('finish', () => ok(n));
    tulis.on('error', gagal);
    req.on('error', gagal);
  });
}
function bacaJson(req, maks = 64 * 1024) {
  return new Promise((ok, gagal) => {
    let s = '';
    req.on('data', (d) => ((s += d), s.length > maks && (req.destroy(), gagal(new Error('terlalu besar')))));
    req.on('end', () => {
      try {
        ok(s ? JSON.parse(s) : {});
      } catch (e) {
        gagal(e);
      }
    });
    req.on('error', gagal);
  });
}

/**
 * -> {port, alamat, berhenti(), server, tugas}. renderer(t, {lapor(persen, tahap), signal}) -> {berkas, jenis}
 * (berkas di dalam t.dir). asal = origin web yang diizinkan (string atau daftar).
 */
export async function buatLayananRender({ folder, kunci, asal, renderer, potonganMb = 8, maksAntrean = 30, maksIsiZipMb = 3000, simpanJam = 24, tambahanRute = null }) {
  const daftarAsal = new Set([].concat(asal || []));
  const tanda = (jenis, isi) => crypto.createHmac('sha256', kunci).update(`${jenis}.${isi}`).digest('base64url');
  const dir = (job) => path.join(folder, job);
  await fsp.mkdir(folder, { recursive: true });

  function bacaTiket(req) {
    const t = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const [v, isi, sig] = t.split('.');
    if (v !== 'v1' || !isi || !sig || !samaAman(sig, tanda('tiket', isi))) return null;
    let j;
    try {
      j = JSON.parse(Buffer.from(isi, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!POLA_JOB.test(j.job || '') || !(Number(j.exp) > Date.now())) return null;
    if (j.jenis !== 'video' && j.jenis !== 'klip') return null;
    return j;
  }

  const tugas = new Map();
  const antrean = [];
  let berjalan = null; // {job, batal: AbortController}
  const simpanKeadaan = (t) => fsp.writeFile(path.join(dir(t.job), 'status.json'), JSON.stringify(t)).catch(() => undefined);
  const ubah = (t, isi) => (Object.assign(t, isi, { diperbarui: Date.now() }), void simpanKeadaan(t));
  const ringkas = (t) => ({
    job: t.job,
    jenis: t.tiket.jenis,
    status: t.status,
    antrean: t.status === 'antre' ? antrean.indexOf(t.job) + 1 || null : null,
    persen: t.persen ?? 0,
    tahap: t.tahap || '',
    galat: t.galat || null,
    ukuran: t.hasilUkuran || null,
    menit: 0,
    kedaluwarsa: t.status === 'selesai' ? t.selesaiPada + simpanJam * 3600_000 : null,
    kwitansi: null,
  });
  async function hapusIsi(t, semua = false) {
    for (const n of semua ? ['.'] : ['paket', 'paket.zip', 'profil', 'mentah.mp4', 'mentah.webm']) await fsp.rm(path.join(dir(t.job), n), { recursive: true, force: true }).catch(() => undefined);
    if (!semua) for (const f of await fsp.readdir(dir(t.job)).catch(() => [])) if (/^p\d+$/.test(f)) await fsp.rm(path.join(dir(t.job), f), { force: true });
  }

  /** Paket: klip.json ({klip}) atau proyek.json ({proyek, setelan}) + aset/<id>; harus sama dengan tiket. */
  async function bukaPaket(t) {
    const d = dir(t.job);
    const utama = t.tiket.jenis === 'klip' ? 'klip.json' : 'proyek.json';
    const isi = await daftarZip(path.join(d, 'paket.zip'));
    const nama = isi.map((x) => x.nama).filter((n) => !n.endsWith('/'));
    if (nama.some((n) => n.startsWith('/') || n.includes('..') || n.includes('\\') || (n !== utama && !/^aset\/[\w-]+$/.test(n)))) throw new Error(TOLAK_PAKET);
    if (!nama.includes(utama)) throw new Error(`Paket tidak berisi ${utama}.`);
    if (isi.reduce((a, x) => a + x.ukuran, 0) > maksIsiZipMb * 1048576) throw new Error('Isi paket terlalu besar.');
    await bongkarZip(path.join(d, 'paket.zip'), path.join(d, 'paket'));
    await fsp.rm(path.join(d, 'paket.zip'), { force: true });
    const j = JSON.parse(await fsp.readFile(path.join(d, 'paket', utama), 'utf8'));
    const ada = (id) => /^[\w-]+$/.test(id) && fs.existsSync(path.join(d, 'paket', 'aset', id));
    if (utama === 'klip.json') {
      const k = j.klip || {};
      const detik = Number(k.durationInFrames) / Number(k.fps);
      if (!(detik > 0) || detik > t.tiket.detik + 0.5) throw new Error('Panjang klip tidak sama dengan tiket.');
      if (Number(k.width) !== t.tiket.w || Number(k.height) !== t.tiket.h || Number(k.fps) !== t.tiket.fps) throw new Error('Ukuran atau fps klip tidak sama dengan tiket.');
      if (!['remotion', 'html', 'gsap', 'halaman'].includes(k.engine)) throw new Error('Jenis kode klip tidak dikenal.');
      for (const id of Array.isArray(k.assetIds) ? k.assetIds : []) if (!ada(id)) throw new Error(`Bahan ${String(id).slice(0, 60)} tidak ada di paket.`);
      t.transparan = !!k.transparent;
      return;
    }
    const p = j.proyek || {};
    const s = j.setelan || {};
    const detik = Number(p.duration) / Number(p.fps);
    if (!(detik > 0) || detik > t.tiket.detik + 0.5) throw new Error('Panjang video tidak sama dengan tiket.');
    if (Number(s.width) !== t.tiket.w || Number(s.height) !== t.tiket.h || Number(s.fps) !== t.tiket.fps) throw new Error('Ukuran atau fps video tidak sama dengan tiket.');
    for (const id of Object.keys(p.assets || {})) if (!ada(id)) throw new Error(`Bahan ${String(p.assets[id]?.name || id).slice(0, 60)} tidak ada di paket.`);
  }

  function giliran() {
    if (berjalan) return;
    const job = antrean.shift();
    if (!job) return;
    const t = tugas.get(job);
    if (!t || t.status !== 'antre') return giliran();
    void kerjakan(t);
  }
  async function kerjakan(t) {
    const batal = new AbortController();
    berjalan = { job: t.job, batal };
    ubah(t, { status: 'jalan', mulaiPada: Date.now(), persen: 0, tahap: 'Menyiapkan' });
    try {
      const h = await renderer({ ...t, dir: dir(t.job), paket: path.join(dir(t.job), 'paket'), jenis: t.tiket.jenis }, { lapor: (persen, tahap) => t.status === 'jalan' && ubah(t, { persen: Math.min(99, Math.max(0, Math.round(persen))), ...(tahap ? { tahap: String(tahap).slice(0, 80) } : {}) }), signal: batal.signal });
      if (batal.signal.aborted) throw new Error('Dibatalkan.');
      const ukuran = (await fsp.stat(h.berkas)).size;
      if (ukuran < 200) throw new Error('Hasil render kosong.');
      ubah(t, { status: 'selesai', persen: 100, tahap: '', selesaiPada: Date.now(), hasilUkuran: ukuran, hasilBerkas: path.basename(h.berkas), hasilJenis: h.jenis });
    } catch (e) {
      if (t.status !== 'batal') ubah(t, { status: 'gagal', galat: String(e?.message || e).slice(0, 300), tahap: '' });
    } finally {
      berjalan = null;
      await hapusIsi(t);
      giliran();
    }
  }

  function cors(req) {
    const o = req.headers.origin;
    if (!o || !daftarAsal.has(o)) return {};
    return {
      'access-control-allow-origin': o,
      vary: 'Origin',
      'access-control-allow-headers': 'authorization, content-type, range, x-sha256',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-expose-headers': 'content-length, content-range, content-type',
      'access-control-max-age': '600',
      ...(req.headers['access-control-request-private-network'] === 'true' ? { 'access-control-allow-private-network': 'true' } : {}),
    };
  }
  const json = (req, res, kode, isi) => (res.writeHead(kode, { ...cors(req), 'content-type': 'application/json', 'cache-control': 'no-store' }), res.end(JSON.stringify(isi)));
  async function kirimBerkas(req, res, f, jenis, nama) {
    const st = await fsp.stat(f);
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
    const h = { ...cors(req), 'content-type': jenis, 'accept-ranges': 'bytes', 'cache-control': 'no-store', ...(nama ? { 'content-disposition': `attachment; filename="${nama}"` } : {}) };
    if (range) {
      const a = Number(range[1]);
      const z = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (a > z) return res.writeHead(416, { ...h, 'content-range': `bytes */${st.size}` }), res.end();
      res.writeHead(206, { ...h, 'content-length': z - a + 1, 'content-range': `bytes ${a}-${z}/${st.size}` });
      return fs.createReadStream(f, { start: a, end: z }).pipe(res);
    }
    res.writeHead(200, { ...h, 'content-length': st.size });
    fs.createReadStream(f).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') return res.writeHead(204, cors(req)), res.end();
      const url = new URL(req.url, 'http://x');
      if (tambahanRute && (await tambahanRute(req, res, url))) return;
      const m = url.pathname.match(/^\/tugas(?:\/(r_[a-f0-9]{16})(\/potongan\/(\d{1,4})|\/mulai|\/hasil)?)?$/);
      if (url.pathname === '/sehat') return json(req, res, 200, { ok: true, antrean: antrean.length, berjalan: berjalan ? 1 : 0 });
      if (!m) return json(req, res, 404, { galat: 'tidak ada' });
      const tiket = bacaTiket(req);
      if (!tiket) return json(req, res, 401, { galat: 'Tiket render tidak sah atau kedaluwarsa.' });
      if (m[1] && m[1] !== tiket.job) return json(req, res, 403, { galat: 'Tiket bukan untuk tugas ini.' });
      const job = tiket.job;
      let t = tugas.get(job);

      if (!m[1] && req.method === 'POST') {
        if (t) return json(req, res, 200, ringkas(t));
        if (antrean.length >= maksAntrean) return json(req, res, 503, { galat: 'Antrean render di mesin ini sedang penuh.' });
        await fsp.mkdir(dir(job), { recursive: true });
        t = { job, tiket, status: 'unggah', dibuat: Date.now(), diperbarui: Date.now(), terunggah: 0 };
        tugas.set(job, t);
        void simpanKeadaan(t);
        return json(req, res, 201, { ...ringkas(t), potonganMb });
      }
      if (!t) return json(req, res, 404, { galat: 'Tugas render tidak ditemukan (mungkin sudah dihapus).' });

      if (m[2]?.startsWith('/potongan') && req.method === 'PUT') {
        if (t.status !== 'unggah') return json(req, res, 409, { galat: 'Unggahan sudah ditutup.' });
        const n = Number(m[3]);
        const f = path.join(dir(job), `p${n}`);
        const lama = fs.existsSync(f) ? (await fsp.stat(f)).size : 0;
        const sisa = Number(tiket.maksMb) * 1048576 - (t.terunggah - lama);
        const ukuran = await simpanBadan(req, f, Math.min(potonganMb * 1048576 + 1024, sisa));
        const harus = String(req.headers['x-sha256'] || '').toLowerCase();
        if (harus) {
          const sidik = crypto.createHash('sha256').update(await fsp.readFile(f)).digest('hex');
          if (sidik !== harus) {
            await fsp.rm(f, { force: true });
            ubah(t, { terunggah: t.terunggah - lama });
            return json(req, res, 400, { galat: 'Potongan rusak di jalan. Kirim ulang.' });
          }
        }
        ubah(t, { terunggah: t.terunggah - lama + ukuran });
        return json(req, res, 200, { ok: true, n, ukuran });
      }

      if (m[2] === '/mulai' && req.method === 'POST') {
        if (t.status !== 'unggah') return json(req, res, 200, ringkas(t));
        const b = await bacaJson(req);
        const jumlah = Number(b.jumlah);
        if (!(jumlah > 0 && jumlah < 10000)) return json(req, res, 400, { galat: 'Jumlah potongan tidak valid.' });
        const zip = path.join(dir(job), 'paket.zip');
        const tulis = fs.createWriteStream(zip);
        const hash = crypto.createHash('sha256');
        let total = 0;
        for (let i = 0; i < jumlah; i++) {
          const f = path.join(dir(job), `p${i}`);
          if (!fs.existsSync(f)) return tulis.destroy(), json(req, res, 400, { galat: `Potongan ${i + 1} belum terunggah.` });
          const isi = await fsp.readFile(f);
          hash.update(isi);
          total += isi.length;
          await new Promise((ok) => (tulis.write(isi) ? ok() : tulis.once('drain', ok)));
          await fsp.rm(f, { force: true });
        }
        await new Promise((ok) => tulis.end(ok));
        const sidik = hash.digest('hex');
        if (total !== Number(b.ukuran) || (b.sha256 && sidik !== String(b.sha256).toLowerCase())) {
          await fsp.rm(zip, { force: true });
          ubah(t, { terunggah: 0 });
          return json(req, res, 400, { galat: 'Unggahan rusak di jalan. Coba render lagi.' });
        }
        try {
          await bukaPaket(t);
        } catch (e) {
          ubah(t, { status: 'gagal', galat: String(e.message || e).slice(0, 300) });
          await hapusIsi(t);
          return json(req, res, 200, ringkas(t));
        }
        ubah(t, { status: 'antre', antrePada: Date.now() });
        antrean.push(t.job);
        giliran();
        return json(req, res, 200, ringkas(t));
      }

      if (m[2] === '/hasil' && (req.method === 'GET' || req.method === 'HEAD')) {
        const f = t.hasilBerkas ? path.join(dir(job), t.hasilBerkas) : '';
        if (t.status !== 'selesai' || !f || !fs.existsSync(f)) return json(req, res, 409, { galat: 'Video belum jadi.' });
        const webm = t.hasilJenis === 'video/webm';
        return kirimBerkas(req, res, f, webm ? 'video/webm' : 'video/mp4', `hypeframe-${job}.${webm ? 'webm' : 'mp4'}`);
      }
      if (!m[2] && req.method === 'GET') return json(req, res, 200, ringkas(t));
      if (!m[2] && req.method === 'DELETE') {
        if (AKTIF.has(t.status)) {
          const i = antrean.indexOf(job);
          if (i >= 0) antrean.splice(i, 1);
          ubah(t, { status: 'batal', tahap: '' });
          if (berjalan?.job === job) berjalan.batal.abort();
          else await hapusIsi(t);
        }
        return json(req, res, 200, ringkas(t));
      }
      return json(req, res, 405, { galat: 'Metode tidak didukung.' });
    } catch (e) {
      if (!res.headersSent) json(req, res, 500, { galat: 'Galat layanan render.' });
    }
  });

  // tugas dari sesi sebelumnya: yang sedang berjalan saat mesin mati dianggap gagal; yang selesai tetap bisa diunduh
  for (const job of await fsp.readdir(folder).catch(() => [])) {
    if (!POLA_JOB.test(job)) continue;
    try {
      const t = JSON.parse(await fsp.readFile(path.join(dir(job), 'status.json'), 'utf8'));
      if (t.status === 'jalan' || t.status === 'antre') ubah(t, { status: 'gagal', galat: 'Mesin dimulai ulang saat videomu diproses. Coba render lagi.' });
      tugas.set(job, t);
    } catch {
      await fsp.rm(dir(job), { recursive: true, force: true });
    }
  }
  const bersih = setInterval(async () => {
    const kini = Date.now();
    for (const t of [...tugas.values()]) {
      const umur = kini - (t.diperbarui || t.dibuat);
      if ((t.status === 'selesai' && kini - t.selesaiPada > simpanJam * 3600_000) || (t.status === 'unggah' && umur > 3 * 3600_000) || ((t.status === 'gagal' || t.status === 'batal') && umur > 26 * 3600_000)) {
        await hapusIsi(t, true);
        tugas.delete(t.job);
      }
    }
  }, 10 * 60_000);
  bersih.unref();

  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return {
    port: server.address().port,
    alamat: server.address().address,
    server,
    tugas,
    berhenti: async () => {
      clearInterval(bersih);
      berjalan?.batal.abort();
      await new Promise((ok) => server.close(ok));
    },
  };
}
