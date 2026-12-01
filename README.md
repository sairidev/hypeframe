<p align="center">
  <b>◆ hypeframe</b><br>
  The local engine for <a href="https://hype-frame.com">HypeFrame Web</a>.<br>
  Code clips, video renders and (soon) AI assistants run on your own machine. The web is just the screen.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/hypeframe"><img alt="npm" src="https://img.shields.io/npm/v/hypeframe?color=3DD6C3&label=npm"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-3DD6C3"></a>
  <a href="README.id.md"><img alt="Bahasa Indonesia" src="https://img.shields.io/badge/baca-Bahasa%20Indonesia-B49CFF"></a>
</p>

```bash
npx hypeframe
```

> **Preview.** HypeFrame Web is opening in stages. The protocol and commands may still change before 1.0.

## Contents

- [How it works](#how-it-works)
- [Install](#install)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Rendering](#rendering)
- [Security and privacy](#security-and-privacy)
- [Data folder](#data-folder)
- [Troubleshooting](#troubleshooting)
- [Development](#development)
- [License](#license)

## How it works

```
 Your browser (phone / PC)             HypeFrame servers                    Your machine
┌──────────────────────────┐     ┌──────────────────────────┐     ┌──────────────────────────────┐
│ HypeFrame Web            │◄───►│ Gateway                  │◄────│ hypeframe (local engine)     │
│ editor, preview,         │ WS  │ accounts, device list,   │ WS  │ (connects out to the gateway,│
│ projects saved in the    │     │ relays control messages  │     │  never opens a port)         │
│ browser                  │     └──────────────────────────┘     │ headless Chrome + ffmpeg     │
│                          │◄────────── http://127.0.0.1 ─────────│ local render service         │
└──────────────────────────┘   project files and finished video   └──────────────────────────────┘
                               go direct, never through a server
```

- **Connection.** The engine opens an outgoing connection to the HypeFrame gateway. No port forwarding, no router setup.
- **Only small messages pass the gateway**, such as "status" and "give me a render key".
- **Files never touch a server.** Projects and results move between the browser and the engine over `127.0.0.1` on
  the same machine.
- **Same motion engine everywhere.** Renders use the same motion engine as the HypeFrame phone app and the render
  server, so the output matches.

## Install

| | |
|---|---|
| Node.js | 20.3 or newer ([download](https://nodejs.org)) |
| System | Windows 10/11, macOS, Linux (x64 or arm64) |
| Android | Through Termux (`pkg install nodejs`). Rendering needs Chromium; the HypeFrame app (APK) is the easier route. |
| iPhone / iPad | Cannot run the engine. Use HypeFrame Web with "In this browser" rendering. |
| Chrome | Uses the installed Chrome or Edge. Without one, Chrome for Testing is downloaded once (about 150 MB). |
| RAM | 8 GB or more for 1080p video. 4 GB is enough for small videos. |

Run it once without installing:

```bash
npx hypeframe
```

Or install it so `hypeframe` is always there (needed for **Start automatically**):

```bash
npm i -g hypeframe
```

```powershell
# Windows, with a check for Node.js first
irm https://raw.githubusercontent.com/sairidev/hypeframe/main/install.ps1 | iex
```

```bash
# macOS / Linux, with a check for Node.js first
curl -fsSL https://raw.githubusercontent.com/sairidev/hypeframe/main/install | bash
```

## Quick start

1. Open [HypeFrame Web](https://hype-frame.com) and sign in with Google.
2. On the machine that will do the work, open a terminal and run `hypeframe` (or `npx hypeframe`).

```
  ◆ hypeframe v0.2.0
  local engine for HypeFrame Web

  Account    ▲ not connected
  Engine     stopped
  Device     LAPTOP-RAFI (windows)
  Render     Chrome · GPU off
  24 hours   -
  Version    0.2.0 · Node 22.15.0

◆  What would you like to do?
│  ● Start the engine (connects your account first)
│  ○ Open HypeFrame Web
│  ○ Render speed test
│  ○ Render history
│  ○ ✦ AI assistant on this machine (coming soon)
│  ○ Start automatically
│  ○ Settings
│  ○ Check this machine
│  ○ Free up space
│  ○ Create a problem report
│  ○ Update hypeframe
│  ○ Connect to an account
│  ○ Exit
└
```

3. Pick **Start the engine**. It prints a code and a link and opens your browser:

```
16:03:20  ● Open https://hype-frame.com/sambung?kode=KJ4M-7QXP and press Connect. Code: KJ4M-7QXP
```

4. Check the device name on that page and press **Connect**.

```
16:03:31  ✔ Connected to account r***@gmail.com
16:03:32  ✔ Engine ready. Keep this window open while you use HypeFrame Web.
16:03:32  ↳ Press Ctrl+C to stop.
16:03:36  ✔ Render ready (Chrome 131.0.6778.86).
```

Keep the window open. HypeFrame Web shows **"Engine: LAPTOP-RAFI · connected"** in the corner. Next time just run
`hypeframe` again; a connected device does not need a new code.

The terminal speaks Indonesian when your system does and English otherwise. Pin it with
`hypeframe config --language id|en|auto` or `HYPEFRAME_LANG`.

## Commands

`hypeframe` with no command opens the menu in a terminal. Outside a terminal (services, autostart, CI) it starts the
engine directly. Every menu item is also a command:

| Command | What it does |
|---|---|
| `hypeframe start` | Start the engine; connects the account first when needed |
| `hypeframe login` | Connect this device to a HypeFrame account |
| `hypeframe logout` | Remove the device token from this machine (`keluar` also works). To revoke it from the account side, use **Disconnect** on the web |
| `hypeframe status` | Account, engine, render, version |
| `hypeframe open` | Open HypeFrame Web in the browser |
| `hypeframe doctor` | Check Node, disk space, ffmpeg, Chrome and its encoders, gateway and web |
| `hypeframe bench` | Measure H.264 encoding at 720p and 1080p in the render Chrome; estimates a 60-second video |
| `hypeframe history` | Renders from the last 24 hours, with file paths |
| `hypeframe autostart on\|off` | Start the engine when you sign in (Startup folder / LaunchAgent / systemd user unit) |
| `hypeframe config` | Device name, GPU, language; interactive in a terminal |
| `hypeframe clean` | Remove the downloaded Chrome, cached render pages, old logs and failed renders. Finished videos stay |
| `hypeframe report` | Write a problem report (versions, settings, recent log) with tokens masked |
| `hypeframe update` | `npm i -g hypeframe@latest` |

| Option | Meaning |
|---|---|
| `--gpu` / `--no-gpu` | Render with the device GPU: faster for heavy WebGL. Without it, renders use SwiftShader like the render server, so output matches exactly |
| `--name <name>` | Device name shown on the web (default: computer name, up to 40 characters) |
| `--no-browser` | Do not open a browser while connecting; the link is still printed. For headless servers |
| `--language id\|en\|auto` | Terminal language (with `config`) |
| `--gateway <url>` | Gateway address (default `https://api.sairipedia.com`) |
| `--web <url>` | HypeFrame Web address (default `https://hype-frame.com`). The render page comes from here, and only this origin may use the local render service |

The 0.1.0 spellings `--nama` and `--tanpa-browser` still work.

| Environment variable | Meaning |
|---|---|
| `HYPEFRAME_GATEWAY_URL`, `HYPEFRAME_WEB_URL` | Same as `--gateway`, `--web` |
| `HYPEFRAME_DIR` | Data folder (default `~/.hypeframe`) |
| `HYPEFRAME_CHROME` | A specific Chrome binary instead of the automatic search |
| `HYPEFRAME_LANG` | `id` or `en` |
| `NO_COLOR`, `FORCE_COLOR` | Turn terminal colors off or on |

One data folder runs one engine at a time. A second copy stops with "The engine is already running in another
terminal."

### Managing devices

**Settings → My devices** on HypeFrame Web lists each device with its name, system, status, engine version and render
readiness. You can **rename** it, **make it primary** (used when several are connected) or **disconnect** it (the token
is revoked and the engine on that machine stops at once). An account can have up to **5 devices**. Engines that are too
old are marked **Needs update**: run `hypeframe update` or `npx hypeframe@latest`.

## Rendering

**What runs on the engine:** saving videos when "On my engine" is selected, and code clips (engine first, then the
render server on the Max plan, then the browser).

**One render, step by step**

1. The web asks the engine for a render key through the gateway, then sends the project straight to
   `http://127.0.0.1:<port>` in 8 MB parts, each with a sha256 digest.
2. The engine starts headless Chrome with a fresh profile and loads the HypeFrame render page. The page comes from
   HypeFrame Web and is cached per version; rarely used files such as fonts and effects are fetched on demand.
3. The MP4 (H.264) goes back to the browser. Transparent clips become WebM.

**Limits:** one render at a time (others queue), 30 minutes per render, results kept 24 hours. **Transparent clips**
need a Chrome that can encode VP9 with alpha. Headless Chrome on Windows cannot, so the engine refuses those quickly and
the web makes them elsewhere; the terminal says so when the engine starts.

## Security and privacy

- **Allowed messages only.** The engine accepts `status` and `kunci` (render key) and nothing else. The gateway filters
  too, but the engine never relies on that, so a server cannot make the engine run arbitrary commands. There is no
  remote terminal.
- **Local render service** listens on `127.0.0.1` only. CORS is limited to the HypeFrame Web origin, with Chrome's
  local network access permission. Every render needs a ticket signed (HMAC-SHA256) with a random key made each time
  the engine starts; the key is only handed, through the gateway, to tabs signed in as the engine's owner.
- **The render Chrome has no internet.** Every host name resolves to nothing except `127.0.0.1`, so code inside a clip
  cannot send data out.
- **Device token** (`hfm_…`) lives in `~/.hypeframe/akun.json`, readable by the owner only. It is never printed, and is
  masked in the log file and problem reports. The gateway stores only its sha256.
- **Phishing codes.** Never approve a code you did not run yourself. When a code was requested from a different
  network than your browser, the approval page shows a warning.
- **Sent to the server:** device name, operating system, engine version, render capabilities and the local port.
  Projects and videos are not.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Data folder

```
~/.hypeframe/
├── akun.json          device token (owner-readable only)
├── settings.json      name, GPU, language, addresses
├── mesin.kunci        one engine per folder
├── log/hypeframe.log  plain-text log, tokens masked (rotated at 1 MB)
├── cache/
│   ├── chrome/        Chrome for Testing (when downloaded)
│   └── halaman/<ver>/ render page from HypeFrame Web (last 2 versions)
└── kerja/render/      render jobs and results (removed automatically)
```

To remove everything: press **Disconnect** on the web, then delete `~/.hypeframe`.

## Troubleshooting

Start with `hypeframe doctor`: it checks everything the engine needs and says what blocks rendering.

| Symptom | Cause and fix |
|---|---|
| `npx` not found | Node.js is missing or too old. Install Node.js 20.3+ |
| "Gateway unreachable. Retrying..." | Internet or server trouble. The engine keeps retrying |
| "The code expired" | Codes last 10 minutes. Run `hypeframe` again |
| "This account already has 5 devices" | Disconnect one under **My devices** |
| The web shows "disconnected" | The engine window closed, the computer slept or the internet dropped. Run it again; it also reconnects by itself |
| "Rendering is not available yet: …" | Chrome or the render page is not ready. The engine retries every 10 minutes. Check the internet or set `HYPEFRAME_CHROME` |
| Web: "the engine cannot be reached from this browser" | The web is open on another device, or local network access was denied. Open the web on the same machine and allow access. The video is made in the browser meanwhile |
| "Transparent clips are made elsewhere" | This Chrome has no VP9 alpha. Transparent clips are made on the server or in the browser |
| "This engine is too old" | `hypeframe update` or `npx hypeframe@latest` |
| "already connected from another window or computer" | The same token is in use elsewhere. Close one of them |
| A 1080p render fails with "Encoding error." | Not enough memory. Close other apps, or choose the **Saver** quality |

Still stuck? Run `hypeframe report` and send the file to the HypeFrame team.

## Development

This repository is a small monorepo in the style of [OpenCode](https://opencode.ai): TypeScript, Bun for
tooling, and a package that runs on plain Node.js.

```
packages/
├── hypeframe/            the npm package
│   ├── bin/hypeframe.js  entry: checks the Node version, loads dist/index.js
│   ├── src/
│   │   ├── index.ts      arguments → command or menu
│   │   ├── cli/          menu.ts, args.ts, commands/*.ts
│   │   ├── engine/       pairing.ts, connection.ts, handler.ts
│   │   ├── render/       service.ts, job.ts, chrome.ts, page.ts
│   │   ├── config/       paths, account, lock, settings, version
│   │   ├── ui/           theme (colors), log, banner, locale (id/en)
│   │   └── util/         open, format
│   └── test/             node:test suites (run through tsx)
└── protocol/             message shapes, close codes, ticket format, error texts shared with the web
script/build.ts           Bun.build → packages/hypeframe/dist/index.js
script/release.ts         typecheck, test, build, npm publish (dry run unless --publish)
install, install.ps1      installers
```

```bash
npm install                 # or: bun install
npm run dev -- status       # run from source (tsx)
npm run typecheck
npm test                    # unit tests + the render service with a fake renderer
HF_TEST_CHROME=1 npm test   # plus a real render in Chrome (needs HF_DIST_RENDER=<dist-render folder>)
npm run build               # Bun bundles src into dist (bun comes as a dev dependency)
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

### Protocol (version 1)

Engine ↔ gateway over `wss://<gateway>/mesin/ws`. Wire names are Indonesian because that is what the deployed gateway
and web speak; [`packages/protocol`](packages/protocol/src/index.ts) documents them in English.

| Direction | Message |
|---|---|
| engine → gateway | `{t:'halo', token, protokol:1, versi, os, nama, kemampuan:{render, chrome, transparan}, portLokal}` |
| gateway → engine | `{t:'ok', id}`, or close `4001` (bad hello), `4011` (token revoked), `4012` (other protocol), `4002` (replaced) |
| gateway → engine | `{t:'perintah', dari, id, jenis, ...}` |
| engine → gateway | `{t:'balas', ke, id, ok, ...}` to the asking tab, or `{t:'kabar', jenis, ...}` to every tab of the account |

Messages are at most 256 KB; an engine sends at most 300 messages a minute.

**Local render API** (`http://127.0.0.1:<port>`, `Authorization: Bearer v1.<body>.<HMAC>`)

| Route | Purpose |
|---|---|
| `POST /tugas` | create a job |
| `PUT /tugas/:job/potongan/:n` | a ZIP package part, header `x-sha256` |
| `POST /tugas/:job/mulai` | `{jumlah, ukuran, sha256}` |
| `GET /tugas/:job` | status |
| `GET /tugas/:job/hasil` | the MP4/WebM, supports `Range` |
| `DELETE /tugas/:job` | cancel |

A package holds `klip.json` (`{klip}`) or `proyek.json` (`{proyek, setelan}`), plus `aset/<id>`.

## License

[MIT](LICENSE) for the code in this repository. Installed dependencies carry their own licenses:

| Package | License |
|---|---|
| `ws`, `yauzl`, `picocolors`, `@clack/prompts` | MIT |
| `puppeteer-core`, `@puppeteer/browsers` | Apache-2.0 |
| `ffmpeg-static` | GPL-3.0-or-later (the package and the ffmpeg binary it downloads) |

Chrome for Testing is downloaded from Google under Google's terms. The HypeFrame render page (including Remotion and
GSAP) is **not** in this package; it is fetched from HypeFrame Web when used and follows its own licenses.
