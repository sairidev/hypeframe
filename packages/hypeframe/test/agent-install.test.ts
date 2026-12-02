// Installing agents from an ACP registry: only supported ids, only downloads whose sha256 matches, npx agents get a
// runner (npx with Node, the binary itself as Bun without Node), test-only "local" entries only from a local registry.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { makeZip } from './helpers/zip.js';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-agent-'));
process.env.HYPEFRAME_DIR = DIR;
const { installAgent, readInstalled, removeAgent, saveAgentEnv, agentEnv } = await import('../src/agent/install.js');
const { fetchRegistry, platformKey, SUPPORTED_AGENTS } = await import('../src/agent/registry.js');

const exe = process.platform === 'win32' ? 'opencode.exe' : 'opencode';
const zip = makeZip([[exe, '#!/bin/sh\necho fake\n'], ['README', 'x']]);
/** Minimal ustar archive (regular files and directories; a PAX long name for one entry), gzipped. */
function makeTarGz(entries: [string, string | null][]): Buffer {
  const blocks: Buffer[] = [];
  const header = (name: string, size: number, type: string) => {
    const h = Buffer.alloc(512);
    h.write(name.slice(0, 99), 0);
    h.write(type === '5' ? '0000755\0' : '0000755\0', 100);
    h.write('0000000\0', 108);
    h.write('0000000\0', 116);
    h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148);
    h.write(type, 156);
    h.write('ustar\0', 257);
    h.write('00', 263);
    let sum = 0;
    for (const b of h) sum += b;
    h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    return h;
  };
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((512 - (b.length % 512)) % 512)]);
  for (const [name, body] of entries) {
    if (name.length > 99) {
      const rec = `path=${name}\n`;
      const line = Buffer.from(`${Buffer.byteLength(rec) + String(Buffer.byteLength(rec) + 4).length + 1} ${rec}`);
      blocks.push(header('PaxHeader', line.length, 'x'), pad(line));
    }
    if (body === null) blocks.push(header(name.endsWith('/') ? name : `${name}/`, 0, '5'));
    else blocks.push(header(name, Buffer.byteLength(body), '0'), pad(Buffer.from(body)));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}
const longDir = `pkg/${'d'.repeat(110)}`;
const tgz = makeTarGz([['bin/', null], [`bin/${exe}`, '#!/bin/sh\necho fake tar\n'], [`${longDir}/x.txt`, 'panjang']]);
const tgzJahat = makeTarGz([['../keluar.txt', 'x']]);
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
let port = 0;
const registry = () => ({
  version: '1.0.0',
  agents: [
    { id: 'opencode', name: 'OpenCode', version: '2.4.3', distribution: { binary: { [platformKey()]: { archive: `http://127.0.0.1:${port}/opencode.zip`, cmd: `./${exe}`, args: ['acp'], sha256: sha(zip) } } } },
    { id: 'antigravity-acp', name: 'Google Antigravity', version: '1.5.2', distribution: { binary: { [platformKey()]: { archive: `http://127.0.0.1:${port}/opencode.zip`, cmd: `./${exe}`, sha256: 'f'.repeat(64) } } } },
    { id: 'codex-acp', name: 'Codex', version: '2.12.1', distribution: { npx: { package: '@agentclientprotocol/codex-acp@2.12.1' } } },
    { id: 'agen-uji', name: 'Agen Uji', version: '0.0.1', distribution: { local: { cmd: process.execPath, args: ['agen.mjs'] } } },
    { id: 'claude-acp', name: 'Claude Code', version: '0.113.0', distribution: { binary: { [platformKey()]: { archive: `http://127.0.0.1:${port}/claude.tar.gz`, cmd: `./bin/${exe}`, sha256: sha(tgz) } } } },
    { id: 'tidak-didukung', name: 'X', version: '1', distribution: { binary: { [platformKey()]: { archive: `http://127.0.0.1:${port}/opencode.zip`, cmd: `./${exe}`, sha256: sha(zip) } } } },
  ],
});
let downloads = 0;
const srv = http.createServer((q, r) => {
  if (q.url === '/registry.json') return r.end(JSON.stringify(registry()));
  if (q.url === '/opencode.zip') return downloads++, r.writeHead(200, { 'content-length': zip.length }), r.end(zip);
  if (q.url === '/claude.tar.gz') return r.writeHead(200, { 'content-length': tgz.length }), r.end(tgz);
  r.writeHead(404).end();
});
await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
port = (srv.address() as AddressInfo).port;
process.env.HYPEFRAME_ACP_REGISTRY = `http://127.0.0.1:${port}/registry.json`;

test('platform key has the registry shape', () => {
  assert.match(platformKey(), /^(darwin|linux|windows)-(aarch64|x86_64)(-musl)?$/);
});

test('the supported agents are exactly the four the owner chose', () => {
  assert.deepEqual([...SUPPORTED_AGENTS], ['claude-acp', 'antigravity-acp', 'codex-acp', 'opencode']);
});

test('registry: local entries are accepted from a local registry', async () => {
  const r = await fetchRegistry();
  assert.ok(r.some((a) => a.id === 'agen-uji' && a.distribution.local));
});

test('binary agent: downloaded, checked, unpacked, launch command recorded', async () => {
  const a = await installAgent('opencode');
  assert.equal(a.version, '2.4.3');
  assert.ok(fs.existsSync(a.launch.cmd), a.launch.cmd);
  assert.deepEqual(a.launch.args, ['acp']);
  assert.ok(path.resolve(a.launch.cmd).startsWith(path.join(DIR, 'agen', 'opencode')));
  assert.ok(readInstalled().some((x) => x.id === 'opencode'));
});

