// json.place YAML. A YAML document stays YAML -- its text is what the page
// shows, edits, saves and shares -- and converts to JSON text, which the one
// JSON tree and every query hold, each value keeping its place in the YAML
// (yamlDocument). Format writes the YAML again (formatYaml); an export writes
// a JSON tree out as YAML (jsonToYaml). All run in the worker.
//
// Numbers stay exact both ways: an import copies a YAML number's own text when
// it is already a JSON number (1.10 stays 1.10, a 20-digit integer stays as
// written), and reads YAML-only spellings (0x1F, +5, 1_000) as integers
// without rounding (BigInt); an export copies each number's source text.

// a JSON number, which is also a YAML 1.2 core-schema number spelled the same
const JSON_NUM = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;

let lib = null;
// the YAML parser (vendor/yaml.mjs, staged by fetch-deps.sh), loaded on first use
export async function loadYaml() {
  if (!lib) lib = await import('../vendor/yaml.mjs');
  return lib;
}

// Does a pasted text look like YAML rather than JSON? JSON (and anything
// starting like JSON: an object, array or string) is never taken for YAML;
// beyond that, a `key:` line, a `- ` item line or a `---` document start.
export function looksLikeYaml(text) {
  const s = text.replace(/^﻿/, '').trimStart();
  if (!s || '{["'.includes(s[0])) return false;
  return /^---(\s|$)/.test(s) || /^[^\s#{[\]},][^\n]*?:(\s|$)/m.test(s) || /^\s*- \S/m.test(s);
}

export const isYamlName = (name) => /\.ya?ml$/i.test(String(name || '').replace(/[?#].*$/, ''));

// A YAML document, held as YAML: YAML text -> { text: its JSON (pretty,
// 2-space indent), src: where each JSON value is in the YAML, errors,
// documents }. Nothing throws but the size bound: a YAML error is listed and
// the rest still converts (the yaml library recovers what it can), and a value
// JSON cannot hold (.inf, a map as a key, a recursive or dangling alias) is
// listed and stands as null. src.start/end/key are per JSON value in the order
// they are written -- pre-order, the compact tree's node ids -- in YAML
// offsets (key: the member's key start, -1 for none); an alias's values all
// have the alias's range. Several documents are one array (range: the text).
// opts.pad: the root's JSON indent (yamlEdit's pieces); opts.minSpan: the
// least YAML a nested block map or list spans to keep its entries (segs)
export function yamlDocument(Y, text, maxLen = Infinity, { pad: rootPad = 0, minSpan = 16384 } = {}) {
  const lc = new Y.LineCounter();
  // (keepSourceTokens: an entry's indicator, for yamlEdit's entry boundaries)
  const docs = [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: true, lineCounter: lc, keepSourceTokens: true })];
  const errors = [];
  const report = (message, offset, severity = 'error') => {
    const p = lc.linePos(offset);
    errors.push({ message, line: p.line, col: p.col, offset, severity });
  };
  // (the library's message without its "at line L, column C": each problem
  // has its own line and column)
  const said = (m) => m.split('\n')[0].replace(/:$/, '').replace(/ at line \d+, column \d+$/, '');
  // (parse errors: the yaml library's recovery from one reads the text around
  // it, so yamlEdit converts the whole text while there is one)
  let parseErrors = 0;
  for (const d of docs) {
    parseErrors += d.errors.length;
    for (const e of d.errors) report(said(e.message), e.pos[0]);
    for (const w of d.warnings) report(said(w.message), w.pos[0], 'warning');
  }
  const out = [];
  let len = 0;
  const put = (s) => {
    len += s.length;
    if (len > maxLen) throw new Error('YAML: the JSON it makes is too large (aliases expanding?)');
    out.push(s);
  };
  const S = [], E = [], K = [];
  const at = (s, e, k) => { S.push(s); E.push(e); K.push(k); };
  // For yamlEdit, "segs": the entries of the root and of every nested block
  // map or list spanning minSpan or more whose parent keeps its entries too
  // (a tree of them): per entry its line start, [start, end) of its JSON,
  // its first src index, its key, and the entry's value's segs if kept. A
  // collection keeps them when each entry starts its own line at one column,
  // nothing before it on that line; none does under an anchor. anchors: where
  // each anchored node and alias is (an edit there converts the whole text).
  const rootNode = docs.length === 1 ? docs[0].contents : null;
  const anchors = [];
  const scalar = (node) => {
    const v = node.value;
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'bigint') return String(v);
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) { report(`${node.source ?? v} has no JSON form (null here)`, node.range[0]); return 'null'; }
      return typeof node.source === 'string' && JSON_NUM.test(node.source) ? node.source : JSON.stringify(v);
    }
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean') return String(v);
    return JSON.stringify(String(v));
  };
  const keyText = (doc, k) => {
    if (Y.isAlias(k)) k = k.resolve(doc);
    if (k == null) return 'null';
    if (!Y.isScalar(k)) { report('a map or list as a key has no JSON form (its text is the key here)', k.range ? k.range[0] : 0); return String(k); }
    return k.value === null || k.value === undefined ? 'null' : String(k.value);
  };
  // where a block collection's entry starts: its "-" or "?" indicator, else
  // its key (the syntax tree's tokens: a value may start lines below its "-")
  const entryAt = (cst, i) => {
    const it = cst && cst.items && cst.items[i];
    if (!it) return -1;
    const ind = it.start.find((t) => t.type === 'seq-item-ind' || t.type === 'explicit-key-ind');
    return ind ? ind.offset : it.key ? it.key.offset : -1;
  };
  // node's value at [s, e) (fixed: inside an alias, every value is the
  // alias); for a block map or list, its segs or null. A block collection's
  // range is from its first entry to its last value's end (the yaml library's
  // own end varies with what follows it: one rule, whatever is converted).
  const emit = (doc, node, pad, active, s, e, k, fixed) => {
    if (!fixed && node && (node.anchor || Y.isAlias(node))) anchors.push(node.range ? node.range[0] : s);
    if (Y.isAlias(node)) {
      const target = node.resolve(doc);
      if (!target || active.has(target)) {
        report(target ? 'a recursive alias has no JSON form (null here)' : `an alias to no anchor (null here)`, node.range[0]);
        at(s, e, k); put('null'); return null;
      }
      active.add(target);
      emit(doc, target, pad, active, s, e, k, true);
      active.delete(target);
      return null;
    }
    const idx = S.length;
    at(s, e, k);
    if (node == null) { put('null'); return null; }
    if (Y.isScalar(node)) { put(scalar(node)); return null; }
    const inner = pad + '  ';
    const where = (n) => (fixed || !n || !n.range ? [s, e] : [n.range[0], n.range[1]]);
    const isMap = Y.isMap(node), isSeq = Y.isSeq(node);
    if (!isMap && !isSeq && !Y.isPair(node)) {
      report('a node JSON cannot hold (null here)', node.range ? node.range[0] : s);
      put('null');
      return null;
    }
    const items = Y.isPair(node) ? [node] : node.items; // (a pair in a flow list: a one-key map)
    const block = !fixed && !node.flow && (isMap || isSeq) && items.length > 0;
    if (!items.length) { put(isSeq ? '[]' : '{}'); return null; }
    // (the entries kept: while every one qualifies)
    let keep = block && !node.anchor;
    const n = items.length, ls = keep ? new Int32Array(n) : null, js = keep ? new Int32Array(n) : null, je = keep ? new Int32Array(n) : null, sa = keep ? new Int32Array(n) : null;
    const keys = keep && isMap ? new Array(n) : null, keyCount = keep && isMap ? new Map() : null, kids = keep ? new Array(n).fill(null) : null;
    // (prevEnd: where the last entry's value ends -- its src end, one rule
    // wherever it is converted: past the next entry's line start, an unclosed
    // flow or quote recovered, the entries are not separate)
    let col = -1, first = -1, lastVal = -1, prevEnd = -1;
    put(isSeq ? '[\n' : '{\n');
    items.forEach((it, i) => {
      const j0 = len, s0 = S.length;
      let kid, kt = null;
      if (isSeq) {
        put(inner);
        const [vs, ve] = where(it);
        kid = emit(doc, it, inner, active, vs, ve, -1, fixed);
      } else {
        kt = keyText(doc, it.key);
        if (!fixed && it.key && (it.key.anchor || Y.isAlias(it.key))) anchors.push(it.key.range ? it.key.range[0] : s);
        put(inner + JSON.stringify(kt) + ': ');
        const kr = it.key && it.key.range;
        let [vs, ve] = where(it.value);
        // (no value -- `key:` -- is null, at its key)
        if (!fixed && kr && (!it.value || vs === ve)) [vs, ve] = [kr[0], kr[1]];
        kid = emit(doc, it.value, inner, active, vs, ve, fixed ? k : kr ? kr[0] : vs, fixed);
      }
      lastVal = s0;
      if (block) {
        const at0 = entryAt(node.srcToken, i);
        if (i === 0) first = at0;
        if (keep) {
          const l = at0 < 0 ? -1 : text.lastIndexOf('\n', at0 - 1) + 1;
          if (at0 < 0 || (i && (l <= ls[i - 1] || prevEnd > l)) || !/^[ ]*$/.test(text.slice(l, at0)) || (col >= 0 && at0 - l !== col)) keep = false;
          else if (keys && keyCount.has(kt)) keep = false;
          else {
            col = at0 - l; ls[i] = l; js[i] = j0; je[i] = len; sa[i] = s0; kids[i] = kid;
            if (keys) { keys[i] = kt; keyCount.set(kt, 1); }
          }
        }
      }
      prevEnd = E[s0];
      put(i < n - 1 ? ',\n' : '\n');
    });
    put(pad + (isSeq ? ']' : '}'));
    if (block) {
      if (first >= 0) S[idx] = first;
      E[idx] = E[lastVal];
    }
    if (!keep || !(node === rootNode || E[idx] - S[idx] >= minSpan)) return null;
    return { kind: isMap ? 'map' : 'seq', col, pad: pad.length, idx, tEnd: S.length, ls, js, je, sa, keys, keyCount, kids };
  };
  const docRange = (d) => (d.contents && d.contents.range ? [d.contents.range[0], d.contents.range[1]] : [d.range[0], d.range[0]]);
  let rootSegs = null;
  if (docs.length === 0) { at(0, 0, -1); put('null'); }
  else if (docs.length === 1) { const [s, e] = docRange(docs[0]); rootSegs = emit(docs[0], docs[0].contents, ' '.repeat(rootPad), new Set(), s, e, -1, false); }
  else {
    at(0, text.length, -1);
    put('[\n');
    docs.forEach((d, i) => { put('  '); const [s, e] = docRange(d); emit(d, d.contents, '  ', new Set(), s, e, -1, false); put(i < docs.length - 1 ? ',\n' : '\n'); });
    put(']');
  }
  put('\n');
  errors.sort((a, b) => a.offset - b.offset);
  // (kept with warnings and values JSON cannot hold -- each one at one node)
  const segs = rootSegs && !parseErrors ? { root: rootSegs, anchors: Int32Array.from(new Set(anchors)).sort(), minSpan } : null;
  return { text: out.join(''), src: { start: Int32Array.from(S), end: Int32Array.from(E), key: Int32Array.from(K) }, errors, documents: docs.length, segs };
}

