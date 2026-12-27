// A YAML key that is a number and gets another name in JSON (js/compact-query.js numberKeyNote)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlDocument } from '../js/yaml.js';
import { parseCompact } from '../js/json-compact.js';
import { numberKeyNote } from '../js/compact-query.js';

const Y = await loadYaml();
const note = (t) => { const y = yamlDocument(Y, t), c = parseCompact(y.text).compact ?? parseCompact(y.text); c.src = y.src; return numberKeyNote(c, t); };
test('numberKeyNote: a name that is not the text written is said, at its place', () => {
  const n = note('python:\n  3.9: old\n  3.10: new\n  1.0: x\n');
  assert.match(n.message, /^the key 3\.10 is a number in YAML, so its name is "3\.1", and 1 more like it/); assert.equal(n.line, 3); assert.equal(n.col, 3); assert.equal(n.severity, 'warning');
  for (const [t, was, name] of [['01234: a', '01234', '1234'], ['0x1F: a', '0x1F', '31'], ['{1.0: a}', '1.0', '1'], ['? 1.50\n: a', '1.50', '1.5'], ['+5: a', '+5', '5']]) { const r = note(t); assert.ok(r, t); assert.ok(r.message.startsWith(`the key ${was} is a number in YAML, so its name is "${name}"`), r.message); }
});
test('numberKeyNote: every other key is silent', () => {
  for (const t of ['80: a\n443: b', '"3.10": a', "'1.0': a", '!!str 3.10: a', '3.9: a', '1.2.3: a', '5 label: a', '5 label\nb: 1', '2026-12-27: a', '-1: a', '- 3.10\n- 1.0', 'a: 3.10', '-0.5: x', '12:30: x', '1.0 (beta): x']) assert.equal(note(t), null, t);
});

test('numberKeyNote: an alias under a number key', () => { assert.equal(note('web: &web\n  80: a\n  443: b\n2: *web\n'), null); assert.match(note('web: &web\n  80: a\n1.50: *web\n').message, /^the key 1\.50 .*"1\.5" —/); });
