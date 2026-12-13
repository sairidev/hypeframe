<p align="center">
  <b>◆ hypeframe</b><br>
  The local engine for <a href="https://hype-frame.com">HypeFrame Web</a>.<br>
  Code clips, video renders and AI agents run on your own machine. The web is just the screen.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/hypeframe"><img alt="npm" src="https://img.shields.io/npm/v/hypeframe?color=3DD6C3&label=npm"></a>
  <a href="LICENSE"><img alt="MIT" src="https://img.shields.io/badge/license-MIT-3DD6C3"></a>
  <a href="README.id.md"><img alt="Bahasa Indonesia" src="https://img.shields.io/badge/baca-Bahasa%20Indonesia-B49CFF"></a>
</p>

```bash
curl -fsSL https://hype-frame.com/install | bash
```

> **Preview.** HypeFrame Web is opening in stages. The protocol and commands may still change before 1.0.

## Contents

- [How it works](#how-it-works)
- [Install](#install)
- [Quick start](#quick-start)
- [Commands](#commands)
- [Rendering](#rendering)
- [AI agents](#ai-agents)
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

**macOS and Linux**

```bash
curl -fsSL https://hype-frame.com/install | bash
```

**Windows** (PowerShell)

```powershell
irm https://hype-frame.com/install.ps1 | iex
```

The installer downloads a single `hypeframe` program from
[GitHub Releases](https://github.com/sairidev/hypeframe/releases), checks it against `SHA256SUMS`, puts it in
`~/.hypeframe/bin` and adds that folder to your `PATH`. **No Node.js needed.** Open a new terminal afterwards and type
`hypeframe`. To pick a version: `HYPEFRAME_VERSION=0.3.0` (bash: `curl … | HYPEFRAME_VERSION=0.3.0 bash`). To update
later: `hypeframe update`.

**Android** (in Termux from [F-Droid](https://f-droid.org/packages/com.termux/), recommended, or
[Google Play](https://play.google.com/store/apps/details?id=com.termux), Android 11 and newer; the two builds cannot
replace each other, so remove one before installing the other)

```bash
pkg install -y curl && curl -fsSL https://hype-frame.com/install | bash
termux-wake-lock; hypeframe start
```

On Termux the same installer sets everything up by itself with `pkg`: Node.js, ffmpeg and Chromium (for renders; a
large download, once; skip it with `--no-render`), then hypeframe from npm. Termux from Google Play has no chromium
package: there the installer sets up Debian's chromium in a Linux mini instead (`hypeframe chromium`, about 300 MB,
once). `termux-wake-lock` keeps Android from stopping the engine while the screen is off; keep Termux open. AI agents
on a phone run in a Linux mini (Ubuntu under `proot-distro`), set up by itself the first time you add an agent (about
100 MB, once); their sign-in opens in the phone's browser by itself, where you pick your account.

**Videos on a phone** (0.10.0, Settings > "Videos on the phone"): by default HypeFrame Web makes them in its own tab
in the phone's browser, with the phone's GPU, and the engine is for the AI assistants. The second way,
`hypeframe chrome-hp`, lets the engine drive the phone's Chrome (its GPU too) over Wireless debugging: turn on
Developer options, "USB debugging" and "Wireless debugging", pair once with the code (split screen: Settings on top,
Termux below), and the engine connects by itself afterwards (`pkg install android-tools` is done for you). A Linux
Chromium in Termux has no way to the phone's GPU, which is why it is no longer used for renders on phones.

**Google Colab** (0.11.0): open
[the HypeFrame notebook](https://colab.research.google.com/github/sairidev/hypeframe/blob/main/colab/HypeFrame.ipynb),
run cell 1 (installs Google Chrome and hypeframe), optionally cell 2 (an AI agent: Antigravity or OpenCode sign in later
from HypeFrame Web, Codex uses `OPENAI_API_KEY` from Colab Secrets) and cell 3 (starts the engine and shows the
**Connect** link), then keep the tab open. Without a terminal, `hypeframe agent add <id> --no-login` installs an agent
and leaves the sign-in to the web. On a GPU runtime, *pakai_gpu* (experimental, 0.12.0) lets Chrome draw on the
NVIDIA GPU (`--gpu`: the engine finds a way to it through Vulkan or EGL and falls back to software); encoding stays on
the CPU, and cell 5 compares CPU and GPU speed. Tick *simpan_di_drive* to keep the device connected across sessions (its data folder goes to
`MyDrive/HypeFrame/mesin`; that folder holds this device's key, do not share it). On Colab the engine names the
device "Google Colab" and, like on any Linux machine where it runs as root, starts Chrome with `--no-sandbox` (Chrome
refuses to run as root otherwise; render pages stay limited to `127.0.0.1`). The free Colab tier has 2 CPUs, stops
idle sessions and limits long-running remote use, so renders are slower than on most laptops and the session may end;
a small VPS (the engine only needs outgoing connections) is the steadier choice.

**With Node.js** (20.3 or newer), the npm package works the same:

```bash
npx hypeframe          # run once, nothing installed
npm i -g hypeframe     # keep it installed
```

| | |
|---|---|
| System | Windows 10/11 (x64; ARM64 through emulation), macOS (Apple Silicon or Intel), Linux x64 or arm64 (glibc or musl/Alpine) |
| Android | Through Termux: the installer adds Node.js and ffmpeg with `pkg`. Videos are made in HypeFrame Web in the phone's browser (phone GPU), or by the engine with the phone's Chrome over Wireless debugging (`hypeframe chrome-hp`). Agents that ship only glibc programs cannot run there. |
| iPhone / iPad | Cannot run the engine. Use HypeFrame Web with "In this browser" rendering. |
| Google Colab | With the notebook in `colab/HypeFrame.ipynb` (see above). The session ends when the tab closes. |
| Chrome | Uses the installed Chrome or Edge. Without one, Chrome for Testing is downloaded once (about 150 MB). |
| ffmpeg | Comes with the npm package. The standalone program downloads the same build once (about 28 MB) and checks its sha256. |
| RAM | 8 GB or more for 1080p video. 4 GB is enough for small videos. |
| Disk | About 120 MB for the program, plus Chrome and ffmpeg when they are downloaded. |

## Quick start

1. Open [HypeFrame Web](https://hype-frame.com) and sign in with Google.
2. On the machine that will do the work, [install](#install) hypeframe, open a new terminal and run `hypeframe`.

```
  ◆ hypeframe v0.3.0
  local engine for HypeFrame Web

  Account    ▲ not connected
  Engine     stopped
  Device     LAPTOP-RAFI (windows)
  Render     Chrome · GPU off
  24 hours   -
  Version    0.3.0 · Bun 1.4.4 (standalone)

◆  What would you like to do?
│  ● Start the engine (connects your account first)
│  ○ Open HypeFrame Web
│  ○ ✦ AI assistant (no agent yet)
│  ○ Settings (name, language, start automatically, account)
│  ○ Help & maintenance (check, update, first-run guide)
│  ○ Exit
└
```

The first time, a short guide walks through the language, your HypeFrame account, an AI assistant and starting the
engine; every step can be skipped, and the guide is under **Help & maintenance** afterwards. Agents can be named
briefly in commands: `hypeframe agent add codex` (or `antigravity`, `opencode`).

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

Keep the window open: it reports renders and what the AI assistants do (a chat opened, each message, the tools they
use, permission requests, done). Press **Enter** at any time to see the status now. HypeFrame Web shows
**"Engine: LAPTOP-RAFI · connected"** in the corner. Next time just run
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
| `hypeframe update` | Update to the latest version (runs the installer again, or `npm i -g hypeframe@latest` for an npm install) |
| `hypeframe agent list` | AI agents on this machine and whether they are ready |
| `hypeframe agent check <id>` | Open a test chat with an agent and say why it cannot (e.g. `antigravity`), in the agent's own words |
| `hypeframe agent add\|login\|remove <id>` | Install an agent and log in with your own account (`antigravity-acp`, `codex-acp`, `opencode`), log in again, or remove it. An agent you already installed yourself is used as it is; `--download` takes the official download anyway |
| `hypeframe blender status\|pasang\|hapus` | Blender for Studio Blender: show the Blender found and its GPU, download the official Blender 5.3.1 (sha256-checked), or remove it |
| `hypeframe blender path <file>` | Use a Blender you installed yourself (empty = automatic search again) |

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
| `HYPEFRAME_BLENDER` | A specific Blender binary instead of the automatic search |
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

### Blender (Studio Blender)

Studio Blender on HypeFrame Web runs Python scripts in real Blender on this machine (computer, server or Google
Colab; never in the browser). Install it once with `hypeframe blender pasang` (official Blender 5.3.1 build, checked
against its published sha256; on Linux as root the X/GL libraries it needs are installed with apt-get), or point to
your own with `hypeframe blender path`. The engine tells the web which Blender it has and the Cycles GPU it can use
(OptiX, CUDA, HIP, Metal, oneAPI). A job package holds `blender.json` (output, engine, samples, frames, size),
`skrip.py` and project files; HypeFrame's wrapper applies the settings around the script and returns an MP4 (WebM with
alpha), a PNG, a `.glb` with animations or the `.blend` file. Script errors come back with Blender's traceback. Blender
is GPL software run as a separate program; it is not bundled with HypeFrame.

## AI agents

Chat with an AI agent that runs on this machine, from the Assistant page of HypeFrame Web (on this computer, or on a
phone or tablet while the engine runs). Set each agent up once in the terminal: run `hypeframe`, choose **✦ AI
assistant**, pick the agent, then **Install** and **Log in** (or `hypeframe agent add <id>`).

Each agent signs in with **your own account and subscription**; HypeFrame pays for and passes on no AI service.

| Agent | Id | Account |
|---|---|---|
| Antigravity | `antigravity-acp` | your Google account (including Google AI plans) |
| Codex | `codex-acp` | your ChatGPT account (Plus, Pro…), through "Sign in with ChatGPT" |
| OpenCode | `opencode` | the providers you set up in OpenCode |

Claude Code is not offered: Anthropic does not allow Claude Pro/Max sign-in in other apps, only API keys. With a Claude
subscription, use Claude's own apps and connect HypeFrame over MCP (HypeFrame Web → Settings → MCP).

- Agents are downloaded from the official [ACP Registry](https://agentclientprotocol.com) and checked against its
  sha256. They run unmodified; HypeFrame talks to them over the Agent Client Protocol. An agent you installed yourself
  before (the same program on `PATH`; on Windows an `.exe`) is used instead of a second download, and **Remove** leaves
  your copy alone.
- The agent's model, mode and other choices can be picked on the web. Modes that skip asking are not offered there.
- Chat history is kept in the project folder (`riwayat/`, up to 2 MB per chat) and in the browser. The gateway only
  passes messages on.
- A file the agent makes in the project folder (image, audio, video, font, Lottie/JSON, up to 4 MB) goes into the open
  project with the `add_file_from_computer` tool.
- Each chat works in `~/.hypeframe/proyek/<project>`. What HypeFrame enforces:
  - file reads and writes the agent asks HypeFrame to do outside that folder are refused;
  - permission requests that name a place outside it are rejected without asking;
  - requests that name no place, and terminal commands, follow the permission mode on the web (Settings > AI tool
    permissions): Manual asks you, Automatic runs them, Off refuses them;
  - agent modes that skip asking (such as "bypass permissions", "accept edits" or "full access" in your own agent
    settings) are switched back to the normal mode for every chat.
- An agent's own built-in tools that never ask (for example reading files) follow that agent's own settings, and
  HypeFrame does not sandbox the agent process. Keep each agent on its normal "ask" setting.
- HypeFrame tools (create a project, add clips, render…) reach the agent through `hypeframe mcp-bridge` and run in the
  HypeFrame Web tab that sent the message, with the same permission rules as any AI. When no tab is open, the agent
  gets a clear error and the terminal says so.
- **Full terminal** (0.9.3): the terminal button in an agent's chat on the web opens the agent's own terminal program on
  this device (OpenCode's TUI, the Codex CLI, Antigravity's `agy`) in that browser tab, so every command, setting,
  model and mode of the agent works there. Inside it the agent's own settings apply (HypeFrame's permission rules cover
  only the HypeFrame tools it gets). The Codex CLI is downloaded once from its GitHub release (sha256 checked) unless
  `codex` is already installed. Needs the installed program (Bun's pseudo terminal, also on Windows), or Node on Linux
  and Android.

## Security and privacy

- **Allowed messages only.** The engine accepts `status`, `kunci` (render key) and the agent chat messages
  `agen.mulai`, `agen.kirim`, `agen.izin`, `agen.batal`, `agen.opsi`, `agen.riwayat` and `agen.akun` (the agent's
  account: sign in/out, OpenCode's own API), `terminal.buka` / `terminal.tutup` with their `tty` stream (an agent's full
  terminal), plus `render.relai` from the gateway, and nothing else. The gateway filters too, but the engine never
  relies on that. A chat message can only reach an agent you installed and logged in to on this machine. The full
  terminal only starts an installed agent's own terminal program in its project folder (never a shell of its own), for a
  signed-in tab of the engine's owner; keystrokes count only from the tab that has it, and a terminal no tab looks at
  for 15 minutes is closed.
- **Local render service** listens on `127.0.0.1` only. CORS is limited to the HypeFrame Web origin, with Chrome's
  local network access permission. Every render needs a ticket signed (HMAC-SHA256) with a random key made each time
  the engine starts; the key is only handed, through the gateway, to tabs signed in as the engine's owner.
- **The render Chrome has no internet.** Every host name resolves to nothing except `127.0.0.1`, so code inside a clip
  cannot send data out.
- **Device token** (`hfm_…`) lives in `~/.hypeframe/akun.json`, readable by the owner only. It is never printed, and is
  masked in the log file and problem reports. The gateway stores only its sha256.
- **Phishing codes.** Never approve a code you did not run yourself. When a code was requested from a different
  network than your browser, the approval page shows a warning.
- **Sent to the server:** device name, operating system, engine version, render capabilities, the local port and the
  list of agents (id, name, ready). Agent chats pass through the gateway to your own browser tabs and are not stored
  there. Projects and videos are not sent.

Found a vulnerability? See [SECURITY.md](SECURITY.md).

## Data folder

```
~/.hypeframe/
├── bin/hypeframe      the standalone program (curl installer)
├── akun.json          device token (owner-readable only)
├── settings.json      name, GPU, language, addresses
├── mesin.kunci        one engine per folder
├── agen/<id>/         installed AI agents (how to start them; API keys you typed, owner-readable only;
│                      kerja/ = the empty folder the agent process starts in)
├── proyek/<project>/  agent working folders (the only place agents may read and write); riwayat/ = chat history
├── log/hypeframe.log  plain-text log, tokens masked (rotated at 1 MB)
├── cache/
│   ├── chrome/        Chrome for Testing (when downloaded)
│   ├── ffmpeg/        ffmpeg for the standalone program (checked download)
│   └── halaman/<ver>/ render page from HypeFrame Web (last 2 versions)
└── kerja/render/      render jobs and results (removed automatically)
```

To remove everything: press **Disconnect** on the web, run `hypeframe autostart off`, delete `~/.hypeframe` and remove
the `# hypeframe` line the installer added to your shell profile (Windows: the `.hypeframe\bin` entry in the user
`PATH`). An npm install goes with `npm rm -g hypeframe`.

## Troubleshooting

Start with `hypeframe doctor`: it checks everything the engine needs and says what blocks rendering.

| Symptom | Cause and fix |
|---|---|
| `hypeframe` not found right after installing | Open a new terminal so it picks up the new `PATH` |
| `npx` not found | Node.js is missing or too old. Use the curl/PowerShell installer instead, or install Node.js 20.3+ |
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
tooling, an npm package that runs on plain Node.js, and standalone binaries (Bun runtime with the code built in) for
the curl installer.

```
packages/
├── hypeframe/            the npm package
│   ├── bin/hypeframe.js  entry: checks the Node version, loads dist/index.js
│   ├── src/
│   │   ├── index.ts      arguments → command or menu
│   │   ├── cli/          menu.ts, args.ts, commands/*.ts
│   │   ├── engine/       pairing.ts, connection.ts, handler.ts
│   │   ├── render/       service.ts, job.ts, chrome.ts, page.ts, ffmpeg.ts
│   │   ├── config/       paths, account, lock, settings, version
│   │   ├── ui/           theme (colors), log, banner, locale (id/en)
│   │   └── util/         open, format, runtime
│   └── test/             node:test suites (run through tsx)
└── protocol/             message shapes, close codes, ticket format, error texts shared with the web
script/build.ts           npm bundle, or --compile <targets> for standalone binaries + archives
script/release.ts         typecheck, test, build, npm publish (dry run unless --publish)
install, install.ps1      the installers served at hype-frame.com/install and /install.ps1
.github/workflows/        ci.yml (every push), release.yml (tag v*: binaries, GitHub Release, installer test)
```

```bash
npm install                 # or: bun install
npm run dev -- status       # run from source (tsx)
npm run typecheck
npm test                    # unit tests + the render service with a fake renderer
HF_TEST_CHROME=1 npm test   # plus a real render in Chrome (needs HF_DIST_RENDER=<dist-render folder>)
npm run build               # Bun bundles src into dist (bun comes as a dev dependency)
npx bun run script/build.ts --compile host   # standalone binary for this machine in dist/standalone/
```

Binary targets: `linux-x64`, `linux-x64-baseline` (CPUs without AVX2), `linux-arm64`, `linux-x64-musl`,
`linux-arm64-musl`, `darwin-x64`, `darwin-arm64`, `windows-x64`, `windows-x64-baseline`.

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
| `ffmpeg-static` | GPL-3.0-or-later (the package and the ffmpeg binary it downloads; the standalone program downloads the same ffmpeg build) |

The standalone program also contains the [Bun](https://bun.sh) runtime (MIT; it includes JavaScriptCore, LGPL-2.1).
Chrome for Testing is downloaded from Google under Google's terms. The HypeFrame render page (including Remotion and
GSAP) is **not** in this package; it is fetched from HypeFrame Web when used and follows its own licenses.
