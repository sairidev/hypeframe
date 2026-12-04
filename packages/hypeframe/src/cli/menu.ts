// `hypeframe` in a terminal: banner, status, then a short menu in plain words (like `opencode`). The first time, a
// guide walks through language, account, an AI agent and starting the engine. Technical items (checks, updates,
// render tests, reports) live under "Help & maintenance". Every item is also a direct command.
import * as p from '@clack/prompts';
import { readAccount } from '../config/account.js';
import { runningPid } from '../config/lock.js';
import { renderDir } from '../config/paths.js';
import { readSettings, renderHpMode, resolveSettings, saveSettings, type Settings } from '../config/settings.js';
import { renderHpMenu } from './commands/renderHp.js';
import { VERSION } from '../config/version.js';
import { banner } from '../ui/banner.js';
import { resetLang, t } from '../ui/locale.js';
import { color, icon } from '../ui/theme.js';
import { table } from '../util/format.js';
import { openFolder } from '../util/open.js';
import { isAndroid } from '../util/which.js';
import type { Args } from './args.js';
import { login, logout } from './commands/account.js';
import { autostart, autostartEnabled } from './commands/autostart.js';
import { bench } from './commands/bench.js';
import { config } from './commands/config.js';
import { doctor } from './commands/doctor.js';
import { history } from './commands/history.js';
import { clean, openWeb, report, update } from './commands/maintenance.js';
import { start } from './commands/start.js';
import { addAgent, agentHint, agentMenu, agentName, agentState } from './commands/agent.js';
import { SUPPORTED_AGENTS } from '../agent/registry.js';
import { readInstalled } from '../agent/store.js';
import { statusRows } from './commands/status.js';

type Main = 'start' | 'open' | 'agent' | 'settings' | 'help' | 'exit';
type Help = 'guide' | 'doctor' | 'update' | 'bench' | 'history' | 'clean' | 'report' | 'back';
type SettingsChoice = 'config' | 'renderHp' | 'autostart' | 'login' | 'logout' | 'back';
type Option<T> = { value: T; label: string; hint?: string };

/** The everyday choices. `hint` says in plain words what is missing (account, agents). */
export function mainChoices(s: { paired: boolean; running: boolean; agentsReady: number }): Option<Main>[] {
  return [
    { value: 'start', label: color.brand(t('menu.start')), hint: s.running ? t('menu.runningHint') : s.paired ? undefined : t('menu.startPair') },
    { value: 'open', label: t('menu.open') },
    { value: 'agent', label: `${color.ai('✦')} ${t('menu.agent')}`, hint: s.agentsReady ? t('menu.agentReady', { n: s.agentsReady }) : t('menu.agentNone') },
    { value: 'settings', label: t('menu.settings'), hint: t('menu.settingsHint') },
    { value: 'help', label: t('menu.help'), hint: t('menu.helpHint') },
    { value: 'exit', label: color.muted(t('menu.exit')) },
  ];
}

export function helpChoices(): Option<Help>[] {
  return [
    { value: 'guide', label: t('menu.guide') },
    { value: 'doctor', label: t('menu.doctor'), hint: t('menu.doctorHint') },
    { value: 'update', label: t('menu.update'), hint: `${t('menu.now')} ${VERSION}` },
    { value: 'bench', label: t('menu.bench') },
    { value: 'history', label: t('menu.history') },
    { value: 'clean', label: t('menu.clean'), hint: t('menu.cleanHint') },
    { value: 'report', label: t('menu.report'), hint: t('menu.reportHint') },
    { value: 'back', label: color.muted(t('agent.back')) },
  ];
}

export function settingsChoices(s: { paired: boolean; android?: boolean }): Option<SettingsChoice>[] {
  const hp = (s.android ?? isAndroid()) ? renderHpMode(true) : null;
  return [
    { value: 'config', label: t('menu.config'), hint: t('menu.configHint') },
    // phones: where videos are made (the browser tab, or the phone's Chrome driven by this engine)
    ...(hp ? [{ value: 'renderHp' as const, label: t('menu.renderHp'), hint: hp === 'chrome' ? t('hp.chrome') : t('hp.browser') }] : []),
    { value: 'autostart', label: t('menu.autostart'), hint: autostartEnabled() ? t('status.on') : t('status.off') },
    s.paired ? { value: 'logout', label: t('menu.logout') } : { value: 'login', label: t('menu.login') },
    { value: 'back', label: color.muted(t('agent.back')) },
  ];
}

/** The first-run guide: once, and only where someone can answer. */
export const needsGuide = (s: Settings, tty: boolean) => tty && !s.guided;

