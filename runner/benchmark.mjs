// Offline generation; only the snapshot step reads public ticket rows.
import { appendFileSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { buildBatchPrompt } from '../functions/lib/stain.mjs';
import { runEngine } from './lib/engines.js';
import { options } from './lib/controls.js';

const [action, output, ...args] = process.argv.slice(2);
if (!output) throw Error('Usage: node runner/benchmark.mjs snapshot|run OUT ...');
const root = resolve(output);
const ids = ['CS-001', 'CS-002', 'CS-003', 'CS-004', 'CS-005', 'CS-006'];
if (action === 'snapshot') {
  const env = parseEnv(readFileSync(join(args[0] || '.', '.dev.vars'), 'utf8'));
  const web = parseEnv(readFileSync(new URL('../app/.env.production', import.meta.url), 'utf8'));
  const key = env.SUPABASE_ANON_KEY || web.VITE_SUPABASE_ANON_KEY;
  const base = new URL(env.SUPABASE_URL);
  if (base.protocol !== 'https:' || base.origin !== new URL(web.VITE_SUPABASE_URL).origin ||
      !(key.startsWith('sb_publishable_') || JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon')) {
    throw Error('Expected public project and anonymous key.');
  }
  async function select(path) {
    const response = await fetch(new URL(`/rest/v1/${path}`, base), {
      method: 'GET', redirect: 'error', headers: { apikey: key }, signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error(`Public SELECT failed: ${response.status}`);
    return response.json();
  }
  const [app] = await select('apps?name=eq.coffeestain-front&select=id,name,description');
  const tickets = await select(`tickets?app_id=eq.${app.id}&id=in.(${ids})&select=id,slot_path,spec_md,design_tokens&order=id.asc`);
  if (tickets.map(t => t.id).join() !== ids.join()) throw Error('Expected six public tickets.');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'specs.json'), JSON.stringify({ app, tickets }, null, 2), { flag: 'wx' });
  for (const t of tickets) {
    const prompt = buildBatchPrompt({ app, batchId: randomUUID(), tickets: [t] });
    writeFileSync(join(root, `${t.id}.txt`), prompt, { flag: 'wx' });
    console.log(t.id, t.slot_path, prompt.length);
  }
} else if (action === 'run') {
  const local = options(args);
  for (const id of ids) {
    const prompt = readFileSync(join(root, `${id}.txt`), 'utf8');
    const out = join(root, id);
    const onRecord = ({ attempt, sha256, plateaued, category, minutes, results }) => {
      const block = results.find(r => r.id === id);
      const row = { id, attempt, sha256, plateaued, category, minutes,
        ast: block?.ast?.pass ?? null, sandbox: block?.sandbox?.pass ?? null,
        probe: block?.probe?.pass ?? null, failures: block?.probe?.failures ?? null };
      appendFileSync(join(root, 'rows.jsonl'), JSON.stringify(row) + '\n');
      console.log(id, attempt, category, minutes.total.toFixed(3));
    };
    const { stdout, ...metrics } = await runEngine('local', prompt, {
      local, feedback: { out, attempts: 6, stopOnRepeat: true, onRecord },
    });
    writeFileSync(join(out, 'metrics.json'), JSON.stringify(metrics, null, 2));
  }
} else throw Error('Choose snapshot or run.');
