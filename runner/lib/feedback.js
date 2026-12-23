import { oneRepair } from './coaching.js';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { freemem } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseReply } from './envelope.js';

const qa = fileURLToPath(new URL('../../qa/', import.meta.url));
async function gate(script, ...args) {
  let text, status = 0;
  try {
    text = (await promisify(execFile)(process.execPath, [join(qa, script), ...args], { timeout: 90000, env: { ...process.env, QA_REPORTS: dirname(args[0]) } })).stdout;
  } catch (err) {
    if (err.code !== 1 || !err.stdout) throw Error(`${script} unavailable; check qa dependencies, ports and Chrome.`);
    text = err.stdout;
    status = 1;
  }
  const data = JSON.parse(text);
  const report = Array.isArray(data) ? data[0] : data;
  if (report?.pass !== (status === 0)) throw Error(`Invalid ${script} result.`);
  return report;
}

const defaults = {
  ast: file => gate('ast-scan.mjs', file),
  sandbox: file => gate('sandbox-run.mjs', file, '--name', 'block-' + basename(file)),
  probe: (file, id) => gate('../runner/lib/probe.mjs', file, id),
};
const stages = Object.keys(defaults);

function diagnostics({ id, ast, sandbox, probe }) {
  const errors = [];
  if (!ast.pass) errors.push(`AST: ${JSON.stringify(ast.violations)}. Avoid inline handlers and onName = assignments; use addEventListener or SDK callbacks.`);
  if (probe) return `${id}: ${probe.failures.join('\n')}`;
  if (sandbox && !sandbox.pass) {
    const { handshake, exceptions, consoleErrors, logErrors, egress_attempts } = sandbox;
    errors.push(`Sandbox: ${JSON.stringify({ handshake, exceptions, consoleErrors, logErrors, egress_attempts })}`);
    if (!handshake) errors.push('Load <script src="/sdk.js"></script> before widget code for the theme handshake.');
  }
  return errors.length ? `${id}: ${errors.join('\n').slice(0, 1500)}` : '';
}

export async function retry(prompt, generate, { out, attempts = 6, gates = defaults, coach, stopOnRepeat = false, onRecord }, job) {
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 8) throw Error('Use --attempts 1 through 8.');
  const wanted = Array.from(prompt.matchAll(/^(?:═+ )?TICKET (\S+) ·/gm), m => m[1]);
  if (!wanted.length || wanted.length > 5) throw Error('Expected a server batch prompt with 1–5 tickets.');
  const history = [];
  if (coach && !['A', 'B', 'A+B'].includes(coach)) throw Error('Choose A, B or A+B.');
  const priority = coach === 'A' || coach === 'A+B';
  const seen = new Set();
  const root = resolve(out);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (let n = 1; n <= attempts; n++) {
    job.check();
    const dir = join(root, String(n));
    mkdirSync(dir, { mode: 0o700 }); // Never overwrite a prior run.
    const start = Date.now();
    const record = { attempt: n, start, category: 'infrastructure', results: [] };
    const initialFree = freemem();
    let peakHostGrowthBytes = 0;
    const sample = () => { peakHostGrowthBytes = Math.max(peakHostGrowthBytes, initialFree - freemem()); };
    const timer = setInterval(sample, 200);
    try {
      const reply = await generate(history);
      record.end = Date.now();
      record.firstMs = reply.firstMs;
      record.elapsedMs = record.end - start;
      writeFileSync(join(dir, 'reply.txt'), reply.stdout);
      record.sha256 = createHash('sha256').update(reply.stdout).digest('hex');
      record.plateaued = (stopOnRepeat || !!coach) && seen.has(record.sha256);
      seen.add(record.sha256);
      if (record.plateaued) {
        record.category = 'plateau';
        return { ...reply, exitCode: 1, attempts: n, out: root };
      }
      const { blocks } = parseReply(reply.stdout);
      const valid = blocks.length === wanted.length && wanted.every(id => blocks.some(b => b.id === id && b.body.trim()))
        && /<\/(?:contribution|stain)>\s*\nDONE\s*$/i.test(reply.stdout);
      for (const [index, { id, body }] of blocks.slice(0, 5).entries()) {
        job.check();
        const file = join(dir, `${index}.html`);
        writeFileSync(file, body);
        record.results.push({ id, file, ast: null, sandbox: null, probe: null });
      }
      // Check the whole batch at each stage before advancing any block.
      record.category = valid ? 'pass' : 'envelope';
      for (const stage of stages) {
        for (const result of record.results) {
          if (stage === 'probe' && !wanted.includes(result.id)) continue;
          job.check();
          result[stage] = priority && stage === 'probe' && gates === defaults
            ? await gate('../runner/lib/probe.mjs', result.file, result.id, '--observe')
            : await gates[stage](result.file, result.id);
        }
        if (!valid) break;
        if (record.results.some(r => !r[stage].pass)) {
          record.category = stage;
          break;
        }
      }
      job.check();
      const passed = record.category === 'pass';
      if (passed || n === attempts) return { ...reply, exitCode: passed ? 0 : 1, attempts: n, out: root };
      const failed = record.results.filter(r => r[record.category]?.pass === false);
      if (priority) failed.sort((a, b) => wanted.indexOf(a.id) - wanted.indexOf(b.id));
      const errors = valid ? (priority ? [oneRepair(failed[0])] : failed.map(diagnostics))
        : [`Return exactly one complete contribution per ID (${wanted.join(', ')}) then DONE on its own line.`];
      record.feedback = `${errors.join('\n')}\nfix only this and return the complete block again. Return all requested blocks, then DONE.`;
      // Keep the original spec and latest complete repair pair within the local context.
      history.length = 0;
      history.push({ role: 'assistant', content: reply.stdout }, { role: 'user', content: record.feedback });
    } catch (error) {
      record.category = 'infrastructure';
      throw error;
    } finally {
      clearInterval(timer);
      sample();
      record.memory = { peakHostGrowthBytes, runnerRssBytes: process.memoryUsage().rss };
      record.minutes = { first: record.firstMs == null ? null : record.firstMs / 60000,
        generation: record.elapsedMs == null ? null : record.elapsedMs / 60000, total: (Date.now() - start) / 60000 };
      writeFileSync(join(dir, 'result.json'), JSON.stringify(record, null, 2));
      onRecord?.(record);
    }
  }
}