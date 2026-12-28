// Texts that are valid YAML or split like a table and are neither; tables with the other separator; odd indentation
import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffYaml, yamlDocument, loadYaml } from '../js/yaml.js';
import { parseCompact } from '../js/json-compact.js';
import { csvToJson, sniffDelimiter } from '../js/csv-import.js';
import { jsonAround } from '../js/json-around.js';
import { oddIndentNote } from '../js/compact-query.js';

test('code, logs and members without their braces are no YAML; YAML like them is', () => {
  for (const t of ['a: 1,\nb: 2,', 'def f(x):\n    return x', 'color: red;\nmargin: 0;', '2024-01-05 10:00:00 INFO start: ok\n2024-01-05 10:00:01 INFO stop: ok', 'TypeError: x is null\n    at f (a.js:1:2)']) assert.equal(sniffYaml(t), false, t);
  for (const t of ['greeting: Hello,\nname: Bob', 'a: 1\nb: 2', 'path: /a;\nb: 2', '2024-01-05: start\n2024-01-06: stop', 'with:\n  name: x', 'class: a\nid: b', 'if: a == b\nrun: |\n  x = 1', '{{- if .Values.x }}\napiVersion: v1\nkind: X\n{{- end }}']) assert.equal(sniffYaml(t), true, t);
});
test('YAML whose lines end in ; or a flow map over lines stays YAML', () => {
  for (const t of ['up: CREATE TABLE a (id int);\ndown: DROP TABLE a;', 'limits: {cpu: 1,\n  mem: 2}', '2024-01-05 10:00:00 UTC: start\n2024-01-06 11:00:00 UTC: stop', 'Error:\n  at startup: exit']) assert.equal(sniffYaml(t), true, t);
  assert.equal(sniffDelimiter('Import ID;Name;\nImport 1;Ann;\nImport 2;Bob;'), ';');
});
test('no text is looked at for long: the same piece many times, each line end', () => {
  const heads = ['{{- define "a" -}}', '{{ a }}', 'def f(a):', 'class A(b):', 'if x:', 'try:', 'Error: x', 'a: 1,', 'color: red;', '2024-01-05 10:00:00 x', 'a: {', '1,5;2,5', 'Name, Vorname;Alter', 'select 1;', 'web-1  | {"a":1}', 'data: {"a":1}', "curl http://127.0.0.1/ -d '{", "a = '{"];
  const pieces = ['{{ x }}', '# c', ' ', '\t', '\\', "'", '"', '(', '[', 'a.', 'a ', 'a: b', '1,', ';', '.', 'at a', '{{', '}}', "\\'"];
  for (const nl of ['\n', '\r\n', '']) for (const h of heads) for (const p of pieces) { const t = h + (nl || ' ') + (p + nl).repeat(nl ? 400 : 4000), t0 = performance.now(); sniffYaml(t); sniffDelimiter(t); jsonAround(t); const ms = performance.now() - t0; assert.ok(ms < 1500, `${JSON.stringify([h, p, nl])}: ${ms} ms`); }
});
test('decimal commas between semicolons, "Name, Vorname": the semicolon', () => {
  assert.equal(sniffDelimiter('1,5;2,5\n3,5;4,5'), ';'); assert.equal(sniffDelimiter('Name, Vorname;Alter\nMüller, Hans;44'), ';');
  assert.equal(sniffDelimiter('a,b;c,d\n1,2;3,4'), ','); assert.equal(sniffDelimiter('a,b\n1,2'), ',');
  assert.equal(csvToJson('a,b\n"x\\"y",2').pastQuote, 1); assert.ok(!csvToJson('a,b\n"x""y",2').pastQuote);
});
test('a line indented by a no-break space is told, soon in a long text', async () => {
  const Y = await loadYaml(), note = (t) => { const y = yamlDocument(Y, t), c = parseCompact(y.text).compact ?? parseCompact(y.text); c.src = y.src; return oddIndentNote(c, t); };
  const n = note('a:\n\u00a0\u00a0b: 1\n'); assert.equal(n.line, 2); assert.match(n.message, /no-break space/);
  assert.equal(note('a: |\n  x\n  \u00a0y\nb: "\u00a0z"\n'), null);
  const src = 'a:\n' + Array.from({ length: 40000 }, (_, i) => `\u00a0\u00a0k${i}: some value here`).join('\n') + '\n', c = { len: 40000, src: { key: Array.from({ length: 40000 }, () => 0), start: null } };
  let at = 3; for (let i = 0; i < 40000; i++) { c.src.key[i] = at; at = src.indexOf('\n', at) + 1; }
  const t0 = performance.now(), m = oddIndentNote(c, src); assert.match(m.message, /39,999 more/); assert.ok(performance.now() - t0 < 1000, 'took ' + (performance.now() - t0));
});
