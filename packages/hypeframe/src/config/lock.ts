// One engine per data folder. A lock held by a dead process is taken over.
import fs from 'node:fs';
import { lockFile } from './paths.js';

export class AlreadyRunning extends Error {
  code = 'SUDAH_JALAN';
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/** PID of the engine running on this data folder, or null. */
export function runningPid(): number | null {
  try {
    const pid = Number(fs.readFileSync(lockFile(), 'utf8'));
    return Number.isInteger(pid) && pid > 0 && pid !== process.pid && alive(pid) ? pid : null;
  } catch {
    return null;
  }
}

export function singleInstance(): { release: () => void } {
  const f = lockFile();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(f, 'wx');
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      const release = () => {
        try {
          if (fs.readFileSync(f, 'utf8') === String(process.pid)) fs.rmSync(f, { force: true });
        } catch {
          // already gone
        }
        process.off('exit', release);
      };
      process.on('exit', release);
      return { release };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(f, 'utf8'));
      if (Number.isInteger(pid) && pid > 0 && alive(pid)) throw new AlreadyRunning('engine already running');
      fs.rmSync(f, { force: true });
    }
  }
  throw new AlreadyRunning('engine already running');
}
