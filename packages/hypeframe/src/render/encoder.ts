// Experimental (`--ffmpeg-encode`): Chrome draws each frame as before, but the video is encoded by ffmpeg instead of
// WebCodecs inside Chrome. Measured on 2 CPUs (like Google Colab) at 1080p: Chrome drawing + its own H.264 encoder
// 3.3 fps; drawing + handing each frame out as JPEG 6.6 fps; ffmpeg x264 veryfast 29 fps, ultrafast 66 fps. Chrome on
// Linux cannot use NVIDIA's encoder at all; ffmpeg can (h264_nvenc, in Ubuntu's own ffmpeg, so in Colab's).
//
// The render page (render.html?encoder=mesin) sends: the settings, the mixed audio (32-bit float PCM), then every frame
// as a JPEG, one at a time, then "done". Frames go straight into ffmpeg's input (image2pipe), so nothing piles up.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface Encoder {
  ffmpeg: string;
  codec: 'h264_nvenc' | 'libx264';
}

export interface EncodeParams {
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  audio: { rate: number; channels: number } | null;
}

/** true when this ffmpeg can encode a few frames with `codec` here (NVENC also needs the driver and a GPU). */
export function encoderWorks(ffmpeg: string, codec: Encoder['codec'], timeoutMs = 30_000): Promise<boolean> {
  return new Promise((done) => {
    let p: ChildProcess;
    try {
      p = spawn(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:r=30', '-frames:v', '10', '-c:v', codec, '-f', 'null', '-'], { stdio: 'ignore' });
    } catch {
      return done(false);
    }
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('error', () => (clearTimeout(timer), done(false)));
    p.on('exit', (code) => (clearTimeout(timer), done(code === 0)));
  });
}

/**
 * The encoder to use: NVENC with the system's ffmpeg (or the bundled one) when an NVIDIA GPU is here and it really
 * encodes; otherwise x264 with the bundled ffmpeg; null when neither works.
 */
export async function findEncoder(bundled: string, { nvidia = false, system = null as string | null } = {}): Promise<Encoder | null> {
  if (nvidia) for (const ffmpeg of [...new Set([system, bundled].filter((x): x is string => !!x))]) if (await encoderWorks(ffmpeg, 'h264_nvenc')) return { ffmpeg, codec: 'h264_nvenc' };
  if (await encoderWorks(bundled, 'libx264')) return { ffmpeg: bundled, codec: 'libx264' };
  return null;
}

const int = (v: unknown, min: number, max: number, name: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`Setelan encode tidak sah: ${name}.`);
  return n;
};

/** The settings the render page sends, checked (only plain numbers reach ffmpeg's command line). */
export function encodeParams(x: unknown): EncodeParams {
  const o = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>;
  const width = int(o.lebar, 16, 8192, 'lebar');
  const height = int(o.tinggi, 16, 8192, 'tinggi');
  // H.264 with 4:2:0 colour needs even sizes
  if (width % 2 || height % 2) throw new Error('Setelan encode tidak sah: ukuran harus genap.');
  const a = o.audio && typeof o.audio === 'object' ? (o.audio as Record<string, unknown>) : null;
  return {
    width,
    height,
    fps: int(o.fps, 1, 120, 'fps'),
    bitrate: int(o.bitrate, 100_000, 200_000_000, 'bitrate'),
    audio: a ? { rate: int(a.rate, 8000, 192_000, 'audio.rate'), channels: int(a.kanal, 1, 2, 'audio.kanal') } : null,
  };
}

/**
 * ffmpeg's arguments: JPEG frames on stdin, the audio file (if any), H.264 (+ AAC) into `out` (null: measure only).
 * The JPEGs are full-range BT.601 (JFIF); the video is made limited-range BT.709 and says so, like a normal HD video.
 */
export function encodeArgs(e: Encoder, p: EncodeParams, audioFile: string | null, out: string | null): string[] {
  const b = p.bitrate;
  const video =
    e.codec === 'h264_nvenc'
      ? ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-b:v', String(b), '-maxrate', String(Math.round(b * 1.5)), '-bufsize', String(b * 2)]
      : // superfast: on a small machine x264 shares the CPUs with Chrome's drawing (veryfast left Chrome too little:
        // 1080p 3 -> 4 fps on 2 CPUs); the bitrate keeps the quality
        ['-c:v', 'libx264', '-preset', 'superfast', '-b:v', String(b), '-maxrate', String(Math.round(b * 1.5)), '-bufsize', String(b * 2)];
  const audio = p.audio && audioFile;
  return [
    '-y', '-v', 'error',
    '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(p.fps), '-i', 'pipe:0',
    ...(audio ? ['-f', 'f32le', '-ar', String(p.audio!.rate), '-ac', String(p.audio!.channels), '-i', audioFile] : []),
    '-map', '0:v', ...(audio ? ['-map', '1:a'] : []),
    '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p',
    ...video,
    '-profile:v', 'high', '-g', String(p.fps * 2),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    ...(audio ? ['-c:a', 'aac', '-b:a', '192k'] : []),
    ...(out ? ['-movflags', '+faststart', out] : ['-f', 'null', '-']),
  ];
}

