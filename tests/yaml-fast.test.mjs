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
    '[a, ]', '{a}', '|', '>', '&a x', '*a', '!t x', '? x', '@x', 'a: b', 'é ü', 'a, b', 'a[0]', '{a: }', '"unclosed', "'x' y",
    ':16:8', ':x', '?x', ': x', '[:x, ?y]', '+1.5', '1E5', '-.5', '"\\U0001F41B"', '"\\e\\a\\N\\_\\L"', '"\\ud800"', '"\\U00110000"', '"\\x4"', '"a\\ b"', 'on', 'Off', 'y', 'N', 'YES', '010', '1_000', '1:20', '0b1', '=', 'none', 'yesno', 'a << b', '<<', 'e5', 'E+1', 'e', 'ex', '4208x3120', '12ab', '1.2.3', '2001-12-14 21:59:43.10 -5', '2001-12-14t21:59:43Z', '1:2:3', '0b1_0', '.', '+', '1__0', '0x_1',
    '[\n  x,\n  y,\n]', '[ # c\n  a, # d\n  b\n  ]', '{\n  a: 1,\n  b: [c,\n    d]\n}', '[a\n  b]', '[\na]', '{a:\n  1}', '{a: # c\n  1}', '[\n\n  a]', '[a,\n# c\n  b]', '[[a,\n]\n]'];
  const CLEAN = ['1', '-1', '0', '-0', '007', '+5', '12345678901234567890', '1.10', '-2.5e3', '1e5', 'true', 'False', '~', 'null', 'abc', 'a b  c', 'a:b', 'a#b', 'x # c', '-x',
    '"q"', '"a\\"b\\\\c\\n"', '"\\u00e9\\t"', '""', "'it''s'", "''", '[a, -1, "x"]', '[]', '{}', '{a: 1, "b": [c, d]}', '[a, [b, {c: d}]]', '[ a , b ]', 'é ü', 'a, b', 'a[0]', ':16:8', '0x1F', '.5', '"\\U0001F41B"', '[\n  x,\n  y,\n]', '{\n  a: 1,\n  b: [c,\n    d]\n}'];
  const KEYS = ['k', 'key one', '"q k"', "'s k'", '1', '01', 'true', 'null', '~', '1.5', 'a-b', '-k', 'k[0]', '"a:b"', 'x#y', 'é', 'a, b', 'x[1], y', 'a{b}', '0x1F', '.5', ':k', '?k', 'a]', 'yes', 'on', 'n', '010', '<<', '"<<"', '<<x'];
  let kid = 0;
  const key = () => (rnd(3) ? `k${kid++}` : pick(KEYS));
  // (anchors a0-a2 on some values, aliases to them as others; some aliases
  // come before their anchor, some name none)
  const ANCHORED = ['*a0', '*a1', '*a2', '*a9', '[&a2 x, *a2]', '{p: *a0}', '&a1 [1, {q: 2}]'];
  const scalar = () => (rnd(10) ? '' : pick(['&a0 ', '&a1 ', '&a2 ', '&a0  '])) + (rnd(12) ? pick(clean ? CLEAN : SCALARS) : pick(ANCHORED)) + (rnd(8) ? '' : pick(['  # c', ' #c', '   ']));
  // a block scalar's header and lines (deeper than sp by step, some more, some empty)
  const LINES = ['text', 'a b', '# not a comment', '- not an item', 'k: v', '"q"', '  more', '    more2', '', '', ' ', 'x  ', '---', '|'];
  const blockScalar = (sp, step) => {
    const HEADS = ['|', '>', '|-', '>-', '|+', '>+', '| # c', '>  #c', '|2', '|x'], head = pick(clean ? HEADS.slice(0, 8) : HEADS);
    const n = rnd(5), ls = [];
    for (let i = 0; i < n || !ls.length; i++) {
      const l = pick(clean ? LINES.slice(0, 10) : LINES);
      ls.push(l === '' ? pick(['', '', ' ', sp]) : l === ' ' ? sp + ' '.repeat(step + rnd(3)) : sp + ' '.repeat(step) + l);
    }
    return `${head}\n${ls.join('\n')}\n${rnd(4) ? '' : pick(['\n', '\n\n', `${sp}# after\n`])}`;
  };
  const blank = (sp) => (rnd(8) ? '' : pick(['\n', `${sp}# note\n`, '# col0\n', `${sp}    # deep\n`]));
  const block = (ind, d) => {
    const sp = ' '.repeat(ind), n = 1 + rnd(4), out = [], map = rnd(2) === 0, step = pick([2, 2, 2, 4, 1]);
    for (let m = 0; m < n; m++) {
      out.push(blank(sp));
      const head = map ? `${sp}${key()}:` : `${sp}-${pick([' ', ' ', '   '])}`.trimEnd();
      const r = d > 0 ? rnd(7) : 5 + rnd(2);
      if (r < 2) out.push(`${head}${rnd(6) ? '' : pick([' &a0', ' &a1', ' &a2 # c'])}\n${block(ind + step, d - 1)}`);
      else if (r === 2 && !map) { const b = block(0, d - 1).replace(/^\n+/, ''); out.push(`${head} ${b.replace(/\n(?=.)/g, '\n' + sp + '  ')}`); }
      else if (r === 3 && map) out.push(`${head}\n${block(ind, d - 1).replace(/^(\s*)[^-\s]/, (m0) => m0)}`);
      else if (r === 4 && rnd(2)) out.push(`${head}${pick(['', ' ', '  # e'])}\n`);
      else if (r === 4) out.push(`${head}\n${sp}${' '.repeat(pick([1, 2, step]))}${rnd(3) ? scalar() : blockScalar(sp + ' '.repeat(step), 2).trimEnd()}\n`); // (a value on the next line)
      else if (r === 5 && rnd(2)) out.push(`${head} ${blockScalar(sp, map ? step : 2)}`);
      else if (r === 5) out.push(`${head} ${scalar()}\n${sp}${' '.repeat(1 + rnd(3))}${pick(clean ? ['more words', 'x', '-y', 'a:b', '1'] : ['more words', 'x', '-y', '- z', 'a: b', 'a:b', 'c # d', '#e', '1', 'yes', '[x]', '"q"'])}\n${rnd(3) ? '' : `\n${sp}  last`}\n`);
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
  const CH = [' ', '\n', ':', '-', '#', '"', "'", '[', ']', '{', '}', ',', '\\', 'a', '1', '.', '&', '*', '!', '|', '?', '~', '  ', ': ', '- ', '\n  ', '---', '\n---\n', '|', '>', '|-', '+', '%', 'y', 'on', '...', '\n...\n'];
  for (let i = 0; i < docs; i++) {
    // (one document, or several between "---" lines, some empty)
    const MARKS = ['---\n', '---\n', '--- # c\n', '--- \n', '---\n\n', '---'];
    // (a "%YAML" directive: 1.1 reads some plain scalars otherwise)
    const DIRS = ['%YAML 1.1\n---\n', '%YAML 1.1\n---\n', '%YAML 1.2\n---\n', '%YAML 1.1 # c\n# x\n---\n', '%YAML 1.1\n', '%TAG ! x\n---\n'];
    // (or a flow collection as the root)
    const FLOWROOTS = ['{\n  "a": 1, # c\n  "b": [2,\n    3]\n}\n', '[1, 2]\n', '{a: 1}\n# c\n', '[\n]\n', '{a: 1}\nb: 2\n'];
    let text = !rnd(25) ? pick(FLOWROOTS) : (rnd(4) ? '' : '# head\n') + (rnd(6) ? (rnd(4) ? '' : pick(MARKS)) : pick(clean ? DIRS.slice(0, 4) : DIRS)) + block(rnd(4) ? 0 : 2, 3);
    for (let d = rnd(3) ? 0 : 1 + rnd(3); d > 0; d--) text += pick(MARKS).replace(/^---$/, '---\n') + (rnd(5) || clean ? block(0, 2) : rnd(2) ? '' : '# only\n');
    // (a "..." document end, sometimes with more after it)
    if (!rnd(5)) text += pick(['...\n', '...', '... # c\n', '...\n# c\n\n', '...\n---\nz: 1\n', '...\nz: 1\n', '...x\n']);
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
  const t = fastFuzz({ seed: 3 }), c = fastFuzz({ seed: 4, docs: 150, clean: true });
  // (c: 29 of 150 -- a %YAML 1.1 text with a "<<" goes to the library, which
  // merges it, and a 1.2 one with a "<<" key, which says how to merge it)
  assert.ok(t.fast > t.docs * 0.05 && t.mutatedFast > 100 && c.fast >= c.docs * 0.18, JSON.stringify([t, c]));
});

test('fastYaml: the common shapes are its own', () => {
  for (const text of ['a: 1\nb:\n  - x\n  - y: [1, "z"]\n    w: {p: q}\n', '- id: 1\n  name: "u 1"\n  tags: [a, b]\n- id: 2\n', 'k:\n- a\n- b\nj: ~\n',
    'a: |\n  t\n', 'run: |-\n  make\n\n  make test\nnote: >\n  folded\n  text\n', '---\na: 1\n', 'kind: A\n---\nkind: B\nspec:\n  x: 1\n---\n', 'a: b\n  c\n', 'paths: [\n    a,\n    b,\n  ]\n', '%YAML 1.1\n---\nr: 4208x3120\nok: yes\n...\n']) {
    const f = fastYaml(text);
    assert.ok(f, text);
    assert.deepEqual(f, yamlDocument(Y, text, Infinity, { fast: false }));
  }
  for (const text of ['base: &b\n  image: x\njob:\n  <<: *b\n  script: [make]\n', 'a: &x 1\nb: *nope\n', 'a: |2\n   t\n', '--- a: 1\n', '...\n', 'a: 1\na: 2\n', 'a: b\n  c: d\n', 'a:\tb\n', 'x: .inf\n', 'x\n']) assert.equal(fastYaml(text), null, text);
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

test('fastYaml: edge texts, as the library path (or the library\'s)', () => {
  const texts = ['a: "\\ud800"\n', 'a: "\\U0001F41B \\x41 \\e"\n', 'a: 0x1FFFFFFFFFFFFFFFFF\nb: 0o777777777777777777777\n', 'c:\n  <<: {d: 2}\n  e: 3\n',
    '%YAML 1.1\n---\na: e5\n', '%YAML 1.1\n---\na: -0\n', '%YAML 1.1\n---\nc: on\nd: 4208x3120\ne: 1_0\n', '%YAML 1.1\n---\nc:\n  <<: {d: 2}\n  e: 3\n', '%YAML 1.1\n---\na: yes\n---\nb: yes\n', 'a: [[x,\n]\n]\n', 'a: [[x,\n  ]\n]\n',
    'a: [x, , y]\n', 'a: [x,\n  y,\n]\nb: 1\n', 'a: b  \n  c  \n\n  d\n', 'a: b  \n  c  \n', '- a\n  b\n- c\n', 'k:\n  a: b\n    c # x\n', 'a: b\n  # c\n  d\n', 'a: :16:8\n', '...\n', 'a: 1\n...\n# end\n', 'a: &x 1\nb: &y *x\n', 'a: &x &y 1\n', 'a: [&x 1, &y *x]\n', 'a: [&x\n  , 1]\n', 'a: [&x , 1]\n', 'a: [&x\n  1]\n', 'a: [x, \n  , y]\n', 'a: &x\n  - p: 1\n    q: [2]\n  - 3\nb: *x\nc:\n  - *x\n', 'a: &x 1\nb: &x\n  c: *x\n', 'a: &x 1\n---\nb: *x\n', '- &x a: 1\n', '- &x a: 1\n- *x\n', 'a:\n#c\n    yes\nk: 1\n'];
  // (large maps: their keys in a set past 32)
  const big = (n, dup) => Array.from({ length: n }, (_, i) => `k${i}: ${i}\n`).join('') + (dup >= 0 ? `k${dup}: x\n` : '');
  texts.push(big(40, -1), big(40, 3), big(40, 36), big(33, 32), `a:\n${big(50, 45).replace(/^/gm, '  ')}`);
  for (const text of texts) {
    const f = fastYaml(text, Infinity, { minSpan: 0 });
    if (f) assert.deepEqual(f, yamlDocument(Y, text, Infinity, { minSpan: 0, fast: false }), text);
  }
});
