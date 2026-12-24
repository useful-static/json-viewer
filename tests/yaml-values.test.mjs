// YAML values with no JSON type of their own, and what the library cannot
// convert (js/yaml.js): said, the same in every time zone
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlDocument } from '../js/yaml.js';

const Y = await loadYaml();

test('a 1.1 timestamp is its text as written, and !!binary its base64', () => {
  const r = yamlDocument(Y, '%YAML 1.1\n---\nday: 2001-12-14\nat: 2001-12-14t21:59:43.10-05:00\nb: !!binary |\n  aGVs\n  bG8=\n');
  assert.deepEqual(JSON.parse(r.text), { day: '2001-12-14', at: '2001-12-14t21:59:43.10-05:00', b: 'aGVsbG8=' });
});

test('collections nested past the library\'s stack: said, not a RangeError', () => {
  assert.throws(() => yamlDocument(Y, 'a: ' + '['.repeat(20000) + ']'.repeat(20000) + '\n'), /^Error: YAML: nested too deeply to convert \(deeper than \d+ levels\)$/);
});

test('a 1.1 timestamp as a key is its text as written too', () => {
  const r = yamlDocument(Y, '%YAML 1.1\n---\n2001-12-14: day\n? !!binary aGVsbG8=\n: b\n');
  assert.deepEqual(JSON.parse(r.text), { '2001-12-14': 'day', 'aGVsbG8=': 'b' });
});
