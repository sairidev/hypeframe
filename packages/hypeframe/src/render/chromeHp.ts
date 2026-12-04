// Chrome on this phone for renders (Android, the second way; the first is the HypeFrame Web tab itself). Termux's adb
// (pkg android-tools) connects to the phone itself over Wireless debugging, forwards Chrome's DevTools socket
// (localabstract:chrome_devtools_remote, only open to adb) to a 127.0.0.1 port, and the engine drives that Chrome with
// puppeteer.connect: the phone's real Chrome, with its GPU, instead of a Linux Chromium under proot.
//   once: Developer options > USB debugging + Wireless debugging > "Pair device with pairing code" (split screen with
//         Termux: the code disappears when Settings leaves the screen) -> adb pair 127.0.0.1:<pairing port> <code>
//   then: adb connect 127.0.0.1:<port> (the port changes every time Wireless debugging is turned on: found again with
//         adb mdns services, else asked) -> adb forward tcp:0 localabstract:chrome_devtools_remote
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import { onPath } from '../util/which.js';

/** Runs adb with arguments; code -1 = could not run (not installed, timed out). */
export type Adb = (args: string[], timeoutMs?: number) => { code: number; out: string };

export const runAdb: Adb = (args, timeoutMs = 20_000) => {
  const r = spawnSync('adb', args, { encoding: 'utf8', timeout: timeoutMs, windowsHide: true });
  return { code: r.error ? -1 : (r.status ?? -1), out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
};

export const adbInstalled = () => !!onPath('adb');

/** Why the phone's Chrome cannot be used yet; `step` says what the user does about it (see the guide). */
export class ChromeHpError extends Error {
  constructor(
    message: string,
    readonly step: 'adb' | 'pair' | 'connect' | 'chrome',
  ) {
    super(message);
  }
}

const PORT = (s: string) => {
  const n = Number(s);
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : null;
};

/** `adb mdns services`: the Wireless debugging ports this phone announces (connect = the one for adb connect). */
export function parseMdns(out: string): { connect: number[]; pairing: number[] } {
  const r = { connect: [] as number[], pairing: [] as number[] };
  for (const line of out.split('\n')) {
    const port = PORT(/:(\d{2,5})\s*$/.exec(line.trim())?.[1] ?? '');
    if (!port) continue;
    if (line.includes('_adb-tls-connect._tcp')) r.connect.push(port);
    else if (line.includes('_adb-tls-pairing._tcp')) r.pairing.push(port);
  }
  return r;
}

/** `adb devices`: the serial of this phone over Wireless debugging (127.0.0.1:<port> first), connected and allowed. */
export function connectedSerial(adb: Adb = runAdb): string | null {
  const lines = adb(['devices'], 10_000)
    .out.split('\n')
    .map((l) => l.trim().split(/\s+/))
    .filter((x) => x.length >= 2 && x[1] === 'device');
  return (lines.find((x) => x[0].startsWith('127.0.0.1:')) ?? lines[0])?.[0] ?? null;
}

/** Pair once with the code from "Pair device with pairing code". */
export function pairPhone(port: number, code: string, adb: Adb = runAdb): { ok: boolean; out: string } {
  if (!PORT(String(port)) || !/^\d{6}$/.test(code)) return { ok: false, out: 'port / kode' };
  const r = adb(['pair', `127.0.0.1:${port}`, code], 30_000);
  return { ok: r.code === 0 && /success/i.test(r.out), out: r.out };
}

/** adb connect to this phone on `port`; true when connected (or already). */
export function connectPhone(port: number, adb: Adb = runAdb): boolean {
  if (!PORT(String(port))) return false;
  const r = adb(['connect', `127.0.0.1:${port}`], 15_000);
  return r.code === 0 && /connected to/i.test(r.out) && !/fail|unable|refused|cannot/i.test(r.out);
}

/**
 * Connected to this phone over Wireless debugging: already, on the port that worked last, or on a port the phone
 * announces (mDNS). The port that works is handed to `remember`. null: not connected (Wireless debugging is off, or a
 * new port the phone does not announce: the user types it).
 */
export function ensureConnected(o: { adb?: Adb; lastPort?: number; remember?: (port: number) => void } = {}): string | null {
  const adb = o.adb ?? runAdb;
  const now = connectedSerial(adb);
  if (now) return now;
  const tried = new Set<number>();
  const attempt = (port: number) => {
    if (tried.has(port)) return null;
    tried.add(port);
    if (!connectPhone(port, adb)) return null;
    o.remember?.(port);
    return connectedSerial(adb);
  };
  if (o.lastPort) {
    const s = attempt(o.lastPort);
    if (s) return s;
  }
  for (const port of parseMdns(adb(['mdns', 'services'], 10_000).out).connect) {
    const s = attempt(port);
    if (s) return s;
  }
  return null;
}

function getJson(url: string, timeoutMs: number): Promise<Record<string, unknown> | null> {
  return new Promise((done) => {
    const req = http.get(url, { timeout: timeoutMs }, (res) => {
      let s = '';
      res.on('data', (d) => (s += d));
      res.on('end', () => {
        try {
          done(res.statusCode === 200 ? (JSON.parse(s) as Record<string, unknown>) : null);
        } catch {
          done(null);
        }
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => done(null));
  });
}

/** Chrome's DevTools on `base` (http://127.0.0.1:<port>): its browser WebSocket and version, or null when it is not up. */
export async function devtoolsAt(base: string, timeoutMs = 3000): Promise<{ endpoint: string; version: string } | null> {
  const j = await getJson(`${base}/json/version`, timeoutMs);
  if (!j) return null;
  const version = String(j.Browser ?? '').replace(/^[^/]*\//, '') || '?';
  // Chrome on Android may leave the browser endpoint out (or name another host): the browser target is /devtools/browser
  const given = typeof j.webSocketDebuggerUrl === 'string' ? j.webSocketDebuggerUrl : '';
  const endpoint = given.startsWith('ws://127.0.0.1:') ? given : `${base.replace(/^http/, 'ws')}/devtools/browser`;
  return { endpoint, version };
}

const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/**
 * The phone's Chrome, ready to be driven: connected over Wireless debugging, its DevTools forwarded to 127.0.0.1,
 * Chrome started when it was not running. Throws ChromeHpError saying which step is missing.
 */
export async function chromeHp(o: { adb?: Adb; lastPort?: number; remember?: (port: number) => void; installed?: () => boolean; waitMs?: number } = {}): Promise<{ endpoint: string; version: string; serial: string }> {
  const adb = o.adb ?? runAdb;
  if (!(o.installed ?? adbInstalled)()) throw new ChromeHpError('Chrome HP butuh adb, belum terpasang (pkg install android-tools).', 'adb');
  const serial = ensureConnected({ adb, lastPort: o.lastPort, remember: o.remember });
  if (!serial) throw new ChromeHpError('Chrome HP belum tersambung: Wireless debugging mati, belum dipasangkan, atau portnya berganti.', 'connect');
  // one forward per phone, reused by every render (adb forward --list: "<serial> tcp:<port> localabstract:...")
  const listed = adb(['forward', '--list'], 10_000)
    .out.split('\n')
    .map((l) => l.trim().split(/\s+/))
    .find((x) => x[0] === serial && x[2] === 'localabstract:chrome_devtools_remote');
  let port = PORT(listed?.[1]?.replace(/^tcp:/, '') ?? '');
  if (!port) {
    const f = adb(['-s', serial, 'forward', 'tcp:0', 'localabstract:chrome_devtools_remote'], 10_000);
    port = PORT(f.out.split('\n').map((l) => l.trim()).find((l) => /^\d+$/.test(l)) ?? '');
    if (f.code !== 0 || !port) throw new ChromeHpError(`adb forward gagal: ${f.out.slice(0, 160)}`, 'connect');
  }
  const base = `http://127.0.0.1:${port}`;
  let dt = await devtoolsAt(base);
  if (!dt) {
    // Chrome opens its DevTools socket only while it runs: start it (a blank tab), then wait for the socket
    adb(['-s', serial, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW', '-d', 'about:blank', 'com.android.chrome'], 15_000);
    for (const end = Date.now() + (o.waitMs ?? 15_000); !dt && Date.now() < end; ) {
      await sleep(700);
      dt = await devtoolsAt(base);
    }
  }
  if (!dt) throw new ChromeHpError('Chrome HP tidak membuka sambungan DevTools. Pastikan Chrome terpasang dan "USB debugging" juga menyala.', 'chrome');
  return { ...dt, serial };
}
