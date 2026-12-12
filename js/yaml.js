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
export function yamlDocument(Y, text, maxLen = Infinity) {
  const lc = new Y.LineCounter();
  const docs = [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: true, lineCounter: lc })];
  const errors = [];
  const report = (message, offset, severity = 'error') => {
    const p = lc.linePos(offset);
    errors.push({ message, line: p.line, col: p.col, offset, severity });
  };
  for (const d of docs) {
    for (const e of d.errors) report(e.message.split('\n')[0].replace(/:$/, ''), e.pos[0]);
    for (const w of d.warnings) report(w.message.split('\n')[0].replace(/:$/, ''), w.pos[0], 'warning');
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
  // node's value at [s, e) (fixed: inside an alias, every value is the alias)
  const emit = (doc, node, pad, active, s, e, k, fixed) => {
    if (Y.isAlias(node)) {
      const target = node.resolve(doc);
      if (!target || active.has(target)) {
        report(target ? 'a recursive alias has no JSON form (null here)' : `an alias to no anchor (null here)`, node.range[0]);
        at(s, e, k); put('null'); return;
      }
      active.add(target);
      emit(doc, target, pad, active, s, e, k, true);
      active.delete(target);
      return;
    }
    at(s, e, k);
    if (node == null) { put('null'); return; }
    if (Y.isScalar(node)) { put(scalar(node)); return; }
    const inner = pad + '  ';
    const where = (n) => (fixed || !n || !n.range ? [s, e] : [n.range[0], n.range[1]]);
    if (Y.isMap(node) || Y.isPair(node)) {
      const pairs = Y.isPair(node) ? [node] : node.items; // (a pair in a flow list: a one-key map)
      if (!pairs.length) { put('{}'); return; }
      put('{\n');
      pairs.forEach((p, i) => {
        put(inner + JSON.stringify(keyText(doc, p.key)) + ': ');
        const kr = p.key && p.key.range;
        let [vs, ve] = where(p.value);
        // (no value -- `key:` -- is null, at its key)
        if (!fixed && kr && (!p.value || vs === ve)) [vs, ve] = [kr[0], kr[1]];
        emit(doc, p.value, inner, active, vs, ve, fixed ? k : kr ? kr[0] : vs, fixed);
        put(i < pairs.length - 1 ? ',\n' : '\n');
      });
      put(pad + '}');
      return;
    }
    if (Y.isSeq(node)) {
      if (!node.items.length) { put('[]'); return; }
      put('[\n');
      node.items.forEach((it, i) => {
        put(inner);
        const [vs, ve] = where(it);
        emit(doc, it, inner, active, vs, ve, -1, fixed);
        put(i < node.items.length - 1 ? ',\n' : '\n');
      });
      put(pad + ']');
      return;
    }
    report('a node JSON cannot hold (null here)', node.range ? node.range[0] : s);
    put('null');
  };
  const docRange = (d) => (d.contents && d.contents.range ? [d.contents.range[0], d.contents.range[1]] : [d.range[0], d.range[0]]);
  if (docs.length === 0) { at(0, 0, -1); put('null'); }
  else if (docs.length === 1) { const [s, e] = docRange(docs[0]); emit(docs[0], docs[0].contents, '', new Set(), s, e, -1, false); }
  else {
    at(0, text.length, -1);
    put('[\n');
    docs.forEach((d, i) => { put('  '); const [s, e] = docRange(d); emit(d, d.contents, '  ', new Set(), s, e, -1, false); put(i < docs.length - 1 ? ',\n' : '\n'); });
    put(']');
  }
  put('\n');
  errors.sort((a, b) => a.offset - b.offset);
  return { text: out.join(''), src: { start: Int32Array.from(S), end: Int32Array.from(E), key: Int32Array.from(K) }, errors, documents: docs.length };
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
