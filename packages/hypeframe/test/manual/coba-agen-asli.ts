// Manual check against a REAL agent from the official ACP registry (not part of `npm test`):
//   HYPEFRAME_DIR=<temp> node --import tsx test/manual/coba-agen-asli.ts opencode
// Installs it (sha256-checked), runs initialize, prints the agent info and its auth methods, tries session/new.
import { AcpProcess } from '../../src/agent/acp.js';
import { installAgent } from '../../src/agent/install.js';
import { projectDir } from '../../src/config/paths.js';

const id = process.argv[2] || 'opencode';
const t0 = Date.now();
const a = await installAgent(id as never, (p) => p % 25 === 0 && console.log(`unduh ${p}%`));
console.log(`terpasang ${a.name} ${a.version} dalam ${Math.round((Date.now() - t0) / 1000)} dtk: ${a.launch.cmd} ${a.launch.args.join(' ')}`);
const proc = new AcpProcess();
try {
  const init = await Promise.race([proc.start(a, projectDir('_coba')), new Promise<never>((_, no) => setTimeout(() => no(new Error('initialize > 60 dtk')), 60_000))]);
  console.log('initialize:', JSON.stringify({ protocolVersion: init.protocolVersion, agentInfo: init.agentInfo, loadSession: init.agentCapabilities?.loadSession, mcp: init.agentCapabilities?.mcpCapabilities, authMethods: init.authMethods }, null, 2));
  try {
    const s = await Promise.race([proc.request('session/new', { cwd: projectDir('_coba'), mcpServers: [] }), new Promise<never>((_, no) => setTimeout(() => no(new Error('session/new > 60 dtk')), 60_000))]);
    console.log('session/new OK:', JSON.stringify(s).slice(0, 300));
  } catch (e) {
    console.log('session/new galat (wajar bila belum masuk akun):', (e as Error).message.slice(0, 300));
  }
} catch (e) {
  console.log('galat:', (e as Error).message, '\nstderr:', proc.stderr.slice(-800));
} finally {
  await proc.stop();
}
