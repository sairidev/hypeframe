// Connect this machine to a HypeFrame account (like `gh auth login`): ask the gateway for a code, show the code and a
// link, then wait for the user to press Connect on the web. The device token is never printed.
// The approval link is built here from the web origin plus a code that matches PAIRING_CODE; it is NOT taken from the
// gateway, so a hostile gateway cannot inject commands into the browser opener or control characters into the terminal.
import { PAIRING_CODE } from '../../../protocol/src/index.js';
import { t } from '../ui/locale.js';
import { color } from '../ui/theme.js';

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((ok, fail) => {
    const timer = setTimeout(ok, ms);
    signal?.addEventListener('abort', () => (clearTimeout(timer), fail(new Error('Dibatalkan.'))), { once: true });
  });

/** Valid HypeFrame Web origin (http(s)://host[:port]) or null. */
export function webOrigin(web: string): string | null {
  try {
    const u = new URL(String(web));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password || !/^[A-Za-z0-9.-]+$/.test(u.hostname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

async function post(gateway: string, route: string, body: unknown, signal?: AbortSignal) {
  const r = await fetch(`${gateway}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
  });
  return { status: r.status, body: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

export interface PairOptions {
  gateway: string;
  web: string;
  name: string;
  os: string;
  version: string;
  print: (s: string) => void;
  openBrowser: (url: string) => void;
  interval?: number;
  signal?: AbortSignal;
}

class Fatal extends Error {}

/** -> {token, id, email}. Unreachable gateway: retried. Expired or invalid code: throws. */
export async function pair(o: PairOptions): Promise<{ token: string; id: string; email: string }> {
  const interval = o.interval ?? 2000;
  const origin = webOrigin(o.web);
  if (!origin) throw new Error(t('pair.badWeb'));
  let code = '';
  let secret = '';
  for (;;) {
    try {
      const r = await post(o.gateway, '/mesin/kode', { nama: o.name, os: o.os, versi: o.version }, o.signal);
      if (r.status === 200 && r.body.kode) {
        if (!PAIRING_CODE.test(String(r.body.kode)) || typeof r.body.rahasia !== 'string') throw new Fatal(t('pair.badCode'));
        code = String(r.body.kode);
        secret = r.body.rahasia;
        break;
      }
      o.print(r.status === 429 || r.status === 503 ? t('pair.busy') : t('pair.refused', { status: Number(r.status) }));
    } catch (e) {
      if (e instanceof Fatal || o.signal?.aborted) throw e;
      o.print(t('pair.unreachable'));
    }
    await sleep(Math.max(interval, 5000), o.signal);
  }
  const link = `${origin}/sambung?kode=${code}`;
  o.print(t('pair.open', { link: color.underline(color.brand(link)), code: color.bold(code) }));
  try {
    o.openBrowser(link);
  } catch {
    // no browser: the user opens the link
  }
  for (;;) {
    await sleep(interval, o.signal);
    let r;
    try {
      r = await post(o.gateway, '/mesin/token', { rahasia: secret }, o.signal);
    } catch {
      if (o.signal?.aborted) throw new Error('Dibatalkan.');
      continue;
    }
    if (r.status === 200 && typeof r.body.token === 'string') return { token: r.body.token, id: String(r.body.id || ''), email: String(r.body.email || '') };
    if (r.status === 410) throw new Error(t('pair.expired'));
  }
}
