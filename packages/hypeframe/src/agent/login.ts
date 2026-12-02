// Log an agent in on this machine (once, from the hypeframe menu or `hypeframe agent login <id>`), using the agent's
// own ACP methods: the agent's account sign-in first (a terminal login run right here, or the agent's own login
// method through authenticate), an API key (env-var method, stored owner-only) only when it offers nothing else.
// "Ready" = the agent can open a session.
import { spawnSync } from 'node:child_process';
import { projectDir } from '../config/paths.js';
import { t } from '../ui/locale.js';
import { AcpProcess, agentSpawn, type AuthMethod } from './acp.js';
import { agentEnv, readInstalled, saveAgentEnv, setReady, type InstalledAgent } from './store.js';

export interface LoginIo {
  /** ask the user for a secret value (API key); null = cancelled or no terminal */
  ask(label: string): Promise<string | null>;
  say(text: string): void;
  /** a yes/no question; absent when there is no terminal to ask in */
  confirm?(question: string): Promise<boolean>;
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

export async function loginAgent(id: string, io: LoginIo): Promise<boolean> {
  const a: InstalledAgent | undefined = readInstalled().find((x) => x.id === id);
  if (!a) throw new Error(`Agent ${id} is not installed`);
  const proc = new AcpProcess();
  let method: AuthMethod | undefined;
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
    // (inside the Linux mini on Android, like every start of this agent)
    const [cmd, args, env] = agentSpawn(a, { ...agentEnv(id), ...(method.env ?? {}) }, method.args ?? []);
    const r = spawnSync(cmd, args, { stdio: 'inherit', env });
    if (r.status !== 0) return (setReady(id, false), false);
  } else if (method && isKey(method)) {
    const name = method.varName || method.id;
    const value = (await keyFromShell(name, io)) || (await io.ask(name));
    if (!value) return false;
    saveAgentEnv(id, { [name]: value.trim() });
  }
  return checkReady(id);
}
