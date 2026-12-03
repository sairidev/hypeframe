// Full terminal of an agent (engine 0.9.3): what runs for each agent (and how it gets the HypeFrame tools), and the
// whole path through the agent service with a fake agent acting as a terminal program (HYPEFRAME_TUI=1): output to the
// tab that opened it, typing and sizes only from that tab, taking it over from another tab with the recent output,
// the end with the exit code. The pseudo terminal parts run where this engine has one (Bun, or Linux with `script`).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-tty-'));
process.env.HYPEFRAME_DIR = DIR;
const REG = path.join(DIR, 'registry.json');
fs.writeFileSync(REG, JSON.stringify({ version: '1', agents: [{ id: 'agen-tui', name: 'Agen TUI', version: '0.0.1', distribution: { local: { cmd: process.execPath, args: [path.join(HERE, 'fixtures', 'fake-agent.mjs')] } } }] }));
process.env.HYPEFRAME_ACP_REGISTRY = new URL(`file:///${REG.replace(/\\/g, '/')}`).href;

const { installAgent } = await import('../src/agent/install.js');
const { createAgentService } = await import('../src/agent/service.js');
const { bridgeLaunch } = await import('../src/agent/mcp-bridge.js');
const { codexMcpArgs, ptySupported, tuiSpec } = await import('../src/agent/terminal.js');

const MCP = { name: 'hypeframe', command: '/x/hypeframe', args: ['/x/bridge.mjs'], env: [{ name: 'HF_MCP_URL', value: 'http://127.0.0.1:9/agen/mcp/p/r' }, { name: 'HF_MCP_KUNCI', value: 'k"1' }] };

test('OpenCode: its own TUI (no acp), the HypeFrame tools through OPENCODE_CONFIG_CONTENT', async () => {
  const s = await tuiSpec({ id: 'opencode', name: 'OpenCode', version: '1', launch: { cmd: '/a/opencode', args: ['acp'], env: {} } }, MCP, () => undefined);
  assert.equal(s.cmd, '/a/opencode');
  assert.deepEqual(s.args, []);
  const cfg = JSON.parse(s.env.OPENCODE_CONFIG_CONTENT);
  assert.deepEqual(cfg.mcp.hypeframe.command, ['/x/hypeframe', '/x/bridge.mjs']);
  assert.equal(cfg.mcp.hypeframe.environment.HF_MCP_KUNCI, 'k"1');
  assert.equal(cfg.mcp.hypeframe.type, 'local');
  assert.equal(s.env.TERM, 'xterm-256color');
});

test('Codex CLI: the HypeFrame tools as -c overrides (valid TOML values, quotes escaped)', () => {
  const a = codexMcpArgs(MCP);
  assert.deepEqual(a.filter((_, i) => i % 2 === 0), ['-c', '-c', '-c']);
  assert.equal(a[1], 'mcp_servers.hypeframe.command="/x/hypeframe"');
  assert.equal(a[3], 'mcp_servers.hypeframe.args=["/x/bridge.mjs"]');
  assert.equal(a[5], 'mcp_servers.hypeframe.env={HF_MCP_URL = "http://127.0.0.1:9/agen/mcp/p/r", HF_MCP_KUNCI = "k\\"1"}');
});

test('Antigravity on a computer without agy: a clear message, nothing started', async () => {
  const PATH = process.env.PATH;
  const HOME = process.env.HOME;
  const USERPROFILE = process.env.USERPROFILE;
  process.env.PATH = '';
  process.env.HOME = DIR;
  process.env.USERPROFILE = DIR;
  try {
    await assert.rejects(tuiSpec({ id: 'antigravity-acp', name: 'Antigravity', version: '1', launch: { cmd: '/a/agy.par', args: [], env: {} } }, MCP, () => undefined), /agy\) belum ada/);
  } finally {
    process.env.PATH = PATH;
    process.env.HOME = HOME;
    process.env.USERPROFILE = USERPROFILE;
  }
});

/** A fake connection: what went to which tab. */
function fakeConn() {
  const tty: { ke: string; body: any }[] = [];
  return {
    tty,
    conn: { news: () => undefined, request: async () => ({ ok: false, error: 'tab' }), tty: (ke: string, body: Record<string, unknown>) => void tty.push({ ke, body }) },
    /** everything one tab got for one terminal, as text */
    screen: (ke: string, id: string) => tty.filter((x) => x.ke === ke && x.body.id === id && typeof x.body.data === 'string').map((x) => x.body.data).join(''),
    until: async (fn: () => boolean, ms = 15000) => {
      for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) if (fn()) return true;
      return false;
    },
  };
}

