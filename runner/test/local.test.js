import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, writeFileSync, existsSync } from 'node:fs';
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

test('single edit uses only the supplied prompt and preserves the first chunk', async t => {
  const { runEdit } = await import('../lib/local.js');
  let sent;
  const { local } = await fixture(t, (_, res, data) => {
    sent = data;
    res.write(JSON.stringify({message:{content:reply.slice(0,5)}})+'\n');
    res.end(JSON.stringify({message:{content:reply.slice(5)},done:true}));
  });
  const result = await runEdit('single defect', local, 5000);
  assert.equal(result.stdout, reply);
  assert.deepEqual(sent.messages,[{role:'user',content:'single defect'}]);
  assert.equal(sent.options.temperature,0);
  assert.equal(sent.keep_alive,0);
});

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

for (const [name, failures, attempts, expected] of [
  ['first pass', 0, undefined, 1], ['repair', 1, 4, 2], ['default cap', 9, undefined, 6], ['hard cap', 9, 8, 8],
]) test(`local feedback: ${name}`, async t => {
  const turns = [];
  const { home, local } = await fixture(t, (_, res, data) => {
    turns.push(data.messages);
    res.end(JSON.stringify({ message: { content: reply }, done: true }));
  });
  const out = join(home, 'results');
  const gates = {
    ast: async file => {
      assert.equal(readFileSync(file, 'utf8'), '<html>test</html>');
      return { pass: true };
    },
    sandbox: async () => ({ pass: turns.length > failures, handshake: false, exceptions: ['missing SDK'] }),
    probe: async () => ({ pass: true, failures: [] }),
  };
  const prompt = 'TICKET A · original';
  const result = await runEngine('local', prompt, { local, feedback: { out, attempts, gates } });
  assert.equal(result.exitCode, failures >= expected ? 1 : 0);
  assert.equal(turns.length, expected);
  assert.ok(turns[0][0].content.endsWith(prompt));
  if (expected > 1) {
    assert.deepEqual(turns[1][0], turns[0][0]);
    assert.deepEqual(turns[1][1], { role: 'assistant', content: reply });
    assert.match(turns[1][2].content, /missing SDK/);
    assert.match(turns[1][2].content, /fix only this and return the complete block again/);
  }
  assert.equal(readFileSync(join(out, '1', 'reply.txt'), 'utf8'), reply);
  assert.equal(JSON.parse(readFileSync(join(out, '1', 'result.json'))).category, failures ? 'sandbox' : 'pass');
});

test('reject excessive attempts before chat', async t => {
  const { home, local, calls } = await fixture(t, (_, res) => res.end(JSON.stringify({ message: { content: reply }, done: true })));
  await assert.rejects(runEngine('local', 'TICKET A · test', { local, feedback: { attempts: 9, out: home } }), /attempts/);
  assert.ok(!calls.includes('/api/chat'));
});

test('checks every block, feeds back only failed AST diagnostics and refuses wrong IDs', async t => {
  const turns = [];
  const { home, local } = await fixture(t, (_, res, data) => {
    turns.push(data.messages);
    const second = turns.length === 1 ? 'B' : 'C';
    const content = reply.replace('DONE', reply.replace('id="A"', `id="${second}"`));
    res.end(JSON.stringify({ message: { content }, done: true }));
  });
  let count = 0;
  const gates = {
    ast: async () => ({ pass: ++count !== 2, violations: [{ rule: 'no-inline-handlers' }] }),
    sandbox: async () => assert.fail('failed scan or invalid batch'),
    probe: async () => assert.fail('failed scan or invalid batch'),
  };
  const result = await runEngine('local', 'TICKET A · first\nTICKET B · second', {
    local, feedback: { out: join(home, 'artifacts'), attempts: 2, gates },
  });
  assert.equal(count, 4);
  assert.match(turns[1][2].content, /B: AST: .*no-inline-handlers/);
  assert.doesNotMatch(turns[1][2].content, /unrelated/);
  assert.equal(result.exitCode, 1);
});

test('feedback flags must not be silently ignored by local-config', async t => {
  await fixture(t);
  assert.notEqual(cli('local-config', '--model', 'tiny', '--layers', '0', '--threads', '2', '--disk', '3', '--ram', '8', '--idle', 'false', '--out', 'ignored').status, 0);
});

test('repair only the first failed stage and stop on the first complete pass', async t => {
  const turns = [], order = [];
  const { home, local } = await fixture(t, (_, res, data) => {
    turns.push(data.messages);
    res.end(JSON.stringify({ message: { content: reply }, done: true }));
  });
  const stage = (name, failAt, details) => async (_, id) => {
    assert.equal(id, 'A');
    order.push(name);
    return { pass: turns.length !== failAt, ...details };
  };
  const gates = {
    ast: stage('ast', 1, { violations: ['scan issue'] }),
    sandbox: stage('sandbox', 2, { exceptions: ['startup issue'] }),
    probe: stage('probe', 3, { failures: ['Show the ring.', 'Update the time.'] }),
  };
  const out = join(home, 'ordered');
  const result = await runEngine('local', 'TICKET A · test', { local, feedback: { out, gates } });
  assert.equal(result.exitCode, 0);
  assert.equal(turns.length, 4);
  assert.equal(order.join(' '), 'ast ast sandbox ast sandbox probe ast sandbox probe');
  assert.match(turns[1].at(-1).content, /scan issue/);
  assert.doesNotMatch(turns[2].at(-1).content, /scan issue|Show the ring/);
  assert.match(turns[2].at(-1).content, /startup issue/);
  assert.match(turns[3].at(-1).content, /^A: Show the ring\.\nUpdate the time\.\nfix only this/);
  assert.doesNotMatch(turns[3].at(-1).content, /scan issue|startup issue/);
  const record = n => JSON.parse(readFileSync(join(out, String(n), 'result.json')));
  assert.equal(record(1).results[0].sandbox, null);
  assert.equal(record(2).results[0].probe, null);
  assert.equal(record(3).category, 'probe');
  assert.ok(record(4).memory.runnerRssBytes > 0);
  assert.ok(record(4).minutes.total >= record(4).minutes.generation);
});

