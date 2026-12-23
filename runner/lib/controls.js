import { freemem, totalmem } from 'node:os';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dir, loadConfig, saveConfig } from './config.js';
import { address, inspectModel } from './local.js';

const example = 'coffeestain local-config --model aurum --layers 0 --threads 2 --ram 8 --disk 3 --idle false';
const time = /^([01]\d|2[0-3]):[0-5]\d$/;
export function validate(local = {}) {
  const { model, threads, layers, ram, disk, idle, schedule } = local;
  if (typeof model !== 'string' || !/^[\w.-]+(?:\/[\w.-]+)*(?::[\w.-]+)?$/.test(model || '') ||
      ![threads, layers, ram, disk].every(Number.isSafeInteger) || threads < 1 || layers < 0 ||
      ram < 1 || disk < 1 || typeof idle !== 'boolean') {
    throw Error(`Explicit caps required (GB, one job, no schedule by default); example defaults: ${example}`);
  }
  if (/cloud/i.test(model)) throw Error('Cloud models are not allowed.');
  if (schedule !== undefined) {
    if (typeof schedule !== 'string') throw Error('Invalid schedule.');
    const parts = String(schedule).split('-');
    if (parts.length !== 2 || !parts.every(p => time.test(p)) || parts[0] === parts[1]) throw Error('Use --schedule HH:MM-HH:MM in local time.');
  }
  address(local);
  return local;
}

export function options(args, saved, allowFeedback = false) {
  const local = { ...saved };
  for (let i = 0; i < args.length; i++) {
    const key = args[i].slice(2);
    if (key === 'once') continue;
    const value = args[++i];
    if (!value || value.startsWith('--')) throw Error(`Missing --${key} value.`);
    if (['engine', 'file'].includes(key)) continue;
    if (allowFeedback && ['attempts', 'out', 'coach'].includes(key)) continue;
    if (['ram','disk','threads','layers'].includes(key)) local[key] = /^\d+$/.test(value) ? Number(value) : NaN;
    else if (key === 'idle') local.idle = value === 'true' ? true : value === 'false' ? false : undefined;
    else if (['model','base','endpoint','schedule'].includes(key)) local[key] = value;
    else throw Error(`Unknown local option --${key}.`);
  }
  return validate(local);
}

const stateFile = () => join(dir(), 'local-state.json');
const lock = () => join(dir(), 'local.lock');
export function state() {
  if (!existsSync(stateFile())) return {};
  return JSON.parse(readFileSync(stateFile(), 'utf8'));
}
export function control(cmd, abort) {
  const previous = state();
  if (cmd === 'resume' && existsSync(lock())) throw Error('Wait for the current local job to stop.');
  const stop = cmd === 'revoke' || abort;
  const pending = `${stateFile()}.${randomUUID()}`;
  writeFileSync(pending, JSON.stringify({ paused: cmd !== 'resume', epoch: stop ? randomUUID() : previous.epoch }));
  renameSync(pending, stateFile());
  if (cmd !== 'revoke') return cmd === 'resume' ? 'Local work enabled; restart connect.' : `Paused; ${abort ? 'abort requested' : 'current job may finish'}.`;
  const cfg = loadConfig();
  saveConfig({ server: cfg.server });
  const model = join(dir(), 'donor-model.gguf');
  const present = existsSync(model);
  if (present) unlinkSync(model);
  return `Abort requested; ${cfg.token ? 'removed local enrollment/token' : 'no local token'}; ${cfg.local ? 'removed local settings' : 'no local settings'}; ${present ? `deleted ${model}` : 'no runner model file'}. Shared Ollama models unchanged; no server token-revocation endpoint.`;
}

// No inference about keyboard activity from CPU load. Unsupported probes fail closed.
function idleSeconds() {
  try {
    const run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', timeout: 4000, windowsHide: true }).trim();
    if (process.platform === 'win32') {
      const script = `Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public class Idle { [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref Info i); struct Info { public uint size, tick; } public static uint Ms(){ Info i=new Info{size=8}; if(!GetLastInputInfo(ref i)) throw new Exception(); return unchecked((uint)Environment.TickCount-i.tick); } }'; [Idle]::Ms()`;
      return Number(run('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script])) / 1000;
    }
    if (process.platform === 'darwin') return Number(/"HIDIdleTime" = (\d+)/.exec(run('ioreg', ['-c','IOHIDSystem']))?.[1]) / 1e9;
    return Number(run('xprintidle', [])) / 1000;
  } catch { throw Error('Cannot verify desktop idle time.'); }
}
export function available(local, now = new Date(), probe = idleSeconds) {
  if (local.schedule) {
    const [start, end] = local.schedule.split('-');
    const hhmm = now.toTimeString().slice(0, 5);
    if (!(start < end ? hhmm >= start && hhmm < end : hhmm >= start || hhmm < end)) return false;
  }
  return !local.idle || probe() >= 300;
}

export async function withJob(local, parent, timeoutMs = 20 * 60_000, work) {
  validate(local);
  const initial = state();
  if (initial.paused) throw Error('Local donations paused.');
  if (!available(local)) throw Error('Outside idle or schedule window.');
  try { writeFileSync(lock(), String(process.pid), { flag: 'wx' }); }
  catch (e) { if (e.code === 'EEXIST') throw Error('Local donor is busy.'); throw e; }
  const ctrl = new AbortController();
  const signal = AbortSignal.any([ctrl.signal, AbortSignal.timeout(timeoutMs), ...(parent ? [parent] : [])]);
  const start = performance.now(), free = freemem();
  let peak = 0, nextIdle = Date.now() + 10000;
  function check(beforeClaim = false) {
    signal.throwIfAborted();
    const current = state();
    if (current.epoch !== initial.epoch) throw Error('Local job aborted.');
    if (beforeClaim && current.paused) throw Error('Local donations paused.');
    const sample = beforeClaim || Date.now() >= nextIdle;
    if (!available(local, new Date(), sample ? idleSeconds : () => Infinity)) throw Error('Outside idle or schedule window.');
    if (sample) nextIdle = Date.now() + 10000;
    peak = Math.max(peak, free - freemem());
    if (peak > local.ram * 1e9) throw Error('Observed RAM growth exceeded the cap.');
  }
  const timer = setInterval(() => {
    try { check(); } catch (e) { ctrl.abort(e); }
  }, 200);
  try {
    check();
    const modelBytes = await inspectModel(local, signal);
    if (modelBytes + 1e9 > Math.min(freemem(), local.ram * 1e9)) throw Error('Insufficient RAM budget for model plus 1 GB reserve.');
    check(true);
    return await work({ signal, check, metrics: () => ({ modelBytes, elapsedMs: Math.round(performance.now() - start),
      peakHostGrowthBytes: peak, hostUsedBytes: totalmem() - freemem(), runnerMaxRssKiB: process.resourceUsage().maxRSS }) });
  } finally { clearInterval(timer); unlinkSync(lock()); }
}
