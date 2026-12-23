import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { runEngine, detectEngines } from '../lib/engines.js';
import { parseReply } from '../lib/envelope.js';
import { saveConfig, loadConfig } from '../lib/config.js';
import { connect } from '../lib/runner.js';

const cli = (...args) => spawnSync(process.execPath, ['bin/coffeestain.js', ...args], { encoding: 'utf8', input: 'TICKET A · demo' });
const reply = '<contribution id="A"><html>test</html></contribution>\nDONE';
const caps = { model: 'tiny', layers: 0, threads: 2, ram: 8, disk: 3, idle: false };
async function fixture(t, chat) {
  const home = mkdtempSync(join(process.cwd(), '.local-test-'));
  const old = process.env.COFFEESTAIN_HOME;
  process.env.COFFEESTAIN_HOME = home;
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    calls.push(req.url);
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'tiny:latest', size: 2e9 }] }));
    if (req.url === '/api/show') return res.end('{"details":{"format":"gguf"}}');
    if (req.url === '/api/chat') return chat(req, res, JSON.parse(body));
    if (req.url === '/api/runner/feed') return res.end('event: offers\ndata: {"tickets":["A","B"]}\n\n');
    if (req.url === '/api/runner/claim') {
      if (JSON.stringify(JSON.parse(body).ticket_ids) !== '["A"]') return res.writeHead(400).end();
      return res.end(JSON.stringify({ claimed: [{ id: 'A' }], prompt: 'TICKET A · demo' }));
    }
    if (req.url === '/api/submit') return res.end(JSON.stringify({ results: [{ ok: body.includes('DONE') }] }));
    if (req.url === '/api/runner/release') return res.end('{"released":1}');
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => {
    server.close(); server.closeAllConnections();
    if (old === undefined) delete process.env.COFFEESTAIN_HOME; else process.env.COFFEESTAIN_HOME = old;
    rmSync(home, { recursive: true, force: true });
  });
  return { home, calls, local: { ...caps, base: `http://127.0.0.1:${server.address().port}` } };
}

test('explicit local dispatch streams complete blocks, never forwards credentials', async t => {
  let request;
  const { local } = await fixture(t, (req, res, data) => {
    request = { headers: req.headers, data };
    res.end(JSON.stringify({ message: { content: reply }, done: true }) + '\n');
  });
  assert.ok(!(await detectEngines()).includes('local'));
  const out = await runEngine('local', 'original prompt', { local });
  assert.equal(parseReply(out.stdout).blocks[0].id, 'A');
  assert.equal(request.headers['x-runner-token'], undefined);
  assert.equal(request.data.options.num_gpu, 0);
  assert.equal(request.data.options.num_thread, 2);
  assert.match(request.data.messages[0].content, /bridge SDK.*DONE[\s\S]*original prompt$/);
});

test('missing controls refuse before enrollment or claim', async t => {
  const { local, calls } = await fixture(t);
  await assert.rejects(connect({ engine: 'local', once: true, config: { server: local.base } }), /local-config/);
  assert.deepEqual(calls, []);
  assert.match(cli('local').stderr, /local-config/);
});

test('non-loopback, cloud, disk and RAM denied before chat', async t => {
  const { local, calls } = await fixture(t);
  for (const change of [{ base: 'http://localhost' }, { endpoint: '//example.org' }, { model: 'tiny:cloud' }, { disk: 1 }, { ram: 1 }]) {
    await assert.rejects(runEngine('local', 'test', { local: { ...local, ...change } }), /127.0.0.1|cloud|disk|RAM/i);
  }
  assert.ok(!calls.includes('/api/chat'));
});

test('connect leases one offer; graceful pause finishes the current submission', async t => {
  const { local, calls } = await fixture(t, (_, res) => {
    cli('pause');
    res.end(JSON.stringify({ done: true, message: { content: reply.replace('test', 'a sufficiently long body for the runner') } }));
  });
  const config = { server: local.base, local, token: 'fixture' };
  assert.equal(await connect({ config, engine: 'local', once: true }), true);
  await assert.rejects(connect({ config, engine: 'local', once: true }), /paused/);
  assert.deepEqual(calls, ['/api/tags', '/api/show', '/api/runner/feed', '/api/runner/claim', '/api/chat', '/api/submit']);
});

test('redirect refused and failed lease released without submission', async t => {
  const { local, calls } = await fixture(t, (_, res) => res.writeHead(307, { Location: '/other' }).end());
  const config = { server: local.base, local, token: 'fixture' };
  await assert.rejects(connect({ config, engine: 'local', once: true }), /307/);
  assert.deepEqual(calls.slice(-2), ['/api/chat', '/api/runner/release']);
});

test('overnight schedule and idle threshold', async () => {
  const { available } = await import('../lib/controls.js');
  const cfg = { idle: true, schedule: '22:00-06:00' };
  const at = hour => new Date(2026, 0, 1, hour);
  assert.ok(available(cfg, at(23), () => 300));
  assert.ok(!available(cfg, at(6), () => 400));
  assert.ok(!available(cfg, at(1), () => 299));
});

test('pause, resume, abort and revoke only owned files', async t => {
  const { home, local, calls } = await fixture(t, () => {});
  saveConfig({ token: 'fixture', local, server: local.base });
  assert.equal(cli('pause').status, 0);
  await assert.rejects(connect({ engine: 'local', once: true }), /paused/);
  assert.deepEqual(calls, []);
  assert.equal(cli('resume').status, 0);
  const pending = runEngine('local', 'test', { local, timeoutMs: 4000 });
  const started = Date.now();
  while (!calls.includes('/api/chat') && Date.now() - started < 1500) await new Promise(r => setTimeout(r, 10));
  assert.ok(calls.includes('/api/chat'));
  await assert.rejects(runEngine('local', 'test', { local }), /busy/);
  assert.equal(cli('pause', '--abort').status, 0);
  await assert.rejects(pending, /abort/i);
  const owned = join(home, 'donor-model.gguf');
  const other = join(home, 'other.gguf');
  for (const path of [owned, other]) writeFileSync(path, 'fixture');
  const result = cli('revoke');
  assert.equal(result.status, 0);
  assert.match(result.stdout, /donor-model.gguf/);
  assert.ok(!loadConfig().token && !existsSync(owned) && existsSync(other));
});
