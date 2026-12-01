// Small wordmark shown above the menu, the help and when the engine starts.
import { VERSION } from '../config/version.js';
import { t } from './locale.js';
import { color } from './theme.js';

export function banner(): string {
  const mark = color.brand('◆');
  return `\n  ${mark} ${color.bold('hypeframe')} ${color.muted(`v${VERSION}`)}\n  ${color.muted(t('banner.tagline'))}\n`;
}
