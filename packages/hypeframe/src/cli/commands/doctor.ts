// `hypeframe doctor`: everything the engine needs, one line each (✔ fine, ▲ works but worth fixing, ✖ blocks renders).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { readAccount, maskEmail } from '../../config/account.js';
import { FFMPEG_PINNED, findFfmpeg } from '../../render/ffmpeg.js';
import { isStandalone, runtimeLabel } from '../../util/runtime.js';
import { cacheDir, dataDir } from '../../config/paths.js';
import { readSettings, renderHpMode, resolveSettings, saveSettings } from '../../config/settings.js';
import { cachedChrome, checkChrome, checkConnected, errorText, findChrome } from '../../render/chrome.js';
import { chromeHp } from '../../render/chromeHp.js';
import { linuxChromiumReady } from '../../agent/linux.js';
import { isAndroid } from '../../util/which.js';
import { t } from '../../ui/locale.js';
import { color, icon } from '../../ui/theme.js';
import { bytes } from '../../util/format.js';
import type { Args } from '../args.js';

type Result = 'ok' | 'warn' | 'error';
interface Check {
  label: string;
  result: Result;
  detail: string;
}

const mark: Record<Result, string> = { ok: color.ok(icon.ok), warn: color.warn(icon.warn), error: color.error(icon.error) };

async function reach(url: string): Promise<{ ok: boolean; status?: number; ms: number; body?: unknown }> {
  const t0 = Date.now();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    const body = r.headers.get('content-type')?.includes('json') ? await r.json().catch(() => null) : null;
    return { ok: r.status < 500, status: r.status, ms: Date.now() - t0, body };
  } catch {
    return { ok: false, ms: Date.now() - t0 };
  }
}

