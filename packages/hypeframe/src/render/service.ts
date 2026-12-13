// Local render service on 127.0.0.1 with the same API as HypeFrame's "Render on server" worker
// (render-server/pekerja.mjs), so the web uses one render client for both:
//   POST   /tugas                     create a job from a ticket (Authorization: Bearer <ticket>)
//   PUT    /tugas/:job/potongan/:n    upload a ZIP package part (x-sha256 per part)
//   POST   /tugas/:job/mulai          {jumlah, ukuran, sha256}: join, verify, open the ZIP, queue
//   GET    /tugas/:job                status
//   GET    /tugas/:job/hasil          MP4/WebM (Range)
//   DELETE /tugas/:job                cancel
// Unlike the server: tickets v1.<body>.<sig> are signed by the web tab with this engine's LOCAL KEY (handed out through
// the gateway, to the owner's account only), not by the gateway; no quota and no receipts; ZIPs are opened with yauzl
// (Windows has no unzip); CORS only for the HypeFrame Web origin plus Private Network Access.
// Renders run one at a time through `renderer(task, {progress, signal})` (job.ts).
//
// Wire responses and status.json keep their Indonesian field names: the web and engine 0.1.0 already read them.
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import yauzl from 'yauzl';
import { EngineError, JOB_ID, type TicketBody } from '../../../protocol/src/index.js';
import type { Route } from './page.js';

const ACTIVE = new Set(['unggah', 'antre', 'jalan']);
/** Result types a job can produce (video/klip: mp4/webm; blender also png/glb/blend) -> file extension */
export const RESULT_EXT: Record<string, string> = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'image/png': 'png', 'model/gltf-binary': 'glb', 'application/x-blender': 'blend' };
const safeEqual = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const BAD_ENTRY = /relative path|absolute path|invalid characters/i;

export type JobStatus = 'unggah' | 'antre' | 'jalan' | 'selesai' | 'gagal' | 'batal';

/** One job as kept in memory and in <job>/status.json. */
export interface JobRecord {
  job: string;
  tiket: TicketBody;
  status: JobStatus;
  dibuat: number;
  diperbarui: number;
  terunggah: number;
  persen?: number;
  tahap?: string;
  galat?: string;
  transparan?: boolean;
  antrePada?: number;
  mulaiPada?: number;
  selesaiPada?: number;
  hasilUkuran?: number;
  hasilBerkas?: string;
  hasilJenis?: string;
}

/** What a renderer gets. */
export interface RenderTask {
  job: string;
  kind: 'video' | 'klip' | 'blender';
  dir: string;
  packageDir: string;
  transparent: boolean;
  persen?: number;
  width: number;
  height: number;
  fps: number;
  seconds: number;
}

export type Renderer = (
  task: RenderTask,
  o: { progress: (percent: number, stage?: string) => void; signal: AbortSignal },
) => Promise<{ file: string; type: string }>;

export type JobEvent = 'queued' | 'started' | 'done' | 'failed' | 'cancelled';

/** ZIP listing (name + uncompressed size) without extracting. Hostile names (absolute, ..) are refused by yauzl. */
function listZip(f: string) {
  return new Promise<{ name: string; size: number }[]>((ok, fail) => {
    const refuse = (e: Error) => fail(BAD_ENTRY.test(e.message) ? new Error(EngineError.BadPackage) : e);
    yauzl.open(f, { lazyEntries: true }, (e, zip) => {
      if (e || !zip) return refuse(e ?? new Error('zip'));
      const entries: { name: string; size: number }[] = [];
      zip.on('entry', (en: yauzl.Entry) => (entries.push({ name: en.fileName, size: en.uncompressedSize }), zip.readEntry()));
      zip.on('end', () => ok(entries));
      zip.on('error', refuse);
      zip.readEntry();
    });
  });
}

