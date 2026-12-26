// YAML (js/yaml.js): a YAML text converts to JSON text with each value's
// place in the YAML, the JSON tree out becomes YAML, numbers exact both ways,
// and what JSON cannot hold is a listed error at its line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sniffYaml, loadYaml, yamlDocument, yamlDocumentInPieces, yamlEdit, formatYaml, jsonToYaml, looksLikeYaml, isYamlName } from '../js/yaml.js';
import { parse } from '../js/json-parse.js';
import { parseCompact, editCompact as editCompact0, settle } from '../js/json-compact.js';
// (an edited tree may hold its offset shift -- json-compact settle; these
// tests read its arrays whole, so each edit's tree is settled)
const editCompact = (...a) => { const r = editCompact0(...a); if (r && typeof r === 'object') settle(r); return r; };
import { view, atOffsetC, descC, locateC } from '../js/compact-query.js';
import { fixtures, scalars, generatedDoc } from './sample-docs.mjs';

const Y = await loadYaml();
const toJson = (y) => yamlDocument(Y, y).text;
const errorsOf = (y) => yamlDocument(Y, y).errors.map((e) => `${e.line}: ${e.message}`);

test('YAML in: maps, lists, scalars, anchors, as pretty JSON', () => {
  const y = [
    '# a comment', 'name: json.place', 'port: 8080', 'on: yes', 'none:', 'tilde: ~',
    'list:', '  - a', '  - {x: 1, y: [true, null]}', '  - - 1', '    - 2',
    'anchor: &a {k: v}', 'again: *a', '"quoted: key": "line\\nbreak"', 'block: |', '  two', '  lines', '',
  ].join('\n');
  assert.deepEqual(JSON.parse(toJson(y)), {
    name: 'json.place', port: 8080, on: 'yes', none: null, tilde: null,
    list: ['a', { x: 1, y: [true, null] }, [1, 2]],
    anchor: { k: 'v' }, again: { k: 'v' }, 'quoted: key': 'line\nbreak', block: 'two\nlines\n',
  });
  assert.equal(toJson('a: 1'), '{\n  "a": 1\n}\n');
  assert.equal(toJson('[]'), '[]\n');
  assert.equal(toJson('plain'), '"plain"\n');
});

test('YAML in: numbers exact -- as written when JSON spells them so, else no rounding', () => {
  // (a YAML-only spelling past 2^53 is read without rounding: BigInt)
  assert.match(toJson('h: 0x1FFFFFFFFFFFFFFF\np: +9007199254740993'), /"h": 2305843009213693951,\n  "p": 9007199254740993\n/);
  const j = toJson('big: 9001111111140993123\nneg: -12345678901234567890\nratio: 1.10\nexp: 1.5e+300\nhex: 0x1F\noct: 0o17\nplus: +5\n');
  assert.match(j, /"big": 9001111111140993123,/);
  assert.match(j, /"neg": -12345678901234567890,/);
  assert.match(j, /"ratio": 1\.10,/);
  assert.match(j, /"exp": 1\.5e\+300,/);
  assert.match(j, /"hex": 31,/);
  assert.match(j, /"oct": 15,/);
  assert.match(j, /"plus": 5\n/);
});

test('YAML in: several documents are one array; none is null', () => {
  const r = yamlDocument(Y, '---\na: 1\n---\nb: 2\n');
  assert.equal(r.documents, 2);
  assert.deepEqual(JSON.parse(r.text), [{ a: 1 }, { b: 2 }]);
  const none = yamlDocument(Y, '# only a comment\n');
  assert.equal(none.text, 'null\n'); assert.deepEqual(none.errors, []);
});

test('YAML in: what JSON cannot hold is listed at its line, and the rest converts', () => {
  assert.deepEqual(errorsOf('a: 1\nb: .inf'), ['2: .inf has no JSON form (null here)']);
  assert.deepEqual(JSON.parse(toJson('a: 1\nb: .inf')), { a: 1, b: null });
  assert.match(errorsOf('a: .nan')[0], /no JSON form/);
  assert.match(errorsOf('a: &x [*x]')[0], /recursive alias/);
  assert.match(errorsOf('a: *nope')[0], /alias to no anchor/);
  assert.match(errorsOf('? [1]\n: 2')[0], /a map or list as a key/);
  assert.match(errorsOf('a: 1\na: 2')[0], /^2: Map keys must be unique/);
  // a syntax error: listed, and what came before it still converts
  const broken = yamlDocument(Y, 'a: 1\nb: [1,\n');
  assert.ok(broken.errors.length >= 1 && broken.errors.every((e) => e.severity === 'error' && e.line >= 2), JSON.stringify(broken.errors));
  assert.equal(JSON.parse(broken.text).a, 1);
  // an alias bomb trips the output bound, not memory
  const bomb = ['a: &a [x, x, x, x, x, x, x, x, x, x]', 'b: &b [*a, *a, *a, *a, *a, *a, *a, *a, *a, *a]',
    'c: &c [*b, *b, *b, *b, *b, *b, *b, *b, *b, *b]', 'd: &d [*c, *c, *c, *c, *c, *c, *c, *c, *c, *c]',
    'e: [*d, *d, *d, *d, *d, *d, *d, *d, *d, *d]'].join('\n');
  assert.throws(() => yamlDocument(Y, bomb, 100000), /too large/);
});

