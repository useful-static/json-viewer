// terraform plan's words are no YAML
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffYaml, readsLike } from '../js/yaml.js';

const PLAN = 'Terraform will perform the following actions:\n\n  # a_b.c will be created\n  + resource "a_b" "c" {\n      + id = (known after apply)\n    }\n\nPlan: 1 to add, 0 to change, 0 to destroy.\n';
test('a plan is said, not opened as YAML', () => {
  for (const t of [PLAN, PLAN.replace('Terraform', 'OpenTofu'), `Terraform used the selected providers to generate the following execution\nplan. Resource actions are indicated with the following symbols:\n  + create\n\n${PLAN}`, `a_b.c: Refreshing state... [id=x]\n\n${PLAN}`]) {
    assert.equal(sniffYaml(t), false, t); assert.equal(readsLike(t), 'Terraform’s plan', t);
  }
});
test('YAML that speaks of it is YAML', () => {
  for (const t of ['tool: Terraform\nnote: |\n  Terraform will perform the following actions:\n  x\n', 'Terraform:\n  version: 1\nname: x\n']) assert.equal(sniffYaml(t), true, t);
});
