// Installed agents live in ~/.hypeframe/agen/<id>/: agent.json (how to launch it), env.json (API keys the user typed,
// owner-readable only), and the unpacked official download in <version>/.
import fs from 'node:fs';
import path from 'node:path';
import { agentDir } from '../config/paths.js';

export interface InstalledAgent {
  id: string;
  name: string;
  version: string;
  /** `linux`: runs inside the Linux mini (Android; see linux.ts), cmd is a path inside it */
  launch: { cmd: string; args: string[]; env: Record<string, string>; linux?: boolean };
  /** logged in and able to open a session (checked after login) */
  ready?: boolean;
  /** the user's own copy found on PATH (installed before HypeFrame): used as it is, never deleted by HypeFrame */
  own?: boolean;
}

export function setReady(id: string, ready: boolean) {
  const a = readInstalled().find((x) => x.id === id);
  if (a) writeInstalled({ ...a, ready });
}

/** Agent ids are folder names: checked before any path is built (`remove ..` must never reach ~/.hypeframe). */
export const AGENT_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const folder = (id: string) => {
  if (typeof id !== 'string' || !AGENT_ID.test(id)) throw new Error(`Invalid agent id: ${JSON.stringify(String(id)).slice(0, 60)}`);
  return path.join(agentDir(), id);
};

export function readInstalled(): InstalledAgent[] {
  const out: InstalledAgent[] = [];
  for (const id of fs.readdirSync(agentDir())) {
    if (!AGENT_ID.test(id)) continue;
    try {
      const a = JSON.parse(fs.readFileSync(path.join(folder(id), 'agent.json'), 'utf8')) as InstalledAgent;
      if (a.id === id && a.launch?.cmd) out.push(a);
    } catch {
      // not installed (or a half-finished install)
    }
  }
  return out;
}

export function writeInstalled(a: InstalledAgent) {
  fs.mkdirSync(folder(a.id), { recursive: true });
  const f = path.join(folder(a.id), 'agent.json');
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(a, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

export function removeAgent(id: string) {
  fs.rmSync(folder(id), { recursive: true, force: true });
}

export function agentEnv(id: string): Record<string, string> {
  try {
    return JSON.parse(fs.readFileSync(path.join(folder(id), 'env.json'), 'utf8'));
  } catch {
    return {};
  }
}

/** Secret-looking variables (API keys, tokens) saved for an agent: what signing out removes. Returns their names. */
export const SECRET_NAME = /KEY|TOKEN|SECRET|PASSWORD/i;
export function forgetAgentSecrets(id: string): string[] {
  const gone = Object.keys(agentEnv(id)).filter((k) => SECRET_NAME.test(k));
  removeAgentEnv(id, gone);
  return gone;
}

/** Remove these variables from the agent's env.json. */
export function removeAgentEnv(id: string, names: string[]) {
  const env = agentEnv(id);
  if (!names.some((k) => k in env)) return;
  for (const k of names) delete env[k];
  const f = path.join(folder(id), 'env.json');
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(env), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
}

export function saveAgentEnv(id: string, env: Record<string, string>) {
  fs.mkdirSync(folder(id), { recursive: true });
  const f = path.join(folder(id), 'env.json');
  fs.writeFileSync(`${f}.tmp`, JSON.stringify({ ...agentEnv(id), ...env }), { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
}
