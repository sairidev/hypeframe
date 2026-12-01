// Pairing against a fake gateway.
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';

process.env.HYPEFRAME_LANG = 'id';
const { pair } = await import('../src/engine/pairing.js');
const { plain } = await import('../src/ui/theme.js');

type Step = [number, Record<string, unknown>];

/** Fake gateway: /mesin/kode, then /mesin/token answers from the list of steps. */
function fakeGateway(steps: Step[]) {
  const seen: { route: string; body: Record<string, unknown> }[] = [];
  const srv = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    seen.push({ route: req.url || '', body: JSON.parse(body || '{}') });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/mesin/kode') return res.end(JSON.stringify({ kode: 'KJ4M-7QXP', rahasia: 'r'.repeat(43), berlaku: 600, tautan: 'https://hf.contoh.id/sambung?kode=KJ4M-7QXP' }));
    const [code, out] = steps.shift() || [410, { error: 'kedaluwarsa' }];
    res.statusCode = code;
    res.end(JSON.stringify(out));
  });
  return new Promise<{ srv: http.Server; seen: typeof seen; url: string }>((ok) =>
    srv.listen(0, '127.0.0.1', () => ok({ srv, seen, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` })),
  );
}

const base = { name: 'PC', os: 'windows', version: '0.2.0', print: () => undefined, openBrowser: () => undefined, interval: 10 };

test('pairing: the code is printed, approval is awaited, the token arrives without ever being printed', async () => {
  const token = `hfm_${'t'.repeat(43)}`;
  const g = await fakeGateway([[202, { status: 'menunggu' }], [202, { status: 'menunggu' }], [200, { token, id: 'm_0123456789abcdef', email: 'rafi@gmail.com' }]]);
  const printed: string[] = [];
  const opened: string[] = [];
  const result = await pair({ ...base, gateway: g.url, web: 'https://hf.contoh.id', name: 'LAPTOP-RAFI', print: (s) => printed.push(s), openBrowser: (u) => opened.push(u) });
  g.srv.close();
  assert.deepEqual(result, { token, id: 'm_0123456789abcdef', email: 'rafi@gmail.com' });
  assert.ok(printed.some((s) => s.includes('KJ4M-7QXP') && s.includes('https://hf.contoh.id/sambung?kode=KJ4M-7QXP') && s.includes('Sambungkan')), printed.join('\n'));
  assert.ok(!printed.join('\n').includes(token));
  assert.deepEqual(opened, ['https://hf.contoh.id/sambung?kode=KJ4M-7QXP']);
  assert.deepEqual(g.seen[0].body, { nama: 'LAPTOP-RAFI', os: 'windows', versi: '0.2.0' });
  assert.equal(g.seen.filter((d) => d.route === '/mesin/token').length, 3);
});

test('pairing: an expired code (410) gives a clear error', async () => {
  const g = await fakeGateway([[202, { status: 'menunggu' }], [410, { error: 'kedaluwarsa' }]]);
  await assert.rejects(pair({ ...base, gateway: g.url, web: 'https://hf.contoh.id' }), { message: 'Kode sudah kedaluwarsa. Jalankan lagi: npx hypeframe' });
  g.srv.close();
});

/** Hostile gateway: a link with shell commands and terminal control characters. */
function hostileGateway(code: string) {
  const srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.url === '/mesin/kode') return res.end(JSON.stringify({ kode: code, rahasia: 'r'.repeat(43), berlaku: 600, tautan: 'https://x/a|calc\u001b[2J&del /q *' }));
    res.statusCode = 202;
    res.end('{"status":"menunggu"}');
  });
  return new Promise<{ srv: http.Server; url: string }>((ok) => srv.listen(0, '127.0.0.1', () => ok({ srv, url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}` })));
}

test('the gateway link is never used: it is built from the web address + a valid code', async () => {
  const g = await hostileGateway('KJ4M-7QXP');
  const printed: string[] = [];
  const opened: string[] = [];
  const stop = new AbortController();
  const run = pair({ ...base, gateway: g.url, web: 'https://hf.contoh.id/', print: (s) => printed.push(s), openBrowser: (u) => opened.push(u), signal: stop.signal }).catch(() => undefined);
  await new Promise((ok) => setTimeout(ok, 150));
  stop.abort();
  await run;
  g.srv.close();
  assert.deepEqual(opened, ['https://hf.contoh.id/sambung?kode=KJ4M-7QXP']);
  // our own color codes removed, any control character left would come from the gateway
  const text = plain(printed.join(''));
  assert.ok(!text.includes('calc') && !/[\u0000-\u001f]/.test(text), text);
});

test('an invalid code from the gateway is refused', async () => {
  const g = await hostileGateway('X|calc');
  await assert.rejects(pair({ ...base, gateway: g.url, web: 'https://hf.contoh.id' }), { message: 'Gateway mengirim kode yang tidak sah.' });
  g.srv.close();
});

test('an invalid web address is refused', async () => {
  await assert.rejects(pair({ ...base, gateway: 'http://127.0.0.1:1', web: 'javascript:alert(1)' }), { message: 'Alamat HypeFrame Web tidak sah.' });
});
