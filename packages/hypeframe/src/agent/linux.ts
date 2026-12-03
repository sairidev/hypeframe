// Linux mini on Android (Termux). The agents ship Linux programs built for glibc, which Android cannot start (Termux
// builds against Android's own C library). They run inside Ubuntu under proot (Termux's `proot-distro`), the way the
// HypeFrame app runs them on phones. The HypeFrame data folder is bound at the same path inside, so project folders,
// downloads and the HypeFrame tool bridge keep their paths on both sides; the network is shared, so 127.0.0.1 is the
// engine. Inside there is no Node: the tool bridge is a small bash + curl script, and a link an agent opens for its
// login (xdg-open / BROWSER) is written to a file the engine watches and opens in the phone's browser.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../config/paths.js';
import { onPath } from '../util/which.js';

export const DISTRO = 'ubuntu';
export function linuxDir(): string {
  const d = path.join(dataDir(), 'linux');
  fs.mkdirSync(path.join(d, 'bin'), { recursive: true });
  return d;
}
const readyFile = () => path.join(linuxDir(), 'siap');
/** Links agents ask to open (one per line), opened in the phone's browser by watchOpenRequests(). */
export const openFile = () => path.join(linuxDir(), 'buka-url');
/** The HypeFrame tool bridge inside the Linux mini (stdio MCP <-> the engine's local HTTP route). */
export const bridgeScript = () => path.join(linuxDir(), 'bin', 'hf-mcp-bridge');

/**
 * Everything is in place: proot-distro and the setup done once (our own mark). Where proot-distro keeps the Ubuntu
 * files differs between its versions, so nothing here looks there: what is inside is checked from inside.
 */
export function linuxReady(): boolean {
  return !!onPath('proot-distro') && fs.existsSync(readyFile());
}

/** A word for bash, single-quoted. */
export const shQuote = (s: string) => `'${String(s).replace(/'/g, `'\\''`)}'`;
const VAR = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The command that runs `cmd args` inside the Linux mini with `env`: proot-distro login <distro> --shared-tmp
 * --bind <data>:<data> -- /bin/bash <script>. The command and its variables (keys the user saved) are written to a
 * small script in <data>/linux/jalan (owner-only) instead of being passed as arguments: proot-distro starts commands
 * with a clean environment through a login shell, and how it joins arguments differs between its versions; a script
 * path has no spaces or quotes to lose.
 */
export function linuxCommand(cmd: string, args: string[], env: Record<string, string> = {}, distro: string = DISTRO): [string, string[]] {
  const hf = dataDir();
  const bin = path.join(linuxDir(), 'bin');
  const vars: Record<string, string> = {
    HOME: '/root',
    LANG: 'C.UTF-8',
    // without a display Antigravity does not offer "Sign in with Google"; the browser is the phone's (see xdg-open)
    DISPLAY: ':0',
    BROWSER: path.join(bin, 'xdg-open'),
    PATH: `${bin}:/root/.local/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
    ...env,
  };
  const script = [
    '#!/bin/bash',
    '# HypeFrame: one command in the Linux mini (written by the engine)',
    ...Object.entries(vars)
      .filter(([k]) => VAR.test(k))
      .map(([k, v]) => `export ${k}=${shQuote(v)}`),
    `exec ${[cmd, ...args].map(shQuote).join(' ')}`,
    '',
  ].join('\n');
  const dir = path.join(linuxDir(), 'jalan');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${crypto.createHash('sha256').update(script).digest('hex').slice(0, 24)}.sh`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, script, { mode: 0o600 });
  return ['proot-distro', ['login', distro, '--shared-tmp', '--bind', `${hf}:${hf}`, '--', '/bin/bash', file]];
}

// ---- Chromium for renders when Termux's own chromium package is not there (e.g. the Google Play build of Termux).
// Debian's chromium in a "debian" container: Ubuntu ships chromium only as a snap, which cannot run under proot.
export const CHROMIUM_DISTRO = 'debian';
const chromiumReadyFile = () => path.join(linuxDir(), 'chromium-siap');
/** The program the engine starts as Chrome: it hands the arguments to Debian's chromium in the Linux mini. */
export const chromiumWrapper = () => (writeChromiumWrapper(), path.join(linuxDir(), 'bin', 'chromium-mini'));
/** Debian's chromium was set up (hypeframe chromium). */
export const linuxChromiumReady = () => fs.existsSync(chromiumReadyFile());

/**
 * The wrapper (Termux side) writes Chrome's arguments to a file, NUL-separated, and starts the inner script in the
 * Debian container, which reads them back and starts chromium: proot-distro wraps commands in a login shell, which
 * would split arguments like --host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1.
 */
function writeChromiumWrapper() {
  const hf = dataDir();
  const dir = linuxDir();
  const shell = process.env.PREFIX ? `${process.env.PREFIX}/bin/sh` : '/bin/sh';
  const inner = path.join(dir, 'bin', 'chromium-dalam');
  const outer = `#!${shell}