test('a download whose sha256 does not match is refused and leaves nothing', async () => {
  await assert.rejects(installAgent('antigravity-acp'), /sidik|sha256/i);
  assert.ok(!readInstalled().some((x) => x.id === 'antigravity-acp'));
  assert.ok(!fs.existsSync(path.join(DIR, 'agen', 'antigravity-acp', '1.5.2')));
});

test('npx agent gets a runner', async () => {
  const a = await installAgent('codex-acp');
  const viaNode = a.launch.cmd === process.execPath && /npx-cli\.js$/.test(a.launch.args[0] ?? '') && a.launch.args.includes('-y');
  const viaBun = a.launch.cmd === process.execPath && a.launch.env.BUN_BE_BUN === '1' && a.launch.args[0] === 'x';
  assert.ok(viaNode || viaBun, JSON.stringify(a.launch));
  assert.ok(a.launch.args.includes('@agentclientprotocol/codex-acp@2.12.1'));
});

test('unsupported ids are refused; local test agents are allowed', async () => {
  await assert.rejects(installAgent('tidak-didukung' as never), /not supported|tidak didukung/i);
  const u = await installAgent('agen-uji' as never);
  assert.equal(u.launch.cmd, process.execPath);
});

test('agent env (API keys) is stored owner-only and removed with the agent', () => {
  saveAgentEnv('opencode', { OPENCODE_API_KEY: 'k' });
  assert.deepEqual(agentEnv('opencode'), { OPENCODE_API_KEY: 'k' });
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(DIR, 'agen', 'opencode', 'env.json')).mode & 0o777, 0o600);
  removeAgent('opencode');
  assert.ok(!readInstalled().some((x) => x.id === 'opencode'));
  assert.deepEqual(agentEnv('opencode'), {});
});

test('.tar.gz agents (Claude Code, OpenCode on Linux and macOS) are unpacked, long PAX names included', async () => {
  const a = await installAgent('claude-acp');
  assert.ok(fs.existsSync(a.launch.cmd), a.launch.cmd);
  assert.equal(fs.readFileSync(a.launch.cmd, 'utf8'), '#!/bin/sh\necho fake tar\n');
  assert.equal(fs.readFileSync(path.join(DIR, 'agen', 'claude-acp', '0.113.0', longDir, 'x.txt'), 'utf8'), 'panjang');
});

test('a .tar.gz entry that points outside the agent folder is refused', async () => {
  const { untarGz } = await import('../src/agent/install.js');
  const to = fs.mkdtempSync(path.join(DIR, 'tar-'));
  const f = path.join(DIR, 'jahat.tar.gz');
  fs.writeFileSync(f, tgzJahat);
  await assert.rejects(untarGz(f, to), /outside/);
  assert.ok(!fs.existsSync(path.join(DIR, 'keluar.txt')));
});

test('agent ids are checked before any file is touched (remove .. would delete ~/.hypeframe)', () => {
  fs.writeFileSync(path.join(DIR, 'penanda.txt'), 'x');
  for (const bad of ['..', '../..', 'a/b', 'A', '', 'x'.repeat(41)]) assert.throws(() => removeAgent(bad), /agent id/i, bad);
  assert.ok(fs.existsSync(path.join(DIR, 'penanda.txt')));
});

test('an agent the user installed before (on PATH) is used instead of downloading it again', async () => {
  removeAgent('opencode');
  const bin = fs.mkdtempSync(path.join(DIR, 'bin-'));
  const own = path.join(bin, exe);
  fs.writeFileSync(own, '#!/bin/sh\necho mine\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath ?? ''}`;
  downloads = 0;
  try {
    const a = await installAgent('opencode');
    assert.equal(path.resolve(a.launch.cmd), path.resolve(own));
    assert.deepEqual(a.launch.args, ['acp']);
    assert.equal(a.own, true);
    assert.equal(downloads, 0, 'nothing downloaded');
    removeAgent('opencode');
    assert.ok(fs.existsSync(own), "removing it from HypeFrame keeps the user's own copy");
  } finally {
    process.env.PATH = oldPath;
  }
});

test('Claude Code login: a key already in the shell is used only after the user agrees, or with a notice', async () => {
  const { loginAgent } = await import('../src/agent/login.js');
  process.env.ANTHROPIC_API_KEY = 'sk-dari-shell';
  const said: string[] = [];
  try {
    await loginAgent('claude-acp', { ask: async () => 'sk-diketik', say: (s) => void said.push(s), confirm: async () => false });
    assert.equal(agentEnv('claude-acp').ANTHROPIC_API_KEY, 'sk-diketik');
    await loginAgent('claude-acp', { ask: async () => null, say: (s) => void said.push(s), confirm: async () => true });
    assert.equal(agentEnv('claude-acp').ANTHROPIC_API_KEY, 'sk-dari-shell');
    said.length = 0;
    saveAgentEnv('claude-acp', { ANTHROPIC_API_KEY: 'lama' });
    await loginAgent('claude-acp', { ask: async () => null, say: (s) => void said.push(s) });
    assert.equal(agentEnv('claude-acp').ANTHROPIC_API_KEY, 'sk-dari-shell');
    assert.ok(said.some((s) => /ANTHROPIC_API_KEY/.test(s)), 'without a way to ask, the user is told which key was used');
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test.after(() => {
  srv.close();
  fs.rmSync(DIR, { recursive: true, force: true });
});
