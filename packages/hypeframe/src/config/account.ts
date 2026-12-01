// The device token saved after pairing. Never printed; the file is owner-readable only.
import fs from 'node:fs';
import { accountFile } from './paths.js';

export interface Account {
  token: string;
  id: string;
  email: string;
  gateway: string;
}

export function readAccount(): Account | null {
  try {
    const a = JSON.parse(fs.readFileSync(accountFile(), 'utf8'));
    return a && typeof a.token === 'string' ? a : null;
  } catch {
    return null;
  }
}

export function saveAccount(a: Account) {
  const f = accountFile();
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(a), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
}

export function deleteAccount() {
  fs.rmSync(accountFile(), { force: true });
}

export function maskEmail(email: string): string {
  const m = String(email || '').match(/^(.)[^@\s]*(@[^\s]+)$/);
  return m ? `${m[1]}***${m[2]}`.replace(/[\u0000-\u001f\u007f]/g, '') : '-';
}
