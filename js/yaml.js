// json.place YAML import and export. YAML is a format at the edges, not a
// second document model: an imported YAML text becomes JSON text, which the one
// JSON parser, tree, editor and views then hold; an export writes the JSON tree
// out as YAML. Both run in the worker.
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

// YAML text -> pretty JSON text (2-space indent). Several documents become one
// array of them. Throws an Error naming the line for anything JSON cannot hold
// (.inf, .nan, a key that is a map or list, a recursive alias) or a YAML error.
// maxLen bounds the output (an alias-expansion bomb trips it).
export function yamlToJson(Y, text, maxLen = Infinity) {
  const lc = new Y.LineCounter();
  const docs = [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: true, lineCounter: lc })];
  const where = (node) => (node && node.range ? ` (line ${lc.linePos(node.range[0]).line})` : '');
  for (const d of docs) {
    const err = d.errors[0];
    if (err) throw new Error(`YAML: ${err.message.split('\n')[0].replace(/:$/, '')}`);
  }
  if (!docs.length) throw new Error('YAML: no document');
  const out = [];
  let len = 0;
  const put = (s) => {
    len += s.length;
    if (len > maxLen) throw new Error('YAML: the JSON it makes is too large (aliases expanding?)');
    out.push(s);
  };
  const scalar = (node) => {
    const v = node.value;
    if (typeof v === 'string') return JSON.stringify(v);
    if (typeof v === 'bigint') return String(v);
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error(`YAML: ${node.source ?? v} has no JSON form${where(node)}`);
      return typeof node.source === 'string' && JSON_NUM.test(node.source) ? node.source : JSON.stringify(v);
    }
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean') return String(v);
    return JSON.stringify(String(v));
  };
  const keyOf = (doc, k, active) => {
    if (Y.isAlias(k)) k = k.resolve(doc);
    if (k == null) return 'null'; // `? ` with no key, or an empty one
    if (!Y.isScalar(k)) throw new Error(`YAML: a map or list as a key has no JSON form${where(k)}`);
    return k.value === null || k.value === undefined ? 'null' : String(k.value);
  };
  const emit = (doc, node, pad, active) => {
    if (Y.isAlias(node)) {
      const target = node.resolve(doc);
      if (!target) throw new Error(`YAML: an alias to no anchor${where(node)}`);
      if (active.has(target)) throw new Error(`YAML: a recursive alias has no JSON form${where(node)}`);
      active.add(target);
      emit(doc, target, pad, active);
      active.delete(target);
      return;
    }
    if (node == null) { put('null'); return; }
    if (Y.isScalar(node)) { put(scalar(node)); return; }
    const inner = pad + '  ';
    if (Y.isMap(node) || Y.isPair(node)) {
      const pairs = Y.isPair(node) ? [node] : node.items; // (a pair in a flow list: a one-key map)
      if (!pairs.length) { put('{}'); return; }
      put('{\n');
      pairs.forEach((p, i) => {
        put(inner + JSON.stringify(keyOf(doc, p.key, active)) + ': ');
        emit(doc, p.value, inner, active);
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
        emit(doc, it, inner, active);
        put(i < node.items.length - 1 ? ',\n' : '\n');
      });
      put(pad + ']');
      return;
    }
    throw new Error(`YAML: a node JSON cannot hold${where(node)}`);
  };
  if (docs.length === 1) emit(docs[0], docs[0].contents, '', new Set());
  else {
    put('[\n');
    docs.forEach((d, i) => { put('  '); emit(d, d.contents, '  ', new Set()); put(i < docs.length - 1 ? ',\n' : '\n'); });
    put(']');
  }
  put('\n');
  return { text: out.join(''), documents: docs.length };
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
