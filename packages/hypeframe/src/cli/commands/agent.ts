// `hypeframe agent list | add <id> | login <id> | remove <id>` and the ✦ AI assistant menu: install and log in agents
// once on this machine; chatting happens in HypeFrame Web.
import * as p from '@clack/prompts';
import { installAgent } from '../../agent/install.js';
import { watchOpenRequests } from '../../agent/linux.js';
import { openOnPhone } from '../../util/open.js';
import { isAndroid } from '../../util/which.js';
import { runningPid } from '../../config/lock.js';
import { loginAgent, type LoginIo } from '../../agent/login.js';
import { fetchRegistry, isSupported, SUPPORTED_AGENTS } from '../../agent/registry.js';
import { readInstalled, removeAgent } from '../../agent/store.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';
import { color, icon } from '../../ui/theme.js';
import { table } from '../../util/format.js';
import type { Args } from '../args.js';

const NAMES: Record<string, string> = { 'antigravity-acp': 'Antigravity', 'codex-acp': 'Codex', opencode: 'OpenCode' };
export const agentName = (id: string) => NAMES[id] ?? readInstalled().find((a) => a.id === id)?.name ?? id;

/** Short names people type: codex, antigravity (agy, gemini), opencode; anything else is taken as an id. */
const ALIASES: Record<string, string> = { codex: 'codex-acp', antigravity: 'antigravity-acp', agy: 'antigravity-acp', gemini: 'antigravity-acp', opencode: 'opencode' };
export const resolveAgentId = (name: string) => ALIASES[name.trim().toLowerCase()] ?? name.trim();

/** The account each agent signs in with (shown in the menus). */
const ACCOUNT: Record<string, Parameters<typeof t>[0]> = { 'antigravity-acp': 'agent.accountGoogle', 'codex-acp': 'agent.accountChatgpt', opencode: 'agent.accountOpencode' };

export type State = 'none' | 'login' | 'ready';
export function agentState(id: string): State {
  const a = readInstalled().find((x) => x.id === id);
  return !a ? 'none' : a.ready ? 'ready' : 'login';
}
const stateText = (s: State) => (s === 'ready' ? color.ok(t('agent.ready')) : s === 'login' ? color.warn(t('agent.needLogin')) : color.muted(t('agent.notInstalled')));
/** "✔ ready from the web · Google account": state first, then the account the agent uses. */
export function agentHint(id: string, s: State): string {
  const mark = s === 'ready' ? '✔' : s === 'login' ? '▲' : '○';
  const state = t(s === 'ready' ? 'agent.ready' : s === 'login' ? 'agent.needLogin' : 'agent.notInstalled');
  return `${mark} ${state}${ACCOUNT[id] ? ` · ${t(ACCOUNT[id])}` : ''}`;
}

const io: LoginIo = {
  ask: async (label) => {
    if (!process.stdin.isTTY) return null;
    const v = await p.password({ message: t('agent.askKey', { name: label }) });
    return p.isCancel(v) || !v ? null : String(v);
  },
  say: (s) => log.info(s),
  ...(process.stdin.isTTY
    ? {
        confirm: async (question: string) => {
          const v = await p.confirm({ message: question });
          return !p.isCancel(v) && v === true;
        },
      }
    : {}),
};

/** Ids offered: the four supported agents, plus test agents from a development registry. */
function ids(): string[] {
  return [...new Set([...SUPPORTED_AGENTS, ...readInstalled().map((a) => a.id)])];
}

export function listAgents() {
  console.log('');
  const info = (id: string) => {
    const a = readInstalled().find((x) => x.id === id);
    return a ? color.muted(` ${icon.dot} ${a.own ? t('agent.ownTag') : a.version}`) : '';
  };
  console.log(table(ids().map((id) => [color.muted(agentName(id)), `${stateText(agentState(id))}${info(id)}${ACCOUNT[id] ? color.muted(` ${icon.dot} ${t(ACCOUNT[id])}`) : ''}`])));
  console.log(`\n  ${color.muted(t('agent.webHint'))}\n`);
}

