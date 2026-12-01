// `hypeframe status`: who this device belongs to and what it can do. Also the header above the menu.
import fs from 'node:fs';
import path from 'node:path';
import { maskEmail, readAccount } from '../../config/account.js';
import { runningPid } from '../../config/lock.js';
import { cacheDir } from '../../config/paths.js';
import { osName, resolveSettings } from '../../config/settings.js';
import { VERSION } from '../../config/version.js';
import { findChrome } from '../../render/chrome.js';
import { t } from '../../ui/locale.js';
import { color, icon } from '../../ui/theme.js';
import { table } from '../../util/format.js';
import { runtimeLabel } from '../../util/runtime.js';
import type { Args } from '../args.js';
import { readHistory } from './history.js';

export function statusRows(args?: Args): [string, string][] {
  const s = resolveSettings(args?.flags);
  const a = readAccount();
  const pid = runningPid();
  const chrome = findChrome() || fs.existsSync(path.join(cacheDir(), 'chrome'));
  const recent = readHistory();
  const k = (key: Parameters<typeof t>[0]) => color.muted(t(key));
  return [
    [k('status.account'), a && a.gateway === s.gateway ? `${color.ok(icon.ok)} ${maskEmail(a.email)}` : `${color.warn(icon.warn)} ${t('status.notPaired')}`],
    [k('status.engine'), pid ? `${color.ok(icon.info)} ${t('status.running', { pid })}` : color.muted(t('status.stopped'))],
    [k('status.device'), `${s.name} ${color.muted(`(${osName()})`)}`],
    [k('status.render'), `${chrome ? 'Chrome' : color.muted(t('status.chromeLater'))} ${color.muted(icon.dot)} ${t('status.gpu')} ${s.gpu ? color.ok(t('status.on')) : color.muted(t('status.off'))}`],
    [k('status.recent'), recent.length ? t('status.recentCount', { n: recent.length }) : color.muted('-')],
    [k('status.version'), `${VERSION} ${color.muted(icon.dot)} ${runtimeLabel()}`],
  ];
}

export function status(args: Args) {
  console.log('');
  console.log(table(statusRows(args)));
  console.log('');
}