// (yamlEdit's moves of a kept collection and all kept below it: text offsets,
// JSON offsets and src indices, each by its own amount)
// (yamlEdit's probe entry's key)
const PROBE = '__json_place_probe__';
function moveSegs(g, dt, dj, ds) {
  if (!g) return;
  for (let m = 0; m < g.ls.length; m++) { g.ls[m] += dt; g.js[m] += dj; g.je[m] += dj; g.sa[m] += ds; moveSegs(g.kids[m], dt, dj, ds); }
  g.idx += ds; g.tEnd += ds;
}
const firstAtLeast = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };

// An edit to a YAML document, converted where it landed: prev is the last
// conversion (yamlDocument's or this function's answer) of the text before
// the edit, and [from, to) the edit's span in that text. The edit goes down
// prev.segs to the smallest kept block map or list whose one entry holds it;
// only the entries it touches there are converted -- their new text alone,
// as a document of the same kind at the same column and JSON indent -- and
// spliced into the JSON text and the positions, the rest moved. The answer
// is yamlDocument's for the new text, exactly (tests/yaml.test.mjs checks it
// against a full conversion), plus jsonEdit: where its JSON differs from
// prev's ([from, to) in prev.text). prev.segs is updated in place: the
// answer replaces prev. null: the edit needs a full conversion -- it touched
// the text before the first entry, or an anchor or alias, or the text has a
// parse error; the new entries have one, or an anchor or alias, a document marker, a key repeated
// outside them, another kind or column, or none at all.
export function yamlEdit(Y, prev, prevText, text, from, to, maxLen = Infinity) {
  const G = prev.segs;
  if (!G || from < G.root.ls[0]) return null;
  const delta = text.length - prevText.length, hiOff = Math.max(from, to);
  const find = (g, off) => { let lo = 0, hi = g.ls.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.ls[m] <= off) lo = m; else hi = m - 1; } return lo; };
  // (an edit ending AT an entry's start touches it too: a deleted line break
  // joins it to the line before)
  let C = G.root, regionEnd = prevText.length, i, j;
  const chain = [];
  for (;;) {
    i = find(C, from); j = find(C, hiOff);
    const D = i === j ? C.kids[i] : null;
    if (!D || from < D.ls[0]) break;
    chain.push([C, i]);
    if (i + 1 < C.ls.length) regionEnd = C.ls[i + 1];
    C = D;
  }
  const n = C.ls.length, base = C.ls[i];
  const oldEnd = j + 1 < n ? C.ls[j + 1] : regionEnd, end = oldEnd + delta;
  // (the converted piece must end at a line start: the next entry's line whole)
  if (end < text.length && text.charCodeAt(end - 1) !== 10) return null;
  const an = firstAtLeast(G.anchors, base);
  if (an < G.anchors.length && G.anchors[an] < oldEnd) return null;
  const piece = text.slice(base, end);
  // (a document marker or directive in it splits or changes the whole text)
  if (/^(?:---|\.\.\.)(?:[ \t\r\n]|$)|^%/m.test(piece)) return null;
  // (text follows: the piece is converted with a probe entry after it -- one
  // more sibling at its column. The probe read as its own entry shows the
  // new entries close where they end; an unclosed quote the library takes
  // without a parse error would swallow it, as it would the text after.)
  const probe = end < text.length ? ' '.repeat(C.col) + (C.kind === 'map' ? `${PROBE}: 0\n` : '- 0\n') : '';
  const sub = yamlDocument(Y, piece + probe, maxLen, { pad: C.pad, minSpan: G.minSpan });
  const SG = sub.segs, sg = SG && SG.root;
  if (!sg || SG.anchors.length || sub.documents !== 1 || sg.kind !== C.kind || sg.col !== C.col) return null;
  const k = sg.ls.length - (probe ? 1 : 0);
  if (k < 1 || (probe && (sg.ls[k] !== piece.length || (sg.keys && sg.keys[k] !== PROBE)))) return null;
  const newKeys = sg.keys && sg.keys.slice(0, k);
  // (the new keys must not repeat a key outside the edited entries)
  if (C.keys) {
    const leaving = new Map();
    for (let m = i; m <= j; m++) leaving.set(C.keys[m], (leaving.get(C.keys[m]) || 0) + 1);
    for (const key of newKeys) if ((C.keyCount.get(key) || 0) - (leaving.get(key) || 0) > 0) return null;
  }
  // the JSON: the edited entries' piece replaced by the new entries' piece
  const o0 = C.js[i], o1 = C.je[j];
  const frag = sub.text.slice(sg.js[0], sg.je[k - 1]);
  const json = prev.text.slice(0, o0) + frag + prev.text.slice(o1);
  if (json.length > maxLen) throw new Error('YAML: the JSON it makes is too large');
  const jd = frag.length - (o1 - o0);
  // where the JSON changed, narrowed to what differs: the compact tree can
  // splice just that (editCompact)
  let pre = 0, suf = 0;
  const fl = frag.length, ol = o1 - o0;
  while (pre < fl && pre < ol && frag.charCodeAt(pre) === prev.text.charCodeAt(o0 + pre)) pre++;
  while (suf < fl - pre && suf < ol - pre && frag.charCodeAt(fl - 1 - suf) === prev.text.charCodeAt(o1 - 1 - suf)) suf++;
  // the positions: the new entries' (moved to where they are), the rest's
  // after them moved by the edit's length change
  const P = prev.src, T = P.start.length;
  const a = C.sa[i], b = j + 1 < n ? C.sa[j + 1] : C.tEnd;
  const sa0 = sg.sa[0], subT = probe ? sg.sa[k] : sub.src.start.length; // (not the probe's)
  const sd = (subT - sa0) - (b - a), T2 = T + sd;
  const S = new Int32Array(T2), E = new Int32Array(T2), K = new Int32Array(T2);
  S.set(P.start.subarray(0, a)); E.set(P.end.subarray(0, a)); K.set(P.key.subarray(0, a));
  for (let x = sa0, y = a; x < subT; x++, y++) {
    S[y] = sub.src.start[x] + base; E[y] = sub.src.end[x] + base;
    K[y] = sub.src.key[x] < 0 ? -1 : sub.src.key[x] + base;
  }
  for (let x = b, y = a + subT - sa0; x < T; x++, y++) {
    S[y] = P.start[x] + delta; E[y] = P.end[x] + delta;
    K[y] = P.key[x] < 0 ? -1 : P.key[x] + delta;
  }
  // the collection's entries: the edited ones replaced by the new, the rest
  // (and all kept below them) moved
  const n2 = n - (j - i + 1) + k, jsd = o0 - sg.js[0], sad = a - sa0;
  const ls = new Int32Array(n2), js = new Int32Array(n2), je = new Int32Array(n2), sa = new Int32Array(n2), kids = new Array(n2);
  ls.set(C.ls.subarray(0, i)); js.set(C.js.subarray(0, i)); je.set(C.je.subarray(0, i)); sa.set(C.sa.subarray(0, i));
  for (let m = 0; m < i; m++) kids[m] = C.kids[m];
  for (let m = 0; m < k; m++) {
    ls[i + m] = sg.ls[m] + base; js[i + m] = sg.js[m] + jsd; je[i + m] = sg.je[m] + jsd; sa[i + m] = sg.sa[m] + sad;
    kids[i + m] = sg.kids[m]; moveSegs(sg.kids[m], base, jsd, sad);
  }
  for (let m = j + 1, y = i + k; m < n; m++, y++) {
    ls[y] = C.ls[m] + delta; js[y] = C.js[m] + jd; je[y] = C.je[m] + jd; sa[y] = C.sa[m] + sd;
    kids[y] = C.kids[m]; moveSegs(C.kids[m], delta, jd, sd);
  }
  if (C.keys) {
    const keyCount = C.keyCount;
    for (let m = i; m <= j; m++) { const c = keyCount.get(C.keys[m]) - 1; if (c) keyCount.set(C.keys[m], c); else keyCount.delete(C.keys[m]); }
    for (const key of newKeys) keyCount.set(key, 1);
    C.keys = C.keys.slice(0, i).concat(newKeys, C.keys.slice(j + 1));
  }
  Object.assign(C, { ls, js, je, sa, kids, tEnd: C.tEnd + sd });
  // (its range: from its first entry to its last value's end)
  if (i === 0) S[C.idx] = sub.src.start[0] + base;
  E[C.idx] = E[sa[n2 - 1]];
  // the collections around it: the entries after the edited one moved, its
  // JSON end moved, their ends again
  for (let c = chain.length - 1; c >= 0; c--) {
    const [A, m] = chain[c];
    A.je[m] += jd;
    for (let x = m + 1; x < A.ls.length; x++) { A.ls[x] += delta; A.js[x] += jd; A.je[x] += jd; A.sa[x] += sd; moveSegs(A.kids[x], delta, jd, sd); }
    A.tEnd += sd;
    E[A.idx] = E[A.sa[A.sa.length - 1]];
  }
  for (let x = firstAtLeast(G.anchors, oldEnd); x < G.anchors.length; x++) G.anchors[x] += delta;
  // the problems (warnings, values JSON cannot hold: none of them a parse
  // error): the edited entries' replaced by the new ones', those after moved
  // by the edit's length and lines
  const pe = prev.errors;
  let errors = pe;
  const subErrors = sub.errors.filter((x) => x.offset < piece.length);
  if (pe.length || subErrors.length) {
    const lines = (t, a0, a1) => { let c = 0; for (let x = t.indexOf('\n', a0); x >= 0 && x < a1; x = t.indexOf('\n', x + 1)) c++; return c; };
    let e0 = 0, e1;
    while (e0 < pe.length && pe[e0].offset < base) e0++;
    for (e1 = e0; e1 < pe.length && pe[e1].offset < oldEnd; e1++);
    const baseLine = subErrors.length ? lines(text, 0, base) : 0;
    const dl = e1 < pe.length ? lines(text, base, end) - lines(prevText, base, oldEnd) : 0;
    errors = pe.slice(0, e0).concat(
      subErrors.map((x) => ({ ...x, offset: x.offset + base, line: x.line + baseLine })),
      pe.slice(e1).map((x) => ({ ...x, offset: x.offset + delta, line: x.line + dl })));
  }
  return { text: json, jsonEdit: [o0 + pre, o1 - suf], src: { start: S, end: E, key: K }, errors, documents: 1, segs: G };
}

