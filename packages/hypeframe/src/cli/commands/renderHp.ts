// Phones: where videos are made (Settings > "Videos on the phone", `hypeframe chrome-hp`).
//   In the phone's browser (default): HypeFrame Web renders in its own tab with the phone's GPU; this engine is for the
//   AI agents. By this engine: the phone's Chrome, driven over Wireless debugging (render/chromeHp.ts), set up once here.
import { spawnSync } from 'node:child_process';
import * as p from '@clack/prompts';
import { readSettings, renderHpMode, saveSettings } from '../../config/settings.js';
import { checkConnected } from '../../render/chrome.js';
import { adbInstalled, chromeHp, connectPhone, ensureConnected, pairPhone, runAdb, type Adb } from '../../render/chromeHp.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color } from '../../ui/theme.js';
import { isAndroid } from '../../util/which.js';

/** Settings > Videos on the phone: choose; the phone's Chrome goes through the guide first. */
export async function renderHpMenu(): Promise<void> {
  const choice = await p.select<'browser' | 'chrome'>({
    message: t('hp.question'),
    initialValue: renderHpMode(true) ?? 'browser',
    options: [
      { value: 'browser', label: t('hp.browser'), hint: t('hp.browserHint') },
      { value: 'chrome', label: t('hp.chrome'), hint: t('hp.chromeHint') },
    ],
  });
  if (p.isCancel(choice)) return;
  if (choice === 'browser') {
    saveSettings({ renderHp: 'browser' });
    log.ok(t('hp.savedBrowser'));
    log.detail(t('hp.restart'));
    return;
  }
  await chromeHpGuide();
}

const askPort = async (message: string) => {
  const v = await p.text({ message, validate: (s) => (/^\d{2,5}$/.test(String(s ?? '').trim()) ? undefined : '12345') });
  return p.isCancel(v) ? null : Number(String(v).trim());
};

/**
 * `hypeframe chrome-hp`: adb, pairing (once, split screen), connecting, a check of the phone's Chrome, then the choice is
 * saved. Returns true when the phone's Chrome is ready. Every step can be left with Esc.
 */
export async function chromeHpGuide(o: { adb?: Adb; install?: () => boolean } = {}): Promise<boolean> {
  if (!isAndroid()) {
    log.info(t('hp.notPhone'));
    return false;
  }
  const adb = o.adb ?? runAdb;
  if (!adbInstalled()) {
    log.info(t('hp.installAdb'));
    const installed = (o.install ?? (() => spawnSync('pkg', ['install', '-y', 'android-tools'], { stdio: 'inherit' }).status === 0))();
    if (!installed || !adbInstalled()) {
      log.error(t('hp.adbFailed'));
      return false;
    }
  }
  const remember = (port: number) => saveSettings({ chromeHpPort: port });
  let serial = ensureConnected({ adb, lastPort: readSettings().chromeHpPort, remember });
  if (serial) log.ok(t('hp.already'));
  else {
    if (!process.stdin.isTTY) {
      // a script cannot answer: the steps, then the command to run in a terminal
      console.log(`\n${t('hp.steps')}\n`);
      log.detail('hypeframe chrome-hp');
      return false;
    }
    p.note(t('hp.steps'), t('hp.stepsTitle'));
    // pairing: the code is gone as soon as Settings leaves the screen, so it can be tried again
    for (let paired = false; !paired; ) {
      const port = await askPort(t('hp.pairPort'));
      if (port === null) return false;
      const code = await p.text({ message: t('hp.pairCode'), validate: (s) => (/^\d{6}$/.test(String(s ?? '').trim()) ? undefined : '123456') });
      if (p.isCancel(code)) return false;
      const r = pairPhone(port, String(code).trim(), adb);
      if (r.ok) {
        paired = true;
        log.ok(t('hp.paired'));
      } else {
        log.warn(t('hp.pairFailed', { out: r.out.split('\n')[0].slice(0, 160) || '?' }));
        const again = await p.confirm({ message: t('hp.retry'), initialValue: true });
        if (again !== true) return false;
      }
    }
    // the connect port: announced by the phone (mDNS) or read from the screen
    serial = ensureConnected({ adb, remember });
    while (!serial) {
      const port = await askPort(t('hp.connectPort'));
      if (port === null) return false;
      if (connectPhone(port, adb)) {
        remember(port);
        serial = ensureConnected({ adb, lastPort: port, remember });
      } else log.warn(t('hp.connectFailed'));
    }
  }
  log.info(t('hp.checking'));
  try {
    const hp = await chromeHp({ adb, lastPort: readSettings().chromeHpPort, remember });
    const info = await checkConnected(hp.endpoint);
    log.ok(t('hp.ready', { version: info.version, avc: info.avc ? t('doctor.yes') : t('doctor.no') }));
    if (!info.avc) return false;
    saveSettings({ renderHp: 'chrome' });
    log.ok(t('hp.saved'));
    log.detail(t('hp.restart'));
    return true;
  } catch (e) {
    log.error(t('hp.failed', { reason: (e as Error).message }));
    log.detail(color.muted('hypeframe chrome-hp'));
    return false;
  }
}
