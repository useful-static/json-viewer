// json.place YAML fast path: yamlDocument's answer (js/yaml.js) for the
// common YAML -- block maps and lists, plain scalars (over several lines
// too), one-line quoted ones, literal and folded block scalars ("|", ">", "-"
// or "+"), flow lists and maps (over several lines too), comments, one
// document or several between "---" lines, a "%YAML 1.1" or "1.2" directive,
// a closing "...", anchors and aliases, a value on the line below its key, a
// flow collection as the root -- read here directly in one pass, writing the
// JSON as it reads (in ~10-18% of the yaml library's time); null for anything
// else (a tag, an anchored key, a block scalar's indentation
// digit, a multi-line quoted scalar, another directive, tab, duplicate key, a number
// the schema reads in a way not handled here, anything the library
// would warn about or reject), and the library converts it. Its answer must
// be the library path's exactly (tests/yaml-fast.test.mjs: generated and
// mutated documents, side by side).

// a JSON number, which is also a YAML 1.2 core-schema number spelled the same
const JSON_NUM = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/;
const INT = /^[-+]?[0-9]+$/;
const CANON_INT = /^(?:0|-?[1-9][0-9]*)$/;
// (every core-schema number: one not read here makes the whole text the library's)
// A decimal YAML writes and JSON does not -- +1.5, 1., .5, -.0, 007.5,
// +12345678901234567890.5 -- as JSON's text of the same decimal: a double
// rounded the long ones, took 1e-400 to 0 and -.0's sign (null if no such)
const YAML_DEC = /^([-+]?)([0-9]*)(?:\.([0-9]*))?(?:[eE]([-+]?[0-9]+))?$/;
export function decimalJson(s) {
  if (s.includes('_')) s = s.replace(/_/g, ''); // (YAML 1.1's 12_345.5: rounded, as a double)
  if (!/[.eE]/.test(s)) return null;
  const m = YAML_DEC.exec(s);
  if (!m || !(m[2] || m[3])) return null;
  const int = m[2].replace(/^0+(?=\d)/, '') || '0';
  return (m[1] === '-' ? '-' : '') + int + (m[3] ? '.' + m[3] : '') + (m[4] !== undefined ? 'e' + m[4] : '');
}
// A number as a key: its JSON text as a double would write it (1.0 is the key
// "1", as the library has it) -- unless the double loses its digits
// (12345678901234567890123.5 was "1.2345678901234568e+22", 1e400
// "Infinity"): then the exact decimal
export function numberKey(s, v) {
  // (15 characters at most, a normal double: 15 digits at most, which a double
  // keeps -- its own text, without the decimal's work)
  if (typeof s === 'string' && s.length <= 15 && Math.abs(v) >= 2.2250738585072014e-308 && Math.abs(v) < Infinity && !s.includes('_')) return String(v);
  const ex = typeof s === 'string' ? decimalJson(s) : null;
  if (!ex) return String(v);
  const c = canonDecimal(ex);
  if (!Number.isFinite(v)) return c;
  // (1e-400 was the key "0", 2.5e-324 "5e-324": a subnormal or zero double
  // of a decimal with digits -- the decimal)
  if (Math.abs(v) < 2.2250738585072014e-308 && c !== '0') return c;
  return c.replace(/^-/, '').replace(/e.*$/, '').replace('.', '').replace(/^0+/, '').length > 15 ? c : String(v);
}
// An exact decimal ("-0012.3400e5" as decimalJson writes it) as JavaScript
// writes a number -- its digits, no zeros before or after, a plain form from
// 1e-7 to 1e21, else d.ddde+N: one text for one number (1.5e-310 and
// 1.50e-310 were two keys; 12345678901234567890123.5 and .50 one)
// a long decimal digit string plus a small signed delta (|delta| far below it)
function addSmall(digits, delta) {
  if (!delta) return digits;
  const cut = Math.max(0, digits.length - 30);
  let head = digits.slice(0, cut), t = BigInt(digits.slice(cut)) + BigInt(delta);
  const W = 10n ** BigInt(digits.length - cut);
  let carry = 0;
  if (t >= W) { t -= W; carry = 1; } else if (t < 0n) { t += W; carry = -1; }
  if (carry) {
    const h = head.split(''); let i = h.length - 1;
    while (i >= 0) { const v = h[i].charCodeAt(0) - 48 + carry; if (v >= 0 && v <= 9) { h[i] = String(v); carry = 0; break; } h[i] = carry > 0 ? '0' : '9'; i--; }
    head = (carry > 0 ? '1' : '') + h.join('');
  }
  return (head + String(t).padStart(digits.length - cut, '0')).replace(/^0+(?=\d)/, '');
}
export function canonDecimal(ex) {
  const m = /^(-?)(\d*)(?:\.(\d*))?(?:e([-+]?\d+))?$/i.exec(ex);
  if (!m) return ex;
  // (the exponent's own zeros out first: 1e0999... and 1e999... one key)
  const eNeg = !!m[4] && m[4][0] === '-', eDigits = m[4] ? m[4].replace(/^[-+]?0*/, '') : '';
  let d = (m[2] || '') + (m[3] || '');
  const lead = /^0*/.exec(d)[0].length; d = d.slice(lead);
  const intLen = (m[2] || '').length;
  d = d.replace(/0+$/, '');
  if (!d) return '0';
  // (an exponent past 1,000 digits: never the plain form; its digits shifted
  // by the mantissa's few as text -- BigInt of a million digits took 3 s, and
  // kept as written 1e999... and 1e0999... were two keys)
  if (eDigits.length > 1000) {
    const sign = m[1], k = d.length, shift = intLen - lead - 1; // the exponent of d[0]
    return sign + d[0] + (k > 1 ? '.' + d.slice(1) : '') + 'e' + (eNeg ? '-' : '+') + addSmall(eDigits, eNeg ? -shift : shift);
  }
  // (the exponent exact: 1e9999999999999999999999 through Number() was "1e+1e+22")
  let n = BigInt(intLen) + (eDigits ? (eNeg ? -BigInt(eDigits) : BigInt(eDigits)) : 0n) - BigInt(lead);
  const k = d.length, sign = m[1];
  if (-6n < n && n <= 21n) {
    const i = Number(n);
    if (k <= i) return sign + d + '0'.repeat(i - k);
    if (i > 0) return sign + d.slice(0, i) + '.' + d.slice(i);
    return sign + '0.' + '0'.repeat(-i) + d;
  }
  const e = n - 1n;
  return sign + d[0] + (k > 1 ? '.' + d.slice(1) : '') + 'e' + (e >= 0n ? '+' : '-') + (e < 0n ? -e : e);
}
const CORE_NUM = /^(?:[-+]?[0-9]+|0o[0-7]+|0x[0-9a-fA-F]+|[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)(?:[eE][-+]?[0-9]+)?|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const NULLS = new Set(['~', 'null', 'Null', 'NULL']);
const TRUES = new Set(['true', 'True', 'TRUE']), FALSES = new Set(['false', 'False', 'FALSE']);
// (a text this path does not read at all)
// (U+FFFE, U+FFFF and a lone surrogate too: YAML has no place for them, and
// the library path says so -- read here, the document was called valid)
const NOT_HERE = /[\t\r\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029\ufeff\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]|^%/m;

// (a document marker)
const MARK = /^---(?=[ \n]|$)/gm;

import { YAML_NEST } from './limits.js';
const BAIL = { bail: true };
const bail = () => { throw BAIL; };

// the text being read; NLS: the line start of nextContent's answer; NEXT:
// the next content after a node (-1: the end); DOC: a "---" ending the
// document there (-1: none)
let T = '', N = 0, NLS = 0, NEXT = -1, DOC = -1;

// a plain scalar's JSON (value) or its key text (key)
// (a value's 1.1 reading: out of plain, which it made larger -- 5% onto 20 MB)
function note11(s, off) {
  // (by its first character first: y, n, o, a digit or a sign -- every scalar tested took 9% onto 19 MB)
  // (a digit first: only 0.., or one with _ : e E -- 123 and 1.5 are the same to both; D11 on each took 8% onto 20 MB)
  if ((H11 < 0 || off < H11) && s.length < 128) { const c = s.charCodeAt(0); if (c === 48 ? s.length > 1 : c > 48 && c <= 57 ? MAYNUM11.test(s)   : c === 43 || c === 45 || (c === 46 && s.length > 1) /* (.5e5) */ || (s.length <= 3 && (c === 121 || c === 110 || c === 111 || c === 89 || c === 78 || c === 79)) /* (y yes on off n no: 3 letters at most -- "name", "nginx" not tested) */) { const d = differs11(s); if (d) { H11 = off; H11M = msg11(s, d); } } }
}
function plain(s, key) {
  if (V11) return plain11(s, key);
  // (a letter other than these starts neither a number, a null nor a bool)
  const c = s.charCodeAt(0);
  if (((c >= 97 && c <= 122) || (c >= 65 && c <= 90)) && !'nNtTfF'.includes(s[0])) return key ? s : JSON.stringify(s);
  if (CANON_INT.test(s)) return s; // (String(BigInt(s)) is s)
  if (NULLS.has(s)) return 'null';
  if (TRUES.has(s)) return 'true';
  if (FALSES.has(s)) return 'false';
  if (s === '-0') return key ? '0' : s; // (a value as JSON writes it, as yaml.js does; a key, the integer's text)
  if (INT.test(s)) return String(BigInt(s));
  if (JSON_NUM.test(s)) { const v = Number(s); if (!Number.isFinite(v) && !key) bail(); return key ? numberKey(s, v) : s; }
  if (CORE_NUM.test(s)) {
    // (0x1F, 0o17: integers, read exactly; 1., .5, +1.5: the number's JSON)
    if (s.charCodeAt(0) === 48 && (s[1] === 'x' || s[1] === 'o')) return String(BigInt(s));
    const v = Number(s);
    if (!Number.isFinite(v) && !decimalJson(s)) bail(); // (.inf, .nan: listed by the library; +1e400 is a decimal)
    return key ? numberKey(s, v) : decimalJson(s) ?? JSON.stringify(v);
  }
  return key ? s : JSON.stringify(s);
}

// Under "%YAML 1.1" (the library's yaml-1.1 schema): yes/no/on/off/y/n are
// booleans, 010 octal, 1_000 and 1:20 numbers, a date a Date -- read here
// only the words and the numbers already in JSON form
let V11 = false;
// (the first plain scalar a YAML 1.1 reader takes otherwise -- "mode: 0644",
// "enabled: yes", "port: 22:30": read here, as 1.2 has them, 0644, "yes",
// "22:30"; PyYAML and the Kubernetes and Ansible tools read 420, true and
// 1350. Exported as JSON, unsaid: said with the export -- in Problems, every
// "enabled: yes" was a problem. The first in the text, as yaml.js says it
// (a flow's key is read after its value); its offset, -1 none)
let H11 = -1, H11M = '';
const MAYNUM11 = /[_:eE]/;
// (a number here PyYAML's 1.1 reads as a string: no int, no float of its resolver -- 08, 09, 1e5, 1.5e5, 1e+5, .5e5, -.5)
const PY_INT = /^(?:[-+]?0b[0-1_]+|[-+]?0[0-7_]+|[-+]?(?:0|[1-9][0-9_]*)|[-+]?0x[0-9a-fA-F_]+|[-+]?[1-9][0-9_]*(?::[0-5]?[0-9])+)$/;
const PY_FLOAT = /^(?:[-+]?(?:[0-9][0-9_]*)\.[0-9_]*(?:[eE][-+][0-9]+)?|\.[0-9][0-9_]*(?:[eE][-+][0-9]+)?|[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
// (each scalar read as each version reads it -- 1.2's core schema here, PyYAML's resolver for 1.1 -- and the two
// values compared exactly: an integer by its digits (BigInt -- 0b and 60 ones was 1152921504606847000), a float by
// its double. A pattern per form missed +0x1F, 1.5_5, and took 0:30 for 30. null: a string)
const intText = (neg, digits, base) => { let v = 0n; const B = BigInt(base); for (const ch of digits) v = v * B + BigInt(parseInt(ch, base)); return (neg && v ? '-' : '') + v; };
function read11(s) {
  if (s.length > 1 && TRUE11.has(s)) return 'true'; // (y, n, Y, N: strings to PyYAML)
  if (s.length > 1 && FALSE11.has(s)) return 'false';
  if (NULLS.has(s)) return 'null';
  if (PY_INT.test(s)) {
    const neg = s[0] === '-', b = s.replace(/^[-+]/, '').replace(/_/g, '');
    if (b.includes(':')) { let v = 0n; for (const x of b.split(':')) v = v * 60n + BigInt(x); return (neg && v ? '-' : '') + v; }
    if (b[1] === 'b') return intText(neg, b.slice(2), 2);
    if (b[1] === 'x') return intText(neg, b.slice(2), 16);
    if (b.length > 1 && b[0] === '0') return intText(neg, b.slice(1), 8);
    return intText(neg, b, 10);
  }
  if (PY_FLOAT.test(s)) {
    const neg = s[0] === '-', b = s.replace(/^[-+]/, '').replace(/_/g, '');
    if (/^\.inf$/i.test(b)) return neg ? '-Infinity' : 'Infinity';
    if (/^\.nan$/i.test(b)) return 'NaN';
    const v = b.includes(':') ? b.split(':').reduce((a, x) => a * 60 + Number(x), 0) : Number(b);
    return String(neg ? -v : v);
  }
  return null;
}
function read12(s) {
  if (TRUES.has(s)) return 'true';
  if (FALSES.has(s)) return 'false';
  if (NULLS.has(s)) return 'null';
  if (!CORE_NUM.test(s)) return null;
  if (INT.test(s) || (s[0] === '0' && (s[1] === 'o' || s[1] === 'x'))) return BigInt(s).toString();
  if (/^[-+]?\.inf$/i.test(s)) return s[0] === '-' ? '-Infinity' : 'Infinity';
  if (/^\.nan$/i.test(s)) return 'NaN';
  return String(Number(s));
}
const INT_TEXT = /^-?\d+$/;
// a plain scalar -> [as YAML 1.2 reads it, as YAML 1.1 does], or null: the same (128 characters at most: both readers alike)
// (first, cheaply: a number written alike in both -- 12, -0.5, 1.5e-3 --, and a text no version reads as a number:
// each scalar read both ways took 20 MB of ".x", "1.xe-3" from 3.4 s to 5.2)
const SAME_NUM = /^(?:[-+]?(?:0|[1-9][0-9]*)(?:\.[0-9]+(?:[eE][-+][0-9]+)?)?|\.[0-9]+(?:[eE][-+][0-9]+)?)$/; // (.5 too; -.5 not: a string to PyYAML)
const ANY_NUM = new RegExp([CORE_NUM, PY_INT, PY_FLOAT].map((r) => r.source).join('|'));
export function differs11(s) {
  if (s.length >= 128 || SAME_NUM.test(s)) return null;
  if (s.charCodeAt(0) <= 57 && !ANY_NUM.test(s)) return null;
  const a = read12(s), b = read11(s);
  if (a === b || (a !== null && b !== null && !(INT_TEXT.test(a) && INT_TEXT.test(b)) && !/[a-z]/.test(a + b) && Number(a) === Number(b))) return null;
  return [a === null ? JSON.stringify(s) : /^-?Inf/.test(a) && !/inf/i.test(s) ? s : a, b ?? JSON.stringify(s)]; // (1e400 is held as written: "is Infinity here" was untrue)
}
export const msg11 = (s, [v12, v11]) => `plain ${s.length > 40 ? s.slice(0, 39) + '…' : s} is ${v12} here, as YAML 1.2 reads it — YAML 1.1 tools (PyYAML, many Kubernetes and Ansible ones) read ${v11}, and so other plain yes, no, on, off, 0644, 1_000 and 22:30; quote such a value to mean the same to both, or begin the text with the lines "%YAML 1.1" and "---" to read it as 1.1 here`;
export const TRUE11 = new Set(['y', 'Y', 'yes', 'Yes', 'YES', 'on', 'On', 'ON', ...TRUES]);
export const FALSE11 = new Set(['n', 'N', 'no', 'No', 'NO', 'off', 'Off', 'OFF', ...FALSES]);
function plain11(s, key) {
  const c = s.charCodeAt(0);
  if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90)) {
    if (TRUE11.has(s)) return 'true';
    if (FALSE11.has(s)) return 'false';
    if (NULLS.has(s)) return 'null';
    if ((c === 101 || c === 69) && /^[eE][-+]?[0-9]+$/.test(s)) bail(); // (a 1.1 float: e5)
    return key ? s : JSON.stringify(s);
  }
  if (s === '~') return 'null';
  if (CANON_INT.test(s)) return s;
  if (s === '-0') return key ? '0' : s; // (an integer, written as JSON writes it)
  if (JSON_NUM.test(s)) { const v = Number(s); if (!Number.isFinite(v) && !key) bail(); return key ? numberKey(s, v) : s; }
  if (NUM11.test(s)) bail();
  return key ? s : JSON.stringify(s);
}
// (the yaml-1.1 schema's numbers and timestamps, as the library tests them)
export const NUM11 = new RegExp([
  '[-+]?0[0-7_]+', '[-+]?[0-9][0-9_]*', '[-+]?0b[0-1_]+', '[-+]?0x[0-9a-fA-F_]+', '[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+',
  '[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\\.[0-9_]*', '[-+]?(?:[0-9][0-9_]*)?\\.[0-9_]*', '[-+]?(?:[0-9][0-9_]*)?(?:\\.[0-9_]*)?[eE][-+]?[0-9]+',
  '[-+]?\\.(?:inf|Inf|INF)', '\\.nan|\\.NaN|\\.NAN',
  '[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:(?:t|T|[ \\t]+)[0-9]{1,2}:[0-9]{1,2}:[0-9]{1,2}(?:\\.[0-9]+)?(?:[ \\t]*(?:Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?',
].map((r) => `^(?:${r})$`).join('|'));
// (a "%YAML 1.1" or "1.2" directive before the text's first "---", after
// comments only; 1: its minor version)
export const DIRECTIVE = /^((?:[ ]*(?:#[^\n]*)?\n)*)%YAML 1\.([12])(?:[ ]+#[^\n]*|[ ]*)\n/;

const sep = (p) => p >= N || T.charCodeAt(p) === 32 || T.charCodeAt(p) === 10;
const eol = (p) => { const nl = T.indexOf('\n', p); return nl < 0 ? N : nl; };
const isMarker = (p) => T.charCodeAt(p) === 45 && T.charCodeAt(p + 1) === 45 && T.charCodeAt(p + 2) === 45 && sep(p + 3);
const isEnd = (p) => T.charCodeAt(p) === 46 && T.charCodeAt(p + 1) === 46 && T.charCodeAt(p + 2) === 46 && sep(p + 3);
// the next content line's first character from p (a line start), or -1 (the
// end, or a document marker: DOC)
function nextContent(p) {
  while (p < N) {
    let x = p;
    while (x < N && T.charCodeAt(x) === 32) x++;
    if (x >= N) return -1;
    const c = T.charCodeAt(x);
    if (x === p && ((c === 45 && isMarker(x)) || (c === 46 && isEnd(x)))) { DOC = x; return -1; }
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
const ESC = { '\\': '\\', '"': '"', '/': '/', n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', 0: '\0', a: '\x07', v: '\x0b', e: '\x1b', ' ': ' ', N: '\x85', _: '\xa0', L: '\u2028', P: '\u2029' };
const HEX = { x: 2, u: 4, U: 8 };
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
      const n = HEX[d];
      if (n) {
        const h = T.slice(q + 2, q + 2 + n);
        if (h.length !== n || !/^[0-9a-fA-F]+$/.test(h)) bail();
        const cp = parseInt(h, 16);
        // (a lone surrogate half, or past Unicode: the library's to say)
        if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) bail();
        out += String.fromCodePoint(cp); q += 2 + n;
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
// (a "-", "?" or ":" may start one when what follows it is not a space -- or, in a flow, an indicator)
const badFirst = (p, flow) => PLAIN_NOT_FIRST.has(T[p]) && !((T[p] === '-' || T[p] === '?' || T[p] === ':') && p + 1 < N && !sep(p + 1) && !(flow && FLOW_STOP.has(T[p + 1])));

// a block map's key at p: true, and KE (its end), KT (its text), KC (its
// colon); false when there is none
let KE = 0, KT = '', KC = 0;
function keyAt(p) {
  const c = T.charCodeAt(p);
  if (c === 34 || c === 39) {
    let q;
    try { q = quoted(p); } catch { return false; }
    if (T.charCodeAt(q) !== 58 || !sep(q + 1)) return false;
    // (the library's limit: an implicit key's ":" at most 1024 chars from its start)
    if (q - p > 1000) bail();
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
  KE = ke; KT = plain(s, true); KC = q; // (a key's 1.1 reading not said: GitHub Actions' "on:" is a key to it, said on every workflow)
  return true;
}

// -- the JSON, written as the text is read ---------------------------------
// (as yamlDocument writes it: pretty, 2-space indent; src per value, pre-order)
let out = [], len = 0, maxLen = Infinity, minSpan = 16384;
const put = (s) => {
  len += s.length;
  if (len > maxLen) throw new Error(`YAML: as JSON, the document is too large — past the ${maxLen >= 1048576 ? Math.round(maxLen / 1048576) + ' MB' : maxLen.toLocaleString('en') + ' char'} limit${/(^|\n)[^#\n]*\*[A-Za-z0-9_-]/.test(T) ? ' (an alias expanding?)' : ''}`);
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

// (in a flow: spaces, line breaks, comments; each line deeper than FLOWCOL,
// the block collection's column, or at it with the outermost's closing bracket)
let FLOWCOL = 0, FDEPTH = 0;
function flowWs(q) {
  for (;;) {
    const c = T.charCodeAt(q);
    if (c === 32) q++;
    else if (c === 10) {
      let x = ++q;
      if (isMarker(x) || isEnd(x)) bail(); // (a document marker)
      while (T.charCodeAt(x) === 32) x++;
      // (a closing bracket may stand at the column itself)
      if (x < N && T.charCodeAt(x) !== 10 && (x - q < FLOWCOL || (x - q === FLOWCOL && !(FDEPTH === 1 && (T[x] === ']' || T[x] === '}'))))) bail();
      q = x;
    } else if (c === 35 && (T.charCodeAt(q - 1) === 32 || T.charCodeAt(q - 1) === 10)) q = eol(q);
    else return q;
  }
}
// a flow scalar or collection at p (a plain or quoted scalar on one line),
// written; its end
function flowValue(p, padN, k) {
  const c = T[p];
  if (c === '&') {
    const name = anchorAt(p), idx0 = nv, i0 = out.length;
    // (its node on its line: an anchored empty one, or one below, the library's)
    if (AP >= N || T.charCodeAt(AP) === 10 || T.charCodeAt(AP) === 35 || FLOW_STOP.has(T[AP])) bail();
    openAnchor(name);
    const e = flowValue(AP, padN, k);
    closeAnchor(name, idx0, i0, padN);
    return e;
  }
  if (c === '*') return aliasAt(p, padN, k);
  if (c === '[' || c === '{') {
    const isMap = c === '{', close = isMap ? '}' : ']', idx = nv;
    at(p, 0, k);
    FDEPTH++; if (++DEPTH > YAML_NEST) bail();
    let q = flowWs(p + 1);
    if (T[q] === close) { put(isMap ? '{}' : '[]'); E[idx] = q + 1; FDEPTH--; DEPTH--; return q + 1; }
    const inner = pad(padN + 2), dbase = dp;
    let many = null;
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
        // (a large map's keys in a set, as a block map's)
        if (many) { if (many.has(kt)) bail(); many.add(kt); }
        else { if (duplicate(dbase, kt)) bail(); if (dp - dbase > 32) many = new Set(DK.slice(dbase, dp)); }
        q = flowWs(ke + 2);
        put(inner + qk(kt) + ': ');
        q = flowValue(q, padN + 2, k0);
      } else {
        put(inner);
        q = flowValue(q, padN + 2, -1);
      }
      q = flowWs(q);
      if (T[q] === ',') {
        q = flowWs(q + 1);
        if (T[q] === close) break; // (a trailing comma)
        if (T[q] === ']' || T[q] === '}' || T[q] === ',') bail();
        continue;
      }
      if (T[q] === close) break;
      bail();
    }
    dp = dbase;
    put('\n' + pad(padN) + close);
    E[idx] = q + 1;
    FDEPTH--; DEPTH--;
    return q + 1;
  }
  if (c === '"' || c === "'") { const e = quoted(p); at(p, e, k); put(JSON.stringify(QV)); return e; }
  if (p >= N || badFirst(p, true)) bail();
  let q = p;
  while (q < N && !FLOW_STOP.has(T[q])) {
    const d = T.charCodeAt(q);
    // (the line's end or a comment ends it; what follows must be a "," or the close)
    if (d === 10 || (d === 35 && T.charCodeAt(q - 1) === 32)) break;
    if (d === 35 || d === 58) bail();
    q++;
  }
  let e = q;
  while (T.charCodeAt(e - 1) === 32) e--;
  if (e <= p) bail();
  { const s = T.slice(p, e); if (!V11) note11(s, p); at(p, e, k); put(plain(s, false)); }
  return q;
}

// a folded scalar's lines, their indent off, the last one no empty one -> its
// text without the last line break: a line break between two lines at the
// indent folds to a space, or is dropped before empty lines; around a
// more-indented line, kept
export function foldLines(lines) {
  const deep = (l) => l.charCodeAt(0) === 32 || l.charCodeAt(0) === 9;
  let i = 0;
  while (lines[i] === '') i++;
  let v = '\n'.repeat(i) + lines[i], prevMore = deep(lines[i]);
  for (i++; i < lines.length; i++) {
    let e = 0;
    while (lines[i] === '') { e++; i++; }
    const more = deep(lines[i]);
    v += (prevMore || more ? '\n'.repeat(e + 1) : e ? '\n'.repeat(e) : ' ') + lines[i];
    prevMore = more;
  }
  return v;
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
  v = folded ? foldLines(lines) : lines.join('\n');
  if (chomp === 0) { if (nl) v += '\n'; } // (ended by the text's end: no line break it does not have, as YAML 1.2.2 and libyaml read it)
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
  ANCH_OFF = false;
  if (c === '|' || c === '>') { blockScalar(p, col, k); return; }
  let end;
  if (c === '*') end = aliasAt(p, padN, k);
  else if (c === '[' || c === '{' || c === '"' || c === "'") { FLOWCOL = col; FDEPTH = 0; end = flowValue(p, padN, k); }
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
    // (lines deeper than col continue it, unless a comment ended it: a line
    // break folds to a space, empty lines to line breaks)
    let parts = null;
    if (q === le) {
      let pos = le + 1, empty = 0;
      while (pos < N) {
        let x = pos;
        while (T.charCodeAt(x) === 32) x++;
        if (x >= N) break;
        if (T.charCodeAt(x) === 10) { empty++; pos = x + 1; continue; }
        if (x - pos <= col || T.charCodeAt(x) === 35) break; // (a comment line ends it)
        if (badFirst(x, false)) bail();
        const cle = eol(x);
        for (let y = x; y < cle; y++) {
          const d = T.charCodeAt(y);
          if ((d === 58 && sep(y + 1)) || (d === 35 && T.charCodeAt(y - 1) === 32)) bail();
        }
        let ce = cle;
        while (T.charCodeAt(ce - 1) === 32) ce--;
        (parts ??= [T.slice(p, e)]).push(empty ? '\n'.repeat(empty) : ' ', T.slice(x, ce));
        empty = 0; e = ce; pos = cle + 1;
      }
    }
    { const s = parts ? parts.join('') : T.slice(p, e); if (!parts && !V11) note11(s, p); /* (one line: a 1.1 reading is of one) */ at(p, e, k); put(plain(s, false)); }
    end = e;
  }
  const le = restOfLine(end);
  NEXT = nextContent(le + 1);
  if (NEXT >= 0 && NEXT - NLS > col) bail();
}

// -- anchors and aliases ----------------------------------------------------
// ANCH: name -> the anchored node (its src indices, its JSON's chunks, its
// pad); OPEN: those being read (an alias to one is recursive: the library's);
// ANCHORS: where each anchored node and alias is (segs.anchors); ANCH_OFF: the
// next block collection is anchored (keeps no entries)
let ANCH = new Map(), OPEN = new Set(), ANCHORS = [], ANCH_OFF = false, AP = 0;
// an anchor's name at p ("&"); AP: the node after it (on its line)
function anchorAt(p) {
  let q = p + 1;
  while (q < N && !sep(q) && !FLOW_STOP.has(T[q])) q++;
  if (q === p + 1 || !sep(q)) bail();
  const name = T.slice(p + 1, q);
  if (name.includes(':')) bail();
  while (T.charCodeAt(q) === 32) q++;
  if (T.charCodeAt(q) === 42 || T.charCodeAt(q) === 38) bail(); // (an anchor on an alias, or two: the library's)
  AP = q;
  return name;
}
const openAnchor = (name) => { if (OPEN.has(name)) bail(); OPEN.add(name); };
function closeAnchor(name, idx0, i0, padN) {
  OPEN.delete(name);
  ANCH.set(name, { idx0, idx1: nv, i0, i1: out.length, pad: padN });
  ANCHORS.push(S[idx0]);
}
// per value of a JSON text (pre-order), its key as an alias's expansion
// has it: a map's member, its map's; a list's item, none; the first, k
function expansionKeys(t, k) {
  const ks = [], stack = [];
  const value = () => { const top = stack[stack.length - 1]; const kk = top ? (top.map ? top.k : -1) : k; ks.push(kk); return kk; };
  for (let i = 0; i < t.length; ) {
    const c = t[i];
    if (c === '{' || c === '[') { stack.push({ map: c === '{', k: value() }); i++; }
    else if (c === '}' || c === ']') { stack.pop(); i++; }
    else if (c === '"') {
      let j = i + 1;
      while (t[j] !== '"') j += t[j] === '\\' ? 2 : 1;
      j++;
      if (t[j] === ':') i = j + 1; // (a key)
      else { value(); i = j; }
    } else if (c === ',' || c === ' ' || c === '\n' || c === ':') i++;
    else { value(); while (i < t.length && !',]}\n '.includes(t[i])) i++; }
  }
  return ks;
}
// an alias at p ("*"): the anchored node's JSON again (at this pad), each
// value at the alias; its end
function aliasAt(p, padN, k) {
  let q = p + 1;
  while (q < N && !sep(q) && !FLOW_STOP.has(T[q])) q++;
  const name = T.slice(p + 1, q);
  if (!name || name.includes(':') || OPEN.has(name)) bail();
  const a = ANCH.get(name);
  if (!a) bail(); // (an alias to no anchor: listed by the library)
  let t = out.slice(a.i0, a.i1).join('');
  if (padN > a.pad) t = t.replace(/\n/g, '\n' + pad(padN - a.pad));
  else if (padN < a.pad) t = t.split('\n' + pad(a.pad - padN)).join('\n');
  const ks = expansionKeys(t, k);
  if (ks.length !== a.idx1 - a.idx0) bail();
  put(t);
  for (let i = 0; i < ks.length; i++) at(p, q, ks[i]);
  ANCHORS.push(p);
  return q;
}

const isDash = (p) => T.charCodeAt(p) === 45 && sep(p + 1);

// a block collection whose first entry is at x (column col, on the line
// starting at ls), written; its segs or null; NEXT after it
// (nested past YAML_NEST: declined, to the library's path, which refuses it
// -- read here, recursively, a file 750-800 deep opened or ran out of stack,
// "nested too deeply", from one try to the next)
let DEPTH = 0;
function collection(x, ls, col, padN, k) {
  // (no try/finally, no wrapper: each made the frames larger, and 690 deep ran out of stack; a bail ends the read, and DEPTH starts at 0 on the next)
  if (++DEPTH > YAML_NEST) bail();
  const r = isDash(x) ? seq(x, ls, col, padN, k) : map(x, ls, col, padN, k);
  DEPTH--;
  return r;
}
// a node starting its own line at x, under a parent at parentCol: a block
// collection there, or a scalar or flow collection
// (from: the line after the parent's; a comment line between them and a
// scalar makes the library read the scalar on past its end: the library's)
function nodeBelow(x, ls, parentCol, padN, k, from) {
  if (isDash(x) || keyAt(x)) return collection(x, ls, x - ls, padN, k);
  // (a '#' between: lastIndexOf from ls scanned back to the text's start
  // where there was none -- quadratic)
  for (let q = from; q <= ls; q++) if (T.charCodeAt(q) === 35) bail();
  inlineScalar(x, parentCol, padN, k);
  return null;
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
  let keep = !ANCH_OFF, prevEnd = -1, lastVal = -1, prevL = -1;
  ANCH_OFF = false;
  for (let e = x, i = 0; ; i++) {
    if (i) put(',\n');
    const j0 = len, s0 = nv;
    put(inner);
    let p = e + 1;
    while (p < N && T.charCodeAt(p) === 32) p++;
    let anc = null, i0 = 0;
    if (T.charCodeAt(p) === 38) { anc = anchorAt(p); p = AP; i0 = out.length; openAnchor(anc); ANCH_OFF = true; }
    const c = p < N ? T.charCodeAt(p) : 10;
    let kid;
    if (c === 10 || c === 35) {
      const from = eol(p) + 1, nx = nextContent(from);
      if (nx < 0 || nx - NLS <= col) bail(); // (an empty item)
      kid = nodeBelow(nx, NLS, col, padN + 2, -1, from);
    } else if (anc && (isDash(p) || keyAt(p))) bail(); // (the anchor a key's, or a list's on its line)
    else kid = inlineNode(p, ls, col, padN + 2, -1);
    if (anc) closeAnchor(anc, s0, i0, padN + 2);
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
  let keep = !ANCH_OFF, prevEnd = -1, lastVal = -1, prevL = -1, many = null;
  ANCH_OFF = false;
  for (let e = x, i = 0; ; i++) {
    if (i) put(',\n');
    if (!keyAt(e)) bail();
    const kt = KT, ke = KE;
    // (a large map's keys in a set: a scan of them per key is quadratic)
    if (many) { if (many.has(kt)) bail(); many.add(kt); }
    else { if (duplicate(dbase, kt)) bail(); if (dp - dbase > 32) many = new Set(DK.slice(dbase, dp)); }
    const j0 = len, s0 = nv;
    put(inner + qk(kt) + ': ');
    let p = KC + 1;
    while (p < N && T.charCodeAt(p) === 32) p++;
    let anc = null, i0 = 0;
    if (T.charCodeAt(p) === 38) { anc = anchorAt(p); p = AP; i0 = out.length; openAnchor(anc); ANCH_OFF = true; }
    const c = p < N ? T.charCodeAt(p) : 10;
    let kid = null;
    if (c === 10 || c === 35) {
      const from = eol(p) + 1, nx = nextContent(from);
      if (nx >= 0 && nx - NLS > col) kid = nodeBelow(nx, NLS, col, padN + 2, e, from);
      else if (nx >= 0 && nx - NLS === col && isDash(nx)) kid = seq(nx, NLS, col, padN + 2, e);
      else if (anc) bail(); // (an anchored null)
      else { at(e, ke, e); put('null'); NEXT = nx; } // (no value: null, at its key)
    } else if (isDash(p)) bail();
    else inlineScalar(p, col, padN + 2, e);
    if (anc) closeAnchor(anc, s0, i0, padN + 2);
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
export function fastYaml(text, maxLength = Infinity, opts = {}) {
  if (text.includes('\r')) return crlf(text, maxLength, opts);
  return fastYaml1(text, maxLength, opts);
}
// \r\n line ends (a lone \r: not here): the text with \n ones, read as
// YAML reads them, its offsets mapped back -- each past the \r's strictly
// before it, so a line's end is at its \r, where the library ends a scalar.
// No segs: edits are the editor's, which holds \n line ends.
function crlf(text, maxLength, opts) {
  if (/\r(?!\n)/.test(text)) return null;
  // (at: where each \n that had a \r is in the \n text -- some lines may
  // have none)
  const lf = text.replace(/\r\n/g, '\n'), at = [];
  for (let i = text.indexOf('\r'); i >= 0; i = text.indexOf('\r', i + 1)) at.push(i - at.length);
  const r = fastYaml1(lf, maxLength, opts);
  if (!r) return null;
  const nl = Int32Array.from(at), n = nl.length;
  const back = (a) => {
    for (let i = 0; i < a.length; i++) {
      const o = a[i];
      if (o < 0) continue; // (a key's: none)
      let lo = 0, hi = n;
      while (lo < hi) { const m = (lo + hi) >> 1; if (nl[m] < o) lo = m + 1; else hi = m; }
      a[i] = o + lo;
    }
  };
  back(r.src.start); back(r.src.end); back(r.src.key);
  r.segs = null;
  return r;
}
function fastYaml1(text, maxLength, { pad: rootPad = 0, minSpan: span = 16384 } = {}) {
  const dir = DIRECTIVE.exec(text), from = dir ? dir[0].length : 0;
  if (dir ? NOT_HERE.test(dir[1]) || NOT_HERE.test(text.slice(from)) : NOT_HERE.test(text)) return null;
  V11 = !!dir && dir[2] === '1';
  if (V11 && text.includes('<<')) { V11 = false; return null; } // (1.1 merges "<<: *base": the library's conversion does that)
  // (a "<<" key only -- at a line's start, after "- ", or in a flow map: one in a comment took a 0.9 MB text off this path, 4x the time)
  if (!V11 && /^[ \t]*(?:-[ \t]+)*<<[ \t]*:|[{,][ \t]*<<[ \t]*:/m.test(text)) return null; // (its value anywhere: on the next line, as a list, after a comment) // (1.2's "<<: *base", a plain key: the library's path says how to merge it)
  T = text; N = text.length; NEXT = -1; maxLen = maxLength; minSpan = span;
  H11 = -1; out = []; len = 0; nv = 0; ep = 0; dp = 0; DEPTH = 0; ANCH = new Map(); OPEN = new Set(); ANCHORS = []; ANCH_OFF = false;
  cap = 1024; S = new Int32Array(cap); E = new Int32Array(cap); K = new Int32Array(cap);
  ecap = 256; EL = new Int32Array(ecap); EJ = new Int32Array(ecap); EJE = new Int32Array(ecap); ES = new Int32Array(ecap);
  try {
    // (documents: one, its "---" or none; or several, one array)
    DOC = -1;
    let x = nextContent(from), docs = 0;
    const lead = x < 0 ? DOC : -1; // (a "---" before any content)
    if (x < 0 && lead < 0) return null;
    MARK.lastIndex = lead < 0 ? 0 : lead + 3;
    const several = MARK.test(T);
    if (dir && (lead < 0 || several)) return null; // (a directive: one document, after its "---")
    let segs = null;
    if (several) { ROOT_IDX = -1; minSpan = Infinity; at(0, N, -1); put('[\n'); } else ROOT_IDX = 0;
    for (;;) {
      if (x < 0) {
        // (a "---": the rest of its line, then the document's content)
        const m = DOC;
        if (T.charCodeAt(m) === 46) bail(); // (a "..." with no document before it)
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
      ANCH = new Map(); // (an alias names an anchor of its own document)
      if (T[x] === '[' || T[x] === '{') { FLOWCOL = -1; FDEPTH = 0; inlineScalar(x, -1, several ? 2 : rootPad, -1); segs = null; } // (a flow collection: no segs)
      else segs = collection(x, NLS, x - NLS, several ? 2 : rootPad, -1);
      if (NEXT >= 0) return null;
      if (DOC >= 0 && T.charCodeAt(DOC) === 46) {
        // (a "...": the end, nothing after it but comments)
        const m = DOC;
        DOC = -1;
        if (nextContent(restOfLine(m + 3) + 1) >= 0 || DOC >= 0) bail();
        break;
      }
      if (DOC < 0) break;
      x = -1;
    }
    if (several) put('\n]');
    put('\n');
    return {
      text: out.join(''), src: { start: S.slice(0, nv), end: E.slice(0, nv), key: K.slice(0, nv) }, errors: [], y11: H11 < 0 ? null : H11M, y11at: H11, binary: false, documents: docs,
      segs: segs && !several ? { root: segs, anchors: Int32Array.from(new Set(ANCHORS)).sort(), minSpan } : null,
    };
  } catch (err) {
    if (err === BAIL) return null;
    throw err;
  } finally {
    // (nothing of the text kept between calls)
    T = ''; V11 = false; ANCH = new Map(); OPEN = new Set(); ANCHORS = []; out = []; S = E = K = EL = EJ = EJE = ES = null; EK = []; EKID = []; DK = []; QK = new Map();
  }
}
