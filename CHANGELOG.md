# Changelog

All notable changes to the `hypeframe` npm package. Versions follow [semver](https://semver.org); before 1.0 a minor
version may change commands.

## 0.15.0 — 2026-12-13

### Added

- **Blender engine for Studio Blender.** `hypeframe blender pasang` downloads the official Blender 5.3.1 build
  (checked against its published sha256) into the engine's data folder; `hypeframe blender status|hapus|path <file>`
  show, remove, or point to an existing Blender. The engine also finds a Blender already installed (PATH,
  `HYPEFRAME_BLENDER`, Program Files, /Applications) and reports its version and the Cycles GPU it can use
  (OptiX, CUDA, HIP, Metal, oneAPI) to HypeFrame Web.
- **Blender jobs** (ticket kind `blender`): a package with `blender.json` + `skrip.py` + project files runs headless
  Blender with HypeFrame's wrapper (size, fps, frames, engine, samples, GPU, transparency), then returns an MP4 (WebM with
  alpha), a PNG, a `.glb` with animations, or the `.blend` file. Real per-frame progress; script errors come back with
  Blender's traceback. Works locally and through the gateway for other devices and Google Colab.
- Linux servers and Colab: missing X/GL libraries Blender needs are installed with apt-get when running as root.

## 0.14.1 — 2026-12-07

### Fixed

- **Google Antigravity could sign in but not open a chat** ("[Errno 13] Permission denied: …/localharness_external").
  Google's ZIP holds two programs, `agy_acp_server.par` and the helper `localharness_external` it starts itself,
  both marked executable; ZIP downloads were unpacked without that flag, and only the main program got it back.
  ZIPs made on Unix now keep their executable flags (as `.tar.gz` downloads already did), and an agent unpacked by an
  earlier engine is repaired when it starts: programs (ELF, Mach-O, `#!` scripts) next to its own program get the flag
  back, inside the HypeFrame agent folder only. No new download is needed.

## 0.14.0 — 2026-12-06

### Removed

- `--ffmpeg-encode` and the notebook's *encode_cepat* (both from 0.13.0). Measured on Google Colab with a T4: once
  Chrome draws on the GPU (`--gpu`), Chrome's own encoder is faster than handing every frame to ffmpeg's NVENC
  (1080p 58 vs 31 fps, 720p 274 vs 50 fps); without a GPU it gained only about 30%. The slow part on Colab was
  drawing with SwiftShader, which `--gpu` (*pakai_gpu*) already solves. Videos are encoded in Chrome again, as before
  0.13.0; an existing `ffmpegEncode` setting is ignored.

### Fixed

- Notebook cell 5: the CPU run passes `--no-gpu`, so a saved GPU setting no longer turns it into a second GPU run.

### Added

- Real-render test (`HF_TEST_CHROME=1`) of a whole video with a shape, text and audio, not only code clips.

## 0.13.0 — 2026-12-06

### Added

