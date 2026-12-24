import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { compatible } from '../lib/local.js';

test('compatible base is loopback-only, no credentials, query or traversal', async () => {
  for (const baseUrl of ['http://localhost', 'http://127.0.0.1.example', 'http://***@evil',
    'http://127.0.0.1:0', 'http://127.0.0.1:65536', 'http://127.0.0.1/v1?a', 'http://127.0.0.1/../v1']) {
    await assert.rejects(compatible({baseUrl, model:'test'}, 'x', AbortSignal.timeout(1000)), /loopback|port/);
  }
});

test('prefix, first delta, split events and server token count; no silent truncation', async t => {
  const server = createServer(async (req,res) => {
    let body = '';
    for await (const part of req) body += part;
    assert.equal(req.url, '/inference/v1/chat/completions');
    assert.equal(req.headers.authorization, undefined);
    const prompt = JSON.parse(body).messages[0].content;
    res.write(': heartbeat\r\ndata: {"choices":[{"delta":{"content":"one"}}]}\r\n\r\nda');
    res.write('ta: {"choices":[{"delta":{"content":" two"}}]}\n\ndata: {"usage":{"completion_tokens":3}}\n\n');
    res.end(prompt === 'ok' ? 'data: [DONE]' : '');
  });
  server.listen(0, '127.0.0.1'); await once(server,'listening');
  t.after(() => server.close());
  const local = {baseUrl:`http://127.0.0.1:${server.address().port}/inference/v1/`, model:'tiny'};
  const result = await compatible(local,'ok',AbortSignal.timeout(5000));
  assert.equal(result.stdout,'one two');
  assert.equal(result.firstText,'one');
  assert.equal(result.tokens,3);
  assert.equal(result.chunks,2);
  await assert.rejects(compatible(local,'cut',AbortSignal.timeout(5000)),/Incomplete/);
});

test('speed stage runs six pairs and resumes without another generation', async t => {
  const {execFile} = await import('node:child_process');
  const {promisify} = await import('node:util');
  const {mkdtempSync, rmSync, writeFileSync} = await import('node:fs');
  const dir = mkdtempSync('speed-test-');
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  writeFileSync(`${dir}/CS-006.txt`,'long fixture');
  const prompts = [];
  const server = createServer(async (req,res) => {
    let body = '';
    for await (const part of req) body += part;
    prompts.push(JSON.parse(body).messages[0].content);
    res.end('data: {"choices":[{"delta":{"content":"test"}}],"usage":{"completion_tokens":1}}\n\ndata: [DONE]\n');
  });
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(() => server.close());
  for (let i=0;i<2;i++) await promisify(execFile)(process.execPath,
    ['moe.mjs',dir,`http://127.0.0.1:${server.address().port}/v1`,'test',dir,dir,'speed']);
  assert.equal(prompts.length,12);
  assert.equal(prompts.filter(p=>p==='long fixture').length,6);
});
