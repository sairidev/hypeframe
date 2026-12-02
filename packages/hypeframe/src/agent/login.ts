// Log an agent in on this machine (once, from the hypeframe menu or `hypeframe agent login <id>`), using the agent's
// own ACP methods: a terminal method runs the agent interactively right here, an env-var method asks for the value
// (stored owner-only), an agent method calls authenticate. Claude Code is offered with an Anthropic API key only:
// Anthropic allows Pro/Max subscriptions only in its own apps. "Ready" = the agent can open a session.
import { spawnSync } from 'node:child_process';
import { projectDir } from '../config/paths.js';
import { t } from '../ui/locale.js';
import { AcpProcess, type AuthMethod } from './acp.js';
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

const API_KEY_ONLY: Record<string, string> = { 'claude-acp': 'ANTHROPIC_API_KEY' };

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

function pick(methods: AuthMethod[]): AuthMethod | undefined {
  return methods.find((m) => m.type === 'terminal') ?? methods.find((m) => m.type === 'env_var' || !!m.varName) ?? methods.find((m) => !m.type || m.type === 'agent');
}

export async function loginAgent(id: string, io: LoginIo): Promise<boolean> {
  const a: InstalledAgent | undefined = readInstalled().find((x) => x.id === id);
  if (!a) throw new Error(`Agent ${id} is not installed`);
  const onlyKey = API_KEY_ONLY[id];
  if (onlyKey) {
    const value = (await keyFromShell(onlyKey, io)) || (await io.ask(onlyKey));
    if (!value) return false;
    saveAgentEnv(id, { [onlyKey]: value.trim() });
    return checkReady(id);
  }
  const proc = new AcpProcess();
  let method: AuthMethod | undefined;
  try {
    const init = await proc.start(a, projectDir('_cek'), agentEnv(id));
    method = pick(init.authMethods ?? []);
    // the agent's own login may wait for the user in a browser: generous, but not forever
    if (method && (!method.type || method.type === 'agent')) await proc.request('authenticate', { methodId: method.id }, 10 * 60_000);
  } finally {
    await proc.stop();
  }
  if (method?.type === 'terminal') {
    io.say(method.name || method.description || id);
    const r = spawnSync(a.launch.cmd, [...a.launch.args, ...(method.args ?? [])], { stdio: 'inherit', env: { ...process.env, ...a.launch.env, ...agentEnv(id), ...(method.env ?? {}) } });
    if (r.status !== 0) return (setReady(id, false), false);
  } else if (method && (method.type === 'env_var' || method.varName)) {
    const name = method.varName || method.id;
    const value = (await keyFromShell(name, io)) || (await io.ask(name));
    if (!value) return false;
    saveAgentEnv(id, { [name]: value.trim() });
  }
  return checkReady(id);
}
