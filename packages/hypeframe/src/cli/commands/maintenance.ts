// `hypeframe clean`, `hypeframe report`, `hypeframe update`, `hypeframe open`.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { maskEmail, readAccount } from '../../config/account.js';
import { runningPid } from '../../config/lock.js';
import { cacheDir, dataDir, logDir, renderDir } from '../../config/paths.js';
import { readSettings, resolveSettings } from '../../config/settings.js';
import { VERSION } from '../../config/version.js';
import { JOB_ID } from '../../../../protocol/src/index.js';
import { t } from '../../ui/locale.js';
import { log, mask } from '../../ui/log.js';
import { bytes, sizeOf } from '../../util/format.js';
import { openUrl, WEB_ORIGIN } from '../../util/open.js';
import { INSTALL_URL, isStandalone, launchCommand, runtimeLabel } from '../../util/runtime.js';
import { isAndroid } from '../../util/which.js';
import type { Args } from '../args.js';

/** Removes the downloaded Chrome, cached render pages, old logs and failed or cancelled jobs. Finished videos stay. */
export async function clean() {
  if (runningPid()) {
    log.warn(t('clean.running'));
    return;
  }
  const targets = [path.join(cacheDir(), 'chrome'), path.join(cacheDir(), 'halaman'), path.join(logDir(), 'hypeframe.log.1')];
  for (const job of fs.readdirSync(renderDir())) {
    if (!JOB_ID.test(job)) continue;
    try {
      const s = JSON.parse(fs.readFileSync(path.join(renderDir(), job, 'status.json'), 'utf8')).status;
      if (s === 'gagal' || s === 'batal' || s === 'unggah') targets.push(path.join(renderDir(), job));
    } catch {
      targets.push(path.join(renderDir(), job));
    }
  }
  let freed = 0;
  for (const p of targets) {
    freed += await sizeOf(p);
    fs.rmSync(p, { recursive: true, force: true });
  }
  log.ok(t('clean.done', { size: bytes(freed) }));
}

/** A plain-text report with versions, settings and the recent log. Tokens are masked; the email is shortened. */
export function report() {
  const s = resolveSettings();
  const a = readAccount();
  let recent = '';
  try {
    recent = fs.readFileSync(path.join(logDir(), 'hypeframe.log'), 'utf8').split('\n').slice(-400).join('\n');
  } catch {
    recent = '(no log yet)';
  }
  const lines = [
    `hypeframe ${VERSION}`,
    `created ${new Date().toISOString()}`,
    `${runtimeLabel()} · ${process.platform} ${os.release()} ${process.arch} · ${os.cpus()[0]?.model ?? '?'} ×${os.cpus().length} · ${bytes(os.totalmem())} RAM`,
    `gateway ${s.gateway}`,
    `web ${s.web}`,
    `gpu ${s.gpu}`,
    `language ${readSettings().language ?? 'auto'}`,
    `account ${a ? maskEmail(a.email) : '-'}`,
    `engine running ${runningPid() ? 'yes' : 'no'}`,
    '',
    '--- log ---',
    recent,
  ];
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const file = path.join(dataDir(), `laporan-${stamp}.txt`);
  fs.writeFileSync(file, mask(lines.join('\n')), { mode: 0o600 });
  log.ok(t('report.done', { file }));
  log.detail(t('report.hint'));
  return file;
}

/**
 * How `hypeframe update` updates: the standalone binary and Android (Termux) run the installer again (it swaps the
 * binary, or on Termux installs with npm without ffmpeg-static's download step, which has no Android build); an npm
 * install elsewhere runs npm i -g.
 */
export function updateCommand(o: { standalone: boolean; android: boolean; windows: boolean }): [string, string[], { shell?: boolean }] {
  if (o.standalone && o.windows) return ['powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `irm ${INSTALL_URL}.ps1 | iex`], {}];
  if (o.standalone || o.android) return ['bash', ['-c', `curl -fsSL ${INSTALL_URL} | bash`], {}];
  return ['npm', ['i', '-g', 'hypeframe@latest'], { shell: o.windows }];
}

/** Runs updateCommand(); npx: says how. */
export function update() {
  if (!launchCommand()) {
    log.info(t('update.npx'));
    log.detail('npx hypeframe@latest');
    return;
  }
  log.info(t('update.running'));
  const [cmd, args, extra] = updateCommand({ standalone: isStandalone(), android: isAndroid(), windows: process.platform === 'win32' });
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...extra });
  if (r.status === 0) log.ok(t('update.done'));
  else log.error(isStandalone() ? t('update.failedStandalone') : t('update.failed'));
}

export function openWeb(args: Args) {
  const { web } = resolveSettings(args.flags);
  if (openUrl(web, WEB_ORIGIN)) log.ok(t('open.done', { web }));
  else log.warn(t('pair.badWeb'));
}