/** `download`: the official download even when the agent is already on this computer. */
export async function addAgent(id: string, download = false): Promise<boolean> {
  const known = isSupported(id) || (await fetchRegistry()).some((a) => a.id === id && a.distribution.local);
  if (!known) return log.error(t('agent.unknown', { id, list: 'codex, antigravity, opencode' })), false;
  log.info(t('agent.installing', { name: agentName(id) }));
  let last = -10;
  const a = await installAgent(
    id as never,
    (pc) => {
      // every 20%, and the end of the download (the unpacking after it can take a while on a phone)
      if (pc - last >= 20 || (pc >= 100 && last < 100)) {
        last = pc;
        log.detail(pc >= 100 ? t('agent.unpacking') : `${pc}%`);
      }
    },
    // (say gets the linux.* locale keys of the Linux mini steps)
    { download, say: (k) => log.info(t(k as Parameters<typeof t>[0])) },
  );
  if (a.own) log.ok(t('agent.own', { name: a.name, path: a.launch.cmd }));
  else log.ok(t('agent.installed', { name: a.name, version: a.version }));
  const ok = await loginOne(id);
  if (!ok && a.own) log.detail(t('agent.ownFailed', { name: a.name, id }));
  return ok;
}

export async function loginOne(id: string): Promise<boolean> {
  log.info(t('agent.loggingIn', { name: agentName(id) }));
  // A sign-in link (opened by the agent inside the Linux mini, or only printed by it): on a phone it opens in the
  // browser by itself, where the user just picks their account (no copying out of Termux); elsewhere it is shown
  // in case no browser opened. Each link once.
  const shown = new Set<string>();
  const link = (url: string) => {
    if (shown.has(url)) return;
    shown.add(url);
    if (isAndroid() && openOnPhone(url)) log.info(t('linux.openUrl', { url }));
    else log.detail(t('agent.loginLink', { url }));
  };
  const stop = isAndroid() ? watchOpenRequests(link) : () => undefined;
  const ok = await loginAgent(id, { ...io, link }).finally(stop);
  if (ok) {
    log.ok(t('agent.loggedIn', { name: agentName(id) }));
    // what to do next, in the user's words: the engine must run, then the web's Assistant page
    log.detail(t(runningPid() ? 'agent.nextRunning' : 'agent.nextStart', { name: agentName(id) }));
  } else log.warn(t('agent.loginFailed', { name: agentName(id) }));
  return ok;
}

export async function agentCommand(args: Args) {
  const [sub, raw] = args.rest;
  const id = raw ? resolveAgentId(raw) : raw;
  if (!sub || sub === 'list') return listAgents();
  if (!id) return log.error('hypeframe agent add|login|remove <id>');
  if (sub === 'add') return void (await addAgent(id, args.flags.download === true));
  if (sub === 'login') {
    if (agentState(id) === 'none') return log.error(t('agent.notInstalledYet', { name: agentName(id) }));
    return void (await loginOne(id));
  }
  if (sub === 'remove') {
    removeAgent(id);
    return log.ok(t('agent.removed', { name: agentName(id) }));
  }
  log.error('hypeframe agent list|add|login|remove codex|antigravity|opencode');
}

/** ✦ AI assistant submenu: each agent with its state and the account it uses; plain actions; removing asks first. */
export async function agentMenu() {
  for (;;) {
    const choice = await p.select<string>({
      message: t('agent.menuQuestion'),
      options: [...ids().map((id) => ({ value: id, label: agentName(id), hint: agentHint(id, agentState(id)) })), { value: '', label: color.muted(t('agent.back')) }],
    });
    if (p.isCancel(choice) || !choice) return;
    const state = agentState(choice);
    const action = await p.select<string>({
      message: `${agentName(choice)} · ${agentHint(choice, state)}`,
      options: [
        ...(state === 'none' ? [{ value: 'add', label: t('agent.add') }] : []),
        ...(state === 'login' ? [{ value: 'login', label: t('agent.loginNow') }] : []),
        ...(state === 'ready' ? [{ value: 'login', label: t('agent.login') }] : []),
        ...(state !== 'none' ? [{ value: 'remove', label: t('agent.remove') }] : []),
        { value: '', label: color.muted(t('agent.back')) },
      ],
    });
    if (p.isCancel(action) || !action) continue;
    try {
      if (action === 'add') await addAgent(choice);
      if (action === 'login') await loginOne(choice);
      if (action === 'remove') {
        const sure = await p.confirm({ message: t('agent.removeAsk', { name: agentName(choice) }), initialValue: false });
        if (sure === true) (removeAgent(choice), log.ok(t('agent.removed', { name: agentName(choice) })));
      }
    } catch (e) {
      log.error((e as Error).message);
    }
  }
}