test('benchmark records a consecutive duplicate as a failed attempt without retesting it', async t => {
  const rows = [];
  const { home, local, calls } = await fixture(t, (_, res) =>
    res.end(JSON.stringify({ message: { content: reply }, done: true })));
  const pass = async () => ({ pass: true });
  const gates = { ast: pass, sandbox: pass, probe: async () => ({ pass: false, failures: ['Show the ring.'] }) };
  const out = join(home, 'plateau');
  const result = await runEngine('local', 'TICKET A · test', {
    local, feedback: { out, gates, stopOnRepeat: true, onRecord: row => rows.push(row) },
  });
  assert.equal(result.exitCode, 1);
  assert.equal(calls.filter(path => path === '/api/chat').length, 2);
  assert.deepEqual(rows.map(r => r.category), ['probe', 'plateau']);
  assert.match(rows[0].sha256, /^[a-f0-9]{64}$/);
  assert.equal(rows[0].sha256, rows[1].sha256);
  assert.equal(rows[1].plateaued, true);
  assert.deepEqual(rows[1].results, []);
  assert.equal(readFileSync(join(out, '2', 'reply.txt'), 'utf8'), reply);
});

test('probe infrastructure failure stops without model repair', async t => {
  const { home, local, calls } = await fixture(t, (_, res) =>
    res.end(JSON.stringify({ message: { content: reply }, done: true })));
  const pass = async () => ({ pass: true });
  const gates = { ast: pass, sandbox: pass, probe: async () => { throw Error('probe unavailable'); } };
  await assert.rejects(runEngine('local', 'TICKET A · test', {
    local, feedback: { out: join(home, 'infra'), gates },
  }), /probe unavailable/);
  assert.equal(calls.filter(path => path === '/api/chat').length, 1);
});
for (const coach of ['A', 'B', 'A+B']) {
  test(`local coaching ${coach} keeps the ticket intact and stops at the first repeat`, async t => {
    const turns = [];
    const { home, local } = await fixture(t, (_, res, { messages }) => {
      turns.push(messages);
      res.end(JSON.stringify({ message: { content: turns.length === 2 ? reply.replace('test', 'edit') : reply }, done: true }));
    });
    const pass = async () => ({ pass: true });
    const gates = { ast: pass, sandbox: pass, probe: async () => ({ pass: false,
      checks: [{ ok: true }, { ok: false }], observed: 'seconds=239, paint=false',
      failures: ['Draw a ring.', 'Change the accent.'] }) };
    const prompt = 'TICKET A · original\n';
    const result = await runEngine('local', prompt, { local, feedback: { coach, gates, out: join(home, coach) } });
    const text = turns[0][0].content;
    assert.ok(text.endsWith(prompt));
    assert.equal(text.includes('shape, not content'), coach.includes('B'));
    if (coach.includes('B')) {
      for (const word of ['onTheme', 'requestTheme', 'onState', 'loadState', 'Promise', 'saveState', 'log(', 'DONE']) assert.ok(text.includes(word));
    }
    const fix = turns[1].at(-1).content;
    assert.match(fix, /Draw a ring/);
    assert.equal(fix.includes('Change the accent'), !coach.includes('A'));
    if (coach.includes('A')) assert.match(fix, /Observed: seconds=239, paint=false.*Expected: Draw a ring/);
    assert.equal(result.attempts, 3);
    assert.equal(result.exitCode, 1);
  });
}

test('coaching is opt-in for local runs with an evidence directory only', () => {
  assert.match(cli('local', '--coach', 'B', '--model', 'tiny', '--layers', '0', '--threads', '2',
    '--ram', '8', '--disk', '3', '--idle', 'false').stderr, /Provide --out/);
  assert.notEqual(cli('local-config', '--coach', 'A').status, 0);
});

test('priority gives one repair across the batch and moves on when it passes', async t => {
  const turns = [];
  const { home, local } = await fixture(t, (_, res, { messages }) => {
    turns.push(messages);
    const content = ['B', 'A'].map(id => `<contribution id="${id}">${turns.length}</contribution>`).join('\n');
    res.end(JSON.stringify({ message: { content: content + '\nDONE' }, done: true }));
  });
  const pass = async () => ({ pass: true });
  const gates = {
    ast: async () => turns.length === 1 ? { pass: false, violations: [{ rule: 'no-inline-handlers' }, { rule: 'other' }] } : pass(),
    sandbox: async () => turns.length === 2 ? { pass: false, handshake: false } : pass(),
    probe: pass,
  };
  const result = await runEngine('local', 'TICKET A · test\nTICKET B · test', {
    local, feedback: { coach: 'A', gates, out: join(home, 'batch') },
  });
  assert.equal(result.exitCode, 0);
  assert.match(turns[1].at(-1).content, /^A: Observed: .*no-inline-handlers.*Expected: Use addEventListener/);
  assert.doesNotMatch(turns[1].at(-1).content, /other|B:/);
  assert.match(turns[2].at(-1).content, /^A: Observed: theme handshake=false.*Expected: Load/);
  assert.doesNotMatch(turns[2].at(-1).content, /no-inline-handlers|B:/);
});
