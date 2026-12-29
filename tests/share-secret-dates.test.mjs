// a time under a key with "password" or "token" in it is no secret
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secretHints } from '../js/share.js';

test('secretHints: a time is no secret', () => {
  for (const [k, v] of [['PasswordLastUsed', '2024-05-01T10:00:00Z'], ['passwordChangedAt', '2024-05-01T10:00:00.123+02:00'], ['tokenExpiresAt', '2024-05-01T10:00:00Z'], ['accessKeyLastRotated', '2024-05-01T10:00']]) { assert.deepEqual(secretHints(JSON.stringify({ [k]: v })), [], k); assert.deepEqual(secretHints(`${k}: ${v}\n`), [], k); }
  for (const v of ['2024-05-01T10:00:00Zx9', '2024-May-01', 'x2024-05-01T10:00:00Z']) assert.equal(secretHints(JSON.stringify({ password: v })).length, 1, v);
});
