// Full terminal of an agent from HypeFrame Web (engine 0.9.3, owner's request 2026-12-04: "terminal khusus full dari
// agent masing-masing"). The agent's own terminal program runs on this device in a pseudo terminal and is shown in the
// web tab that opened it (xterm.js there), so everything the agent offers in a terminal works: its own commands,
// settings, models, modes and sign-in. The chat on the web stays as it is; this is the "full" choice next to it.
//   OpenCode: the same program without `acp` (its TUI).          Codex: the Codex CLI (openai/codex, downloaded once
//   from its GitHub release, sha256 checked; or the user's own `codex`).   Antigravity: Google's `agy` CLI (in the
//   Linux mini on Android; on a computer when it is installed).   Local test agents: their launch with HYPEFRAME_TUI=1.
// The agent gets the HypeFrame tools as an MCP server (OpenCode: OPENCODE_CONFIG_CONTENT; Codex: -c mcp_servers...),
// bound to the tab that opened the terminal, like a chat.
//
// Wire (the gateway relays; budgets of its own):
//   web -> engine  command terminal.buka {agentId, projectId, tab, alat, cols, rows} -> {terminal: <id>, nama, ulang, lama}
//                  command terminal.tutup {terminal: <id>}
//                  stream  {t:'tty', id, data | ukuran:[cols, rows] | hidup}   (gateway adds dari = the tab's key)
//   engine -> tab  stream  {t:'tty', ke: <tab key>, id, data | selesai: code}
// One terminal per agent and project. Opening it again (a reload, another tab) takes it over and gets the recent
// output back. A terminal no tab has looked at for 15 minutes is closed.
// Pseudo terminal: Bun's own (openpty on Linux/macOS, ConPTY on Windows) in the standalone program; with Node, util-linux
// `script` on Linux, and always inside the Linux mini on Android. Elsewhere the full terminal is not offered.
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentDir, dataDir, projectDir } from '../config/paths.js';
import { downloadVerified } from '../render/ffmpeg.js';
import { isAndroid, onPath } from '../util/which.js';
import { restoreExecBits } from './execbits.js';
import { untarGz } from './install.js';
import { linuxCommand, shQuote } from './linux.js';
import type { McpServerStdio } from './session.js';
import { agentEnv, type InstalledAgent } from './store.js';

export interface TtyConn {
  tty(ke: string, body: Record<string, unknown>): void;
}
export interface TerminalHost {
  conn: TtyConn;
  agent(id: string): InstalledAgent | undefined;
  /** a HypeFrame tool address bound to the tab, and the MCP server the agent starts for it */
  openRoute(r: { dari: string; tab: string; alat: unknown[]; projectId: string; agentId: string }): { routeId: string; mcp: McpServerStdio };
  moveRoute(routeId: string, dari: string, tab: string, alat?: unknown[]): void;
  dropRoute(routeId: string): void;
  onEvent?(e: { type: 'open' | 'closed'; agent: string; code?: number | null }): void;
}

const MAX_TERMINALS = 4;
/** recent output kept for a tab that opens the terminal again (the answer must stay under the relay's 256 KB) */
const KEEP = 160 * 1024;
/** output per relay message */
const PIECE = 60 * 1024;
/** at most one output message per this many ms, for all terminals together (the gateway allows 50 per second) */
const GAP_MS = 25;
const IDLE_MS = 15 * 60_000;
const MAX_INPUT = 64 * 1024;

type Bunish = { spawn: (cmd: string[], o: Record<string, unknown>) => { pid: number; exited: Promise<number>; kill(sig?: number): void; terminal?: { write(d: string): void; resize(c: number, r: number): void; close(): void } } };
const bun = (): Bunish | null => ((globalThis as { Bun?: Bunish }).Bun?.spawn ? (globalThis as { Bun?: Bunish }).Bun! : null);

/** Can this engine run a pseudo terminal at all (agents in the Linux mini always can, through its `script`)? */
export function ptySupported(): boolean {
  return !!bun() || isAndroid() || (process.platform === 'linux' && !!onPath('script'));
}

/** Antigravity's CLI on this computer (not the Linux mini), or null. */
function agyOnComputer(): string | null {
  const own = onPath('agy');
  if (own) return own;
  const f = path.join(os.homedir(), '.local', 'bin', process.platform === 'win32' ? 'agy.exe' : 'agy');
  return fs.existsSync(f) ? f : null;
}

