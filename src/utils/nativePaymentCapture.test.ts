import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import fixtures from './notificationEligibility.fixtures.json';

test('JVM: actual native eligibility, card fields, replay and one-to-one pairing', t => {
  const compiler = spawnSync('javac', ['-version']);
  if ((compiler.error as NodeJS.ErrnoException)?.code === 'ENOENT') return t.skip('Requires a JDK on PATH');
  const root = fileURLToPath(new URL('../../native/notification-intercept-plugin/', import.meta.url));
  const classes = mkdtempSync(join('node_modules', '.payment-test-'));
  try {
    const build = spawnSync('javac', ['-encoding', 'UTF-8', '-d', classes, ...[
      'TransactionEligibility.java', 'PaymentNotificationDetails.java', 'PaymentCaptureIndex.java', 'tests/PaymentCaptureRegression.java',
    ].map(file => join(root, file))], { encoding: 'utf8' });
    assert.equal(build.status, 0, build.stderr);
    const input = fixtures.map(f => [f.packageName, f.title, f.text, f.accepted].join('\t')).join('\n');
    const run = spawnSync('java', ['-cp', classes, 'com.trackmoneyflow.app.PaymentCaptureRegression'], { input, encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
  } finally { rmSync(classes, { recursive: true, force: true }); }
});
