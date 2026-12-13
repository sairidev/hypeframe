// hypeframe: the local engine for HypeFrame Web. Video renders (and later AI agents) run on this device; the web is
// only the screen.
//   hypeframe              menu in a terminal, `start` otherwise
//   hypeframe <command>    see `hypeframe help`
import { parseArgs, type Args } from './cli/args.js';
import { login, logout } from './cli/commands/account.js';
import { autostart } from './cli/commands/autostart.js';
import { bench } from './cli/commands/bench.js';
import { agentCommand } from './cli/commands/agent.js';
import { runMcpBridge } from './agent/mcp-bridge.js';
import { prepareLinuxChromium } from './agent/linux.js';
import { isAndroid } from './util/which.js';
import { config } from './cli/commands/config.js';
import { chromeHpGuide } from './cli/commands/renderHp.js';
import { blenderCommand } from './cli/commands/blender.js';
import { doctor } from './cli/commands/doctor.js';
import { history } from './cli/commands/history.js';
import { clean, openWeb, report, update } from './cli/commands/maintenance.js';
import { start } from './cli/commands/start.js';
import { status } from './cli/commands/status.js';
import { menu } from './cli/menu.js';
import { VERSION } from './config/version.js';
import { banner } from './ui/banner.js';
import { t } from './ui/locale.js';
import { log } from './ui/log.js';
import { color } from './ui/theme.js';

function help() {
  const rows: [string, string][] = [
    ['start', t('help.start')],
    ['login', t('help.login')],
    ['logout', t('help.logout')],
    ['status', t('help.status')],
    ['open', t('help.open')],
    ['doctor', t('help.doctor')],
    ['bench', t('help.bench')],
    ['agent list|add|login|logout|remove', t('help.agent')],
    ['chrome-hp', t('help.chromeHp')],
    ['chromium', t('help.chromium')],
    ['blender status|pasang|hapus|path', t('help.blender')],
    ['history', t('help.history')],
    ['autostart on|off', t('help.autostart')],
    ['config', t('help.config')],
    ['clean', t('help.clean')],
    ['report', t('help.report')],
    ['update', t('help.update')],
  ];
  const flags: [string, string][] = [
    ['--gpu', t('help.gpu')],
    ['--name <name>', t('help.name')],
    ['--no-browser', t('help.noBrowser')],
    ['--language id|en|auto', t('help.language')],
    ['--gateway <url>, --web <url>', t('help.addresses')],
  ];
  const w = Math.max(...[...rows, ...flags].map(([k]) => k.length));
  process.stdout.write(banner());
  console.log(`\n  ${color.bold(t('help.usage'))}  hypeframe ${color.muted('[command] [options]')}\n`);
  console.log(`  ${color.bold(t('help.commands'))}`);
  for (const [k, v] of rows) console.log(`    ${color.brand(k.padEnd(w))}  ${v}`);
  console.log(`\n  ${color.bold(t('help.options'))}`);
  for (const [k, v] of flags) console.log(`    ${color.brand(k.padEnd(w))}  ${v}`);
  console.log(`\n  ${color.muted(t('help.noCommand'))}\n`);
}

const COMMANDS: Record<string, (a: Args) => unknown> = {
  start: (a) => start(a),
  login: (a) => login(a),
  logout: () => logout(),
  status: (a) => status(a),
  open: (a) => openWeb(a),
  doctor: async (a) => {
    const checks = await doctor(a);
    process.exitCode = checks.some((c) => c.result === 'error') ? 1 : 0;
  },
  bench: (a) => bench(a),
  agent: (a) => agentCommand(a),
  // Android: Chromium for renders in the Linux mini when Termux's own package is not there (Google Play build)
  chromium: () => {
    if (!isAndroid()) return log.info(t('chromium.notNeeded'));
    try {
      prepareLinuxChromium((k) => log.info(t(k as Parameters<typeof t>[0])));
      log.detail(t('chromium.restart'));
    } catch (e) {
      log.error(t('chromium.failed', { reason: (e as Error).message }));
      process.exitCode = 1;
    }
  },
  // Android: renders by the phone's Chrome over Wireless debugging (set up once)
  'chrome-hp': async () => {
    if (!(await chromeHpGuide()) && isAndroid()) process.exitCode = 1;
  },
  blender: (a) => blenderCommand(a),
  'mcp-bridge': () => runMcpBridge(),
  history: () => history(),
  autostart: (a) => autostart(a.rest[0]),
  config: (a) => config(a),
  clean: () => clean(),
  report: () => report(),
  update: () => update(),
  help: () => help(),
};

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.flags.version) return console.log(VERSION);
  if (args.flags.help) return help();
  if (args.command === null) {
    // a terminal gets the menu; services, autostart and pipes go straight to the engine
    if (process.stdin.isTTY && process.stdout.isTTY) return menu(args);
    return start(args);
  }
  const run = COMMANDS[args.command];
  if (!run) {
    log.error(t('help.unknown', { command: args.command }));
    log.detail('hypeframe help');
    process.exitCode = 1;
    return;
  }
  await run(args);
}

main().catch((e) => {
  log.error((e as Error)?.message || String(e));
  process.exit(1);
});
