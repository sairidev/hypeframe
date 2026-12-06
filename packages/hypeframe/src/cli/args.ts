// Tiny argument parser: `hypeframe [command] [args] [--flag value] [--switch]`.
// 0.1.0 spellings keep working: --nama, --tanpa-browser, `keluar`.

export interface Args {
  command: string | null;
  rest: string[];
  flags: {
    gateway?: string;
    web?: string;
    name?: string;
    gpu?: boolean;
    noBrowser?: boolean;
    language?: string;
    help?: boolean;
    version?: boolean;
    /** `agent add --download`: the official download even when the agent is already on this computer */
    download?: boolean;
    /** `agent add --no-login`: install only; sign in later from HypeFrame Web (Google Colab: no terminal to sign in) */
    noLogin?: boolean;
    /** `--ffmpeg-encode` (experimental): Chrome draws, ffmpeg encodes (NVIDIA NVENC when there is one, else x264) */
    ffmpegEncode?: boolean;
  };
}

const VALUE = new Map([
  ['--gateway', 'gateway'],
  ['--web', 'web'],
  ['--name', 'name'],
  ['--nama', 'name'],
  ['--language', 'language'],
  ['--lang', 'language'],
] as const);
const SWITCH = new Map([
  ['--gpu', 'gpu'],
  ['--no-browser', 'noBrowser'],
  ['--tanpa-browser', 'noBrowser'],
  ['--help', 'help'],
  ['-h', 'help'],
  ['--version', 'version'],
  ['-v', 'version'],
  ['--download', 'download'],
  ['--no-login', 'noLogin'],
  ['--ffmpeg-encode', 'ffmpegEncode'],
] as const);
const ALIAS: Record<string, string> = { keluar: 'logout', masuk: 'login', mulai: 'start', bantuan: 'help' };

export function parseArgs(argv: string[]): Args {
  const out: Args = { command: null, rest: [], flags: {} };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const [flag, inline] = a.startsWith('--') && a.includes('=') ? [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)] : [a, undefined];
    const v = VALUE.get(flag as never);
    if (v) {
      const value = inline ?? argv[i + 1];
      if (inline === undefined) i++;
      if (value !== undefined && value !== '') (out.flags as Record<string, unknown>)[v] = value;
      continue;
    }
    const s = SWITCH.get(flag as never);
    if (s) {
      (out.flags as Record<string, unknown>)[s] = inline === undefined ? true : !/^(0|false|off|no)$/i.test(inline);
      continue;
    }
    if (a === '--no-gpu') {
      out.flags.gpu = false;
      continue;
    }
    if (a === '--no-ffmpeg-encode') {
      out.flags.ffmpegEncode = false;
      continue;
    }
    if (out.command === null && !a.startsWith('-')) out.command = ALIAS[a] ?? a;
    else out.rest.push(a);
  }
  return out;
}
