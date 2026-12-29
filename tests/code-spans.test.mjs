// The read-only view's colouring: its boxes a line are bounded, its text never changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightLine, highlightYamlLine } from '../js/code-view.js';

const plain = (h) => h.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const boxes = (h) => (h.match(/<span/g) || []).length;

test('a line of many tokens: at most some 300 boxes, every character kept', () => {
  for (const line of ['{"k":['.repeat(250), ']}'.repeat(700), '1,'.repeat(700), '"a<&>b": 1, '.repeat(120), '[{"a":true,"b":null},'.repeat(70)]) {
    const h = highlightLine(line);
    assert.equal(plain(h), line);
    assert.ok(boxes(h) <= 300, `${boxes(h)} boxes for ${line.slice(0, 20)}`);
  }
});

test('a YAML line of many tokens too', () => {
  for (const line of ['a: ' + '['.repeat(700) + ']'.repeat(700), 'a: [' + '1, '.repeat(450) + '1]', '{k: '.repeat(300) + '1' + '}'.repeat(300)]) {
    const h = highlightYamlLine(line);
    assert.equal(plain(h), line);
    assert.ok(boxes(h) <= 300, `${boxes(h)} boxes for ${line.slice(0, 20)}`);
  }
});

test('an ordinary line is coloured to its end', () => {
  const h = highlightLine('  "a": [1, true, "x"], // n');
  assert.equal(plain(h), '  "a": [1, true, "x"], // n');
  assert.match(h, /tk-key">"a"<\/span>: <span class="tk-punc">\[<\/span><span class="tk-num">1<\/span>/);
  assert.match(h, /<span class="tk-punc">\],<\/span> <span class="tk-com">\/\/ n<\/span>$/);
});
