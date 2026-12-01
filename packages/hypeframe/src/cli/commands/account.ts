// `hypeframe login` / `hypeframe logout`.
import { deleteAccount, maskEmail, readAccount } from '../../config/account.js';
import { resolveSettings } from '../../config/settings.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color } from '../../ui/theme.js';
import type { Args } from '../args.js';
import { pairDevice } from './start.js';

export async function login(args: Args) {
  const s = resolveSettings(args.flags);
  const a = readAccount();
  if (a && a.gateway === s.gateway) {
    log.ok(t('pair.done', { email: color.bold(maskEmail(a.email)) }));
    log.detail(t('login.already'));
    return;
  }
  await pairDevice(s, args.flags.noBrowser);
}

export function logout() {
  deleteAccount();
  log.ok(t('logout.done'));
}
