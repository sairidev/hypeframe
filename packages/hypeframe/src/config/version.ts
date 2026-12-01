import fs from 'node:fs';

// package.json is one level above dist/ (published bundle) and two levels above src/config/ (development).
function readPkg(): { version: string } {
  for (const rel of ['../package.json', '../../package.json']) {
    try {
      const p = JSON.parse(fs.readFileSync(new URL(rel, import.meta.url), 'utf8'));
      if (p.name === 'hypeframe') return p;
    } catch {
      // try the next candidate
    }
  }
  return { version: '0.0.0' };
}

// HF_MESIN_VERSI only for tests (an old version the web must ask to update).
export const VERSION: string = process.env.HF_MESIN_VERSI || readPkg().version;
