// OpenCode with the user's own API (any OpenAI-compatible address + key): HypeFrame writes its own opencode.json
// (OpenCode reads it from the folder its sessions run in, and OPENCODE_CONFIG points at it), the key stays in the
// agent's owner-only env.json and the file only refers to it ({env:...}); the model list comes from <url>/models.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-ocapi-'));
process.env.HYPEFRAME_DIR = DIR;
const { saveOpencodeApi, removeOpencodeApi, fetchApiModels, opencodeApi, OPENCODE_KEY } = await import('../src/agent/opencode.js');
const { agentEnv } = await import('../src/agent/store.js');

test('saving the own API: config with the address and models, the key only as an env reference; read back; removed', () => {
  const f = saveOpencodeApi({ url: 'https://llm.contoh.id/v1/', key: 'sk-rahasia-123', models: ['qwen3-coder', 'llama-4'], name: 'Server saya' });
  const text = fs.readFileSync(f, 'utf8');
  assert.ok(!text.includes('sk-rahasia-123'), 'the key is never written to the config file');
  const c = JSON.parse(text);
  const p = c.provider.hypeframe;
  assert.equal(p.npm, '@ai-sdk/openai-compatible');
  assert.equal(p.name, 'Server saya');
  assert.equal(p.options.baseURL, 'https://llm.contoh.id/v1');
  assert.equal(p.options.apiKey, `{env:${OPENCODE_KEY}}`);
  assert.deepEqual(Object.keys(p.models), ['qwen3-coder', 'llama-4']);
  assert.equal(c.model, 'hypeframe/qwen3-coder');
  // the config sits in the HypeFrame folder (an ancestor of every session folder) and OPENCODE_CONFIG points at it
  assert.equal(path.dirname(f), DIR);
  assert.equal(agentEnv('opencode')[OPENCODE_KEY], 'sk-rahasia-123');
  assert.equal(agentEnv('opencode').OPENCODE_CONFIG, f);
  assert.deepEqual(opencodeApi(), { url: 'https://llm.contoh.id/v1', name: 'Server saya', model: 'qwen3-coder' });
  removeOpencodeApi();
  assert.equal(fs.existsSync(f), false);
  assert.equal(agentEnv('opencode')[OPENCODE_KEY], undefined);
  assert.equal(opencodeApi(), null);
});

test('only web addresses are accepted, and at least one model', () => {
  assert.throws(() => saveOpencodeApi({ url: 'file:///etc/passwd', key: 'x', models: ['m'] }), /http/);
  assert.throws(() => saveOpencodeApi({ url: 'https://x.id/v1', key: 'x', models: [] }), /model/i);
  // an address without a key (a local server) is fine
  const f = saveOpencodeApi({ url: 'http://127.0.0.1:11434/v1', key: '', models: ['llama3'] });
  assert.equal(JSON.parse(fs.readFileSync(f, 'utf8')).provider.hypeframe.options.apiKey, undefined);
  removeOpencodeApi();
});

test('the model list comes from <url>/models with the key; a refused or broken answer gives an empty list', async () => {
  let auth = '';
  const srv = http.createServer((q, r) => {
    auth = String(q.headers.authorization ?? '');
    if (q.url === '/v1/models' && auth === 'Bearer kunci-benar') return r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'b-model' }, { id: 'a-model' }, { id: 'b-model' }] }));
    r.writeHead(401).end('{"error":"no"}');
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/v1`;
  try {
    assert.deepEqual(await fetchApiModels(base, 'kunci-benar'), ['a-model', 'b-model']);
    assert.equal(auth, 'Bearer kunci-benar');
    assert.deepEqual(await fetchApiModels(base, 'salah'), []);
  } finally {
    srv.close();
  }
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
