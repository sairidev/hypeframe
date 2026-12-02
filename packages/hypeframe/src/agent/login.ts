// Log an agent in on this machine (once, from the hypeframe menu or `hypeframe agent login <id>`), using the agent's
// own ACP methods: the agent's account sign-in first (a terminal login run right here, or the agent's own login
// method through authenticate), an API key (env-var method, stored owner-only) only when it offers nothing else.
// "Ready" = the agent can open a session.
import { spawn } from 'node:child_process';
import { projectDir } from '../config/paths.js';
import { t } from '../ui/locale.js';
import { AcpProcess, agentSpawn, type AuthMethod } from './acp.js';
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


/** true when the agent can open a session with the saved login. */
export async function checkReady(id: string): Promise<boolean> {
  const a = readInstalled().find((x) => x.id === id);
  if (!a) return false;
  const proc = new AcpProcess();
  try {
    await proc.start(a, projectDir('_cek'), agentEnv(id));
    await proc.request('session/new', { cwd: projectDir('_cek'), mcpServers: [] }, 90_000);
    setReady(id, true);
    return true;
  } catch {
    setReady(id, false);
    return false;
  } finally {
    await proc.stop();
  }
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
