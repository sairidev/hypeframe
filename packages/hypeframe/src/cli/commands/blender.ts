// hypeframe blender [status|pasang|hapus|path <blender>]: Blender for Studio Blender and Studio 3D renders with Cycles.
//   status   which Blender is used (version, GPU backend)          pasang  download the official build (once)
//   hapus    remove the Blender downloaded by HypeFrame            path    use a Blender installed elsewhere
import fs from 'node:fs';
import type { Args } from '../args.js';
import { saveSettings } from '../../config/settings.js';
import { BLENDER_VERSION, blenderVersion, findBlender, installBlender, removeBlender } from '../../blender/blender.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { isAndroid } from '../../util/which.js';

export async function blenderCommand(a: Args) {
  const sub = a.rest[0] || 'status';
  if (isAndroid()) return log.info(t('blender.android'));
  if (sub === 'pasang' || sub === 'install') {
    const ada = await findBlender({ gpu: false });
    if (ada && !a.rest.includes('--paksa')) {
      log.ok(t('blender.already', { version: ada.version, path: ada.path }));
      return;
    }
    log.info(t('blender.installing', { version: BLENDER_VERSION }));
    let last = -10;
    try {
      const exe = await installBlender((stage, pct) => {
        if (stage === 'unduh' && pct !== undefined && pct - last >= 10) (last = pct), log.detail(t('blender.downloading', { percent: pct }));
        else if (stage === 'buka') log.detail(t('blender.unpacking'));
      });
      const info = await findBlender({ gpu: true });
      log.ok(t('blender.installed', { version: info?.version ?? BLENDER_VERSION, path: exe }));
      if (info) log.detail(t('blender.gpuLine', { gpu: info.gpu ? `${info.gpu}${info.gpuName ? ` · ${info.gpuName}` : ''}` : 'CPU' }));
      log.detail(t('blender.restartHint'));
    } catch (e) {
      log.error(t('blender.failed', { reason: (e as Error).message }));
      process.exitCode = 1;
    }
    return;
  }
  if (sub === 'hapus' || sub === 'remove') {
    await removeBlender();
    log.ok(t('blender.removed'));
    return;
  }
  if (sub === 'path') {
    const p = a.rest[1];
    if (!p) {
      saveSettings({ blenderPath: undefined });
      return log.ok(t('blender.pathCleared'));
    }
    if (!fs.existsSync(p) || !(await blenderVersion(p))) {
      log.error(t('blender.pathBad', { path: p }));
      process.exitCode = 1;
      return;
    }
    saveSettings({ blenderPath: p });
    return log.ok(t('blender.pathSaved', { path: p }));
  }
  const info = await findBlender({ gpu: true });
  if (!info) {
    log.warn(t('blender.none'));
    log.detail('hypeframe blender pasang');
    return;
  }
  log.ok(t('blender.ready', { version: info.version, gpu: info.gpu ? `${info.gpu}${info.gpuName ? ` · ${info.gpuName}` : ''}` : 'CPU' }));
  log.detail(info.path);
}
