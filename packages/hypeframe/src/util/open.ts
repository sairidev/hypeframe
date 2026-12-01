// Open a URL or folder with the system handler, without a shell: Windows uses explorer.exe (never cmd, so a crafted
// URL cannot inject commands), macOS `open`, Linux `xdg-open`. Only URLs that pass `allowed` are opened.
import { spawn } from 'node:child_process';
import { PAIRING_CODE } from '../../../protocol/src/index.js';

/** The pairing approval link built by pairing.ts: <origin>/sambung?kode=XXXX-XXXX. */
export const PAIRING_LINK = new RegExp(`^https?://[A-Za-z0-9.-]+(:\\d+)?/sambung\\?kode=${PAIRING_CODE.source.slice(1, -1)}$`);
/** A bare web origin (Open HypeFrame Web). */
export const WEB_ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\/?$/;

function launch(target: string) {
  const [cmd, args] = process.platform === 'win32' ? ['explorer.exe', [target]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [target]];
  const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
  p.on('error', () => undefined);
  p.unref();
}

export function openUrl(url: string, allowed: RegExp): boolean {
  if (!allowed.test(url)) return false;
  launch(url);
  return true;
}

export function openFolder(dir: string) {
  launch(dir);
}
