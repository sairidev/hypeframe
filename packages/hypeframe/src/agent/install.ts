// Install an agent from the ACP Registry: the official download for this platform, refused unless its sha256 matches,
// unpacked into ~/.hypeframe/agen/<id>/<version>/. Agents published only as npm packages run through npx (npm
// install of hypeframe, on Node) or through this program acting as Bun (standalone binary, no Node needed).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import { agentDir } from '../config/paths.js';
import { downloadVerified } from '../render/ffmpeg.js';
import { isStandalone } from '../util/runtime.js';
import { fetchRegistry, isSupported, platformKey, type AgentId, type RegistryAgent } from './registry.js';
import { writeInstalled, type InstalledAgent } from './store.js';

export { agentEnv, readInstalled, removeAgent, saveAgentEnv, type InstalledAgent } from './store.js';

function unzip(file: string, to: string) {
  return new Promise<void>((ok, fail) => {
    yauzl.open(file, { lazyEntries: true }, (e, zip) => {
      if (e || !zip) return fail(e ?? new Error('zip'));
      zip.on('entry', (en: yauzl.Entry) => {
        const target = path.join(to, en.fileName);
        if (!target.startsWith(to + path.sep)) return fail(new Error('archive path outside the agent folder'));
        if (en.fileName.endsWith('/')) return fs.mkdirSync(target, { recursive: true }), zip.readEntry();
        fs.mkdirSync(path.dirname(target), { recursive: true });
        zip.openReadStream(en, (e2, s) => {
          if (e2 || !s) return fail(e2 ?? new Error('zip'));
          const out = fs.createWriteStream(target);
          s.pipe(out);
          out.on('finish', () => zip.readEntry());
          out.on('error', fail);
        });
      });
      zip.on('end', () => ok());
      zip.on('error', fail);
      zip.readEntry();
    });
  });
}

/**
 * Unpack a .tar.gz (ustar, with PAX and GNU long names) into `to`. Regular files and directories only: links and
 * devices are skipped, and no entry may land outside `to`. Mode bits keep the executable flag.
 */
export async function untarGz(file: string, to: string): Promise<void> {
  const { gunzipSync } = await import('node:zlib');
  const data = gunzipSync(await fsp.readFile(file));
  const root = path.resolve(to);
  const str = (b: Buffer) => b.toString('utf8').replace(/\0[\s\S]*$/, '');
  const octal = (b: Buffer) => Number.parseInt(str(b).trim() || '0', 8) || 0;
  let off = 0;
  let longName: string | null = null;
  while (off + 512 <= data.length) {
    const h = data.subarray(off, off + 512);
    if (h.every((x) => x === 0)) break;
    const size = octal(h.subarray(124, 136));
    const type = String.fromCharCode(h[156] || 48);
    const body = data.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    const prefix = str(h.subarray(345, 500));
    let name = longName ?? (prefix ? `${prefix}/${str(h.subarray(0, 100))}` : str(h.subarray(0, 100)));
    longName = null;
    if (type === 'x') {
      const m = body.toString('utf8').match(/(?:^|\n)\d+ path=([^\n]*)\n/);
      if (m) longName = m[1];
      continue;
    }
    if (type === 'L') {
      longName = str(body);
      continue;
    }
    if (type === 'g') continue;
    name = name.replace(/^\.\//, '');
    if (!name) continue;
    const target = path.resolve(root, name);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('archive path outside the agent folder');
    if (type === '5') {
      await fsp.mkdir(target, { recursive: true });
      continue;
    }
    if (type !== '0' && type !== '7') continue; // links, devices, fifos: not needed to run an agent
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, body, { mode: octal(h.subarray(100, 108)) & 0o111 ? 0o755 : 0o644 });
  }
}

/** npx through Node's own npm (no shell, so it also works on Windows), or this binary as Bun. */
function npxRunner(pkg: string, extra: string[] = []): InstalledAgent['launch'] {
  if (isStandalone()) return { cmd: process.execPath, args: ['x', pkg, ...extra], env: { BUN_BE_BUN: '1' } };
  const npxCli = path.join(path.dirname(process.execPath), process.platform === 'win32' ? '' : '..', process.platform === 'win32' ? 'node_modules' : 'lib/node_modules', 'npm', 'bin', 'npx-cli.js');
  if (!fs.existsSync(npxCli)) throw new Error('npx was not found next to Node.js');
  return { cmd: process.execPath, args: [npxCli, '-y', pkg, ...extra], env: {} };
}

/**
 * A program on PATH, or null. Windows: only .exe (an npm .cmd shim cannot be started without a shell, which HypeFrame
 * never uses); elsewhere: an executable file.
 */
