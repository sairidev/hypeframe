// The standalone binary downloads ffmpeg itself: only a file with the pinned sha256 may land on disk.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { downloadVerified, FFMPEG_PINNED, findFfmpeg } from '../src/render/ffmpeg.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-ffmpeg-'));
const body = Buffer.from('#!/bin/sh\necho fake ffmpeg\n'.repeat(500));
const gz = zlib.gzipSync(body);
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

const srv = http.createServer((_q, r) => (r.writeHead(200, { 'content-length': gz.length }), r.end(gz)));
await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
const URL_GZ = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/ffmpeg.gz`;

test('a download with the pinned digest is unpacked into place', async () => {
  const dest = path.join(DIR, 'ok', 'ffmpeg');
  const seen: number[] = [];
  await downloadVerified(URL_GZ, sha(gz), dest, (p) => seen.push(p), true);
  assert.deepEqual(fs.readFileSync(dest), body);
  assert.ok(seen.includes(100), String(seen));
  assert.deepEqual(fs.readdirSync(path.dirname(dest)), ['ffmpeg']);
});

test('a download with another digest is refused and leaves nothing behind', async () => {
  const dest = path.join(DIR, 'bad', 'ffmpeg');
  await assert.rejects(downloadVerified(URL_GZ, 'f'.repeat(64), dest, () => undefined, true), /sidik unduhan tidak cocok/);
  assert.deepEqual(fs.readdirSync(path.dirname(dest)), []);
});

test('every pinned build has a full sha256', () => {
  for (const [k, v] of Object.entries(FFMPEG_PINNED)) assert.match(v.sha256, /^[0-9a-f]{64}$/, k);
});

test('HYPEFRAME_FFMPEG wins; the npm package finds ffmpeg-static', async () => {
  process.env.HYPEFRAME_FFMPEG = path.join(DIR, 'ok', 'ffmpeg');
  assert.equal(await findFfmpeg(DIR), path.join(DIR, 'ok', 'ffmpeg'));
  delete process.env.HYPEFRAME_FFMPEG;
  const found = await findFfmpeg(DIR);
  assert.ok(found && /ffmpeg(\.exe)?$/.test(found), String(found));
});

test.after(() => {
  srv.close();
  fs.rmSync(DIR, { recursive: true, force: true });
});