test('terminal.buka on an engine without a pseudo terminal: refused with the fix', { skip: ptySupported() }, async () => {
  await installAgent('agen-tui' as never);
  const f = fakeConn();
  const svc = createAgentService({ conn: f.conn, port: () => 1, bridge: bridgeLaunch() });
  try {
    await assert.rejects(svc.work['terminal.buka']({ t: 'perintah', id: 'q', dari: 'tab1', jenis: 'terminal.buka', agentId: 'agen-tui', projectId: 'web-aaaaaaaa' } as never), /hypeframe update/);
    assert.equal(svc.capabilities().find((a) => a.id === 'agen-tui')?.terminal, undefined);
  } finally {
    svc.stop();
  }
});

test('full terminal: output to its tab, typing and size from that tab only, takeover, end with the exit code', { skip: !ptySupported(), timeout: 90_000 }, async () => {
  await installAgent('agen-tui' as never);
  const f = fakeConn();
  const svc = createAgentService({ conn: f.conn, port: () => 1, bridge: bridgeLaunch() });
  try {
    assert.equal(svc.capabilities().find((a) => a.id === 'agen-tui')?.terminal, true);
    const r = (await svc.work['terminal.buka']({ t: 'perintah', id: 'q', dari: 'tab1', jenis: 'terminal.buka', agentId: 'agen-tui', projectId: 'web-aaaaaaaa', tab: 'ta', alat: [], cols: 100, rows: 30 } as never)) as any;
    assert.match(r.terminal, /^t[a-f0-9]{16}$/);
    assert.equal(r.lama, false);
    assert.ok(await f.until(() => /TUI siap 100x30 tty=1 alat=ada/.test(f.screen('tab1', r.terminal))), f.screen('tab1', r.terminal));

    // typing from another tab is ignored; from the owner it reaches the program
    svc.tty('tab2', { id: r.terminal, data: 'dari-lain\r' });
    svc.tty('tab1', { id: r.terminal, data: 'halo\r' });
    assert.ok(await f.until(() => /dapat: halo/.test(f.screen('tab1', r.terminal))), f.screen('tab1', r.terminal));
    assert.doesNotMatch(f.screen('tab1', r.terminal), /dapat: dari-lain/);

    // a new size reaches the program's terminal (it reads its size again on the next line). Windows: ConPTY is resized
    // (checked by hand with `mode con`), but Node.js inside it keeps the size it cached at start (libuv watches console
    // layout events ConPTY does not send), so the fake agent, a Node program, cannot see it; Codex (Rust) and OpenCode
    // ask the console directly.
    svc.tty('tab1', { id: r.terminal, ukuran: [120, 40] });
    await new Promise((ok) => setTimeout(ok, 1200));
    svc.tty('tab1', { id: r.terminal, data: 'x\r' });
    assert.ok(await f.until(() => (process.platform === 'win32' ? /dapat: x \d+x\d+/ : /ukuran 120x40|dapat: x 120x40/).test(f.screen('tab1', r.terminal))), f.screen('tab1', r.terminal));

    // another tab opens the same agent and project: the same terminal, with what was on screen
    const r2 = (await svc.work['terminal.buka']({ t: 'perintah', id: 'q2', dari: 'tab2', jenis: 'terminal.buka', agentId: 'agen-tui', projectId: 'web-aaaaaaaa', tab: 'tb', alat: [], cols: 90, rows: 25 } as never)) as any;
    assert.equal(r2.terminal, r.terminal);
    assert.equal(r2.lama, true);
    assert.match(r2.ulang, /TUI siap[\s\S]*dapat: halo/);
    svc.tty('tab1', { id: r.terminal, data: 'basi\r' });
    svc.tty('tab2', { id: r.terminal, data: 'keluar\r' });
    assert.ok(await f.until(() => f.tty.some((x) => x.ke === 'tab2' && x.body.id === r.terminal && x.body.selesai === 3)), JSON.stringify(f.tty.slice(-4)));
    assert.doesNotMatch(f.screen('tab2', r.terminal), /dapat: basi/);

    // closed: a new one starts fresh
    const r3 = (await svc.work['terminal.buka']({ t: 'perintah', id: 'q3', dari: 'tab2', jenis: 'terminal.buka', agentId: 'agen-tui', projectId: 'web-aaaaaaaa', tab: 'tb', alat: [], cols: 80, rows: 24 } as never)) as any;
    assert.notEqual(r3.terminal, r.terminal);
    assert.ok(await f.until(() => /TUI siap 80x24/.test(f.screen('tab2', r3.terminal))), f.screen('tab2', r3.terminal));
    await svc.work['terminal.tutup']({ t: 'perintah', id: 'q4', dari: 'tab2', jenis: 'terminal.tutup', terminal: r3.terminal } as never);
    assert.ok(await f.until(() => f.tty.some((x) => x.body.id === r3.terminal && 'selesai' in x.body)));
  } finally {
    svc.stop();
  }
});
