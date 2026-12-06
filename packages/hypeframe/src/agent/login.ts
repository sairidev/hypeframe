// Log an agent in on this machine (once, from the hypeframe menu or `hypeframe agent login <id>`), using the agent's
// own ACP methods: the agent's account sign-in first (a terminal login run right here, or the agent's own login
// method through authenticate), an API key (env-var method, stored owner-only) only when it offers nothing else.
// "Ready" = the agent can open a session.
import { spawn, type ChildProcess } from 'node:child_process';
import { get as httpGet } from 'node:http';
import { projectDir } from '../config/paths.js';
import { writeHelpers } from './linux.js';
import { t } from '../ui/locale.js';
import { AcpProcess, agentSpawn, RpcError, type AuthMethod } from './acp.js';
import { agentEnv, forgetAgentSecrets, readInstalled, saveAgentEnv, setReady, type InstalledAgent } from './store.js';

export interface LoginIo {
  /** ask the user for a secret value (API key); null = cancelled or no terminal */
  ask(label: string): Promise<string | null>;
  say(text: string): void;
  /** a yes/no question; absent when there is no terminal to ask in */
  confirm?(question: string): Promise<boolean>;
  /** a sign-in link the agent printed while logging in: opened in the phone's browser on Android, shown everywhere */
  link?(url: string): void;
}

