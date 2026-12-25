import { hiddenRe } from './hidden.js';
// json.place paths: a dot/bracket path into the document, the deep-link and
// selection address. Accepts `a.b[0].c` and Hero-style `a.0.b`; keys that are
// not bare identifiers are bracket-quoted. No dependencies.

// (a name JSONPath reads after a dot -- RFC 9535's member-name-shorthand,
// ASCII part: "$schema" bare was refused by the JSONPath box)
const BARE = /^[A-Za-z_][A-Za-z0-9_]*$/;
// (the direction controls a key can hide -- U+202E made "a\u202Eb.c" show as
// another path -- written as escapes, which parsePath reads back)
// (and the invisible ones: "a\u200Bb", "a\u2060b" and "ab" were three rows of $["ab"]; ZWJ/ZWNJ kept, in emoji and scripts)
const BIDI = hiddenRe(); // (hidden.js: the one list -- the C0 controls in it are JSON's escapes already)
const quoteKey = (k) => JSON.stringify(k).replace(BIDI, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));

// parsePath('a.b[0]["x y"]') -> [{key:'a'},{key:'b'},{index:0},{key:'x y'}]
export function parsePath(str) {
  const parts = [];
  let i = 0;
  // (the root's "$" -- "$", "$.a", "$[0]" -- not a key's: "$schema")
  const s0 = String(str ?? '').trim(), s = s0.replace(/^\$(?:\.|(?=\[)|$)/, '');
  // (a descendant ".." is a query, not a place: $..top read as $.top, a link selected it unsaid)
  if (/^\$\.\./.test(s0)) throw new Error('".." (any depth) is a JSONPath query, not a path');
  while (i < s.length) {
    if (s[i] === '.') { if (s[i + 1] === '.') throw new Error('".." (any depth) is a JSONPath query, not a path'); i++; continue; }
    if (s[i] === '[') {
      i++;
      if (s[i] === '"' || s[i] === "'") {
        const q = s[i], at = i++;
        let key = '';
        while (i < s.length && s[i] !== q) {
          if (s[i] === '\\' && i + 1 < s.length) { key += s[i + 1]; i += 2; }
          else key += s[i++];
        }
        // (a "..." key is a JSON string, as formatPath writes it: its escapes)
        if (q === '"') { try { key = JSON.parse(s.slice(at, i + 1)); } catch { /* as read */ } }
        // (a '...' key's escapes too, as RFC 9535 reads them: $['a\nb'] is a line break, it read "anb")
        else { try { key = JSON.parse('"' + s.slice(at + 1, i).replace(/\\'/g, "'").replace(/(^|[^\\])((?:\\\\)*)"/g, '$1$2\\"') + '"'); } catch { /* as read */ } }
        if (i >= s.length) throw new Error(`no closing ${q} in "[${s.slice(at)}"`); // (["a[b cut: read as the key, unsaid)
        i++; // closing quote
        if (s[i] !== ']') throw new Error(`no ] after [${s.slice(at, i)}`); // (["a"x] read as a then x])
        i++;
        parts.push({ key });
      } else {
        let num = '';
        while (i < s.length && s[i] !== ']') num += s[i++];
        if (s[i] !== ']') throw new Error(`no ] after "[${num}"`); // (a.b[ read as a.b[0], unsaid)
        i++;
        const n = Number(num);
        if (!/^\s*\d+\s*$/.test(num) || !Number.isInteger(n) || n < 0) throw new Error(`bad array index "${num}"`); // ("[]": Number('') is 0)
        parts.push({ index: n });
      }
      continue;
    }
    let key = '';
    while (i < s.length && s[i] !== '.' && s[i] !== '[') key += s[i++];
    if (key === '') continue;
    // (dotted: perhaps an object's key "0" -- the page tries it as one where no index fits; not enumerable, a part as before)
    if (/^\d+$/.test(key)) parts.push(Object.defineProperty({ index: Number(key) }, 'dotted', { value: true }));
    else parts.push({ key });
  }
  return parts;
}

export function formatPath(parts) {
  let out = '';
  for (const p of parts) {
    if (p.index !== undefined) out += `[${p.index}]`;
    else if (BARE.test(p.key)) out += (out ? '.' : '') + p.key;
    else out += `[${quoteKey(p.key)}]`;
  }
  return out;
}

// the path as shown to people, JSONPath-style: '$', '$.a.b', '$[1]', '$["x y"]'
export function jsonPath(parts) {
  const f = formatPath(parts);
  return '$' + (f === '' || f[0] === '[' ? f : '.' + f);
}

// resolvePath returns the node at the path, or null.
// A repeated key (an error, but a document can have one): a part names the
// nth member with its key, { key, nth }, nth only past the first -- so a
// second "a" is itself, not the first one again. Paths as shown (formatPath,
// jsonPath) cannot say which; partsKey can, for what keys on a node.
const KEYPOS = new WeakMap();
function keyPositions(children) {
  let m = KEYPOS.get(children);
  if (!m) {
    m = new Map();
    children.forEach((c, i) => { const k = c.key ?? ''; const a = m.get(k); if (a) a.push(i); else m.set(k, [i]); });
    KEYPOS.set(children, m);
  }
  return m;
}
// the last member with key (as a plain value has it: JSON.parse keeps a
// repeated key's last): { i, nth }, or null
export function lastMember(children, key) {
  const a = keyPositions(children).get(key);
  return a ? { i: a[a.length - 1], nth: a.length - 1 } : null;
}
// the position of an object's nth member with key, or -1
export function memberAt(children, key, nth = 0) {
  const a = keyPositions(children).get(key);
  return a && nth < a.length ? a[nth] : -1;
}
// the part naming an object's member at position i
// position i's place in a key's positions (ascending), searched -- indexOf
// was quadratic over a key repeated 600k times (the graph: ~14 s)
export function placeIn(a, i) {
  let lo = 0, hi = a.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (a[mid] < i) lo = mid + 1; else hi = mid; }
  return a[lo] === i ? lo : -1;
}
export function keyPart(children, i) {
  const key = children[i].key ?? '', a = keyPositions(children).get(key);
  const nth = a.length > 1 ? placeIn(a, i) : 0;
  return nth > 0 ? { key, nth } : { key };
}
// formatPath, and which member of a repeated key: a node's identity
export function partsKey(parts) {
  const f = formatPath(parts);
  return parts.some((p) => p.nth) ? f + '\u0001' + parts.map((p) => p.nth || 0).join(',') : f;
}

