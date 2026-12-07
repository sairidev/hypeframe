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
import { isAndroid, onPath } from '../util/which.js';
import { prepareLinux, runInLinux } from './linux.js';
import { fetchRegistry, isSupported, platformKey, type AgentId, type BinaryDist, type RegistryAgent } from './registry.js';
import { writeInstalled, type InstalledAgent } from './store.js';

export { agentEnv, readInstalled, removeAgent, saveAgentEnv, type InstalledAgent } from './store.js';

/**
 * Whether a ZIP entry is marked executable. Only ZIPs made on Unix carry permission bits (upper half of the external
 * attributes); Google's Antigravity ZIP marks both its programs executable, and its helper fails with EACCES without.
 */
const zipExecutable = (en: yauzl.Entry) => en.versionMadeBy >> 8 === 3 && ((en.externalFileAttributes >>> 16) & 0o111) !== 0;

/** Unpack a .zip into `to`; no entry may land outside it. Mode bits keep the executable flag, as in untarGz. */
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
          const out = fs.createWriteStream(target, { mode: zipExecutable(en) ? 0o755 : 0o644 });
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

export { onPath };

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

/** Download one official build (refused unless its sha256 matches) into agen/<id>/<version>/ and return its launch. */
async function unpackBinary(id: string, version: string, bin: BinaryDist, progress: (percent: number) => void): Promise<InstalledAgent['launch']> {
  if (!/^[0-9a-f]{64}$/i.test(bin.sha256 || '')) throw new Error(`Agent ${id}: the registry gives no sha256; not installed`);
  const dir = path.join(agentDir(), id, version);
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
    return { cmd: path.join(dir, cmdRel), args: bin.args ?? [], env: bin.env ?? {} };
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** codex-acp's own releases (static Linux musl builds, the ones the HypeFrame app runs on phones). Tests: an override. */
const codexAcpRelease = () => process.env.HYPEFRAME_CODEX_ACP_RELEASE || 'https://api.github.com/repos/zed-industries/codex-acp/releases/latest';
/** The latest codex-acp release for this CPU: download address, sha256 (GitHub's asset digest) and version. */
async function codexAcpBuild(arch: string): Promise<{ url: string; sha256: string; version: string }> {
  const j = (await (await fetch(codexAcpRelease(), { headers: { accept: 'application/vnd.github+json', 'user-agent': 'hypeframe' }, signal: AbortSignal.timeout(20_000) })).json()) as {
    tag_name?: string;
    assets?: { name?: string; browser_download_url?: string; digest?: string }[];
  };
  const triple = arch === 'x64' ? 'x86_64' : 'aarch64';
  const asset = (j.assets ?? []).find((x) => new RegExp(`${triple}-unknown-linux-musl\\.tar\\.gz$`).test(String(x.name)));
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest ?? ''))?.[1];
  const url = String(asset?.browser_download_url ?? '');
  if (!asset || !sha256 || !url) throw new Error('codex-acp: no checked Linux build for this phone');
  if (!process.env.HYPEFRAME_CODEX_ACP_RELEASE && !url.startsWith('https://github.com/')) throw new Error('codex-acp: unexpected download address');
  return { url, sha256: sha256.toLowerCase(), version: String(j.tag_name ?? 'latest').replace(/^v/, '') };
}

const findFile = (dir: string, name: string): string | null => {
  for (const n of fs.readdirSync(dir)) {
    const f = path.join(dir, n);
    const st = fs.lstatSync(f);
    if (st.isFile() && n === name) return f;
    if (st.isDirectory()) {
      const inner = findFile(f, name);
      if (inner) return inner;
    }
  }
  return null;
};

export interface LinuxSteps {
  /** set the Linux mini up (once) */
  prepare(): void;
  /** run a shell script inside it; true on success */
  run(script: string): boolean;
}

/**
 * Android: agents run in the Linux mini (linux.ts). OpenCode and other agents with a registry build use its Linux
 * (glibc) build; Codex uses codex-acp's static Linux release (the npm package needs Linux-only parts that npm on
 * Android leaves out); Antigravity is installed inside with Google's own installer and runs as `agy acp`.
 */
