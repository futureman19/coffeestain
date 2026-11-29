// Unit tests for the pure runner logic: envelope parsing + failure taxonomy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReply, buildEnvelope, missingIds } from '../lib/envelope.js';
import { classify, parseResetMs, backoffMs, KIND, DEFAULT_QUOTA_RESET_MS } from '../lib/quota.js';

/* ---------- envelope parser ---------- */
test('parses a single contribution block + DONE', () => {
  const { blocks, sentinel } = parseReply('<contribution id="CS-001">\n<html>x</html>\n</contribution>\nDONE');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].id, 'CS-001');
  assert.equal(blocks[0].body, '<html>x</html>');
  assert.equal(sentinel, 'DONE');
});

test('parses multiple blocks and legacy <stain> tag', () => {
  const txt = '<contribution id="CS-002">A</contribution>\n<stain id="CS-003">B</stain>\nCONTINUE';
  const { blocks, sentinel } = parseReply(txt);
  assert.equal(blocks.length, 2);
  assert.deepEqual(blocks.map((b) => b.id), ['CS-002', 'CS-003']);
  assert.equal(sentinel, 'CONTINUE');
});

test('missingIds reports wanted-but-absent tickets', () => {
  const { blocks } = parseReply('<contribution id="CS-001">x</contribution>');
  assert.deepEqual(missingIds(['CS-001', 'CS-002'], blocks), ['CS-002']);
});

test('buildEnvelope round-trips through strict tag grammar', () => {
  const env = buildEnvelope([{ id: 'CS-009', body: '<b/>' }], 'DONE');
  assert.match(env, /<contribution id="CS-009">/);
  const { blocks } = parseReply(env);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].id, 'CS-009');
});

/* ---------- failure taxonomy ---------- */
test('classifies a 429 rate-limit as quota with parsed reset', () => {
  const v = classify({ stdout: '', stderr: 'Error 429: rate limit exceeded, resets in 3h', exitCode: 1 });
  assert.equal(v.kind, KIND.QUOTA);
  assert.equal(v.resetMs, 3 * 3600_000);
});

test('quota without a parseable window defaults to 6h', () => {
  const v = classify({ stderr: 'usage limit reached', exitCode: 1 });
  assert.equal(v.kind, KIND.QUOTA);
  assert.equal(v.resetMs, DEFAULT_QUOTA_RESET_MS);
});

test('classifies network errors', () => {
  const v = classify({ err: Object.assign(new Error('fetch failed: ECONNRESET'), { name: 'NetworkError' }) });
  assert.equal(v.kind, KIND.NETWORK);
});

test('classifies nonzero exit with no quota/network signal as crash', () => {
  const v = classify({ stdout: '', stderr: 'segfault', exitCode: 139 });
  assert.equal(v.kind, KIND.CRASH);
});

test('classifies engine auth failures as AUTH (halt, not retry)', () => {
  const a = classify({ stdout: '', stderr: 'Not logged in · Please run /login', exitCode: 1 });
  assert.equal(a.kind, KIND.AUTH);
  const b = classify({ stderr: 'ERROR: Your access token could not be refreshed. Please log out and sign in again.', exitCode: 1 });
  assert.equal(b.kind, KIND.AUTH);
  const c = classify({ stderr: '401 Unauthorized', exitCode: 1 });
  assert.equal(c.kind, KIND.AUTH);
});

test('clean exit is OK', () => {
  assert.equal(classify({ stdout: '<contribution id="X">y</contribution>', exitCode: 0 }).kind, KIND.OK);
});

test('parseResetMs handles retry-after seconds and minutes', () => {
  assert.equal(parseResetMs('retry after 300 seconds'), 300_000);
  assert.equal(parseResetMs('try again in 45m'), 45 * 60_000);
  assert.equal(parseResetMs('nothing here'), null);
});

test('backoff grows and stays capped', () => {
  const a = backoffMs(0, { base: 1000, cap: 60000 });
  const b = backoffMs(10, { base: 1000, cap: 60000 });
  assert.ok(a >= 500 && a <= 1000);
  assert.ok(b <= 60000);
});
