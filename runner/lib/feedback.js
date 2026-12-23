import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, copyFileSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { parseReply } from './envelope.js';

const qa = fileURLToPath(new URL('../../qa/', import.meta.url));
async function gate(script, ...args) {
  let text, status = 0;
  try {
    text = (await promisify(execFile)(process.execPath, [join(qa, script), ...args], { timeout: 60000 })).stdout;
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

export async function runGates(file) {
  const ast = await gate('ast-scan.mjs', file);
  const name = randomUUID();
  const sandbox = await gate('sandbox-run.mjs', file, '--name', name);
  for (const ext of ['json', 'png']) {
    if (ext === 'png' && !sandbox.screenshot) continue;
    const src = join(qa, 'reports', `${name}.${ext}`);
    const dest = `${file}.${ext}`;
    copyFileSync(src, dest);
    unlinkSync(src);
    if (ext === 'png') sandbox.screenshot = dest;
  }
  return { ast, sandbox };
}

function diagnostics({ id, ast, sandbox }) {
  const errors = [];
  if (!ast.pass) errors.push(`AST: ${JSON.stringify(ast.violations)}. Avoid inline handlers and onName = assignments; use addEventListener or SDK callbacks.`);
  if (!sandbox.pass) {
    const { handshake, exceptions, consoleErrors, logErrors, egress_attempts } = sandbox;
    errors.push(`Sandbox: ${JSON.stringify({ handshake, exceptions, consoleErrors, logErrors, egress_attempts })}`);
    if (!handshake) errors.push('Load <script src="/sdk.js"></script> before widget code for the theme handshake.');
  }
  return errors.length ? `${id}: ${errors.join('\n').slice(0, 1500)}` : '';
}

export async function retry(prompt, generate, { out, attempts = 4, gates = runGates }, job) {
  if (!Number.isInteger(attempts) || attempts < 1 || attempts > 6) throw Error('Use --attempts 1 through 6.');
  const wanted = Array.from(prompt.matchAll(/^(?:═+ )?TICKET (\S+) ·/gm), m => m[1]);
  if (!wanted.length || wanted.length > 5) throw Error('Expected a server batch prompt with 1–5 tickets.');
  const history = [];
  const root = resolve(out);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  for (let n = 1; n <= attempts; n++) {
    job.check();
    const dir = join(root, String(n));
    mkdirSync(dir, { mode: 0o700 }); // Never overwrite a prior run.
    const start = Date.now();
    const record = { attempt: n, start, category: 'infrastructure', results: [] };
    try {
      const reply = await generate(history);
      record.end = Date.now();
      record.firstMs = reply.firstMs;
      record.elapsedMs = record.end - start;
      writeFileSync(join(dir, 'reply.txt'), reply.stdout);
      const { blocks } = parseReply(reply.stdout);
      const valid = blocks.length === wanted.length && wanted.every(id => blocks.some(b => b.id === id && b.body.trim()))
        && /<\/(?:contribution|stain)>\s*\nDONE\s*$/i.test(reply.stdout);
      for (const [index, { id, body }] of blocks.slice(0, 5).entries()) {
        job.check();
        const file = join(dir, `${index}.html`);
        writeFileSync(file, body);
        record.results.push({ id, ...await gates(file) });
      }
      job.check();
      const failures = ['ast', 'sandbox'].filter(key => record.results.some(r => !r[key].pass));
      if (!valid) failures.unshift('envelope');
      record.category = failures.join('+') || 'pass';
      if (!failures.length || n === attempts) return { ...reply, exitCode: failures.length ? 1 : 0, attempts: n, out: root };
      const errors = record.results.map(diagnostics).filter(Boolean);
      if (!valid) errors.unshift(`Return exactly one complete contribution per ID (${wanted.join(', ')}) then DONE on its own line.`);
      record.feedback = `${errors.join('\n')}\nfix only this and return the complete block again. Return all requested blocks, then DONE.`;
      history.push({ role: 'assistant', content: reply.stdout }, { role: 'user', content: record.feedback });
    } finally {
      writeFileSync(join(dir, 'result.json'), JSON.stringify(record, null, 2));
    }
  }
}
