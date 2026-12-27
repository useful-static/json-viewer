// JSON Lines with a line of words among them (js/yaml.js mostlyJsonLines)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mostlyJsonLines, sniffYaml } from '../js/yaml.js';

test('mostlyJsonLines: a line of words first is no YAML; a YAML that holds such lines is', () => {
  for (const t of ['Listening on: 8080\n{"id":1}\n{"id":2}\n{"id":3}', 'start\r\n{"id": 1}\r\n{"id": 2}\r\n\r\n{"id": 3}\r\n']) { assert.equal(mostlyJsonLines(t), true, t); assert.equal(sniffYaml(t), false, t); }
  for (const t of ['log: |\n  {"a":1}\n  {"a":2}\n  {"a":3}\n', '- {"a":1}\n- {"a":2}\n- {"a":3}\n', '---\n{"a": 1}\n---\n{"a": 2}\n---\n{"a": 3}\n', 'a: 1\nb: 2\n']) { assert.equal(mostlyJsonLines(t), false, t); assert.equal(sniffYaml(t), true, t); }
});