const MAX_FRAME = 64 * 1048576;
const MAX_AUDIO = 2 * 1073741824;

/** One render's encode: settings, then audio, then frames in order, then finish -> the MP4 file. */
export class EncodeSession {
  readonly out: string;
  private params?: EncodeParams;
  private readonly audioFile: string;
  private audioBytes = 0;
  private proc?: ChildProcess;
  private exited?: Promise<number | null>;
  private err = '';
  private queue: Promise<unknown> = Promise.resolve();
  frames = 0;

  constructor(
    private readonly encoder: Encoder,
    dir: string,
    out: string | null = path.join(dir, 'hasil.mp4'),
  ) {
    this.out = out ?? '';
    this.audioFile = path.join(dir, 'audio.f32');
  }

  get codec() {
    return this.encoder.codec;
  }

  start(x: unknown) {
    if (this.params) throw new Error('Encode sudah dimulai.');
    this.params = encodeParams(x);
    if (this.params.audio) fs.writeFileSync(this.audioFile, '');
  }

  /** A piece of the audio (appended); all of it comes before the first frame. */
  addAudio(body: NodeJS.ReadableStream): Promise<void> {
    return this.inOrder(() => {
      if (!this.params?.audio) throw new Error('Encode ini tanpa audio.');
      if (this.proc) throw new Error('Audio harus dikirim sebelum bingkai pertama.');
      const out = fs.createWriteStream(this.audioFile, { flags: 'a' });
      return this.pipe(body, out, MAX_AUDIO - this.audioBytes, (n) => (this.audioBytes += n), () => new Promise<void>((ok) => out.end(ok)));
    });
  }

  /** One JPEG frame, straight into ffmpeg (which starts at the first frame). */
  addFrame(body: NodeJS.ReadableStream): Promise<void> {
    return this.inOrder(async () => {
      if (!this.params) throw new Error('Encode belum dimulai.');
      const proc = this.proc ?? this.spawn();
      await this.pipe(body, proc.stdin!, MAX_FRAME, () => undefined, async () => undefined);
      this.frames++;
    });
  }

  /** All frames sent: ffmpeg finishes the file. Returns its path. */
  finish(): Promise<string> {
    return this.inOrder(async () => {
      if (!this.proc || !this.frames) throw new Error('Tidak ada bingkai untuk di-encode.');
      this.proc.stdin!.end();
      const code = await this.exited;
      if (code !== 0) throw new Error(`ffmpeg berhenti (${code}): ${this.err.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`);
      return this.out;
    });
  }

  kill() {
    this.proc?.kill('SIGKILL');
  }

  private spawn(): ChildProcess {
    const p = spawn(this.encoder.ffmpeg, encodeArgs(this.encoder, this.params!, this.params!.audio ? this.audioFile : null, this.out || null), { stdio: ['pipe', 'ignore', 'pipe'] });
    p.stderr!.on('data', (d) => (this.err = (this.err + d).slice(-4000)));
    // ffmpeg that quits early (bad frame, no GPU) closes its input: writing then fails with EPIPE, reported below
    p.stdin!.on('error', () => undefined);
    this.exited = new Promise((ok) => {
      p.on('error', (e) => ((this.err += String(e.message)), ok(-1)));
      p.on('exit', (code) => ok(code));
    });
    this.proc = p;
    return p;
  }

  /** Copies `body` into `to` with backpressure, at most `max` bytes. */
  private pipe(body: NodeJS.ReadableStream, to: NodeJS.WritableStream, max: number, counted: (n: number) => void, end: () => Promise<void>): Promise<void> {
    return new Promise<void>((ok, fail) => {
      let n = 0;
      let done = false;
      const stop = (e?: Error) => {
        if (done) return;
        done = true;
        body.removeListener('data', onData);
        if (e) {
          (body as { destroy?: () => void }).destroy?.();
          fail(e);
        } else end().then(() => (counted(n), ok()), fail);
      };
      const onData = (d: Buffer) => {
        n += d.length;
        if (n > max) return stop(new Error('Data encode terlalu besar.'));
        if (this.proc && this.proc.exitCode !== null) return stop(new Error(`ffmpeg sudah berhenti: ${this.err.trim().split('\n').slice(-1)[0] ?? ''}`.slice(0, 300)));
        if (!to.write(d)) {
          body.pause();
          to.once('drain', () => body.resume());
        }
      };
      body.on('data', onData);
      body.once('end', () => stop());
      body.once('error', (e: Error) => stop(e));
    });
  }

  /** Requests are handled one after another (a frame must never be interleaved with the next). */
  private inOrder<T>(work: () => T | Promise<T>): Promise<T> {
    const r = this.queue.then(work);
    this.queue = r.catch(() => undefined);
    return r;
  }
}
