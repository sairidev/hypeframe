// Commands from the web (through the gateway). Only ALLOWED_KINDS are served; the gateway filters too, but the engine
// never relies on that. Anything else, or an allowed kind this engine has no work for, is answered
// {ok:false, error:'jenis'}.
import { ALLOWED_KINDS, type Command, type CommandKind } from '../../../protocol/src/index.js';

type Work = (c: Command) => Record<string, unknown> | Promise<Record<string, unknown>>;

export function createHandler(work: Partial<Record<CommandKind, Work>>) {
  return async function handle(c: Command): Promise<{ ok: boolean; [k: string]: unknown }> {
    const kind = String(c?.jenis || '');
    const fn = (ALLOWED_KINDS as readonly string[]).includes(kind) ? work[kind as CommandKind] : undefined;
    if (!fn) return { ok: false, error: 'jenis' };
    try {
      return { ok: true, ...(await fn(c)) };
    } catch (e) {
      return { ok: false, error: 'galat', pesan: String((e as Error)?.message || e).slice(0, 200) };
    }
  };
}
