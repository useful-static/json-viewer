// functions jq's manual has and the jq here has not: not "jq has no such function"
import test from 'node:test';
import assert from 'node:assert/strict';
import { jqHint } from '../js/jq-worker.js';

test('have_literal_numbers and have_decnum', () => {
  for (const f of ['have_literal_numbers', 'have_decnum']) assert.match(jqHint(f, `${f}/0 is not defined at line 1`), /a newer jq .* the same here: true$/);
  assert.match(jqHint('nonesuch', 'nonesuch/0 is not defined at line 1'), /jq has no such function/);
});
