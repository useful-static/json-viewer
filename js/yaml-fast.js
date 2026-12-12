// json.place YAML fast path: yamlDocument's answer (js/yaml.js) for the
// common YAML -- block maps and lists, plain and quoted one-line scalars,
// literal and folded block scalars ("|", ">", "-" or "+"), one-line flow lists
// and maps, comments, one document or several between "---" lines -- read
// here directly in one pass, writing the JSON as it reads (in ~10-18% of the
// yaml library's time); null for anything else (an anchor, alias, tag, a block
// scalar's indentation digit, multi-line plain or quoted scalar, "...",
// directive, tab, duplicate key, a number
// the core schema reads in a way not handled here, anything the library
// would warn about or reject), and the library converts it. Its answer must
// be the library path's exactly (tests/yaml-fast.test.mjs: generated and
// mutated documents, side by side).

// a JSON number, which is also a YAML 1.2 core-schema number spelled the same
const JSON_NUM = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const INT = /^[-+]?[0-9]+$/;
const CANON_INT = /^(?:0|-?[1-9][0-9]*)$/;
// (every core-schema number: one not read here makes the whole text the library's)
const CORE_NUM = /^(?:[-+]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const NULLS = new Set(['~', 'null', 'Null', 'NULL']);
const TRUES = new Set(['true', 'True', 'TRUE']), FALSES = new Set(['false', 'False', 'FALSE']);
// (a text this path does not read at all)
const NOT_HERE = /[\t\r\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ufeff]|^\.\.\.(?=[ \n]|$)|^%|<</m;

// (a document marker)
const MARK = /^---(?=[ \n]|$)/gm;

const BAIL = { bail: true };
const bail = () => { throw BAIL; };

// the text being read; NLS: the line start of nextContent's answer; NEXT:
// the next content after a node (-1: the end); DOC: a "---" ending the
// document there (-1: none)
let T = '', N = 0, NLS = 0, NEXT = -1, DOC = -1;

// a plain scalar's JSON (value) or its key text (key)
function plain(s, key) {
  // (a letter other than these starts neither a number, a null nor a bool)
  const c = s.charCodeAt(0);
  if (((c >= 97 && c <= 122) || (c >= 65 && c <= 90)) && !'nNtTfF'.includes(s[0])) return key ? s : JSON.stringify(s);
  if (CANON_INT.test(s)) return s; // (String(BigInt(s)) is s)
  if (NULLS.has(s)) return 'null';
  if (TRUES.has(s)) return 'true';
  if (FALSES.has(s)) return 'false';
  if (INT.test(s)) return String(BigInt(s));
  if (JSON_NUM.test(s)) { const v = Number(s); if (!Number.isFinite(v)) bail(); return key ? String(v) : s; }
  if (CORE_NUM.test(s)) bail();
  return key ? s : JSON.stringify(s);
}

const sep = (p) => p >= N || T.charCodeAt(p) === 32 || T.charCodeAt(p) === 10;
const eol = (p) => { const nl = T.indexOf('\n', p); return nl < 0 ? N : nl; };
const isMarker = (p) => T.charCodeAt(p) === 45 && T.charCodeAt(p + 1) === 45 && T.charCodeAt(p + 2) === 45 && sep(p + 3);
// the next content line's first character from p (a line start), or -1 (the
// end, or a document marker: DOC)
function nextContent(p) {
  while (p < N) {
    let x = p;
    while (x < N && T.charCodeAt(x) === 32) x++;
    if (x >= N) return -1;
    const c = T.charCodeAt(x);
    if (x === p && c === 45 && isMarker(x)) { DOC = x; return -1; }
    if (c === 10) { p = x + 1; continue; }
    if (c === 35) { p = eol(x) + 1; continue; }
    NLS = p;
    return x;
  }
  return -1;
}
// from p to the line's end: spaces, then a comment or nothing
function restOfLine(p) {
  let q = p;
  while (q < N && T.charCodeAt(q) === 32) q++;
  // (a comment only after a space)
  if (q < N && T.charCodeAt(q) !== 10 && !(T.charCodeAt(q) === 35 && q > p)) bail();
  return eol(q);
}

// quoted scalars, on one line: the end after the closing quote; QV: the value
let QV = '';
const ESC = { '\\': '\\', '"': '"', '/': '/', n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', 0: '\0' };
function dquoted(p) {
  let out = '', q = p + 1, from = q;
  for (;;) {
    if (q >= N) bail();
    const c = T.charCodeAt(q);
    if (c === 34) break;
    if (c === 10) bail();
    if (c === 92) {
      out += T.slice(from, q);
      const d = T[q + 1];
      if (d === 'u') {
        const h = T.slice(q + 2, q + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(h)) bail();
        out += String.fromCharCode(parseInt(h, 16)); q += 6;
      } else if (d !== undefined && Object.prototype.hasOwnProperty.call(ESC, d)) { out += ESC[d]; q += 2; }
      else bail();
      from = q;
      continue;
    }
    q++;
  }
  QV = out + T.slice(from, q);
  return q + 1;
}
function squoted(p) {
  let out = '', q = p + 1, from = q;
  for (;;) {
    if (q >= N) bail();
    const c = T.charCodeAt(q);
    if (c === 10) bail();
    if (c === 39) {
      if (T.charCodeAt(q + 1) === 39) { out += T.slice(from, q + 1); q += 2; from = q; continue; }
      break;
    }
    q++;
  }
  QV = out + T.slice(from, q);
  return q + 1;
}
const quoted = (p) => (T.charCodeAt(p) === 34 ? dquoted(p) : squoted(p));

// (a plain scalar may not start with these)
const PLAIN_NOT_FIRST = new Set([...'-?:,[]{}#&*!|>\'"%@`']);
const FLOW_STOP = new Set([...',[]{}']);
// (a "-" may start one when what follows it is not a space -- or, in a flow, an indicator)
const badFirst = (p, flow) => PLAIN_NOT_FIRST.has(T[p]) && !(T[p] === '-' && p + 1 < N && !sep(p + 1) && !(flow && FLOW_STOP.has(T[p + 1])));

// a block map's key at p: true, and KE (its end), KT (its text), KC (its
// colon); false when there is none
let KE = 0, KT = '', KC = 0;
function keyAt(p) {
  const c = T.charCodeAt(p);
  if (c === 34 || c === 39) {
    let q;
    try { q = quoted(p); } catch { return false; }
    if (T.charCodeAt(q) !== 58 || !sep(q + 1)) return false;
    KE = q; KT = QV; KC = q;
    return true;
  }
  if (badFirst(p, false)) return false;
  const end = eol(p);
  let q = p;
  for (; q < end; q++) {
    const d = T.charCodeAt(q);
    if (d === 58 && sep(q + 1)) break;
    if (d === 35 && T.charCodeAt(q - 1) === 32) return false;
  }
  if (q >= end || q - p > 1000) return false;
  let ke = q;
  while (T.charCodeAt(ke - 1) === 32) ke--;
  const s = T.slice(p, ke);
  for (let i = 0; i < s.length; i++) if (FLOW_STOP.has(s[i])) bail();
  KE = ke; KT = plain(s, true); KC = q;
  return true;
}

// -- the JSON, written as the text is read ---------------------------------
// (as yamlDocument writes it: pretty, 2-space indent; src per value, pre-order)
let out = [], len = 0, maxLen = Infinity, minSpan = 16384;
const put = (s) => {
  len += s.length;
  if (len > maxLen) throw new Error('YAML: the JSON it makes is too large (aliases expanding?)');
  out.push(s);
};
let cap = 0, S = null, E = null, K = null, nv = 0;
const grow = (a, n) => { const b = new Int32Array(n); b.set(a); return b; };
const at = (s, e, k) => {
  if (nv === cap) { cap *= 2; S = grow(S, cap); E = grow(E, cap); K = grow(K, cap); }
  S[nv] = s; E[nv] = e; K[nv] = k; nv++;
};
const PADS = [];
const pad = (n) => PADS[n] ?? (PADS[n] = ' '.repeat(n));
let QK = new Map(); // (a key's JSON: keys repeat)
const qk = (kt) => { let q = QK.get(kt); if (q === undefined) { q = JSON.stringify(kt); if (QK.size < 65536) QK.set(kt, q); } return q; };

// The kept entries of the collections being read, on one stack (each
// collection's are on top while it reads; its segs take them when it keeps
// its entries -- yamlDocument's "segs" -- and it pops them): line start,
// JSON start and end, first src index, key, the value's segs.
let ecap = 0, EL = null, EJ = null, EJE = null, ES = null, EK = [], EKID = [], ep = 0;
function pushEntry(l, j0, j1, s0, kt, kid) {
  if (ep === ecap) { ecap *= 2; EL = grow(EL, ecap); EJ = grow(EJ, ecap); EJE = grow(EJE, ecap); ES = grow(ES, ecap); }
  EL[ep] = l; EJ[ep] = j0; EJE[ep] = j1; ES[ep] = s0; EK[ep] = kt; EKID[ep] = kid; ep++;
}
// every key of the maps being read, for their duplicates
let DK = [], dp = 0;
function duplicate(base, kt) {
  for (let i = base; i < dp; i++) if (DK[i] === kt) return true;
  DK[dp++] = kt;
  return false;
}
let ROOT_IDX = -1;
// segs for the collection at src index idx, its entries from the stack's base
function segsOf(idx, isSeq, col, padN, base) {
  if (!(idx === ROOT_IDX || E[idx] - S[idx] >= minSpan)) return null;
  const keys = isSeq ? null : EK.slice(base, ep);
  return {
    kind: isSeq ? 'seq' : 'map', col, pad: padN, idx, tEnd: nv,
    ls: EL.slice(base, ep), js: EJ.slice(base, ep), je: EJE.slice(base, ep), sa: ES.slice(base, ep),
    keys, keyCount: keys ? new Map(keys.map((k) => [k, 1])) : null, kids: EKID.slice(base, ep),
  };
}
// (an entry kept: its indicator alone at the start of its line, at the
// collection's column, after the previous entry's line and value)
const blankBefore = (l, a) => { for (let x = l; x < a; x++) if (T.charCodeAt(x) !== 32) return false; return true; };

// a one-line flow scalar or collection at p, written; its end
function flowValue(p, padN, k) {
  const c = T[p];
  if (c === '[' || c === '{') {
    const isMap = c === '{', close = isMap ? '}' : ']', idx = nv;
    at(p, 0, k);
    let q = p + 1;
    while (T.charCodeAt(q) === 32) q++;
    if (T[q] === close) { put(isMap ? '{}' : '[]'); E[idx] = q + 1; return q + 1; }
    const inner = pad(padN + 2), dbase = dp;
    put(isMap ? '{\n' : '[\n');
    for (let i = 0; ; i++) {
      if (i) put(',\n');
      if (isMap) {
        const k0 = q;
        let kt, ke;
        if (T[q] === '"' || T[q] === "'") { ke = quoted(q); kt = QV; }
        else {
          ke = q;
          if (badFirst(q, true)) bail();
          while (ke < N && !FLOW_STOP.has(T[ke]) && T.charCodeAt(ke) !== 58 && T.charCodeAt(ke) !== 10 && T.charCodeAt(ke) !== 35) ke++;
          if (T.charCodeAt(ke) !== 58) bail();
          let e = ke;
          while (T.charCodeAt(e - 1) === 32) e--;
          if (e === q) bail();
          kt = plain(T.slice(q, e), true); ke = e;
        }
        if (T.charCodeAt(ke) !== 58 || T.charCodeAt(ke + 1) !== 32) bail();
        if (duplicate(dbase, kt)) bail();
        q = ke + 2;
        while (T.charCodeAt(q) === 32) q++;
        put(inner + qk(kt) + ': ');
        q = flowValue(q, padN + 2, k0);
      } else {
        put(inner);
        q = flowValue(q, padN + 2, -1);
      }
      while (T.charCodeAt(q) === 32) q++;
      if (T[q] === ',') { q++; while (T.charCodeAt(q) === 32) q++; if (T[q] === ']' || T[q] === '}' || T[q] === ',') bail(); continue; }
      if (T[q] === close) break;
      bail();
    }
    dp = dbase;
    put('\n' + pad(padN) + close);
    E[idx] = q + 1;
    return q + 1;
  }
  if (c === '"' || c === "'") { const e = quoted(p); at(p, e, k); put(JSON.stringify(QV)); return e; }
  if (p >= N || badFirst(p, true)) bail();
  let q = p;
  while (q < N && !FLOW_STOP.has(T[q])) {
    const d = T.charCodeAt(q);
    if (d === 10 || d === 35 || d === 58) bail();
    q++;
  }
  let e = q;
  while (T.charCodeAt(e - 1) === 32) e--;
  if (e === p) bail();
  at(p, e, k); put(plain(T.slice(p, e), false));
  return q;
}

// a block scalar ("|" or ">", a chomping "-" or "+", no indentation digit)
// at p, its content deeper than col, written; NEXT after it
function blockScalar(p, col, k) {
  const folded = T.charCodeAt(p) === 62;
  let q = p + 1, chomp = 0; // (-1 strip, 0 clip, 1 keep)
  if (T.charCodeAt(q) === 45) { chomp = -1; q++; } else if (T.charCodeAt(q) === 43) { chomp = 1; q++; }
  if (!sep(q)) bail();
  const he = restOfLine(q);
  if (he >= N) bail();
  // its lines: empty ones ('' -- spaces only, no more than its indent) and
  // content ones, from the first line under the header to the last content
  // line; then how many empty lines follow, and where the next line starts
  const lines = [];
  let ind = -1, pos = he + 1, last = 0, lastEnd = -1, leadMax = 0, nl = true;
  while (pos < N) {
    let x = pos;
    while (x < N && T.charCodeAt(x) === 32) x++;
    const le = eol(x);
    if (x >= N || T.charCodeAt(x) === 10) {
      // (spaces ending the text: not a line -- where "|+" ends then, the library's)
      if (le >= N) { if (chomp === 1 || x - pos > ind) bail(); break; }
      if (ind < 0) { if (x - pos > leadMax) leadMax = x - pos; } else if (x - pos > ind) bail();
      lines.push('');
      pos = le + 1;
      continue;
    }
    if (ind < 0) {
      if (x - pos <= col) break;
      ind = x - pos;
      if (leadMax > ind) bail();
    } else if (x - pos < ind) break;
    lines.push(T.slice(pos + ind, le));
    last = lines.length;
    lastEnd = le < N ? le + 1 : N;
    nl = le < N;
    pos = le + 1;
  }
  if (ind < 0) bail(); // (an empty one)
  const trailing = lines.length - last, after = Math.min(pos, N);
  lines.length = last;
  if (chomp === 1 && (!nl || (after < N && T.charCodeAt(nextContentFrom(after)) === 35))) bail();
  let v;
  if (!folded) v = lines.join('\n');
  else {
    // (a line break between two lines at the indent folds to a space, or is
    // dropped before empty lines; around a more-indented line, kept)
    let i = 0;
    while (lines[i] === '') i++;
    v = '\n'.repeat(i) + lines[i];
    let prevMore = lines[i].charCodeAt(0) === 32;
    for (i++; i < lines.length; ) {
      let e = 0;
      while (lines[i] === '') { e++; i++; }
      const more = lines[i].charCodeAt(0) === 32;
      v += (prevMore || more ? '\n'.repeat(e + 1) : e ? '\n'.repeat(e) : ' ') + lines[i];
      prevMore = more;
      i++;
    }
  }
  if (chomp === 0) v += '\n';
  else if (chomp === 1) v += '\n'.repeat(trailing + 1);
  at(p, chomp === 1 ? after : lastEnd, k);
  put(JSON.stringify(v));
  NEXT = nextContent(after);
  if (NEXT >= 0 && NEXT - NLS > col) bail();
}
// (the first non-space at or after line start p)
const nextContentFrom = (p) => { while (T.charCodeAt(p) === 32) p++; return p; };

// a one-line scalar or flow collection at p (block context), written, the
// line then ending; NEXT after it, which may not be deeper than col
function inlineScalar(p, col, padN, k) {
  const c = T[p];
  if (c === '|' || c === '>') { blockScalar(p, col, k); return; }
  let end;
  if (c === '[' || c === '{' || c === '"' || c === "'") end = flowValue(p, padN, k);
  else {
    if (badFirst(p, false)) bail();
    const le = eol(p);
    let q = p;
    for (; q < le; q++) {
      const d = T.charCodeAt(q);
      if (d === 35 && T.charCodeAt(q - 1) === 32) break;
      if (d === 58 && sep(q + 1)) bail();
    }
    let e = q;
    while (T.charCodeAt(e - 1) === 32) e--;
    at(p, e, k); put(plain(T.slice(p, e), false));
    end = e;
  }
  const le = restOfLine(end);
  NEXT = nextContent(le + 1);
  if (NEXT >= 0 && NEXT - NLS > col) bail();
}

const isDash = (p) => T.charCodeAt(p) === 45 && sep(p + 1);

// a block collection whose first entry is at x (column col, on the line
// starting at ls), written; its segs or null; NEXT after it
function collection(x, ls, col, padN, k) {
  return isDash(x) ? seq(x, ls, col, padN, k) : map(x, ls, col, padN, k);
}
// a node starting mid-line at p (after "- "): a collection there, or a scalar
function inlineNode(p, ls, parentCol, padN, k) {
  if (isDash(p) || keyAt(p)) return collection(p, ls, p - ls, padN, k);
  inlineScalar(p, parentCol, padN, k);
  return null;
}
function seq(x, ls, col, padN, k) {
  const idx = nv, base = ep, inner = pad(padN + 2);
  at(x, 0, k);
  put('[\n');
  let keep = true, prevEnd = -1, lastVal = -1, prevL = -1;
  for (let e = x, i = 0; ; i++) {
    if (i) put(',\n');
    const j0 = len, s0 = nv;
    put(inner);
    let p = e + 1;
    while (p < N && T.charCodeAt(p) === 32) p++;
    const c = p < N ? T.charCodeAt(p) : 10;
    let kid;
    if (c === 10 || c === 35) {
      const nx = nextContent(eol(p) + 1);
      if (nx < 0 || nx - NLS <= col) bail(); // (an empty item)
      kid = collection(nx, NLS, nx - NLS, padN + 2, -1);
    } else kid = inlineNode(p, ls, col, padN + 2, -1);
    lastVal = s0;
    if (keep) {
      if ((i && (ls <= prevL || prevEnd > ls)) || e - ls !== col || !blankBefore(ls, e)) keep = false;
      else { pushEntry(ls, j0, len, s0, null, kid); prevL = ls; }
    }
    prevEnd = E[s0];
    const nx = NEXT;
    if (nx < 0) break;
    const ind = nx - NLS;
    if (ind < col) break;
    if (ind > col) bail();
    if (!isDash(nx)) break; // (the parent's, a map at this column)
    e = nx; ls = NLS;
  }
  put('\n' + pad(padN) + ']');
  E[idx] = E[lastVal];
  const segs = keep ? segsOf(idx, true, col, padN, base) : null;
  ep = base;
  return segs;
}
function map(x, ls, col, padN, k) {
  const idx = nv, base = ep, dbase = dp, inner = pad(padN + 2);
  at(x, 0, k);
  put('{\n');
  let keep = true, prevEnd = -1, lastVal = -1, prevL = -1;
  for (let e = x, i = 0; ; i++) {
    if (i) put(',\n');
    if (!keyAt(e)) bail();
    const kt = KT, ke = KE;
    if (duplicate(dbase, kt)) bail();
    const j0 = len, s0 = nv;
    put(inner + qk(kt) + ': ');
    let p = KC + 1;
    while (p < N && T.charCodeAt(p) === 32) p++;
    const c = p < N ? T.charCodeAt(p) : 10;
    let kid = null;
    if (c === 10 || c === 35) {
      const nx = nextContent(eol(p) + 1);
      if (nx >= 0 && nx - NLS > col) kid = collection(nx, NLS, nx - NLS, padN + 2, e);
      else if (nx >= 0 && nx - NLS === col && isDash(nx)) kid = seq(nx, NLS, col, padN + 2, e);
      else { at(e, ke, e); put('null'); NEXT = nx; } // (no value: null, at its key)
    } else if (isDash(p)) bail();
    else inlineScalar(p, col, padN + 2, e);
    lastVal = s0;
    if (keep) {
      if ((i && (ls <= prevL || prevEnd > ls)) || e - ls !== col || !blankBefore(ls, e)) keep = false;
      else { pushEntry(ls, j0, len, s0, kt, kid); prevL = ls; }
    }
    prevEnd = E[s0];
    const nx = NEXT;
    if (nx < 0) break;
    const ind = nx - NLS;
    if (ind < col) break;
    if (ind > col) bail();
    e = nx; ls = NLS;
  }
  put('\n' + pad(padN) + '}');
  E[idx] = E[lastVal];
  dp = dbase;
  const segs = keep ? segsOf(idx, false, col, padN, base) : null;
  ep = base;
  return segs;
}

// text -> yamlDocument's answer, or null (the library's to convert)
export function fastYaml(text, maxLength = Infinity, { pad: rootPad = 0, minSpan: span = 16384 } = {}) {
  if (NOT_HERE.test(text)) return null;
  T = text; N = text.length; NEXT = -1; maxLen = maxLength; minSpan = span;
  out = []; len = 0; nv = 0; ep = 0; dp = 0;
  cap = 1024; S = new Int32Array(cap); E = new Int32Array(cap); K = new Int32Array(cap);
  ecap = 256; EL = new Int32Array(ecap); EJ = new Int32Array(ecap); EJE = new Int32Array(ecap); ES = new Int32Array(ecap);
  try {
    // (documents: one, its "---" or none; or several, one array)
    DOC = -1;
    let x = nextContent(0), docs = 0;
    const lead = x < 0 ? DOC : -1; // (a "---" before any content)
    if (x < 0 && lead < 0) return null;
    MARK.lastIndex = lead < 0 ? 0 : lead + 3;
    const several = MARK.test(T);
    let segs = null;
    if (several) { ROOT_IDX = -1; minSpan = Infinity; at(0, N, -1); put('[\n'); } else ROOT_IDX = 0;
    for (;;) {
      if (x < 0) {
        // (a "---": the rest of its line, then the document's content)
        const m = DOC;
        DOC = -1;
        const le = restOfLine(m + 3);
        x = nextContent(le + 1);
        if (x < 0) {
          // (an empty document: null, at the end of its "---" alone on its line)
          if (!several || le !== m + 3) bail();
          if (docs++) put(',\n');
          put('  ');
          at(m + 3, m + 3, -1); put('null');
          if (DOC < 0) break;
          continue;
        }
      }
      if (docs++) put(',\n');
      if (several) put('  ');
      DOC = -1;
      segs = collection(x, NLS, x - NLS, several ? 2 : rootPad, -1);
      if (NEXT >= 0) return null;
      if (DOC < 0) break;
      x = -1;
    }
    if (several) put('\n]');
    put('\n');
    return {
      text: out.join(''), src: { start: S.slice(0, nv), end: E.slice(0, nv), key: K.slice(0, nv) }, errors: [], documents: docs,
      segs: segs && !several ? { root: segs, anchors: new Int32Array(0), minSpan } : null,
    };
  } catch (err) {
    if (err === BAIL) return null;
    throw err;
  } finally {
    // (nothing of the text kept between calls)
    T = ''; out = []; S = E = K = EL = EJ = EJE = ES = null; EK = []; EKID = []; DK = []; QK = new Map();
  }
}