# HypeFrame: Chromium in the Linux mini (Debian) for renders. Arguments go through a file (see linux.ts).
f="${path.join(dir, 'jalan')}/chromium-$$.args"
mkdir -p "${path.join(dir, 'jalan')}"
: > "$f"
for a in "$@"; do printf '%s\\0' "$a" >> "$f"; done
exec proot-distro login ${CHROMIUM_DISTRO} --shared-tmp --bind "${hf}:${hf}" -- /bin/bash "${inner}" "$f"
`;
  const innerScript = `#!/bin/bash
# HypeFrame: start Debian's chromium with the arguments the engine passed (one per NUL in the file)
args=()
while IFS= read -r -d '' a; do args+=("$a"); done < "$1"
rm -f "$1"
exec "\${HF_CHROMIUM:-/usr/bin/chromium}" --no-sandbox --disable-dev-shm-usage "\${args[@]}"
`;
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', 'chromium-mini'), outer, { mode: 0o755 });
  fs.writeFileSync(inner, innerScript, { mode: 0o755 });
}

/**
 * Set Debian's chromium up once: proot-distro (pkg), a "debian" container (unless it is there: checked by running a
 * command in it), then apt install chromium and fonts. `say` gets locale keys; `run` runs a command (tests).
 */
export function prepareLinuxChromium(say: (key: string) => void = () => undefined, run: (cmd: string, args: string[]) => boolean = runShown) {
  writeChromiumWrapper();
  if (linuxChromiumReady()) return;
  say('chromium.preparing');
  if (!onPath('proot-distro')) {
    say('linux.pkg');
    if (!run('pkg', ['install', '-y', 'proot-distro'])) throw new Error('pkg install proot-distro');
  }
  const exists = () => run(...linuxCommand('/bin/true', [], {}, CHROMIUM_DISTRO));
  if (!exists()) {
    say('chromium.distro');
    if (!run('proot-distro', ['install', CHROMIUM_DISTRO]) && !exists()) throw new Error(`proot-distro install ${CHROMIUM_DISTRO}`);
  }
  say('chromium.apt');
  if (!run(...linuxCommand('/bin/sh', ['-c', 'apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q chromium fonts-noto-core fonts-noto-color-emoji'], {}, CHROMIUM_DISTRO)))
    throw new Error('apt-get install chromium');
  fs.writeFileSync(chromiumReadyFile(), `${CHROMIUM_DISTRO}\n`);
  say('chromium.ready');
}

/** The bash bridge: one JSON-RPC message per line in, POSTed to HF_MCP_URL with HF_MCP_KUNCI; answers out. */
export const BRIDGE_SH = `#!/bin/bash
# HypeFrame tools for an agent in the Linux mini: stdio MCP <-> the engine on 127.0.0.1 (HF_MCP_URL, HF_MCP_KUNCI)
while IFS= read -r line || [ -n "$line" ]; do
  [ -z "$line" ] && continue
  out=$(printf '%s' "$line" | curl -sS --max-time 600 -X POST -H "authorization: Bearer $HF_MCP_KUNCI" -H 'content-type: application/json' --data-binary @- "$HF_MCP_URL" 2>/dev/null)
  if [ $? -ne 0 ]; then
    id=$(printf '%s' "$line" | sed -nE 's/.*"id"[[:space:]]*:[[:space:]]*("[^"]*"|[0-9]+).*/\\1/p')
    [ -n "$id" ] && printf '{"jsonrpc":"2.0","id":%s,"error":{"code":-32000,"message":"The HypeFrame engine is not running on this phone."}}\\n' "$id"
    continue
  fi
  [ -n "$out" ] && printf '%s\\n' "$out"