test('YAML in, the library path: aliases resolved as the library does, in one visit; 1.1 merge keys', () => {
  const lib = (t) => yamlDocument(Y, t, Infinity, { fast: false });
  // (the last anchor of the name before the alias, a key's too)
  assert.deepEqual(JSON.parse(lib('a: &x 1\nb: *x\nc: &x 2\nd: *x\n? &k k\n: 3\ne: *k\n').text), { a: 1, b: 1, c: 2, d: 2, k: 3, e: 'k' });
  assert.deepEqual(JSON.parse(lib('? &x a\n: *x\n---\nb: *x\n').text), [{ a: 'a' }, { b: null }]);
  // (an alias in every job: one visit, not one per alias -- per alias, 0.125 MB of such jobs took 22 s)
  const jobs = ['.d: &d\n  image: x\n'];
  for (let i = 0; i < 3000; i++) jobs.push(`j${i}:\n  <<: *d\n  v: &v${i} ${i}\n  w: *v${i}\n`);
  const t0 = performance.now(), big = lib(jobs.join(''));
  // (its one note: "<<" is a plain key in 1.2, and how to merge)
  assert.ok(performance.now() - t0 < 5000 && big.errors.every((e) => e.severity === 'warning' && /plain key in YAML 1\.2/.test(e.message)) && JSON.parse(big.text).j2999.w === 2999);
  // (under 1.1 a merge key merges, as the library's toJS; a bad merge in a key does not throw)
  assert.deepEqual(JSON.parse(lib('%YAML 1.1\n---\na: &x {p: 1}\nb:\n  <<: *x\n').text), { a: { p: 1 }, b: { p: 1 } });
  for (const t of ['%YAML 1.1\n---\n? <<: 1\n: v\n', '%YAML 1.1\n---\n? {<<: 1}\n: v\n']) {
    const r = lib(t);
    assert.match(r.errors[0].message, /a map or list as a key/);
    assert.equal(Object.values(JSON.parse(r.text))[0], 'v');
  }
});

test('JSON out as YAML: reads back as the same JSON, numbers as written', () => {
  const docs = [
    ...fixtures().map(([, text]) => text), ...scalars, generatedDoc(),
    '{"big":9001111111140993123,"f":1.10,"e":-2.5E-7,"s":["yes","no","y","null","~","1","-1","",' +
      '" lead","trail ","a: b","a #c","/usr/bin","a.b","é","line\\nbreak","tab\\t","\\u0000"],' +
      '"k e y":{"":[[],{}],"1":[[1,[2,3]],{"x":{"y":[null]}}]},"true":false}',
    '[1,[2,[3,[]]],{"a":[{"b":1,"c":2}]}]', '[[[1,2],3],[[4]],[{"a":[[5]]}]]', '"top"', '42', 'null', '{}', '[]',
  ].filter((d) => typeof d === 'string');
  let n = 0;
  for (const d of docs) {
    const t = parse(d);
    if (t.errors.length) continue;
    for (const root of [t.root, view(parseCompact(d), 0)]) {
      const y = jsonToYaml(root);
      const back = toJson(y);
      // the same values, and the same number spellings
      assert.deepEqual(parse(back).root && JSON.parse(back.replace(/(\d{16,})/g, '"$1"')), JSON.parse(d.replace(/(\d{16,})/g, '"$1"')), `${d.slice(0, 60)}\n--- yaml ---\n${y}`);
      for (const num of d.match(/-?\d+\.\d+([eE][+-]?\d+)?|\d{16,}/g) || []) assert.ok(y.includes(num), `${num} in ${y}`);
      n++;
    }
  }
  assert.ok(n >= 10, `round trips: ${n}`);
  assert.equal(jsonToYaml(parse('{"a":{"b":[1,{"c":"d"}]},"e":[]}').root), 'a:\n  b:\n    - 1\n    - c: d\ne: []\n');
});

test('JSON out as YAML: a document with errors is refused', () => {
  assert.throws(() => jsonToYaml(parse('{"a": tru}').root), /has errors/);
});

test('what reads as YAML, and YAML file names', () => {
  for (const s of ['a: 1', 'name: x\nlist:\n  - 1', '- a\n- b', '---\nx', '# c\nkey: v']) assert.equal(looksLikeYaml(s), true, s);
  // (JSON's start, even with a YAML line after it: a JSON fragment is the repairer's, not YAML)
  for (const s of ['{"a": 1}', '[1, 2]', '"str"', '42', 'true', '', '  \n', '{a: 1}', '\uFEFF{"a":1}', '"a": 1, "b": 2', '"a": 1,\n"b": 2']) assert.equal(looksLikeYaml(s), false, s);
  // (a quoted first key with no commas: YAML -- the app's own export of {"n": 1, "b": 2})
  for (const s of ['"a": 1\nb: 2', '"n": 1\nb: 2', '"東京": 1']) assert.equal(looksLikeYaml(s), true, s);
  for (const s of ['a.yaml', 'B.YML', 'https://x/y/c.yml?raw=1']) assert.equal(isYamlName(s), true, s);
  for (const s of ['a.json', 'yaml', 'a.yaml.json', '']) assert.equal(isYamlName(s), false, s);
});

test('YAML positions: each value, its key and an alias, in the YAML text', () => {
  const src = 'a: 1\nb:\n  - x\n  - &r {k: v}\nc: *r\nd:\n';
  const d = yamlDocument(Y, src);
  const c = parseCompact(d.text);
  const at = (id) => src.slice(d.src.start[id], d.src.end[id]);
  const key = (id) => (d.src.key[id] < 0 ? null : src.slice(d.src.key[id], d.src.key[id] + 1));
  // compact ids are the values in written order (pre-order), as src's are
  const got = []; for (let id = 0; id < d.src.start.length; id++) got.push([c.text.slice(c.start[id], c.end[id]).replace(/\s+/g, ''), at(id), key(id)]);
  assert.deepEqual(got.slice(1), [
    ['1', '1', 'a'], ['["x",{"k":"v"}]', '- x\n  - &r {k: v}', 'b'], ['"x"', 'x', null], ['{"k":"v"}', '{k: v}', null], ['"v"', 'v', 'k'],
    ['{"k":"v"}', '*r', 'c'], ['"v"', '*r', 'c'], ['null', 'd', 'd'],
  ]);
});

test('Format for YAML: written again, comments kept; refused with errors', () => {
  assert.equal(formatYaml(Y, '# top\na:   1   # one\nb: [1,  2]\nc:\n    - x\n---\nz: 1\n'), '# top\na: 1 # one\nb: [1, 2]\nc:\n  - x\n---\nz: 1\n');
  assert.throws(() => formatYaml(Y, 'a: [1,\n'), /fix the problems/);
});

