// Agents on Android run in a Linux mini (Ubuntu under Termux's proot-distro): the launch goes through proot-distro
// with the HypeFrame folder bound at the same path, the tool bridge is a bash + curl script, links the agent opens
// for its login reach the phone's browser, and installing on Android records Linux launches (OpenCode from the
// registry's glibc build, Codex from codex-acp's static Linux release, Antigravity from Google's own installer).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-linux-'));
process.env.HYPEFRAME_DIR = DIR;
const PREFIX = path.join(DIR, 'usr');
process.env.PREFIX = PREFIX;
const { linuxCommand, watchOpenRequests, openFile, BRIDGE_SH } = await import('../src/agent/linux.js');
const { agentSpawn } = await import('../src/agent/acp.js');
const { installAgent } = await import('../src/agent/install.js');
const { mcpServerFor } = await import('../src/agent/service.js');

test('a command runs inside the Linux mini through proot-distro, the HypeFrame folder bound at the same path', (t) => {
  const [cmd, args] = linuxCommand('/root/.local/bin/agy', ['acp'], { GEMINI_X: '1' });
  assert.equal(cmd, 'proot-distro');
  assert.deepEqual(args.slice(0, 6), ['login', 'ubuntu', '--shared-tmp', '--bind', `${DIR}:${DIR}`, '--']);
  assert.equal(args[6], '/bin/bash');
  assert.equal(args.length, 8, 'one script path, nothing for a shell to split');
  assert.ok(!/\s/.test(args[7]));
  const script = fs.readFileSync(args[7], 'utf8');
  assert.match(script, /^export GEMINI_X='1'$/m);
  assert.match(script, /^export DISPLAY=':0'$/m);
  assert.match(script, /^export HOME='\/root'$/m);
  assert.match(script, /^export BROWSER='.*xdg-open'$/m);
  assert.match(script, /^exec '\/root\/.local\/bin\/agy' 'acp'$/m);
  if (process.platform !== 'win32') assert.equal(fs.statSync(args[7]).mode & 0o077, 0, 'owner-only (keys may be in it)');
  // values with spaces and quotes survive (run the script for real where there is bash)
  if (process.platform === 'win32' || spawnSync('bash', ['--version']).status !== 0) return t.skip('running the script needs bash');
  const [, a2] = linuxCommand('/bin/sh', ['-c', 'printf "%s|%s" "$KUNCI" "$0"', "it's a b"], { KUNCI: `x "y" 'z' $HOME` });
  const r = spawnSync('bash', [a2[7]], { encoding: 'utf8' });
  assert.equal(r.stdout, `x "y" 'z' $HOME|it's a b`);
});

test('an agent marked linux is started through the Linux mini with its keys; others start as they are', () => {
  const linux = { id: 'opencode', name: 'OpenCode', version: '1', launch: { cmd: '/x/opencode', args: ['acp'], env: { A: '1' }, linux: true } };
  const [cmd, args, env] = agentSpawn(linux, { KUNCI: 'k' });
  assert.equal(cmd, 'proot-distro');
  const script = fs.readFileSync(args.at(-1) as string, 'utf8');
  assert.match(script, /^export A='1'$/m);
  assert.match(script, /^export KUNCI='k'$/m);
  assert.match(script, /^exec '\/x\/opencode' 'acp'$/m);
  assert.equal(env.KUNCI, undefined, 'keys go in the script inside, not the proot process');
  const plain = { ...linux, launch: { ...linux.launch, linux: undefined } };
  const [cmd2, args2, env2] = agentSpawn(plain, { KUNCI: 'k' });
  assert.deepEqual([cmd2, args2, env2.KUNCI, env2.A], ['/x/opencode', ['acp'], 'k', '1']);
});

test('the HypeFrame tools of a Linux-mini agent go through the bash bridge', () => {
  const s = mcpServerFor({ id: 'opencode', name: 'OpenCode', version: '1', launch: { cmd: 'x', args: [], env: {}, linux: true } }, 'http://127.0.0.1:5/agen/mcp/p/r', 'kunci', { command: process.execPath, args: ['b.mjs'], env: [] });
  assert.match(s.command, /hf-mcp-bridge$/);
  assert.deepEqual(s.args, []);
  assert.deepEqual(s.env, [{ name: 'HF_MCP_URL', value: 'http://127.0.0.1:5/agen/mcp/p/r' }, { name: 'HF_MCP_KUNCI', value: 'kunci' }]);
  const n = mcpServerFor({ id: 'x', name: 'X', version: '1', launch: { cmd: 'x', args: [], env: {} } }, 'u', 'k', { command: 'node', args: ['b.mjs'], env: [{ name: 'Z', value: '1' }] });
  assert.deepEqual([n.command, n.args, n.env.length], ['node', ['b.mjs'], 3]);
});