async function installInLinux(a: RegistryAgent, id: string, progress: (percent: number) => void, steps: LinuxSteps, arch: string): Promise<{ launch: InstalledAgent['launch']; version: string }> {
  steps.prepare();
  if (id === 'antigravity-acp') {
    // checked inside: agy can be a link that only resolves there, and the Ubuntu files are not at a fixed place
    // (already there from an earlier try: not downloaded again)
    if (!steps.run('(test -x /root/.local/bin/agy || curl -fsSL https://antigravity.google/cli/install.sh | bash) && test -x /root/.local/bin/agy'))
      throw new Error("Antigravity: Google's installer did not finish in the Linux mini, or agy is not at /root/.local/bin/agy");
    return { launch: { cmd: '/root/.local/bin/agy', args: ['acp'], env: {}, linux: true }, version: a.version };
  }
  if (id === 'codex-acp') {
    const b = await codexAcpBuild(arch);
    const dir = path.join(agentDir(), id, b.version);
    const tmp = `${dir}.tmp`;
    await fsp.rm(tmp, { recursive: true, force: true });
    await fsp.mkdir(tmp, { recursive: true });
    try {
      const file = path.join(tmp, '.download.tar.gz');
      await downloadVerified(b.url, b.sha256, file, progress);
      await untarGz(file, tmp);
      await fsp.rm(file, { force: true });
      const found = findFile(tmp, 'codex-acp');
      if (!found) throw new Error('codex-acp: the program is not in the download');
      const rel = path.relative(tmp, found);
      await fsp.chmod(found, 0o755);
      await fsp.rm(dir, { recursive: true, force: true });
      await fsp.rename(tmp, dir);
      return { launch: { cmd: path.join(dir, rel), args: [], env: {}, linux: true }, version: b.version };
    } catch (e) {
      await fsp.rm(tmp, { recursive: true, force: true });
      throw e;
    }
  }
  const bin = a.distribution.binary?.[`linux-${arch === 'x64' ? 'x86_64' : 'aarch64'}`];
  if (!bin) throw new Error(`Agent ${id} has no Linux build to run on this phone`);
  return { launch: { ...(await unpackBinary(id, a.version, bin, progress)), linux: true }, version: a.version };
}

/**
 * `download`: the official download even when the agent is already on this computer (`agent add --download`).
 * `android` / `linux` / `arch` / `say`: Android handling (default: this device), the Linux mini steps (tests), the CPU,
 * and progress messages (locale keys).
 */
export async function installAgent(
  id: AgentId,
  progress: (percent: number) => void = () => undefined,
  opts: { download?: boolean; android?: boolean; linux?: LinuxSteps; arch?: string; say?: (key: string) => void } = {},
): Promise<InstalledAgent> {
  const a = (await fetchRegistry()).find((x) => x.id === id);
  if (!a) throw new Error(`Agent ${id} is not in the registry`);
  const local = a.distribution.local;
  if (!isSupported(id) && !local) throw new Error(`Agent ${id} is not supported`);
  if (!local && (opts.android ?? isAndroid())) {
    const steps = opts.linux ?? { prepare: () => prepareLinux(opts.say), run: runInLinux };
    const r = await installInLinux(a, id, progress, steps, opts.arch ?? process.arch);
    const installed: InstalledAgent = { id, name: a.name, version: r.version, launch: r.launch };
    writeInstalled(installed);
    return installed;
  }
  let launch: InstalledAgent['launch'];
  const bin = a.distribution.binary?.[platformKey()];
  const own = local || opts.download ? null : ownCopy(a);
  if (local) {
    launch = { cmd: local.cmd, args: local.args ?? [], env: {} };
  } else if (own) {
    // installed by the user before: used as it is, not downloaded a second time (spec §6.8)
    launch = own;
  } else if (bin) {
    launch = await unpackBinary(id, a.version, bin, progress);
  } else if (a.distribution.npx) {
    launch = { ...npxRunner(a.distribution.npx.package, a.distribution.npx.args), env: { ...(a.distribution.npx.env ?? {}) } };
    if (isStandalone()) launch.env.BUN_BE_BUN = '1';
  } else throw new Error(`Agent ${id} has no download for ${platformKey()}`);
  const installed: InstalledAgent = { id, name: a.name, version: a.version, launch, ...(own ? { own: true } : {}) };
  writeInstalled(installed);
  return installed;
}
