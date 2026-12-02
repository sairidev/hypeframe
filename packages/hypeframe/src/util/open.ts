// Open a URL or folder with the system handler, without a shell: Windows uses explorer.exe (never cmd, so a crafted
// URL cannot inject commands), macOS `open`, Linux `xdg-open`, Android (Termux) `termux-open-url` / `termux-open`.
// Only URLs that pass `allowed` are opened.
import { spawn } from 'node:child_process';
import { PAIRING_CODE } from '../../../protocol/src/index.js';
import { isAndroid } from './which.js';

/** The pairing approval link built by pairing.ts: <origin>/sambung?kode=XXXX-XXXX. */
export const PAIRING_LINK = new RegExp(`^https?://[A-Za-z0-9.-]+(:\\d+)?/sambung\\?kode=${PAIRING_CODE.source.slice(1, -1)}$`);
/** A bare web origin (Open HypeFrame Web). */
export const WEB_ORIGIN = /^https?:\/\/[A-Za-z0-9.-]+(:\d+)?\/?$/;

/** The program and arguments that open `target` on `platform` ('android' = Termux). `url`: a link, not a folder. */
export function openCommand(target: string, platform: string, url: boolean): [string, string[]] {
  if (platform === 'win32') return ['explorer.exe', [target]];
  if (platform === 'darwin') return ['open', [target]];
  if (platform === 'android') return [url ? 'termux-open-url' : 'termux-open', [target]];
  return ['xdg-open', [target]];
}

function launch(target: string, url: boolean) {
  const [cmd, args] = openCommand(target, isAndroid() ? 'android' : process.platform, url);
  const p = spawn(cmd, args, { stdio: 'ignore', detached: true });
  p.on('error', () => undefined);
  p.unref();
}

export function openUrl(url: string, allowed: RegExp): boolean {
  if (!allowed.test(url)) return false;
  launch(url, true);
  return true;
}

export function openFolder(dir: string) {
  launch(dir, false);
}

/** Android: a link an agent asked to open for its login (from the Linux mini), opened in the phone's browser. */
export function openOnPhone(url: string): boolean {
  if (!/^https?:\/\/[^\s]{1,2000}$/.test(url)) return false;
  launch(url, true);
  return true;
}
