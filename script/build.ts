#!/usr/bin/env bun
// Bundles packages/hypeframe/src into packages/hypeframe/dist/index.js (ESM, runs on Node >= 20.3).
// npm dependencies stay external (installed with the package); @hypeframe/protocol is inlined.
// README.md and LICENSE from the repo root are copied into the package so npm shows them.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const pkg = path.join(root, 'packages', 'hypeframe');
const dist = path.join(pkg, 'dist');

fs.rmSync(dist, { recursive: true, force: true });

const result = await Bun.build({
  entrypoints: [path.join(pkg, 'src', 'index.ts')],
  outdir: dist,
  target: 'node',
  format: 'esm',
  packages: 'external',
  sourcemap: 'none',
  minify: false,
});

if (!result.success) {
  for (const m of result.logs) console.error(m);
  process.exit(1);
}

for (const f of ['README.md', 'LICENSE']) fs.copyFileSync(path.join(root, f), path.join(pkg, f));

const size = result.outputs.reduce((a, o) => a + o.size, 0);
console.log(`\x1b[38;2;61;214;195m◆\x1b[39m built ${path.relative(root, dist)} (${(size / 1024).toFixed(0)} KB)`);
