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
// Pin *observed* deviations, not blanket exemptions: the CLI still rejects them.
// Review and remove each expectation when the corresponding widget is fixed.
const baselines = [
  ['CS-001', '../slots/widgets/stain-ticker/index.html', [
    'Include the slot path and model alongside the handle.',
    'Log the theme receipt only once.',
    'Increase ring saturation with score instead of rotating the hue.',
  ]],
  ['CS-002', '../slots/widgets/ring-gallery/index.html', [
    'Save the selected handle through the bridge.',
    'Log info for each selection save.',
  ]],
  ['CS-003', '../slots/widgets/ship-progress/index.html', [
    'Use the theme accent for the incomplete progress stroke.',
    'Hide the ready label until the target is reached.',
  ]],
  ['CS-004', '../slots/widgets/anchor-chain/index.html', [
  ]],
  ['CS-005', '../slots/widgets/qa-gates/index.html', [
    'Fit the narrow pipeline into at most two rows without horizontal overflow.',
    'Disable run and reset buttons while running.',
    'Fail the sandbox gate in red and keep every later gate dim.',
    'End tampered runs with exactly one REJECTED badge and no MERGED badge.',
  ]],
  ['CS-006', 'fixtures/timer-control.html', []],
];
for (const [id, path, known] of baselines) {
  test(`${id} offline behavior baseline`, async () => {
    const result = await probe(id,path);
    assert.ok(result.checks.length > known.length);
    assert.deepEqual(result.failures,known);
  });
}