- **Encoding outside Chrome (experimental): `--ffmpeg-encode`.** Chrome still draws every frame, but hands it over as
  a JPEG and this engine's ffmpeg encodes the video: with NVIDIA's encoder (NVENC, `h264_nvenc`) when an NVIDIA GPU
  and an ffmpeg that can use it are here (Google Colab T4/L4: Ubuntu's own ffmpeg can), otherwise x264 on the CPU.
  Chrome on Linux cannot use NVIDIA's encoder at all. Measured on 2 CPUs at 1080p: drawing + Chrome's own H.264
  encoder 3.3 fps, drawing + handing frames out 6.6 fps. Whole videos only (code clips keep the motion engine). The
  output is H.264 (BT.709) + AAC like before. Needs the HypeFrame Web render page from 2026-12-06 on; an older page
  ignores it and encodes in Chrome as before.
- `hypeframe bench --ffmpeg-encode` measures both ways side by side.
- Notebook `colab/HypeFrame.ipynb`: *encode_cepat* in cell 3, and cell 5 compares encoding in and outside Chrome.

## 0.12.2 — 2026-12-06

### Added

- `hypeframe agent check <id>` opens a test chat with an agent the way HypeFrame Web does and prints why it cannot,
  in the agent's own words (for Google Colab: `!hypeframe agent check antigravity`).

### Changed

- After signing in from HypeFrame Web, "signed in, but the agent cannot open a chat yet" now carries the agent's reason
  (its error and, when that says little, its last lines) instead of only "try again". Long token-like strings are cut.

## 0.12.1 — 2026-12-06

### Fixed

- **Signing in to Antigravity (and Codex) from HypeFrame Web when the engine runs on another device** (Google Colab, a
  server). After choosing the account, Google's page went back to the agent at `127.0.0.1:<port>` in the user's own
  browser, which cannot reach the engine's device ("refused to connect"), so the sign-in never finished. The web now
  asks for that page's address and the engine opens it on its own device, where the agent waits. Only the agent's own
  return address (same host, port and path as in its sign-in link) with that sign-in's `state` is accepted.

## 0.12.0 — 2026-12-06

### Added

- **GPU on Linux servers with NVIDIA (experimental, for Google Colab T4/L4/A100).** With `--gpu` the engine tries
  ways for headless Chrome to reach the GPU (ANGLE on Vulkan, then on EGL), checks which one actually draws WebGL on
  the GPU (not SwiftShader / llvmpipe), remembers it (`chrome-gpu.json`, known flags only) and renders with it; when
  none works renders stay in software. `hypeframe start` and `hypeframe bench` say which GPU draws, and the web shows
  "Chrome 158 · GPU Tesla T4". Video encoding stays on the CPU (Chrome on Linux has no NVIDIA encoder), so 3D, WebGL
  and heavy effects gain the most.
- Notebook `colab/HypeFrame.ipynb`: *pakai_gpu* in cell 3 (sets up NVIDIA's Vulkan/EGL driver of the runtime) and a new
  cell **5. Tes kecepatan** that compares CPU and GPU.

## 0.11.1 — 2026-12-06

### Added

- `hypeframe agent add <id> --no-login` installs an AI agent without signing in; the sign-in happens later from
  HypeFrame Web (Settings > My devices > Sign in / Use my own API). Google Colab has no terminal to sign in from: there
  Antigravity's own login waited for a code nobody could type and OpenCode's asked for a choice it could not get.
- Notebook `colab/HypeFrame.ipynb`: new cell **2. Asisten AI** installs Antigravity, Codex or OpenCode. Codex signs in
  with an OpenAI API key from Colab Secrets (`OPENAI_API_KEY`), never written in the notebook.

## 0.11.0 — 2026-12-06

### Added

- **Google Colab**: the notebook `colab/HypeFrame.ipynb` installs Google Chrome and hypeframe, starts the engine and
  shows the Connect link; *simpan_di_drive* keeps the data folder (and so the connection) in Google Drive. On Colab
  (`COLAB_RELEASE_TAG`, or `HYPEFRAME_COLAB=1` from the notebook) the device is named "Google Colab" instead of the
  random host name, and the engine reminds you to keep the notebook tab open.

### Fixed

- Linux as root (Google Colab, Docker, a VPS logged in as root): Chrome refused to start ("Running as root without
  --no-sandbox is not supported"), so renders fell back to the browser. Chrome now starts there with `--no-sandbox`
  `--disable-dev-shm-usage` for renders, the Chrome check and the speed test. Normal users keep the defaults; render
  pages stay limited to `127.0.0.1`.

## 0.10.0 — 2026-12-04

### Added

- Phones (Termux): Settings > "Videos on the phone" chooses where videos are made.
  - **In the phone's browser** (the default): HypeFrame Web renders in its own tab with the phone's GPU; this engine
    is for the AI assistants and no longer starts a Linux Chromium (which has no way to the phone's GPU). The web
    shows it as such instead of a render error.
  - **By this engine: the phone's Chrome** (`hypeframe chrome-hp`): Termux's adb (`pkg install android-tools`) connects
    to the phone itself over Wireless debugging (paired once, split screen with Settings), Chrome's DevTools is
    forwarded to 127.0.0.1 and renders run in a new Chrome tab with the phone's GPU. The connection port, which changes
    whenever Wireless debugging is turned on again, is found through mDNS or asked for. The render tab may only reach
    this engine, is closed afterwards, and Chrome itself is never closed. `hypeframe doctor` and the render speed test
    use it too.

## 0.9.5 — 2026-12-04

### Fixed

- Android: Chromium's own check (when every way to start it fails) showed only the lines every container logs
  ("Failed to initialize a udev monitor", "Failed to connect to the bus"). Those are left out now; it shows what
  Chromium printed instead of the page and its other log lines (`hypeframe doctor` and the render speed test list
  them line by line), starts with a profile folder of its own, and tries once more in one process without the GPU.

## 0.9.4 — 2026-12-04

### Fixed

- Android: when Chromium could not be started, the error showed "[object Object]" for a failed DevTools socket (its
  ErrorEvent is not an Error). It now shows the socket's own reason.
- Android: when every way to start Chromium fails, the engine starts Chromium once on its own (no DevTools link) and
  puts what it said first in the error (in `hypeframe doctor`, the render speed test and HypeFrame Web): whether it
  can open a page at all, its exit code and the line it logged, e.g. "GPU process isn't usable".
- Android: one more way to start Chromium, without any GPU process (`--disable-gpu --disable-software-rasterizer
  --in-process-gpu`), for Chromium in the Linux mini quitting when its software GPU cannot start under proot.

## 0.9.3 — 2026-12-04

### Added

- Full terminal of an agent, opened from HypeFrame Web (Asisten > the terminal button, or ⋯ > Terminal penuh): the
  agent's own terminal program runs on this device and is shown in the web tab, so every command, setting, model and
  mode of the agent works there. OpenCode runs its own TUI, Codex the official Codex CLI (downloaded once from its
  GitHub release, sha256 checked, or your own `codex`), Antigravity its `agy` CLI (inside the Linux mini on Android,
  or when it is installed on the computer). The agent keeps the HypeFrame tools of the tab that opened it.
  Opening it again from another tab or after a reload takes it over with the recent screen; a terminal nobody looks
  at for 15 minutes is closed. Uses Bun's pseudo terminal in the installed program (Windows, macOS, Linux) and
  util-linux `script` with Node on Linux and Android.

### Changed

- The instructions for agents describe one scene engine: every scene is one HTML page with `window.seek(t)`, with
  GSAP, three.js, Lottie, PixiJS and `HF.shader` built in.

## 0.9.2 — 2026-12-03

### Fixed

- Android: render still did not start on some phones ("socket hang up"). Chromium is now also tried without its GPU
  process (`--disable-gpu`, with and without one process), the way Termux's Chromium most often needs.
- When every way to start Chromium fails, the error names each different reason instead of only the first
  ("socket hang up" said nothing about why the pipe ways failed too).

### Added

- HypeFrame Web shows why render cannot start on a device and the one command that helps (`hypeframe chromium` on
  Android without the Linux mini Chromium, otherwise `hypeframe doctor`), instead of "being prepared" forever.
  After `hypeframe chromium` finishes in another Termux session, the engine tries rendering again by itself.

## 0.9.1 — 2026-12-03

### Fixed

- Android: the render speed test (Help > Render speed test, `hypeframe bench`) stopped at "socket hang up": it
  started Chromium the plain way instead of the way found to work on this phone (pipe, safer flags). It now runs the
  same Chrome check as the engine first; when no way works it says why and points to `hypeframe chromium`.

## 0.9.0 — 2026-12-02

### Added

- Agent accounts from HypeFrame Web (Settings > My devices): sign in, switch account, sign out, and OpenCode's own
  API, without a terminal. A sign-in runs the agent's own way of signing in on this device and hands its page to the
  web; Antigravity's code from that page is typed in for the user (pasted in the web, or read from the clipboard
  when the user comes back to the tab). The terminal login runs in a terminal of its own (util-linux `script`, 400
  columns, so the link stays whole). A login started from the web never opens this phone's browser.
- An agent whose account changed (signed in or out from another terminal or from the web, a new key, OpenCode's own
  API) is restarted within seconds; the web picks the chat up again with the new account by itself.

### Fixed

- HypeFrame tools missing in agents that connect to them while the chat is being created (OpenCode, likely Codex
  too): the tab's tool route was registered after `session/new`, so their first `tools/list` came back empty and they
  kept that. The route is now there before the agent hears of the chat.
- Android: Chromium that closes before its DevTools socket answers ("socket hang up") is tried over a pipe instead
  (no socket); the way that works is remembered for renders and the render speed test too.

## 0.8.2 — 2026-12-02

### Added

- Sign out of an agent: AI assistant menu > agent > Sign out, or `hypeframe agent logout <agent>`. Uses the agent's
  own `logout` (ACP) when it offers one and removes the keys HypeFrame saved for it. Switch account now signs out
  first, then signs in.
- OpenCode with your own API: AI assistant menu > OpenCode > Use your own API URL. Any OpenAI-compatible address
  (a provider, a company gateway, a local server) with its key; the model list is read from `<address>/models`.
  HypeFrame writes its own `opencode.json` in the HypeFrame folder (your own OpenCode setup is not touched); the key
  stays in the agent's owner-only `env.json` and the file only refers to it.

### Fixed

- Changing the model from HypeFrame Web failed with "unknown config option" for agents that make new choice ids per
  chat (OpenCode): the web reused the ids of an older chat. The engine now keeps each chat's current choices
  (including the agent's own updates) and finds a choice again by its name.

## 0.8.1 — 2026-12-02

### Fixed

- Android: Chromium that could not open a page (`net::ERR_ABORTED at http://127.0.0.1:…` in the device check) is tried
  again with safer settings (the network service inside the browser process, then everything in one process); the
  first that works is remembered and used for every render, and the device check names it. When none works, the error
  carries the line Chromium itself logged and points to `hypeframe chromium`.
- Android: the GPU setting is always off and no longer asked (Termux's Chromium cannot use the phone's GPU; without the
  software renderer it may not open pages at all). Chromium also starts without `/dev/shm`, which Android does not have.
- Android: once `hypeframe chromium` was run, its Chromium (Linux mini) is used even when Termux's own is installed.

## 0.8.0 — 2026-12-02

### Added

- Render from another device: when HypeFrame Web is open on a different device than the engine (the engine on a
  laptop, the web on a phone, or the other way round), saving a video or a code clip on the engine goes through the
  gateway: the web uploads the project there, the engine fetches it, renders it with its own render service (which
  checks the ticket with its own key, so the gateway cannot forge a job), reports the progress and sends the video
  back in parts. Up to 200 MB per project and 400 MB per video, one such render per account at a time; the files at the gateway are
  removed once the video is downloaded, cancelled or after 3 hours. The terminal says when such a render arrives, is
  sent back, fails or is cancelled.
- The installer recognises Termux by its `com.termux` folder too, not only by `TERMUX_VERSION` (the Google Play build
  of Termux).
- `hypeframe chromium`: Chromium for renders on Android phones whose Termux has no chromium package (the Google Play
  build): Debian's chromium in the Linux mini (a `debian` container of proot-distro), started by the engine through a
  small wrapper. The installer runs it by itself when `pkg install chromium` fails.

### Fixed

- Signing an agent in on a phone (Antigravity's Google sign-in): the link now opens in the phone's browser by itself,
  where you only pick your account, instead of having to be copied out of Termux. The terminal sign-in used to block
  the engine while it waited, so the link the agent opened was never handed to the browser. A sign-in link an agent
  only prints is opened (phone) or shown (computer) too.

### Changed

- A simpler menu for everyday users: Start the engine, Open HypeFrame Web, AI assistant, Settings, Help &
  maintenance, Exit. Checks, updates, render tests, history, cleaning up and problem reports moved under Help &
  maintenance; name, language, GPU, starting automatically and the account under Settings. Hints say in plain words
  what is missing ("connects your account first", "no agent yet").
- The AI assistant menu shows each agent's state with a mark (✔ ready, ▲ needs login, ○ not installed) and the
  account it signs in with (Google, ChatGPT Plus/Pro, a provider you choose), asks before removing one, and after a
  login says what to do next.

### Added

- A first-run guide, shown once: language, HypeFrame account, an AI assistant, starting automatically (or, on a phone,
  keeping Termux awake), then the engine. Every step can be skipped; it is under Help & maintenance afterwards.
- Short agent names in commands: `hypeframe agent add codex` (also `antigravity`, `agy`, `gemini`, `opencode`).
- After `hypeframe start` the terminal follows the AI assistants too: an agent starting and ready, a chat opened
  from HypeFrame Web, each message (one short line), the HypeFrame tools it uses, permission requests and the answer,
  a model or mode changed, done (with the time taken) or an error, and an agent that stopped. On start it lists the
  assistants that are ready.
- Press Enter while the engine runs to see the status now: connection, render, renders since start, AI assistants
  and open chats.

## 0.6.1 — 2026-12-02

### Fixed

- Android: the Linux mini and Antigravity are checked from inside instead of looking for Ubuntu's files where older
  `proot-distro` versions kept them. 0.6.0 said "agy was not installed" right after Google's installer succeeded, and
  tried to install Ubuntu a second time ("container 'ubuntu' already exists"). An Ubuntu that is already there is
  used, and an Antigravity that is already installed is not downloaded again.

## 0.6.0 — 2026-12-02

### Added

- AI agents on Android (Termux). The agents ship Linux programs that Android cannot start, so on a phone they run in a
  Linux mini: Ubuntu under Termux's `proot-distro`, set up by itself the first time you add an agent (about 100 MB,
  once). Antigravity is installed inside with Google's own installer and runs as `agy acp`; Codex uses `codex-acp`'s
  static Linux release (checked against GitHub's sha256); OpenCode uses its official Linux build. The HypeFrame folder
  is bound at the same path inside, the HypeFrame tools reach the agent through a small bash + curl bridge, and a login
  link the agent opens goes to the phone's browser (and is printed in Termux).
- After a download the terminal says it is unpacking, instead of stopping at 90%.

## 0.5.1 — 2026-12-02

### Added

- Android installs by itself: in Termux, `pkg install -y curl && curl -fsSL https://hype-frame.com/install | bash`
  sets up Node.js, ffmpeg and Chromium with `pkg` (no questions), then hypeframe from npm without install scripts
  (ffmpeg-static has no Android build). `--no-render` / `HYPEFRAME_NO_RENDER=1` skips Chromium; a Chromium that
  cannot be installed is a warning, not a failed install.
- On Android the engine uses the system ffmpeg and Chromium (found on `PATH` without `which`), starts Chromium without
  its sandbox (Termux has none), opens the pairing link with `termux-open-url`, and says which `pkg` command is
  missing instead of trying a download that has no Android build.
- `hypeframe update` on Android runs the installer again.

### Removed

- Claude Code is no longer offered (owner's choice): every agent now signs in with the user's own account and
  subscription, and Anthropic allows only API keys for Claude Code in other apps. The agents are Antigravity, Codex and
  OpenCode. A Claude Code installed with 0.4/0.5 no longer shows on the web; `hypeframe agent remove claude-acp`
  removes it. With a Claude subscription, connect HypeFrame to Claude's own apps over MCP instead.

### Fixed

- `agent add` / `agent login` use the agent's own account sign-in (Antigravity: Google, Codex: ChatGPT) when the
  agent also offers an API key; 0.4.0 and 0.5.0 asked for the API key first.
- Chrome on Linux is found with a `PATH` search of the engine's own, so a system without `which` finds it too.

## 0.5.0 — 2026-12-02

### Added

- Pick an agent's model, mode and other choices from HypeFrame Web. Modes that let an agent act without asking
  (bypass, accept edits and the like) are not offered and are refused if sent; a session that starts in one is set
  back to a mode that asks, also when the agent reports it as a "mode" choice.
- Chat history is kept on the engine, in the project folder (`riwayat/`, at most 2 MB per chat), and handed to a tab
  that has none, also after the engine restarted. A chat replayed by the agent is not saved twice.
- `add_file_from_computer`: an agent can put an image, audio, video, font or Lottie/JSON file it made in the project
  folder into the open HypeFrame project as an asset (up to 4 MB, sent to the tab in pieces under the relay limit).
- An agent you installed yourself before (same program on `PATH`; on Windows an `.exe`) is used as it is instead of
  being downloaded again, and removing it from HypeFrame leaves your copy alone. `hypeframe agent add <id> --download`
  takes the official download anyway.

### Changed

- Session ids sent to the web are `<agent>/<session>`, so two agents that pick the same id cannot share a chat. Ids
  saved by 0.4.0 still resume.
- Agent processes start in an empty folder of their own (`agen/<id>/kerja`), not in the folder that holds `env.json`.
- `agent login` asks before using an API key that is already set in the terminal (without a terminal to ask in, it
  says which key it used).

## 0.4.0 — 2026-12-02

### Added

- AI agents on your computer, used from HypeFrame Web. Set them up once in the terminal (`hypeframe` → ✦ AI
  assistant, or `hypeframe agent add <id>`): Claude Code (`claude-acp`, with an Anthropic API key), Antigravity
  (`antigravity-acp`), Codex (`codex-acp`) and OpenCode (`opencode`), each with its own account. Agents are installed
  from the official ACP Registry and checked against its sha256. Then chat with them on the Assistant page of
  HypeFrame Web while the engine runs.
- Each chat works in `~/.hypeframe/proyek/<project>`. File reads and writes through HypeFrame outside it are refused,
  permission requests for places outside it are rejected without asking, requests that name no place and every
  terminal command are shown in the web for approval, and agent modes that skip asking are switched back to the normal
  mode. An agent's own tools that never ask follow its own settings; HypeFrame does not sandbox the agent process.
- Agents published as `.tar.gz` (Claude Code and OpenCode on Linux and macOS) install too.
- A stuck agent times out instead of blocking its chats; an open chat is picked up again without replaying it.
- HypeFrame tools reach agents through `hypeframe mcp-bridge` and run in the HypeFrame Web tab that sent the message.
  When no tab is open, the agent gets a clear error and the terminal says so.
- `hypeframe agent list | add | login | remove`.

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
