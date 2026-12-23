// Runner credential + config store. Lives in ~/.coffeestain/runner.json with
// 0600 perms (the runner token is a bearer secret — treat it like a password).
import { readFileSync, writeFileSync, mkdirSync, chmodSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const DEFAULT_SERVER = 'https://www.coffeestain.app';

export function dir() {
  const d = process.env.COFFEESTAIN_HOME || join(homedir(), '.coffeestain');
  mkdirSync(d, { recursive: true });
  return d;
}
function file() { return join(dir(), 'runner.json'); }

export function loadConfig() {
  const base = { server: process.env.COFFEESTAIN_SERVER || DEFAULT_SERVER };
  try {
    if (existsSync(file())) return { ...base, ...JSON.parse(readFileSync(file(), 'utf8')) };
  } catch { /* corrupt → start fresh */ }
  return { ...base, token: null, runner_id: null, name: null };
}

export function saveConfig(cfg) {
  const f = file();
  writeFileSync(f, JSON.stringify(cfg, null, 2), 'utf8');
  try { chmodSync(f, 0o600); } catch { /* windows ignores; best-effort */ }
  return f;
}

export function clearConfig() {
  try { writeFileSync(file(), JSON.stringify({ server: loadConfig().server }, null, 2)); } catch { /* ignore */ }
}
