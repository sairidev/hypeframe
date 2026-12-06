// The engine on Google Colab (and other Linux machines where it runs as root): Chrome starts without its sandbox there
// (it refuses to run as root otherwise), Colab is recognised from its environment, and the device gets a stable name
// instead of Colab's random host name.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-colab-'));
process.env.HYPEFRAME_DIR = DIR;
const { chromePlatformArgs, runsAsRoot } = await import('../src/render/chrome.js');
const { isColab } = await import('../src/util/which.js');
const { resolveSettings, saveSettings } = await import('../src/config/settings.js');

test('root on Linux is recognised; other systems and users are not', () => {
  assert.equal(runsAsRoot('linux', 0), true);
  assert.equal(runsAsRoot('linux', 1000), false);
  assert.equal(runsAsRoot('darwin', 0), false);
  assert.equal(runsAsRoot('win32', undefined), false);
});

test('Chrome as root on Linux starts without its sandbox and without /dev/shm; a normal user keeps the defaults', () => {
  assert.deepEqual(chromePlatformArgs(false, true), ['--no-sandbox', '--disable-dev-shm-usage']);
  assert.deepEqual(chromePlatformArgs(false, false), []);
  // Android keeps its own list (no-sandbox comes from ANDROID_ARGS, not twice)
  const android = chromePlatformArgs(true, true);
  assert.equal(android.filter((a) => a === '--no-sandbox').length, 1);
});

test('Colab is recognised from the runtime or from the HypeFrame notebook', () => {
  assert.equal(isColab({ COLAB_RELEASE_TAG: 'release-colab_20261201-060116_RC00' }), true);
  assert.equal(isColab({ HYPEFRAME_COLAB: '1' }), true);
  assert.equal(isColab({ HYPEFRAME_COLAB: '0' }), false);
  assert.equal(isColab({}), false);
});

test('on Colab the device is named "Google Colab" unless the user chose a name', () => {
  const old = process.env.HYPEFRAME_COLAB;
  process.env.HYPEFRAME_COLAB = '1';
  try {
    assert.equal(resolveSettings({}, false).name, 'Google Colab');
    assert.equal(resolveSettings({ name: 'Colab Rani' }, false).name, 'Colab Rani');
    saveSettings({ name: 'Colab kantor' });
    assert.equal(resolveSettings({}, false).name, 'Colab kantor');
  } finally {
    if (old === undefined) delete process.env.HYPEFRAME_COLAB;
    else process.env.HYPEFRAME_COLAB = old;
    fs.rmSync(DIR, { recursive: true, force: true });
  }
});
