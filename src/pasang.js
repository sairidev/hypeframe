// Menyambungkan mesin ini ke akun HypeFrame (seperti `gh auth login`): minta kode ke gateway, tampilkan kode dan
// tautannya, lalu tunggu pengguna menekan Sambungkan di web. Token perangkat tidak pernah dicetak.
const tidur = (ms) => new Promise((ok) => setTimeout(ok, ms));

export function samarkanEmail(email) {
  const m = String(email || '').match(/^(.)[^@]*(@.+)$/);
  return m ? `${m[1]}***${m[2]}` : 'akunmu';
}

async function kirim(gateway, jalur, badan) {
  const r = await fetch(`${gateway}${jalur}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(badan) });
  return { kode: r.status, isi: await r.json().catch(() => ({})) };
}

/** -> {token, id, email}. Gateway tidak terjangkau: dicoba lagi. Kode kedaluwarsa: melempar galat. */
export async function pasangkan({ gateway, nama, os, versi, cetak, bukaBrowser, jeda = 2000 }) {
  let k;
  for (;;) {
    try {
      const r = await kirim(gateway, '/mesin/kode', { nama, os, versi });
      if (r.kode === 200 && r.isi.kode) {
        k = r.isi;
        break;
      }
      cetak(r.kode === 429 ? 'Terlalu banyak permintaan kode. Mencoba lagi sebentar lagi...' : `Gateway menolak permintaan kode (${r.kode}). Mencoba lagi...`);
    } catch {
      cetak('Gateway tidak terjangkau. Mencoba lagi...');
    }
    await tidur(Math.max(jeda, 5000));
  }
  cetak(`Buka ${k.tautan} lalu tekan Sambungkan. Kode: ${k.kode}`);
  try {
    bukaBrowser(k.tautan);
  } catch {
    // tidak bisa membuka browser: pengguna membuka tautan sendiri
  }
  for (;;) {
    await tidur(jeda);
    let r;
    try {
      r = await kirim(gateway, '/mesin/token', { rahasia: k.rahasia });
    } catch {
      continue; // jaringan putus sebentar
    }
    if (r.kode === 200 && r.isi.token) return { token: r.isi.token, id: r.isi.id, email: r.isi.email || '' };
    if (r.kode === 410) throw new Error('Kode sudah kedaluwarsa. Jalankan lagi hypeframe-mesin.');
  }
}
