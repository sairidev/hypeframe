// Phones: renders by the phone's own Chrome over Wireless debugging (render/chromeHp.ts). adb is a stand-in here (it
// answers like Android's adb); Chrome's DevTools is a small HTTP server answering /json/version.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-chromehp-'));
process.env.HYPEFRAME_DIR = DIR;
const hp = await import('../src/render/chromeHp.js');
const { renderHpMode, saveSettings } = await import('../src/config/settings.js');

/** A stand-in adb: `state` decides the answers; every call is recorded. */
function fakeAdb(state: { devices?: string[]; connectOk?: number[]; mdns?: string; forwards?: string; forwardPort?: number; pairOk?: boolean }) {
  const calls: string[][] = [];
  const adb: import('../src/render/chromeHp.js').Adb = (args) => {
    calls.push(args);
    const [a, b] = args;
    if (a === 'devices') return { code: 0, out: `List of devices attached\n${(state.devices ?? []).join('\n')}\n` };
    if (a === 'connect') {
      const port = Number(b.split(':')[1]);
      if (state.connectOk?.includes(port)) {
        state.devices = [...(state.devices ?? []), `${b}\tdevice`];
        return { code: 0, out: `connected to ${b}` };
      }
      return { code: 1, out: `failed to connect to '${b}': Connection refused` };
    }
    if (a === 'mdns') return { code: 0, out: state.mdns ?? 'List of discovered mdns services\n' };
    if (a === 'pair') return state.pairOk ? { code: 0, out: `Successfully paired to ${b} [guid=adb-ABC]` } : { code: 1, out: 'Failed: Wrong password or connection was dropped.' };
    if (a === 'forward' && b === '--list') return { code: 0, out: state.forwards ?? '' };
    if (a === '-s' && args[2] === 'forward') return { code: 0, out: `${state.forwardPort ?? 0}\n` };
    if (a === '-s' && args[2] === 'shell') return { code: 0, out: 'Starting: Intent { act=android.intent.action.VIEW }' };
    return { code: 1, out: `unknown ${args.join(' ')}` };
  };
  return { adb, calls };
}

test('the ports a phone announces for Wireless debugging are read from adb mdns services', () => {
  const out = [
    'List of discovered mdns services',
    'adb-R5CT1234-AbCdEf\t_adb-tls-connect._tcp\t192.168.1.7:41235',
    'adb-R5CT1234-AbCdEf\t_adb-tls-pairing._tcp\t192.168.1.7:37123',
    // older adb: the name and type in one column
    'adb-R5CT1234-AbCdEf._adb-tls-connect._tcp.   192.168.1.7:41999',
    'nonsense line',
  ].join('\n');
  assert.deepEqual(hp.parseMdns(out), { connect: [41235, 41999], pairing: [37123] });
});

test('the phone over Wireless debugging: 127.0.0.1:<port> first, only devices that allowed debugging', () => {
  assert.equal(hp.connectedSerial(fakeAdb({ devices: ['adb-X._adb-tls-connect._tcp\tdevice', '127.0.0.1:41235\tdevice'] }).adb), '127.0.0.1:41235');
  assert.equal(hp.connectedSerial(fakeAdb({ devices: ['127.0.0.1:41235\tunauthorized', 'emulator-5554\toffline'] }).adb), null);
  assert.equal(hp.connectedSerial(fakeAdb({ devices: ['adb-X._adb-tls-connect._tcp\tdevice'] }).adb), 'adb-X._adb-tls-connect._tcp');
});

test('pairing takes a port and a 6-digit code and says whether it worked', () => {
  assert.equal(hp.pairPhone(37123, '12345', fakeAdb({ pairOk: true }).adb).ok, false, 'the code is 6 digits');
  assert.equal(hp.pairPhone(99999, '123456', fakeAdb({ pairOk: true }).adb).ok, false, 'a real port');
  const ok = fakeAdb({ pairOk: true });
  assert.equal(hp.pairPhone(37123, '123456', ok.adb).ok, true);
  assert.deepEqual(ok.calls[0], ['pair', '127.0.0.1:37123', '123456']);
  assert.equal(hp.pairPhone(37123, '123456', fakeAdb({ pairOk: false }).adb).ok, false);
});

