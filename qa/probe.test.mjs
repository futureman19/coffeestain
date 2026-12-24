import test from 'node:test';
import assert from 'node:assert/strict';
import { tokensOf, feedback, probe } from './probe.mjs';

test('only replace the inert token island; escape closing tags', () => {
  const html = `<script type="application/json" id="tokens">{"merged":0}</script><p>0</p>`;
  const { data, replace } = tokensOf(html);
  assert.equal(data.merged, 0);
  assert.equal(tokensOf(replace({ merged: 1 })).data.merged, 1);
  assert.ok(replace({ name: '</script>' }).endsWith('</script><p>0</p>'));
  assert.equal(replace({ name: '</script>' }).match(/<\/script>/g).length, 1);
  assert.deepEqual(tokensOf('empty').data, {});
});

test('feedback is one fixed sentence per failed assertion', () => {
  assert.deepEqual(feedback([{ok:true,message:'Good.'},{ok:false,message:'Fix this.'}]), ['Fix this.']);
});
const baselines = [
  ['CS-001', '../slots/widgets/stain-ticker/index.html', 13],
  ['CS-002', '../slots/widgets/ring-gallery/index.html', 7],
  ['CS-003', '../slots/widgets/ship-progress/index.html', 11],
  ['CS-004', '../slots/widgets/anchor-chain/index.html', 11],
  ['CS-005', '../slots/widgets/qa-gates/index.html', 17],
  ['CS-006', 'fixtures/timer-control.html', 21],
];
for (const [id, path, minimum] of baselines) {
  test(`${id} offline behavior baseline`, async () => {
    const result = await probe(id,path);
    assert.ok(result.checks.length >= minimum);
    assert.deepEqual(result.failures, []);
  });
}