test('links an agent opens for its login reach the phone browser; other lines are ignored', async () => {
  const opened: string[] = [];
  const stop = watchOpenRequests((u) => void opened.push(u), 30);
  fs.appendFileSync(openFile(), 'https://accounts.google.com/o/oauth2/auth?x=1\nbukan tautan\n');
  fs.appendFileSync(openFile(), 'http://localhost:1455/auth/callback?code=y\n');
  await new Promise((ok) => setTimeout(ok, 200));
  stop();
  assert.deepEqual(opened, ['https://accounts.google.com/o/oauth2/auth?x=1', 'http://localhost:1455/auth/callback?code=y']);
});

test('the bash bridge passes each message to the engine with the key and prints the answers', async (t) => {
  if (process.platform === 'win32' || spawnSync('bash', ['--version']).status !== 0 || spawnSync('curl', ['--version']).status !== 0) return t.skip('needs bash and curl');
  const got: { auth?: string; body: string }[] = [];
  const srv = http.createServer(async (q, r) => {
    let body = '';
    for await (const c of q) body += c;
    got.push({ auth: q.headers.authorization, body });
    const m = JSON.parse(body);
    if (m.id === undefined) return r.writeHead(202).end();
    r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result: { ok: m.method } }));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const script = path.join(DIR, 'bridge.sh');
  fs.writeFileSync(script, BRIDGE_SH, { mode: 0o755 });
  const run = (url: string, input: string) =>
    new Promise<string>((ok) => {
      const p = spawn('bash', [script], { env: { ...process.env, HF_MCP_URL: url, HF_MCP_KUNCI: 'rahasia' } });
      let out = '';
      p.stdout.on('data', (d) => (out += d));
      p.on('close', () => ok(out));
      p.stdin.end(input);
    });
  const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/agen/mcp/p/r`;
  const out = await run(url, '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":"dua","method":"ping"}');
  srv.close();
  assert.deepEqual(out.trim().split('\n').map((l) => JSON.parse(l)), [
    { jsonrpc: '2.0', id: 1, result: { ok: 'tools/list' } },
    { jsonrpc: '2.0', id: 'dua', result: { ok: 'ping' } },
  ]);
  assert.ok(got.every((g) => g.auth === 'Bearer rahasia'));
  assert.equal(got.length, 3);
  // engine not running: a clear JSON-RPC error for the request, nothing for notifications
  const down = await run('http://127.0.0.1:9/agen/mcp/p/r', '{"jsonrpc":"2.0","id":7,"method":"tools/call"}\n');
  const e = JSON.parse(down.trim());
  assert.equal(e.id, 7);
  assert.match(e.error.message, /not running/);
});

// ---- setting the Linux mini up: checked from inside, never by guessing where proot-distro keeps its files
test('Linux mini setup: an Ubuntu that already exists is used (no second install), then apt; once ready, nothing runs', async () => {
  const { prepareLinux } = await import('../src/agent/linux.js');
  const bin = fs.mkdtempSync(path.join(DIR, 'pd-'));
  fs.writeFileSync(path.join(bin, process.platform === 'win32' ? 'proot-distro.exe' : 'proot-distro'), '#!/bin/sh\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  process.env.PATH = bin;
  const what = (cmd: string, args: string[]) => (cmd === 'proot-distro' && args[0] === 'install' ? 'install' : /apt-get/.test(fs.readFileSync(args.at(-1) as string, 'utf8')) ? 'apt' : /exec '\/bin\/true'/.test(fs.readFileSync(args.at(-1) as string, 'utf8')) ? 'cek' : `${cmd} ${args[0]}`);
  try {
    // the container is there (an earlier run, or made by hand) but setup did not finish
    const calls: string[] = [];
    prepareLinux(() => undefined, (cmd, args) => (calls.push(what(cmd, args)), true));
    assert.deepEqual(calls, ['cek', 'apt']);
    // ready: nothing runs again
    const again: string[] = [];
    prepareLinux(() => undefined, (cmd, args) => (again.push(what(cmd, args)), true));
    assert.deepEqual(again, []);
    // no container yet: installed, then apt
    fs.rmSync(path.join(DIR, 'linux', 'siap'), { force: true });
    const fresh: string[] = [];
    let made = false;
    prepareLinux(() => undefined, (cmd, args) => {
      const w = what(cmd, args);
      fresh.push(w);
      if (w === 'install') made = true;
      return w === 'cek' ? made : true;
    });
    assert.deepEqual(fresh, ['cek', 'install', 'apt']);
  } finally {
    process.env.PATH = oldPath;
  }
});

// ---- installing on Android: Linux launches
const fakeBin = Buffer.from('#!/bin/sh\necho fake\n');
function tarGz(name: string, body: Buffer): Buffer {
  const h = Buffer.alloc(512);
  h.write(name, 0);
  h.write('0000755\0', 100);
  h.write('0000000\0', 108);
  h.write('0000000\0', 116);
  h.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write('0', 156);
  h.write('ustar\0', 257);
  h.write('00', 263);
  let sum = 0;
  for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return zlib.gzipSync(Buffer.concat([h, body, Buffer.alloc((512 - (body.length % 512)) % 512), Buffer.alloc(1024)]));
}
const opencodeTgz = tarGz('opencode', fakeBin);
const codexTgz = tarGz('codex-acp', fakeBin);
const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
let port = 0;
const srv = http.createServer((q, r) => {
  const base = `http://127.0.0.1:${port}`;
  if (q.url === '/registry.json')
    return r.end(
      JSON.stringify({
        version: '1',
        agents: [
          { id: 'opencode', name: 'OpenCode', version: '2.4.3', distribution: { binary: { 'linux-aarch64': { archive: `${base}/opencode-linux-arm64.tar.gz`, cmd: './opencode', args: ['acp'], sha256: sha(opencodeTgz) }, 'windows-x86_64': { archive: `${base}/x.zip`, cmd: './opencode.exe', sha256: 'a'.repeat(64) } } } },
          { id: 'codex-acp', name: 'Codex', version: '2.12.1', distribution: { npx: { package: '@agentclientprotocol/codex-acp@2.12.1' } } },
          { id: 'antigravity-acp', name: 'Antigravity', version: '1.5.2', distribution: { binary: { 'linux-aarch64': { archive: `${base}/agy.zip`, cmd: './agy_acp_server.par', sha256: 'b'.repeat(64) } } } },
        ],
      }),
    );
  if (q.url === '/opencode-linux-arm64.tar.gz') return r.end(opencodeTgz);
  if (q.url === '/codex-release')
    return r.end(JSON.stringify({ tag_name: 'v0.9.1', assets: [{ name: 'codex-acp-0.9.1-x86_64-unknown-linux-musl.tar.gz', browser_download_url: `${base}/salah`, digest: `sha256:${'c'.repeat(64)}` }, { name: 'codex-acp-0.9.1-aarch64-unknown-linux-musl.tar.gz', browser_download_url: `${base}/codex-acp-arm64.tar.gz`, digest: `sha256:${sha(codexTgz)}` }] }));
  if (q.url === '/codex-acp-arm64.tar.gz') return r.end(codexTgz);
  r.writeHead(404).end();
});
await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
port = (srv.address() as AddressInfo).port;
process.env.HYPEFRAME_ACP_REGISTRY = `http://127.0.0.1:${port}/registry.json`;
process.env.HYPEFRAME_CODEX_ACP_RELEASE = `http://127.0.0.1:${port}/codex-release`;
const scripts: string[] = [];
const linux = { prepare: () => undefined, run: (s: string) => (scripts.push(s), true) };