test('YAML tree queries: the node at a YAML offset, positions in the YAML', () => {
  const src = 'name: x\nlist:\n  - 1\n  - {k: v}\nref: &a [7]\nagain: *a\n';
  const d = yamlDocument(Y, src);
  const c = parseCompact(d.text); c.src = d.src;
  const pathAt = (s) => JSON.stringify(atOffsetC(c, src.indexOf(s)).parts);
  assert.equal(pathAt('name'), '[{"key":"name"}]');
  assert.equal(pathAt('x\n'), '[{"key":"name"}]');
  assert.equal(pathAt('1\n'), '[{"key":"list"},{"index":0}]');
  assert.equal(pathAt('v}'), '[{"key":"list"},{"index":1},{"key":"k"}]');
  // an alias is one place: the walk stops at it, not inside what it expands to
  assert.equal(pathAt('*a'), '[{"key":"again"}]');
  const loc = locateC(c, [{ key: 'list' }, { index: 1 }]);
  assert.equal(src.slice(loc.desc.start, loc.desc.end), '{k: v}');
  // (a block collection: from its first entry to its last value's end)
  assert.equal(src.slice(descC(c, 0).start, descC(c, 0).end), src.trimEnd());
});

// (yamlEdit's fuzz: random documents of nested block maps and lists, random
// typing; each edit's answer must be a full conversion's, exactly)
// (inPieces: each document first converted in pieces -- yamlSplit, yamlJoin --
// which must equal a whole conversion, and edited from there)
export function yamlEditFuzz(Y, { seed: seed0 = 7, rounds = 16, steps = 60, minSpan, inPieces = false } = {}) {
  let seed = seed0;
  // (the high bits: an LCG's low bits cycle)
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 15) % n; };
  const pick = (a) => a[rnd(a.length)];
  // (.inf and an unknown tag: a problem at one value, the rest converting)
  const scalarV = (i) => (rnd(25) ? pick([`${i}`, `n${i}`, `"q ${i}"`, '1.10', 'true', '~', `[a, ${i}]`, `{x: ${i}}`, `'s ${i}'`]) : pick(['.inf', '!x 2']));
  // a block value at indent ind, depth d left
  const block = (ind, d, i) => {
    const sp = ' '.repeat(ind), n = (ind ? 1 : 3) + rnd(4), out = [];
    const map = rnd(2) === 0;
    for (let m = 0; m < n; m++) {
      const head = map ? `${sp}k${i}_${m}:` : `${sp}-`;
      const r = d > 0 ? rnd(6) : 5;
      if (rnd(6) === 0) out.push(`${sp}# note ${m}\n`);
      if (r < 2) out.push(`${head}\n${block(ind + 2, d - 1, i * 10 + m)}`);
      else if (r === 2 && !map) out.push(`${head} ${block(0, 0, m).replace(/^\s+/, '').replace(/\n(?=.)/g, '\n' + sp + '  ')}`);
      else if (r === 3) out.push(`${head} |\n${sp}  line ${m}\n${sp}  two\n`);
      else out.push(`${head} ${scalarV(m)}${rnd(5) ? '' : '  # c'}\n`);
    }
    return out.join('');
  };
  const doc = () => (rnd(3) ? '' : '# head\n') + block(0, 3, 1);
  // mostly typing (letters, digits, a new entry, a deletion), sometimes a break
  // (and lines typed at a line start: a block or plain scalar's above may take them)
  const typing = ['x', 'y', '1', '0', ' ', '', '', 'zz', '\n', 'q9: 9\n', '- 4\n', '\n  sub: 1', '  - 5\n', '    w: 2\n', '  # c\n', '   \n', '\n\n', '    more\n', '# c\n'];
  const breaking = ['.inf', ': ', '#', '[', ']', '"', "'", '&a ', '*a', 'k1_0: dup\n', '---\n', '...\n', '%YAML 1.2\n', '  ', '\t', '? ', '- ', '\n- ', '\nk1_1:', '|', '>-', '|2', '{', '}', ',', '!!str ', '!x ', '<<: ', '\r\n', 'a: &b 1\n', 'c: *b\n'];
  const dumpSegs = (g) => g && { kind: g.kind, col: g.col, pad: g.pad, idx: g.idx, tEnd: g.tEnd, ls: [...g.ls], js: [...g.js], je: [...g.je], sa: [...g.sa], keys: g.keys, kids: g.kids.map(dumpSegs) };
  // (keepSegs: a parse error's segs too, which an edit converted where it
  // landed keeps when the error is inside its entries)
  const conv0 = (t) => yamlDocument(Y, t, Infinity, minSpan === undefined ? { keepSegs: true } : { minSpan, keepSegs: true });
  let joined = 0;
  const conv = (t) => {
    const full = conv0(t);
    if (!inPieces || minSpan !== undefined) return full;
    const y = yamlDocumentInPieces(Y, t, 2 + rnd(3), { minPiece: 1 });
    if (!y) return full;
    joined++;
    const where = `seed ${seed0} in pieces: ${JSON.stringify(t)}`;
    assert.equal(y.text, full.text, where);
    for (const f of ['start', 'end', 'key']) assert.deepEqual([...y.src[f]], [...full.src[f]], `${where}: src.${f}`);
    assert.deepEqual(y.errors, full.errors, where);
    assert.deepEqual([...y.segs.anchors], [...full.segs.anchors], `${where}: anchors`);
    return y;
  };
  // eligible: an edit between two documents with no problems; withProblems:
  // edits converted where they landed in a document with a problem elsewhere
  let incremental = 0, eligible = 0, spliced = 0, withProblems = 0, withParseErrors = 0;
  const missed = [];
  for (let round = 0; round < rounds; round++) {
    let text = doc(), prev = conv(text);
    for (let step = 0; step < steps; step++) {
      let from = rnd(text.length + 1);
      if (rnd(4) === 0) { const nl = text.lastIndexOf('\n', from - 1); from = nl + 1; }
      const to = Math.min(text.length, from + (rnd(3) ? 0 : rnd(12)));
      const next = text.slice(0, from) + (rnd(5) ? pick(typing) : pick(breaking)) + text.slice(to);
      const full = conv(next);
      const where = `seed ${seed0} round ${round} step ${step} [${from}, ${to}) of ${JSON.stringify(text)} -> ${JSON.stringify(next)}`;
      const could = prev.segs && full.segs && !prev.errors.length && !full.errors.length && from >= prev.segs.root.ls[0];
      const broken = prev.errors.length > 0;
      const prevText = prev.text;
      const inc = yamlEdit(Y, prev, text, next, from, to);
      if (could) { eligible++; if (!inc) missed.push(where); }
      if (inc) {
        incremental++; if (broken) withProblems++; if (inc.errors.some((e) => e.severity === 'error' && !/JSON|key/.test(e.message))) withParseErrors++;
        assert.equal(inc.text, full.text, where);
        for (const f of ['start', 'end', 'key']) assert.deepEqual([...inc.src[f]], [...full.src[f]], `${where}: src.${f}`);
        assert.deepEqual(inc.errors, full.errors, where);
        assert.ok(full.segs, `${where}: the full conversion takes edits too`);
        // (a joined document keeps more collections' entries than a whole conversion: its outer text's)
        if (!inPieces) assert.deepEqual(dumpSegs(inc.segs.root), dumpSegs(full.segs.root), `${where}: segs`);
        assert.deepEqual([...inc.segs.anchors], [...full.segs.anchors], `${where}: anchors`);
        // (jsonEdit: the JSON's change, and the tree spliced over it is a parse's)
        const [jf, jt] = inc.jsonEdit, jd = inc.text.length - prevText.length;
        assert.equal(prevText.slice(0, jf) + inc.text.slice(jf, jt + jd) + prevText.slice(jt), inc.text, `${where}: jsonEdit`);
        if (jt > jf || jd) {
          const sp = editCompact(parseCompact(prevText), inc.text, jf, jt), want = parseCompact(inc.text);
          if (sp && typeof sp === 'object') { spliced++; for (const f of ['type', 'start', 'end', 'keyStart']) assert.deepEqual([...sp[f].subarray(0, sp.len)], [...want[f].subarray(0, want.len)], `${where}: editCompact ${f}`); }
        }
        prev = inc;
      } else prev = full;
      text = next;
      // (a broken document mostly stays broken under random typing: after a
      // while, a fresh one)
      if (!full.segs || (full.errors.length && rnd(4) === 0)) { text = doc(); prev = conv(text); }
    }
  }
  return { incremental, eligible, spliced, withProblems, withParseErrors, missed, joined };
}

