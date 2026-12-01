// `hypeframe` in a terminal: banner, status, then a menu (like `opencode`). Every item is also a direct command.
import * as p from '@clack/prompts';
import { readAccount } from '../config/account.js';
import { runningPid } from '../config/lock.js';
import { renderDir } from '../config/paths.js';
import { resolveSettings } from '../config/settings.js';
import { banner } from '../ui/banner.js';
import { t } from '../ui/locale.js';
import { color, icon } from '../ui/theme.js';
import { table } from '../util/format.js';
import { openFolder } from '../util/open.js';
import type { Args } from './args.js';
import { login, logout } from './commands/account.js';
import { autostart, autostartEnabled } from './commands/autostart.js';
import { bench } from './commands/bench.js';
import { config } from './commands/config.js';
import { doctor } from './commands/doctor.js';
import { history } from './commands/history.js';
import { clean, openWeb, report, update } from './commands/maintenance.js';
import { start } from './commands/start.js';
import { agentMenu } from './commands/agent.js';
import { readInstalled } from '../agent/store.js';
import { statusRows } from './commands/status.js';

type Choice = 'start' | 'open' | 'bench' | 'history' | 'agent' | 'autostart' | 'config' | 'doctor' | 'clean' | 'report' | 'update' | 'login' | 'logout' | 'exit';

export async function menu(args: Args): Promise<void> {
  process.stdout.write(banner());
  console.log('');
  console.log(table(statusRows(args)));
  console.log('');

  for (;;) {
    const s = resolveSettings(args.flags);
    const paired = !!readAccount() && readAccount()?.gateway === s.gateway;
    const running = !!runningPid();
    const choice = (await p.select<Choice>({
      message: t('menu.question'),
      options: [
        { value: 'start', label: color.brand(t('menu.start')), hint: running ? t('status.running', { pid: runningPid() ?? '' }) : paired ? undefined : t('menu.startPair') },
        { value: 'open', label: t('menu.open'), hint: s.web.replace(/^https?:\/\//, '') },
        { value: 'bench', label: t('menu.bench') },
        { value: 'history', label: t('menu.history') },
        { value: 'agent', label: `${color.ai('✦')} ${t('menu.agent')}`, hint: (() => { const n = readInstalled().filter((a) => a.ready).length; return n ? t('menu.agentReady', { n }) : undefined; })() },
        { value: 'autostart', label: t('menu.autostart'), hint: autostartEnabled() ? t('status.on') : t('status.off') },
        { value: 'config', label: t('menu.config') },
        { value: 'doctor', label: t('menu.doctor') },
        { value: 'clean', label: t('menu.clean') },
        { value: 'report', label: t('menu.report') },
        { value: 'update', label: t('menu.update') },
        paired ? { value: 'logout', label: t('menu.logout') } : { value: 'login', label: t('menu.login') },
        { value: 'exit', label: color.muted(t('menu.exit')) },
      ],
    })) as Choice | symbol;

    if (p.isCancel(choice) || choice === 'exit') {
      p.outro(color.muted(t('menu.bye')));
      return;
    }
    try {
      switch (choice) {
        case 'start':
          if (running) {
            p.log.warn(t('engine.running'));
            break;
          }
          await start(args, { fromMenu: true });
          return;
        case 'open':
          openWeb(args);
          break;
        case 'bench':
          await bench(args);
          break;
        case 'history': {
          const items = history();
          if (items.some((i) => i.file)) {
            const go = await p.confirm({ message: t('history.openFolder'), initialValue: false });
            if (go === true) openFolder(renderDir());
          }
          break;
        }
        case 'agent':
          await agentMenu();
          break;
        case 'autostart': {
          const on = await p.confirm({ message: t('autostart.question'), initialValue: !autostartEnabled() });
          if (!p.isCancel(on)) autostart(on ? 'on' : 'off');
          break;
        }
        case 'config':
          await config({ ...args, flags: {} });
          break;
        case 'doctor':
          await doctor(args);
          break;
        case 'clean': {
          const ok = await p.confirm({ message: t('clean.question'), initialValue: true });
          if (ok === true) await clean();
          break;
        }
        case 'report':
          report();
          break;
        case 'update':
          update();
          break;
        case 'login':
          await login(args);
          break;
        case 'logout': {
          const ok = await p.confirm({ message: t('confirm.logout'), initialValue: false });
          if (ok === true) logout();
          break;
        }
      }
    } catch (e) {
      p.log.error(`${icon.error} ${(e as Error).message}`);
    }
  }
}
