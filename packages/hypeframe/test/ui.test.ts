// Terminal output: secrets masked, both languages complete, the log file is plain text.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hf-ui-'));
process.env.HYPEFRAME_DIR = DIR;
const { mask, log, setSilent } = await import('../src/ui/log.js');
const { lang, resetLang, t } = await import('../src/ui/locale.js');
const { plain } = await import('../src/ui/theme.js');
const { bytes, table } = await import('../src/util/format.js');
const { PAIRING_LINK, WEB_ORIGIN } = await import('../src/util/open.js');

test('tokens and tickets are masked', () => {
  const s = mask(`token hfm_${'a'.repeat(43)} npm_${'b'.repeat(36)} ghp_${'c'.repeat(36)} v1.${'d'.repeat(30)}.${'e'.repeat(43)}`);
  assert.ok(!/a{20}|b{20}|c{20}|e{20}/.test(s), s);
  assert.match(s, /hfm_…/);
});

test('the log file gets plain, masked lines', () => {
  setSilent(true);
  log.ok(`ready hfm_${'z'.repeat(43)}`);
  const text = fs.readFileSync(path.join(DIR, 'log', 'hypeframe.log'), 'utf8');
  assert.match(text, /OK {4}ready hfm_…/);
  assert.ok(!text.includes('\x1b['));
  assert.ok(!text.includes('z'.repeat(20)));
});

test('language: HYPEFRAME_LANG pins it; both dictionaries fill every placeholder', () => {
  process.env.HYPEFRAME_LANG = 'en';
  resetLang();
  assert.equal(lang(), 'en');
  assert.equal(t('clean.done', { size: '1 MB' }), 'Freed 1 MB.');
  process.env.HYPEFRAME_LANG = 'id';
  resetLang();
  assert.equal(t('clean.done', { size: '1 MB' }), 'Ruang dibersihkan: 1 MB.');
  assert.equal(t('pair.expired'), 'Kode sudah kedaluwarsa. Jalankan lagi: npx hypeframe');
});

test('openers only accept the pairing link and a bare web origin', () => {
  assert.ok(PAIRING_LINK.test('https://hype-frame.com/sambung?kode=KJ4M-7QXP'));
  assert.ok(!PAIRING_LINK.test('https://hype-frame.com/sambung?kode=KJ4M-7QXP&x=|calc'));
  assert.ok(!PAIRING_LINK.test('https://x/a|calc'));
  assert.ok(WEB_ORIGIN.test('https://hype-frame.com'));
  assert.ok(!WEB_ORIGIN.test('https://hype-frame.com/a b'));
  assert.ok(!WEB_ORIGIN.test('file:///C:/Windows/System32/calc.exe'));
});

test('formatting helpers', () => {
  assert.equal(bytes(0), '0 B');
  assert.equal(bytes(1536), '1.5 KB');
  assert.equal(bytes(5 * 1024 ** 3), '5.0 GB');
  assert.equal(plain(table([['a', '1'], ['long', '2']])), '  a     1\n  long  2');
});

test.after(() => fs.rmSync(DIR, { recursive: true, force: true }));
