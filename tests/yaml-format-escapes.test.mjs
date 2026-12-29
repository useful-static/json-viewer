// Format of a YAML text that holds, as an escape, a character YAML may not hold itself: it was refused, our own export's too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, formatYaml, jsonToYaml, yamlDocument } from '../js/yaml.js';
import { parse } from '../js/json-parse.js';

test('Format keeps an escaped DEL, C1 control, BOM and U+FFFE/F as escapes', async () => {
  const Y = await loadYaml();
  for (const c of ['\u007f', '\u0080', '\u009f', '\ufeff', '\ufffe', '\uffff', '\u0085', '\u2028']) {
    const json = JSON.stringify({ v: `x${c}`, [c]: [c, 'plain'] }), y = jsonToYaml(parse(json).root), out = formatYaml(Y, y);
    assert.deepEqual(JSON.parse(yamlDocument(Y, out, 1e6).text), JSON.parse(json));
    assert.equal(formatYaml(Y, out), out);
  }
});
