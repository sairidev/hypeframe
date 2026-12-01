// Folder data mesin (~/.hypeframe, bisa diganti lewat HYPEFRAME_DIR; nama lama HYPEFRAME_MESIN_DIR tetap diterima): akun.json (token perangkat, hanya
// dibaca pemilik), mesin.kunci (satu mesin per folder data), cache Chrome dan halaman render, folder kerja.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PAKET = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
// HF_MESIN_VERSI hanya untuk uji (mis. versi lama yang harus diminta diperbarui oleh web)
export const VERSI = process.env.HF_MESIN_VERSI || PAKET.version;
export const PROTOKOL = 1;

export function folderData() {
  const d = process.env.HYPEFRAME_DIR || process.env.HYPEFRAME_MESIN_DIR || path.join(os.homedir(), '.hypeframe');
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
const berkasAkun = () => path.join(folderData(), 'akun.json');

/** Akun yang tersimpan: {token, id, email, gateway}, atau null bila belum disambungkan. */
export function bacaAkun() {
  try {
    const a = JSON.parse(fs.readFileSync(berkasAkun(), 'utf8'));
    return a && typeof a.token === 'string' ? a : null;
  } catch {
    return null;
  }
}
export function simpanAkun(a) {
  const f = berkasAkun();
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(a), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
}
export function hapusAkun() {
  fs.rmSync(berkasAkun(), { force: true });
}

const hidup = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Satu mesin per folder data. Melempar Error code SUDAH_JALAN bila mesin lain (proses hidup) memegang kunci. */
export function kunciTunggal() {
  const f = path.join(folderData(), 'mesin.kunci');
  for (let coba = 0; coba < 2; coba++) {
    try {
      const fd = fs.openSync(f, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      const lepas = () => {
        try {
          if (fs.readFileSync(f, 'utf8') === String(process.pid)) fs.rmSync(f, { force: true });
        } catch {
          // sudah tidak ada
        }
        process.off('exit', lepas);
      };
      process.on('exit', lepas);
      return { lepas };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(f, 'utf8'));
      if (Number.isInteger(pid) && pid > 0 && hidup(pid)) {
        const g = new Error('Mesin sudah berjalan di terminal lain.');
        g.code = 'SUDAH_JALAN';
        throw g;
      }
      fs.rmSync(f, { force: true }); // kunci milik proses yang sudah mati
    }
  }
  const g = new Error('Mesin sudah berjalan di terminal lain.');
  g.code = 'SUDAH_JALAN';
  throw g;
}

/** Nama OS pendek untuk gateway dan web. */
export function namaOs() {
  return { win32: 'windows', darwin: 'macos', linux: 'linux', android: 'android' }[process.platform] || process.platform;
}