done
`;

/** Small programs in <data>/linux/bin: xdg-open (and its usual other names) and the tool bridge. */
export function writeHelpers() {
  const bin = path.join(linuxDir(), 'bin');
  // HF_TANPA_BUKA: a login started from HypeFrame Web hands the link to the web, not to this phone's browser
  const open = `#!/bin/sh\n# HypeFrame: open a link in the phone's browser (the engine watches this file)\n[ -n "$1" ] || exit 0\n[ -n "$HF_TANPA_BUKA" ] && exit 0\nprintf '%s\\n' "$1" >> "${openFile()}"\n`;
  fs.writeFileSync(path.join(bin, 'xdg-open'), open, { mode: 0o755 });
  for (const n of ['x-www-browser', 'www-browser', 'sensible-browser']) fs.writeFileSync(path.join(bin, n), open, { mode: 0o755 });
  fs.writeFileSync(bridgeScript(), BRIDGE_SH, { mode: 0o755 });
}

const runShown = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, DEBIAN_FRONTEND: 'noninteractive' } }).status === 0;

/**
 * Set the Linux mini up once: proot-distro (pkg), Ubuntu (proot-distro install, unless a container of that name is
 * already there: checked by running a command in it), then certificates and curl inside. `say` gets locale keys for
 * the steps; `run` runs a command and says whether it worked (tests). Throws with the step that failed.
 */
export function prepareLinux(say: (key: string) => void = () => undefined, run: (cmd: string, args: string[]) => boolean = runShown) {
  writeHelpers();
  if (linuxReady()) return;
  say('linux.preparing');
  if (!onPath('proot-distro')) {
    say('linux.pkg');
    if (!run('pkg', ['install', '-y', 'proot-distro'])) throw new Error('pkg install proot-distro');
  }
  const exists = () => run(...linuxCommand('/bin/true', []));
  if (!exists()) {
    say('linux.distro');
    if (!run('proot-distro', ['install', DISTRO]) && !exists()) throw new Error(`proot-distro install ${DISTRO}`);
  }
  say('linux.apt');
  if (!run(...linuxCommand('/bin/sh', ['-c', 'apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q ca-certificates curl']))) throw new Error('apt-get install ca-certificates curl');
  fs.writeFileSync(readyFile(), `${DISTRO}\n`);
  say('linux.ready');
}

/** Run a shell command inside the Linux mini (stdio shown in the terminal); true on success. */
export function runInLinux(script: string): boolean {
  const [cmd, args] = linuxCommand('/bin/bash', ['-c', script]);
  return spawnSync(cmd, args, { stdio: ['ignore', 'inherit', 'inherit'] }).status === 0;
}

/**
 * Watch the file xdg-open writes to and hand each new http(s) link to `open` (the phone's browser). Returns stop().
 * Lines that are not links are ignored; the file is emptied when watching starts.
 */
export function watchOpenRequests(open: (url: string) => void, everyMs = 1000): () => void {
  const f = openFile();
  try {
    fs.writeFileSync(f, '');
  } catch {
    // the folder is made by linuxDir(); a failure here only means nothing to watch yet
  }
  let seen = 0;
  const tick = () => {
    let text = '';
    try {
      text = fs.readFileSync(f, 'utf8');
    } catch {
      return;
    }
    if (text.length < seen) seen = 0;
    const fresh = text.slice(seen);
    const end = fresh.lastIndexOf('\n');
    if (end < 0) return;
    seen += end + 1;
    for (const line of fresh.slice(0, end).split('\n')) {
      const url = line.trim();
      if (/^https?:\/\/[^\s]{1,2000}$/.test(url)) open(url);
    }
  };
  const timer = setInterval(tick, everyMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
