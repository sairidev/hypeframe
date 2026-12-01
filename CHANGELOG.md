# Changelog

All notable changes to the `hypeframe` npm package. Versions follow [semver](https://semver.org); before 1.0 a minor
version may change commands.

## 0.3.0 — 2026-12-01

### Added

- One-line install without Node.js, like OpenCode: `curl -fsSL https://hype-frame.com/install | bash` (macOS, Linux)
  and `irm https://hype-frame.com/install.ps1 | iex` (Windows). The installer downloads a standalone `hypeframe`
  program from GitHub Releases, checks it against `SHA256SUMS`, installs it to `~/.hypeframe/bin` and adds it to `PATH`.
  It picks the right build for the CPU (AVX2 or baseline) and for Alpine (musl), and falls back to npm on Android.
- Standalone binaries for Linux (x64, arm64, musl, baseline), macOS (Apple Silicon, Intel) and Windows (x64, baseline),
  built and published by the `release` workflow, which then installs them with the real installers on all three
  systems.
- The standalone program downloads ffmpeg once (the same ffmpeg-static b6.0 build the npm package uses) and refuses it
  unless its sha256 matches the pinned value.
- `hypeframe update` runs the installer again for the standalone program; `status` and `doctor` show the runtime.

## 0.2.0 — 2026-12-01

### Added

- Interactive menu: run `hypeframe` in a terminal to get the status and a list of actions.
- New commands: `start`, `login`, `status`, `open`, `doctor`, `bench`, `history`, `autostart on|off`, `config`,
  `clean`, `report`, `update`, `help`.
- Colored, timestamped log lines (● info, ✔ ok, ▲ warning, ✖ error, ↳ detail) in the HypeFrame palette, plus a
  plain-text copy in `~/.hypeframe/log/hypeframe.log` with tokens masked.
- Terminal text in Indonesian and English, picked from the system language; `HYPEFRAME_LANG` or
  `hypeframe config --language` pins it.
- `settings.json` for the device name, GPU, language and addresses.
- The terminal reports each render as it starts, finishes, fails or is cancelled.
- Installers: `install` (macOS/Linux) and `install.ps1` (Windows).

### Changed

- Rewritten in TypeScript as an OpenCode-style monorepo (`packages/hypeframe`, `packages/protocol`, `script/`), bundled
  with Bun; the published package still runs on Node.js 20.3+.
- Option names in English: `--name`, `--no-browser`. The 0.1.0 spellings `--nama`, `--tanpa-browser` and `keluar`
  still work.
- Colors appear only in a terminal (or with `FORCE_COLOR`); piped output and log files are plain text.

### Unchanged

- Protocol 1 with the gateway, the HMAC ticket format, the local render API and its limits, the data folder and its
  file names. A device paired with 0.1.0 stays paired.

## 0.1.0 — 2026-12-01

- First release: pairing with a code, outgoing connection to the gateway, local render service on `127.0.0.1` with
  headless Chrome and ffmpeg.
