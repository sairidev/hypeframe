// Remote render (render.relai, engine 0.8.0): a project saved on ANOTHER device of the account waits at the gateway.
// The local render service listens on 127.0.0.1 only, so the other device cannot reach it; instead the gateway tells
// this engine about the job and the engine:
//   1. fetches the package parts from the gateway (device token) and hands them to its own render service with the
//      ticket the web signed with this engine's key (the service checks it: the gateway cannot forge a job),
//   2. reports the progress to the gateway (which answers whether the job was cancelled over there),
//   3. sends the finished video back to the gateway in parts, each with its sha256.
// The device token only ever goes to the gateway's own address.
import crypto from 'node:crypto';
import { RESULT_EXT } from './service.js';

export interface RelayJob {
  job: string;
  tiket: string;
  jumlah: number;
  ukuran: number;
  sha256: string;
  /** <gateway>/relai-mesin/<job> */
  alamat: string;
}
export interface RelayOptions {
  /** http://127.0.0.1:<port> of the local render service */
  localUrl: string;
  /** the device token (Authorization to the gateway) */
  token: string;
  /** the gateway address: `alamat` must be on it */
  gateway: string;
  /** size of the parts the video goes back in (default 32 MB; the gateway takes up to 48 MB) */
  resultPartMb?: number;
  /** how often the local status is read and reported (default 1 s) */
  everyMs?: number;
  /** progress for the terminal: 'fetching' | 'rendering' | 'sending' | 'done' | 'failed' | 'cancelled' */
  onStep?: (step: string, detail?: string) => void;
}
export type RelayResult = { ok: true } | { ok: false; cancelled?: boolean; error: string };

const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex');
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export async function runRelayJob(j: RelayJob, o: RelayOptions): Promise<RelayResult> {
  const step = o.onStep ?? (() => undefined);
  let base: URL;
  try {
    base = new URL(j.alamat);
    if (base.origin !== new URL(o.gateway).origin || base.pathname !== `/relai-mesin/${j.job}` || !/^r_[a-f0-9]{16}$/.test(j.job)) throw new Error();
  } catch {
    // never send the device token anywhere but the gateway
    return { ok: false, error: 'not the gateway address' };
  }
  const gw = (p: string, init: RequestInit = {}) => fetch(`${base.href}${p}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(120_000) });
  const local = (p: string, init: RequestInit = {}) => fetch(`${o.localUrl}${p}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${j.tiket}` }, signal: AbortSignal.timeout(120_000) });
  const report = async (body: Record<string, unknown>): Promise<boolean> => {
    try {
      const r = await gw('/status', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      return (((await r.json().catch(() => ({}))) as { batal?: boolean }).batal ?? false) === true;
    } catch {
      return false;
    }
  };
  const fail = async (error: string): Promise<RelayResult> => {
    await report({ status: 'gagal', galat: error });
    step('failed', error);
    return { ok: false, error };
  };
  try {
    // 1. the package, through this engine's own render service (it checks the ticket)
    step('fetching', `${(j.ukuran / 1048576).toFixed(1)} MB`);
    const made = await local('/tugas', { method: 'POST' });
    if (made.status !== 200 && made.status !== 201) return fail(String(((await made.json().catch(() => ({}))) as { galat?: string }).galat || `Render service refused the job (${made.status}).`));
    for (let i = 0; i < j.jumlah; i++) {
      const r = await gw(`/potongan/${i}`);
      if (!r.ok) return fail(`Part ${i + 1} could not be fetched from the gateway (${r.status}).`);
      const part = new Uint8Array(await r.arrayBuffer());
      const put = await local(`/tugas/${j.job}/potongan/${i}`, { method: 'PUT', headers: { 'x-sha256': sha(part) }, body: part });
      if (!put.ok) return fail(String(((await put.json().catch(() => ({}))) as { galat?: string }).galat || `Part ${i + 1} was refused (${put.status}).`));
    }
    const start = await local(`/tugas/${j.job}/mulai`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: j.jumlah, ukuran: j.ukuran, sha256: j.sha256 }) });
    if (!start.ok) return fail(String(((await start.json().catch(() => ({}))) as { galat?: string }).galat || `The render did not start (${start.status}).`));
    step('rendering');

    // 2. progress, until done (or cancelled over there)
    for (;;) {
      const s = (await (await local(`/tugas/${j.job}`)).json()) as { status: string; persen?: number; antrean?: number | null; tahap?: string; galat?: string | null };
      if (s.status === 'gagal' || s.status === 'batal') return fail(s.galat || 'The render on this engine failed.');
      if (s.status === 'selesai') break;
      const cancelled = await report({ status: s.status === 'jalan' ? 'jalan' : 'antre', persen: s.persen ?? 0, antrean: s.antrean ?? null, tahap: s.tahap ?? '' });
      if (cancelled) {
        await local(`/tugas/${j.job}`, { method: 'DELETE' }).catch(() => undefined);
        step('cancelled');
        return { ok: false, cancelled: true, error: 'cancelled' };
      }
      await sleep(o.everyMs ?? 1000);
    }

    // 3. the video back to the gateway, in parts
    step('sending');
    const r = await local(`/tugas/${j.job}/hasil`);
    if (!r.ok || !r.body) return fail(`The finished video could not be read (${r.status}).`);
    const ct = (r.headers.get('content-type') || '').split(';')[0].trim();
    const type = RESULT_EXT[ct] ? ct : 'video/mp4';
    const size = Math.max(1, o.resultPartMb ?? 32) * 1048576;
    const total = crypto.createHash('sha256');
    let sent = 0;
    let n = 0;
    let buf: Uint8Array[] = [];
    let buffered = 0;
    const flush = async () => {
      if (!buffered) return true;
      const part = Buffer.concat(buf, buffered);
      buf = [];
      buffered = 0;
      for (let attempt = 1; ; attempt++) {
        const put = await gw(`/hasil/${n}`, { method: 'PUT', headers: { 'x-sha256': sha(part) }, body: part }).catch(() => null);
        if (put?.ok) break;
        if (attempt >= 3) return false;
        await sleep(1000 * attempt);
      }
      n++;
      return true;
    };
    const reader = r.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total.update(value);
      sent += value.length;
      buf.push(value);
      buffered += value.length;
      if (buffered >= size && !(await flush())) return fail('The video could not be sent back to the gateway.');
    }
    if (!(await flush())) return fail('The video could not be sent back to the gateway.');
    const fin = await gw('/hasil-selesai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jumlah: n, ukuran: sent, sha256: total.digest('hex'), jenis: type }) });
    if (!fin.ok) return fail(`The gateway did not take the video (${fin.status}).`);
    step('done', `${(sent / 1048576).toFixed(1)} MB`);
    return { ok: true };
  } catch (e) {
    return fail(String((e as Error).message || e).slice(0, 300));
  }
}