test('connecting: already connected, the port that worked last, then the ports the phone announces; the working port is remembered', () => {
  // already connected: nothing else is tried
  const already = fakeAdb({ devices: ['127.0.0.1:41000\tdevice'] });
  assert.equal(hp.ensureConnected({ adb: already.adb, lastPort: 40000 }), '127.0.0.1:41000');
  assert.ok(!already.calls.some((c) => c[0] === 'connect'));
  // the last port still works
  const remembered: number[] = [];
  assert.equal(hp.ensureConnected({ adb: fakeAdb({ connectOk: [40000] }).adb, lastPort: 40000, remember: (p) => remembered.push(p) }), '127.0.0.1:40000');
  assert.deepEqual(remembered, [40000]);
  // Wireless debugging turned on again: a new port, found through mDNS
  remembered.length = 0;
  const moved = fakeAdb({ connectOk: [41235], mdns: 'adb-X\t_adb-tls-connect._tcp\t192.168.1.7:41235\n' });
  assert.equal(hp.ensureConnected({ adb: moved.adb, lastPort: 40000, remember: (p) => remembered.push(p) }), '127.0.0.1:41235');
  assert.deepEqual(remembered, [41235]);
  // nothing works: null (the user types the port)
  assert.equal(hp.ensureConnected({ adb: fakeAdb({}).adb, lastPort: 40000 }), null);
});

test("the phone's Chrome: each missing step is named (adb, connection)", async () => {
  await assert.rejects(hp.chromeHp({ adb: fakeAdb({}).adb, installed: () => false }), (e: InstanceType<typeof hp.ChromeHpError>) => e.step === 'adb');
  await assert.rejects(hp.chromeHp({ adb: fakeAdb({}).adb, installed: () => true }), (e: InstanceType<typeof hp.ChromeHpError>) => e.step === 'connect' && /Wireless debugging/.test(e.message));
});

test("the phone's Chrome: DevTools forwarded once and reused; Chrome started when its socket is not there", async () => {
  // Chrome's DevTools (Android leaves the browser endpoint out of /json/version)
  let up = false;
  const devtools = http.createServer((req, res) => {
    if (!up || req.url !== '/json/version') return res.writeHead(404), res.end();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ 'Android-Package': 'com.android.chrome', Browser: 'Chrome/131.0.6778.39', 'Protocol-Version': '1.3' }));
  });
  await new Promise<void>((ok) => devtools.listen(0, '127.0.0.1', ok));
  const port = (devtools.address() as AddressInfo).port;
  try {
    // not running: am start opens Chrome, then the socket answers
    const f = fakeAdb({ devices: ['127.0.0.1:41235\tdevice'], forwardPort: port });
    const started = hp.chromeHp({
      adb: (args) => {
        const r = f.adb(args);
        if (args[2] === 'shell') up = true;
        return r;
      },
      installed: () => true,
    });
    const r = await started;
    assert.equal(r.endpoint, `ws://127.0.0.1:${port}/devtools/browser`);
    assert.equal(r.version, '131.0.6778.39');
    assert.ok(f.calls.some((c) => c.includes('am') && c.includes('com.android.chrome')), 'Chrome was started');
    // a forward that is already there is reused, not added again
    const again = fakeAdb({ devices: ['127.0.0.1:41235\tdevice'], forwards: `127.0.0.1:41235 tcp:${port} localabstract:chrome_devtools_remote\n` });
    await hp.chromeHp({ adb: again.adb, installed: () => true });
    assert.ok(!again.calls.some((c) => c[0] === '-s' && c[2] === 'forward'), 'no second forward');
    // Chrome never opens its socket: a clear error naming USB debugging
    up = false;
    await assert.rejects(
      hp.chromeHp({ adb: fakeAdb({ devices: ['127.0.0.1:41235\tdevice'], forwardPort: port }).adb, installed: () => true, waitMs: 1500 }),
      (e: InstanceType<typeof hp.ChromeHpError>) => e.step === 'chrome' && /USB debugging/.test(e.message),
    );
  } finally {
    devtools.close();
  }
});

test('where videos are made on a phone: the browser by default, the phone Chrome when chosen; computers start their own Chrome', () => {
  assert.equal(renderHpMode(false), null);
  assert.equal(renderHpMode(true), 'browser');
  saveSettings({ renderHp: 'chrome' });
  assert.equal(renderHpMode(true), 'chrome');
  saveSettings({ renderHp: 'browser' });
  assert.equal(renderHpMode(true), 'browser');
});

test('the web learns the help command for the phone Chrome', async () => {
  const { renderHelp } = await import('../src/render/chrome.js');
  assert.equal(renderHelp('Chrome HP belum tersambung', { android: true, miniReady: false, chromeHp: true }).renderSaran, 'hypeframe chrome-hp');
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
