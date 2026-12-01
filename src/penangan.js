// Penangan perintah dari web (lewat gateway). Hanya jenis di JENIS_BOLEH yang dikerjakan; gateway juga menyaringnya,
// tetapi mesin tidak bergantung pada itu (diperiksa di dua sisi). Jenis lain dibalas {ok:false, error:'jenis'}.
export const JENIS_BOLEH = ['status', 'kunci'];

/** status(): ringkasan mesin; kunci(): {port, kunci, versi} untuk tab web yang meminta. */
export function buatPenangan({ status, kunci }) {
  const kerja = { status, kunci };
  return async function tangani(perintah) {
    const jenis = String(perintah?.jenis || '');
    if (!JENIS_BOLEH.includes(jenis)) return { ok: false, error: 'jenis' };
    try {
      return { ok: true, ...(await kerja[jenis](perintah)) };
    } catch (e) {
      return { ok: false, error: 'galat', pesan: String(e?.message || e).slice(0, 200) };
    }
  };
}
