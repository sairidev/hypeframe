// `hypeframe start`: pair when needed, connect to the gateway, run the local render service, prepare Chrome in the
// background. Runs until Ctrl+C (or the device is disconnected on the web).
import crypto from 'node:crypto';
import readline from 'node:readline';
import { EngineError, type Capabilities } from '../../../../protocol/src/index.js';
import { createAgentService, type AgentEvent } from '../../agent/service.js';
import { bridgeLaunch } from '../../agent/mcp-bridge.js';
import { readAccount, saveAccount, maskEmail } from '../../config/account.js';
import { AlreadyRunning, singleInstance } from '../../config/lock.js';
import { cacheDir, renderDir } from '../../config/paths.js';
import { osName, readSettings, renderHpMode, resolveSettings, saveSettings } from '../../config/settings.js';
import { VERSION } from '../../config/version.js';
import { Connection } from '../../engine/connection.js';
import { createHandler } from '../../engine/handler.js';
import { pair } from '../../engine/pairing.js';
import { checkChrome, checkConnected, gpuName, prepareChrome, renderHelp } from '../../render/chrome.js';
import { chromeHp } from '../../render/chromeHp.js';
import { prepareFfmpeg } from '../../render/ffmpeg.js';
import { createJobRunner, type JobRunner } from '../../render/job.js';
import fs from 'node:fs';
import { findBlender, type BlenderInfo } from '../../blender/blender.js';
import { runBlenderJob } from '../../blender/job.js';
import { createPage } from '../../render/page.js';
import { runRelayJob } from '../../render/relay.js';
import { createRenderService, type JobRecord } from '../../render/service.js';
import { banner } from '../../ui/banner.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color } from '../../ui/theme.js';
import { bytes, seconds, table } from '../../util/format.js';
import { openOnPhone, openUrl, PAIRING_LINK } from '../../util/open.js';
import { isAndroid, isColab } from '../../util/which.js';
import { linuxChromiumReady, watchOpenRequests } from '../../agent/linux.js';
import { ptySupported } from '../../agent/terminal.js';
import type { Args } from '../args.js';

/** A message in one line, at most 80 characters, for the terminal. */
const preview = (s: string) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length > 80 ? `${one.slice(0, 79)}…` : one;
};

/** What an agent did, as one line in the terminal (and the log file). */
export function logAgentEvent(e: AgentEvent) {
  const a = color.ai(e.agent);
  switch (e.type) {
    case 'starting':
      return log.info(t('agentLog.starting', { agent: a }));
    case 'ready':
      return log.ok(t('agentLog.ready', { agent: a, sec: seconds(e.ms) }));
    case 'chat':
      return log.info(t(e.resumed ? 'agentLog.chatResumed' : 'agentLog.chat', { agent: a }));
    case 'message':
      return log.info(t('agentLog.message', { agent: a, text: preview(e.text) }));
    case 'done':
      if (e.reason === 'cancelled') return log.detail(t('agentLog.cancelled', { agent: a }));
      return log.ok(t('agentLog.done', { agent: a, sec: seconds(e.ms) }));
    case 'error':
      return log.warn(t('agentLog.error', { agent: a, message: e.message }));
    case 'tool':
      return e.ok ? log.detail(t('agentLog.tool', { agent: e.agent, tool: e.tool })) : log.warn(t('agentLog.toolFailed', { agent: a, tool: e.tool }));
    case 'permission':
      return log.info(e.command ? t('agentLog.permissionCmd', { agent: a, command: preview(e.command) }) : t('agentLog.permission', { agent: a, title: preview(e.title) }));
    case 'answer':
      return log.detail(t(e.allowed ? 'agentLog.allowed' : 'agentLog.refused'));
    case 'option':
      return log.detail(t('agentLog.option', { agent: e.agent, what: e.what, value: e.value }));
    case 'stopped':
      return log.warn(t('agentLog.stopped', { agent: a, code: String(e.code) }));
    case 'account':
      return log.info(t('agentLog.account', { agent: a }));
    case 'terminal':
      return log.info(t('agentLog.terminal', { agent: a }));
    case 'terminalClosed':
      return log.detail(t('agentLog.terminalClosed', { agent: e.agent }));
  }
}

