// `hypeframe config`: device name, GPU, language, gateway and web addresses.
//   hypeframe config                         interactive (terminal) or print (scripts)
//   hypeframe config --name Laptop --gpu --language id
import * as p from '@clack/prompts';
import { readSettings, resolveSettings, saveSettings, type Settings } from '../../config/settings.js';
import { lang, resetLang, t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color } from '../../ui/theme.js';
import { table } from '../../util/format.js';
import { webOrigin } from '../../engine/pairing.js';
import { isAndroid } from '../../util/which.js';
import type { Args } from '../args.js';

function print() {
  const s = resolveSettings();
  const saved = readSettings();
  console.log('');
  console.log(
    table([
      [color.muted(t('config.name')), s.name],
      [color.muted('GPU'), s.gpu ? t('status.on') : t('status.off')],
      [color.muted(t('config.language')), saved.language ?? `auto (${lang()})`],
      [color.muted('Gateway'), s.gateway],
      [color.muted('Web'), s.web],
    ]),
  );
  console.log('');
}

export async function config(args: Args) {
  const f = args.flags;
  const patch: Settings = {};
  if (f.name) patch.name = f.name.slice(0, 40);
  if (f.gpu !== undefined) patch.gpu = f.gpu;
  if (f.language) {
    if (!['id', 'en', 'auto'].includes(f.language)) return log.error('--language id | en | auto');
    patch.language = f.language as Settings['language'];
  }
  for (const k of ['gateway', 'web'] as const) {
    if (!f[k]) continue;
    if (!webOrigin(f[k] as string)) return log.error(t('pair.badWeb'));
    patch[k] = (f[k] as string).replace(/\/+$/, '');
  }
  if (Object.keys(patch).length) {
    saveSettings(patch);
    resetLang();
    log.ok(t('config.saved'));
    return print();
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) return print();

  const s = resolveSettings();
  const name = await p.text({ message: t('config.name'), initialValue: s.name, validate: (v) => (v && v.trim() ? undefined : '—') });
  if (p.isCancel(name)) return;
  // (phones: not asked, Termux's Chromium cannot use the phone's GPU; see resolveSettings)
  const gpu = isAndroid() ? false : await p.confirm({ message: t('config.gpu'), initialValue: s.gpu });
  if (p.isCancel(gpu)) return;
  const language = await p.select({
    message: t('config.language'),
    initialValue: readSettings().language ?? 'auto',
    options: [
      { value: 'auto', label: t('config.auto') },
      { value: 'id', label: 'Bahasa Indonesia' },
      { value: 'en', label: 'English' },
    ],
  });
  if (p.isCancel(language)) return;
  saveSettings({ name: String(name).trim().slice(0, 40), gpu: !!gpu, language: language as Settings['language'] });
  resetLang();
  log.ok(t('config.saved'));
  log.detail(t('config.restart'));
}
