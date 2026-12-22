import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateRecordAmount } from './recordCalculator';

test('record calculator respects precedence, signed operands and currency precision', () => {
  assert.equal(calculateRecordAmount('10 + 3 * 4 - 9 / 2'), 17.5);
  assert.equal(calculateRecordAmount('8 / 4 / .5'), 4);
  assert.equal(calculateRecordAmount('-2 * -3'), 6);
  assert.equal(calculateRecordAmount('10 / 3'), 3.33);
  assert.equal(calculateRecordAmount('1.005'), 1.01);
});

test('record calculator rejects incomplete, malformed and non-finite results', () => {
  for (const expression of ['', '5+', '1.2.3', '2apples+2', '1/0', '0/0']) {
    assert.equal(calculateRecordAmount(expression), null, expression);
  }
});