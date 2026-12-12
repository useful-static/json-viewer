// js/yaml-fast.js: on every text it takes, the library path's answer exactly
// (yamlDocument with { fast: false }); generated documents, and the same
// documents with random typing, side by side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadYaml, yamlDocument } from '../js/yaml.js';
import { fastYaml } from '../js/yaml-fast.js';

const Y = await loadYaml();

// (clean: only forms it reads, so most documents and many typings are its own)
export function fastFuzz({ seed: seed0 = 3, docs = 300, mutations = 30, minSpan = 64, clean = false } = {}) {
  let seed = seed0;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 15) % n; };
  const pick = (a) => a[rnd(a.length)];
  const SCALARS = ['1', '-1', '0', '-0', '007', '+5', '12345678901234567890', '1.10', '-2.5e3', '1e5', '1e999', '1.', '.5', '0x1F', '0o7', '.inf', '-.inf', '.nan',
    'true', 'True', 'TRUE', 'false', 'yes', 'no', '~', 'null', 'Null', 'abc', 'a b  c', 'a:b', 'http://x.io/p?q=1', 'a#b', 'x # c', '-x', '-', '2024-01-01', '10:30',
    '"q"', '"a\\"b\\\\c\\n"', '"\\u00e9\\t"', '"\\x41"', '""', "'it''s'", "''", "'a\"b'", '[a, -1, "x"]', '[]', '{}', '{a: 1, "b": [c, d]}', '[a, [b, {c: d}]]', '[a,b]', '[ a , b ]',
    '[a, ]', '{a}', '|', '>', '&a x', '*a', '!t x', '? x', '@x', 'a: b', 'é ü', 'a, b', 'a[0]', '{a: }', '"unclosed', "'x' y"];
  const CLEAN = ['1', '-1', '0', '-0', '007', '+5', '12345678901234567890', '1.10', '-2.5e3', '1e5', 'true', 'False', '~', 'null', 'abc', 'a b  c', 'a:b', 'a#b', 'x # c', '-x',
    '"q"', '"a\\"b\\\\c\\n"', '"\\u00e9\\t"', '""', "'it''s'", "''", '[a, -1, "x"]', '[]', '{}', '{a: 1, "b": [c, d]}', '[a, [b, {c: d}]]', '[ a , b ]', 'é ü', 'a, b', 'a[0]'];
  const KEYS = ['k', 'key one', '"q k"', "'s k'", '1', '01', 'true', 'null', '~', '1.5', 'a-b', '-k', 'k[0]', '"a:b"', 'x#y', 'é'];
  let kid = 0;
  const key = () => (rnd(3) ? `k${kid++}` : pick(KEYS));
  const scalar = () => pick(clean ? CLEAN : SCALARS) + (rnd(8) ? '' : pick(['  # c', ' #c', '   ']));
  const blank = (sp) => (rnd(8) ? '' : pick(['\n', `${sp}# note\n`, '# col0\n', `${sp}    # deep\n`]));
  const block = (ind, d) => {
    const sp = ' '.repeat(ind), n = 1 + rnd(4), out = [], map = rnd(2) === 0, step = pick([2, 2, 2, 4, 1]);
    for (let m = 0; m < n; m++) {
      out.push(blank(sp));
      const head = map ? `${sp}${key()}:` : `${sp}-${pick([' ', ' ', '   '])}`.trimEnd();
      const r = d > 0 ? rnd(7) : 6;
      if (r < 2) out.push(`${head}\n${block(ind + step, d - 1)}`);
      else if (r === 2 && !map) { const b = block(0, d - 1).replace(/^\n+/, ''); out.push(`${head} ${b.replace(/\n(?=.)/g, '\n' + sp + '  ')}`); }
      else if (r === 3 && map) out.push(`${head}\n${block(ind, d - 1).replace(/^(\s*)[^-\s]/, (m0) => m0)}`);
      else if (r === 4) out.push(`${head}${pick(['', ' ', '  # e'])}\n`);
      else out.push(`${head} ${scalar()}\n`);
    }
    return out.join('');
  };
  const t = { docs: 0, fast: 0, mutated: 0, mutatedFast: 0 };
  const check = (text, where) => {
    const f = fastYaml(text, Infinity, { minSpan });
    if (!f) return false;
    const want = yamlDocument(Y, text, Infinity, { minSpan, fast: false });
    assert.deepEqual(f, want, `${where}: ${JSON.stringify(text)}`);
    return true;
  };
  const CH = [' ', '\n', ':', '-', '#', '"', "'", '[', ']', '{', '}', ',', '\\', 'a', '1', '.', '&', '*', '!', '|', '?', '~', '  ', ': ', '- ', '\n  '];
  for (let i = 0; i < docs; i++) {
    let text = (rnd(4) ? '' : '# head\n') + block(rnd(4) ? 0 : 2, 3);
    t.docs++;
    if (check(text, `seed ${seed0} doc ${i}`)) t.fast++;
    // (one or two typings of the document, each from it as generated)
    const base = text;
    for (let m = 0; m < mutations; m++) {
      text = base;
      for (let r = 1 + rnd(2); r > 0; r--) {
        const at = rnd(text.length + 1), op = rnd(3);
        text = op === 0 ? text.slice(0, at) + pick(CH) + text.slice(at) : op === 1 ? text.slice(0, at) + text.slice(at + 1 + rnd(3)) : text.slice(0, at) + pick(CH) + text.slice(at + 1);
      }
      t.mutated++;
      if (check(text, `seed ${seed0} doc ${i} mutation ${m}`)) t.mutatedFast++;
    }
  }
  return t;
}

test('fastYaml: a text it takes converts exactly as the library path does', () => {
  const t = fastFuzz({ seed: 3 });
  assert.ok(t.fast > t.docs * 0.15 && t.mutatedFast > 100, JSON.stringify(t));
});

test('fastYaml: the common shapes are its own', () => {
  for (const text of ['a: 1\nb:\n  - x\n  - y: [1, "z"]\n    w: {p: q}\n', '- id: 1\n  name: "u 1"\n  tags: [a, b]\n- id: 2\n', 'k:\n- a\n- b\nj: ~\n']) {
    const f = fastYaml(text);
    assert.ok(f, text);
    assert.deepEqual(f, yamlDocument(Y, text, Infinity, { fast: false }));
  }
  for (const text of ['a: &x 1\nb: *x\n', 'a: |\n  t\n', '---\na: 1\n', 'a: 1\na: 2\n', 'a: b\n  c\n', 'a:\tb\n', 'x: .inf\n', 'x\n']) assert.equal(fastYaml(text), null, text);
});

test('fastYaml: a collection spanning exactly minSpan keeps its entries, as the library path', () => {
  const text = 'a:\n  b: 1\n  c: [x, y]\nd:\n  - 1\n  - e: 2\n    f: 3\n';
  for (const [from, to] of [[text.indexOf('b:'), text.indexOf(']') + 1], [text.indexOf('- 1'), text.lastIndexOf('3') + 1], [text.indexOf('e:'), text.lastIndexOf('3') + 1]]) {
    for (const minSpan of [to - from - 1, to - from, to - from + 1]) {
      const f = fastYaml(text, Infinity, { minSpan });
      assert.ok(f);
      assert.deepEqual(f, yamlDocument(Y, text, Infinity, { minSpan, fast: false }), `minSpan ${minSpan}`);
    }
  }
});