test('yamlEdit: an edit converted where it landed equals a full conversion', () => {
  for (const minSpan of [undefined, 0]) {
    const r = yamlEditFuzz(Y, { seed: 7, minSpan });
    // (nested: more edits change a collection's column or kind, or reach an anchor)
    assert.ok(r.eligible >= 100 && r.missed.length <= r.eligible / (minSpan === 0 ? 5 : 10) && r.spliced >= r.eligible / 4 && r.withProblems >= 20,
      `minSpan ${minSpan}: incremental ${r.incremental}, spliced ${r.spliced}, with problems ${r.withProblems}; eligible ${r.eligible}, missed ${r.missed.length}: ${r.missed.slice(0, 4).join(' | ')}`);
  }
});

test('yamlEdit: anchors and aliases -- an edit at one converts the whole text', () => {
  const cases = [
    // [text, what is replaced, by what, converted in place?]
    ['a: &b 1\nb: x\nc: *b\n', '&b ', '', false], // (the anchor gone: c's alias has none)
    ['a: &b 1\nb: x\nc: *b\n', '1', '2', false], // (the anchor's value: c's too)
    ['a: &b 1\nb: x\nc: *b\n', 'x', 'y', true], // (neither: in place)
    ['a: 1\nb: x\nc: 3\n', 'x', '*q', false], // (an alias typed: to no anchor)
    ['base: &m\n  x: 1\n  y: 2\nref: *m\n', '2', '5', false], // (inside an anchored map)
  ];
  for (const [t, what, by, inPlace] of cases) {
    const at = t.indexOf(what), next = t.slice(0, at) + by + t.slice(at + what.length);
    for (const minSpan of [undefined, 0]) {
      const opts = minSpan === undefined ? {} : { minSpan };
      const r = yamlEdit(Y, yamlDocument(Y, t, Infinity, opts), t, next, at, at + what.length);
      assert.equal(!!r, inPlace, `${JSON.stringify(t)}: ${JSON.stringify(what)} -> ${JSON.stringify(by)} (minSpan ${minSpan})`);
      if (r) assert.equal(r.text, yamlDocument(Y, next).text);
    }
  }
});

test('yamlEdit: as a whole conversion under a %YAML 1.1 directive, and for lines typed under a block scalar', () => {
  const same = (a, b, from, to) => {
    const r = yamlEdit(Y, yamlDocument(Y, a), a, b, from, to), full = yamlDocument(Y, b);
    const got = r || full;
    assert.equal(got.text, full.text, JSON.stringify(b));
    for (const f of ['start', 'end', 'key']) assert.deepEqual([...got.src[f]], [...full.src[f]], `${JSON.stringify(b)}: ${f}`);
  };
  // (the directive changes what "on", "010" are: a piece alone would not have it)
  const d = '%YAML 1.1\n---\na: yes\nb: x\n';
  for (const v of ['on', '010', '1:20']) same(d, d.replace('x', v), d.indexOf('x'), d.indexOf('x') + 1);
  // (at the next entry's line: the block scalar above takes the lines typed there)
  for (const head of ['a: |+\n  t\n', 'a: |\n  t\n', '- |+\n  t\n', 'top:\n  a: >+\n    t\n'])
    for (const ins of ['\n', '  # c\n', '   \n', '    more\n']) {
      const a = head + (head.startsWith('-') ? '- 1\n' : head.startsWith('top') ? '  b: 1\nz: 2\n' : 'b: 1\n'), at = head.length;
      same(a, a.slice(0, at) + ins + a.slice(at), at, at);
    }
  // (a quoted key past the library's 1024 chars: its parse error, on the fast path too)
  const long = `"${'k'.repeat(1100)}": 1\n`;
  assert.deepEqual(yamlDocument(Y, long).errors.map((e) => e.message), yamlDocument(Y, long, Infinity, { fast: false }).errors.map((e) => e.message));
  assert.ok(yamlDocument(Y, long).errors.length);
});

