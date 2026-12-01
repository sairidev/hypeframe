// The HypeFrame render page is fetched from the web ({web}/render/), not bundled in the npm package: the web and the
// engine always run the same motion engine, and third-party libraries are not redistributed through npm.
// versi.json {versi, utama}: the main files are downloaded when the version changes; other files (fonts, effects,
// stickers) are fetched when Chrome asks for them, then cached per version. At most 2 versions are kept.
// Chrome itself has no internet access (see job.ts).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};
const SAFE_PATH = /^[\w@.+-]+(?:\/[\w@.+-]+)*$/;
const VERSION_ID = /^[0-9a-f]{12}$/;

export type Route = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<boolean>;

export interface RenderPage {
  prepare(): Promise<{ version: string }>;
  route: Route;
  readonly version: string | null;
}

export function createPage({ web, cacheDir }: { web: string; cacheDir: string }): RenderPage {
  const base = `${String(web || '').replace(/\/+$/, '')}/render/`;
  const root = path.join(cacheDir, 'halaman');
  let version: string | null = null;
  const versionDir = () => path.join(root, version as string);
  const pending = new Map<string, Promise<string>>(); // concurrent requests for the same file share one download

  async function download(rel: string): Promise<string> {
    const target = path.join(versionDir(), rel);
    if (fs.existsSync(target)) return target;
    if (!pending.has(rel)) {
      pending.set(
        rel,
        (async () => {
          const r = await fetch(base + rel.split('/').map(encodeURIComponent).join('/'));
          if (!r.ok) throw Object.assign(new Error(`halaman ${rel}: ${r.status}`), { status: r.status });
          const body = Buffer.from(await r.arrayBuffer());
          await fsp.mkdir(path.dirname(target), { recursive: true });
          await fsp.writeFile(`${target}.tmp`, body);
          await fsp.rename(`${target}.tmp`, target);
          return target;
        })().finally(() => pending.delete(rel)),
      );
    }
    return pending.get(rel)!;
  }

  /** Fetch versi.json; a new version downloads the main files and drops old versions (keeps 2). */
  async function prepare() {
    if (!web) throw new Error('Alamat HypeFrame Web belum diatur (--web atau HYPEFRAME_WEB_URL).');
    const r = await fetch(`${base}versi.json`, { cache: 'no-store' });
    if (!r.ok) throw new Error(`Halaman render tidak bisa diambil dari web (${r.status}).`);
    const v = (await r.json()) as { versi?: unknown; utama?: unknown };
    if (!VERSION_ID.test(String(v.versi)) || !Array.isArray(v.utama)) throw new Error('versi.json halaman render tidak sah.');
    const old = version;
    version = String(v.versi);
    for (const f of v.utama) if (typeof f === 'string' && SAFE_PATH.test(f)) await download(f);
    if (old !== version) {
      const all = (await fsp.readdir(root).catch(() => [] as string[])).filter((d) => VERSION_ID.test(d));
      const dated = await Promise.all(all.map(async (d) => ({ d, t: (await fsp.stat(path.join(root, d))).mtimeMs })));
      for (const { d } of dated.sort((a, b) => b.t - a.t).slice(2)) if (d !== version) await fsp.rm(path.join(root, d), { recursive: true, force: true });
    }
    return { version };
  }

  /** Serve GET /render/* from the cache (downloading from the web when missing). true when handled. */
  async function route(_req: IncomingMessage, res: ServerResponse, url: URL) {
    if (!url.pathname.startsWith('/render/')) return false;
    let rel = '';
    try {
      rel = decodeURIComponent(url.pathname.slice('/render/'.length));
    } catch {
      rel = '';
    }
    if (!version || !SAFE_PATH.test(rel) || rel.includes('..')) return res.writeHead(404), res.end(), true;
    try {
      const f = await download(rel);
      res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
      fs.createReadStream(f).pipe(res);
    } catch (e) {
      res.writeHead((e as { status?: number }).status === 404 ? 404 : 502);
      res.end();
    }
    return true;
  }

  return {
    prepare,
    route,
    get version() {
      return version;
    },
  };
}