function extractZip(f: string, to: string) {
  return new Promise<void>((ok, fail) => {
    yauzl.open(f, { lazyEntries: true }, (e, zip) => {
      if (e || !zip) return fail(e ?? new Error('zip'));
      zip.on('entry', (en: yauzl.Entry) => {
        if (en.fileName.endsWith('/')) return zip.readEntry();
        const target = path.join(to, en.fileName);
        if (!target.startsWith(to + path.sep)) return fail(new Error(EngineError.BadPackage));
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

function saveBody(req: IncomingMessage, to: string, max: number) {
  return new Promise<number>((ok, fail) => {
    let n = 0;
    const out = fs.createWriteStream(to);
    req.on('data', (d: Buffer) => {
      n += d.length;
      if (n > max) {
        req.destroy();
        out.destroy();
        fs.rm(to, { force: true }, () => fail(new Error('terlalu besar')));
      }
    });
    req.pipe(out);
    out.on('finish', () => ok(n));
    out.on('error', fail);
    req.on('error', fail);
  });
}

function readJson(req: IncomingMessage, max = 64 * 1024) {
  return new Promise<Record<string, unknown>>((ok, fail) => {
    let s = '';
    req.on('data', (d) => ((s += d), s.length > max && (req.destroy(), fail(new Error('terlalu besar')))));
    req.on('end', () => {
      try {
        ok(s ? JSON.parse(s) : {});
      } catch (e) {
        fail(e);
      }
    });
    req.on('error', fail);
  });
}

export interface RenderServiceOptions {
  folder: string;
  key: string;
  origin: string | string[];
  renderer: Renderer;
  partMb?: number;
  maxQueue?: number;
  maxUnzippedMb?: number;
  keepHours?: number;
  extraRoute?: Route | null;
  onJob?: (event: JobEvent, job: JobRecord) => void;
}

export interface RenderService {
  port: number;
  address: string;
  server: http.Server;
  jobs: Map<string, JobRecord>;
  stop(): Promise<void>;
}

export async function createRenderService(o: RenderServiceOptions): Promise<RenderService> {
  const { folder, key, renderer, partMb = 8, maxQueue = 30, maxUnzippedMb = 3000, keepHours = 24, extraRoute = null, onJob = () => undefined } = o;
  const origins = new Set(([] as string[]).concat(o.origin || []));
  const sign = (kind: string, body: string) => crypto.createHmac('sha256', key).update(`${kind}.${body}`).digest('base64url');
  const dir = (job: string) => path.join(folder, job);
  await fsp.mkdir(folder, { recursive: true });

  function readTicket(req: IncomingMessage): TicketBody | null {
    const tk = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const [v, body, sig] = tk.split('.');
    if (v !== 'v1' || !body || !sig || !safeEqual(sig, sign('tiket', body))) return null;
    let j: TicketBody;
    try {
      j = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    if (!JOB_ID.test(j.job || '') || !(Number(j.exp) > Date.now())) return null;
    if (j.jenis !== 'video' && j.jenis !== 'klip' && j.jenis !== 'blender') return null;
    return j;
  }

  const jobs = new Map<string, JobRecord>();
  const queue: string[] = [];
  let current: { job: string; cancel: AbortController } | null = null;
  const persist = (t: JobRecord) => fsp.writeFile(path.join(dir(t.job), 'status.json'), JSON.stringify(t)).catch(() => undefined);
  const update = (t: JobRecord, patch: Partial<JobRecord>) => (Object.assign(t, patch, { diperbarui: Date.now() }), void persist(t));
  const summary = (t: JobRecord) => ({
    job: t.job,
    jenis: t.tiket.jenis,
    status: t.status,
    antrean: t.status === 'antre' ? queue.indexOf(t.job) + 1 || null : null,
    persen: t.persen ?? 0,
    tahap: t.tahap || '',
    galat: t.galat || null,
    ukuran: t.hasilUkuran || null,
    menit: 0,
    kedaluwarsa: t.status === 'selesai' ? (t.selesaiPada as number) + keepHours * 3600_000 : null,
    kwitansi: null,
  });
  async function clearFiles(t: JobRecord, all = false) {
    for (const n of all ? ['.'] : ['paket', 'paket.zip', 'profil', 'mentah.mp4', 'mentah.webm', 'blender']) await fsp.rm(path.join(dir(t.job), n), { recursive: true, force: true }).catch(() => undefined);
    if (!all) for (const f of await fsp.readdir(dir(t.job)).catch(() => [] as string[])) if (/^p\d+$/.test(f)) await fsp.rm(path.join(dir(t.job), f), { force: true });
  }

  /** Package: klip.json ({klip}) or proyek.json ({proyek, setelan}) + aset/<id>; Blender: blender.json + skrip.py +
   *  aset/<id>. Must match the ticket. */
  async function openPackage(t: JobRecord) {
    const d = dir(t.job);
    const blender = t.tiket.jenis === 'blender';
    const main = t.tiket.jenis === 'klip' ? 'klip.json' : blender ? 'blender.json' : 'proyek.json';
    const extra = blender ? ['skrip.py'] : [];
    const entries = await listZip(path.join(d, 'paket.zip'));
    const names = entries.map((x) => x.name).filter((n) => !n.endsWith('/'));
    if (names.some((n) => n.startsWith('/') || n.includes('..') || n.includes('\\') || (n !== main && !extra.includes(n) && !/^aset\/[\w-]+$/.test(n)))) throw new Error(EngineError.BadPackage);
    if (!names.includes(main)) throw new Error(`Paket tidak berisi ${main}.`);
    if (blender && !names.includes('skrip.py')) throw new Error('Paket tidak berisi skrip.py.');
    if (entries.reduce((a, x) => a + x.size, 0) > maxUnzippedMb * 1048576) throw new Error('Isi paket terlalu besar.');
    await extractZip(path.join(d, 'paket.zip'), path.join(d, 'paket'));
    await fsp.rm(path.join(d, 'paket.zip'), { force: true });
    // Blender: blender.json is checked against the ticket by blender/job.ts readConfig when the job runs
    if (blender) return;
    const j = JSON.parse(await fsp.readFile(path.join(d, 'paket', main), 'utf8'));
    const has = (id: string) => /^[\w-]+$/.test(id) && fs.existsSync(path.join(d, 'paket', 'aset', id));
    if (main === 'klip.json') {
      const k = j.klip || {};
      const seconds = Number(k.durationInFrames) / Number(k.fps);
      if (!(seconds > 0) || seconds > t.tiket.detik + 0.5) throw new Error('Panjang klip tidak sama dengan tiket.');
      if (Number(k.width) !== t.tiket.w || Number(k.height) !== t.tiket.h || Number(k.fps) !== t.tiket.fps) throw new Error('Ukuran atau fps klip tidak sama dengan tiket.');
      if (!['remotion', 'html', 'gsap', 'halaman'].includes(k.engine)) throw new Error('Jenis kode klip tidak dikenal.');
      for (const id of Array.isArray(k.assetIds) ? k.assetIds : []) if (!has(id)) throw new Error(`Bahan ${String(id).slice(0, 60)} tidak ada di paket.`);
      t.transparan = !!k.transparent;
      return;
    }
    const p = j.proyek || {};
    const s = j.setelan || {};
    const seconds = Number(p.duration) / Number(p.fps);
    if (!(seconds > 0) || seconds > t.tiket.detik + 0.5) throw new Error('Panjang video tidak sama dengan tiket.');
    if (Number(s.width) !== t.tiket.w || Number(s.height) !== t.tiket.h || Number(s.fps) !== t.tiket.fps) throw new Error('Ukuran atau fps video tidak sama dengan tiket.');
    for (const id of Object.keys(p.assets || {})) if (!has(id)) throw new Error(`Bahan ${String(p.assets[id]?.name || id).slice(0, 60)} tidak ada di paket.`);
  }

  function next(): void {
    if (current) return;
    const job = queue.shift();
    if (!job) return;
    const t = jobs.get(job);
    if (!t || t.status !== 'antre') return next();
    void work(t);
  }

  async function work(t: JobRecord) {
    const cancel = new AbortController();
    current = { job: t.job, cancel };
    update(t, { status: 'jalan', mulaiPada: Date.now(), persen: 0, tahap: 'Menyiapkan' });
    onJob('started', t);
    try {
      const task: RenderTask = {
        job: t.job,
        kind: t.tiket.jenis,
        dir: dir(t.job),
        packageDir: path.join(dir(t.job), 'paket'),
        transparent: !!t.transparan,
        persen: t.persen,
        width: t.tiket.w,
        height: t.tiket.h,
        fps: t.tiket.fps,
        seconds: t.tiket.detik,
      };
      const progress = (percent: number, stage?: string) => {
        if (t.status !== 'jalan') return;
        task.persen = Math.min(99, Math.max(0, Math.round(percent)));
        update(t, { persen: task.persen, ...(stage ? { tahap: String(stage).slice(0, 80) } : {}) });
      };
      const h = await renderer(task, { progress, signal: cancel.signal });
      if (cancel.signal.aborted) throw new Error('Dibatalkan.');
      const size = (await fsp.stat(h.file)).size;
      if (size < 200) throw new Error(EngineError.EmptyResult);
      update(t, { status: 'selesai', persen: 100, tahap: '', selesaiPada: Date.now(), hasilUkuran: size, hasilBerkas: path.basename(h.file), hasilJenis: h.type });
      onJob('done', t);
    } catch (e) {
      if (t.status !== 'batal') {
        update(t, { status: 'gagal', galat: String((e as Error)?.message || e).slice(0, 300), tahap: '' });
        onJob('failed', t);
      }
    } finally {
      current = null;
      await clearFiles(t);
      next();
    }
  }

  function cors(req: IncomingMessage): Record<string, string> {
    const origin = req.headers.origin;
    if (!origin || !origins.has(origin)) return {};
    return {
      'access-control-allow-origin': origin,
      vary: 'Origin',
      'access-control-allow-headers': 'authorization, content-type, range, x-sha256',
      'access-control-allow-methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'access-control-expose-headers': 'content-length, content-range, content-type',
      'access-control-max-age': '600',
      ...(req.headers['access-control-request-private-network'] === 'true' ? { 'access-control-allow-private-network': 'true' } : {}),
    };
  }
  const json = (req: IncomingMessage, res: ServerResponse, code: number, body: unknown) => (
    res.writeHead(code, { ...cors(req), 'content-type': 'application/json', 'cache-control': 'no-store' }), res.end(JSON.stringify(body))
  );

  async function sendFile(req: IncomingMessage, res: ServerResponse, f: string, type: string, name: string) {
    const st = await fsp.stat(f);
    const range = /^bytes=(\d+)-(\d*)$/.exec(String(req.headers.range || ''));
    const h = { ...cors(req), 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-disposition': `attachment; filename="${name}"` };
    if (range) {
      const a = Number(range[1]);
      const z = range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
      if (a > z) return res.writeHead(416, { ...h, 'content-range': `bytes */${st.size}` }), res.end();
      res.writeHead(206, { ...h, 'content-length': z - a + 1, 'content-range': `bytes ${a}-${z}/${st.size}` });
      return void fs.createReadStream(f, { start: a, end: z }).pipe(res);
    }
    res.writeHead(200, { ...h, 'content-length': st.size });
    fs.createReadStream(f).pipe(res);
  }

  const ROUTE = /^\/tugas(?:\/(r_[a-f0-9]{16})(\/potongan\/(\d{1,4})|\/mulai|\/hasil)?)?$/;

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') return res.writeHead(204, cors(req)), res.end();
      const url = new URL(req.url || '/', 'http://x');
      if (extraRoute && (await extraRoute(req, res, url))) return;
      if (url.pathname === '/sehat') return json(req, res, 200, { ok: true, antrean: queue.length, berjalan: current ? 1 : 0 });
      const m = url.pathname.match(ROUTE);
      if (!m) return json(req, res, 404, { galat: 'tidak ada' });
      const ticket = readTicket(req);
      if (!ticket) return json(req, res, 401, { galat: 'Tiket render tidak sah atau kedaluwarsa.' });
      if (m[1] && m[1] !== ticket.job) return json(req, res, 403, { galat: 'Tiket bukan untuk tugas ini.' });
      const job = ticket.job;
      let t = jobs.get(job);

      if (!m[1] && req.method === 'POST') {
        if (t) return json(req, res, 200, summary(t));
        if (queue.length >= maxQueue) return json(req, res, 503, { galat: EngineError.QueueFull });
        await fsp.mkdir(dir(job), { recursive: true });
        t = { job, tiket: ticket, status: 'unggah', dibuat: Date.now(), diperbarui: Date.now(), terunggah: 0 };
        jobs.set(job, t);
        void persist(t);
        return json(req, res, 201, { ...summary(t), potonganMb: partMb });
      }
      if (!t) return json(req, res, 404, { galat: 'Tugas render tidak ditemukan (mungkin sudah dihapus).' });

      if (m[2]?.startsWith('/potongan') && req.method === 'PUT') {
        if (t.status !== 'unggah') return json(req, res, 409, { galat: 'Unggahan sudah ditutup.' });
        const n = Number(m[3]);
        const f = path.join(dir(job), `p${n}`);
        const before = fs.existsSync(f) ? (await fsp.stat(f)).size : 0;
        const room = Number(ticket.maksMb) * 1048576 - (t.terunggah - before);
        const size = await saveBody(req, f, Math.min(partMb * 1048576 + 1024, room));
        const expected = String(req.headers['x-sha256'] || '').toLowerCase();
        if (expected) {
          const digest = crypto.createHash('sha256').update(await fsp.readFile(f)).digest('hex');
          if (digest !== expected) {
            await fsp.rm(f, { force: true });
            update(t, { terunggah: t.terunggah - before });
            return json(req, res, 400, { galat: 'Potongan rusak di jalan. Kirim ulang.' });
          }
        }
        update(t, { terunggah: t.terunggah - before + size });
        return json(req, res, 200, { ok: true, n, ukuran: size });
      }

      if (m[2] === '/mulai' && req.method === 'POST') {
        if (t.status !== 'unggah') return json(req, res, 200, summary(t));
        const b = await readJson(req);
        const count = Number(b.jumlah);
        if (!(count > 0 && count < 10000)) return json(req, res, 400, { galat: 'Jumlah potongan tidak valid.' });
        const zip = path.join(dir(job), 'paket.zip');
        const out = fs.createWriteStream(zip);
        const hash = crypto.createHash('sha256');
        let total = 0;
        for (let i = 0; i < count; i++) {
          const f = path.join(dir(job), `p${i}`);
          if (!fs.existsSync(f)) return out.destroy(), json(req, res, 400, { galat: `Potongan ${i + 1} belum terunggah.` });
          const part = await fsp.readFile(f);
          hash.update(part);
          total += part.length;
          await new Promise<void>((ok) => (out.write(part) ? ok() : out.once('drain', ok)));
          await fsp.rm(f, { force: true });
        }
        await new Promise<void>((ok) => out.end(ok));
        const digest = hash.digest('hex');
        if (total !== Number(b.ukuran) || (b.sha256 && digest !== String(b.sha256).toLowerCase())) {
          await fsp.rm(zip, { force: true });
          update(t, { terunggah: 0 });
          return json(req, res, 400, { galat: 'Unggahan rusak di jalan. Coba render lagi.' });
        }
        try {
          await openPackage(t);
        } catch (e) {
          update(t, { status: 'gagal', galat: String((e as Error).message || e).slice(0, 300) });
          onJob('failed', t);
          await clearFiles(t);
          return json(req, res, 200, summary(t));
        }
        update(t, { status: 'antre', antrePada: Date.now() });
        queue.push(t.job);
        onJob('queued', t);
        next();
        return json(req, res, 200, summary(t));
      }

      if (m[2] === '/hasil' && (req.method === 'GET' || req.method === 'HEAD')) {
        const f = t.hasilBerkas ? path.join(dir(job), t.hasilBerkas) : '';
        if (t.status !== 'selesai' || !f || !fs.existsSync(f)) return json(req, res, 409, { galat: 'Video belum jadi.' });
        const type = RESULT_EXT[t.hasilJenis || ''] ? (t.hasilJenis as string) : 'video/mp4';
        return sendFile(req, res, f, type, `hypeframe-${job}.${RESULT_EXT[type]}`);
      }
      if (!m[2] && req.method === 'GET') return json(req, res, 200, summary(t));
      if (!m[2] && req.method === 'DELETE') {
        if (ACTIVE.has(t.status)) {
          const i = queue.indexOf(job);
          if (i >= 0) queue.splice(i, 1);
          update(t, { status: 'batal', tahap: '' });
          onJob('cancelled', t);
          if (current?.job === job) current.cancel.abort();
          else await clearFiles(t);
        }
        return json(req, res, 200, summary(t));
      }
      return json(req, res, 405, { galat: 'Metode tidak didukung.' });
    } catch {
      if (!res.headersSent) json(req, res, 500, { galat: EngineError.ServiceError });
    }
  });

  // jobs from an earlier session: one that was running when the engine stopped is failed; finished ones stay downloadable
  for (const job of await fsp.readdir(folder).catch(() => [] as string[])) {
    if (!JOB_ID.test(job)) continue;
    try {
      const t = JSON.parse(await fsp.readFile(path.join(dir(job), 'status.json'), 'utf8')) as JobRecord;
      if (t.status === 'jalan' || t.status === 'antre') update(t, { status: 'gagal', galat: EngineError.Restarted });
      jobs.set(job, t);
    } catch {
      await fsp.rm(dir(job), { recursive: true, force: true });
    }
  }
  const sweep = setInterval(async () => {
    const now = Date.now();
    for (const t of [...jobs.values()]) {
      const age = now - (t.diperbarui || t.dibuat);
      if (
        (t.status === 'selesai' && now - (t.selesaiPada as number) > keepHours * 3600_000) ||
        (t.status === 'unggah' && age > 3 * 3600_000) ||
        ((t.status === 'gagal' || t.status === 'batal') && age > 26 * 3600_000)
      ) {
        await clearFiles(t, true);
        jobs.delete(t.job);
      }
    }
  }, 10 * 60_000);
  sweep.unref();

  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const addr = server.address() as AddressInfo;
  return {
    port: addr.port,
    address: addr.address,
    server,
    jobs,
    stop: async () => {
      clearInterval(sweep);
      current?.cancel.abort();
      await new Promise<void>((ok) => server.close(() => ok()));
    },
  };
}
