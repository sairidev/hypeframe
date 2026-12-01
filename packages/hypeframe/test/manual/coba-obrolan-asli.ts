// Manual: one real chat turn with an installed agent through AgentSessions (the engine's session path).
//   HYPEFRAME_DIR=<dir with the agent installed> node --import tsx test/manual/coba-obrolan-asli.ts opencode
import { AgentSessions } from '../../src/agent/session.js';
import { agentEnv, readInstalled } from '../../src/agent/store.js';

const id = process.argv[2] || 'opencode';
const kinds = new Map<string, number>();
let text = '';
const s = new AgentSessions({
  agent: (x) => readInstalled().find((a) => a.id === x),
  env: (x) => agentEnv(x),
  mcpServers: () => [],
  onUpdate: (_sid, list) => {
    for (const u of list as { sessionUpdate?: string; content?: { text?: string } }[]) {
      kinds.set(String(u.sessionUpdate), (kinds.get(String(u.sessionUpdate)) ?? 0) + 1);
      if (u.sessionUpdate === 'agent_message_chunk') text += u.content?.text ?? '';
    }
  },
  onPermission: async (_sid, req) => (console.log('izin diminta:', req.toolCall.title, req.toolCall.kind), null),
  onExit: (a, c) => console.log('agen keluar', a, c),
});
const t0 = Date.now();
const { sessionId } = await s.open({ agentId: id, projectId: 'coba_obrolan' });
const r = await Promise.race([s.prompt(sessionId, 'Balas tepat satu kata saja: halo'), new Promise<never>((_, no) => setTimeout(() => no(new Error('> 120 dtk')), 120_000))]);
console.log(`selesai ${r.stopReason} dalam ${Math.round((Date.now() - t0) / 1000)} dtk`);
console.log('jenis update:', Object.fromEntries(kinds));
console.log('jawaban:', JSON.stringify(text.slice(0, 200)));
await s.stopAll();