/** A sign-in link in what an agent prints (Google, ChatGPT, device logins), not just any web address. */
const SIGN_IN = /https?:\/\/[^\s"'<>]{8,2000}/g;
const looksLikeSignIn = (u: string) => /oauth|auth|login|signin|sign-in|device|accounts\./i.test(u);

/** Calls `found` once per sign-in link in the text fed to it (whole lines only: a link may come in pieces). */
function linkScanner(found: (url: string) => void): (text: string) => void {
  const seen = new Set<string>();
  let rest = '';
  return (text) => {
    rest += text;
    const end = rest.lastIndexOf('\n');
    if (end < 0) return void (rest = rest.slice(-4096));
    const lines = rest.slice(0, end);
    rest = rest.slice(end + 1);
    for (const u of lines.match(SIGN_IN) ?? []) if (looksLikeSignIn(u) && !seen.has(u)) (seen.add(u), found(u));
  };
}

/** Run a command attached to this terminal and wait for it without blocking: the engine keeps watching for links. */
function runAttached(cmd: string, args: string[], env: Record<string, string | undefined>): Promise<number | null> {
  return new Promise((done) => {
    const child = spawn(cmd, args, { stdio: 'inherit', env });
    child.on('error', () => done(-1));
    child.on('exit', (code) => done(code));
  });
}

/** A key already set in this shell: used only when the user agrees, or (no terminal to ask in) with a notice. */
async function keyFromShell(name: string, io: LoginIo): Promise<string | null> {
  const value = process.env[name];
  if (!value) return null;
  if (io.confirm) return (await io.confirm(t('agent.keyFromShellAsk', { name }))) ? value : null;
  io.say(t('agent.keyFromShell', { name }));
  return value;
}


/**
 * Why an agent could not open a session, in its own words: its error (with the error's data), and the last lines it
 * printed when the error says little. Long token-like strings are cut out; short enough for one line on the web.
 */
export function whyNotReady(e: unknown, stderr = ''): string {
  let why = e instanceof Error ? e.message : String(e ?? '');
  if (e instanceof RpcError && e.data !== undefined && e.data !== null) {
    const d = typeof e.data === 'string' ? e.data : JSON.stringify(e.data);
    if (d && d !== '{}' && !why.includes(d)) why += ` (${d})`;
  }
  const tail = lastLines(stderr.replace(ANSI, ''));
  if (tail && (!why.trim() || /^(internal error|agent stopped)/i.test(why))) why = why.trim() ? `${why}: ${tail}` : tail;
  return why
    // (not '/': file paths in the reason, like the settings file an agent names, must stay readable)
    .replace(/[A-Za-z0-9_\-.=+]{40,}/g, '…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

/** Whether the agent can open a session with the saved login, and if not, why (see whyNotReady). */
export async function checkAgent(id: string): Promise<{ ok: boolean; why?: string }> {
  const a = readInstalled().find((x) => x.id === id);
  if (!a) return { ok: false, why: 'Agen belum dipasang di mesin ini.' };
  const proc = new AcpProcess();
  try {
    await proc.start(a, projectDir('_cek'), agentEnv(id));
    await proc.request('session/new', { cwd: projectDir('_cek'), mcpServers: [] }, 90_000);
    setReady(id, true);
    return { ok: true };
  } catch (e) {
    setReady(id, false);
    return { ok: false, why: whyNotReady(e, proc.stderr) };
  } finally {
    await proc.stop();
  }
}

/** true when the agent can open a session with the saved login. */
export async function checkReady(id: string): Promise<boolean> {
  return (await checkAgent(id)).ok;
}

const isKey = (m: AuthMethod) => m.type === 'env_var' || !!m.varName;
/**
 * The agent's own account sign-in first (Antigravity: Google, Codex: ChatGPT), as the agent does it itself: a
 * terminal login, then the agent's login method; an API key only when the agent offers nothing else.
 */
function pick(methods: AuthMethod[]): AuthMethod | undefined {
  return methods.find((m) => m.type === 'terminal') ?? methods.find((m) => (!m.type || m.type === 'agent') && !isKey(m)) ?? methods.find(isKey);
}

/**
 * Sign an agent out on this machine: the agent's own `logout` (ACP v1, when it offers it) and the keys HypeFrame saved
 * for it. 'signed-out' = the agent signed out, 'key-removed' = only saved keys were removed (key-only agents),
 * 'unsupported' = nothing could be done here: switching accounts is then a new login (it replaces the old one).
 */
export async function logoutAgent(id: string): Promise<'signed-out' | 'key-removed' | 'unsupported'> {
  const a: InstalledAgent | undefined = readInstalled().find((x) => x.id === id);
  if (!a) throw new Error(`Agent ${id} is not installed`);
  let signedOut = false;
  const proc = new AcpProcess();
  try {
    const init = await proc.start(a, projectDir('_cek'), agentEnv(id));
    if (init.agentCapabilities?.auth?.logout) signedOut = (await proc.request('logout', {}, 60_000).then(() => true, () => false)) || false;
  } finally {
    await proc.stop();
  }
  const keys = forgetAgentSecrets(id).length > 0;
  if (!signedOut && !keys) return 'unsupported';
  setReady(id, false);
  return signedOut ? 'signed-out' : 'key-removed';
}

export async function loginAgent(id: string, io: LoginIo): Promise<boolean> {
  const a: InstalledAgent | undefined = readInstalled().find((x) => x.id === id);
  if (!a) throw new Error(`Agent ${id} is not installed`);
  const proc = new AcpProcess();
  let method: AuthMethod | undefined;
  // the agent's own login may only print its link (stderr): pass it on, so a phone user can tap instead of copying
  if (io.link) proc.on('stderr', linkScanner(io.link));
  try {
    const init = await proc.start(a, projectDir('_cek'), agentEnv(id));
    method = pick(init.authMethods ?? []);
    // the agent's own login may wait for the user in a browser: generous, but not forever
    if (method && (!method.type || method.type === 'agent') && !isKey(method)) await proc.request('authenticate', { methodId: method.id }, 10 * 60_000);
  } finally {
    await proc.stop();
  }
  if (method?.type === 'terminal') {
    io.say(method.name || method.description || id);
    // (inside the Linux mini on Android, like every start of this agent). Not spawnSync: while it waits, the engine
    // must stay free to hand the link the agent opens (xdg-open in the Linux mini) to the phone's browser
    const [cmd, args, env] = agentSpawn(a, { ...agentEnv(id), ...(method.env ?? {}) }, method.args ?? []);
    if ((await runAttached(cmd, args, env)) !== 0) return (setReady(id, false), false);
  } else if (method && isKey(method)) {
    const name = method.varName || method.id;
    const value = (await keyFromShell(name, io)) || (await io.ask(name));
    if (!value) return false;
    saveAgentEnv(id, { [name]: value.trim() });
  }
  return checkReady(id);
}

// ---------- signing in from HypeFrame Web (the web shows the link and asks for the code; nothing on this screen) ----------

/** Where a sign-in started from the web is. `tautan`: the sign-in page; 'kode': the agent waits for the code from it. */
export interface RemoteLoginState {
  tahap: 'mulai' | 'tautan' | 'kode' | 'cek' | 'selesai' | 'gagal';
  tautan?: string;
  /**
   * 'kode' = a code from the sign-in page is typed back; 'browser' = the page finishes it by itself; 'alamat' = the
   * page goes back to the agent at 127.0.0.1 on this device (Antigravity, Codex), which another device's browser
   * cannot open: the address it shows is pasted on the web and opened here
   */
  cara?: 'kode' | 'browser' | 'alamat';
  pesan?: string;
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The address the sign-in page sends the browser back to, when the agent waits for it on this device (127.0.0.1). */
export function loopbackRedirect(link: string): { base: URL; state: string } | null {
  try {
    const u = new URL(link);
    const r = u.searchParams.get('redirect_uri');
    if (!r) return null;
    const base = new URL(r);
    if (base.protocol !== 'http:' || !LOOPBACK.has(base.hostname) || !base.port) return null;
    return { base, state: u.searchParams.get('state') ?? '' };
  } catch {
    return null;
  }
}

/**
 * The address to open on this device for a pasted "can't be reached" address, or null. Only the agent's own return
 * address (same host, port and path as in its sign-in link) carrying that sign-in's `state`: nothing else on this
 * device can be reached this way.
 */
export function callbackFor(pasted: string, link: string): string | null {
  const r = loopbackRedirect(link);
  let t = pasted.trim();
  if (!r || !t || t.length > 4000) return null;
  // (some browsers copy the address without http://)
  if (!/^https?:\/\//i.test(t)) t = `http://${t}`;
  let u: URL;
  try {
    u = new URL(t);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' || u.username || u.password) return null;
  if (u.hostname !== r.base.hostname || u.port !== r.base.port || u.pathname !== r.base.pathname) return null;
  if (r.state && u.searchParams.get('state') !== r.state) return null;
  if (!u.searchParams.has('code') && !u.searchParams.has('error')) return null;
  u.hash = '';
  return u.href;
}

/** Opens a sign-in's return address on this device, where the agent listens for it; resolves with the HTTP status. */
export function openCallback(url: string, timeoutMs = 20_000): Promise<number> {
  return new Promise((done, fail) => {
    const req = httpGet(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      res.on('end', () => done(res.statusCode ?? 0));
    });
    req.on('timeout', () => req.destroy(new Error('waktu habis')));
    req.on('error', fail);
  });
}

const ANSI = /\x1b\[[0-9;?<>=]*[A-Za-z]|\x1b\][^\x07]*\x07|\r/g;
const CODE_PROMPT = /paste the authorization code|authorization code|enter the code/i;
const remote = new Map<string, RemoteLogin>();

class RemoteLogin {
  state: RemoteLoginState = { tahap: 'mulai' };
  private child?: ChildProcess;
  private proc?: AcpProcess;
  private text = '';
  private ended = false;
  private timer?: NodeJS.Timeout;

  constructor(private readonly id: string) {}

  async start() {
    const a = readInstalled().find((x) => x.id === this.id);
    if (!a) return this.fail('Agen belum dipasang di mesin ini.');
    if (a.launch.linux) writeHelpers();
    // HF_TANPA_BUKA: the link goes to the web, not to this device's browser
    const env = { ...agentEnv(this.id), HF_TANPA_BUKA: '1' };
    this.timer = setTimeout(() => this.cancel('Waktu masuk habis (10 menit). Coba lagi.'), 10 * 60_000);
    this.timer.unref?.();
    const scan = linkScanner((u) => this.link(u));
    const proc = (this.proc = new AcpProcess());
    proc.on('stderr', scan);
    let method: AuthMethod | undefined;
    try {
      const init = await proc.start(a, projectDir('_cek'), env);
      method = pick(init.authMethods ?? []);
      if (method && (!method.type || method.type === 'agent') && !isKey(method)) {
        // the agent's own sign-in in a browser (Antigravity's Google, Codex's ChatGPT): its link goes to the web
        if (this.state.cara !== 'alamat') this.state = { ...this.state, cara: 'browser' };
        await proc.request('authenticate', { methodId: method.id }, 10 * 60_000);
        await proc.stop();
        return this.finish();
      }
    } catch (e) {
      await proc.stop();
      return this.fail(e instanceof Error ? e.message : String(e));
    }
    await proc.stop();
    if (method?.type !== 'terminal') return this.fail('Agen ini masuk dengan kunci API, bukan akun. Atur kuncinya di perangkat yang menjalankan mesin.');
    // a terminal login (Antigravity): in a terminal of its own, its output read here, the code typed in for the user
    if (this.state.cara !== 'alamat') this.state = { ...this.state, cara: 'kode' };
    const [cmd, args, childEnv] = agentSpawn(a, { ...env, ...(method.env ?? {}) }, method.args ?? [], { pty: true });
    const child = (this.child = spawn(cmd, args, { env: childEnv, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }));
    const feed = (d: Buffer) => {
      const t = String(d).replace(ANSI, '');
      this.text = (this.text + t).slice(-8000);
      // (whole lines only: a link can arrive in two pieces)
      scan(t);
      if (CODE_PROMPT.test(this.text) && (this.state.tahap === 'tautan' || this.state.tahap === 'mulai') && this.state.tautan) this.state = { ...this.state, tahap: 'kode' };
    };
    child.stdout?.on('data', feed);
    child.stderr?.on('data', feed);
    child.stdin?.on('error', () => undefined);
    child.on('error', (e) => this.fail(e.message));
    child.on('exit', (code) => (code === 0 ? void this.finish() : this.fail(lastLines(this.text) || `Masuk berhenti (kode ${code}).`)));
  }

  private link(u: string) {
    if (this.ended || this.state.tautan) return;
    // the page comes back to the agent at 127.0.0.1 here: a browser on another device (Colab, a server) cannot open
    // that, so the web asks for the address the page could not open
    if (loopbackRedirect(u)) return void (this.state = { ...this.state, tautan: u, cara: 'alamat', tahap: 'kode' });
    this.state = { ...this.state, tautan: u, tahap: CODE_PROMPT.test(this.text) && this.state.cara === 'kode' ? 'kode' : 'tautan' };
  }

  async sendCode(code: string) {
    if (!code.trim() || this.state.tahap !== 'kode') throw new Error('Belum ada yang menunggu kode. Mulai masuk lagi.');
    const back = this.state.tautan ? callbackFor(code, this.state.tautan) : null;
    if (back) {
      this.state = { ...this.state, tahap: 'cek' };
      // the agent then finishes by itself: its authenticate (or login command) ends, see start()
      await openCallback(back).catch((e) => this.cancel(`Alamat itu tidak bisa dibuka di mesin ini (${e instanceof Error ? e.message : String(e)}). Mulai masuk lagi.`));
      return;
    }
    if (this.state.cara === 'alamat') throw new Error('Tempel alamat lengkap halaman yang tidak bisa dibuka setelah memilih akun (dimulai dengan 127.0.0.1 atau localhost), dari halaman masuk yang terakhir dibuka.');
    if (!this.child) throw new Error('Belum ada yang menunggu kode. Mulai masuk lagi.');
    // the whole page address is fine too (the agents read the code from it)
    this.child.stdin?.write(`${code.trim().slice(0, 2000)}\r`);
    this.state = { ...this.state, tahap: 'cek' };
  }

  private async finish() {
    if (this.ended) return;
    this.state = { ...this.state, tahap: 'cek' };
    const r = await checkAgent(this.id);
    // the agent's own reason goes to the web: "try again" alone left the user guessing (Antigravity on Colab)
    this.end(r.ok ? { tahap: 'selesai' } : { tahap: 'gagal', pesan: `Masuk selesai, tapi agen belum bisa membuka obrolan.${r.why ? ` Kata agen: ${r.why}` : ' Coba lagi.'}`.slice(0, 400) });
  }

  private fail(pesan: string) {
    if (this.ended) return;
    setReady(this.id, false);
    this.end({ ...this.state, tahap: 'gagal', pesan: pesan.slice(0, 400) });
  }

  cancel(pesan = 'Masuk dibatalkan.') {
    this.child?.kill();
    void this.proc?.stop();
    this.fail(pesan);
  }

  private end(s: RemoteLoginState) {
    this.ended = true;
    clearTimeout(this.timer);
    this.state = s;
  }

  get done() {
    return this.ended;
  }
}

/** The last meaningful lines of a login's output (why it failed), without the link. */
function lastLines(t: string): string {
  return t
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^https?:\/\//.test(l))
    .slice(-2)
    .join(' ')
    .slice(0, 300);
}

/** Start (or restart, when the last one ended) a sign-in from the web for this agent. */
export function startRemoteLogin(id: string): RemoteLoginState {
  const old = remote.get(id);
  if (old && !old.done) return old.state;
  const r = new RemoteLogin(id);
  remote.set(id, r);
  void r.start();
  return r.state;
}
export const remoteLoginState = (id: string): RemoteLoginState | null => remote.get(id)?.state ?? null;
export async function sendRemoteCode(id: string, code: string): Promise<RemoteLoginState> {
  const r = remote.get(id);
  if (!r) throw new Error('Belum ada yang menunggu kode. Mulai masuk lagi.');
  await r.sendCode(code);
  return r.state;
}
export function cancelRemoteLogin(id: string) {
  const r = remote.get(id);
  if (r && !r.done) r.cancel();
}