test('yamlEdit: a quote the yaml library leaves open without a parse error converts the whole text', () => {
  // (the fuzz's seed 458: a ' typed inside an explicit key's list swallows
  // the entries after it, with no parse error -- the probe entry catches it)
  const a = "k1_0:\n  k10_0:\n?     - - [a, 0]  # c\n      - true\n      # note 2\n      - true  # c\n      - 1.10\n      - 1.10  # c\n      - 's 5'\n    -\n      k1001_0: ~\n    -\n      # note 0\n      - 0  # c\n      - true\n      # note 2\n      - 1.10\n#  - 5\n1: \"q 1\"  # c\n# note 2\nk1_2: true  # 0c\n# note 3\nk1_3: true\nk1_4: [a, 4]\nk1_5: ~\n";
  const b = "k1_0:\n  k10_0:\n?     - - [a, 0]  # c\n      - true\n      # note 2\n      - true  # c\n      - 1.10\n      - 1.10  # c\n      - 's 5'\n    -\n      k1001_0: ~\n    -\n      # note 0\n     '     - true\n      # note 2\n      - 1.10\n#  - 5\n1: \"q 1\"  # c\n# note 2\nk1_2: true  # 0c\n# note 3\nk1_3: true\nk1_4: [a, 4]\nk1_5: ~\n";
  const r = yamlEdit(Y, yamlDocument(Y, a), a, b, 177, 188);
  assert.ok(!r || r.text === yamlDocument(Y, b).text);
  assert.equal(r, null);
});

test('yamlEdit: a parse error typed in a root entry converts where it landed, and so do the edits at it after', () => {
  const rows = [];
  for (let i = 0; i < 400; i++) rows.push(`- id: ${i}\n  name: "user ${i}"\n  tags: [a, b]\n`);
  let text = rows.join(''), prev = yamlDocument(Y, text, Infinity, { minSpan: 0 });
  const at = text.indexOf('"user 7"') + 1;
  const type = (from, to, s) => {
    const next = text.slice(0, from) + s + text.slice(to);
    const r = yamlEdit(Y, prev, text, next, from, to);
    const full = yamlDocument(Y, next, Infinity, { minSpan: 0, keepSegs: true });
    assert.ok(r, JSON.stringify(s));
    assert.equal(r.text, full.text);
    assert.deepEqual(r.errors, full.errors);
    text = next; prev = r;
    return r;
  };
  // (a stray quote: a parse error in the entry; typing on, then deleting it)
  assert.ok(type(at, at, '"').errors.some((e) => e.severity === 'error'));
  type(at + 1, at + 1, 'x');
  assert.equal(type(at, at + 2, '').errors.length, 0);
  // (one in a nested collection -- a row's map, kept at minSpan 0: the root
  // entry holding it converts; a flow left open, swallowing the rows after
  // it: the whole text)
  const nq = text.indexOf('"user 9"') + 1;
  assert.ok(type(nq, nq, '"').errors.some((e) => e.severity === 'error'));
  type(nq + 1, nq + 1, 'w');
  assert.equal(type(nq, nq + 2, '').errors.length, 0);
  const inner = text.indexOf('[a, b]', text.indexOf('id: 9')) + 1;
  assert.equal(yamlEdit(Y, prev, text, text.slice(0, inner) + '[' + text.slice(inner), inner, inner), null);
  type(at, at, '"');
  // (an edit clear of it converts where it landed; one in part of its
  // entries, the whole text)
  const far = text.indexOf('id: 300');
  type(far, far, 'z');
  type(0, 0, '- 0\n');
  const near = text.indexOf('id: 7') + 1;
  assert.equal(yamlEdit(Y, prev, text, text.slice(0, near) + 'z' + text.slice(near), near, near) === null || prev.segs.errorSpan[0] <= near, true);
  // (opened with one: the entries holding it convert alone as in the whole
  // text, so an edit at it -- the fix -- converts where it landed)
  const opened = yamlDocument(Y, text, Infinity, { minSpan: 0 });
  assert.ok(opened.segs && opened.segs.errorSpan && !opened.segs.parseEnd);
  prev = opened;
  const q = text.indexOf('""user 7"');
  assert.equal(type(q, q + 1, '').errors.length, 0);
});

test('yamlDocumentInPieces: a document converted in pieces equals a whole conversion, and edits on from there', () => {
  const r = yamlEditFuzz(Y, { seed: 11, inPieces: true });
  assert.ok(r.joined >= 50 && r.incremental >= 100, `joined ${r.joined}, incremental ${r.incremental}`);
});

test('yamlDocumentInPieces: a piece with a parse error is cut down to the entry holding it', () => {
  const rows = [];
  for (let i = 0; i < 4000; i++) rows.push(`- id: ${i}\n  name: "user ${i}"\n`);
  const t = rows.join('').replace('"user 2500"', '""user 2500"');
  const y = yamlDocumentInPieces(Y, t, 4, { minPiece: 1 }), full = yamlDocument(Y, t, Infinity, { keepSegs: true });
  assert.ok(y && y.segs.errorSpan, 'joined, the error kept');
  assert.equal(y.text, full.text);
  assert.deepEqual(y.errors, full.errors);
  const [s0, s1] = y.segs.errorSpan;
  assert.equal(t.slice(s0, s1), rows[2500].replace('"user 2500"', '""user 2500"'));
});

test('yamlDocumentInPieces: what a piece alone cannot see', () => {
  const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
  const cases = {
    // a key repeated in two pieces: a parse error in the whole text, none in either piece
    'a key in two pieces': rows(400, (i) => `k${i}: ${i}\n`) + 'k3: again\n',
    // the region's collection anchored, its entries under an alias's reach
    'an anchored region': 'rows: &r\n' + rows(400, (i) => `  - n${i}\n`) + 'ref: *r\n',
    // lines that look like entries inside a block scalar
    'a block scalar': 'x: |\n' + rows(400, (i) => `  k${i}: v\n`) + 'y: 1\n',
    // a nested region with text after it
    'a nested region': 'head: 1\nrows:\n' + rows(400, (i) => `  - id: ${i}\n    t: [a, ${i}]\n`) + 'tail: 2\n',
  };
  let joined = 0;
  for (const [what, t] of Object.entries(cases)) {
    const full = yamlDocument(Y, t), y = yamlDocumentInPieces(Y, t, 4, { minPiece: 64 });
    if (!y) continue;
    joined++;
    assert.equal(y.text, full.text, what);
    assert.deepEqual(y.errors, full.errors, what);
    for (const f of ['start', 'end', 'key']) assert.deepEqual([...y.src[f]], [...full.src[f]], `${what}: src.${f}`);
  }
  assert.ok(joined >= 1, `joined ${joined}`); // (the nested region at least)
});


