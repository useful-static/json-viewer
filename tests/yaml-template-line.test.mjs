// YAML: a template's line of its own is one problem, said as what it is
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlDocument } from '../js/yaml.js';

const Y = await loadYaml(), errs = (t) => yamlDocument(Y, t).errors.map((e) => [e.line, e.col, /on a line of its own/.test(e.message)]);
test('Helm and Jinja lines: one problem each, at the line', () => {
  assert.deepEqual(errs('kind: X\n{{- if .Values.on }}\nspec: 1\n{{- end }}\n'), [[2, 1, true], [4, 1, true]]);
  assert.deepEqual(errs('a: 1\r\n{% if x %}\r\nb: 2\r\n{% endif %}\r\n'), [[2, 1, true], [4, 1, true]]);
  assert.deepEqual(errs('m:\n  l:\n    {{- include "x" . | nindent 4 }}\nb: 2\n'), [[3, 5, true]]);
  assert.deepEqual(errs('a: 1\n{{/* a note */}}\n{{if .x}}\nb: 2\n{{else}}\nc: 3\n{{end}}\n'), [[2, 1, true], [3, 1, true], [5, 1, true], [7, 1, true]]);
  assert.ok(errs('{{end: 1}: {a: 2}}\n').every((e) => !e[2])); // (a flow map)
});
test('a value and a real flow map keep their own words', () => {
  assert.match(yamlDocument(Y, 'a: {{ .x }}\n').errors[0].message, /put the whole value in quotes/);
  assert.match(yamlDocument(Y, '{{a: 1}: 2}\n').errors[0].message, /map or list as a key|template/);
  assert.equal(yamlDocument(Y, 't: |\n  {{- if x }}\n  a\n  {{- end }}\n').errors.length, 0);
});
