#!/usr/bin/env node
// coffeestain — Stable-tier donor runner CLI.
//   coffeestain connect [--engine codex|claude|copilot|mock|local] [--once]
//   coffeestain enroll            (device-code pairing only)
//   coffeestain status            (show saved runner + engine detection)
//   coffeestain supervise install|uninstall|status
import { connect, enroll } from '../lib/runner.js';
import { detectEngines } from '../lib/engines.js';
import { loadConfig } from '../lib/config.js';
import { install, uninstall, status } from '../lib/supervise.js';

const argv = process.argv.slice(2);
const cmd = argv[0] || 'connect';
const flags = new Set(argv.slice(1));
const getFlag = (name) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : null; };

const signal = new AbortController();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { (cmd === 'local' ? console.error : console.log)('\nshutting down…'); signal.abort(); });

function banner() {
  console.log('☕ coffeestain runner — donate spare tokens, leave a verifiable mark');
}

try {
  if (cmd === 'connect') {
    banner();
    const engine = getFlag('engine') || process.env.COFFEESTAIN_ENGINE || null;
    const local = engine === 'local' ? (await import('../lib/controls.js')).options(argv.slice(1), loadConfig().local) : undefined;
    await connect({ engine, local, signal: signal.signal, once: flags.has('--once') });
    if (!flags.has('--once')) {
      // keep the process alive; connect() runs the feed loop until aborted
    }
  } else if (cmd === 'local') {
    const { options } = await import('../lib/controls.js');
    const { runEngine } = await import('../lib/engines.js');
    const { readFileSync } = await import('node:fs');
    const local = options(argv.slice(1), loadConfig().local, true);
    const prompt = readFileSync(getFlag('file') || 0, 'utf8');
    if (!prompt.trim()) throw Error('Provide a batch prompt via stdin or --file.');
    const out = getFlag('out');
    if (!out && flags.has('--attempts')) throw Error('Provide --out with --attempts.');
    if (!out && flags.has('--coach')) throw Error('Provide --out with --coach.');
    const feedback = out ? { out, coach: getFlag('coach'), attempts: flags.has('--attempts') ? Number(getFlag('attempts')) : undefined } : undefined;
    const { stdout, stderr, exitCode, ...metrics } = await runEngine('local', prompt, { local, feedback, signal: signal.signal });
    process.exitCode = exitCode;
    process.stdout.write(stdout);
    console.error(JSON.stringify(metrics));
  } else if (cmd === 'local-config') {
    const { options } = await import('../lib/controls.js');
    const { saveConfig } = await import('../lib/config.js');
    const local = options(argv.slice(1));
    saveConfig({ ...loadConfig(), local });
    console.log('Local settings saved (one job at a time):', local);
  } else if (['pause', 'resume', 'revoke'].includes(cmd)) {
    const { control } = await import('../lib/controls.js');
    console.log(control(cmd, flags.has('--abort')));
  } else if (cmd === 'enroll') {
    banner();
    const cfg = loadConfig();
    const res = await enroll(cfg.server, { signal: signal.signal });
    const { saveConfig } = await import('../lib/config.js');
    saveConfig({ ...cfg, token: res.runner_token, runner_id: res.runner_id, name: res.name });
    console.log(`✓ enrolled: ${res.name} (${res.runner_id})`);
  } else if (cmd === 'status') {
    const cfg = loadConfig();
    const engines = await detectEngines();
    console.log(JSON.stringify({
      server: cfg.server,
      enrolled: !!cfg.token,
      runner_id: cfg.runner_id || null,
      name: cfg.name || null,
      detected_engines: engines,
    }, null, 2));
  } else if (cmd === 'supervise') {
    const sub = argv[1] || 'status';
    if (sub === 'install') console.log(await install());
    else if (sub === 'uninstall') console.log(await uninstall());
    else console.log(await status());
  } else {
    console.error(`unknown command: ${cmd}\nusage: coffeestain <connect|local-config|local|pause|resume|revoke|enroll|status|supervise install|uninstall|status>`);
    process.exit(2);
  }
} catch (e) {
  console.error('runner error:', e.message);
  process.exit(1);
}
