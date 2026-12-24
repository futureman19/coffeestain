// From repo root: node runner/small-edits.mjs job.json --port 14651 --cdp 14653
// One admitted attempt per invocation. job = {local,base,report,observed,target,
// dir,previous: [prior result objects],timeoutMs}. Always supply the original
// HTML and its probe report; use fresh directories and a private local server.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { runEdit } from './lib/local.js';
import { parseReply } from './lib/envelope.js';

export function promptFor(id, observed, target, source) {
  return `Fix exactly this one thing: ${observed}. ${target} Change nothing else. Return the complete file in a <contribution id="${id}">...</contribution> block.\n\n${source}`;
}
export function score(base, target, checks) {
  const keys = base.map(c => c.message);
  if (!keys.length || new Set(keys).size !== keys.length || !base.some(c => c.message === target && c.ok === false) ||
      checks.length !== keys.length || checks.some((c,i) => c.message !== keys[i]) ||
      [...base,...checks].some(c => typeof c.ok !== 'boolean')) throw Error('Invalid target or incompatible probe');
  const regressions = keys.filter((_,i) => base[i].ok && !checks[i].ok);
  const fixed = checks[keys.indexOf(target)].ok;
  return { fixed, regressions, passed: checks.filter(c => c.ok).length, success: fixed && !regressions.length };
}
export function stop(rows) {
  const last = rows.at(-1);
  return rows.length >= 3 || !!last?.success || (!!last?.hash && last.hash === rows.at(-2)?.hash);
}
export function best(rows) {
  return rows.filter(row => row.regressions?.length === 0)
    .sort((a,b) => Number(b.success)-Number(a.success) || b.passed-a.passed)[0] ?? null;
}
const json = path => JSON.parse(readFileSync(path,'utf8'));
function gate(script, args, log) {
  const run = spawnSync(process.execPath,[`qa/${script}.mjs`,...args],{encoding:'utf8',timeout:90000});
  writeFileSync(log,run.stdout || '');
  if (![0,1].includes(run.status) || !run.stdout) throw Error(run.stderr || `Failed ${script}`);
  return run.status === 0;
}
export async function attempt({local,base,report,observed,target,dir,previous=[],timeoutMs}, generate = runEdit) {
  if (stop(previous)) throw Error('Attempt limit reached');
  const {id,checks} = json(report);
  score(checks,target,checks);
  mkdirSync(dir);
  process.env.QA_REPORTS = resolve(dir);
  const path = name => join(dir,name);
  const prompt = promptFor(id,observed,target,readFileSync(base,'utf8'));
  writeFileSync(path('prompt.txt'),prompt);
  const start = performance.now();
  const {stdout,firstMs} = await generate(prompt,local,timeoutMs);
  const generationMs = performance.now()-start;
  writeFileSync(path('reply.txt'),stdout);
  const hash = createHash('sha256').update(stdout).digest('hex');
  const row = {id,model:local.model,target,try:previous.length+1,hash,firstMs,generationMs,
    total:checks.length,fixed:null,regressions:null,passed:null,success:false,lines:null,stage:'envelope'};
  const {blocks} = parseReply(stdout);
  if (blocks.length === 1 && blocks[0].id === id && blocks[0].body.trim()) {
    const file = path('candidate.html');
    writeFileSync(file,blocks[0].body+'\n');
    const diff = spawnSync('git',['diff','--no-index','--numstat','--',base,file],{encoding:'utf8'});
    if (![0,1].includes(diff.status)) throw Error('Diff failed');
    row.lines = diff.status ? diff.stdout.split('\t').slice(0,2).reduce((s,n)=>s+Number(n),0) : 0;
    row.stage = 'ast';
    if (gate('ast-scan',[file],path('ast.json'))) {
      row.stage = 'sandbox';
      if (gate('sandbox-run',[file,...process.argv.slice(3)],path('sandbox.json'))) {
        row.stage = 'probe';
        const {probe} = await import('../qa/probe.mjs');
        const result = await probe(id,file);
        writeFileSync(path('probe.json'),JSON.stringify(result));
        Object.assign(row,score(checks,target,result.checks));
      }
    }
  }
  row.totalMs = performance.now()-start;
  const rows = [...previous,row];
  writeFileSync(path('result.json'),JSON.stringify({row,stop:stop(rows),best:best(rows)?.try ?? null}));
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await attempt(json(process.argv[2]));
