// Pembuat ZIP kecil untuk uji (tanpa kompresi, "stored"): cukup untuk paket render uji. Butuh zlib.crc32 (Node 22+).
import zlib from 'node:zlib';

/** berkas: [[nama, Buffer|string]] -> Buffer ZIP */
export function buatZip(berkas) {
  const lokal = [];
  const pusat = [];
  let posisi = 0;
  for (const [nama, isiMentah] of berkas) {
    const isi = Buffer.isBuffer(isiMentah) ? isiMentah : Buffer.from(isiMentah);
    const n = Buffer.from(nama);
    const crc = zlib.crc32(isi);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(isi.length, 18);
    h.writeUInt32LE(isi.length, 22);
    h.writeUInt16LE(n.length, 26);
    lokal.push(h, n, isi);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(isi.length, 20);
    c.writeUInt32LE(isi.length, 24);
    c.writeUInt16LE(n.length, 28);
    c.writeUInt32LE(posisi, 42);
    pusat.push(c, n);
    posisi += 30 + n.length + isi.length;
  }
  const bp = Buffer.concat(pusat);
  const akhir = Buffer.alloc(22);
  akhir.writeUInt32LE(0x06054b50, 0);
  akhir.writeUInt16LE(berkas.length, 8);
  akhir.writeUInt16LE(berkas.length, 10);
  akhir.writeUInt32LE(bp.length, 12);
  akhir.writeUInt32LE(posisi, 16);
  return Buffer.concat([...lokal, bp, akhir]);
}
