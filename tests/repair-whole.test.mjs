// texts joined with + and quotes inside a text, written whole before the repairer: the same answers, in one pass
import test from 'node:test';
import assert from 'node:assert/strict';
import { wholeTexts } from '../js/repair-worker.js';
import { jsonrepair } from '../vendor/jsonrepair.mjs';

test('a chain of texts is one text, as the repairer joins it', () => {
  for (const [t, w] of [
    ['{a: "x " +\n  "y", b: 1}', '{a: "x y", b: 1}'],
    [`['<b class="c">' + // d\n '</b>']`, null], // (a comment after a text: as it was)
    [`['<b class="c">' +\n '</b>']`, '["<b class=\\"c\\"></b>"]'],
    ['["a" + b]', null], ['["a", "b"]', null], ['[don"t, "a" + "b"]', null],
    ['["he said "yes" twice\nor so"]', '["he said \\"yes\\" twice\nor so"]'],
    ['["a, "b" + "c"]', null], // (read a second time by the repairer)
    ['["a " + "', null],
    ['{5/*/”y"w', null], // (a number in a key's place: the repairer reads it on to the quote)
  ]) {
    assert.equal(wholeTexts(t), w, t);
    if (w !== null) assert.equal(jsonrepair(w), jsonrepair(t), t);
  }
});

test('a long chain is repaired, and soon', () => {
  const t = '{a: ' + Array.from({ length: 20000 }, (_, i) => `"part ${i} "`).join(' +\n') + '}', t0 = Date.now();
  assert.equal(JSON.parse(jsonrepair(wholeTexts(t))).a, Array.from({ length: 20000 }, (_, i) => `part ${i} `).join(''));
  assert.ok(Date.now() - t0 < 3000);
});
