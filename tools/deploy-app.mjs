#!/usr/bin/env node
/**
 * Safe root deploy for coffeestain-app:
 * 1. Builds app/
 * 2. Runs wrangler pages deploy from repo root (so functions/ is always bundled)
 * 3. Verifies /api/apps returns JSON (not SPA HTML)
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

console.log('1/3 Building app/...');
execFileSync(npm, ['run', 'build'], { cwd: path.join(root, 'app'), stdio: 'inherit', shell: process.platform === 'win32' });

console.log('2/3 Deploying app/dist + functions/ from repo root...');
execFileSync(
  npx,
  ['wrangler', 'pages', 'deploy', 'app/dist', '--project-name', 'coffeestain-app', '--branch', 'main', '--commit-dirty=true'],
  { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
);

console.log('3/3 Verifying live /api/apps returns JSON...');
const res = await fetch('https://coffeestain.app/api/apps', {
  headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CoffeestainDeployCheck/1.0)' },
});
const text = await res.text();
if (!res.ok || !text.trim().startsWith('{"threshold"')) {
  console.error(`FAIL: /api/apps returned HTTP ${res.status}: ${text.slice(0, 120)}`);
  process.exit(1);
}
console.log('PASS: https://coffeestain.app/api/apps returned valid JSON.');
