// Remote render (render.relai): a project uploaded on another device waits at the gateway; this engine fetches its
// parts, renders it in its own local render service (which checks the ticket with its own key), reports progress,
// and sends the video back to the gateway in parts. The gateway here is a fake; the render service is the real one
// with a fake renderer (no Chrome).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createRenderService } from '../src/render/service.js';
import { runRelayJob } from '../src/render/relay.js';
import { makeZip } from './helpers/zip.js';

const KEY = crypto.randomBytes(32).toString('base64url');
const FOLDER = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-relay-'));
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
const RESULT = crypto.randomBytes(2_500_000);
const ticket = (key = KEY) => {
  const now = Date.now();
  const b = Buffer.from(JSON.stringify({ job: `r_${crypto.randomBytes(8).toString('hex')}`, akun: 'lokal', detik: 2, w: 1080, h: 1920, fps: 30, menit: 0, maksMb: 50, buat: now, exp: now + 3600_000, jenis: 'klip' })).toString('base64url');
  return `v1.${b}.${crypto.createHmac('sha256', key).update(`tiket.${b}`).digest('base64url')}`;
};
const jobOf = (tk: string) => JSON.parse(Buffer.from(tk.split('.')[1], 'base64url').toString()).job as string;

let slow = 0;
const service = await createRenderService({
  folder: FOLDER,
  key: KEY,
  origin: 'https://hf.contoh.id',
  renderer: async (task, { progress, signal }) => {
    progress(50, 'Membuat klip');
    for (let i = 0; i < slow / 50 && !signal.aborted; i++) await new Promise((ok) => setTimeout(ok, 50));
    if (signal.aborted) throw new Error('dibatalkan');
    const file = path.join(task.dir, 'hasil.mp4');
    fs.writeFileSync(file, RESULT);
    return { file, type: 'video/mp4' };
  },
});
const LOCAL = `http://127.0.0.1:${service.port}`;
const zip = makeZip([['klip.json', JSON.stringify({ klip: { durationInFrames: 60, fps: 30, width: 1080, height: 1920, engine: 'html', assetIds: ['a1'] } })], ['aset/a1', 'x'.repeat(5000)]]);
const parts = [zip.subarray(0, 3000), zip.subarray(3000)];

/** A fake gateway: serves the parts, records statuses and the uploaded result; `cancel` makes it answer batal. */
async function fakeGateway(opts: { cancel?: boolean } = {}) {
  const seen = { statuses: [] as any[], result: new Map<number, Buffer>(), done: null as any, auth: new Set<string>() };
  const srv = http.createServer(async (q, r) => {
    seen.auth.add(String(q.headers.authorization));
    const chunks: Buffer[] = [];
    for await (const c of q) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    const m = String(q.url).match(/^\/relai-mesin\/(r_[a-f0-9]{16})\/(potongan\/(\d+)|status|hasil\/(\d+)|hasil-selesai)$/);
    if (!m) return r.writeHead(404).end();
    if (m[3] !== undefined) return r.end(parts[Number(m[3])]);
    if (m[2] === 'status') {
      seen.statuses.push(JSON.parse(body.toString()));
      return r.end(JSON.stringify({ batal: !!opts.cancel && seen.statuses.length >= 1 }));
    }
    if (m[4] !== undefined) {
      assert.equal(q.headers['x-sha256'], sha(body));
      seen.result.set(Number(m[4]), body);
      return r.end('{"ok":true}');
    }
    seen.done = JSON.parse(body.toString());
    r.end('{"ok":true}');
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return { srv, seen, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` };
}

test('the engine renders a project from another device and sends the video back in parts', async () => {
  const g = await fakeGateway();
  const tk = ticket();
  const job = jobOf(tk);
  slow = 400; // long enough for a progress report
  const r = await runRelayJob({ job, tiket: tk, jumlah: 2, ukuran: zip.length, sha256: sha(zip), alamat: `${g.base}/relai-mesin/${job}` }, { localUrl: LOCAL, token: 'hfm_rahasia', gateway: g.base, resultPartMb: 1, everyMs: 50 });
  slow = 0;
  g.srv.close();
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual([...g.seen.auth], ['Bearer hfm_rahasia'], 'only the device token goes to the gateway');
  assert.ok(g.seen.statuses.some((s) => s.status === 'jalan'), JSON.stringify(g.seen.statuses));
  const back = Buffer.concat([...g.seen.result.entries()].sort((a, b) => a[0] - b[0]).map(([, b]) => b));
  assert.ok(back.equals(RESULT));
  assert.ok(g.seen.result.size >= 3, 'the video goes back in parts');
  assert.deepEqual(g.seen.done, { jumlah: g.seen.result.size, ukuran: RESULT.length, sha256: sha(RESULT), jenis: 'video/mp4' });
});

test('a ticket not signed with this engine key is refused by the engine and reported as failed', async () => {
  const g = await fakeGateway();
  const tk = ticket(crypto.randomBytes(32).toString('base64url'));
  const job = jobOf(tk);
  const r = await runRelayJob({ job, tiket: tk, jumlah: 2, ukuran: zip.length, sha256: sha(zip), alamat: `${g.base}/relai-mesin/${job}` }, { localUrl: LOCAL, token: 'hfm_rahasia', gateway: g.base, everyMs: 50 });
  g.srv.close();
  assert.equal(r.ok, false);
  assert.equal(g.seen.statuses.at(-1)?.status, 'gagal');
  assert.equal(g.seen.result.size, 0);
});

test('an address that is not the gateway is never contacted (the device token stays home)', async () => {
  const g = await fakeGateway();
  const tk = ticket();
  const job = jobOf(tk);
  const r = await runRelayJob({ job, tiket: tk, jumlah: 2, ukuran: zip.length, sha256: sha(zip), alamat: `${g.base}/relai-mesin/${job}` }, { localUrl: LOCAL, token: 'hfm_rahasia', gateway: 'https://api.sairipedia.com', everyMs: 50 });
  g.srv.close();
  assert.equal(r.ok, false);
  assert.equal(g.seen.auth.size, 0);
});

test('cancelled on the other device: the local render stops and nothing is sent back', async () => {
  slow = 2000;
  const g = await fakeGateway({ cancel: true });
  const tk = ticket();
  const job = jobOf(tk);
  const r = await runRelayJob({ job, tiket: tk, jumlah: 2, ukuran: zip.length, sha256: sha(zip), alamat: `${g.base}/relai-mesin/${job}` }, { localUrl: LOCAL, token: 'hfm_rahasia', gateway: g.base, everyMs: 50 });
  g.srv.close();
  slow = 0;
  assert.equal(r.ok, false);
  assert.equal(r.cancelled, true);
  assert.equal(g.seen.result.size, 0);
  const s = await (await fetch(`${LOCAL}/tugas/${job}`, { headers: { authorization: `Bearer ${tk}` } })).json();
  assert.equal(s.status, 'batal');
});

test.after(async () => {
  await service.stop();
  fs.rmSync(FOLDER, { recursive: true, force: true });
});
