// --ffmpeg-encode (experimental): Chrome draws, ffmpeg encodes. These tests use the bundled ffmpeg-static with x264
// (NVENC needs an NVIDIA GPU; without one the encoder search must fall back to x264, never fail the render).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import ffmpegStatic from 'ffmpeg-static';

const ffmpeg = ffmpegStatic as unknown as string;
const { encodeArgs, encodeParams, encoderWorks, findEncoder, EncodeSession } = await import('../src/render/encoder.js');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-encode-'));
const x264 = { ffmpeg, codec: 'libx264' as const };
const ok = { lebar: 1920, tinggi: 1080, fps: 30, bitrate: 8_000_000, audio: { rate: 48000, kanal: 2 } };

test('the settings from the page are plain bounded numbers; odd sizes are refused', () => {
  assert.deepEqual(encodeParams(ok), { width: 1920, height: 1080, fps: 30, bitrate: 8_000_000, audio: { rate: 48000, channels: 2 } });
  assert.equal(encodeParams({ ...ok, audio: null }).audio, null);
  assert.throws(() => encodeParams({ ...ok, lebar: 1921 }), /genap/);
  assert.throws(() => encodeParams({ ...ok, fps: 0 }), /fps/);
  assert.throws(() => encodeParams({ ...ok, bitrate: 1e12 }), /bitrate/);
  assert.throws(() => encodeParams({ ...ok, lebar: '1920; rm -rf /' }), /lebar/);
  assert.throws(() => encodeParams({ ...ok, audio: { rate: 48000, kanal: 6 } }), /kanal/);
  assert.throws(() => encodeParams(null), /lebar/);
});

test('ffmpeg arguments: JPEG frames on stdin, NVENC or x264, BT.709 limited range, AAC when there is audio', () => {
  const p = encodeParams(ok);
  const nv = encodeArgs({ ffmpeg, codec: 'h264_nvenc' }, p, '/t/audio.f32', '/t/hasil.mp4');
  assert.ok(nv.includes('h264_nvenc') && nv.includes('image2pipe') && nv.includes('pipe:0'));
  assert.deepEqual(nv.slice(nv.indexOf('-colorspace'), nv.indexOf('-colorspace') + 8), ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']);
  assert.ok(nv.includes('/t/audio.f32') && nv.includes('aac'));
  assert.equal(nv.at(-1), '/t/hasil.mp4');
  const cpu = encodeArgs(x264, encodeParams({ ...ok, audio: null }), null, null);
  assert.ok(cpu.includes('libx264') && !cpu.includes('aac') && !cpu.includes('1:a'));
  assert.deepEqual(cpu.slice(-3), ['-f', 'null', '-']);
});

test('the encoder search: x264 here; asking for NVENC without an NVIDIA GPU falls back to x264', async () => {
  assert.equal(await encoderWorks(ffmpeg, 'libx264'), true);
  assert.deepEqual(await findEncoder(ffmpeg, { nvidia: false }), x264);
  if (!(await encoderWorks(ffmpeg, 'h264_nvenc'))) assert.deepEqual(await findEncoder(ffmpeg, { nvidia: true, system: null }), x264);
  assert.equal(await findEncoder(path.join(DIR, 'tidak-ada-ffmpeg')), null);
});

test('a whole encode: audio, then 30 JPEG frames one by one -> an MP4 of 1 s with H.264 + AAC, colours kept', async () => {
  // 30 red JPEG frames and 1 s of stereo 32-bit float audio, made with ffmpeg itself
  const src = path.join(DIR, 'src');
  fs.mkdirSync(src);
  spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x240:r=30', '-frames:v', '30', '-q:v', '2', path.join(src, 'f%02d.jpg')]);
  const pcm = spawnSync(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '2', '-ar', '48000', '-f', 'f32le', '-']).stdout;
  const frames = fs.readdirSync(src).sort().map((f) => fs.readFileSync(path.join(src, f)));
  assert.equal(frames.length, 30);

  const work = path.join(DIR, 'job');
  fs.mkdirSync(work);
  const s = new EncodeSession(x264, work);
  await assert.rejects(s.addFrame(Readable.from([frames[0]])), /belum dimulai/);
  s.start({ lebar: 320, tinggi: 240, fps: 30, bitrate: 1_000_000, audio: { rate: 48000, kanal: 2 } });
  assert.throws(() => s.start(ok), /sudah dimulai/);
  // audio in two pieces, then frames sent together (they must still go in one after another)
  await s.addAudio(Readable.from([pcm.subarray(0, pcm.length / 2)]));
  await s.addAudio(Readable.from([pcm.subarray(pcm.length / 2)]));
  await Promise.all(frames.map((f) => s.addFrame(Readable.from([f.subarray(0, 100), f.subarray(100)]))));
  await assert.rejects(s.addAudio(Readable.from([pcm])), /sebelum bingkai pertama/);
  const out = await s.finish();
  assert.equal(s.frames, 30);

  const info = spawnSync(ffmpeg, ['-hide_banner', '-i', out], { encoding: 'utf8' }).stderr;
  const d = info.match(/Duration: (\d+):(\d+):([\d.]+)/)!;
  assert.ok(Math.abs(Number(d[3]) - 1) <= 0.1, `duration ${d[0]}`);
  assert.match(info, /Video: h264 .*bt709.*320x240/);
  assert.match(info, /Audio: aac/);
  // the middle pixel, read back the way a player reads an HD video (BT.709, limited range): still red
  const rgb = spawnSync(ffmpeg, ['-v', 'error', '-i', out, '-frames:v', '1', '-vf', 'scale=in_range=tv:in_color_matrix=bt709,format=rgb24', '-f', 'rawvideo', '-']).stdout;
  const at = (120 * 320 + 160) * 3;
  const [r, g, b] = [rgb[at], rgb[at + 1], rgb[at + 2]];
  assert.ok(r > 235 && g < 20 && b < 20, `rgb ${r},${g},${b}`);
});

test('a broken frame ends the encode with ffmpeg\'s reason; a finish without frames is refused', async () => {
  const work = path.join(DIR, 'rusak');
  fs.mkdirSync(work);
  const s = new EncodeSession(x264, work);
  s.start({ lebar: 320, tinggi: 240, fps: 30, bitrate: 1_000_000, audio: null });
  await assert.rejects(s.finish(), /Tidak ada bingkai/);
  await s.addFrame(Readable.from([Buffer.from('bukan jpeg sama sekali')])).catch(() => undefined);
  await assert.rejects(s.finish(), /ffmpeg/);
  fs.rmSync(DIR, { recursive: true, force: true });
});