// Format for a YAML document: the yaml library writes each document again
// (indent, spacing; comments, anchors, quoting style and block scalars kept),
// joined as they were (its "---" and "..." markers are kept). Refuses a text
// with errors, as Format refuses JSON with errors.
export function formatYaml(Y, text, indent = 2) {
  const docs = [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: true })];
  if (docs.some((d) => d.errors.length)) throw new Error('YAML: fix the problems before formatting');
  return docs.map((d) => d.toString({ indent, lineWidth: 0, flowCollectionPadding: false })).join('');
}

// a string as a YAML scalar: plain when it cannot read as anything else (a
// word, a path, a dotted name), else JSON's double-quoted form, which YAML
// reads the same (its escapes are YAML's too)
const RESERVED = /^(true|false|null|yes|no|on|off|y|n|~)$/i;
export function yamlString(s) {
  return /^[A-Za-z_/][A-Za-z0-9_ ./@-]*$/.test(s) && !/ $/.test(s) && !RESERVED.test(s) ? s : JSON.stringify(s);
}

// a JSON tree (parse()'s, or the compact tree's view: type, children, key,
// node, raw, value) -> YAML text, block style, 2-space indent
export function jsonToYaml(root) {
  const out = [];
  const leaf = (n) => {
    switch (n.type) {
      case 'string': return yamlString(n.value);
      case 'number': return n.raw;
      case 'boolean': return String(n.value);
      case 'null': return 'null';
      case 'object': return '{}';
      case 'array': return '[]';
      default: throw new Error('the document has errors: fix them before exporting');
    }
  };
  const open = (n) => (n.type === 'object' || n.type === 'array') && n.children.length > 0;
  // a container's lines at `pad`; its first line's indent is replaced by
  // `first` (a list item's "- " puts its value's first line beside it)
  const block = (n, pad, first) => {
    let lead = first;
    const line = (s) => { out.push(lead + s); lead = pad; };
    if (n.type === 'object') {
      for (const m of n.children) {
        const k = yamlString(m.key ?? '');
        if (open(m.node)) { line(k + ':\n'); block(m.node, pad + '  ', pad + '  '); }
        else line(`${k}: ${leaf(m.node)}\n`);
      }
    } else {
      for (const c of n.children) {
        if (open(c)) block(c, pad + '  ', lead + '- ');
        else line(`- ${leaf(c)}\n`);
        lead = pad;
      }
    }
  };
  if (open(root)) block(root, '', '');
  else out.push(leaf(root) + '\n');
  return out.join('');
}
