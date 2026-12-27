// The caret through a YAML Format that changes more than white space
import test from 'node:test';
import assert from 'node:assert/strict';
import { mapCaret } from '../js/caret-map.js';
import { loadYaml, formatYaml } from '../js/yaml.js';
const Y = await loadYaml();

test('mapCaret: past a block scalar header or an anchor a YAML Format writes otherwise', () => {
  for (const t of ['run: |+\n    make\n\n\n\nlist:\n    - one\n    - two\nlast: here\n', 'a: |2\n  text\nb:\n    - x\nlast: here\n', 'x-base: &base  # shared by all of them\n    a: 1\nlast: here\n']) {
    const f = formatYaml(Y, t), p = t.indexOf('here');
    assert.notEqual(f.replace(/\s/g, ''), t.replace(/\s/g, '') + '?');
    assert.equal(mapCaret(t.slice(0, p + 6), f, p), f.indexOf('here'), JSON.stringify(f));
  }
});
