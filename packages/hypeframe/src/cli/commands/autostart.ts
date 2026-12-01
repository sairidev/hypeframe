// `hypeframe autostart on|off`: start the engine when the user signs in.
//   Windows  a .cmd in the Startup folder (minimised window)
//   macOS    ~/Library/LaunchAgents/com.hypeframe.engine.plist
//   Linux    systemd --user unit, or an XDG autostart entry when systemd is not there
// The entry runs this exact Node and this exact hypeframe script, so it needs a global install (npm i -g hypeframe),
// not the temporary npx copy. After updating Node, run `hypeframe autostart on` again.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAccount } from '../../config/account.js';
import { logDir } from '../../config/paths.js';
import { t } from '../../ui/locale.js';
import { log } from '../../ui/log.js';

function entryFile(): string {
  const home = os.homedir();
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'HypeFrame.cmd');
  if (process.platform === 'darwin') return path.join(home, 'Library', 'LaunchAgents', 'com.hypeframe.engine.plist');
  if (hasSystemd()) return path.join(home, '.config', 'systemd', 'user', 'hypeframe.service');
  return path.join(home, '.config', 'autostart', 'hypeframe.desktop');
}

function hasSystemd() {
  return process.platform === 'linux' && spawnSync('systemctl', ['--user', '--version'], { stdio: 'ignore' }).status === 0;
}

/** The running hypeframe script, or null when it is a temporary npx copy. */
export function installedScript(): string | null {
  try {
    const script = fs.realpathSync(process.argv[1] || '');
    return /[\\/]_npx[\\/]/.test(script) ? null : script;
  } catch {
    return null;
  }
}

export const autostartEnabled = () => fs.existsSync(entryFile());

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function autostart(mode: string | undefined) {
  const file = entryFile();
  if (mode !== 'on' && mode !== 'off') {
    log.info(autostartEnabled() ? t('autostart.isOn') : t('autostart.isOff'));
    log.detail('hypeframe autostart on | off');
    return;
  }
  if (mode === 'off') {
    if (process.platform === 'linux' && file.endsWith('.service')) spawnSync('systemctl', ['--user', 'disable', 'hypeframe.service'], { stdio: 'ignore' });
    fs.rmSync(file, { force: true });
    log.ok(t('autostart.off'));
    return;
  }
  const script = installedScript();
  if (!script) {
    log.warn(t('autostart.needGlobal'));
    log.detail('npm i -g hypeframe');
    return;
  }
  if (!readAccount()) {
    log.warn(t('autostart.needLogin'));
    return;
  }
  const node = process.execPath;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (process.platform === 'win32') {
    fs.writeFileSync(file, `@echo off\r\nstart "HypeFrame" /min "${node}" "${script}" start --no-browser\r\n`);
  } else if (process.platform === 'darwin') {
    const out = path.join(logDir(), 'autostart.log');
    fs.writeFileSync(
      file,
      `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>com.hypeframe.engine</string>
  <key>ProgramArguments</key><array><string>${xml(node)}</string><string>${xml(script)}</string><string>start</string><string>--no-browser</string></array>
  <key>RunAtLoad</key><true/>
  <key>StandardOutPath</key><string>${xml(out)}</string>
  <key>StandardErrorPath</key><string>${xml(out)}</string>
</dict></plist>
`,
    );
  } else if (file.endsWith('.service')) {
    fs.writeFileSync(
      file,
      `[Unit]\nDescription=HypeFrame engine\nAfter=network-online.target\n\n[Service]\nExecStart="${node}" "${script}" start --no-browser\nRestart=on-failure\nRestartSec=60\n\n[Install]\nWantedBy=default.target\n`,
    );
    spawnSync('systemctl', ['--user', 'daemon-reload'], { stdio: 'ignore' });
    spawnSync('systemctl', ['--user', 'enable', 'hypeframe.service'], { stdio: 'ignore' });
  } else {
    fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=HypeFrame engine\nExec="${node}" "${script}" start --no-browser\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
  }
  log.ok(t('autostart.on'));
  log.detail(file);
}
