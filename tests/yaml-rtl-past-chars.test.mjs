// A YAML line past its 1,500 coloured characters: its right-to-left words keep a box each there too, quoted or not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highlightYamlLine, yamlTail } from '../js/code-view.js';

const boxes = (h) => [...h.matchAll(/<span>([^<]*)<\/span>/g)].map((m) => m[1]);

test('the rest of a long YAML line: right-to-left words in a box each', () => {
  highlightYamlLine('a: {k0: 1, ');
  assert.deepEqual(boxes(yamlTail("k1: 2, שלום: 1, 'עולם': 2, \"מים\": 7 ימים}")), ['שלום', "'עולם'", '"מים"', '7 ימים']);
  assert.equal(yamlTail('k1: 2, <b>: 1}'), 'k1: 2, &lt;b&gt;: 1}');
  assert.equal(boxes(yamlTail(Array.from({ length: 100 }, (_, i) => `שלום${i}: 1`).join(', '))).length, 64);
});

test('a comment or a quoted text the coloured part ended in goes on as one text', () => {
  highlightYamlLine('a: {b: 1} # note ');
  assert.deepEqual(boxes(yamlTail('שלום: עולם, מים "אחד" #7')), ['שלום: עולם, מים "אחד" #7']);
  highlightYamlLine("a: {k: 'text ");
  assert.deepEqual(boxes(yamlTail("שלום: עולם, מים', אחד: 1, שתיים: 2}")), ["שלום: עולם, מים'", 'אחד', 'שתיים']);
  highlightYamlLine("a: {k: 'text");
  assert.deepEqual(boxes(yamlTail("', אחד: 1, שתיים: 2}")), ['אחד', 'שתיים']);
  highlightYamlLine('a: text ');
  assert.deepEqual(boxes(yamlTail('"שלום" עולם # מים: אחד')), ['"שלום" עולם', '# מים: אחד']);
  highlightYamlLine('a: text ');
  assert.deepEqual(boxes(yamlTail('# מים: אחד')), ['# מים: אחד']);
  highlightYamlLine('a: {שלום');
  assert.deepEqual(boxes(yamlTail(': 1, עולם: 2}')), ['עולם']);
});

test('a paragraph outside brackets stays one: its commas part nothing', () => {
  highlightYamlLine('a: text');
  assert.deepEqual(boxes(yamlTail('שלום, עולם, מים')), ['שלום, עולם, מים']);
});