export async function doctor(args: Args): Promise<Check[]> {
  const s = resolveSettings(args.flags);
  const checks: Check[] = [];
  const show = (c: Check) => {
    checks.push(c);
    console.log(`  ${mark[c.result]} ${c.label.padEnd(16)} ${c.result === 'ok' ? color.muted(c.detail) : c.detail}`);
  };
  console.log(`\n  ${color.bold(t('doctor.title'))}\n`);

  if (isStandalone()) show({ label: 'Runtime', result: 'ok', detail: runtimeLabel() });
  else {
    const [maj, min] = process.versions.node.split('.').map(Number);
    show({ label: 'Node.js', result: maj > 20 || (maj === 20 && min >= 3) ? 'ok' : 'error', detail: `${process.versions.node}${maj < 20 || (maj === 20 && min < 3) ? ` ${t('doctor.nodeOld')}` : ''}` });
  }

  try {
    const probe = path.join(dataDir(), `.probe-${process.pid}`);
    fs.writeFileSync(probe, 'x');
    fs.rmSync(probe);
    const st = fs.statfsSync(dataDir());
    const free = st.bavail * st.bsize;
    show({ label: t('doctor.disk'), result: free > 2 * 1024 ** 3 ? 'ok' : 'warn', detail: `${dataDir()} ${color.muted(icon.dot)} ${t('doctor.free', { size: bytes(free) })}` });
  } catch (e) {
    show({ label: t('doctor.disk'), result: 'error', detail: (e as Error).message });
  }

  const ff = await findFfmpeg(cacheDir());
  if (!ff) {
    const canDownload = !!FFMPEG_PINNED[`${process.platform}-${process.arch}`];
    show({ label: 'ffmpeg', result: canDownload ? 'warn' : 'error', detail: canDownload ? t('doctor.ffmpegLater') : t('doctor.noFfmpeg') });
  } else {
    const r = spawnSync(ff, ['-hide_banner', '-version'], { encoding: 'utf8', timeout: 15_000 });
    const v = /ffmpeg version (\S+)/.exec(r.stdout || '')?.[1];
    show({ label: 'ffmpeg', result: v ? 'ok' : 'error', detail: v || t('doctor.noFfmpeg') });
  }

  // phones: the HypeFrame Web tab makes the videos, or the phone's own Chrome driven by this engine
  const hp = renderHpMode();
  const chrome = hp ? null : findChrome() || (await cachedChrome(cacheDir()));
  if (hp === 'browser') show({ label: 'Render', result: 'ok', detail: t('render.inBrowserShort') });
  else if (hp === 'chrome') {
    try {
      const info = await checkConnected((await chromeHp({ lastPort: readSettings().chromeHpPort, remember: (port) => saveSettings({ chromeHpPort: port }) })).endpoint);
      show({ label: t('render.chromeHp'), result: info.avc ? 'ok' : 'error', detail: `${info.version} ${color.muted(icon.dot)} H.264 ${info.avc ? t('doctor.yes') : t('doctor.no')}` });
      show({ label: t('doctor.alpha'), result: info.transparent ? 'ok' : 'warn', detail: info.transparent ? t('doctor.yes') : t('doctor.alphaNo') });
    } catch (e) {
      show({ label: t('render.chromeHp'), result: 'error', detail: `${errorText(e).slice(0, 300)} ${color.muted('· hypeframe chrome-hp')}` });
    }
  } else if (!chrome) show({ label: 'Chrome', result: 'warn', detail: t('doctor.chromeLater') });
  else {
    try {
      const info = await checkChrome(chrome, { gpu: s.gpu });
      const extra = info.extra?.length ? ` ${color.muted(`${icon.dot} ${info.extra.join(' ')}`)}` : '';
      show({ label: 'Chrome', result: info.avc ? 'ok' : 'error', detail: `${info.version} ${color.muted(icon.dot)} H.264 ${info.avc ? t('doctor.yes') : t('doctor.no')}${extra}` });
      show({ label: t('doctor.alpha'), result: info.transparent ? 'ok' : 'warn', detail: info.transparent ? t('doctor.yes') : t('doctor.alphaNo') });
    } catch (e) {
      // (with what Chrome logged itself, see checkChrome: the line that says why)
      show({ label: 'Chrome', result: 'error', detail: errorText(e).split('\n')[0].slice(0, 480) });
      for (const l of (e as { chromeLog?: string[] }).chromeLog ?? []) console.log(`      ${color.muted(l)}`);
      // Android, Termux's own Chromium failing: the Linux mini one is the way out
      if (isAndroid() && !linuxChromiumReady()) show({ label: 'Chromium', result: 'warn', detail: t('doctor.tryChromiumMini') });
    }
  }

  const gw = await reach(`${s.gateway}/`);
  show({ label: 'Gateway', result: gw.ok ? 'ok' : 'error', detail: gw.ok ? `${s.gateway} ${color.muted(`${gw.ms} ms`)}` : `${s.gateway} ${t('doctor.unreachable')}` });
  const web = await reach(`${s.web}/render/versi.json`);
  const webOk = web.status === 200 && !!(web.body as { versi?: string } | null)?.versi;
  show({ label: 'HypeFrame Web', result: webOk ? 'ok' : 'error', detail: webOk ? `${s.web} ${color.muted(`${web.ms} ms`)}` : `${s.web} ${t('doctor.unreachable')}${web.status ? ` (${web.status})` : ''}` });

  const a = readAccount();
  show({ label: t('status.account'), result: a && a.gateway === s.gateway ? 'ok' : 'warn', detail: a && a.gateway === s.gateway ? maskEmail(a.email) : t('status.notPaired') });

  const bad = checks.filter((c) => c.result === 'error').length;
  const warn = checks.filter((c) => c.result === 'warn').length;
  console.log(`\n  ${bad ? color.error(t('doctor.summaryBad', { n: bad })) : warn ? color.warn(t('doctor.summaryWarn', { n: warn })) : color.ok(t('doctor.summaryOk'))}\n`);
  return checks;
}
