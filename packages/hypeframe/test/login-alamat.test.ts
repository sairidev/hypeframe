// Signing an agent in from HypeFrame Web when the engine runs on another device (Google Colab, a server): Antigravity's
// Google page (and Codex's ChatGPT page) sends the browser back to the agent at 127.0.0.1 on the engine's device, which
// the user's browser cannot open. The web pastes that address and the engine opens it on its own device, but only the
// agent's own return address with the sign-in's own `state`.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-login-alamat-'));
process.env.HYPEFRAME_DIR = DIR;
const { loopbackRedirect, callbackFor, openCallback } = await import('../src/agent/login.js');

const google = (redirect: string, state = 'igrfxsAbc123') =>
  `https://accounts.google.com/o/oauth2/v2/auth?response_type=code&client_id=x.apps.googleusercontent.com&redirect_uri=${encodeURIComponent(redirect)}&scope=openid&state=${state}&code_challenge=abc&code_challenge_method=S256`;
const LINK = google('http://127.0.0.1:56741/');
const BACK = 'http://127.0.0.1:56741/?state=igrfxsAbc123&iss=https://accounts.google.com&code=4/0AUn6Hd_contoh&scope=email';

test('a sign-in link that returns to 127.0.0.1 or localhost on this device is recognised; others are not', () => {
  const r = loopbackRedirect(LINK);
  assert.equal(r?.base.port, '56741');
  assert.equal(r?.state, 'igrfxsAbc123');
  assert.equal(loopbackRedirect(google('http://localhost:1455/auth/callback'))?.base.pathname, '/auth/callback');
  // Google's own code page, an https or remote return address, or no port: not a return to this device
  assert.equal(loopbackRedirect(google('https://codeassist.google.com/authcode')), null);
  assert.equal(loopbackRedirect(google('https://127.0.0.1:56741/')), null);
  assert.equal(loopbackRedirect(google('http://192.168.1.5:56741/')), null);
  assert.equal(loopbackRedirect(google('http://127.0.0.1/')), null);
  assert.equal(loopbackRedirect('https://accounts.google.com/o/oauth2/v2/auth?client_id=x'), null);
  assert.equal(loopbackRedirect('bukan tautan'), null);
});

test('the pasted address is accepted only as the agent return address of this sign-in', () => {
  assert.equal(callbackFor(BACK, LINK), BACK);
  assert.equal(callbackFor(`  ${BACK}  `, LINK), BACK);
  // copied without http://
  assert.equal(callbackFor(BACK.replace('http://', ''), LINK), BACK);
  // another port, host, path or scheme
  assert.equal(callbackFor(BACK.replace('56741', '56742'), LINK), null);
  assert.equal(callbackFor(BACK.replace('127.0.0.1', '127.0.0.2'), LINK), null);
  assert.equal(callbackFor(BACK.replace('127.0.0.1:56741', 'contoh.com:56741'), LINK), null);
  assert.equal(callbackFor(BACK.replace('56741/', '56741/admin'), LINK), null);
  assert.equal(callbackFor(BACK.replace('http://', 'https://'), LINK), null);
  assert.equal(callbackFor(BACK.replace('http://', 'http://user@'), LINK), null);
  // another sign-in's state, no code, just the code, too long
  assert.equal(callbackFor(BACK.replace('igrfxsAbc123', 'lain'), LINK), null);
  assert.equal(callbackFor('http://127.0.0.1:56741/?state=igrfxsAbc123', LINK), null);
  assert.equal(callbackFor('4/0AUn6Hd_contoh', LINK), null);
  assert.equal(callbackFor(`${BACK}&x=${'a'.repeat(4000)}`, LINK), null);
  // a sign-in that does not return to this device takes no address
  assert.equal(callbackFor(BACK, google('https://codeassist.google.com/authcode')), null);
  // the user cancelled on Google's page: the agent is told so
  assert.equal(callbackFor('http://127.0.0.1:56741/?state=igrfxsAbc123&error=access_denied', LINK), 'http://127.0.0.1:56741/?state=igrfxsAbc123&error=access_denied');
});

test('the return address is opened on this device and the agent answer is returned', async () => {
  let seen = '';
  const server = http.createServer((req, res) => ((seen = req.url ?? ''), res.end('Authentication successful')));
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as { port: number }).port;
  try {
    const link = google(`http://127.0.0.1:${port}/`);
    const back = callbackFor(`http://127.0.0.1:${port}/?state=igrfxsAbc123&code=4/kode`, link);
    assert.ok(back);
    assert.equal(await openCallback(back), 200);
    assert.equal(new URL(seen, 'http://x').searchParams.get('code'), '4/kode');
  } finally {
    server.close();
  }
  // nobody listening any more (the agent stopped): an error, not a hang
  await assert.rejects(openCallback(`http://127.0.0.1:${port}/?state=s&code=c`, 3000));
  fs.rmSync(DIR, { recursive: true, force: true });
});
