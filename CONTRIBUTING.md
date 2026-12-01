# Contributing

Thanks for helping. Bug reports, fixes and small improvements are welcome; for anything larger, open an issue first so
we can agree on the shape before you spend time on it.

## Setup

You need Node.js 20.3+ (22 recommended: the ZIP test helper uses `zlib.crc32`). Bun is installed as a dev dependency,
so `npm install` is enough; a global Bun works too.

```bash
git clone https://github.com/sairidev/hypeframe
cd hypeframe
npm install
npm run dev -- doctor     # run the CLI from source
```

## Checks

Run these before opening a pull request. CI runs the same on Linux, macOS and Windows.

```bash
npm run typecheck
npm test
npm run build
```

`HF_TEST_CHROME=1 npm test` also renders real clips in Chrome. It needs the HypeFrame render page
(`HF_DIST_RENDER=<dist-render folder>`), which is not in this repository.

## Guidelines

- **Protocol stays compatible.** Wire names in `packages/protocol` are what the deployed gateway and web speak. Change
  them only together with the gateway and the web, and bump `PROTOCOL_VERSION`.
- **Error texts in `EngineError` are matched by the web** to fall back to the server or the browser. Keep them
  byte-for-byte.
- **Security limits do not loosen** without discussion: the allowed command kinds, `127.0.0.1` only, CORS for the web
  origin only, signed tickets, Chrome without network, ZIP path checks.
- **Terminal text goes through `t()`** in `src/ui/locale.ts`, with both `id` and `en`. Log through `log.*`, never
  `console.log` with a secret in it.
- **Code and file names in English.** Comments explain why, not what.
- Add or update a test for every behavior change. Add a line to `CHANGELOG.md` under the next version.

## Releases

Maintainers only: bump the version in `packages/hypeframe/package.json`, add the CHANGELOG section, then

```bash
npm run release              # typecheck, test, build, npm publish --dry-run
npm run release -- --publish # the real publish to npm
git tag v<version> && git push origin v<version>
```

The tag starts `.github/workflows/release.yml`: it builds the standalone binaries, publishes the GitHub Release with
`SHA256SUMS` (which the installers download from), then installs it with `install` and `install.ps1` on Linux, macOS
and Windows. The installers on hype-frame.com are copies of the two files in this repository.
