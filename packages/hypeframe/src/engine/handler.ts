// Commands from the web (through the gateway). Only ALLOWED_KINDS are served; the gateway filters too, but the engine
// never relies on that. Anything else is answered {ok:false, error:'jenis'}.
import { ALLOWED_KINDS, type Command } from '../../../protocol/src/index.js';

type Work = (c: Command) => Record<string, unknown> | Promise<Record<string, unknown>>;

export function createHandler(work: { status: Work; kunci: Work }) {
  return async function handle(c: Command): Promise<{ ok: boolean; [k: string]: unknown }> {
    const kind = String(c?.jenis || '');
    if (!(ALLOWED_KINDS as readonly string[]).includes(kind)) return { ok: false, error: 'jenis' };
    try {
      return { ok: true, ...(await work[kind as keyof typeof work](c)) };
    } catch (e) {
      return { ok: false, error: 'galat', pesan: String((e as Error)?.message || e).slice(0, 200) };
    }
  };
}