export function resolvePath(root, parts) {
  let node = root;
  for (const p of parts) {
    if (!node) return null;
    if (p.index !== undefined) {
      if (node.type !== 'array' || p.index >= node.children.length) return null;
      node = node.children[p.index];
    } else {
      if (node.type !== 'object') return null;
      const i = memberAt(node.children, p.key, p.nth || 0);
      if (i < 0) return null;
      node = node.children[i].node;
    }
  }
  return node ?? null;
}

// pathOf builds the parts from root to a target node (identity compare).
export function pathOf(root, target) {
  const parts = [];
  if (find(root, target, parts)) return parts;
  return null;
  function find(node, target, acc) {
    if (node === target) return true;
    if (node.type === 'object') {
      for (let i = 0; i < node.children.length; i++) {
        acc.push(keyPart(node.children, i));
        if (find(node.children[i].node, target, acc)) return true;
        acc.pop();
      }
    } else if (node.type === 'array') {
      for (let i = 0; i < node.children.length; i++) {
        acc.push({ index: i });
        if (find(node.children[i], target, acc)) return true;
        acc.pop();
      }
    }
    return false;
  }
}

// a JSON Pointer (RFC 6901, as Ajv's instancePath gives it) -> parts, read
// against the plain value it points into: a segment is an index where the
// value there is an array, a key otherwise ("/0" in an object is key "0")
export function pointerParts(value, pointer) {
  const parts = [];
  if (!pointer) return parts;
  let cur = value;
  for (const raw of pointer.split('/').slice(1)) {
    const seg = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(cur)) { parts.push({ index: Number(seg) }); cur = cur[Number(seg)]; }
    else { parts.push({ key: seg }); cur = cur != null && typeof cur === 'object' && Object.hasOwn(cur, seg) ? cur[seg] : undefined; }
  }
  return parts;
}

