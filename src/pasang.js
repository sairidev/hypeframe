// Menyambungkan mesin ini ke akun HypeFrame (seperti `gh auth login`): minta kode ke gateway, tampilkan kode dan
// tautannya, lalu tunggu pengguna menekan Sambungkan di web. Token perangkat tidak pernah dicetak.
// Tautan persetujuan disusun di sini dari alamat web + kode yang formatnya diperiksa, TIDAK diambil dari gateway:
// gateway yang jahat/dibobol tidak boleh bisa menyisipkan perintah ke pembuka browser atau karakter kendali ke terminal.
const tidur = (ms, signal) =>
  new Promise((ok, gagal) => {
    const t = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => (clearTimeout(t), gagal(new Error('Dibatalkan.'))), { once: true });
  });
export const POLA_KODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export function samarkanEmail(email) {
  const m = String(email || '').match(/^(.)[^@\s]*(@[^\s]+)$/);
  return m ? `${m[1]}***${m[2]}`.replace(/[\u0000-\u001f\u007f]/g, '') : 'akunmu';
}

/** Origin HypeFrame Web (https://host[:port]) yang sah, atau null. */
export function originWeb(web) {
  try {
    const u = new URL(String(web));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password || !/^[A-Za-z0-9.-]+$/.test(u.hostname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

async function kirim(gateway, jalur, badan, signal) {
  const r = await fetch(`${gateway}${jalur}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(badan), signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]) });
  return { kode: r.status, isi: await r.json().catch(() => ({})) };
}

/** -> {token, id, email}. Gateway tidak terjangkau: dicoba lagi. Kode kedaluwarsa atau tidak sah: melempar galat. */
export async function pasangkan({ gateway, web, nama, os, versi, cetak, bukaBrowser, jeda = 2000, signal }) {
  const origin = originWeb(web);
  if (!origin) throw new Error('Alamat HypeFrame Web tidak sah.');
  let kode, rahasia;
  for (;;) {
    try {
      const r = await kirim(gateway, '/mesin/kode', { nama, os, versi }, signal);
      if (r.kode === 200 && r.isi.kode) {
        if (!POLA_KODE.test(String(r.isi.kode)) || typeof r.isi.rahasia !== 'string') throw Object.assign(new Error('Gateway mengirim kode yang tidak sah.'), { tetap: true });
        kode = r.isi.kode;
        rahasia = r.isi.rahasia;
        break;
      }
      cetak(r.kode === 429 || r.kode === 503 ? 'Terlalu banyak permintaan kode. Mencoba lagi sebentar lagi...' : `Gateway menolak permintaan kode (${Number(r.kode)}). Mencoba lagi...`);
    } catch (e) {
      if (e.tetap || signal?.aborted) throw e;
      cetak('Gateway tidak terjangkau. Mencoba lagi...');
    }
    await tidur(Math.max(jeda, 5000), signal);
  }
  const tautan = `${origin}/sambung?kode=${kode}`;
  cetak(`Buka ${tautan} lalu tekan Sambungkan. Kode: ${kode}`);
  try {
    bukaBrowser(tautan);
  } catch {
    // tidak bisa membuka browser: pengguna membuka tautan sendiri
  }
  for (;;) {
    await tidur(jeda, signal);
    let r;
    try {
      r = await kirim(gateway, '/mesin/token', { rahasia }, signal);
    } catch {
      if (signal?.aborted) throw new Error('Dibatalkan.');
      continue; // jaringan putus sebentar
    }
    if (r.kode === 200 && typeof r.isi.token === 'string') return { token: r.isi.token, id: String(r.isi.id || ''), email: String(r.isi.email || '') };
    if (r.kode === 410) throw new Error('Kode sudah kedaluwarsa. Jalankan lagi hypeframe-mesin.');
  }
}
