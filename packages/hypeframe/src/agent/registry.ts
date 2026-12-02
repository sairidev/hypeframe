// The ACP Registry (https://agentclientprotocol.com) lists agents with their official downloads per platform and a
// sha256 for each, the same list editors like Zed install from. HypeFrame supports three of them (owner's choice,
// 2026-12-02): each signs in with the user's own account and subscription. Claude Code is left out: Anthropic allows
// only API keys for it in other apps, no Pro/Max login.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';

export const SUPPORTED_AGENTS = ['antigravity-acp', 'codex-acp', 'opencode'] as const;
export type AgentId = (typeof SUPPORTED_AGENTS)[number];
export const isSupported = (id: string): id is AgentId => (SUPPORTED_AGENTS as readonly string[]).includes(id);

export const OFFICIAL_REGISTRY = 'https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json';
/** HYPEFRAME_ACP_REGISTRY: another registry (tests and development). */
export const registryUrl = () => process.env.HYPEFRAME_ACP_REGISTRY || OFFICIAL_REGISTRY;
/** "local" entries (a command on this machine, no download) are only trusted from a registry on this machine. */
export const isLocalRegistry = (u: string) => u.startsWith('file:') || /^http:\/\/127\.0\.0\.1[:/]/.test(u);

export interface BinaryDist {
  archive: string;
  cmd: string;
  args?: string[];
  env?: Record<string, string>;
  sha256: string;
}
export interface RegistryAgent {
  id: string;
  name: string;
  version: string;
  distribution: {
    binary?: Record<string, BinaryDist>;
    npx?: { package: string; args?: string[]; env?: Record<string, string> };
    local?: { cmd: string; args?: string[] };
  };
}

function isMusl(): boolean {
  if (fs.existsSync('/etc/alpine-release')) return true;
  const r = spawnSync('ldd', ['--version'], { encoding: 'utf8' });
  return /musl/i.test(`${r.stdout ?? ''}${r.stderr ?? ''}`);
}

/** The registry's platform key for this machine, e.g. windows-x86_64, darwin-aarch64, linux-x86_64-musl. */
export function platformKey(): string {
  const os = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux';
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  return `${os}-${arch}${os === 'linux' && isMusl() ? '-musl' : ''}`;
}

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
function valid(a: unknown): a is RegistryAgent {
  const x = a as RegistryAgent;
  return !!x && typeof x.id === 'string' && ID.test(x.id) && typeof x.name === 'string' && typeof x.version === 'string' && !!x.distribution && typeof x.distribution === 'object';
}

export async function fetchRegistry(): Promise<RegistryAgent[]> {
  const u = registryUrl();
  const text = u.startsWith('file:') ? fs.readFileSync(new URL(u), 'utf8') : await (await fetch(u, { signal: AbortSignal.timeout(20_000) })).text();
  const j = JSON.parse(text) as { agents?: unknown[] };
  const local = isLocalRegistry(u);
  return (Array.isArray(j.agents) ? j.agents : []).filter(valid).map((a) => (local ? a : { ...a, distribution: { ...a.distribution, local: undefined } }));
}
