// Colors. Brand teal and AI violet come from the HypeFrame palette (ink #0D111C, teal #3DD6C3, violet #B49CFF).
// Truecolor when the terminal supports it, the closest 16-color fallback otherwise, plain text with NO_COLOR or when
// output is not a terminal (picocolors decides that part).
import picocolors from 'picocolors';

// picocolors alone always colors on Windows, even into a pipe or a file; colors here need a terminal (or FORCE_COLOR).
const env = process.env;
const enabled = !('NO_COLOR' in env) && env.TERM !== 'dumb' && ('FORCE_COLOR' in env ? env.FORCE_COLOR !== '0' : !!process.stdout.isTTY);
const pc = picocolors.createColors(enabled);

const truecolor =
  enabled && (/truecolor|24bit/i.test(env.COLORTERM ?? '') || !!env.WT_SESSION || env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'iTerm.app');

function hex(color: string, fallback: (s: string) => string) {
  if (!truecolor) return fallback;
  const n = Number.parseInt(color.slice(1), 16);
  const open = `\x1b[38;2;${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}m`;
  return (s: string) => `${open}${s}\x1b[39m`;
}

export const color = {
  brand: hex('#3DD6C3', pc.cyan),
  ai: hex('#B49CFF', pc.magenta),
  ok: hex('#4ADE80', pc.green),
  warn: hex('#FACC15', pc.yellow),
  error: hex('#F87171', pc.red),
  info: hex('#7DD3FC', pc.blue),
  muted: pc.dim,
  bold: pc.bold,
  underline: pc.underline,
};

export const icon = {
  info: '●',
  ok: '✔',
  warn: '▲',
  error: '✖',
  detail: '↳',
  dot: '·',
};

/** Strip ANSI codes (for the log file and width calculations). */
export const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');
