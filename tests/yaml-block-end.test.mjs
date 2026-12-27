// Block scalars whose last line is ended by the text's end, and those with an
// indentation digit: read as YAML 1.2.2 and libyaml read them, on both paths,
// after an edit, in pieces and through Format.
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlDocument, yamlEdit, yamlDocumentInPieces, formatYaml } from '../js/yaml.js';
const Y = await loadYaml();
const read = (t, o) => JSON.parse(yamlDocument(Y, t, Infinity, o).text);

test('YAML block scalar ended by the end of the text: no line break it does not have', () => {
  for (const [t, v] of [
    ['a: |\n  x', 'x'], ['a: >\n  x\n  y', 'x y'], ['a: |+\n  x', 'x'], ['a: >+\n  x', 'x'], ['a: |-\n  x', 'x'], ['a: | # c\n  x', 'x'], ['a: !!str |\n  x', 'x'], ['a: &b |\n  x', 'x'],
    ['a: |\n  x\n', 'x\n'], ['a: |+\n  x\n', 'x\n'], ['a: |\n  x\n  ', 'x\n'], ['a: |\n  x\n ', 'x\n'], ['a: |+\n  x\n  ', 'x\n'], ['a: |+\n  x\n\n  ', 'x\n\n'],
    ['a: |\n  x\n    ', 'x\n  '], ['a: |+\n  ', ''], ['a: |\n  ', ''], ['a: |+\n\n', '\n'], ['a: |\n  x\n# c', 'x\n'], ['a: |\n  x\n...', 'x\n'],
    ['a: |\r\n  x\r\n  y', 'x\ny'], ['a: |\r\n  x\r\n', 'x\n'], ['a: |2\n  x', 'x'],
  ]) for (const fast of [true, false]) assert.deepEqual(read(t, { fast }), { a: v }, JSON.stringify(t));
  assert.deepEqual(read('a: |\n  x\n---\nb: |\n  y'), [{ a: 'x\n' }, { b: 'y' }]);
  assert.deepEqual(read('? |\n  x'), { x: null });
});

test('YAML block scalar with an indentation digit: its last lines of spaces past the indent are text', () => {
  for (const [t, v] of [['|2\n    x\n   \n', '  x\n \n'], ['|2-\n    x\n   \n', '  x\n '], ['>2\n    x\n   \n   \n', '  x\n \n \n'], ['|2\n    x\n   ', '  x\n '], ['|2\n    x\n  \n', '  x\n'], ['|2+\n    x\n   \n\n', '  x\n \n\n'], ['|2\n     \n', '   \n']]) {
    assert.deepEqual(read('a: ' + t), { a: v }, JSON.stringify(t));
    if (t.endsWith('\n')) assert.deepEqual(read(('a: ' + t + 'b: 1\n').replace(/\n/g, '\r\n')), { a: v, b: 1 }, JSON.stringify(t));
  }
});

test('yamlEdit, yamlDocumentInPieces: the end of the text reached and left', () => {
  const t = 'k: 1\nm:\n  a: |\n    x\n    y';
  for (const minSpan of [0, 16384]) for (const [from, to, ins] of [[t.length, t.length, '\n'], [t.length, t.length, 'z'], [t.length - 2, t.length, '']]) for (const base of [t, t + '\n']) {
    const f = Math.min(from, base.length), next = base.slice(0, f) + ins + base.slice(to), full = yamlDocument(Y, next, Infinity, { minSpan });
    const inc = yamlEdit(Y, yamlDocument(Y, base, Infinity, { minSpan }), base, next, f, to);
    assert.ok(inc); assert.equal(inc.text, full.text, JSON.stringify(next)); assert.deepEqual([...inc.src.end], [...full.src.end]);
  }
  const big = Array.from({ length: 40 }, (_, i) => `k${i}: |\n  line ${i}`).join('\n');
  assert.equal(yamlDocumentInPieces(Y, big, 3, { minPiece: 1 }).text, yamlDocument(Y, big).text);
  assert.equal(JSON.parse(yamlDocument(Y, big).text).k39, 'line 39');
});

test('YAML Format: a last block scalar with no line break at its end is written with none', () => {
  for (const t of ['a: |\n  x', 'a: >\n  x\n  y', 'a: |\n  x\n---\nb: |\n  y', '- |\n  x']) assert.equal(formatYaml(Y, t), t);
  for (const t of ['a:   |+\n    x', 'a:  |2\n    x\n   ', 'a:  |2-\n    x\n   \n', 'a:   |\r\n  x']) { const f = formatYaml(Y, t); assert.deepEqual(read(f), read(t)); assert.equal(formatYaml(Y, f), f); }
});

test('YAML Format: a comment on its own line after an empty value stays there, not beside the key above', () => {
  for (const t of ['volumes:\n  data:\n  # kept for the backup job\n  backup:\n', 'a:\n  b:\n  # one\n  # two\n\n  c: 1\n', 'a:\n  b:\n# at the margin\nc: 1\n', 'a:\n  b:\n    c:\n  # mid\nz: 1\n', 'env:\n  # - A=1\nz: 1\n', '- a:\n  # n\n  b:\n- c:\n# m\n- d\n', 'a: # own\n# next\nb: 1\n', 'a:\n  b:\n  # last\n'])
    assert.equal(formatYaml(Y, t), t);
  const f = formatYaml(Y, '- v\n# n1\n-\n# n2\n-\n'); assert.match(f, /# n1\n- ?\n# n2\n- ?\n$/); assert.equal(formatYaml(Y, f), f);
});

test('YAML Format: no comment before a "---" is lost, and a blank line after one stays', () => {
  for (const t of ['kind: A\nspec:\n# replicas: 1\n# paused: true\n---\nkind: B\n', 'kind: A\nspec:\n\n# r\n# p\n---\nkind: B\n', 'a:\n  b:\n  # one\n\nc: {}\n', 'with:\n  # deep\n# next\nc: 1\n'])
    assert.equal(formatYaml(Y, t), t);
  for (const t of ['kind: A\nname: x\n...\n# Source: b.yaml\n---\nkind: B\n', 'a:\n# mine\n...\n# next\n---\nb: 1\n', 'a: 1\n...\n# c\n%YAML 1.2\n---\nb: 1\n']) { const f = formatYaml(Y, t); assert.equal(f.match(/# /g).length, t.match(/# /g).length, f); assert.equal(formatYaml(Y, f), f); }
  for (const t of ['- a\n-\n# r\n---\nb: 1\n', 'a: &x\n# r\n# q\n---\nb: 1\n', '? k\n# r\n# q\n---\nb: 1\n', 'x-base: &base\n  # restart: always\n']) { const f = formatYaml(Y, t); assert.equal(f.match(/# /g).length, t.match(/# /g).length, f); assert.equal(formatYaml(Y, f), f); }
});
