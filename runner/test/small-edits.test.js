import test from 'node:test';
import assert from 'node:assert/strict';
import { score, stop, best, promptFor } from '../small-edits.mjs';

const checks = (...states) => states.map((ok,i) => ({ok,message:['target','other','working'][i]}));
const evaluate = (...states) => score(checks(false,false,true),'target',checks(...states));
test('target plus baseline, not total or perfection', () => {
  const risky = evaluate(true,true,false), good = evaluate(true,false,true);
  assert.deepEqual(risky.regressions,['working']);
  assert.equal(risky.success,false);
  assert.equal(good.success,true);
  assert.equal(evaluate(false,true,true).success,false);
  assert.equal(best([risky,good]),good);
  assert.throws(() => evaluate(true));
  assert.throws(() => score(checks(true),'target',checks(true)));
});
test('stop on success, adjacent duplicate or third attempt', () => {
  const a={hash:'a'}, b={hash:'b'};
  assert.equal(stop([a,b]),false);
  assert.ok(stop([a,a])); assert.ok(stop([a,b,a])); assert.ok(stop([{success:true}]));
  assert.equal(stop([{hash:null},{hash:null}]),false);
});
test('only one observation and target with original source', () => {
  assert.equal(promptFor('CS-003','bad','fix','BASE'), 'Fix exactly this one thing: bad. fix Change nothing else. Return the complete file in a <contribution id="CS-003">...</contribution> block.\n\nBASE');
});
