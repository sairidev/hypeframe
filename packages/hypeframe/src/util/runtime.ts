// How this copy of hypeframe runs: the npm package on Node.js, or the standalone binary (Bun runtime with the code
// built in, installed by `curl -fsSL https://hype-frame.com/install | bash`).
import fs from 'node:fs';
import path from 'node:path';

/** True for the standalone binary: the executable itself is named hypeframe, not node or bun. */
export function isStandalone(): boolean {
  return path.basename(process.execPath).toLowerCase().startsWith('hypeframe');
}

export function runtimeLabel(): string {
  const bun = (process.versions as Record<string, string | undefined>).bun;
  return bun && !isStandalone() ? `Bun ${bun}` : isStandalone() ? `Bun ${bun ?? '?'} (standalone)` : `Node ${process.versions.node}`;
}

/** The command that starts this same hypeframe again (for autostart), or null for a temporary npx copy. */
export function launchCommand(): string[] | null {
  if (isStandalone()) return [process.execPath];
  try {
    const script = fs.realpathSync(process.argv[1] || '');
    return /[\\/]_npx[\\/]/.test(script) ? null : [process.execPath, script];
  } catch {
    return null;
  }
}

export const INSTALL_URL = 'https://hype-frame.com/install';

/**
 * How an agent starts this hypeframe's MCP bridge (`<command> mcp-bridge`): the standalone binary, or this Node with
 * this script (also a temporary npx copy: it lives as long as the engine runs). From source (.ts) tsx is passed as an
 * absolute URL, because the agent starts the bridge from its own folder.
 */
export function bridgeCommand(): string[] {
  if (isStandalone()) return [process.execPath];
  const script = fs.realpathSync(process.argv[1] || '');
  if (script.endsWith('.ts')) {
    try {
      return [process.execPath, '--import', import.meta.resolve('tsx'), script];
    } catch {
      // no tsx: fall through
    }
  }
  return [process.execPath, script];
}
