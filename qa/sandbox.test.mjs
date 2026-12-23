import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The two archived attempts are identical. Use the original files when supplied.
const archive = process.env.CS_BENCH;
const replay = n => archive ? join(archive, `CS-002/feedback/${n}/0.html`) : 'fixtures/early-gallery.html';
for (const n of [2, 3, 'control']) {
  test(`CS-002 early crash regression: ${n}`, () => {
    const good = n === 'control';
    const path = good ? '../slots/widgets/ring-gallery/index.html' : replay(n);
    if (!good) assert.equal(readFileSync(path,'utf8').replaceAll('\r',''), readFileSync('fixtures/early-gallery.html','utf8').replaceAll('\r',''));
    for (let i = 1; i <= 5; ++i) {
      const result = spawnSync(process.execPath, ['sandbox-run.mjs', path, '--port', '4490', '--cdp', '9440', '--name', `gallery-${n}-${i}`], {encoding:'utf8'});
      assert.equal(result.status, good ? 0 : 1, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout);
      assert.ok(report.handshake);
      assert.ok(report.internal_requests.some(url => url.endsWith('/sdk.js')), 'missed initial SDK request');
      if (!good) assert.match(report.exceptions.join(' '), /null.*innerHTML/);
    }
  });
}
