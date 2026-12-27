// An indented piece of YAML under a comment (js/yaml.js looksLikeYaml)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { looksLikeYaml } from '../js/yaml.js';

test('looksLikeYaml: an indented piece whose first line is a comment', () => {
  for (const s of ['  # the port\n  port: 80\n', '    # a\n\n    # b\n    "x": 1\n    y: 2\n']) assert.equal(looksLikeYaml(s), true, s);
  for (const s of ['  # c\n  {"a": 1}\n', '# c\n["a: b"]\n', '  # c\n  x = 1\n', '# only\n']) assert.equal(looksLikeYaml(s), false, s);
});

test('looksLikeYaml: 2 MB of comments', () => { assert.equal(looksLikeYaml('# a b c\n\n'.repeat(220000)), false); assert.equal(looksLikeYaml('# a b c\n\n'.repeat(220000) + 'a: 1\n'), true); });
