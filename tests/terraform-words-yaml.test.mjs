// a YAML document whose key is terraform's own sentence is YAML
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffYaml, readsLike } from '../js/yaml.js';

test('a key of terraform’s words over a list is YAML, a plan is not', () => {
  for (const t of ['Terraform will perform the following actions:\n  - create: a\n  - destroy: b\n', 'Terraform used the selected providers to make this: 1\nx: 2\n']) assert.equal(sniffYaml(t), true, t);
  for (const nl of ['\n', '\r\n']) assert.equal(readsLike(['Terraform will perform the following actions:', '', '  # a_b.c will be created', '  + resource "a_b" "c" {', '    }', ''].join(nl)), 'Terraform’s plan');
});
