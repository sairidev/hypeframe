// Minimal ZIP writer for tests (no compression, "stored"): enough for render packages. Needs zlib.crc32 (Node 22+).
import zlib from 'node:zlib';

/** files: [[name, Buffer | string, unix mode?]] -> ZIP Buffer. With a mode the entry is marked "made on Unix" and
 * carries it, as Google's Antigravity download does (agy_acp_server.par 0100775, localharness_external 0100575). */
export function makeZip(files: [string, Buffer | string, number?][]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, raw, mode] of files) {
    const body = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
    const n = Buffer.from(name);
    const crc = zlib.crc32(body);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(body.length, 22);
    h.writeUInt16LE(n.length, 26);
    local.push(h, n, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(body.length, 24);
    c.writeUInt16LE(n.length, 28);
    if (mode !== undefined) {
      c.writeUInt16LE((3 << 8) | 20, 4);
      c.writeUInt32LE(((0o100000 | mode) << 16) >>> 0, 38);
    }
    c.writeUInt32LE(offset, 42);
    central.push(c, n);
    offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cd, end]);
}
