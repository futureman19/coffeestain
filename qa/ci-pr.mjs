/**
 * Coffeestain PR QA driver for CI (Phase 2 · Task 2.4 review surface).
 * Runs BOTH gates on the widget files changed in the PR (from the checkout),
 * writes qa/reports/ci-pr.json + qa/reports/ci-comment.md, exits 0 green / 1 red.
 * The merge bot (merge.mjs) is the trusted merger; this job is the read-only gate
 * that posts the human-review report and sets the PR check status.
 *
 * Usage: node ci-pr.mjs   (run from a checkout with origin/main available)
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const REPORTS = join(HERE, 'reports');
mkdirSync(REPORTS, { recursive: true });

function changedWidgets() {
  let files = [];
  try {
    files = execFileSync('git', ['-C', ROOT, 'diff', '--name-only', 'origin/main...HEAD'], { encoding: 'utf8' })
      .split('\n').map((s) => s.trim()).filter(Boolean);
  } catch {
    // fall back to scanning every widget present
    files = execFileSync('git', ['-C', ROOT, 'ls-files', 'slots/widgets'], { encoding: 'utf8' })
      .split('\n').map((s) => s.trim()).filter(Boolean);
  }
  return files.filter((p) => /^slots\/widgets\/.+\.html$/.test(p) && existsSync(join(ROOT, p)));
}

const widgets = changedWidgets();
if (widgets.length === 0) {
  writeFileSync(join(REPORTS, 'ci-comment.md'), '## Coffeestain QA\n\nNo `slots/widgets/*.html` changes in this PR — nothing to gate.\n');
  console.log('no widget changes');
  process.exit(0);
}

const locals = widgets.map((p) => join(ROOT, p));
let ast = [];
try {
  ast = JSON.parse(execFileSync('node', [join(HERE, 'ast-scan.mjs'), ...locals], { encoding: 'utf8' }));
} catch (e) { ast = JSON.parse(e.stdout?.toString() || '[]'); }

const results = [];
for (let i = 0; i < widgets.length; i++) {
  const path = widgets[i];
  const name = `ci-${i}`;
  try {
    execFileSync('node', [join(HERE, 'sandbox-run.mjs'), locals[i], '--name', name], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, CI: 'true' } });
  } catch { /* FAIL exit; report written */ }
  let sandbox = { pass: false, error: 'no report' };
  try { sandbox = JSON.parse(readFileSync(join(REPORTS, `${name}.json`), 'utf8')); } catch {}
  const a = ast.find((x) => x.file === locals[i]) || { pass: false, violations: [{ rule: 'missing', detail: 'no scan' }] };
  results.push({ path, bytes: Buffer.byteLength(readFileSync(locals[i])), ast: a, sandbox });
}

const overallPass = results.every((r) => r.ast.pass && r.sandbox.pass);
const report = { generated_at: new Date().toISOString(), overallPass, widgets: results };
writeFileSync(join(REPORTS, 'ci-pr.json'), JSON.stringify(report, null, 2));

const lines = ['## Coffeestain QA', '', overallPass ? '**GREEN** — both gates pass. Eligible for the merge bot.' : '**RED** — blocked. Fix the violations below.', ''];
for (const r of results) {
  lines.push(`### \`${r.path}\` (${r.bytes} bytes)`);
  lines.push(`- AST scan: ${r.ast.pass ? 'pass' : `FAIL (${r.ast.violations.length})`}`);
  for (const v of r.ast.violations) lines.push(`  - ${v.rule}: ${v.detail}`);
  lines.push(`- Sandbox: ${r.sandbox.pass ? 'pass' : 'FAIL'} (handshake ${r.sandbox.handshake ? 'ok' : 'missing'})`);
  for (const e of (r.sandbox.exceptions || [])) lines.push(`  - exception: ${String(e).split('\n')[0]}`);
  for (const e of (r.sandbox.logErrors || [])) lines.push(`  - csp/log: ${String(e).slice(0, 160)}`);
  for (const e of (r.sandbox.egress_attempts || [])) lines.push(`  - egress blocked: ${e}`);
  lines.push('');
}
lines.push('_Scanner is speed; the sandbox + CSP is the security boundary._');
writeFileSync(join(REPORTS, 'ci-comment.md'), lines.join('\n'));
console.log(JSON.stringify({ overallPass, widgets: results.map((r) => ({ path: r.path, ast: r.ast.pass, sandbox: r.sandbox.pass })) }, null, 2));
process.exit(overallPass ? 0 : 1);
