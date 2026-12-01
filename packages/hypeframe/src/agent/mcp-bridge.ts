// The HypeFrame MCP server an agent starts over stdio (from the mcpServers of its session): `bridgeLaunch()` below (a
// plain JS file), or `hypeframe mcp-bridge` (kept for compatibility).
// Every JSON-RPC message from the agent is posted to the engine's local service (HF_MCP_URL, key HF_MCP_KUNCI on
// 127.0.0.1), which runs the tool in the HypeFrame Web tab; the answer is written back on stdout. Nothing else may be
// printed on stdout: it belongs to the MCP protocol.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { agentDir } from '../config/paths.js';
import { isStandalone } from '../util/runtime.js';

/**
 * The same bridge as a plain JavaScript file with no imports beyond Node built-ins, written next to the agents. Agents
 * start it with this hypeframe's runtime: Node for an npm install, or the standalone program acting as Bun
 * (BUN_BE_BUN=1 is set for the bridge on purpose, so it works whether or not the agent passes its own environment
 * on to MCP servers).
 */
const BRIDGE_SOURCE = `// HypeFrame MCP bridge (written by hypeframe; do not edit). stdin JSON-RPC lines -> engine -> stdout.
import readline from 'node:readline';
const url = process.env.HF_MCP_URL, key = process.env.HF_MCP_KUNCI;
if (!url || !key) { process.stderr.write('HF_MCP_URL and HF_MCP_KUNCI are required\\n'); process.exit(2); }
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const busy = new Set();
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let m = null;
  try { m = JSON.parse(line); } catch { return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); }
  const p = (async () => {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key }, body: line });
      if (r.status === 202) return;
      const t = (await r.text()).trim();
      if (t) process.stdout.write(t + '\\n');
    } catch (e) {
      if (m && m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: 'HypeFrame engine is not reachable: ' + e.message } });
    }
  })();
  busy.add(p);
  p.finally(() => busy.delete(p));
});
rl.on('close', () => Promise.all(busy).then(() => process.exit(0)));
`;

/** Write the bridge file (when missing or changed) and return how an agent starts it. */
export function bridgeLaunch(): { command: string; args: string[]; env: { name: string; value: string }[] } {
  const file = path.join(agentDir(), 'mcp-bridge.mjs');
  let now = '';
  try {
    now = fs.readFileSync(file, 'utf8');
  } catch {
    // not written yet
  }
  if (now !== BRIDGE_SOURCE) fs.writeFileSync(file, BRIDGE_SOURCE);
  return { command: process.execPath, args: [file], env: isStandalone() ? [{ name: 'BUN_BE_BUN', value: '1' }] : [] };
}

export async function runMcpBridge(): Promise<void> {
  const url = process.env.HF_MCP_URL;
  const key = process.env.HF_MCP_KUNCI;
  if (!url || !key) {
    process.stderr.write('hypeframe mcp-bridge: HF_MCP_URL and HF_MCP_KUNCI are required\n');
    process.exit(2);
  }
  const out = (m: unknown) => process.stdout.write(`${JSON.stringify(m)}\n`);
  const rl = readline.createInterface({ input: process.stdin });
  const busy = new Set<Promise<void>>();
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let m: { id?: unknown } | null = null;
    try {
      m = JSON.parse(line);
    } catch {
      return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
    }
    const p = (async () => {
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: line });
        if (r.status === 202) return;
        const text = await r.text();
        if (text.trim()) process.stdout.write(`${text.trim()}\n`);
      } catch (e) {
        if (m && m.id !== undefined) out({ jsonrpc: '2.0', id: m.id, error: { code: -32603, message: `HypeFrame engine is not reachable: ${(e as Error).message}` } });
      }
    })();
    busy.add(p);
    void p.finally(() => busy.delete(p));
  });
  await new Promise<void>((ok) => rl.on('close', ok));
  await Promise.all(busy);
}
