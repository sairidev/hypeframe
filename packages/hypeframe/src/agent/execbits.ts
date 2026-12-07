// Programs inside an installed agent folder must keep their executable flag. Engines up to 0.14.0 unpacked ZIP
// downloads without it, so Antigravity's helper `localharness_external` (next to agy_acp_server.par, both marked
// executable in Google's ZIP) could not be started: "[Errno 13] Permission denied", and the agent could not open a
// chat. install.ts now keeps the flag when unpacking; this repairs folders unpacked before, each time the agent starts,
// so nobody has to download the agent again.
import fs from 'node:fs';
import path from 'node:path';
import { agentDir } from '../config/paths.js';

/** First bytes of programs: ELF (Linux), Mach-O 64/32 and universal (macOS). Scripts start with "#!". */
const MAGIC = [
  [0x7f, 0x45, 0x4c, 0x46],
  [0xcf, 0xfa, 0xed, 0xfe],
  [0xce, 0xfa, 0xed, 0xfe],
  [0xca, 0xfe, 0xba, 0xbe],
].map((m) => Buffer.from(m));

function isProgram(file: string): boolean {
  const head = Buffer.alloc(4);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, head, 0, 4, 0);
  } finally {
    fs.closeSync(fd);
  }
  return (head[0] === 0x23 && head[1] === 0x21) || MAGIC.some((m) => head.equals(m));
}

/**
 * Give the executable flag back to programs lying next to an agent's own program, only when that program is inside
 * the HypeFrame agent folder (a user's own install or npx is never touched). Never throws: a file that cannot be read
 * or changed is left as it is, and the agent's own error then says why.
 */
export function restoreExecBits(cmd: string): void {
  if (process.platform === 'win32') return;
  const dir = path.dirname(path.resolve(cmd));
  if (!dir.startsWith(path.resolve(agentDir()) + path.sep)) return;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const file = path.join(dir, name);
    try {
      const st = fs.lstatSync(file);
      if (st.isFile() && !(st.mode & 0o100) && isProgram(file)) fs.chmodSync(file, (st.mode & 0o777) | 0o755);
    } catch {
      // see above
    }
  }
}
