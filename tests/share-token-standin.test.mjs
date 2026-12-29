// a token's stand-in, as a README or a sample config has it, is no token; a long run of digits is no crash (put together here: no text of the repo looks like one)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { secretHints } from '../js/share.js';

const x = (n, c = 'x') => c.repeat(n), z = (n) => 'x9'.repeat(n).slice(0, n), GH = 'gh' + 'p_', GL = 'gl' + 'pat-', SL = 'xo' + 'xb-', ST = 'sk' + '_live_', GO = 'AI' + 'za';
test('a stand-in is not warned of', () => {
  for (const v of [GH + x(36), GL + x(20), ST + x(24, 'X'), GO + x(35, 'X'), GO + 'Sy' + x(33), SL + x(12, '0') + '-' + x(12, '0') + '-' + x(24)]) assert.deepEqual(secretHints(JSON.stringify({ note: v })), [], v.slice(0, 9));
});
test('a stand-in before a token does not hide it', () => {
  for (const [a, b] of [[GH + x(36), GH + z(36)], [GL + x(20), GL + z(20)], [ST + x(24), ST + z(24)]]) assert.equal(secretHints(JSON.stringify([a, b])).length, 1);
});
test('a very long run of digits after its start: read, not thrown', () => {
  assert.deepEqual(secretHints('"' + SL + x(1.2e7, '1') + '"'), []);
});