export async function pairDevice(s: ReturnType<typeof resolveSettings>, noBrowser = false) {
  const a = await pair({
    gateway: s.gateway,
    web: s.web,
    name: s.name,
    os: osName(),
    version: VERSION,
    print: (line) => log.info(line),
    openBrowser: (url) => void (noBrowser || openUrl(url, PAIRING_LINK)),
  });
  const account = { ...a, gateway: s.gateway };
  saveAccount(account);
  log.ok(t('pair.done', { email: color.bold(maskEmail(account.email)) }));
  return account;
}

const kindLabel = (j: JobRecord) => (j.tiket.jenis === 'klip' ? t('render.kindClip') : j.tiket.jenis === 'blender' ? t('render.kindBlender') : t('render.kindVideo'));

export async function start(args: Args, { fromMenu = false } = {}): Promise<never> {
  const s = resolveSettings(args.flags);
  try {
    singleInstance();
  } catch (e) {
    if (e instanceof AlreadyRunning) {
      log.error(t('engine.running'));
      process.exit(1);
    }
    throw e;
  }
  if (!fromMenu) {
    process.stdout.write(`${banner()}\n`);
    console.log(
      table([
        [color.muted(t('status.device')), `${s.name} ${color.muted(`(${osName()})`)}`],
        [color.muted(t('status.gpu')), s.gpu ? color.ok(t('status.on')) : color.muted(t('status.off'))],
        [color.muted('Web'), s.web],
      ]),
    );
  }
  console.log('');
  log.info(t('start.title', { versi: VERSION, os: osName(), nama: s.name }));

  let account = readAccount();
  if (!account || account.gateway !== s.gateway) account = await pairDevice(s, args.flags.noBrowser);
  else log.ok(t('pair.done', { email: color.bold(maskEmail(account.email)) }));

  // agents set up with `hypeframe agent add` are chatted with from the web; their HypeFrame tools come back through the
  // local service (/agen/mcp/*) and run in the tab that sent the message
  let conn: Connection | null = null;
  let servicePort = 0;
  const agents = createAgentService({
    conn: { news: (k, b) => conn?.news(k, b), request: (ke, kind, body, ms) => conn?.request(ke, kind, body, ms) ?? Promise.resolve({ ok: false, error: 'terputus' }), tty: (ke, b) => conn?.tty(ke, b) },
    port: () => servicePort,
    bridge: bridgeLaunch(),
    onToolError: (e) => log.warn(t(e === 'tab' ? 'agent.toolNoTab' : 'agent.toolNoAnswer')),
    onEvent: (e) => logAgentEvent(e),
  });
  // Android: an agent in the Linux mini that asks to open a link (a login that expired) gets the phone's browser
  if (isAndroid())
    watchOpenRequests((url) => {
      log.info(t('linux.openUrl', { url }));
      openOnPhone(url);
    });

  // the local render service (127.0.0.1) starts first so its port goes into the hello; Chrome is prepared after
  // phones: videos are made in the HypeFrame Web tab (default) or by the phone's own Chrome over Wireless debugging
  const hpMode = renderHpMode();
  const capabilities: Capabilities = { render: false, chrome: null, transparan: false, agen: agents.capabilities(), terminal: ptySupported(), ...(hpMode === 'browser' ? { renderDi: 'browser' as const } : {}) };
  const key = crypto.randomBytes(32).toString('base64url');
  const cache = cacheDir();
  const page = createPage({ web: s.web, cacheDir: cache });
  let runner: JobRunner | null = null;
  // Blender (engine 0.15.0): found once at start (and again after `hypeframe blender pasang` in another terminal)
  let blenderInfo: BlenderInfo | null = null;
  let blenderFfmpeg: string | null = null;
  const started = new Map<string, number>();
  const renders = { done: 0, failed: 0 };
  const service = await createRenderService({
    folder: renderDir(),
    key,
    origin: new URL(s.web).origin,
    renderer: (task, o) => {
      // Blender jobs need Blender + ffmpeg, not Chrome (an engine without Chrome can still render with Blender)
      if (task.kind === 'blender') {
        if (!blenderInfo || !blenderFfmpeg) return Promise.reject(new Error('Blender belum siap di mesin ini. Jalankan: hypeframe blender pasang'));
        return runBlenderJob(task, { ...o, blender: blenderInfo.path, ffmpeg: blenderFfmpeg, note: (m) => log.detail(`Blender: ${m}`) });
      }
      return runner ? runner.renderer(task, o) : Promise.reject(new Error(EngineError.NotReady));
    },
    extraRoute: async (req, res, url) => (await agents.route(req, res, url)) || (runner ? runner.route(req, res, url) : page.route(req, res, url)),
    onJob: (event, j) => {
      if (event === 'started') {
        started.set(j.job, Date.now());
        log.info(t('render.job', { kind: kindLabel(j), size: color.muted(`${j.tiket.w}×${j.tiket.h} · ${j.tiket.fps} fps · ${j.tiket.detik} s`) }));
      } else if (event === 'done') {
        log.ok(t('render.jobDone', { sec: seconds(Date.now() - (started.get(j.job) ?? Date.now())), size: bytes(j.hasilUkuran ?? 0) }));
        started.delete(j.job);
        renders.done++;
      } else if (event === 'failed') {
        log.warn(t('render.jobFailed', { reason: j.galat || '?' }));
        started.delete(j.job);
        renders.failed++;
      } else if (event === 'cancelled') {
        log.detail(t('render.jobCancelled'));
        started.delete(j.job);
      }
    },
  });
  servicePort = service.port;
  const handler = createHandler({
    status: () => ({ versi: VERSION, os: osName(), kemampuan: capabilities }),
    kunci: () => {
      if (!capabilities.render && !capabilities.blender) throw new Error(EngineError.NotReady);
      return { port: service.port, kunci: key, versi: VERSION };
    },
    ...agents.work,
    // a render asked from another device of the account: the gateway holds the package, this engine renders it
    'render.relai': async (c) => {
      const str = (k: string) => (typeof c[k] === 'string' ? (c[k] as string) : '');
      const job = { job: str('job'), tiket: str('tiket'), jumlah: Number(c.jumlah) || 0, ukuran: Number(c.ukuran) || 0, sha256: str('sha256'), alamat: str('alamat') };
      void runRelayJob(job, {
        localUrl: `http://127.0.0.1:${service.port}`,
        token: account.token,
        gateway: s.gateway,
        onStep: (stepName, detail) => {
          if (stepName === 'fetching') log.info(t('relay.fetching', { size: detail ?? '' }));
          else if (stepName === 'sending') log.info(t('relay.sending'));
          else if (stepName === 'done') log.ok(t('relay.done', { size: detail ?? '' }));
          else if (stepName === 'failed') log.warn(t('relay.failed', { reason: detail ?? '?' }));
          else if (stepName === 'cancelled') log.detail(t('relay.cancelled'));
        },
      });
      return {};
    },
  });
  const engineConn = new Connection({ gateway: s.gateway, token: account.token, info: { versi: VERSION, os: osName(), nama: s.name, kemampuan: capabilities, portLokal: service.port }, handler });
  conn = engineConn;
  // typing and sizes for full terminals (only the tab that has the terminal is listened to)
  engineConn.on('tty', (m: Record<string, unknown>) => agents.tty(String(m.dari ?? ''), m));
  // agents installed, signed in or out from another terminal (or from the web) show up on the web within seconds; a
  // running agent whose account changed is restarted, so the next chat uses the new account
  setInterval(() => {
    agents.checkAccounts();
    const now = agents.capabilities();
    if (JSON.stringify(now) === JSON.stringify(capabilities.agen)) return;
    capabilities.agen = now;
    conn?.setInfo({ kemampuan: capabilities });
    conn?.news('status', { kemampuan: capabilities });
  }, 5_000).unref();
  let connectedBefore = false;
  let renderNote = '';
  engineConn.on('connected', () => {
    if (connectedBefore) log.ok(t('engine.reconnected'));
    else {
      log.ok(t('engine.ready'));
      // which assistants the web can use from here
      const ready = (capabilities.agen ?? []).filter((a) => a.siap).map((a) => a.nama);
      if (ready.length) log.ok(t('engine.agentsReady', { list: ready.join(', ') }));
      else log.detail(t('engine.agentsNone'));
      log.detail(isColab() ? t('engine.colabHint') : t('engine.stopHint'));
      if (process.stdin.isTTY) log.detail(t('engine.statusHint'));
    }
    connectedBefore = true;
  });

  // Enter (in a terminal) prints the status now: connection, render, assistants, chats, renders today
  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, terminal: false });
    rl.on('line', () => {
      const act = agents.activity();
      const ready = (capabilities.agen ?? []).filter((a) => a.siap).map((a) => a.nama);
      console.log('');
      console.log(`  ${color.bold(t('statusNow.title'))}`);
      console.log(
        table([
          [color.muted(t('statusNow.connection')), engineConn.connected ? color.ok(t('statusNow.connected')) : color.warn(t('statusNow.offline'))],
          [
            color.muted(t('statusNow.render')),
            capabilities.render
              ? color.ok(t('statusNow.renderReady', { chrome: capabilities.chrome ?? '' }))
              : capabilities.renderDi === 'browser'
                ? color.ok(t('render.inBrowserShort'))
                : color.warn(`${t('statusNow.renderNot')}${renderNote ? ` · ${renderNote}` : ''}`),
          ],
          [color.muted(t('statusNow.renders')), t('statusNow.rendersValue', { done: renders.done, failed: renders.failed, running: started.size })],
          [color.muted(t('statusNow.agents')), ready.length ? ready.join(', ') : color.muted(t('statusNow.none'))],
          [color.muted(t('statusNow.chats')), t('statusNow.chatsValue', { chats: act.chats, working: act.working })],
        ]),
      );
      console.log('');
    });
  }
  engineConn.on('disconnected', () => log.warn(t('engine.lost')));
  engineConn.on('revoked', () => {
    log.warn(t('engine.revoked'));
    process.exit(0);
  });
  engineConn.on('stopped', (reason: string) => {
    log.error(reason === 'protocol' ? t('engine.tooOld') : t('engine.replaced'));
    process.exit(1);
  });
  engineConn.start();

  // render: Chrome (installed, or downloaded once), the render page from the web, ffmpeg from the npm package
  let lastPercent = -10;
  const chromeProgress = (percent: number, what: string) => {
    if (percent === 0) log.info(`${t('render.downloading')} ${color.muted(what)}`);
    else if (percent - lastPercent >= 10) log.detail(`${what} ${percent}%`);
    else return;
    lastPercent = percent;
  };
  const hpOptions = () => ({ lastPort: readSettings().chromeHpPort, remember: (port: number) => saveSettings({ chromeHpPort: port }) });
  async function prepareRender() {
    try {
      const ffmpeg = await prepareFfmpeg(cache, (percent) => {
        if (percent === 0) log.info(t('render.downloadingFfmpeg'));
        else log.detail(`ffmpeg ${percent}%`);
      });
      let chrome = '';
      let info: Awaited<ReturnType<typeof checkChrome>>;
      if (hpMode === 'chrome') {
        const hp = await chromeHp(hpOptions());
        info = await checkConnected(hp.endpoint);
        info.version = `${t('render.chromeHp')} ${info.version}`;
      } else {
        chrome = await prepareChrome(cache, chromeProgress);
        info = await checkChrome(chrome, { gpu: s.gpu });
      }
      if (!info.avc) throw new Error(t('render.noH264', { chrome: info.version }));
      await page.prepare();
      runner = createJobRunner({
        chrome,
        ffmpeg,
        page,
        gpu: s.gpu,
        transparent: info.transparent,
        note: (m) => log.detail(m),
        ...(hpMode === 'chrome' ? { connect: async () => (await chromeHp(hpOptions())).endpoint } : {}),
      });
      runner.setPort(service.port);
      // Linux + NVIDIA with --gpu: the web shows which GPU draws ("Chrome 158 · GPU Tesla T4")
      Object.assign(capabilities, { render: true, chrome: info.gpu ? `${info.version} · GPU ${gpuName(info.gpu)}` : info.version, transparan: info.transparent });
      delete capabilities.renderGalat;
      delete capabilities.renderSaran;
      engineConn.setInfo({ kemampuan: capabilities });
      engineConn.news('status', { kemampuan: capabilities });
      log.ok(t('render.ready', { chrome: info.version, extra: info.transparent ? '' : t('render.noAlpha') }));
      if (info.gpu) log.ok(t('render.gpuOn', { name: gpuName(info.gpu) }));
      else if (info.gpu === '') log.warn(t('render.gpuNotReached'));
    } catch (e) {
      const message = (e as Error).message;
      renderNote = message.slice(0, 120);
      log.warn(t('render.notYet', { reason: message }));
      // the web shows why and the command that helps, instead of "being prepared" forever
      const help = renderHelp(message, { android: isAndroid(), miniReady: linuxChromiumReady(), chromeHp: hpMode === 'chrome' });
      Object.assign(capabilities, help);
      engineConn.setInfo({ kemampuan: capabilities });
      engineConn.news('status', { kemampuan: capabilities });
      if (hpMode === 'chrome') {
        // Wireless debugging turned on again (a new port), or `hypeframe chrome-hp` run in another session: try often
        log.info(t('render.chromeHpHow'));
        setTimeout(prepareRender, 60_000).unref();
      } else if (help.renderSaran === 'hypeframe chromium') {
        log.info(t('render.tryChromiumMini'));
        // `hypeframe chromium` run in another Termux session: try again as soon as that Chromium is there
        const watch = setInterval(() => {
          if (!linuxChromiumReady()) return;
          clearInterval(watch);
          clearTimeout(later);
          void prepareRender();
        }, 15_000);
        watch.unref();
        const later = setTimeout(() => (clearInterval(watch), void prepareRender()), 10 * 60_000);
        later.unref();
      } else setTimeout(prepareRender, 10 * 60_000).unref();
    }
  }
  if (hpMode === 'browser') {
    // this engine is for the AI agents; the web makes videos in its own tab (the phone's Chrome, with the phone's GPU)
    renderNote = t('render.inBrowserShort');
    log.info(t('render.inBrowser'));
  } else void prepareRender();
  // a new render page version on the web is picked up every 6 hours
  setInterval(() => runner && void page.prepare().catch(() => undefined), 6 * 3600_000).unref();

  // Blender (engine 0.15.0): Studio Blender and Studio 3D renders with Cycles. Not on phones (no Blender for Android).
  async function prepareBlender(quiet = false) {
    // already found and still there: nothing to start (the full check runs Blender twice)
    if (quiet && blenderInfo && fs.existsSync(blenderInfo.path)) return;
    try {
      const info = await findBlender({ gpu: true });
      if (!info) {
        blenderInfo = null;
        if (capabilities.blenderSaran !== 'hypeframe blender pasang' || capabilities.blender !== null) {
          capabilities.blender = null;
          capabilities.blenderSaran = 'hypeframe blender pasang';
          engineConn.setInfo({ kemampuan: capabilities });
          engineConn.news('status', { kemampuan: capabilities });
        }
        if (!quiet) log.detail(t('blender.none'));
        return;
      }
      blenderFfmpeg = await prepareFfmpeg(cache, () => undefined);
      const changed = blenderInfo?.path !== info.path || blenderInfo?.version !== info.version || blenderInfo?.gpu !== info.gpu;
      blenderInfo = info;
      if (!changed) return;
      capabilities.blender = { versi: info.version, gpu: info.gpu, ...(info.gpuName ? { gpuNama: info.gpuName } : {}) };
      delete capabilities.blenderSaran;
      engineConn.setInfo({ kemampuan: capabilities });
      engineConn.news('status', { kemampuan: capabilities });
      log.ok(t('blender.ready', { version: info.version, gpu: info.gpu ? `${info.gpu}${info.gpuName ? ` · ${info.gpuName}` : ''}` : 'CPU' }));
    } catch (e) {
      if (!quiet) log.warn(t('blender.failed', { reason: (e as Error).message.slice(0, 160) }));
    }
  }
  if (!isAndroid()) {
    void prepareBlender();
    // Blender installed later (`hypeframe blender pasang` in another terminal) shows up within two minutes
    setInterval(() => void prepareBlender(true), 120_000).unref();
  }

  const stop = () => {
    console.log('');
    log.info(t('engine.stopped'));
    engineConn.stop();
    void Promise.all([service.stop(), agents.stop()]).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return new Promise<never>(() => undefined);
}
