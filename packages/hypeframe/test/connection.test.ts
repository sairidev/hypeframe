// Engine <-> gateway connection and the command handler, against a fake ws server that speaks the gateway protocol
// (gateway/relaiMesin.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WebSocketServer, type WebSocket } from 'ws';
import { readAccount, saveAccount } from '../src/config/account.js';
import { Connection, type EngineInfo } from '../src/engine/connection.js';
import { createHandler } from '../src/engine/handler.js';

process.env.HYPEFRAME_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-connection-'));

const TOKEN = `hfm_${'k'.repeat(43)}`;
const INFO: EngineInfo = { versi: '0.2.0', os: 'windows', nama: 'LAPTOP', kemampuan: { render: false, chrome: null, transparan: false }, portLokal: 5555 };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** Fake gateway: records hellos and messages; behaviour per connection via onHello(ws, hello, nth). */
async function fakeGateway(onHello: (ws: WebSocket, hello: Record<string, unknown>, nth: number) => void) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((ok) => wss.on('listening', ok));
  const hellos: Record<string, unknown>[] = [];
  const messages: Record<string, unknown>[] = [];
  wss.on('connection', (ws) => {
    ws.once('message', (d) => {
      const m = JSON.parse(String(d));
      hellos.push(m);
      ws.on('message', (d2) => messages.push(JSON.parse(String(d2))));
      onHello(ws, m, hellos.length);
    });
  });
  return { wss, hellos, messages, url: `http://127.0.0.1:${(wss.address() as AddressInfo).port}` };
}
const handler = createHandler({ status: () => ({ versi: '0.2.0', render: { berjalan: 0 } }), kunci: () => ({ port: 5555, kunci: 'k-lokal', versi: '0.2.0' }) });

test('hello is protocol 1; status is answered to its sender; other kinds are refused', async () => {
  const g = await fakeGateway((ws) => {
    ws.send(JSON.stringify({ t: 'ok', id: 'm_1' }));
    ws.send(JSON.stringify({ t: 'perintah', dari: 'tab-1', id: 'r1', jenis: 'status' }));
    ws.send(JSON.stringify({ t: 'perintah', dari: 'tab-1', id: 'r2', jenis: 'terminal.buka' }));
  });
  const c = new Connection({ gateway: g.url, token: TOKEN, info: INFO, handler });
  const events: [string, unknown][] = [];
  for (const e of ['connected', 'disconnected', 'revoked']) c.on(e, (x) => events.push([e, x]));
  c.start();
  await sleep(400);
  assert.equal(g.hellos[0].t, 'halo');
  assert.equal(g.hellos[0].protokol, 1);
  assert.equal(g.hellos[0].token, TOKEN);
  assert.equal(g.hellos[0].portLokal, 5555);
  assert.deepEqual(g.messages.find((m) => m.id === 'r1'), { t: 'balas', ke: 'tab-1', id: 'r1', ok: true, versi: '0.2.0', render: { berjalan: 0 } });
  assert.deepEqual(g.messages.find((m) => m.id === 'r2'), { t: 'balas', ke: 'tab-1', id: 'r2', ok: false, error: 'jenis' });
  assert.ok(events.some(([e]) => e === 'connected'));
  assert.ok(!JSON.stringify(events).includes(TOKEN), 'the token must not appear in events');
  c.news('status', { kemampuan: { render: true, chrome: '131' } });
  await sleep(100);
  assert.deepEqual(g.messages.at(-1), { t: 'kabar', jenis: 'status', kemampuan: { render: true, chrome: '131' } });
  c.stop();
  g.wss.close();
});

test('a sudden drop reconnects within 1.5 s', async () => {
  const g = await fakeGateway((ws, _m, nth) => {
    ws.send(JSON.stringify({ t: 'ok', id: 'm_1' }));
    if (nth === 1) setTimeout(() => ws.terminate(), 50);
  });
  const c = new Connection({ gateway: g.url, token: TOKEN, info: INFO, handler, initialDelay: 1000 });
  c.start();
  await sleep(1500);
  assert.equal(g.hellos.length, 2);
  c.stop();
  g.wss.close();
});

test('token revoked (4011) -> revoked, no reconnect, local account deleted', async () => {
  saveAccount({ token: TOKEN, id: 'm_1', email: 'a@contoh.id', gateway: 'x' });
  const g = await fakeGateway((ws) => ws.close(4011, 'token dicabut'));
  const c = new Connection({ gateway: g.url, token: TOKEN, info: INFO, handler, initialDelay: 100 });
  let revoked = false;
  c.on('revoked', () => (revoked = true));
  c.start();
  await sleep(1500);
  assert.equal(revoked, true);
  assert.equal(g.hellos.length, 1);
  assert.equal(readAccount(), null);
  c.stop();
  g.wss.close();
});

test('protocol unsupported (4012) and replaced (4002) -> stopped with a reason', async () => {
  for (const [code, reason] of [
    [4012, 'protocol'],
    [4002, 'replaced'],
  ] as const) {
    const g = await fakeGateway((ws) => ws.close(code, 'x'));
    const c = new Connection({ gateway: g.url, token: TOKEN, info: INFO, handler, initialDelay: 100 });
    let stopped: string | null = null;
    c.on('stopped', (r: string) => (stopped = r));
    c.start();
    await sleep(800);
    assert.equal(stopped, reason);
    assert.equal(g.hellos.length, 1);
    c.stop();
    g.wss.close();
  }
});

test('request to a tab: minta goes out, jawab resolves it; a drop answers terputus', async () => {
  let tutup: (() => void) | null = null;
  const g = await fakeGateway((ws) => {
    ws.send(JSON.stringify({ t: 'ok', id: 'm_1' }));
    tutup = () => ws.terminate();
  });
  const c = new Connection({ gateway: g.url, token: TOKEN, info: INFO, handler, initialDelay: 5000 });
  c.start();
  await sleep(300);
  const p = c.request('tabA', 'alat', { nama: 'create_project', arg: { name: 'A' } });
  await sleep(200);
  const minta = g.messages.find((m) => m.t === 'minta') as Record<string, unknown>;
  assert.equal(minta.ke, 'tabA');
  assert.equal(minta.jenis, 'alat');
  assert.equal(minta.nama, 'create_project');
  for (const ws of g.wss.clients) ws.send(JSON.stringify({ t: 'jawab', id: minta.id, dari: 'tabA', isError: false, content: [{ type: 'text', text: 'jadi' }] }));
  assert.deepEqual(await p, { isError: false, content: [{ type: 'text', text: 'jadi' }] });
  const p2 = c.request('tabA', 'alat', { nama: 'x', arg: {} });
  await sleep(100);
  tutup!();
  assert.deepEqual(await p2, { ok: false, error: 'terputus' });
  c.stop();
  g.wss.close();
});

test('handler: an error inside a command becomes {ok:false, error:"galat"}', async () => {
  const h = createHandler({
    status: () => {
      throw new Error('Render di mesin ini belum siap.');
    },
    kunci: () => ({}),
  });
  assert.deepEqual(await h({ t: 'perintah', dari: 'a', id: '1', jenis: 'status' }), { ok: false, error: 'galat', pesan: 'Render di mesin ini belum siap.' });
});
