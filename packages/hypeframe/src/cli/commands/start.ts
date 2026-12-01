// `hypeframe start`: pair when needed, connect to the gateway, run the local render service, prepare Chrome in the
// background. Runs until Ctrl+C (or the device is disconnected on the web).
import crypto from 'node:crypto';
import { EngineError } from '../../../../protocol/src/index.js';
import { readAccount, saveAccount, maskEmail } from '../../config/account.js';
import { AlreadyRunning, singleInstance } from '../../config/lock.js';
import { cacheDir, renderDir } from '../../config/paths.js';
import { osName, resolveSettings } from '../../config/settings.js';
import { VERSION } from '../../config/version.js';
import { Connection } from '../../engine/connection.js';
import { createHandler } from '../../engine/handler.js';
import { pair } from '../../engine/pairing.js';
import { checkChrome, prepareChrome } from '../../render/chrome.js';
import { prepareFfmpeg } from '../../render/ffmpeg.js';
import { createJobRunner, type JobRunner } from '../../render/job.js';
import { createPage } from '../../render/page.js';
import { createRenderService, type JobRecord } from '../../render/service.js';
import { banner } from '../../ui/banner.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color } from '../../ui/theme.js';
import { bytes, seconds, table } from '../../util/format.js';
import { openUrl, PAIRING_LINK } from '../../util/open.js';
import type { Args } from '../args.js';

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

const kindLabel = (j: JobRecord) => (j.tiket.jenis === 'klip' ? t('render.kindClip') : t('render.kindVideo'));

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

  // the local render service (127.0.0.1) starts first so its port goes into the hello; Chrome is prepared after
  const capabilities = { render: false, chrome: null as string | null, transparan: false };
  const key = crypto.randomBytes(32).toString('base64url');
  const cache = cacheDir();
  const page = createPage({ web: s.web, cacheDir: cache });
  let runner: JobRunner | null = null;
  const started = new Map<string, number>();
  const service = await createRenderService({
    folder: renderDir(),
    key,
    origin: new URL(s.web).origin,
    renderer: (task, o) => (runner ? runner.renderer(task, o) : Promise.reject(new Error(EngineError.NotReady))),
    extraRoute: (req, res, url) => (runner ? runner.route(req, res, url) : page.route(req, res, url)),
    onJob: (event, j) => {
      if (event === 'started') {
        started.set(j.job, Date.now());
        log.info(t('render.job', { kind: kindLabel(j), size: color.muted(`${j.tiket.w}×${j.tiket.h} · ${j.tiket.fps} fps · ${j.tiket.detik} s`) }));
      } else if (event === 'done') {
        log.ok(t('render.jobDone', { sec: seconds(Date.now() - (started.get(j.job) ?? Date.now())), size: bytes(j.hasilUkuran ?? 0) }));
        started.delete(j.job);
      } else if (event === 'failed') {
        log.warn(t('render.jobFailed', { reason: j.galat || '?' }));
        started.delete(j.job);
      } else if (event === 'cancelled') {
        log.detail(t('render.jobCancelled'));
        started.delete(j.job);
      }
    },
  });
  const handler = createHandler({
    status: () => ({ versi: VERSION, os: osName(), kemampuan: capabilities }),
    kunci: () => {
      if (!capabilities.render) throw new Error(EngineError.NotReady);
      return { port: service.port, kunci: key, versi: VERSION };
    },
  });
  const conn = new Connection({ gateway: s.gateway, token: account.token, info: { versi: VERSION, os: osName(), nama: s.name, kemampuan: capabilities, portLokal: service.port }, handler });
  let connectedBefore = false;
  conn.on('connected', () => {
    if (connectedBefore) log.ok(t('engine.reconnected'));
    else {
      log.ok(t('engine.ready'));
      log.detail(t('engine.stopHint'));
    }
    connectedBefore = true;
  });
  conn.on('disconnected', () => log.warn(t('engine.lost')));
  conn.on('revoked', () => {
    log.warn(t('engine.revoked'));
    process.exit(0);
  });
  conn.on('stopped', (reason: string) => {
    log.error(reason === 'protocol' ? t('engine.tooOld') : t('engine.replaced'));
    process.exit(1);
  });
  conn.start();

  // render: Chrome (installed, or downloaded once), the render page from the web, ffmpeg from the npm package
  let lastPercent = -10;
  const chromeProgress = (percent: number, what: string) => {
    if (percent === 0) log.info(`${t('render.downloading')} ${color.muted(what)}`);
    else if (percent - lastPercent >= 10) log.detail(`${what} ${percent}%`);
    else return;
    lastPercent = percent;
  };
  async function prepareRender() {
    try {
      const ffmpeg = await prepareFfmpeg(cache, (percent) => {
        if (percent === 0) log.info(t('render.downloadingFfmpeg'));
        else log.detail(`ffmpeg ${percent}%`);
      });
      const chrome = await prepareChrome(cache, chromeProgress);
      const info = await checkChrome(chrome, { gpu: s.gpu });
      if (!info.avc) throw new Error(t('render.noH264', { chrome: info.version }));
      await page.prepare();
      runner = createJobRunner({ chrome, ffmpeg, page, gpu: s.gpu, transparent: info.transparent, note: (m) => log.detail(m) });
      runner.setPort(service.port);
      Object.assign(capabilities, { render: true, chrome: info.version, transparan: info.transparent });
      conn.setInfo({ kemampuan: capabilities });
      conn.news('status', { kemampuan: capabilities });
      log.ok(t('render.ready', { chrome: info.version, extra: info.transparent ? '' : t('render.noAlpha') }));
    } catch (e) {
      log.warn(t('render.notYet', { reason: (e as Error).message }));
      setTimeout(prepareRender, 10 * 60_000).unref();
    }
  }
  void prepareRender();
  // a new render page version on the web is picked up every 6 hours
  setInterval(() => runner && void page.prepare().catch(() => undefined), 6 * 3600_000).unref();

  const stop = () => {
    console.log('');
    log.info(t('engine.stopped'));
    conn.stop();
    void service.stop().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return new Promise<never>(() => undefined);
}
