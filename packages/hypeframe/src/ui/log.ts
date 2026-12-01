// Colored log lines for the terminal plus a plain copy in ~/.hypeframe/log/hypeframe.log (used by `hypeframe report`).
//   16:03:21  ● Connecting to HypeFrame...
//   16:03:22  ✔ Engine ready
// Secrets never reach either output: device/session/npm/GitHub tokens are masked before printing.
import fs from 'node:fs';
import path from 'node:path';
import { logDir } from '../config/paths.js';
import { color, icon, plain } from './theme.js';

export type Level = 'info' | 'ok' | 'warn' | 'error' | 'detail';

const SECRET = /\b(hfm_[A-Za-z0-9_-]{20,}|hms_[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|v1\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,})\b/g;
export const mask = (s: string) => s.replace(SECRET, (m) => `${m.slice(0, 4)}…`);

const MAX_FILE = 1024 * 1024;
let fileReady = false;
function toFile(line: string) {
  try {
    const f = path.join(logDir(), 'hypeframe.log');
    if (!fileReady) {
      fileReady = true;
      if (fs.existsSync(f) && fs.statSync(f).size > MAX_FILE) fs.renameSync(f, `${f}.1`);
    }
    fs.appendFileSync(f, `${new Date().toISOString()} ${line}\n`, { mode: 0o600 });
  } catch {
    // logging must never break the engine
  }
}

const time = () => new Date().toTimeString().slice(0, 8);
const paint: Record<Level, (s: string) => string> = { info: color.info, ok: color.ok, warn: color.warn, error: color.error, detail: color.muted };

/** Set by `start --quiet` and tests. */
export let silent = false;
export const setSilent = (v: boolean) => void (silent = v);

export function write(level: Level, message: string) {
  const text = mask(message);
  toFile(`${level.toUpperCase().padEnd(5)} ${plain(text)}`);
  if (silent) return;
  const out = level === 'error' ? process.stderr : process.stdout;
  const body = level === 'detail' ? color.muted(text) : level === 'error' ? color.error(text) : text;
  out.write(`${color.muted(time())}  ${paint[level](icon[level])} ${body}\n`);
}

export const log = {
  info: (m: string) => write('info', m),
  ok: (m: string) => write('ok', m),
  warn: (m: string) => write('warn', m),
  error: (m: string) => write('error', m),
  detail: (m: string) => write('detail', m),
};
