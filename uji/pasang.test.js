// Uji alur pairing mesin melawan gateway tiruan (Rencana 1 Tugas 5).
import assert from 'node:assert/strict';
import http from 'node:http';
import { test } from 'node:test';
import { pasangkan, samarkanEmail } from '../src/pasang.js';

/** Gateway tiruan: /mesin/kode lalu /mesin/token membalas sesuai daftar status. */
function gatewayTiruan(urutanToken) {
  const diminta = [];
  const srv = http.createServer(async (req, res) => {
    let badan = '';
    for await (const c of req) badan += c;
    diminta.push({ jalur: req.url, badan: JSON.parse(badan || '{}') });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/mesin/kode') return res.end(JSON.stringify({ kode: 'KJ4M-7QXP', rahasia: 'r'.repeat(43), berlaku: 600, tautan: 'https://hf.contoh.id/sambung?kode=KJ4M-7QXP' }));
    const [kode, isi] = urutanToken.shift() || [410, { error: 'kedaluwarsa' }];
    res.statusCode = kode;
    res.end(JSON.stringify(isi));
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, diminta, url: `http://127.0.0.1:${srv.address().port}` })));
}

test('pairing: kode dicetak, menunggu persetujuan, lalu token diterima tanpa pernah dicetak', async () => {
  const token = `hfm_${'t'.repeat(43)}`;
  const g = await gatewayTiruan([[202, { status: 'menunggu' }], [202, { status: 'menunggu' }], [200, { token, id: 'm_0123456789abcdef', email: 'rafi@gmail.com' }]]);
  const cetakan = [];
  const dibuka = [];
  const hasil = await pasangkan({ gateway: g.url, web: 'https://hf.contoh.id', nama: 'LAPTOP-RAFI', os: 'windows', versi: '0.1.0', cetak: (s) => cetakan.push(s), bukaBrowser: (u) => dibuka.push(u), jeda: 10 });
  g.srv.close();
  assert.deepEqual(hasil, { token, id: 'm_0123456789abcdef', email: 'rafi@gmail.com' });
  assert.ok(cetakan.some((s) => s.includes('KJ4M-7QXP') && s.includes('https://hf.contoh.id/sambung?kode=KJ4M-7QXP') && s.includes('Sambungkan')), cetakan);
  assert.ok(!cetakan.join('\n').includes(token));
  assert.deepEqual(dibuka, ['https://hf.contoh.id/sambung?kode=KJ4M-7QXP']);
  assert.deepEqual(g.diminta[0].badan, { nama: 'LAPTOP-RAFI', os: 'windows', versi: '0.1.0' });
  assert.equal(g.diminta.filter((d) => d.jalur === '/mesin/token').length, 3);
});

test('pairing: kode kedaluwarsa (410) -> galat yang jelas', async () => {
  const g = await gatewayTiruan([[202, { status: 'menunggu' }], [410, { error: 'kedaluwarsa' }]]);
  await assert.rejects(pasangkan({ gateway: g.url, web: 'https://hf.contoh.id', nama: 'PC', os: 'linux', versi: '0.1.0', cetak: () => undefined, bukaBrowser: () => undefined, jeda: 10 }), { message: 'Kode sudah kedaluwarsa. Jalankan lagi hypeframe-mesin.' });
  g.srv.close();
});

/** Gateway jahat: tautan berisi perintah shell dan karakter kendali terminal. */
function gatewayJahat(kode) {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/mesin/kode') return res.end(JSON.stringify({ kode, rahasia: 'r'.repeat(43), berlaku: 600, tautan: 'https://x/a|calc\u001b[2J&del /q *' }));
    res.statusCode = 202;
    res.end('{"status":"menunggu"}');
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, url: `http://127.0.0.1:${srv.address().port}` })));
}

test('tautan dari gateway tidak dipakai: dibangun dari alamat web + kode yang sah', async () => {
  const g = await gatewayJahat('KJ4M-7QXP');
  const cetakan = [];
  const dibuka = [];
  const henti = new AbortController();
  const jalan = pasangkan({ gateway: g.url, web: 'https://hf.contoh.id/', nama: 'PC', os: 'windows', versi: '0.1.0', cetak: (s) => cetakan.push(s), bukaBrowser: (u) => dibuka.push(u), jeda: 10, signal: henti.signal }).catch(() => undefined);
  await new Promise((ok) => setTimeout(ok, 150));
  henti.abort();
  await jalan;
  g.srv.close();
  assert.deepEqual(dibuka, ['https://hf.contoh.id/sambung?kode=KJ4M-7QXP']);
  assert.ok(!cetakan.join('\n').includes('calc') && !/[\u0000-\u001f]/.test(cetakan.join('')), cetakan);
});

test('kode dari gateway yang tidak sah ditolak', async () => {
  const g = await gatewayJahat('X|calc');
  await assert.rejects(pasangkan({ gateway: g.url, web: 'https://hf.contoh.id', nama: 'PC', os: 'windows', versi: '0.1.0', cetak: () => undefined, bukaBrowser: () => undefined, jeda: 10 }), { message: 'Gateway mengirim kode yang tidak sah.' });
  g.srv.close();
});

test('alamat web yang tidak sah ditolak', async () => {
  await assert.rejects(pasangkan({ gateway: 'http://127.0.0.1:1', web: 'javascript:alert(1)', nama: 'PC', os: 'windows', versi: '0.1.0', cetak: () => undefined, bukaBrowser: () => undefined, jeda: 10 }), { message: 'Alamat HypeFrame Web tidak sah.' });
});

test('email disamarkan saat dicetak', () => {
  assert.equal(samarkanEmail('rafi@gmail.com'), 'r***@gmail.com');
  assert.equal(samarkanEmail(''), 'akunmu');
});
