// `hypeframe history`: renders from the last 24 hours (finished results are kept that long), newest first.
import fs from 'node:fs';
import path from 'node:path';
import { renderDir } from '../../config/paths.js';
import { JOB_ID } from '../../../../protocol/src/index.js';
import type { JobRecord } from '../../render/service.js';
import { t } from '../../ui/locale.js';
import { color, icon } from '../../ui/theme.js';
import { bytes, seconds } from '../../util/format.js';

export interface HistoryItem {
  job: JobRecord;
  file: string | null;
}

export function readHistory(hours = 24): HistoryItem[] {
  const root = renderDir();
  const since = Date.now() - hours * 3600_000;
  const out: HistoryItem[] = [];
  for (const name of fs.readdirSync(root)) {
    if (!JOB_ID.test(name)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(root, name, 'status.json'), 'utf8')) as JobRecord;
      if ((j.diperbarui || j.dibuat) < since) continue;
      const f = j.hasilBerkas ? path.join(root, name, j.hasilBerkas) : null;
      out.push({ job: j, file: f && fs.existsSync(f) ? f : null });
    } catch {
      // unreadable job folder: skipped
    }
  }
  return out.sort((a, b) => (b.job.diperbarui || 0) - (a.job.diperbarui || 0));
}

const time = (ms: number) => new Date(ms).toTimeString().slice(0, 5);

export function formatItem({ job: j, file }: HistoryItem): string {
  const mark =
    j.status === 'selesai' ? color.ok(icon.ok) : j.status === 'gagal' ? color.error(icon.error) : j.status === 'batal' ? color.muted(icon.dot) : color.info(icon.info);
  const kind = j.tiket.jenis === 'klip' ? t('render.kindClip') : j.tiket.jenis === 'blender' ? t('render.kindBlender') : t('render.kindVideo');
  const took = j.selesaiPada && j.mulaiPada ? ` ${color.muted(icon.dot)} ${seconds(j.selesaiPada - j.mulaiPada)}` : '';
  const detail =
    j.status === 'selesai'
      ? `${bytes(j.hasilUkuran ?? 0)}${took}`
      : j.status === 'gagal'
        ? color.error(String(j.galat || '').slice(0, 70))
        : j.status === 'batal'
          ? color.muted(t('history.cancelled'))
          : color.info(`${j.persen ?? 0}%`);
  return `${color.muted(time(j.diperbarui || j.dibuat))}  ${mark} ${kind} ${color.muted(`${j.tiket.w}×${j.tiket.h}`)}  ${detail}${file ? `\n         ${color.muted(icon.detail)} ${color.muted(file)}` : ''}`;
}

export function history() {
  const items = readHistory();
  console.log('');
  if (!items.length) console.log(`  ${color.muted(t('history.empty'))}`);
  for (const it of items) console.log(`  ${formatItem(it)}`);
  console.log('');
  return items;
}
