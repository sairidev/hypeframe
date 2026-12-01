// Data folder: ~/.hypeframe (override with HYPEFRAME_DIR; the 0.1.0 name HYPEFRAME_MESIN_DIR still works).
// File names are the ones engine 0.1.0 already wrote, so upgrading keeps the pairing and finished renders.
//   akun.json     device token (owner-readable only)     settings.json  name, GPU, language, addresses
//   mesin.kunci   one engine per data folder              log/           hypeframe.log
//   cache/        Chrome for Testing, render page          kerja/render/  render jobs and results
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function dataDir(): string {
  const d = process.env.HYPEFRAME_DIR || process.env.HYPEFRAME_MESIN_DIR || path.join(os.homedir(), '.hypeframe');
  fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  return d;
}
const sub = (...p: string[]) => {
  const d = path.join(dataDir(), ...p);
  fs.mkdirSync(d, { recursive: true });
  return d;
};
export const accountFile = () => path.join(dataDir(), 'akun.json');
export const settingsFile = () => path.join(dataDir(), 'settings.json');
export const lockFile = () => path.join(dataDir(), 'mesin.kunci');
export const logDir = () => sub('log');
export const cacheDir = () => sub('cache');
export const renderDir = () => sub('kerja', 'render');
