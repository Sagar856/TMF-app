import assert from 'node:assert/strict';
import test from 'node:test';
import { isValidRegistrationEmail } from './authEmail';

test('a verification request requires a complete, deliverable-form email address', () => {
  for (const email of ['', 'a@', 'a@example', 'a@.example', 'a@-invalid.example', 'a..b@test.example',
    'a@b@c.example', 'a b@example.test', `${'a'.repeat(65)}@example.test`, `a@${'b'.repeat(64)}.example`]) {
    assert.equal(isValidRegistrationEmail(email), false, email);
  }
  assert.equal(isValidRegistrationEmail(`a@${['a'.repeat(63), 'b'.repeat(63), 'c'.repeat(63), 'd'.repeat(62)].join('.')}`), false);
  assert.equal(isValidRegistrationEmail('  First.Last+tag@my-domain.example  '), true);
});