/**
 * First-run guide: language, account, an AI agent, starting automatically, then the engine. Every step can be
 * skipped (Esc); it can be run again from Help. Returns true when it started the engine (the menu then ends).
 */
export async function guide(args: Args): Promise<boolean> {
  p.note(t('guide.intro'), t('guide.title'));
  // 1. language
  const language = await p.select({
    message: 'Bahasa / Language',
    initialValue: readSettings().language && readSettings().language !== 'auto' ? readSettings().language : 'id',
    options: [
      { value: 'id', label: 'Bahasa Indonesia' },
      { value: 'en', label: 'English' },
    ],
  });
  if (!p.isCancel(language)) {
    saveSettings({ language: language as Settings['language'] });
    resetLang();
  }
  // 2. account
  const s = resolveSettings(args.flags);
  if (!(readAccount() && readAccount()?.gateway === s.gateway)) {
    const go = await p.confirm({ message: t('guide.account'), initialValue: true });
    if (go === true) await login(args);
  }
  // 3. an AI agent (each signs in with the user's own account)
  const agent = await p.select<string>({
    message: t('guide.agent'),
    options: [...SUPPORTED_AGENTS.map((id) => ({ value: id, label: agentName(id), hint: agentHint(id, agentState(id)) })), { value: '', label: color.muted(t('guide.later')) }],
  });
  if (!p.isCancel(agent) && agent && agentState(agent) !== 'ready') {
    try {
      await addAgent(agent);
    } catch (e) {
      p.log.error(`${icon.error} ${(e as Error).message}`);
    }
  }
  // 4. starting automatically (a computer) / keeping it awake (Termux)
  if (isAndroid()) p.log.info(t('guide.android'));
  else if (!autostartEnabled()) {
    const on = await p.confirm({ message: t('autostart.question'), initialValue: true });
    if (on === true) autostart('on');
  }
  saveSettings({ guided: true });
  // 5. the engine
  if (runningPid()) return false;
  const go = await p.confirm({ message: t('guide.start'), initialValue: true });
  if (go !== true) return false;
  await start(args, { fromMenu: true });
  return true;
}

async function helpMenu(args: Args): Promise<boolean> {
  const choice = await p.select<Help>({ message: t('menu.help'), options: helpChoices() });
  if (p.isCancel(choice) || choice === 'back') return false;
  switch (choice) {
    case 'guide':
      return guide(args);
    case 'doctor':
      await doctor(args);
      break;
    case 'update':
      update();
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
    case 'clean': {
      const ok = await p.confirm({ message: t('clean.question'), initialValue: true });
      if (ok === true) await clean();
      break;
    }
    case 'report':
      report();
      break;
  }
  return false;
}

async function settingsMenu(args: Args, paired: boolean) {
  const choice = await p.select<SettingsChoice>({ message: t('menu.settings'), options: settingsChoices({ paired }) });
  if (p.isCancel(choice) || choice === 'back') return;
  switch (choice) {
    case 'config':
      await config({ ...args, flags: {} });
      break;
    case 'renderHp':
      await renderHpMenu();
      break;
    case 'autostart': {
      const on = await p.confirm({ message: t('autostart.question'), initialValue: !autostartEnabled() });
      if (!p.isCancel(on)) autostart(on ? 'on' : 'off');
      break;
    }
    case 'login':
      await login(args);
      break;
    case 'logout': {
      const ok = await p.confirm({ message: t('confirm.logout'), initialValue: false });
      if (ok === true) logout();
      break;
    }
  }
}

export async function menu(args: Args): Promise<void> {
  process.stdout.write(banner());
  console.log('');
  console.log(table(statusRows(args)));
  console.log('');
  if (needsGuide(readSettings(), !!process.stdin.isTTY)) {
    try {
      if (await guide(args)) return;
    } catch (e) {
      p.log.error(`${icon.error} ${(e as Error).message}`);
    }
  }

  for (;;) {
    const s = resolveSettings(args.flags);
    const paired = !!readAccount() && readAccount()?.gateway === s.gateway;
    const running = !!runningPid();
    const agentsReady = readInstalled().filter((a) => a.ready).length;
    const choice = (await p.select<Main>({ message: t('menu.question'), options: mainChoices({ paired, running, agentsReady }) })) as Main | symbol;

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
        case 'agent':
          await agentMenu();
          break;
        case 'settings':
          await settingsMenu(args, paired);
          break;
        case 'help':
          if (await helpMenu(args)) return;
          break;
      }
    } catch (e) {
      p.log.error(`${icon.error} ${(e as Error).message}`);
    }
  }
}
