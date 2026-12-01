#!/usr/bin/env node
// hypeframe-mesin: mesin di perangkat untuk HypeFrame Web. Render video dan agen AI berjalan di perangkat ini;
// tampilannya di web. Pakai:
//   npx hypeframe-mesin [--gateway URL] [--web URL] [--nama NAMA] [--tanpa-browser] [--gpu]
//   --gpu: render memakai GPU perangkat (lebih cepat); bawaan SwiftShader seperti server render, hasilnya sama
//   npx hypeframe-mesin keluar        lepaskan perangkat ini dari akun (token lokal dihapus)
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { bacaAkun, folderData, hapusAkun, kunciTunggal, namaOs, simpanAkun, VERSI } from '../src/konfig.js';
import { periksaChrome, siapkanChrome } from '../src/render/chrome.js';
import { buatHalaman } from '../src/render/halaman.js';
import { buatKerja } from '../src/render/kerja.js';
import { buatLayananRender } from '../src/render/layanan.js';
import { pasangkan, samarkanEmail } from '../src/pasang.js';
import { buatPenangan } from '../src/penangan.js';
import { Sambungan } from '../src/sambungan.js';

const arg = process.argv.slice(2);
const opsi = (nama, bawaan) => {
  const i = arg.indexOf(`--${nama}`);
  return i >= 0 && arg[i + 1] ? arg[i + 1] : bawaan;
};
const GATEWAY = opsi('gateway', process.env.HYPEFRAME_GATEWAY_URL || 'https://api.sairipedia.com').replace(/\/+$/, '');
const NAMA = opsi('nama', os.hostname()).slice(0, 40);
// alamat HypeFrame Web: halaman render diambil dari sini, dan hanya origin ini yang boleh memakai layanan render lokal
const WEB = opsi('web', process.env.HYPEFRAME_WEB_URL || 'https://hypeframe.sairipedia.com').replace(/\/+$/, '');
const cetak = (s) => console.log(s);

function bukaBrowser(url) {
  // --tanpa-browser: untuk server tanpa layar dan uji otomatis (tautan tetap dicetak). Hanya tautan persetujuan yang
  // disusun sendiri (origin web + kode sah) yang dibuka, dan tanpa shell: Windows memakai explorer.exe, bukan cmd.
  if (arg.includes('--tanpa-browser') || !/^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\/sambung\?kode=[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(url)) return;
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
  p.on('error', () => undefined);
  p.unref();
}

async function utama() {
  if (arg[0] === 'keluar') {
    hapusAkun();
    return cetak('Perangkat ini sudah dilepas dari akun. Jalankan lagi hypeframe-mesin untuk menyambungkan ulang.');
  }
  try {
    kunciTunggal();
  } catch (e) {
    if (e.code === 'SUDAH_JALAN') {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
  cetak(`HypeFrame mesin ${VERSI} (${namaOs()}, ${NAMA})`);
  let akun = bacaAkun();
  if (!akun || akun.gateway !== GATEWAY) {
    const a = await pasangkan({ gateway: GATEWAY, web: WEB, nama: NAMA, os: namaOs(), versi: VERSI, cetak, bukaBrowser });
    akun = { ...a, gateway: GATEWAY };
    simpanAkun(akun);
  }
  cetak(`Tersambung ke akun ${samarkanEmail(akun.email)}`);

  // layanan render lokal (127.0.0.1) dinyalakan dulu supaya portnya ikut di halo; Chrome disiapkan di latar
  const kemampuan = { render: false, chrome: null, transparan: false };
  const kunci = crypto.randomBytes(32).toString('base64url');
  const cache = path.join(folderData(), 'cache');
  const halaman = buatHalaman({ web: WEB, folderCache: cache });
  let kerja = null;
  const layanan = await buatLayananRender({
    folder: path.join(folderData(), 'kerja', 'render'),
    kunci,
    asal: new URL(WEB).origin,
    renderer: (t, o) => (kerja ? kerja.renderer(t, o) : Promise.reject(new Error('Render di mesin ini belum siap.'))),
    tambahanRute: (req, res, url) => (kerja ? kerja.rute(req, res, url) : halaman.rute(req, res, url)),
  });
  const penangan = buatPenangan({
    status: () => ({ versi: VERSI, os: namaOs(), kemampuan }),
    kunci: () => {
      if (!kemampuan.render) throw new Error('Render di mesin ini belum siap.');
      return { port: layanan.port, kunci, versi: VERSI };
    },
  });
  const s = new Sambungan({ gateway: GATEWAY, token: akun.token, info: { versi: VERSI, os: namaOs(), nama: NAMA, kemampuan, portLokal: layanan.port }, penangan });
  let pernah = false;
  s.on('tersambung', () => {
    cetak(pernah ? 'Tersambung lagi.' : 'Mesin siap. Biarkan jendela ini terbuka selama memakai HypeFrame Web.');
    pernah = true;
  });
  s.on('terputus', () => cetak('Sambungan ke HypeFrame putus, mencoba lagi...'));
  s.on('dicabut', () => {
    cetak('Perangkat ini sudah diputus dari akun. Jalankan lagi untuk menyambungkan ulang.');
    process.exit(0);
  });
  s.on('berhenti', (alasan) => {
    console.error(alasan === 'protokol' ? 'Versi mesin ini terlalu lama. Jalankan: npx hypeframe-mesin@latest' : 'Mesin ini sudah tersambung dari jendela atau komputer lain dengan akun yang sama, jadi yang ini berhenti.');
    process.exit(1);
  });
  s.mulai();

  // siapkan render: Chrome (yang terpasang, atau unduh sekali), halaman render dari web, ffmpeg dari paket npm
  let persenTerakhir = -10;
  const laporChrome = (persen, teks) => {
    if (persen - persenTerakhir >= 10 || persen === 0) (persenTerakhir = persen), cetak(`${teks} ${persen}%`);
  };
  async function siapkanRender() {
    try {
      if (!ffmpeg) throw new Error('ffmpeg tidak tersedia untuk sistem ini');
      const gpu = arg.includes('--gpu');
      const chrome = await siapkanChrome(cache, laporChrome);
      const info = await periksaChrome(chrome, { gpu });
      if (!info.avc) throw new Error(`Chrome ${info.versi} tidak bisa membuat video H.264`);
      await halaman.siapkan();
      kerja = buatKerja({ chrome, ffmpeg, halaman, gpu, transparan: info.transparan });
      kerja.aturPort(layanan.port);
      Object.assign(kemampuan, { render: true, chrome: info.versi, transparan: info.transparan });
      s.aturInfo({ kemampuan });
      s.kabar('status', { kemampuan });
      cetak(`Render siap (Chrome ${info.versi}${info.transparan ? '' : '; klip transparan dibuat di tempat lain'}).`);
    } catch (e) {
      cetak(`Render di mesin ini belum bisa: ${e.message}. Mesin tetap tersambung; dicoba lagi 10 menit lagi.`);
      setTimeout(siapkanRender, 10 * 60_000).unref();
    }
  }
  void siapkanRender();
  // halaman render versi baru di web diambil tiap 6 jam
  setInterval(() => kerja && void halaman.siapkan().catch(() => undefined), 6 * 3600_000).unref();
}

process.on('SIGINT', () => process.exit(0));
utama().catch((e) => {
  console.error(e.message || String(e));
  process.exit(1);
});
