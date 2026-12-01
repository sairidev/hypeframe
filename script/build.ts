#!/usr/bin/env bun
// Two outputs:
//   bun run script/build.ts                       npm bundle: packages/hypeframe/dist/index.js (ESM, Node >= 20.3);
//                                                 npm dependencies stay external, @hypeframe/protocol is inlined.
//   bun run script/build.ts --compile <targets>   standalone binaries (Bun runtime + code, no Node needed), one per
//                                                 target, plus an archive each in dist/release/:
//                                                 hypeframe-<target>.tar.gz (Linux, macOS) or .zip (Windows).
//                                                 Targets: see TARGETS, or "all", or "host".
// README.md and LICENSE from the repo root are copied into the package so npm shows them.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dir, '..');
const pkg = path.join(root, 'packages', 'hypeframe');
const entry = path.join(pkg, 'src', 'index.ts');
const mark = '\x1b[38;2;61;214;195m◆\x1b[39m';

/** Release name -> Bun compile target. */
export const TARGETS: Record<string, string> = {
  'linux-x64': 'bun-linux-x64',
  'linux-x64-baseline': 'bun-linux-x64-baseline',
  'linux-arm64': 'bun-linux-arm64',
  'linux-x64-musl': 'bun-linux-x64-musl',
  'linux-arm64-musl': 'bun-linux-arm64-musl',
  'darwin-x64': 'bun-darwin-x64',
  'darwin-arm64': 'bun-darwin-arm64',
  'windows-x64': 'bun-windows-x64',
  'windows-x64-baseline': 'bun-windows-x64-baseline',
};

function run(cmd: string, args: string[], cwd = root) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} -> ${r.status ?? r.error}`);
}

async function buildNpm() {
  const dist = path.join(pkg, 'dist');
  fs.rmSync(dist, { recursive: true, force: true });
  const result = await Bun.build({ entrypoints: [entry], outdir: dist, target: 'node', format: 'esm', packages: 'external', sourcemap: 'none', minify: false });
  if (!result.success) {
    for (const m of result.logs) console.error(m);
    process.exit(1);
  }
  for (const f of ['README.md', 'LICENSE']) fs.copyFileSync(path.join(root, f), path.join(pkg, f));
  const size = result.outputs.reduce((a, o) => a + o.size, 0);
  console.log(`${mark} built ${path.relative(root, dist)} (${(size / 1024).toFixed(0)} KB)`);
}

function hostTarget() {
  const os = process.platform === 'win32' ? 'windows' : process.platform;
  return `${os}-${process.arch}`;
}

function buildStandalone(names: string[]) {
  const out = path.join(root, 'dist', 'release');
  fs.mkdirSync(out, { recursive: true });
  for (const name of names) {
    const target = TARGETS[name];
    if (!target) throw new Error(`unknown target ${name} (known: ${Object.keys(TARGETS).join(', ')})`);
    const windows = name.startsWith('windows');
    const dir = path.join(root, 'dist', 'standalone', `hypeframe-${name}`);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const bin = path.join(dir, windows ? 'hypeframe.exe' : 'hypeframe');
    // ffmpeg-static stays out: it only works next to its npm folder; the binary downloads ffmpeg itself (render/ffmpeg.ts)
    run(process.execPath, ['build', entry, '--compile', `--target=${target}`, `--outfile=${bin}`, '--external', 'ffmpeg-static', '--minify-syntax', '--minify-whitespace']);
    // Apple Silicon refuses unsigned binaries; an ad-hoc signature is enough for a binary fetched with curl
    if (name.startsWith('darwin') && process.platform === 'darwin') run('codesign', ['--force', '--sign', '-', bin]);
    fs.copyFileSync(path.join(root, 'LICENSE'), path.join(dir, 'LICENSE'));
    const archive = path.join(out, `hypeframe-${name}.${windows ? 'zip' : 'tar.gz'}`);
    fs.rmSync(archive, { force: true });
    if (windows) {
      // Linux and macOS have zip. Windows has bsdtar (writes zip with -a) in System32; the `tar` first on PATH there
      // may be Git's GNU tar, which cannot write zip and reads "D:" as a remote host.
      const bsdtar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
      if (process.platform === 'win32') run(bsdtar, ['-a', '-c', '-f', archive, '-C', dir, path.basename(bin), 'LICENSE']);
      else run('zip', ['-j', '-q', archive, bin, path.join(dir, 'LICENSE')]);
    } else run('tar', ['-czf', archive, '-C', dir, path.basename(bin), 'LICENSE']);
    console.log(`${mark} ${name}: ${(fs.statSync(bin).size / 1048576).toFixed(0)} MB binary, ${(fs.statSync(archive).size / 1048576).toFixed(0)} MB ${path.basename(archive)}`);
  }
}

const args = process.argv.slice(2);
const i = args.indexOf('--compile');
if (i < 0) await buildNpm();
else {
  const wanted = args.slice(i + 1).filter((a) => !a.startsWith('--'));
  const names = wanted.includes('all') ? Object.keys(TARGETS) : wanted.length === 0 || wanted.includes('host') ? [hostTarget()] : wanted;
  buildStandalone(names);
}
