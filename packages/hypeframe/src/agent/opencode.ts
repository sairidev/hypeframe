// OpenCode with the user's own API: any OpenAI-compatible address (a paid provider, a company gateway, a local server)
// with its key. HypeFrame writes its own opencode.json in the HypeFrame folder: OpenCode looks for opencode.json from
// the folder it works in up to the root, and every session folder (projects, the agent's work folder) is inside the
// HypeFrame folder; OPENCODE_CONFIG points at the same file. The user's own OpenCode setup is never touched. The key
// stays in the agent's env.json (owner-only) and the file only refers to it, {env:HF_OPENCODE_KEY}. Uses the
// "provider" form (npm + options.baseURL/apiKey), which old and current OpenCode versions both read.
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from '../config/paths.js';
import { agentEnv, removeAgentEnv, saveAgentEnv } from './store.js';

export const OPENCODE = 'opencode';
export const OPENCODE_KEY = 'HF_OPENCODE_KEY';
const PROVIDER = 'hypeframe';
const configFile = () => path.join(dataDir(), 'opencode.json');

export interface OwnApi {
  /** OpenAI-compatible base address, e.g. https://api.example.com/v1 */
  url: string;
  /** may be empty (a local server without a key) */
  key: string;
  /** model ids; the first is used by default */
  models: string[];
  /** the name OpenCode shows for this provider */
  name?: string;
}

const cleanUrl = (u: string) => u.trim().replace(/\/+$/, '');

/** Write the config and remember the key; returns the config file. */
export function saveOpencodeApi(api: OwnApi): string {
  const url = cleanUrl(api.url);
  if (!/^https?:\/\/[^\s/]+/i.test(url)) throw new Error('The API address must start with http:// or https://');
  const models = [...new Set(api.models.map((m) => m.trim()).filter(Boolean))].slice(0, 50);
  if (!models.length) throw new Error('Pick at least one model');
  const key = api.key.trim();
  const config = {
    $schema: 'https://opencode.ai/config.json',
    provider: {
      [PROVIDER]: {
        npm: '@ai-sdk/openai-compatible',
        name: (api.name || new URL(url).hostname).slice(0, 60),
        options: { baseURL: url, ...(key ? { apiKey: `{env:${OPENCODE_KEY}}` } : {}) },
        models: Object.fromEntries(models.map((m) => [m, { name: m }])),
      },
    },
    model: `${PROVIDER}/${models[0]}`,
  };
  const f = configFile();
  fs.writeFileSync(`${f}.tmp`, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(`${f}.tmp`, f);
  if (key) saveAgentEnv(OPENCODE, { [OPENCODE_KEY]: key, OPENCODE_CONFIG: f });
  else (removeAgentEnv(OPENCODE, [OPENCODE_KEY]), saveAgentEnv(OPENCODE, { OPENCODE_CONFIG: f }));
  return f;
}

/** The own API in use: address, name and default model; null when there is none. */
export function opencodeApi(): { url: string; name: string; model: string } | null {
  try {
    const c = JSON.parse(fs.readFileSync(configFile(), 'utf8'));
    const p = c?.provider?.[PROVIDER];
    if (!p?.options?.baseURL) return null;
    return { url: String(p.options.baseURL), name: String(p.name ?? ''), model: String(c.model ?? '').replace(`${PROVIDER}/`, '') };
  } catch {
    return null;
  }
}

/** Back to OpenCode's own providers: the file and the saved key go. */
export function removeOpencodeApi() {
  fs.rmSync(configFile(), { force: true });
  removeAgentEnv(OPENCODE, [OPENCODE_KEY, 'OPENCODE_CONFIG']);
}

/** Model ids from <url>/models (OpenAI format: {data: [{id}]}), sorted; [] when the address refuses or answers oddly. */
export async function fetchApiModels(url: string, key: string, timeoutMs = 10_000): Promise<string[]> {
  try {
    const r = await fetch(`${cleanUrl(url)}/models`, { headers: key.trim() ? { authorization: `Bearer ${key.trim()}` } : {}, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) return [];
    const j = (await r.json()) as { data?: { id?: unknown }[] };
    const ids = (Array.isArray(j?.data) ? j.data : []).map((m) => (typeof m?.id === 'string' ? m.id : '')).filter((x) => x && x.length < 200);
    return [...new Set(ids)].sort();
  } catch {
    return [];
  }
}

/** The saved key, for the menu (never printed). */
export const hasOpencodeKey = () => !!agentEnv(OPENCODE)[OPENCODE_KEY];