test('on Android OpenCode comes from the registry Linux (glibc) build and runs in the Linux mini', async () => {
  const a = await installAgent('opencode', () => undefined, { android: true, linux, arch: 'arm64' });
  assert.equal(a.launch.linux, true);
  assert.deepEqual(a.launch.args, ['acp']);
  assert.ok(fs.existsSync(a.launch.cmd));
  assert.ok(a.launch.cmd.startsWith(path.join(DIR, 'agen', 'opencode')));
});

test('on Android Codex is codex-acp from its static Linux (musl, arm64) release, checked against its sha256', async () => {
  const a = await installAgent('codex-acp', () => undefined, { android: true, linux, arch: 'arm64' });
  assert.equal(a.launch.linux, true);
  assert.equal(path.basename(a.launch.cmd), 'codex-acp');
  assert.equal(fs.readFileSync(a.launch.cmd, 'utf8'), fakeBin.toString());
  assert.equal(a.version, '0.9.1');
});

test("on Android Antigravity is installed inside the Linux mini with Google's own installer and runs as agy acp", async () => {
  const a = await installAgent('antigravity-acp', () => undefined, { android: true, linux, arch: 'arm64' });
  assert.match(scripts.at(-1) ?? '', /curl -fsSL https:\/\/antigravity\.google\/cli\/install\.sh \| bash/);
  // checked inside the Linux mini (agy can be a link that only resolves there)
  assert.match(scripts.at(-1) ?? '', /test -x \/root\/\.local\/bin\/agy/);
  assert.deepEqual([a.launch.cmd, a.launch.args, a.launch.linux], ['/root/.local/bin/agy', ['acp'], true]);
  // the installer finished but agy is not there: a clear error
  await assert.rejects(installAgent('antigravity-acp', () => undefined, { android: true, linux: { prepare: () => undefined, run: () => false }, arch: 'arm64' }), /Antigravity/);
});

test.after(() => {
  srv.close();
  fs.rmSync(DIR, { recursive: true, force: true });
});