/** Whether the agent has a terminal program here (Codex: downloaded on first use). */
export function hasTerminal(a: InstalledAgent): boolean {
  if (!ptySupported()) return false;
  if (a.id === 'antigravity-acp') return !!a.launch.linux || !!agyOnComputer();
  return true;
}

// ---------------------------------------------------------------- the Codex CLI

const codexRelease = () => process.env.HYPEFRAME_CODEX_RELEASE || 'https://api.github.com/repos/openai/codex/releases/latest';

function codexTriple(linux: boolean): string {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (linux || isAndroid() || process.platform === 'linux') return `${arch}-unknown-linux-musl`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc.exe`;
  throw new Error(`Codex CLI tidak tersedia untuk ${process.platform}.`);
}

/** Unpack a .tar.gz with the system's tar (streams, little memory; Windows 10+ has one), else in memory. */
async function untar(file: string, to: string) {
  const r = spawnSync('tar', ['-xzf', file, '-C', to], { stdio: 'ignore', windowsHide: true, timeout: 10 * 60_000 });
  if (r.status === 0) return;
  await untarGz(file, to);
}

/** The Codex CLI program: the user's own `codex`, or the official build downloaded once into agen/codex-acp/cli. */
export async function codexCli(linux: boolean, say: (s: string) => void): Promise<string> {
  if (!linux) {
    const own = onPath('codex');
    if (own) return own;
  }
  const triple = codexTriple(linux);
  const base = path.join(agentDir(), 'codex-acp', 'cli');
  const mark = path.join(base, `${triple}.json`);
  try {
    const saved = JSON.parse(fs.readFileSync(mark, 'utf8')) as { cmd?: string };
    if (saved.cmd && fs.existsSync(saved.cmd)) return saved.cmd;
  } catch {
    // not downloaded yet
  }
  const j = (await (await fetch(codexRelease(), { headers: { accept: 'application/vnd.github+json', 'user-agent': 'hypeframe' }, signal: AbortSignal.timeout(20_000) })).json()) as {
    tag_name?: string;
    assets?: { name?: string; browser_download_url?: string; digest?: string; size?: number }[];
  };
  const asset = (j.assets ?? []).find((x) => x.name === `codex-${triple}.tar.gz`);
  const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(String(asset?.digest ?? ''))?.[1]?.toLowerCase();
  const url = String(asset?.browser_download_url ?? '');
  if (!asset || !sha256 || !url) throw new Error('Codex CLI: tidak ada unduhan resmi yang bisa diperiksa untuk perangkat ini.');
  if (!process.env.HYPEFRAME_CODEX_RELEASE && !url.startsWith('https://github.com/')) throw new Error('Codex CLI: alamat unduhan tidak dikenal.');
  const version = String(j.tag_name ?? 'latest').replace(/^rust-v|^v/, '');
  const mb = asset.size ? ` (${Math.round(asset.size / 1048576)} MB)` : '';
  say(`Mengunduh Codex CLI ${version}${mb}, sekali saja...`);
  const dir = path.join(base, `${triple}-${version}`);
  const tmp = `${dir}.tmp`;
  await fsp.rm(tmp, { recursive: true, force: true });
  await fsp.mkdir(tmp, { recursive: true });
  try {
    const file = path.join(tmp, '.unduh.tar.gz');
    await downloadVerified(url, sha256, file, (p) => say(`Codex CLI ${p}%`));
    say('Membuka unduhan...');
    await untar(file, tmp);
    await fsp.rm(file, { force: true });
    const found = fs.readdirSync(tmp).find((n) => /^codex/.test(n) && !/\.(tar\.gz|zip|zst)$/.test(n));
    if (!found) throw new Error('Codex CLI: programnya tidak ada di unduhan.');
    if (process.platform !== 'win32') await fsp.chmod(path.join(tmp, found), 0o755);
    await fsp.rm(dir, { recursive: true, force: true });
    await fsp.rename(tmp, dir);
    const cmd = path.join(dir, found);
    fs.writeFileSync(mark, JSON.stringify({ cmd, version }));
    return cmd;
  } catch (e) {
    await fsp.rm(tmp, { recursive: true, force: true });
    throw e;
  }
}

// ---------------------------------------------------------------- what runs

export interface TuiSpec {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  linux: boolean;
}

const envOf = (m: McpServerStdio | null) => Object.fromEntries((m?.env ?? []).map((e) => [e.name, e.value]));
/** TOML inline table of string values (codex -c). */
const tomlTable = (o: Record<string, string>) => `{${Object.entries(o).map(([k, v]) => `${/^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k)} = ${JSON.stringify(v)}`).join(', ')}}`;
/** Codex CLI arguments that add the HypeFrame MCP server (config overrides, the user's config.toml is not touched). */
export const codexMcpArgs = (mcp: McpServerStdio) => ['-c', `mcp_servers.hypeframe.command=${JSON.stringify(mcp.command)}`, '-c', `mcp_servers.hypeframe.args=${JSON.stringify(mcp.args)}`, '-c', `mcp_servers.hypeframe.env=${tomlTable(envOf(mcp))}`];

/** The agent's terminal program, with the HypeFrame tools wired in where the agent takes them from outside. */
export async function tuiSpec(a: InstalledAgent, mcp: McpServerStdio | null, say: (s: string) => void): Promise<TuiSpec> {
  // the terminal program may be the downloaded one (OpenCode): same repair as agentSpawn (execbits.ts)
  restoreExecBits(a.launch.cmd);
  const linux = !!a.launch.linux;
  const env: Record<string, string> = { ...a.launch.env, ...agentEnv(a.id), TERM: 'xterm-256color', COLORTERM: 'truecolor' };
  const tools = envOf(mcp);
  if (a.id === 'opencode') {
    if (mcp) env.OPENCODE_CONFIG_CONTENT = JSON.stringify({ mcp: { hypeframe: { type: 'local', command: [mcp.command, ...mcp.args], environment: tools, enabled: true } } });
    return { cmd: a.launch.cmd, args: a.launch.args.filter((x) => x !== 'acp'), env, linux };
  }
  if (a.id === 'codex-acp') {
    delete env.BUN_BE_BUN;
    const cmd = await codexCli(linux, say);
    return { cmd, args: mcp ? codexMcpArgs(mcp) : [], env, linux };
  }
  if (a.id === 'antigravity-acp') {
    if (linux) return { cmd: '/root/.local/bin/agy', args: [], env, linux };
    const agy = agyOnComputer();
    if (!agy) throw new Error('Antigravity CLI (agy) belum ada di komputer ini. Pasang dari antigravity.google/cli, lalu buka terminal ini lagi.');
    return { cmd: agy, args: [], env, linux };
  }
  // local agents (tests, development): their own program, told to act as a terminal program
  return { cmd: a.launch.cmd, args: a.launch.args, env: { ...env, ...tools, HYPEFRAME_TUI: '1' }, linux };
}

// ---------------------------------------------------------------- pseudo terminals

interface Pty {
  write(s: string): void;
  resize(cols: number, rows: number): void;
  kill(): void;
}

function killTree(pid: number | undefined) {
  if (!pid) return;
  if (process.platform === 'win32') {
    const k = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    k.on('error', () => undefined);
    return;
  }
  try {
    process.kill(pid, 'SIGTERM');
  } catch {
    // already gone
  }
}

/**
 * `script` keeps a terminal for a program while we only have pipes. Its size: `stty` at the start, and later from a
 * small file a background loop reads (the kernel then tells the program with SIGWINCH).
 */
function scriptInner(spec: TuiSpec, cwd: string, cols: number, rows: number, sizeFile: string) {
  const loop = `(while kill -0 $$ 2>/dev/null; do if [ -s ${shQuote(sizeFile)} ]; then read r c < ${shQuote(sizeFile)}; : > ${shQuote(sizeFile)}; stty rows "$r" cols "$c" < /dev/tty 2>/dev/null; fi; sleep 0.3; done) >/dev/null 2>&1 &`;
  return `cd ${shQuote(cwd)} 2>/dev/null; stty rows ${rows} cols ${cols} 2>/dev/null; ${loop} exec ${[spec.cmd, ...spec.args].map(shQuote).join(' ')}`;
}

function startPty(spec: TuiSpec, cwd: string, cols: number, rows: number, sizeFile: string, onData: (s: string) => void, onExit: (code: number | null) => void): Pty {
  const dec = new TextDecoder();
  const b = bun();
  if (!spec.linux && b) {
    let ended = false;
    const p = b.spawn([spec.cmd, ...spec.args], {
      cwd,
      env: { ...process.env, ...spec.env },
      terminal: { cols, rows, data: (_t: unknown, d: Uint8Array) => onData(dec.decode(d, { stream: true })) },
    });
    p.exited.then(
      (code) => ((ended = true), onExit(code)),
      () => ((ended = true), onExit(null)),
    );
    return {
      write: (s) => !ended && p.terminal?.write(s),
      resize: (c, r) => !ended && p.terminal?.resize(c, r),
      kill: () => {
        killTree(p.pid);
        try {
          p.kill();
          p.terminal?.close();
        } catch {
          // already closed
        }
      },
    };
  }
  let child: ChildProcess;
  const inner = scriptInner(spec, cwd, cols, rows, sizeFile);
  if (spec.linux) {
    const [cmd, args] = linuxCommand('/usr/bin/script', ['-qfec', inner, '/dev/null'], spec.env);
    child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env } });
  } else if (process.platform === 'linux' && onPath('script')) {
    child = spawn('script', ['-qfec', inner, '/dev/null'], { cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...spec.env } });
  } else throw new Error('Terminal penuh butuh mesin dari pemasang HypeFrame (bukan npm) di komputer ini. Jalankan: hypeframe update');
  child.stdout?.on('data', (d: Buffer) => onData(dec.decode(d, { stream: true })));
  child.stderr?.on('data', (d: Buffer) => onData(dec.decode(d, { stream: true })));
  child.stdin?.on('error', () => undefined);
  let ended = false;
  child.on('error', () => ((ended = true), onExit(null)));
  child.on('exit', (code) => ((ended = true), onExit(code)));
  return {
    write: (s) => !ended && child.stdin?.write(s),
    resize: (c, r) => {
      try {
        fs.writeFileSync(sizeFile, `${r} ${c}\n`);
      } catch {
        // the size stays as it was
      }
    },
    kill: () => killTree(child.pid),
  };
}

// ---------------------------------------------------------------- terminals

interface Term {
  id: string;
  agentId: string;
  projectId: string;
  name: string;
  dari: string;
  tab: string;
  routeId: string;
  cols: number;
  rows: number;
  keep: string;
  pend: string;
  timer: NodeJS.Timeout | null;
  seen: number;
  pty: Pty | null;
  ended: boolean;
  sizeFile: string;
}

const clampInt = (v: unknown, lo: number, hi: number, d: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
/** Cut a string at most n long, without splitting a surrogate pair. */
const cutAt = (s: string, n: number) => (s.length <= n ? s.length : /[\uD800-\uDBFF]/.test(s[n - 1]) ? n - 1 : n);

export function createTerminals(h: TerminalHost) {
  const list = new Map<string, Term>();
  let lastSend = 0;
  const str = (c: Record<string, unknown>, k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');

  function flush(t: Term) {
    t.timer = null;
    if (!t.pend) return;
    const wait = lastSend + GAP_MS - Date.now();
    if (wait > 0) return void (t.timer = setTimeout(() => flush(t), wait));
    const n = cutAt(t.pend, PIECE);
    const data = t.pend.slice(0, n);
    t.pend = t.pend.slice(n);
    lastSend = Date.now();
    h.conn.tty(t.dari, { id: t.id, data });
    if (t.pend) t.timer = setTimeout(() => flush(t), GAP_MS);
  }
  function out(t: Term, s: string) {
    if (!s || t.ended) return;
    t.keep = (t.keep + s).slice(-KEEP);
    // a tab that stopped reading must not grow this without end: the oldest unsent output goes first
    t.pend = (t.pend + s).slice(-4 * KEEP);
    if (!t.timer) t.timer = setTimeout(() => flush(t), t.pend.length >= PIECE ? 0 : 12);
  }
  /** A line of our own in the terminal (dim), e.g. a download's progress. */
  const note = (t: Term, s: string) => out(t, `\x1b[2m${s}\x1b[0m\r\n`);

  function end(t: Term, code: number | null) {
    if (t.ended) return;
    t.ended = true;
    if (t.timer) clearTimeout(t.timer);
    // the last output (an error message, a goodbye) goes now, then the end
    while (t.pend) {
      const n = cutAt(t.pend, PIECE);
      h.conn.tty(t.dari, { id: t.id, data: t.pend.slice(0, n) });
      t.pend = t.pend.slice(n);
    }
    h.conn.tty(t.dari, { id: t.id, selesai: code });
    list.delete(t.id);
    h.dropRoute(t.routeId);
    fs.rmSync(t.sizeFile, { force: true });
    h.onEvent?.({ type: 'closed', agent: t.name, code });
  }

  async function launch(t: Term, a: InstalledAgent, mcp: McpServerStdio) {
    try {
      const spec = await tuiSpec(a, mcp, (s) => note(t, s));
      if (t.ended) return;
      t.pty = startPty(spec, projectDir(t.projectId), t.cols, t.rows, t.sizeFile, (s) => out(t, s), (code) => end(t, code));
      h.onEvent?.({ type: 'open', agent: t.name });
    } catch (e) {
      note(t, `${(e as Error).message}`.slice(0, 400));
      end(t, null);
    }
  }

  const work = {
    'terminal.buka': async (c: Record<string, unknown>) => {
      const agentId = str(c, 'agentId');
      const projectId = str(c, 'projectId');
      if (!/^[A-Za-z0-9_-]{1,80}$/.test(projectId)) throw new Error('Buka project dulu.');
      const a = h.agent(agentId);
      if (!a) throw new Error('Agen belum dipasang di mesin ini.');
      if (!ptySupported()) throw new Error('Terminal penuh butuh mesin dari pemasang HypeFrame (bukan npm) di komputer ini. Jalankan: hypeframe update');
      if (!hasTerminal(a)) throw new Error(`${a.name} belum punya program terminal di komputer ini.`);
      const dari = str(c, 'dari');
      const tab = str(c, 'tab');
      const alat = Array.isArray(c.alat) ? c.alat : undefined;
      const cols = clampInt(c.cols, 20, 400, 100);
      const rows = clampInt(c.rows, 5, 200, 30);
      // the same agent and project: taken over by this tab, with the recent output to show
      const old = [...list.values()].find((x) => x.agentId === agentId && x.projectId === projectId && !x.ended);
      if (old) {
        old.dari = dari;
        old.tab = tab;
        old.seen = Date.now();
        h.moveRoute(old.routeId, dari, tab, alat);
        const ulang = old.keep;
        old.pend = '';
        // the program draws its screen again for the new size (two sizes: a same-size resize does nothing)
        if (old.pty) {
          old.pty.resize(cols, Math.max(5, rows - 1));
          setTimeout(() => (old.pty?.resize(cols, rows), (old.cols = cols), (old.rows = rows)), 60);
        }
        // `terminal`, not `id`: the reply's own `id` is the request id the web waits for
        return { terminal: old.id, nama: old.name, ulang, lama: true };
      }
      if (list.size >= MAX_TERMINALS) throw new Error(`Sudah ada ${MAX_TERMINALS} terminal terbuka di mesin ini. Tutup salah satu dulu.`);
      const id = `t${crypto.randomBytes(8).toString('hex')}`;
      const r = h.openRoute({ dari, tab, alat: alat ?? [], projectId, agentId });
      const ttyDir = path.join(dataDir(), 'tty');
      fs.mkdirSync(ttyDir, { recursive: true, mode: 0o700 });
      const t: Term = { id, agentId, projectId, name: a.name, dari, tab, routeId: r.routeId, cols, rows, keep: '', pend: '', timer: null, seen: Date.now(), pty: null, ended: false, sizeFile: path.join(ttyDir, id) };
      list.set(id, t);
      void launch(t, a, r.mcp);
      return { terminal: id, nama: a.name, ulang: '', lama: false };
    },
    // `terminal`, not `id`: on the wire `id` is the command's own request id
    'terminal.tutup': async (c: Record<string, unknown>) => {
      const t = list.get(str(c, 'terminal'));
      if (t) t.pty ? t.pty.kill() : end(t, null);
      return {};
    },
  };

  /** A stream message from a tab: typing, a new size, or "still watching". Only the tab that has the terminal counts. */
  function input(dari: string, m: Record<string, unknown>) {
    const t = list.get(String(m.id ?? ''));
    if (!t || t.ended || t.dari !== dari) return;
    t.seen = Date.now();
    if (typeof m.data === 'string' && m.data && m.data.length <= MAX_INPUT) t.pty?.write(m.data);
    if (Array.isArray(m.ukuran) && m.ukuran.length === 2) {
      const cols = clampInt(m.ukuran[0], 20, 400, t.cols);
      const rows = clampInt(m.ukuran[1], 5, 200, t.rows);
      if (cols !== t.cols || rows !== t.rows) ((t.cols = cols), (t.rows = rows), t.pty?.resize(cols, rows));
    }
  }

  const sweep = setInterval(() => {
    for (const t of list.values()) if (Date.now() - t.seen > IDLE_MS) (note(t, 'Ditutup karena 15 menit tidak dibuka.'), t.pty ? t.pty.kill() : end(t, null));
  }, 60_000);
  sweep.unref();

  return {
    work,
    input,
    count: () => list.size,
    stopAll: () => {
      clearInterval(sweep);
      for (const t of list.values()) t.pty?.kill();
      list.clear();
    },
  };
}
