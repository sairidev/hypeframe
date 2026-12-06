// Finding programs without a shell or `which` (Termux does not always have it), and telling Android (Termux) apart.
import fs from 'node:fs';
import path from 'node:path';

/** Node on Android (Termux) reports platform 'android'; TERMUX_VERSION / PREFIX cover other builds. */
export function isAndroid(): boolean {
  return process.platform === 'android' || !!process.env.TERMUX_VERSION || (process.env.PREFIX ?? '').includes('/com.termux/');
}

/**
 * Google Colab: the runtime sets COLAB_RELEASE_TAG; the HypeFrame notebook also sets HYPEFRAME_COLAB=1. Commands there run
 * as root in a virtual machine that is reset after each session and stops when its browser tab is closed.
 */
export function isColab(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.HYPEFRAME_COLAB === '1' || !!env.COLAB_RELEASE_TAG;
}

/**
 * A program on PATH, or null. Windows: only .exe (an npm .cmd shim cannot be started without a shell, which HypeFrame
 * never uses); elsewhere: an executable file.
 */
export function onPath(name: string): string | null {
  if (!/^[\w.@+-]{1,80}$/.test(name)) return null;
  const file = process.platform === 'win32' ? (/\.exe$/i.test(name) ? name : `${name}.exe`) : name;
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    const f = path.join(dir, file);
    try {
      const st = fs.statSync(f);
      if (st.isFile() && (process.platform === 'win32' || st.mode & 0o111)) return f;
    } catch {
      // not in this folder
    }
  }
  return null;
}
