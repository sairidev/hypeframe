// Uji sambungan mesin ke gateway dan penangan pesan (Rencana 1 Tugas 6), melawan server ws tiruan yang meniru
// protokol gateway (gateway/relaiMesin.js).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WebSocketServer } from 'ws';

process.env.HYPEFRAME_MESIN_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hfm-sambung-'));
const { Sambungan } = await import('../src/sambungan.js');
const { buatPenangan } = await import('../src/penangan.js');
const { simpanAkun, bacaAkun } = await import('../src/konfig.js');

const TOKEN = `hfm_${'k'.repeat(43)}`;
const INFO = { versi: '0.1.0', os: 'windows', nama: 'LAPTOP', kemampuan: { render: false, chrome: null }, portLokal: 5555 };
const tidur = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** Gateway tiruan: mencatat halo dan pesan; perilaku per sambungan diatur lewat padaHalo(ws, halo, ke). */
async function gatewayTiruan(padaHalo) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((ok) => wss.on('listening', ok));
  const halo = [];
  const pesan = [];
  wss.on('connection', (ws) => {
    ws.once('message', (d) => {
      const m = JSON.parse(String(d));
      halo.push(m);
      ws.on('message', (d2) => pesan.push(JSON.parse(String(d2))));
      padaHalo(ws, m, halo.length);
    });
  });
  return { wss, halo, pesan, url: `http://127.0.0.1:${wss.address().port}` };
}
const penangan = buatPenangan({ status: () => ({ versi: '0.1.0', render: { berjalan: 0 } }), kunci: () => ({ port: 5555, kunci: 'k-lokal', versi: '0.1.0' }) });

test('halo protokol 1, perintah status dibalas ke pengirimnya, jenis lain ditolak', async () => {
  const g = await gatewayTiruan((ws) => {
    ws.send(JSON.stringify({ t: 'ok', id: 'm_1' }));
    ws.send(JSON.stringify({ t: 'perintah', dari: 'tab-1', id: 'r1', jenis: 'status' }));
    ws.send(JSON.stringify({ t: 'perintah', dari: 'tab-1', id: 'r2', jenis: 'terminal.buka' }));
  });
  const s = new Sambungan({ gateway: g.url, token: TOKEN, info: INFO, penangan });
  const peristiwa = [];
  for (const e of ['tersambung', 'terputus', 'dicabut']) s.on(e, (x) => peristiwa.push([e, x]));
  s.mulai();
  await tidur(400);
  assert.equal(g.halo[0].t, 'halo');
  assert.equal(g.halo[0].protokol, 1);
  assert.equal(g.halo[0].token, TOKEN);
  assert.equal(g.halo[0].portLokal, 5555);
  assert.deepEqual(g.pesan.find((m) => m.id === 'r1'), { t: 'balas', ke: 'tab-1', id: 'r1', ok: true, versi: '0.1.0', render: { berjalan: 0 } });
  assert.deepEqual(g.pesan.find((m) => m.id === 'r2'), { t: 'balas', ke: 'tab-1', id: 'r2', ok: false, error: 'jenis' });
  assert.ok(peristiwa.some(([e]) => e === 'tersambung'));
  assert.ok(!JSON.stringify(peristiwa).includes(TOKEN), 'token tidak boleh ada di peristiwa');
  s.kabar('status', { kemampuan: { render: true, chrome: '131' } });
  await tidur(100);
  assert.deepEqual(g.pesan.at(-1), { t: 'kabar', jenis: 'status', kemampuan: { render: true, chrome: '131' } });
  s.berhenti();
  g.wss.close();
});

test('putus mendadak -> tersambung lagi dalam 1,5 detik', async () => {
  const g = await gatewayTiruan((ws, m, ke) => {
    ws.send(JSON.stringify({ t: 'ok', id: 'm_1' }));
    if (ke === 1) setTimeout(() => ws.terminate(), 50);
  });
  const s = new Sambungan({ gateway: g.url, token: TOKEN, info: INFO, penangan, jedaAwal: 1000 });
  s.mulai();
  await tidur(1500);
  assert.equal(g.halo.length, 2);
  s.berhenti();
  g.wss.close();
});

test('token dicabut (4011) -> dicabut, tidak menyambung lagi, akun lokal dihapus', async () => {
  simpanAkun({ token: TOKEN, id: 'm_1', email: 'a@contoh.id', gateway: 'x' });
  const g = await gatewayTiruan((ws) => ws.close(4011, 'token dicabut'));
  const s = new Sambungan({ gateway: g.url, token: TOKEN, info: INFO, penangan, jedaAwal: 100 });
  let dicabut = false;
  s.on('dicabut', () => (dicabut = true));
  s.mulai();
  await tidur(1500);
  assert.equal(dicabut, true);
  assert.equal(g.halo.length, 1);
  assert.equal(bacaAkun(), null);
  s.berhenti();
  g.wss.close();
});

test('protokol tidak didukung (4012) dan digantikan sambungan lain (4002) -> berhenti dengan alasan', async () => {
  for (const [kode, alasan] of [[4012, 'protokol'], [4002, 'digantikan']]) {
    const g = await gatewayTiruan((ws) => ws.close(kode, 'x'));
    const s = new Sambungan({ gateway: g.url, token: TOKEN, info: INFO, penangan, jedaAwal: 100 });
    let berhenti = null;
    s.on('berhenti', (a) => (berhenti = a));
    s.mulai();
    await tidur(800);
    assert.equal(berhenti, alasan);
    assert.equal(g.halo.length, 1);
    s.berhenti();
    g.wss.close();
  }
});
