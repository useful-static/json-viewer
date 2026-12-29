// a quote typed at several carets goes over the one next to each only where that one ends a string (editor.js closesHere)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closesHere } from '../js/editor.js';
import { EditorState, syntaxTree, json, yaml } from '../vendor/codemirror.mjs';

const at = (lang, marked) => {
  const head = marked.indexOf('¦'), doc = marked.replace('¦', ''), st = EditorState.create({ doc, extensions: [lang()] });
  return closesHere(syntaxTree(st), head, st.sliceDoc.bind(st));
};
test('the end of a string: typed over', () => {
  for (const t of ['["a¦"]', '{"a¦": 1}', '["¦"]', '["a\\\\¦"]']) assert.equal(at(json, t), true, t);
  for (const t of ['a: "x¦"\n', "a: 'x¦'\n", '"k¦": 1\n', "- '¦'\n"]) assert.equal(at(yaml, t), true, t);
});
test('a quote that ends none: typed in', () => {
  for (const t of ['["it¦\'s"]', '[¦"a"]']) assert.equal(at(json, t), false, t);
  for (const t of ["a: don¦'t\n", 'a: 5¦" pipe\n', 'a: |\n  say ¦"hi"\n', "a: 'it¦''s'\n", '¦"k": 1\n']) assert.equal(at(yaml, t), false, t);
});
