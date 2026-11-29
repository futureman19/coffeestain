// Task 5.4 · supervisor install. Registers `coffeestain connect` to run at
// login and restart on failure, per platform:
//   win   → Scheduled Task (schtasks, ONLOGON + restart-on-failure)
//   mac   → launchd LaunchAgent plist (KeepAlive)
//   linux → systemd user unit (Restart=always)
// install() writes the unit and enables it; uninstall() removes it; status()
// reports what's registered. All paths are user-scoped (no admin needed).
import { execFileSync } from 'node:child_process';
import { writeFileSync, rmSync, existsSync, readFileSync, mkdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'app.coffeestain.runner';
function runnerBin() {
  // the CLI entry, resolved from this module's location
  return fileURLToPath(new URL('../bin/coffeestain.js', import.meta.url));
}
function nodeBin() { return process.execPath; }

function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/* ---------- Windows: Scheduled Task ---------- */
function winPaths() { return { xml: join(homedir(), '.coffeestain', `${LABEL}.xml`) }; }
function winInstall() {
  const { xml } = winPaths();
  mkdirSync(join(homedir(), '.coffeestain'), { recursive: true });
  const doc = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Coffeestain donor runner</Description></RegistrationInfo>
  <Triggers><LogonTrigger><Enabled>true</Enabled></LogonTrigger></Triggers>
  <Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
  <Settings>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <Enabled>true</Enabled><AllowStartOnDemand>true</AllowStartOnDemand>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>${nodeBin()}</Command><Arguments>"${runnerBin()}" connect</Arguments></Exec>
  </Actions>
</Task>`;
  // schtasks requires UTF-16 **with BOM**; Node's 'utf16le' write omits it and
  // the task parser then fails with "one root element" at (1,2).
  writeFileSync(xml, '\uFEFF' + doc, 'utf16le');
  try { sh('schtasks', ['/Delete', '/TN', LABEL, '/F']); } catch { /* may not exist */ }
  sh('schtasks', ['/Create', '/TN', LABEL, '/XML', xml]);
  return `installed Scheduled Task "${LABEL}" (runs at logon, restarts on failure)`;
}
function winUninstall() { try { sh('schtasks', ['/Delete', '/TN', LABEL, '/F']); return `removed Scheduled Task "${LABEL}"`; } catch (e) { return `not installed (${e.message.split('\n')[0]})`; } }
function winStatus() { try { return sh('schtasks', ['/Query', '/TN', LABEL, '/FO', 'LIST']).trim(); } catch { return 'not installed'; } }

/* ---------- macOS: launchd LaunchAgent ---------- */
function macPaths() { return { plist: join(homedir(), 'Library/LaunchAgents', `${LABEL}.plist`) }; }
function macInstall() {
  const { plist } = macPaths();
  mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true });
  const doc = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${nodeBin()}</string><string>${runnerBin()}</string><string>connect</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>${join(homedir(), '.coffeestain', 'runner.log')}</string>
  <key>StandardErrorPath</key><string>${join(homedir(), '.coffeestain', 'runner.err.log')}</string>
</dict></plist>`;
  writeFileSync(plist, doc);
  try { sh('launchctl', ['unload', plist]); } catch { /* ignore */ }
  sh('launchctl', ['load', plist]);
  return `installed LaunchAgent ${plist}`;
}
function macUninstall() { const { plist } = macPaths(); try { sh('launchctl', ['unload', plist]); } catch {} try { rmSync(plist); return `removed ${plist}`; } catch { return 'not installed'; } }
function macStatus() { const { plist } = macPaths(); return existsSync(plist) ? `installed: ${plist}` : 'not installed'; }

/* ---------- Linux: systemd user unit ---------- */
function linuxPaths() { return { unit: join(homedir(), '.config/systemd/user', 'coffeestain-runner.service') }; }
function linuxInstall() {
  const { unit } = linuxPaths();
  mkdirSync(join(homedir(), '.config/systemd/user'), { recursive: true });
  const doc = `[Unit]
Description=Coffeestain donor runner
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=${nodeBin()} ${runnerBin()} connect
Restart=always
RestartSec=30

[Install]
WantedBy=default.target
`;
  writeFileSync(unit, doc);
  sh('systemctl', ['--user', 'daemon-reload']);
  sh('systemctl', ['--user', 'enable', '--now', 'coffeestain-runner.service']);
  return `installed + started systemd user unit coffeestain-runner.service`;
}
function linuxUninstall() { try { sh('systemctl', ['--user', 'disable', '--now', 'coffeestain-runner.service']); } catch {} const { unit } = linuxPaths(); try { rmSync(unit); sh('systemctl', ['--user', 'daemon-reload']); return 'removed unit'; } catch { return 'not installed'; } }
function linuxStatus() { try { return sh('systemctl', ['--user', 'is-active', 'coffeestain-runner.service']).trim(); } catch { return 'not installed'; } }

const impl = { win32: [winInstall, winUninstall, winStatus], darwin: [macInstall, macUninstall, macStatus], linux: [linuxInstall, linuxUninstall, linuxStatus] }[platform()];

export function install() { if (!impl) return `unsupported platform: ${platform()}`; return impl[0](); }
export function uninstall() { if (!impl) return `unsupported platform: ${platform()}`; return impl[1](); }
export function status() { if (!impl) return `unsupported platform: ${platform()}`; return impl[2](); }