export function onPath(name: string): string | null {
  if (!/^[\w.@+-]{1,80}$/.test(name)) return null;
  const file = process.platform === 'win32' ? (/\.exe$/i.test(name) ? name : `${name}.exe`) : name;
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const f = path.join(dir, file);
    try {
      const st = fs.statSync(f);
      if (st.isFile() && (process.platform === 'win32' || st.mode & 0o111)) return f;
    } catch {
      // not in this folder
    }
  }
  return null;
}

/** The agent as the user installed it before (same program name as the official download, on PATH), or null. */
function ownCopy(a: RegistryAgent): InstalledAgent['launch'] | null {
  const bin = a.distribution.binary?.[platformKey()];
  if (bin) {
    const cmd = onPath(path.basename(bin.cmd).replace(/\.exe$/i, ''));
    return cmd ? { cmd, args: bin.args ?? [], env: bin.env ?? {} } : null;
  }
  const npx = a.distribution.npx;
  if (npx) {
    // "@scope/name@1.2.3" -> "name": the program npm puts on PATH for these agents
    const name = npx.package.replace(/(?!^)@[^@/]*$/, '').split('/').pop() ?? '';
    const cmd = onPath(name);
    return cmd ? { cmd, args: npx.args ?? [], env: npx.env ?? {} } : null;
  }
  return null;
}

/** `download`: the official download even when the agent is already on this computer (`agent add --download`). */
export async function installAgent(id: AgentId, progress: (percent: number) => void = () => undefined, opts: { download?: boolean } = {}): Promise<InstalledAgent> {
  const a = (await fetchRegistry()).find((x) => x.id === id);
  if (!a) throw new Error(`Agent ${id} is not in the registry`);
  const local = a.distribution.local;
  if (!isSupported(id) && !local) throw new Error(`Agent ${id} is not supported`);
  let launch: InstalledAgent['launch'];
  const bin = a.distribution.binary?.[platformKey()];
  const own = local || opts.download ? null : ownCopy(a);
  if (local) {
    launch = { cmd: local.cmd, args: local.args ?? [], env: {} };
  } else if (own) {
    // installed by the user before: used as it is, not downloaded a second time (spec §6.8)
    launch = own;
  } else if (bin) {
    if (!/^[0-9a-f]{64}$/i.test(bin.sha256 || '')) throw new Error(`Agent ${id}: the registry gives no sha256; not installed`);
    const dir = path.join(agentDir(), id, a.version);
    const tmp = `${dir}.tmp`;
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.mkdir(tmp, { recursive: true });
    try {
      const name = path.basename(new URL(bin.archive).pathname);
      const cmdRel = bin.cmd.replace(/^\.\//, '');
      if (/\.zip$/i.test(name)) {
        const file = path.join(tmp, '.download.zip');
        await downloadVerified(bin.archive, bin.sha256.toLowerCase(), file, progress);
        await unzip(file, tmp);
        await fsp.rm(file, { force: true });
      } else if (/\.(tar\.gz|tgz)$/i.test(name)) {
        const file = path.join(tmp, '.download.tar.gz');
        await downloadVerified(bin.archive, bin.sha256.toLowerCase(), file, progress);
        await untarGz(file, tmp);
        await fsp.rm(file, { force: true });
      } else if (/\.gz$/i.test(name)) {
        await downloadVerified(bin.archive, bin.sha256.toLowerCase(), path.join(tmp, cmdRel), progress, true);
      } else throw new Error(`Agent ${id}: unsupported archive ${name}`);
      const cmd = path.join(tmp, cmdRel);
      if (!fs.existsSync(cmd)) throw new Error(`Agent ${id}: ${bin.cmd} is not in the download`);
      if (process.platform !== 'win32') await fsp.chmod(cmd, 0o755);
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.rename(tmp, dir);
      launch = { cmd: path.join(dir, cmdRel), args: bin.args ?? [], env: bin.env ?? {} };
    } catch (e) {
      await fsp.rm(tmp, { recursive: true, force: true });
      throw e;
    }
  } else if (a.distribution.npx) {
    launch = { ...npxRunner(a.distribution.npx.package, a.distribution.npx.args), env: { ...(a.distribution.npx.env ?? {}) } };
    if (isStandalone()) launch.env.BUN_BE_BUN = '1';
  } else throw new Error(`Agent ${id} has no download for ${platformKey()}`);
  const installed: InstalledAgent = { id, name: a.name, version: a.version, launch, ...(own ? { own: true } : {}) };
  writeInstalled(installed);
  return installed;
}
