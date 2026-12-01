// Uji folder data, akun lokal, dan kunci satu-instans (Rencana 1 Tugas 5).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hfm-konfig-'));
process.env.HYPEFRAME_MESIN_DIR = DIR;
const { folderData, bacaAkun, simpanAkun, hapusAkun, kunciTunggal } = await import('../src/konfig.js');

test('folder data mengikuti HYPEFRAME_MESIN_DIR', () => {
  assert.equal(folderData(), DIR);
});

test('akun lokal disimpan, dibaca, dan dihapus', () => {
  assert.equal(bacaAkun(), null);
  simpanAkun({ token: 'hfm_x', id: 'm_1', email: 'a@contoh.id', gateway: 'https://gw' });
  assert.deepEqual(bacaAkun(), { token: 'hfm_x', id: 'm_1', email: 'a@contoh.id', gateway: 'https://gw' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(DIR, 'akun.json')).mode & 0o777, 0o600);
  hapusAkun();
  assert.equal(bacaAkun(), null);
});

test('kunci satu-instans: yang kedua ditolak SUDAH_JALAN, setelah dilepas bisa lagi', () => {
  const k = kunciTunggal();
  assert.throws(() => kunciTunggal(), (e) => e.code === 'SUDAH_JALAN');
  k.lepas();
  const k2 = kunciTunggal();
  k2.lepas();
});

test('kunci milik proses yang sudah mati diambil alih', () => {
  fs.writeFileSync(path.join(DIR, 'mesin.kunci'), '2147483646');
  const k = kunciTunggal();
  assert.equal(fs.readFileSync(path.join(DIR, 'mesin.kunci'), 'utf8'), String(process.pid));
  k.lepas();
  assert.equal(fs.existsSync(path.join(DIR, 'mesin.kunci')), false);
});
