#!/usr/bin/env bun
// Release checklist: typecheck, test, build, then `npm publish` from packages/hypeframe.
//   bun run script/release.ts            everything except the publish (npm publish --dry-run)
//   bun run script/release.ts --publish  really publish (needs npm login or NPM_TOKEN)
// The version comes from packages/hypeframe/package.json; add a CHANGELOG.md entry for it first.
import { $ } from 'bun';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const pkgDir = path.join(root, 'packages', 'hypeframe');
const { version } = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
const publish = process.argv.includes('--publish');

const step = (s: string) => console.log(`\n\x1b[38;2;61;214;195m◆\x1b[39m ${s}`);

if (!fs.readFileSync(path.join(root, 'CHANGELOG.md'), 'utf8').includes(`## ${version}`)) {
  console.error(`CHANGELOG.md has no "## ${version}" section.`);
  process.exit(1);
}

step('typecheck');
await $`bun run typecheck`.cwd(root);
step('test');
await $`bun run test`.cwd(root);
step('build');
await $`bun run build`.cwd(root);
step(publish ? `publish hypeframe@${version}` : `publish hypeframe@${version} (dry run)`);
if (publish) await $`npm publish --access public`.cwd(pkgDir);
else await $`npm publish --access public --dry-run`.cwd(pkgDir);
