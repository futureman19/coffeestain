// Offline only. Start a private, resource-limited server first. Run from repo root:
// node runner/moe.mjs OUT BASE_URL MODEL SNAPSHOT_DIR EDIT_DIR speed|whole|edits
// One output directory per engine; reuse only with identical inputs and settings.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compatible } from './lib/local.js';
import { retry } from './lib/feedback.js';
import { attempt, stop } from './small-edits.mjs';

const [out, baseUrl, model, specs, edits, stage] = process.argv.slice(2);
const root = resolve(out);
mkdirSync(root, {recursive:true});
const text = file => readFileSync(file, 'utf8');
const json = file => JSON.parse(text(file));
const local = {baseUrl, model};
const signal = AbortSignal.timeout(Number(process.env.BENCH_MS || 10800000));
const log = join(root,'rows.jsonl');
function record(id, row) {
  appendFileSync(log, JSON.stringify({stage,id,...row})+'\n');
  console.log(id, row.attempt ?? row.try, row.category ?? row.stage ?? row.tokens);
}
// Cache complete generations separately: a browser failure must not cost another try.
async function generate(key, prompt, options) {
  const path = join(root, key+'.json');
  if (existsSync(path)) {
    const cached = json(path);
    if (cached.input !== JSON.stringify({local,prompt,options})) throw Error('Changed benchmark inputs');
    return cached.reply;
  }
  const start = Date.now();
  const reply = await compatible(local,prompt,signal,options);
  writeFileSync(path, JSON.stringify({input:JSON.stringify({local,prompt,options}),start,end:Date.now(),reply}), {flag:'wx'});
  return reply;
}
if (stage === 'speed') {
  const short = 'Write a JavaScript function that sorts a list of objects by name and then date. Include tests.';
  for (let n=1;n<=6;n++) for (const kind of ['short','long']) {
    const id = `${kind}-${n}`;
    const prompt = kind === 'short' ? short : text(join(specs,'CS-006.txt'));
    const {stdout,firstText,tokens,firstMs,elapsedMs,chunks} = await generate(id,prompt,{maxTokens:128});
    if (!firstText || !stdout.startsWith(firstText) || !Number.isSafeInteger(tokens) || tokens < 1) throw Error('Missing stream metrics');
    record(id,{firstMs,elapsedMs,tokens,chunks,rate:tokens*1000/elapsedMs});
  }
} else if (stage === 'whole') {
  for (const id of ['CS-006','CS-001','CS-003']) {
    const prompt = text(join(specs,id+'.txt'));
    let n = 0;
    const dir = join(root,id);
    if (existsSync(join(dir,'finished'))) continue;
    const run = join(dir,String(Date.now()));
    await retry(prompt, history => generate(`${id}-${++n}`,prompt,{batch:true,history}), {
      out:run, attempts:6, stopOnRepeat:true, onRecord: row => record(id,{run,...row}),
    }, {check:()=>signal.throwIfAborted()});
    writeFileSync(join(dir,'finished'),run);
  }
} else if (stage === 'edits') {
  for (const [index,task] of json(join(edits,'tasks.json')).entries()) {
    const base = join(edits,'base',task.piece);
    const previous = [];
    while (!stop(previous)) {
      signal.throwIfAborted();
      const id = `edit-${index+1}-${previous.length+1}`;
      const parent = join(root,id);
      const result = join(parent,'result.json');
      const dir = join(parent,String(Date.now()));
      if (!existsSync(result)) {
        mkdirSync(parent,{recursive:true});
        await attempt({...task,local,dir,previous,base:base+'.html',report:base+'.json'}, prompt => generate(id,prompt));
        writeFileSync(result,JSON.stringify({...json(join(dir,'result.json')),dir}),{flag:'wx'});
      }
      const {row} = json(result);
      previous.push(row);
      record(id,{...row,task:index+1});
    }
  }
} else throw Error('Expected speed, whole or edits');