// (repeated keys: found in one pass where the library checks each key against
// every one before it -- its own answer, the same message at the same place)
test('yamlDocument: repeated keys are reported where the library reports them', () => {
  const texts = ['a: 1\na: 2\n', '&x a: 1\na: 2\n', 'a: 1\n&x a: 2\n', 'a: 1\n!!str a: 2\n', '? a\n: 1\n? a\n: 2\n', '{a: 1, a: 2}\n',
    '1: x\n1.0: y\n', '"a": 1\na: 2\n', '~: 1\nnull: 2\n', '.nan: 1\n.nan: 2\n', 'x:\n  a: 1\n  a: 2\n', '- a: 1\n  a: 2\n',
    'a: 1\n#c\na: 2\n', 'a: 1\na: 2\na: 3\n', '%YAML 1.1\n---\nyes: 1\ntrue: 2\n', '?k:\n?k:  # e\n', 'k:\n? x\n01:\n? y\n01:\n  - z\n',
    ': 1\n: 2\n', '{a, a}\n', 'a: 1\na: 2\nb: [\n', 'a: "x\na: 2\n'];
  for (const t of texts) {
    // (an unclosed quote: said at the quote, not where the text ends)
    const ref = [...Y.parseAllDocuments(t, { intAsBigInt: true, uniqueKeys: true })].flatMap((d) => d.errors.map((e) => e.code === 'MISSING_CHAR' && /quote/.test(e.message) ? t.lastIndexOf('"', e.pos[0] - 1) : e.pos[0]));
    const got = yamlDocument(Y, t, Infinity, { fast: false }).errors.filter((e) => e.severity === 'error').map((e) => e.offset);
    assert.deepEqual(got, ref, JSON.stringify(t));
  }
  assert.throws(() => formatYaml(Y, 'a: 1\na: 2\n'), /fix the problems/);
  // (characters YAML has no place for, a BOM inside a document, and a text
  // ending in \" -- the library took all three in, said valid)
  const first = (t, fast) => yamlDocument(Y, t, Infinity, { fast }).errors.map((e) => [e.line, e.col, e.message.slice(0, 24)])[0];
  for (const fast of [true, false]) {
    assert.deepEqual(first('a: x\u0007y\n', fast), [1, 5, 'the character U+0007 is ']);
    assert.deepEqual(first('a: x\ufffey\n', fast), [1, 5, 'the character U+FFFE is ']);
    assert.deepEqual(first('a: x\ud800y\n', fast), [1, 5, 'a lone surrogate (U+D800']);
    assert.deepEqual(first('a: 1\n\ufeffb: 2\n', fast), [2, 1, 'a byte-order mark (U+FEF']);
    assert.deepEqual(first('a: "x\\"', fast), [1, 4, 'Missing closing "quote']);
    // (a BOM in a document's prefix: after "...", after comments at the start, BOM BOM)
    for (const ok of ['\ufeffa: 1\n', 'a: 1\n...\n\ufeff---\nb: 2\n', 'a: 1\n...\n\ufeffb: 2\n', 'a: 1\n...\n\ufeff# c\n---\nb: 2\n', '# head\n\ufeff# c\nk: 1\n', '\n\ufeffa: 1\n', 'a: 1\n...\n\ufeff\ufeffb: 2\n', 'a: "x\ty\\x07"\nb: x\u0085y\n', 'a: "x\\\\"']) assert.equal(first(ok, fast), undefined, JSON.stringify(ok));
    // (one problem a line, with how many more: a piece's and a whole conversion's the same)
    assert.deepEqual(yamlDocument(Y, 'a: \u0001\u0002\u0003\nb: \u0004\n', Infinity, { fast }).errors.map((e) => [e.line, e.col, / \(and (\d+) more on this line\)$/.exec(e.message)?.[1]]), [[1, 4, '2'], [2, 4, undefined]]);
  }
  // (a large map: no longer quadratic)
  // (by how its time grows -- 4x the keys, well under 16x the time -- not a
  // fixed 2 s: a loaded test host took 2.2 s for the linear one; each the
  // best of two, a pause in one run not read as growth)
  const time = (n) => {
    const big = Array.from({ length: n }, (_, i) => `k${i}: ${i}`).join(', ');
    let best = Infinity;
    for (let k = 0; k < 2; k++) {
      const t0 = performance.now();
      assert.equal(yamlDocument(Y, `{${big}, k7: 0}\n`, Infinity, { fast: false }).errors.length, 1);
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const small = time(10000), large = time(40000);
  assert.ok(large < small * 9, `10,000 keys ${Math.round(small)} ms, 40,000 keys ${Math.round(large)} ms`);
});

test('yamlDocument: \\r\\n line ends on the fast path, as the library reads them', () => {
  const docs = [...fixtures().map(([, t]) => t), generatedDoc()].map((t) => jsonToYaml(parse(t).root));
  docs.push('# c\nk: |\n  a\n\n  b\nl: >-\n  x\n  y\nm:\n  - &a [1, 2]\n  - *a\n  - "q"\nn: plain words\n  more\n');
  for (const [f, mixed] of docs.flatMap((d) => [[d, false], [d, true]])) {
    let n = 0;
    const t = f.replace(/\r?\n/g, () => (mixed && n++ % 3 === 1 ? '\n' : '\r\n')); // (mixed: some lines \n alone)
    const a = yamlDocument(Y, t), b = yamlDocument(Y, t, Infinity, { fast: false });
    assert.equal(a.text, b.text);
    assert.deepEqual(a.errors, b.errors);
    for (const k of ['start', 'end', 'key']) assert.deepEqual([...a.src[k]], [...b.src[k]], k);
  }
  assert.equal(yamlDocument(Y, 'a: 1\rb: 2\n').text, yamlDocument(Y, 'a: 1\rb: 2\n', Infinity, { fast: false }).text); // (a lone \r: the library's)
});

test('YAML Format keeps numbers as written, and a directive after "..."', () => {
  for (const t of ['a: 0.1000000000000000055511151231257827\n', 'b: 0x1F\n', 'c: [1E5, +5, 12345678901234567890123]\n', 'f: &x 1.50\ng: *x\n']) assert.equal(formatYaml(Y, t), t);
  const t = '%YAML 1.1\n---\na: yes\n---\nb: yes\n';
  const f = formatYaml(Y, t);
  assert.equal(f, '%YAML 1.1\n---\na: yes\n...\n%YAML 1.1\n---\nb: yes\n');
  assert.equal(yamlDocument(Y, f).text, yamlDocument(Y, t).text);
  assert.equal(yamlDocument(Y, f).errors.length, 0);
});

test('YAML: keys that are one name in JSON are a problem; 1.1 merges as the library does', () => {
  for (const t of ['1: a\n"1": b\n', '~: a\n"null": b\n', 'true: a\n"true": b\n']) assert.match(yamlDocument(Y, t).errors.map((e) => e.message).join(), /twice in JSON/, t);
  for (const t of [
    '%YAML 1.1\n---\nbase: &b {x: 1, k: 1}\nj:\n  <<: *b\n  z: 2\n',
    '%YAML 1.1\n---\na: &a {x: 1, k: 1}\nb: &b {k: 2, w: 2}\nj:\n  k: 0\n  <<: [*a, *b]\n  x: 9\n',
    '%YAML 1.1\n---\nb: &b {x: 1}\nj: &j\n  <<: *b\nk:\n  <<: *j\n  q: 1\n',
    'j:\n  <<: {p: 1}\n',
  ]) {
    for (const fast of [true, false]) assert.deepEqual(JSON.parse(yamlDocument(Y, t, Infinity, { fast }).text), Y.parse(t), t);
  }
});

test('YAML numbers: -0 and 1e400 as JSON writes them, both paths; JSON -> YAML -> JSON keeps them and long keys', () => {
  for (const t of ['k: -0\n', 'k: 1e400\n', 'k: -1e400\n']) for (const fast of [true, false]) assert.equal(yamlDocument(Y, t, Infinity, { fast }).text.replace(/\s+/g, ''), `{"k":${t.slice(3, -1)}}`);
  const K = 'x'.repeat(1100);
  for (const j of ['{"k": -0}', '{"k": 1e400}', JSON.stringify({ [K]: 1 }), JSON.stringify({ [K]: { a: [1, { [K]: 'v' }] } })]) {
    const back = yamlDocument(Y, jsonToYaml(parse(j).root));
    assert.equal(back.errors.length, 0);
    // (an exponent without a '.' and a sign is written 1.0e+400: YAML 1.1
    // readers took 1e400 for a string -- the same number either way)
    assert.equal(back.text.replace(/\s+/g, ''), j.replace(/\s+/g, '').replace('1e400', '1.0e+400'));
  }
  assert.equal(jsonToYaml(parse('[1e5, 1.5e+3, 2E-3, 10]').root), '- 1.0e+5\n- 1.5e+3\n- 2.0e-3\n- 10\n');
  assert.equal(jsonToYaml(parse('["\\u007f", "a\\u2028b"]').root), '- "\\u007f"\n- "a\\u2028b"\n');
});

test('YAML nested past YAML_NEST (700) is refused before the library (which can abort the process), on either path', () => {
  assert.throws(() => yamlDocument(Y, '- '.repeat(999) + '!!str x\n'), /nested too deeply/);
  const ok = yamlDocument(Y, '- '.repeat(600) + '!!str x\n');
  assert.equal(ok.errors.length, 0);
  // (the fast path too: read recursively, it ran out of stack 750-800 deep in a browser's worker -- one try opened, the next did not)
  for (const fast of [true, false]) {
    assert.throws(() => yamlDocument(Y, '- '.repeat(750) + '1\n', Infinity, { fast }), /nested too deeply/);
    assert.throws(() => yamlDocument(Y, Array.from({ length: 750 }, (_, i) => '  '.repeat(i) + 'a:').join('\n') + ' 1\n', Infinity, { fast }), /nested too deeply/);
    assert.equal(yamlDocument(Y, Array.from({ length: 600 }, (_, i) => '  '.repeat(i) + 'a:').join('\n') + ' 1\n', Infinity, { fast }).errors.length, 0);
  }
});

test('yamlEdit: an edit in an entry\'s indent that joins its line to a keep-chomp block above', () => {
  const t = 'k:\n  a: |+\n    x\n  b: 1\n  c: 2\n', next = t.slice(0, 18) + '\n ' + t.slice(18);
  const inc = yamlEdit(Y, yamlDocument(Y, t, Infinity, { minSpan: 0 }), t, next, 18, 18);
  const full = yamlDocument(Y, next, Infinity, { minSpan: 0 });
  assert.equal((inc || full).text, full.text);
});

// (the hint to merge says what else "%YAML 1.1" changes: a key "y" became true, unsaid -- a 1.1 document's own booleans are not a problem, it asked for them)
test('YAML: the merge hint says 1.1 reads y, n, yes, no, on, off as booleans', () => {
  const m = yamlDocument(Y, 'base: &b {x: 1, y: 2}\nc:\n  <<: *b\n').errors.map((e) => e.message).join();
  assert.match(m, /1\.1 also reads plain y, n, yes, no, on and off as true or false/);
});

test('YAML: a string closed by an escaped quote only is a problem, wherever it is', () => {
  for (const t of ['a: "x\\"\nb: "y"\n', '- "x\\"\n- "y"\n', "a: 'it''\nb: 'x'\n", 'a: "x\\"']) assert.match(yamlDocument(Y, t).errors.map((e) => e.message).join(), /Missing closing/, t);
  for (const t of ['a: "x\\\\"\nb: "y"\n', 'a: "x\\""\nb: "y"\n', "a: 'it'''\nb: ''\n", "a: ''\nb: ''''\n", '? "q\\""\n: 1\n']) assert.deepEqual(yamlDocument(Y, t).errors, [], t);
});

test('YAML: a lone CR ends a line, offsets as they were', () => {
  for (const t of ['a: 1\r', '# c\ra: 1\r', '- a\r- b\r', 'a: 1\rb: 2\r', 'a: |\r  x\r  y\r', 'a: 1\r\nb: 2\rc: 3\n']) {
    const r = yamlDocument(Y, t), n = yamlDocument(Y, t.replace(/\r(?!\n)/g, '\n'));
    assert.equal(r.text, n.text, JSON.stringify(t)); assert.deepEqual(r.errors, []); assert.deepEqual(r.src.start, n.src.start);
  }
});

test('YAML: the reader out of stack inside a text says so first', () => {
  const r = (() => { try { return yamlDocument(Y, 'a: b: c\n'.repeat(3000)); } catch (e) { return e; } })();
  assert.match(r instanceof Error ? r.message : r.errors[0].message, /nested too deeply/);
});

test('looksLikeYaml: past a head of comments at once; a list with its dashes on their own lines', () => {
  const t0 = Date.now();
  assert.equal(looksLikeYaml('/* line */\n'.repeat(4000) + 'int main(void);\n'), false);
  assert.equal(looksLikeYaml('/* a */ // b\n/* c */ {"a": 1}'), false);
  assert.ok(Date.now() - t0 < 1000);
  assert.equal(looksLikeYaml('-\n  a: 1\n-\n  a: 3\n'), true);
  assert.equal(looksLikeYaml('-\n  1\n-\n  2\n'), true);
  assert.equal(looksLikeYaml('-\n-\nprose'), false);
});

test('sniffYaml: a table whose header has a colon, over rows that are no YAML', () => {
  for (const s of ['Time: UTC,Value\n10,1\n11,2\n', 'a,b\ndisk: low,1\n']) assert.equal(sniffYaml(s), false, s);
  for (const s of ['a: 1,2\nb: 3,4\n', 'a: x,\n  y,\n', 'k: 1, 2\n# c, d\n', 'a: 1\n']) assert.equal(sniffYaml(s), true, s);
  assert.equal(isYamlName('Q#1.yaml'), true);
});

test('YAML: Format reads a lone CR as the page does; a list of bare dashes after a comment or a blank line', () => {
  assert.equal(formatYaml(Y, 'a: 1\rb:   [1,2]\r'), formatYaml(Y, 'a: 1\nb:   [1,2]\n'));
  assert.equal(formatYaml(Y, 'a:   1\r'), 'a: 1\n');
  for (const s of ['# c\n-\n  a: 1\n', '-\n\n  a: 1\n', '-\r\n  1\r\n']) assert.equal(looksLikeYaml(s), true, s);
  assert.equal(yamlDocument(Y, 'a: "x\\"\nb: "y"\n').errors[0].message, 'Missing closing "quote');
});

test('sniffYaml: a flow left open and prose with a colon stay YAML; a saved address names its kind', () => {
  for (const s of ['items: [a, b,\nc, d, e]\n', 'Note: one, two\nThree, four\n']) assert.equal(sniffYaml(s), true, s);
  assert.equal(sniffYaml('Time: UTC,Value\n10,1\n'), false);
  assert.equal(isYamlName('c.yaml?ref=main'), true);
});

test('YAML Format: comments alone, tagged numbers, folded lines and an empty document\'s comment as written', () => {
  for (const s of ['# replicas: 3\n# image: example.com/a\n', 'a: !!float 1e3\n', 'a: !!int 007\nb: !!float .5\nc: !!int "3"\nd: !!int 0x1F\n', 'd: >\n  one two three\n  four five six\n\n  next\n    more\ne: 1\n', '- &x >-\n  one\n  two\n- *x\n', 'a: 1\n---\n# note\n']) assert.equal(formatYaml(Y, s), s);
  assert.equal(formatYaml(Y, 'a:\n    d: >\n        one\n        two\n'), 'a:\n  d: >\n    one\n    two\n');
  assert.equal(formatYaml(Y, 'a:  1\n---\n# note\n'), 'a: 1\n---\n# note\n');
});

test('sniffYaml: a table whose header has a colon, by its cells', () => {
  for (const s of ['Sensor,"Temp: min, max",Unit\nA,3,C\nB,4,C\n', 'Time: UTC, Value\n10,1\n11,2\n', 'id,Range: [low],n\n1,2,3\n2,3,4\n', 'Note: a, b\tn\nx\t1\ny\t2\n', 'id;name;address (street, city, zip, country)\n1;Ann;Main\n2;Bob;High\n']) assert.equal(sniffYaml(s), false, s);
  for (const s of ['items: [a, b,\nc, d, e]\n', 'items: [a, b,\nc, d,\ne, f]\n', 'Note: one, two\nThree, four\n', 'a: "x, y"\nb, c\nd, e\n']) assert.equal(sniffYaml(s), true, s);
  assert.equal(isYamlName('conf.yaml#old.json'), false);
});

test('YAML Format: a folded text ending in a space, and long blanks', () => {
  for (const s of ['a: >\n  one\n  two\nb: >\n  three\n  four \n', 'a: >-\n  one\n  two\u00a0\n', '--- >\none\ntwo\n', '--- >\n  one\n  two\n']) assert.equal(formatYaml(Y, s), s);
  const s = 'a: >\n  one\n  two\nb: >1\n three \n', f = formatYaml(Y, s);
  assert.match(f, /one\n  two\n/); assert.equal(formatYaml(Y, f), f);
  const t0 = process.cpuUsage().user; formatYaml(Y, 'a: >\n  x' + ' '.repeat(40000) + 'y\n'); formatYaml(Y, 'a: >\n  x\n' + '\n'.repeat(40000) + '  y\n');
  assert.ok(process.cpuUsage().user - t0 < 2e6);
});
