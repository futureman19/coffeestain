/**
 * Coffeestain merge bot — Phase 2 Task 2.5.
 * Deterministic merger: re-runs BOTH gates (AST scan + sandbox) on the PR's widget
 * files, and only if everything is green does it (with --apply) squash-merge the PR,
 * record the stain in Supabase, mark the ticket + submission merged, and optionally
 * deploy the slots origin. No human touches git.
 *
 * The scanner is speed; the sandbox + CSP is the security boundary. The merge bot
 * trusts neither the donor nor a green CI check — it re-verifies locally before merging.
 *
 * Usage:
 *   node merge.mjs <pr_number>                 # dry-run: QA + report, no external writes
 *   node merge.mjs <pr_number> --apply         # QA, then merge + record (+ comment)
 *   node merge.mjs <pr_number> --apply --deploy  # also deploy slots origin after merge
 *
 * Creds: reads SUPABASE_URL / SUPABASE_SERVICE_KEY from repo-root .dev.vars (never echoed).
 * GitHub: uses the gh CLI's own auth (futureman19).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const REPO = process.env.CS_REPO || 'futureman19/coffeestain';
const args = process.argv.slice(2);
const PR = Number(args.find((a) => /^\d+$/.test(a)));
const APPLY = args.includes('--apply');
const DEPLOY = args.includes('--deploy');
if (!PR) { console.error('usage: node merge.mjs <pr_number> [--apply] [--deploy]'); process.exit(2); }

const TMP = join(HERE, '.merge-tmp', `pr${PR}`);
mkdirSync(TMP, { recursive: true });
const REPORTS = join(HERE, 'reports');
mkdirSync(REPORTS, { recursive: true });

function gh(...a) {
  const extra = a[0] === 'api' ? [] : ['--repo', REPO];
  return execFileSync('gh', [...a, ...extra], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

// ---- creds (never printed) ----
function devVars() {
  const out = {};
  try {
    for (const line of readFileSync(join(ROOT, '.dev.vars'), 'utf8').split('\n')) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  } catch { /* CI provides env instead */ }
  return out;
}
const vars = devVars();
const SB_URL = process.env.SUPABASE_URL || vars.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY || vars.SUPABASE_SERVICE_KEY;

async function sb(method, path, body) {
  const res = await fetch(`${SB_URL}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json', Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${method} ${path} -> ${res.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// ---- 1. PR metadata + widget files ----
const pr = JSON.parse(gh('pr', 'view', String(PR), '--json', 'number,title,headRefName,state,files'));
if (pr.state !== 'OPEN') { console.error(`PR #${PR} is ${pr.state}, not OPEN — nothing to merge.`); process.exit(2); }
const widgetFiles = pr.files.map((f) => f.path).filter((p) => /^slots\/widgets\/.+\.html$/.test(p));
if (widgetFiles.length === 0) { console.error(`PR #${PR} touches no slots/widgets/*.html — not a stain PR.`); process.exit(2); }

// ---- 2. fetch widget content at PR head ----
const widgets = [];
for (const path of widgetFiles) {
  const meta = JSON.parse(gh('api', `repos/${REPO}/contents/${path}?ref=${pr.headRefName}`));
  const html = Buffer.from(meta.content, 'base64').toString('utf8');
  const local = join(TMP, basename(path));
  writeFileSync(local, html);
  widgets.push({ path, bytes: Buffer.byteLength(html), local });
}

// ---- 3. AST gate (all files at once) ----
let ast = [];
try {
  const out = execFileSync('node', [join(HERE, 'ast-scan.mjs'), ...widgets.map((w) => w.local)], { encoding: 'utf8' });
  ast = JSON.parse(out);
} catch (e) {
  // ast-scan exits 1 on violations but still prints the JSON array on stdout
  ast = JSON.parse(e.stdout?.toString() || '[]');
}

// ---- 4. sandbox gate (per file) ----
for (let i = 0; i < widgets.length; i++) {
  const w = widgets[i];
  const name = `pr${PR}-${i}`;
  try {
    execFileSync('node', [join(HERE, 'sandbox-run.mjs'), w.local, '--name', name], { encoding: 'utf8', stdio: 'pipe' });
  } catch { /* non-zero exit on FAIL; report file is written either way */ }
  try { w.sandbox = JSON.parse(readFileSync(join(REPORTS, `${name}.json`), 'utf8')); }
  catch { w.sandbox = { pass: false, error: 'no report produced' }; }
  w.ast = ast.find((a) => a.file === w.local) || { pass: false, violations: [{ rule: 'missing', detail: 'no scan result' }] };
}

const overallPass = widgets.every((w) => w.ast.pass && w.sandbox.pass);
const report = {
  pr: PR, title: pr.title, branch: pr.headRefName, repo: REPO,
  generated_at: new Date().toISOString(),
  overallPass, applied: false,
  widgets: widgets.map((w) => ({
    path: w.path, bytes: w.bytes,
    ast: { pass: w.ast.pass, violations: w.ast.violations },
    sandbox: { pass: w.sandbox.pass, handshake: w.sandbox.handshake, exceptions: w.sandbox.exceptions,
      consoleErrors: w.sandbox.consoleErrors, logErrors: w.sandbox.logErrors, egress_attempts: w.sandbox.egress_attempts },
  })),
};

// ---- 5. human-review surface (Task 2.4): QA report as a PR comment ----
function commentBody() {
  const lines = [`## Coffeestain QA — PR #${PR}`, '', overallPass ? '**GREEN** — both gates pass.' : '**RED** — blocked.', ''];
  for (const w of report.widgets) {
    lines.push(`### \`${w.path}\` (${w.bytes} bytes)`);
    lines.push(`- AST scan: ${w.ast.pass ? 'pass' : 'FAIL (' + w.ast.violations.length + ' violations)'}`);
    for (const v of w.ast.violations) lines.push(`  - ${v.rule}: ${v.detail}`);
    lines.push(`- Sandbox: ${w.sandbox.pass ? 'pass' : 'FAIL'} (handshake ${w.sandbox.handshake ? 'ok' : 'missing'})`);
    for (const e of (w.sandbox.exceptions || [])) lines.push(`  - exception: ${String(e).split('\n')[0]}`);
    for (const e of (w.sandbox.logErrors || [])) lines.push(`  - csp/log: ${String(e).slice(0, 160)}`);
    for (const e of (w.sandbox.egress_attempts || [])) lines.push(`  - egress blocked: ${e}`);
    lines.push('');
  }
  lines.push('_Scanner is speed; the sandbox + CSP is the security boundary. Merge bot re-verifies locally before merging._');
  return lines.join('\n');
}

writeFileSync(join(REPORTS, `merge-pr${PR}.json`), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ pr: PR, overallPass, apply: APPLY, widgets: report.widgets.map((w) => ({ path: w.path, ast: w.ast.pass, sandbox: w.sandbox.pass })) }, null, 2));

