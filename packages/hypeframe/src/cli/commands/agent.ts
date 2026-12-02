// `hypeframe agent list | add <id> | login <id> | remove <id>` and the ✦ AI assistant menu: install and log in agents
// once on this machine; chatting happens in HypeFrame Web.
import * as p from '@clack/prompts';
import { installAgent } from '../../agent/install.js';
import { watchOpenRequests } from '../../agent/linux.js';
import { openOnPhone } from '../../util/open.js';
import { isAndroid } from '../../util/which.js';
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

type State = 'none' | 'login' | 'ready';
export function agentState(id: string): State {
  const a = readInstalled().find((x) => x.id === id);
  return !a ? 'none' : a.ready ? 'ready' : 'login';
}
const stateText = (s: State) => (s === 'ready' ? color.ok(t('agent.ready')) : s === 'login' ? color.warn(t('agent.needLogin')) : color.muted(t('agent.notInstalled')));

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
  console.log(table(ids().map((id) => [color.muted(agentName(id)), `${stateText(agentState(id))}${info(id)}`])));
  console.log(`\n  ${color.muted(t('agent.webHint'))}\n`);
}

/** `download`: the official download even when the agent is already on this computer. */
export async function addAgent(id: string, download = false): Promise<boolean> {
  const known = isSupported(id) || (await fetchRegistry()).some((a) => a.id === id && a.distribution.local);
  if (!known) return log.error(t('agent.unknown', { id, list: SUPPORTED_AGENTS.join(', ') })), false;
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
  // Android: a login link the agent opens inside the Linux mini goes to the phone's browser (and is printed)
  const stop = isAndroid()
    ? watchOpenRequests((url) => {
        log.info(t('linux.openUrl', { url }));
        openOnPhone(url);
      })
    : () => undefined;
  const ok = await loginAgent(id, io).finally(stop);
  if (ok) log.ok(t('agent.loggedIn', { name: agentName(id) }));
  else log.warn(t('agent.loginFailed', { name: agentName(id) }));
  return ok;
}

export async function agentCommand(args: Args) {
  const [sub, id] = args.rest;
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
  log.error('hypeframe agent list|add|login|remove <id>');
}

/** ✦ AI assistant submenu. */
export async function agentMenu() {
  for (;;) {
    const choice = await p.select<string>({
      message: t('agent.menuQuestion'),
      options: [...ids().map((id) => ({ value: id, label: agentName(id), hint: t(agentState(id) === 'ready' ? 'agent.ready' : agentState(id) === 'login' ? 'agent.needLogin' : 'agent.notInstalled') })), { value: '', label: color.muted(t('agent.back')) }],
    });
    if (p.isCancel(choice) || !choice) return;
    const state = agentState(choice);
    const action = await p.select<string>({
      message: agentName(choice),
      options: [
        ...(state === 'none' ? [{ value: 'add', label: t('agent.add') }] : []),
        ...(state !== 'none' ? [{ value: 'login', label: t('agent.login') }] : []),
        ...(state !== 'none' ? [{ value: 'remove', label: t('agent.remove') }] : []),
        { value: '', label: color.muted(t('agent.back')) },
      ],
    });
    if (p.isCancel(action) || !action) continue;
    try {
      if (action === 'add') await addAgent(choice);
      if (action === 'login') await loginOne(choice);
      if (action === 'remove') (removeAgent(choice), log.ok(t('agent.removed', { name: agentName(choice) })));
    } catch (e) {
      log.error((e as Error).message);
    }
  }
}