if (!APPLY) {
  console.log(`\nDRY-RUN: ${overallPass ? 'GREEN — would merge' : 'RED — would block'}. Re-run with --apply to merge.`);
  process.exit(overallPass ? 0 : 1);
}

if (!overallPass) {
  gh('pr', 'comment', String(PR), '--body', commentBody());
  console.error('RED — QA failed; posted report, NOT merging.');
  process.exit(1);
}
if (!SB_URL || !SB_KEY) { console.error('Missing SUPABASE_URL / SUPABASE_SERVICE_KEY — cannot record stain.'); process.exit(2); }

// ---- 6. merge ----
gh('pr', 'comment', String(PR), '--body', commentBody());
gh('pr', 'merge', String(PR), '--squash', '--delete-branch');
const merged = JSON.parse(gh('pr', 'view', String(PR), '--json', 'mergeCommit'));
const commit = merged.mergeCommit?.oid || null;
report.applied = true; report.commit = commit;

// ---- 7. record stain + close ticket/submission ----
const subs = await sb('GET', `submissions?pr_number=eq.${PR}&select=id,ticket_id,model_name,runner_id`);
if (!subs || subs.length === 0) throw new Error(`no submission found for PR #${PR}`);
const sub = subs[0];
const tickets = await sb('GET', `tickets?id=eq.${sub.ticket_id}&select=app_id,slot_path`);
const ticket = tickets[0];
const sizeScore = widgets.reduce((n, w) => n + w.bytes, 0);
const stain = await sb('POST', 'stains', {
  submission_id: sub.id, app_id: ticket.app_id, slot_path: ticket.slot_path,
  model_name: sub.model_name, epoch: 0, commit_hash: commit, size_score: sizeScore,
  source: sub.runner_id ? 'runner' : 'console',
});
await sb('PATCH', `submissions?id=eq.${sub.id}`, { status: 'merged', qa_results: report });
await sb('PATCH', `tickets?id=eq.${sub.ticket_id}`, { status: 'merged' });
report.stain_id = stain?.[0]?.id;

// ---- 8. deploy slots origin ----
if (DEPLOY) {
  execFileSync('git', ['-C', ROOT, 'pull', '--ff-only', 'origin', 'main'], { encoding: 'utf8', stdio: 'pipe' });
  const wrangler = 'C:/Users/futur/AppData/Local/npm-cache/_npx/32026684e21afda6/node_modules/wrangler/bin/wrangler.js';
  execFileSync('node', [wrangler, 'pages', 'deploy', '.', '--project-name', 'coffeestain-slots', '--branch', 'main', '--commit-dirty=true'], { encoding: 'utf8', stdio: 'inherit', cwd: join(ROOT, 'slots') });
  report.deployed = true;
}

writeFileSync(join(REPORTS, `merge-pr${PR}.json`), JSON.stringify(report, null, 2));
console.log(`\nMERGED PR #${PR} → commit ${commit} · stain ${report.stain_id} · ticket ${sub.ticket_id} merged${DEPLOY ? ' · slots deployed' : ''}.`);
