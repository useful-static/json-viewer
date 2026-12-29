// json.place schema validation, in a worker of its own: started by the
// document worker for one Validate and ended after it -- or ended when it
// takes too long. A schema "pattern" can backtrack for minutes on one long
// value (^(a+)+$ on 36 letters); in the document worker that held every
// other step, Minify queued behind it for two minutes with no way to stop.
// in:  { schemaText, doc }   out: { valid, errors: [{ message, path }], total } | { error }
import { loadLib } from './lib-load.js';
import { inexactNumberIn } from './limits.js';
import { parse as parseJson } from './json-parse.js';
// Why a schema is no JSON, in the page's words and with its line: the
// browser's own ("Unexpected token 'h', "https://ex"... is not valid JSON")
// were shown. (comments and a last comma are read past: not named)
function notJson(text, err) {
  if (/^\s*https?:\/\/\S+\s*$/i.test(text)) return 'a link is not read here — paste the schema’s text, or open it with Schema from a file';
  // (only where they make it JSON: "$schema": "…" over type: object is YAML, its first key in quotes)
  if (/^\s*"[^"\n]*"\s*:/.test(text) && ['}', ''].some((e) => { try { JSON.parse(noComments('{' + text + e)); return true; } catch { return false; } })) return 'the schema is not JSON: the { } around it are missing';
  // (a pasted YAML schema said as one, as a dropped .yaml file is -- code, const s = {type: …}, is none)
  if (!/^\s*(?:const|let|var|export|module)\b(?!\s*:)/.test(text) && !/^\s*[[{]/.test(text) && /^[ \t]*[\w"'-][^:\n]*:(\s|$)/m.test(text)) return 'the schema is YAML: the validator reads a JSON schema — open it as the document and use File → Export JSON first';
  let why = ''; // (its own parser's; failing that, the browser's words)
  try { const e = parseJson(text).errors.find((x) => x.severity !== 'warning' && !/comment|trailing comma/i.test(x.message)); if (e) why = e.message + (e.line ? ` (line ${e.line})` : ''); } catch { /* (none) */ }
  return 'the schema is not JSON: ' + (why || err.message);
}

const SHOWN_ERRORS = 200;
// (a member named by the error's own params -- additionalProperties says "$
// must NOT have additional properties", the member it means left out)
const escPtr = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
// (a key's hidden characters escaped, as the path's are: a U+200B was in the message unseen)
// (a comment's text out, strings kept as written)
const CLOSE = /\s*[}\]]/y;
function noComments(s) {
  let o = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; o += s.slice(i, j + 1); i = j + 1; }
    else if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; }
    else if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); if (j < 0) return s; i = j + 2; o += ' '; } // (one never closed: not a comment, the text refused as it is)
    else { o += c; i++; }
  }
  // (a comma before } or ], as a .jsonc's last member has: dropped -- "{\"type\": \"string\",}" was "not JSON")
  // (last: the last character kept but white space -- read back from r at each comma, an enum of 80,000 strings took 22 s)
  let r = '', last = '';
  for (let i = 0; i < o.length;) {
    const c = o[i];
    if (c === '"') { let j = i + 1; while (j < o.length && o[j] !== '"') j += o[j] === '\\' ? 2 : 1; r += o.slice(i, j + 1); i = j + 1; last = '"'; }
    // (only after a member: "{,}" and "[,]" stay no JSON; past any run of white space -- 200 characters was the reach)
    else if (c === ',' && last !== '' && !'{[,'.includes(last) && (CLOSE.lastIndex = i + 1, CLOSE.test(o))) { i++; }
    else { r += c; i++; if (c !== ' ' && c !== '\n' && c !== '\t' && c !== '\r') last = c; }
  }
  return r;
}
// (a joiner kept where it joins a letter of a script that uses it -- Persian, Devanagari, an emoji --
// escaped elsewhere: "a\u200cb" read "ab")
const JOINER_SHOWN = /(?<=(?!\p{Script=Latin})(?:\p{L}|\p{M}|\p{Extended_Pictographic}|\p{Emoji_Modifier}|\ufe0f))[\u200c\u200d](?=(?!\p{Script=Latin})(?:\p{L}|\p{M}|\p{Extended_Pictographic}))/u;
const shownName = (k) => JSON.stringify(String(k)).replace(/[\u200c\u200d]/g, (c, at, s) => (JOINER_SHOWN.test(s.slice(Math.max(0, at - 2), at + 3)) ? c : '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))).replace(/[\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
// (the first key under a "properties" with half a surrogate pair)
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
// the first "pattern" or patternProperties key the engine refuses, and where
// (the one the engine named, where its source is known; never in data --
// default, enum, const, examples -- a "pattern" there is a value, as scan() skips them)
function badPattern(s, want = null, at = '#', seen = new Set(), names = false) {
  if (!s || typeof s !== 'object' || seen.has(s)) return null; seen.add(s);
  // (want: the pattern's source, or the error met -- Firefox's names no source: the one that fails in the same words)
  const bad = (src) => { if (typeof want === 'string' && src !== want) return false; try { patternOf(src, 'u'); return false; } catch (err) { return want === null || typeof want === 'string' || err.message === want.message; } };
  if (typeof s.pattern === 'string' && bad(s.pattern)) return `${at}/pattern ${JSON.stringify(s.pattern)}`;
  if (s.patternProperties && typeof s.patternProperties === 'object') for (const k of Object.keys(s.patternProperties)) if (bad(k)) return `${at}/patternProperties ${JSON.stringify(k)}`;
  // (names: under properties, $defs ... a key is a name -- a property called "enum" is a schema)
  for (const [k, v] of Object.entries(s)) { if (!names && (k === 'enum' || k === 'const' || k === 'examples' || k === 'default')) continue; const r = badPattern(v, want, `${at}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, seen, !names && NAMED.has(k)); if (r) return r; }
  return null;
}
// (the stack run out, in each engine's words -- V8 and JavaScriptCore: a RangeError; Firefox: InternalError, "too much recursion", which was all it said)
const outOfStack = (err) => (err instanceof RangeError && /call stack/i.test(err.message)) || (!!err && err.name === 'InternalError' && /recursion/i.test(err.message));
// (a pattern the engine gives up on, on a long text. WebKit's stops after about a million steps and answers "no match",
// nothing said: a valid 4 MB text under "^(?:a|b|[A-Z])*$" was "must match pattern", and under "not" an invalid one was
// valid. Asked once more with the text's end as a choice after it, which every text has: no match then is the engine giving up.
// (its end, not nothing: an empty choice matched at the first character, and "BEGIN (?:\w|\n)+ END", given up on
// further in, was "must match pattern" still.)
// V8 and Firefox throw, as their stack does: said with the pattern -- it read "the schema is too large")
const GIVES_UP = typeof navigator !== 'undefined' && /AppleWebKit\//.test(navigator.userAgent) && !/Chrome\//.test(navigator.userAgent);
function plainSigns(src) { let inside = false; return src.replace(/\\([\s\S])|[[\]]/g, (m, c) => { if (c === undefined) { inside = m === '['; return m; } return /[_@#%&!"'~:;<>=,` ]/.test(c) || (c === '-' && !inside) ? '\\x' + c.charCodeAt(0).toString(16) : m; }); /* (by its number: of "a{1\,2}" and "(?\:a)" the bare sign made a count and a group) */ }
export function patternOf(src, flags, givesUp = GIVES_UP) {
  // ("\-", "\_", "\@": refused in Unicode mode, plain in the older one, and many a published schema has them. Read as the sign itself,
  // which is all they can mean; a "\-" in brackets is as it was)
  let own = src, re; const test = RegExp.prototype.test; let any = null;
  try { re = new RegExp(own, flags); } catch (err) { own = plainSigns(src); if (own === src) throw err; try { re = new RegExp(own, flags); } catch { throw err; } }
  const unfinished = (s) => new Error(`this browser could not finish the pattern ${JSON.stringify(src.length > 80 ? src.slice(0, 79) + '…' : src)} on a text of ${s.length.toLocaleString('en-US')} characters: the document was not checked`);
  // (its own test: Ajv calls this alone)
  re.test = (s) => {
    let yes;
    try { yes = test.call(re, s); } catch (err) { if (typeof s === 'string' && s.length > 100000 && outOfStack(err)) throw unfinished(s); throw err; } // (a short text: the stack was run out by the document's depth)
    if (!yes && givesUp) {
      if (!any) any = new RegExp(`(?:${own})|$`, flags);
      if (!test.call(any, s)) throw unfinished(s);
    }
    return yes;
  };
  return re;
}
patternOf.code = 'new RegExp'; // (what Ajv writes for it in code of its own)

// (2019-09's recursion words anywhere in it: named with any error they bring -- a stack overflow from $recursiveRef too)
// (as keywords, not in data -- const, enum, examples, default -- as badPattern walks)
function usesRecursive(s, seen = new Set(), names = false) {
  if (!s || typeof s !== 'object' || seen.has(s)) return false; seen.add(s);
  if (!names && !Array.isArray(s) && (Object.hasOwn(s, '$recursiveAnchor') || Object.hasOwn(s, '$recursiveRef'))) return true;
  for (const [k, v] of Object.entries(s)) { if (!names && (k === 'enum' || k === 'const' || k === 'examples' || k === 'default')) continue; if (usesRecursive(v, seen, !names && NAMED.has(k))) return true; }
  return false;
}
const recNote = (schema) => (usesRecursive(schema) ? ' — $recursiveAnchor and $recursiveRef are draft 2019-09\'s: 2020-12 has $dynamicAnchor and $dynamicRef' : '');
function loneKey(s, seen = new Set()) {
  if (!s || typeof s !== 'object' || seen.has(s)) return null; seen.add(s);
  if (s.properties && typeof s.properties === 'object' && !Array.isArray(s.properties)) for (const k of Object.keys(s.properties)) if (LONE.test(k)) return k;
  for (const v of Object.values(s)) { const k = loneKey(v, seen); if (k != null) return k; }
  return null;
}
// (a keyword's place in the schema: "contains" a keyword, not a property
// named so -- after properties, $defs and the like a segment is a name)
const NAMED = new Set(['dependencies', 'properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependentRequired']);
// (read keyword by keyword: after properties a name, after allOf an index --
// a property named "properties" made the "contains" under it read as a name)
const INDEXED = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
function underContains(schemaPath) {
  const seg = String(schemaPath || '').split('/');
  for (let i = 1; i < seg.length - 1;) {
    const k = seg[i];
    if (k === 'contains') return true;
    i += NAMED.has(k) || INDEXED.has(k) ? 2 : 1;
  }
  return false;
}
// (a value at an error's place, for its message: as the document has it)
function valueAt(doc, ptr) {
  let v = doc;
  for (const s of String(ptr).split('/').slice(1)) { if (v == null || typeof v !== 'object') return undefined; const k = s.replace(/~1/g, '/').replace(/~0/g, '~'); if (!Object.prototype.hasOwnProperty.call(v, k)) return undefined; v = v[k]; }
  return v;
}
// (a value said: a string's hidden characters escaped as a key's are; long ones cut)
function shownValue(v) {
  // (a number JSON has no word for -- 1e400 read as Infinity: "it is null", as JSON.stringify writes it)
  let s; try { s = typeof v === 'string' ? shownName(v) : typeof v === 'number' && !Number.isFinite(v) ? `${v} (a number past a double's range)` : (() => { const mk = 'nf' + Math.random().toString(36).slice(2) + ':'; return JSON.stringify(v, (k, x) => (typeof x === 'number' && !Number.isFinite(x) ? mk + x : x))?.split(`"${mk}`).map((p, i) => (i ? p.replace(/^(-?Infinity|NaN)"/, '$1') : p)).join(''); })(); /* (by a mark of this call's: a string "\u0000Infinity" lost its quotes) */ } catch { s = String(v); } // (inside one too: [1e400] was "[null]")
  if (s === undefined) s = String(v);
  if (s.length <= 80) return s;
  let c = (s.charCodeAt(78) & 0xfc00) === 0xd800 ? 78 : 79; // (not between a pair's halves: a lone \ud83d)
  // (nor inside an escape: "…aaaa\u…" -- read from the start, as \\ is one escape: its second \ looked like one's start, and \\ was cut to a lone \)
  for (let i = 0; i < c; i++) if (s.charCodeAt(i) === 92) { const e = i + (s[i + 1] === 'u' ? 6 : 2); if (e > c) { c = i; break; } i = e - 1; }
  return s.slice(0, c) + '…';
}
// (the first SHOWN_ERRORS placed only: each error's value said cost every one of 500,000 its text)
// (a $ref's file part, read against the root's $id as Ajv reads it: "a.json"
// or "./a.json" under .../dir/a.json, or an $id ending in "#", is this schema)
function sameResource(base, id) {
  if (!base) return true;
  const strip = (u) => String(u).replace(/#$/, '');
  // (no $id: only a ref with no file part is this schema -- "/#top" under a stand-in base was, and any stand-in a ref can name)
  if (!id) return false;
  // (a relative $id: a ref from the root of a path is another file -- "/a.json" under "a.json" read as the same)
  if (!/^[a-z][a-z0-9+.-]*:|^\//i.test(id) && base.startsWith('/')) return false;
  try { const root = new URL(strip(id), 'x-json-place:/'); return new URL(base, root).href === root.href; } catch { return strip(base) === strip(id || ''); }
}
// How many subschemas a check of one place can go through: those applied to
// the same place -- allOf, anyOf, oneOf, not, if/then/else, dependentSchemas
// and every $ref or $dynamicRef, read where it is, as the validator reads it
// (refAt: "#/…", an $anchor, another resource's $id) -- the most of any
// subschema, capped. properties, items and the like move to other places:
// a layered schema of 280 $defs was no fan-out, and was counted one.
const FANOUT_CAP = 1e6;
// (the code between string literals rewritten, each literal -- " ' or ` -- kept as it is)
function outsideStrings(src, f) {
  let out = '', i = 0, from = 0; const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === '"' || c === "'" || c === '`') {
      out += f(src.slice(from, i)); let j = i + 1;
      while (j < n && src[j] !== c) { if (src[j] === '\\') j++; j++; }
      out += src.slice(i, j + 1); i = from = j + 1; continue;
    }
    i++;
  }
  return out + f(src.slice(from));
}
// (errors past MAX_ERRORS counted, not kept: one shared mark in their place -- a branch's dropped as before, a
// verdict and a count exact; past HARD_ERRORS, counting branches tried too, the validator stops: no verdict)
const MAX_ERRORS = 100000, HARD_ERRORS = 2000000, HOLE = Object.freeze({ jpHole: true }), HIDDEN = Object.freeze({ jpHole: false });
// (past MAX_ERRORS: a mark, HIDDEN for one the panel does not count -- an item's under "contains", a propertyNames one --
// so the count stays exact; "contains"' own error kept, a thousand of them: the list had none, only items' marks)
let keepMore = 0, placesKept = new Set(), kept = new WeakSet();
// (and the first at each place past it, 10,000 of them: /b, /c after 131,072 at /a were marks, "the others repeat a place";
// one kept stays kept -- joined again into a caller's list it was marked, its place already taken by itself)
const jpPast = (e) => {
  if (e === HOLE || e === HIDDEN || kept.has(e)) return e;
  if (e.keyword === 'contains' && keepMore-- > 0) { kept.add(e); return e; }
  if (e.keyword === 'propertyNames' || underContains(e.schemaPath)) return HIDDEN;
  // (by place and keyword: a oneOf's own "must match exactly one" at /a, after its branches' there, was a mark)
  const k = e.instancePath + '\0' + e.keyword;
  if (placesKept.size < 10000 && !placesKept.has(k)) { placesKept.add(k); kept.add(e); return e; }
  return HOLE;
};
// (a function's errors joined to its caller's: each counts from 0, so 20 functions' 99,000 were all kept -- the joined
// ones past MAX_ERRORS marked; only those: the caller's own were marked as pushed, a rescan from 100,000 per join was
// quadratic, 60 s for 180,000 errors joined item by item)
// (put into the caller's own list, which the validator cuts in place too: a new list for each join was the square of the
// errors -- a recursive schema over 0.4 MB of wrong values, 22 s)
const jpJoin = (a, b) => { if (a === null) return b; for (const e of b) a.push(a.length < MAX_ERRORS ? e : jpPast(e)); return a; };
globalThis.jpPast = jpPast; globalThis.jpJoin = jpJoin;
export function refFanout(schema, cap = FANOUT_CAP) {
  const resOf = new Map(reachable(schema)), memo = new Map(), busy = new Set();
  const size = (o, res) => {
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return 0;
    if (memo.has(o)) return memo.get(o);
    if (busy.has(o)) return 1; // (back to itself: the document's depth ends it)
    busy.add(o); let n = 1;
    const at = resOf.get(o) || res;
    const add = (x) => { if (n <= cap) n += size(x, at); };
    for (const k of ['allOf', 'anyOf', 'oneOf']) if (Array.isArray(o[k])) for (const x of o[k]) add(x);
    for (const k of ['not', 'if', 'then', 'else']) add(o[k]);
    if (o.dependentSchemas && typeof o.dependentSchemas === 'object') for (const x of Object.values(o.dependentSchemas)) add(x);
    for (const k of ['$ref', '$dynamicRef']) if (typeof o[k] === 'string') { const r = refAt(schema, o[k], at); if (r && r[0] && typeof r[0] === 'object') { if (n <= cap) n += size(r[0], r[1] || at); } }
    busy.delete(o); n = Math.min(n, cap + 1); memo.set(o, n); return n;
  };
  let most = size(schema, schema);
  for (const [o, res] of resOf) { if (most > cap) break; most = Math.max(most, size(o, res)); }
  return most;
}
// What tells the choices of an anyOf or oneOf apart: members with a const (or an enum of one) that differs between
// choices -- {"kind": "circle"} --, read through the choice's "$ref" and "allOf": a list of choices -> each one's, or null.
const CHOICES = new WeakMap();
function tellApart(schema) {
  const known = new Map(), none = new Map();
  const consts = (x, res, depth) => {
    if (!isObj(x) || depth > 20) return none; if (known.has(x)) return known.get(x);
    const m = new Map(); known.set(x, m); const r = x !== schema && typeof x.$id === 'string' ? x : res, more = (y) => { for (const [k, v] of y) if (!m.has(k)) m.set(k, v); };
    if (isObj(x.properties)) for (const [k, p] of Object.entries(x.properties)) { if (!isObj(p)) continue; const v = Object.hasOwn(p, 'const') ? p.const : Array.isArray(p.enum) && p.enum.length === 1 ? p.enum[0] : undefined; if (typeof v === 'string' || typeof v === 'boolean' || v === null) m.set(k, v); /* (no number: const compares those as written, not as ofKind does, and a choice passed over must be one that const refuses) */ }
    if (typeof x.$ref === 'string') { const to = refAt(schema, x.$ref, r); if (to) more(consts(to[0], to[1], depth + 1)); }
    if (Array.isArray(x.allOf)) for (const y of x.allOf) more(consts(y, r, depth + 1));
    return m;
  };
  subschemas(schema, true, (o, res) => {
    for (const k of ['anyOf', 'oneOf']) {
      if (!Array.isArray(o[k]) || o[k].length < 2) continue;
      const each = o[k].map((x) => consts(x, res, 0)), values = new Map();
      for (const m of each) for (const [p, v] of m) { if (!values.has(p)) values.set(p, new Set()); values.get(p).add(v); }
      const own = each.map((m) => { const kept = [...m].filter(([p]) => p !== '__proto__' && values.get(p).size > 1); return kept.length ? new Map(kept) : null; });
      if (own.some(Boolean)) CHOICES.set(o[k], own);
    }
    return false;
  });
}
function ofKind(d, own) { if (!isObj(d) || Array.isArray(d)) return true; for (const [k, v] of own) if (Object.hasOwn(d, k) && d[k] !== v) return false; return true; }
const otherKind = (own, schemaPath) => (errs, d, at) => jpJoin(errs, [...own].filter(([k, v]) => Object.hasOwn(d, k) && d[k] !== v).map(([k, v]) => { const p = k.replace(/~/g, '~0').replace(/\//g, '~1'); return { instancePath: `${at}/${p}`, schemaPath: `${schemaPath}/properties/${encodeURIComponent(p)}/const`, keyword: 'const', params: { allowedValue: v }, message: 'must be equal to constant' }; }));
// An anyOf or oneOf that nothing matches lists what every choice misses, in the schema's order: a wrong color of a
// "square" stood under what "circle" and "text" miss, a wrong coordinate in the 8th row. The nearest choice's first,
// then the anyOf's own error, then the others': the one of the value's own type, whose "kind" (a const, or an enum of
// one, on a member) is the value's, with the fewest and deepest errors.
function ofChoice(errs, from, of, i) { // (in the validator's own code: an error's choices, the innermost first; i -1: the union's own error)
  for (let j = from; errs !== null && j < errs.length; j++) { const e = errs[j]; if (e === HOLE || e === HIDDEN) continue; if (i < 0) e.jpOf = of; else if (!e.jpIn) e.jpIn = [of, i]; else if (e.jpIn.length < (errs.length > 5000 ? 64 : 2000)) e.jpIn.push(of, i); } // (100,000 errors under 500 unions would hold 100 million places: of many, 32 deep)
}
const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
function farness(e, at, v) {
  const own = e.instancePath === at, allowed = e.keyword === 'const' ? 1 : e.keyword === 'enum' ? e.params.allowedValues.length : 0;
  // (an enum or const with nothing of the value's type is another type too -- {} was nearest "auto", not the object that
  // misses two names --; a union in the choice, a nullable string behind a "$ref", is as far as the nearest of its own)
  if (own) return e.keyword === 'type' || e.keyword === 'false schema' || (allowed && !(e.keyword === 'const' ? [e.params.allowedValue] : e.params.allowedValues).some((x) => kindOf(x) === kindOf(v))) ? 1e12 : e.jpOf ? e.jpFar || 1 : 10; // (past any count of errors: a list of 12,000 wrong items is a list)
  return allowed === 1 && !e.instancePath.slice(at.length + 1).includes('/') ? 1e7 : 1;
}
function nearestFirst(list, doc, depth = 0) {
  if (depth > 200) return list;
  const out = [], unions = new Map();
  for (const e of list) {
    const k = (e.jpIn ? e.jpIn.length : 0) - 2 * depth - 2, of = k >= 0 ? e.jpIn[k] : e.jpOf;
    if (!of) { out.push(e); continue; }
    let u = unions.get(of); if (!u) { u = { own: null, choices: new Map() }; unions.set(of, u); out.push(u); }
    if (k < 0) u.own = e; else { const i = e.jpIn[k + 1]; if (!u.choices.has(i)) u.choices.set(i, []); u.choices.get(i).push(e); }
  }
  if (!unions.size) return list;
  const r = []; const put = (l) => { for (const e of l) r.push(e); };
  for (const u of out) {
    if (!u.choices) { r.push(u); continue; }
    let best = null, least = Infinity, alone = false; const at = u.own ? u.own.instancePath : null, both = !!u.own && Array.isArray(u.own.params.passingSchemas);
    for (const [i, l] of u.choices) u.choices.set(i, nearestFirst(l, doc, depth + 1)); // (the unions inside first: how far each is)
    const v = at === null || both ? null : u.own.propertyName !== undefined ? u.own.propertyName : valueAt(doc, at); // (under "propertyNames" the key is what is checked, not the object it is in)
    if (at !== null && !both) for (const [i, l] of u.choices) { let n = 0; for (const e of l) if (e.jpIn.length === 2 * depth + 2 && !underContains(e.schemaPath)) n += farness(e, at, v); if (n < least) { least = n; best = i; alone = true; } else if (n === least) alone = false; }
    if (best !== null) put(u.choices.get(best));
    if (u.own) { if (best !== null) u.own.jpFar = least; if (best !== null && alone && u.choices.size > 1) u.own.jpNear = best + 1; r.push(u.own); }
    for (const [i, l] of u.choices) if (i !== best) put(l);
  }
  return r;
}
// (one row a place and message: a schema reaching a place by two routes listed 200 rows of "$ must be integer")
function shownErrors(all, doc) { const out = [], seen = new Set(); for (const e of all) { if (out.length >= SHOWN_ERRORS) break; const p = placed(e, doc); if (!p) continue; const k = p.path + '\u0000' + p.message; if (seen.has(k)) continue; seen.add(k); out.push(p); } return out; }
function placed(e, doc) {
  const p = e.params || {};
  // (an item checked against "contains" and not matching is no error of its
  // own: "$.tags[2] must be string" was listed beside "must contain at least 3")
  if (underContains(e.schemaPath)) return null;
  // (the constant and the value found: "must be equal to constant" hid a
  // U+200B at the end of "admin" -- now: equal to "admin", is "admin\u200b")
  if (e.keyword === 'const' || e.keyword === 'enum') {
    const want = e.keyword === 'const' ? 'equal to ' + shownValue(p.allowedValue) : 'one of ' + (Array.isArray(p.allowedValues) ? p.allowedValues.slice(0, 5).map(shownValue).join(', ') + (p.allowedValues.length > 5 ? ` (and ${p.allowedValues.length - 5} more)` : '') : 'the allowed values');
    // (a key failing propertyNames: said by the key, and placed at it -- "$ must be one of" four times, no key named; then its values unsaid)
    if (e.propertyName != null) return { message: `key ${shownName(e.propertyName)} must be ${want}`, path: e.instancePath + '/' + escPtr(e.propertyName) };
    return { message: `must be ${want}; it is ${shownValue(valueAt(doc, e.instancePath))}`, path: e.instancePath };
  }
  // (a key failing propertyNames: said and placed by its key -- "$ must match pattern" selected the root)
  if (e.propertyName != null && e.keyword !== 'propertyNames') return { message: `key ${shownName(e.propertyName)} ${e.message}`, path: e.instancePath + '/' + escPtr(e.propertyName) };
  if (e.keyword === 'propertyNames') return null;
  const extra = p.additionalProperty ?? p.unevaluatedProperty;
  // (the key's hidden characters escaped, as the path's are: a U+200B was in the message unseen)
  if (extra != null) return { message: `${e.message}: ${shownName(extra)}`, path: `${e.instancePath}/${escPtr(extra)}` }; // (as a propertyNames key is: a joiner between Latin letters escaped)
  // (an item past what "items": false or "unevaluatedItems": false allows: placed at that item -- at the array, Show selected the whole of it)
  if ((e.keyword === 'items' || e.keyword === 'unevaluatedItems') && Number.isInteger(p.limit) && Array.isArray(valueAt(doc, e.instancePath))) return { message: e.message, path: `${e.instancePath}/${p.limit}` };
  // (a limit past every double -- the schema's 1e400 -- "must be >= Infinity" said a word the schema never wrote)
  if (typeof p.limit === 'number' && !Number.isFinite(p.limit) && !Number.isNaN(p.limit)) return { message: e.message.replace(/-?Infinity\b/, (w) => `the schema's limit (${w[0] === '-' ? 'below the most negative' : 'beyond the largest'} double)`), path: e.instancePath };
  if (e.keyword === 'multipleOf' && p.multipleOf === Infinity) return { message: e.message.replace(/Infinity\b/, "the schema's number (beyond the largest double)"), path: e.instancePath };
  // (the validator's own words, for one who does not know the standard: what is there beside what must be, and which
  // part of the schema asks)
  if (e.keyword === 'type') { const v = valueAt(doc, e.instancePath); return { message: `must be ${[].concat(p.type).join(' or ').split(',').join(' or ')}; it is ${v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v === 'object' ? 'an object' : `the ${typeof v} ${shownValue(v)}`}`, path: e.instancePath }; }
  const none = e.jpNear ? `it matches none (choice ${e.jpNear} comes nearest: what it misses is listed first; one of them is enough)` : 'it matches none (what each choice misses is listed with it; one of them is enough)';
  const words = {
    oneOf: () => `must match exactly one schema in oneOf: ${Array.isArray(p.passingSchemas) ? `it matches choices ${p.passingSchemas.map((i) => i + 1).join(' and ')}` : none}`,
    anyOf: () => `must match a schema in anyOf: ${none}`,
    not: () => 'must NOT be valid against the schema\'s "not", and it is',
    if: () => `must match "${p.failingKeyword}" schema: the schema's "if" ${p.failingKeyword === 'else' ? 'does not hold' : 'holds'} here`,
    'false schema': () => 'the schema allows no value here (false)',
  }[e.keyword];
  return { message: words ? words() : e.message, path: e.instancePath };
}

// (a "format" keyword or a "__proto__" property in the schema -- not a
// property named "format": walked as a schema, its maps' keys as names)
const MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);
// Keywords no vocabulary of 2020-12 has, said (a misspelling -- "requird" --
// made {} "valid" in silence): its core, applicator, validation, unevaluated,
// format, content and meta-data words, draft-07's that Ajv still reads (not
// additionalItems: 2020-12's validator passes it unread), and
// the annotations OpenAPI writes; "x-" vendor keys are no keywords. (Ajv's
// strict log was tried: it threw on every "format".)
const KNOWN = new Set(('$schema $id $ref $anchor $dynamicRef $dynamicAnchor $vocabulary $comment $defs definitions ' +
  'allOf anyOf oneOf not if then else dependentSchemas prefixItems items contains properties patternProperties additionalProperties propertyNames ' +
  'unevaluatedItems unevaluatedProperties type enum const multipleOf maximum exclusiveMaximum minimum exclusiveMinimum maxLength minLength pattern ' +
  'maxItems minItems uniqueItems maxContains minContains maxProperties minProperties required dependentRequired format ' +
  'contentEncoding contentMediaType contentSchema title description default deprecated readOnly writeOnly examples ' +
  'discriminator xml externalDocs example').split(' '));
const SUBS = new Set(['not', 'if', 'then', 'else', 'items', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']);
const LISTS = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items']);
function unknownKeywords(s, out = new Set(), depth = 0) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || depth > 200) return [...out];
  for (const [k, v] of Object.entries(s)) {
    if (!KNOWN.has(k) && !/^x-/i.test(k)) out.add(k);
    if (MAPS.has(k) && v && typeof v === 'object' && !Array.isArray(v)) for (const x of Object.values(v)) unknownKeywords(x, out, depth + 1);
    else if (LISTS.has(k) && Array.isArray(v)) for (const x of v) unknownKeywords(x, out, depth + 1);
    else if (SUBS.has(k)) unknownKeywords(v, out, depth + 1);
  }
  return [...out];
}
function scan(s, out, depth = 0) {
  if (!s || typeof s !== 'object' || depth > 200) return out;
  if (Array.isArray(s)) { for (const x of s) scan(x, out, depth + 1); return out; }
  if (typeof s.format === 'string') out.formats = true;
  for (const [k, v] of Object.entries(s)) {
    if (MAPS.has(k) && v && typeof v === 'object' && !Array.isArray(v)) { if (k === 'properties' && Object.prototype.hasOwnProperty.call(v, '__proto__')) out.proto = true; for (const x of Object.values(v)) scan(x, out, depth + 1); }
    else if (k !== 'enum' && k !== 'const' && k !== 'examples' && k !== 'default') scan(v, out, depth + 1);
  }
  return out;
}

export async function runValidate(schemaText, doc, ready) {
  const ajvLib = await loadLib(new URL('../vendor/ajv2020.mjs', import.meta.url), 'the schema validator', undefined, 'default'), Ajv = ajvLib.default, { _, str } = ajvLib;
  // (ownProperties: a document member only -- not an object's inherited
  // "constructor"; multipleOfPrecision: 0.3 is a multiple of 0.1, which a
  // double's remainder said it was not)
  // ("format" is an annotation in 2020-12, not checked -- the panel says so: validateFormats off,
  // as it was, without Ajv's "unknown format … ignored" in the console for each)
  // (errors capped where they are counted, in the validator's own code -- its code.process: a schema whose checks
  // multiply -- allOf [$ref, $ref] down 30 levels, or down the document's own depth through properties -- kept every
  // failing path's error, 2^30, and the tab died out of memory with the document; no count of the schema bounds it)
  // (the generated statements only -- outside its string literals: a key "errors++;" was rewritten with them, its verdict changed)
  // (each error past MAX_ERRORS pushed as HOLE: a contains over a million items, an anyOf whose first branch failed 100,001
  // times, kept their verdict -- a cap that stopped them said a valid document invalid)
  // (the names evaluated, kept in an object with no prototype: "constructor" was one always)
  const capErrors = (src) => outsideStrings(src, (code) => code.replace(/(\bprops\d+ = (?:props\d+ \|\| )?)\{\}/g, '$1Object.create(null)').replace(/\bvErrors\.push\((err\d+)\);/g, `vErrors.push(errors < ${MAX_ERRORS} ? $1 : globalThis.jpPast($1));`).replace(/\bvErrors = vErrors === null \? ([\w$]+(?:\.validate)?)\.errors : vErrors\.concat\(\1\.errors\);/g, 'vErrors = globalThis.jpJoin(vErrors, $1.errors);').replace(/\berrors\+\+;/g, `errors++;if(errors>${HARD_ERRORS})throw {jpCap:vErrors};`).replace(/\berrors = vErrors\.length;/g, `errors = vErrors.length;if(errors>${HARD_ERRORS})throw {jpCap:vErrors};`));
  const makeAjv = (marks = true) => {
    const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true, validateFormats: false, code: { process: capErrors, regExp: patternOf } });
    // (multipleOf exact, by the numbers' decimals: Ajv's multipleOfPrecision 12
    // let 3.0000000000001 be a multiple of 1, and 1e308 of 0.123456789; its own
    // remainder said 0.3 was no multiple of 0.1)
    ajv.removeKeyword('multipleOf');
    // (a keyword of generated code, as Ajv's own: its errors pushed one by one
    // with their number -- a function keyword's error list was concatenated
    // per failure, the square of them; and one without, worded after, read the
    // number at a schemaPath that is relative to a $ref's target: "of 5" for
    // "of 3", "of undefined")
    ajv.addKeyword({ keyword: 'multipleOf', type: 'number', schemaType: 'number',
      error: { message: ({ schemaCode }) => str`must be multiple of ${schemaCode}`, params: ({ schemaCode }) => _`{multipleOf: ${schemaCode}}` },
      code(cxt) { const f = cxt.gen.scopeValue('func', { ref: multipleOfExact }); cxt.fail(_`!${f}(${cxt.data}, ${cxt.schemaCode})`); } });
    // (const, enum and uniqueItems by jsonEqual; at their old places: last, their errors came after an anyOf's, or past the 200 shown)
    for (const k of ['const', 'enum', 'uniqueItems']) ajv.removeKeyword(k);
    ajv.addKeyword({ keyword: 'const', before: 'not', error: { message: 'must be equal to constant', params: ({ schemaCode }) => _`{allowedValue: ${schemaCode}}` },
      code(cxt) { const f = cxt.gen.scopeValue('func', { ref: jsonEqual }); cxt.fail(_`!${f}(${cxt.data}, ${cxt.schemaCode})`); } });
    ajv.addKeyword({ keyword: 'enum', before: 'not', schemaType: 'array', error: { message: 'must be equal to one of the allowed values', params: ({ schemaCode }) => _`{allowedValues: ${schemaCode}}` },
      code(cxt) { if (!cxt.schema.length) throw new Error('enum must have non-empty array'); const f = cxt.gen.scopeValue('func', { ref: inEnum }); cxt.fail(_`!${f}(${cxt.data}, ${cxt.schemaCode})`); } });
    ajv.addKeyword({ keyword: 'uniqueItems', before: 'maxContains', type: 'array', schemaType: 'boolean',
      error: { message: ({ params: { r } }) => str`must NOT have duplicate items (items ## ${_`${r}[0]`} and ${_`${r}[1]`} are identical)`, params: ({ params: { r } }) => _`{i: ${r}[1], j: ${r}[0]}` },
      code(cxt) { if (!cxt.schema) return; const f = cxt.gen.scopeValue('func', { ref: sameItems }), r = cxt.gen.const('same', _`${f}(${cxt.data})`); cxt.setParams({ r }); cxt.fail(_`${r} !== null`); } });
    // ("prefixItems" with no item at its place, under "not" and "if", where the first failure ends the check: read as
    // failed, unsaid, and what follows it -- "contains" -- was not checked: [] passed {"prefixItems": [{…}], "contains": {…}})
    { const def = ajv.getKeyword('prefixItems'), code = def.code;
      def.code = (cxt, ...r) => { const sub = cxt.subschema; let i = 0; cxt.subschema = (a, valid) => { i = a.schemaProp; return sub.call(cxt, a, valid); }; cxt.ok = (cond) => { if (!cxt.allErrors) cxt.gen.if(_`${cxt.data}.length <= ${i} || ${cond}`); }; return code.call(def, cxt, ...r); }; }
    // (each error of an anyOf's or oneOf's choice marked with that choice, for nearestFirst)
    const others = []; if (marks) for (const k of ['anyOf', 'oneOf']) { const def = ajv.getKeyword(k), code = def.code;
      def.code = (cxt, ...r) => { const { gen, it } = cxt; if (it.createErrors === false) return code.call(def, cxt, ...r);
        const of = gen.const('union', _`{}`), Name = of.constructor, errs = new Name('vErrors'), n = new Name('errors'), f = gen.scopeValue('func', { ref: ofChoice }), sub = cxt.subschema, error = cxt.error;
        cxt.subschema = (a, valid) => { const from = gen.const('from', n), own = (CHOICES.get(cxt.schema) || [])[a.schemaProp], all = () => sub.call(cxt, a, valid); let s;
          // (a value whose "kind" is another choice's: only that is checked of this one -- each choice checked its "children"
          // too, eight kinds seven deep, 248 bytes, took 7 s, and two deeper 100 s and no verdict)
          // (its errors made by a function, not by a schema compiled beside each choice: 1,000 unions in one object took four
          // times as long to compile, and 2,000 ran out of stack)
          // (all of them in one list: each value of its own in the validator's scope is copied for the next, the square of them)
          const j = own ? others.push({ is: (d) => ofKind(d, own), not: otherKind(own, `${it.errSchemaPath}/${k}/${a.schemaProp}`) }) - 1 : 0, o = own ? gen.scopeValue('func', { ref: others }) : null;
          if (own) gen.if(_`${o}[${j}].is(${cxt.data})`, () => { s = all(); }, () => { gen.assign(valid, false); gen.assign(errs, _`${o}[${j}].not(${errs},${cxt.data}, ${new Name('instancePath')} + ${it.errorPath})`); gen.code(_`${n} = ${errs}.length;`); }); else s = all();
          gen.if(_`!${valid}`, () => gen.code(_`${f}(${errs}, ${from}, ${of}, ${a.schemaProp})`)); return s; };
        cxt.error = (...a) => { error.apply(cxt, a); gen.code(_`${f}(${errs}, ${n} - 1, ${of}, -1)`); };
        return code.call(def, cxt, ...r); }; }
    // (draft 2019-09's and draft-07's words, which 2020-12 has not: not read,
    // and said as not keywords -- "dependencies" made {"a":1} invalid while
    // 2020-12 calls it dependentRequired; "$recursiveRef" ran out of stack)
    for (const k of ['dependencies', '$recursiveRef', '$recursiveAnchor']) { try { ajv.removeKeyword(k); } catch { /* (not one of this build's) */ } }
    return ajv;
  };
  let ajv = makeAjv();
  let schema;
  // (comments, as a .jsonc or a schema.json headed "// see …" has them: read past -- dropped, it was refused as "not JSON")
  schemaText = schemaText.replace(/^\ufeff/, ''); // (a file's byte order mark: refused, for nothing to be seen)
  try { schema = JSON.parse(schemaText); } catch (err) { const s2 = noComments(schemaText); try { if (s2 === schemaText) throw err; schema = JSON.parse(s2); } catch { throw new Error(notJson(schemaText, err)); } } // (said as the schema's: it read as the document's)
  if (schema === null || (typeof schema !== 'object' && typeof schema !== 'boolean') || Array.isArray(schema)) throw new Error('the schema must be an object (or true / false)'); // ("Cannot read properties of null")
  // (another draft said in the validator's words: no schema with key or ref
  // "http://json-schema.org/draft-07/schema#")
  // ("http://json-schema.org/schema#" is "the latest": read as 2020-12, not refused under its URL)
  // (and OpenAPI 3.1's dialect: 2020-12 with OpenAPI's own words, which are read as annotations -- refused as another draft)
  if (schema && typeof schema === 'object' && typeof schema.$schema === 'string' && (/^\s*https?:\/\/(?:www\.)?json-schema\.org\/schema\/?#?\s*$/i.test(schema.$schema) || /^\s*https:\/\/spec\.openapis\.org\/oas\/3\.1\/dialect\/base\/?#?\s*$/i.test(schema.$schema))) { schema = { ...schema }; delete schema.$schema; }
  // (2020-12 by http, with its # or a space: the validator's raw "no schema with key or ref")
  else if (schema && typeof schema === 'object' && typeof schema.$schema === 'string' && /^\s*https?:\/\/(?:www\.)?json-schema\.org\/draft\/2020-12\/schema\/?#?\s*$/i.test(schema.$schema)) schema = { ...schema, $schema: 'https://json-schema.org/draft/2020-12/schema' };
  const draft = schema && typeof schema === 'object' && typeof schema.$schema === 'string' ? schema.$schema : null;
  if (draft && draft !== 'https://json-schema.org/draft/2020-12/schema') { // (…/2020-12/schema-not: by name, not compiled)
    const name = /draft-0?(\d+)/.exec(draft) ? `draft-${/draft-0?(\d+)/.exec(draft)[1].padStart(2, '0')}` : /2019-09/.test(draft) ? 'draft 2019-09' : draft;
    // (the items hint only where items is an array: said of every draft-07 schema)
    throw new Error(`this schema is ${name}: the validator here reads JSON Schema draft 2020-12 only — change its "$schema", and what differs${schemaHas(schema, (o) => Array.isArray(o.items)) ? ' (items as an array is prefixItems now)' : ''}`);
  }
  // (a resource inside it -- a subschema with its own "$id" -- of another draft: read as 2020-12 without a word, the root's refused)
  { let inner = null; const OTHER = /json-schema\.org\/(?:draft-0\d|draft\/2019-09)\//i;
    const st = [schema], seen = new Set(); let n = 0;
    while (st.length && !inner && n++ < 2000000) { const o = st.pop(); if (!o || typeof o !== 'object' || seen.has(o)) continue; seen.add(o);
      if (!Array.isArray(o) && o !== schema && typeof o.$id === 'string' && typeof o.$schema === 'string' && OTHER.test(o.$schema)) { inner = o; break; }
      for (const [, x, map] of childrenOf(o, false)) if (map !== 'definitions' && map !== 'dependencies') st.push(x); } // (2020-12's words only: "definitions" is no keyword of it, its contents never compiled)
    // (and what a "$ref" reaches, "definitions" or not: compiled then -- a draft-07 resource there was checked as 2020-12, its $ref's siblings read)
    if (!inner) subschemas(schema, true, (o) => { if (o !== schema && typeof o.$id === 'string' && typeof o.$schema === 'string' && OTHER.test(o.$schema)) { inner = o; return true; } return false; });
    if (inner) { const d = inner.$schema, name = /draft-0?(\d+)/.exec(d) ? `draft-${/draft-0?(\d+)/.exec(d)[1].padStart(2, '0')}` : 'draft 2019-09'; throw new Error(`the subschema "$id": ${JSON.stringify(inner.$id)} is ${name}: the validator here reads JSON Schema draft 2020-12 only, and would read it as 2020-12 — change its "$schema"`); } }
  // ("$async": the validator answers with a promise -- read as no verdict, "valid" {} -- not one this page checks)
  if (schema && typeof schema === 'object' && schema.$async === true) throw new Error('the schema is "$async": its checks run as promises, which this page does not wait on — remove "$async" to check it here');
  let validateFn, nullable = false, dyn = false; ifAlone = false;
  // (a schema whose $refs fan out -- 30 levels of allOf [$ref next, $ref next], 1.3 KB -- checks a place 2^30 times, and
  // every failing path keeps its error: the tab ran out of memory and died with the document. The first error only
  // bounded allOf, not anyOf's branches (2^24: out of memory still): refused, said -- no real schema reaches it)
  let fan; try { fan = refFanout(schema); } catch (err) { if (err instanceof RangeError || (err && err.name === 'InternalError')) throw new Error('the schema is too large or nests too deeply for the validator here to compile (it ran out of stack)' + recNote(schema)); throw err; }
  if (fan > FANOUT_CAP) throw new Error('the schema checks a place over a million times — its "$ref"s lead through allOf, anyOf or oneOf to the same subschemas again and again — too many to check here, nor would every error fit in memory');
  // (two forms this validator does not read, given to it in one it does, the same in 2020-12: a "$ref" beside the "$id"
  // of a subschema -- it followed it from itself to itself, out of stack -- as an "allOf" of it; and a "$ref" to the
  // root's own "$anchor", which it does not list, as one to the root)
  const readable = (s) => {
    if (s === null || typeof s !== 'object') return s;
    const idRef = (o, root) => o !== root && typeof o.$id === 'string' && typeof o.$ref === 'string' && (o.allOf === undefined || Array.isArray(o.allOf));
    // (and two it reads otherwise: "nullable", OpenAPI 3.0's word -- null was valid against {"type": "string",
    // "nullable": true}, and one with no "type" refused the schema --, dropped; and, where unevaluatedProperties or
    // unevaluatedItems is used, what a branch evaluated: the library makes its run-time record of it inside the first
    // branch that holds, so with another branch what $ref or allOf had evaluated before was lost, and an "if"'s own
    // names were counted when it failed and not when it held -- the record made first, EVAL, and "if" written again)
    const EVAL = 'x-json-place-evaluated', branches = (o) => ['anyOf', 'oneOf', 'if', 'dependentSchemas', 'contains', ...(hasContains ? ['additionalProperties', 'unevaluatedProperties'] : [])].some((k) => Object.hasOwn(o, k)); // (those two: their record, made in the code for an object alone, was still the last item's at the next, a list -- [{}, [2]])
    let PRE = '\u0000#'; while (JSON.stringify(s).includes(JSON.stringify(PRE).slice(1, -1))) PRE += '#';
    const uneval = JSON.stringify(s).includes('"unevaluated'), hasContains = uneval && JSON.stringify(s).includes('"contains"');
    // (used nowhere, no record at all: made for nothing, it threw -- "Cannot set properties of undefined" -- for every schema with
    // "if" and "then" beside "patternProperties" once a document did not take the branch)
    // (its own meta-schemas' options too: a "$ref" to the 2020-12 schema called from one kind into the other -- "Cannot read properties of undefined (reading 'props')")
    if (!uneval) { ajv.opts.unevaluated = false; if (ajv._metaOpts) ajv._metaOpts.unevaluated = false; }
    ifAlone = uneval;
    if (uneval) {
      ajv.addKeyword({ keyword: EVAL, before: '$ref', code({ gen, it }) {
        const Name = gen.name('n').constructor;
        if (it.props !== true && !(it.props instanceof Name)) { const p = gen.var('props', _`{}`); for (const k of Object.keys(it.props || {})) gen.assign(_`${p}[${k}]`, true); it.props = p; }
        if (it.items !== true && !(it.items instanceof Name)) it.items = gen.var('items', it.items || 0); // (0, not undefined: no length is over undefined, and every item passed)
      } });
      // ("unevaluatedItems" after a branch whose "items" holds: every item is evaluated, kept as true -- its length was
      // compared with that, 2 > true: [1, 2] was "must NOT have more than true items"; made the list's length first)
      { const def = ajv.getKeyword('unevaluatedItems'), code = def.code;
        def.code = (cxt, ...r) => { const { gen, it, data } = cxt; if (it.items !== true && it.items && typeof it.items !== 'number') it.items = gen.const('upto', _`${it.items} === true ? ${data}.length : ${it.items} || 0`); return code.call(def, cxt, ...r); }; }
      // (and "patternProperties" after a "$ref" that failed: what it evaluated is not kept then, and a name written
      // into it was "Cannot set properties of undefined" for the whole answer)
      { const def = ajv.getKeyword('patternProperties'), code = def.code;
        def.code = (cxt, ...r) => { const { gen, it } = cxt; if (it.props !== true && it.props && it.props.constructor === gen.name('n').constructor) gen.assign(it.props, _`${it.props} || {}`); return code.call(def, cxt, ...r); }; }
      // ("contains" evaluates the items it matches, and those alone; the library took every one: [2, "a"] passed
      // {"contains": {"type": "number"}, "unevaluatedItems": false}. The matched ones kept by number in the record of the names --
      // a list has none --, which goes through "$ref", "allOf" and the branches as a name does; "additionalProperties", of
      // objects only, marks all of it for an object only)
      if (hasContains) {
        const isName = (x) => !!x && typeof x === 'object' && typeof x.str === 'string', mark = (i) => _`${PRE} + ${i}`; // (an item's key in the record: a name the schema does not hold, or a property called so was the item)
        for (const k of ['additionalProperties', 'unevaluatedProperties']) { const def = ajv.getKeyword(k), code = def.code;
          def.code = (cxt, ...r) => { const { gen, it } = cxt, was = it.props, out = code.call(def, cxt, ...r); if (it.props === true && was !== true) { it.props = isName(was) ? was : gen.var('props', _`{}`); gen.assign(it.props, true); } return out; }; }
        ajv.getKeyword('contains').code = (cxt) => {
          const { gen, it, data, parentSchema: p } = cxt, min = p.minContains ?? 1, max = p.maxContains, n = gen.let('count', 0), held = gen.name('_valid'), rec = isName(it.props) ? it.props : null;
          cxt.setParams({ min, max }); if (rec) gen.assign(rec, _`${rec} || {}`);
          gen.forRange('i', 0, _`${data}.length`, (i) => { cxt.subschema({ keyword: 'contains', dataProp: i, dataPropType: 0, compositeRule: true }, held); gen.if(held, () => { gen.code(_`${n}++`); if (rec) gen.assign(_`${rec}[${mark(i)}]`, true); else if (max === undefined) gen.if(_`${n} >= ${min}`, () => gen.break()); }); gen.if(_`${n} >= ${min}`, () => cxt.reset()); }); // (enough matched: no more items looked at than are asked for, and the others' errors dropped as they come -- 2,000,000 items after the match stopped the validator, no verdict)
          cxt.result(max === undefined ? _`${n} >= ${min}` : _`${n} >= ${min} && ${n} <= ${max}`, () => cxt.reset());
        };
        { const def = ajv.getKeyword('unevaluatedItems'); def.error = { ...def.error, message: 'must NOT have unevaluated items' };
          def.code = (cxt) => {
            const { gen, it, data, schema: sub } = cxt; if (it.items === true) return;
            const from = isName(it.items) ? gen.const('upto', _`${it.items} === true ? ${data}.length : ${it.items} || 0`) : it.items || 0, rec = isName(it.props) ? it.props : null;
            const len = gen.const('len', _`${data}.length`), done = (i) => (rec ? _`${rec} && ${rec}[${mark(i)}]` : _`false`); it.items = true;
            if (sub === false) { const i = gen.let('first', from); gen.code(_`while (${i} < ${len} && ${done(i)}) ${i}++;`); cxt.setParams({ len: i }); cxt.fail(_`${len} > ${i}`); } else if (sub !== true) {
              const ok = gen.let('valid', true), held = gen.name('_valid');
              gen.forRange('i', from, len, (i) => gen.if(_`!(${done(i)})`, () => { cxt.subschema({ keyword: 'unevaluatedItems', dataProp: i, dataPropType: 0 }, held); gen.if(_`!${held}`, () => { gen.assign(ok, false); if (!it.allErrors) gen.break(); }); }));
              cxt.ok(ok);
            }
          }; }
      }
      ajv.removeKeyword('if');
      ajv.addKeyword({ keyword: 'if', schemaType: ['object', 'boolean'], trackErrors: true,
        error: { message: ({ params }) => str`must match "${params.ifClause}" schema`, params: ({ params }) => _`{failingKeyword: ${params.ifClause}}` },
        code(cxt) {
          const { gen, parentSchema: p } = cxt, held = gen.name('_valid'), hasThen = p.then !== undefined, hasElse = p.else !== undefined;
          cxt.mergeValidEvaluated(cxt.subschema({ keyword: 'if', compositeRule: true, createErrors: false, allErrors: false }, held), held);
          cxt.reset();
          if (!hasThen && !hasElse) return;
          const valid = gen.let('valid', true), both = hasThen && hasElse ? gen.let('ifClause') : null;
          const clause = (k) => () => { const sub = cxt.subschema({ keyword: k }, held); gen.assign(valid, held); cxt.mergeValidEvaluated(sub, valid); if (both) gen.assign(both, _`${k}`); else cxt.setParams({ ifClause: k }); };
          if (both) { cxt.setParams({ ifClause: both }); gen.if(held, clause('then'), clause('else')); } else if (hasThen) gen.if(held, clause('then')); else gen.if(_`!${held}`, clause('else'));
          cxt.pass(valid, () => cxt.error(true));
        } });
    }
    if (typeof s.$anchor !== 'string' && !subschemas(s, true, (o) => idRef(o, s) || Object.hasOwn(o, 'nullable') || typeof o.$dynamicRef === 'string' || (uneval && branches(o)))) return s;
    const c = structuredClone(s);
    subschemas(c, true, (o, res) => {
      if (o.nullable === true) nullable = true;
      delete o.nullable;
      if (uneval && branches(o)) o[EVAL] = true;
      // (a "$dynamicRef" whose name one "$dynamicAnchor" has, or a plain "$anchor", or a "#/…": a "$ref" by the specification.
      // The library called the schema it stood in, for an anchor not met before: {"$dynamicRef": "#n"} ran out of stack,
      // "refers to itself without end", and under "properties" it checked nothing)
      if (typeof o.$dynamicRef === 'string') {
        const ref = o.$dynamicRef, to = refAt(c, ref, res), name = ref.slice(ref.indexOf('#') + 1);
        if (to && (!isObj(to[0]) || to[0].$dynamicAnchor !== name || resourcesOf(c).dyn.get(name) === 1)) { delete o.$dynamicRef; if (o.$ref === undefined) o.$ref = ref; else o.allOf = [...(o.allOf || []), { $ref: ref }]; }
        else dyn = true;
      }
      if (typeof o.$ref !== 'string') return false;
      const h = o.$ref.indexOf('#');
      if (h >= 0 && h + 1 < o.$ref.length && o.$ref[h + 1] !== '/') { const to = refAt(c, o.$ref, res); if (to && to[0] === c) o.$ref = o.$ref.slice(0, h + 1); }
      if (idRef(o, c)) { o.allOf = [...(o.allOf || []), { $ref: o.$ref }]; delete o.$ref; }
      return false;
    });
    return c;
  };
  // (two the validator does not name: an "$id" that is no text -- "t.replace is not a function" was all it said --, and a
  // "$dynamicRef" to an anchor the schema has not -- "ran out of stack on this document")
  subschemas(schema, true, (o, res) => {
    if (Object.hasOwn(o, '$id') && typeof o.$id !== 'string') throw new Error(`schema is invalid: "$id" must be a string; it is ${shownValue(o.$id)}`);
    if (typeof o.$dynamicRef === 'string' && /^#[^/]/.test(o.$dynamicRef) && !refAt(schema, o.$dynamicRef, res)) throw new Error(`"$dynamicRef": ${JSON.stringify(o.$dynamicRef)} is not in the schema — no "$dynamicAnchor" or "$anchor" by that name`);
    return false;
  });
  try {
    // (its choices not marked when the marks are what is too much: 5,000 $defs of unions compiled without them)
    try { const read = readable(schema); tellApart(read); validateFn = ajv.compile(read); } catch (err) { if (!outOfStack(err) || refLoop(schema)) throw err; ajv = makeAjv(false); validateFn = ajv.compile(readable(schema)); }
  } catch (err) {
    // (100,000 properties: said as a loop or nesting, which it had not)
    if (outOfStack(err)) { const loop = refLoop(schema); throw new Error(loop ? `the schema's "$ref" leads back to itself with nothing between (${loop}): it cannot be compiled` : 'the schema is too large or nests too deeply for the validator here to compile (it ran out of stack)' + recNote(schema)); }
    // (a key under properties with half a surrogate pair: "URI malformed" was all it said)
    if (err instanceof URIError) { const k = loneKey(schema); throw new Error(`the validator here cannot compile a property name with half of a surrogate pair${k != null ? ` — ${shownName(k)}` : ''}: describe it under "patternProperties", or leave it out`); }
    // (a definition named "$id", read by the library as the keyword on the way to another: "t.replace is not a function")
    if (err instanceof TypeError) {
      const has = (k) => subschemas(schema, false, (o) => isObj(o[k]) && Object.hasOwn(o[k], '$id'), true);
      if (has('$defs')) throw new Error('the validator here cannot read a schema that has a definition named "$id": give it another name');
      if (has('dependentSchemas')) throw new Error('the validator here cannot read a schema that has "$id" under "dependentSchemas": say it with "if": {"required": ["$id"]} and "then" instead'); // (the data's own name, not one to change)
    }
    // (a $ref elsewhere: not fetched, said so)
    // (a local one, "#/$defs/missing", is not there: no fetching to speak of)
    const ref = /can't resolve reference (\S+)/.exec(String(err && err.message));
    // (an "$anchor" in this schema -- on its root -- that this validator does not find: said as such, not as a file not fetched)
    const anc = ref && /#([A-Za-z_][-A-Za-z0-9._]*)$/.exec(ref[1]), refBase = ref ? ref[1].split('#')[0] : '';
    if (anc && sameResource(refBase, schema.$id) && subschemas(schema, false, (o, res) => res === schema && o.$anchor === anc[1], true)) throw new Error(`the validator here cannot resolve "$ref": ${JSON.stringify(ref[1])} to the "$anchor" ${JSON.stringify(anc[1])} where it is — move that subschema under "$defs" and refer to it there ("#/$defs/…")`);
    if (ref && ref[1].startsWith('#')) throw new Error(`"$ref": ${JSON.stringify(ref[1])} is not in the schema — no ${ref[1].startsWith('#/') ? 'such place' : '"$anchor" by that name'}`); // (Ajv's own words were "can't resolve reference #/$defs/x from id #")
    if (ref && !ref[1].startsWith('#')) throw new Error(`${err.message} — references to other files or URLs are not fetched here: put the referenced schema in "$defs"`);
    // (each failing place said once -- "data/items must be object,boolean" came
    // eight times -- and an items array named as the older drafts' form)
    // (a pattern this engine cannot read: named with its place, not "/[/u: Unterminated character class" alone)
    // (Firefox's words name no regular expression -- "unterminated character class", "nothing to repeat": known by the pattern found)
    if (err instanceof SyntaxError) { const src = /Invalid regular expression: \/(.*)\/[a-z]*: /s.exec(err.message); const b = badPattern(schema, src ? src[1] : err) || (src ? badPattern(schema) : null); if (b || /regular expression/i.test(err.message)) throw new Error(`a pattern in the schema is not a regular expression this validator reads${b ? ` — ${b}` : ''}: ${err.message}`); }
    const m = /^schema is invalid: (.*)$/s.exec(String(err && err.message));
    if (!m) { const n = recNote(schema); if (n && err && err.message) throw new Error(err.message + n); if (err && err.constructor === Error && err.message && !/^(?:the )?schema is invalid/.test(err.message)) throw new Error('schema is invalid: ' + err.message); throw err; } // ("enum must have non-empty array" alone, said as the schema's)
    // (each part with its place from Ajv's error object when it has one -- the joined text split at " must " cut a key "a must b")
    const placeOf = new Map(); for (const e of Array.isArray(ajv.errors) ? ajv.errors : []) { if (e && typeof e.instancePath === 'string' && typeof e.message === 'string') placeOf.set(`data${e.instancePath} ${e.message}`, [e.instancePath, e.message]); }
    const parts = placeOf.size ? [...placeOf.keys()] : [...new Set(m[1].split(/, (?=data)/))]; // (Ajv's own errors when it kept them: a key with ", data" was cut by the split)
    const old = parts.some((p) => /items must be object,boolean/.test(p)) && /"items"\s*:\s*\[/.test(JSON.stringify(schema)); // (anywhere: under properties/a too)
    // (a misspelt type: Ajv's three lines named no value -- "data/type must be equal to one of the allowed values; …")
    // (the value Ajv named by its path -- data/properties/a/type -- not one
    // found by walking: an "x-doc": {"type": "note"} was named; the other
    // errors kept beside it)
    const T = new Set(['string', 'number', 'integer', 'boolean', 'object', 'array', 'null']);
    const at = (ptr) => { let o = schema; for (const s of ptr.split('/').slice(1)) { const k = s.replace(/~1/g, '/').replace(/~0/g, '~'); if (o == null || typeof o !== 'object' || !Object.hasOwn(o, k)) return undefined; o = o[k]; } return o; };
    // ("data" is Ajv's word for what it checks -- here the schema: "data/minimum must be number" read as the document's)
    const segs = (ptr) => ptr.slice(1).split('/').map((s) => { const k = s.replace(/~1/g, '/').replace(/~0/g, '~'); return /[/~,]|^\s|\s$|^$/.test(k) ? JSON.stringify(k) : k; }).join('/');
    const where = (p) => { const own = placeOf.get(p); if (own) return `${own[0] ? `at ${segs(own[0])}` : 'at its top'}, ${own[1]}`; const mm = /^data((?:\/.*?)?) (must |should )/.exec(p); return mm ? `${mm[1] ? `at ${segs(mm[1])}` : 'at its top'}, ${p.slice(mm[0].length - mm[2].length)}` : p; };
    // (true or false where an older draft had it: "must be array" named no way on)
    const hints = [...new Set(parts.flatMap((p) => { const own = placeOf.get(p); if (!own || typeof at(own[0]) !== 'boolean') return []; const k = own[0].slice(own[0].lastIndexOf('/') + 1);
      return k === 'required' ? ['"required" is a list of names on the object, "required": ["a", "b"], not true or false on each property'] : (k === 'exclusiveMinimum' || k === 'exclusiveMaximum') && at(own[0]) === false ? [`"${k}": false is draft-04's form, and asks nothing: leave it out`] : k === 'exclusiveMinimum' || k === 'exclusiveMaximum' ? [`"${k}": true is draft-04's form: 2020-12 writes the limit itself, "${k}": ${at(own[0].slice(0, own[0].lastIndexOf('/')))[k === 'exclusiveMinimum' ? 'minimum' : 'maximum'] ?? 0}, in place of "${k === 'exclusiveMinimum' ? 'minimum' : 'maximum'}"`] : []; }))].map((h) => ' — ' + h).join('');
    const named = new Map();
    for (const p of parts) { const mm = /^data((?:\/.*?)?)\/type must be equal to one of the allowed values/.exec(p); /* (lazy: a key with a space -- "my key" -- stopped [^ ]*) */ if (!mm) continue; const ty = at(mm[1] + '/type'); const bad = (typeof ty === 'string' ? [ty] : Array.isArray(ty) ? ty : []).find((v) => typeof v === 'string' && !T.has(v)); if (bad != null) named.set(mm[1], bad); }
    if (named.size) {
      const mine = (p) => [...named.keys()].some((k) => p.startsWith(`data${k}/type `) || new RegExp(`^data${k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/type/\\d+ `).test(p));
      const seg = (s) => { const k = s.replace(/~1/g, '/').replace(/~0/g, '~'); return /[/~,]|^\s|\s$|^$/.test(k) ? JSON.stringify(k) : k; }; // (the key as written: a~1b was "a/b"; "a, b" read as two)
      const said = [...named].map(([k, v]) => `${k ? `at ${k.slice(1).split('/').map(seg).join('/')}, ` : ''}"type": ${JSON.stringify(v)} is no type`);
      const rest = parts.filter((p) => !mine(p));
      throw new Error(`schema is invalid: ${said.join('; ')} — the types are string, number, integer, boolean, object, array and null${rest.length ? '; ' + rest.map(where).join('; ') : ''}${old ? ' — "items" as an array is draft-07\'s form: 2020-12 calls it "prefixItems"' : ''}${hints}${recNote(schema)}`);
    }
    throw new Error(`schema is invalid: ${parts.map(where).join('; ')}${old ? ' — "items" as an array is draft-07\'s form: 2020-12 calls it "prefixItems"' : ''}${hints}${recNote(schema)}`);
  }
  if (ready) ready();
  // (no $ref in it: not a loop -- 50,000 properties on a flat document were said as one, or as the document's depth)
  let valid, capped = null; keepMore = 1000; placesKept = new Set(); kept = new WeakSet(); globalThis.jpPast = jpPast; globalThis.jpJoin = jpJoin; try { valid = validateFn(doc); } catch (err) { if (!(err && Array.isArray(err.jpCap))) { if (outOfStack(err)) { const loop = refLoop(schema); if (loop) throw new Error(`the schema's "$ref" leads back to itself with nothing between (${loop}): it cannot be checked`); } if (outOfStack(err) && !hasRef(schema)) throw new Error(depthOf(doc) < 1000 ? 'the schema is too large for the validator here (it ran out of stack checking it)' : 'the document nests too deeply for the validator here (it ran out of stack)'); if (outOfStack(err)) throw new Error('the validator ran out of stack on this document — the schema refers to itself without end (a $ref to itself, with nothing to stop it), or the document nests too deeply for it' + recNote(schema)); throw err; } capped = err.jpCap; } // ("Maximum call stack size exceeded" alone)
  // (past HARD_ERRORS: no verdict -- the count held branches' errors that a match would drop)
  const unchecked = !!capped;
  const raw = unchecked ? [] : validateFn.errors || [], all = raw.filter((x) => x !== HOLE && x !== HIDDEN), holes = raw.filter((x) => x === HOLE).length;
  const unknown = unknownKeywords(schema).filter((k) => !nullable || k !== 'nullable'); // (said on its own, one behind a "$ref" into "components" too)
  // (what this validator reads wrong, said beside its verdict -- by the schema's keywords, not its text: a description reading "contains" flagged it)
  // (a number in the schema written past a double's digits -- its comments out)
  let inexactSchema = false; try { inexactSchema = inexactNumberIn(noComments(schemaText)); } catch { /* (not said) */ }
  // (whether the verdict rests on a number's value at all: a schema with no
  // keyword comparing numbers is the same on doubles -- the document's text
  // not scanned for them, 95 MB of 17-digit numbers 2.5 s)
  const numeric = comparesNumbers(schema);
  return { numeric, nullable, inexactSchema, capped: holes > 0, unchecked, dyn, valid: unchecked ? false : valid, errors: shownErrors(nearestFirst(all, doc), doc), total: all.filter((e) => e.keyword !== 'propertyNames' && !underContains(e.schemaPath)).length + holes, unknown: unknown.slice(0, 20), unknownMore: Math.max(0, unknown.length - 20), ...scan(schema, { formats: false, proto: false }) };
}

// (a local $ref chain that comes back to where it began, nothing between: "#/$defs/a → #/$defs/a")
// A $ref is read against the resource it is in -- the root, or a subschema
// with an $id of its own -- as the validator reads it: "#B" is that
// resource's $anchor, "#/…" a pointer from that resource, an absolute ref the
// resource with that $id. (Against the root alone, a loop inside a nested
// resource went unnamed, and a pointer or anchor there named one that was none.)
const ROOT_BASE = 'https://json.place.invalid/schema.json';
const absURL = (ref, base) => { try { return new URL(ref, base).href; } catch { return null; } };
const resCache = new WeakMap();
function resourcesOf(root) {
  let r = resCache.get(root);
  if (r) return r;
  r = { byId: new Map(), anchors: new Map(), base: new Map(), dyn: new Map() }; resCache.set(root, r); // (one walk a schema: a walk a ref, 12,000 of them, took 95 s)
  const b0 = (typeof root.$id === 'string' && absURL(root.$id, ROOT_BASE)) || ROOT_BASE;
  r.base.set(root, b0.replace(/#.*$/, '')); r.byId.set(b0.replace(/#.*$/, ''), root); r.anchors.set(root, new Map());
  const stack = [[root, root]], seen = new Set(); let n = 0;
  while (stack.length && n++ < 2000000) {
    let [o, res] = stack.pop();
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (!Array.isArray(o)) {
      if (o !== root && typeof o.$id === 'string') { const id = absURL(o.$id, r.base.get(res)); if (id) { const b = id.replace(/#.*$/, ''); r.base.set(o, b); if (!r.byId.has(b)) r.byId.set(b, o); r.anchors.set(o, new Map()); res = o; } }
      if (typeof o.$anchor === 'string' && !r.anchors.get(res).has(o.$anchor)) r.anchors.get(res).set(o.$anchor, o);
      if (typeof o.$dynamicAnchor === 'string') { const a = o.$dynamicAnchor; if (!r.anchors.get(res).has(a)) r.anchors.get(res).set(a, o); r.dyn.set(a, (r.dyn.get(a) || 0) + 1); }
    }
    // (anchors and $ids anywhere but in data -- the validator finds one under an unknown word too: #A in "x-ext" looped on {})
    // (a map of names entered whatever its names -- a property named "default" is a schema)
    for (const [k, x] of Array.isArray(o) ? o.entries() : Object.entries(o)) { if (!x || typeof x !== 'object') continue; if (!Array.isArray(o) && NAME_MAPS.has(k) && !Array.isArray(x)) { for (const s of Object.values(x)) if (s && typeof s === 'object') stack.push([s, res]); } else if (Array.isArray(o) || !DATA_WORDS.has(k)) stack.push([x, res]); }
  }
  return r;
}
// (the subschemas under a schema object: data -- const, enum, default,
// examples -- passed over; a map of names -- properties, $defs -- entered
// whatever its names: one named "default" or "enum" hid what was under it)
// (any: every word a schema of any draft holds subschemas under -- a draft-07 hint's search, not what the validator runs)
const ANY_WORDS = new Set(['additionalItems', 'contentSchema']);
// (every object in the schema, under any key -- a $ref reaches "#/x/1" or
// "x-defs", which subschemas does not walk -- and a $ref out of it (another
// file, the metaschema): maybe. Past 2,000,000 places: maybe)
const NUMK = ['maximum', 'minimum', 'exclusiveMaximum', 'exclusiveMinimum', 'multipleOf', 'const', 'enum', 'uniqueItems'];
// (a map of names -- "properties": {"maximum": ..} -- its names no keywords; and data -- default, examples, const, enum's
// values -- not walked: a property named "maximum" took the document's numbers for compared)
const NAMEMAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']), DATA = new Set(['default', 'examples', 'const', 'enum']);
function comparesNumbers(schema) {
  const stack = [schema], seen = new Set(); let n = 0;
  while (stack.length) {
    if (++n > 2000000) return true;
    const o = stack.pop();
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (Array.isArray(o)) { for (const x of o) stack.push(x); continue; }
    if (NUMK.some((k) => Object.hasOwn(o, k)) || o.type === 'integer' || (Array.isArray(o.type) && o.type.includes('integer'))) return true;
    for (const k of ['$ref', '$dynamicRef', '$recursiveRef']) if (typeof o[k] === 'string' && o[k][0] !== '#') return true;
    for (const k in o) { const x = o[k]; if (DATA.has(k) || !x || typeof x !== 'object') continue; if (NAMEMAPS.has(k) && !Array.isArray(x)) { for (const nk in x) stack.push(x[nk]); } else stack.push(x); }
  }
  return false;
}
// (an "if" with neither "then" nor "else" is run where unevaluated* is used: for what it evaluates)
let ifAlone = false;
function childrenOf(o, any = false) {
  if (Array.isArray(o)) return o.entries();
  const out = [];
  for (const [k, x] of Object.entries(o)) {
    if (!x || typeof x !== 'object') continue;
    if (NAME_MAPS.has(k) && !Array.isArray(x)) { for (const [nk, s] of Object.entries(x)) out.push([nk, s, k]); continue; }
    if (any ? SUB_WORDS.has(k) || ANY_WORDS.has(k) : SUB_WORDS.has(k) && (k === 'if' ? ifAlone || 'then' in o || 'else' in o : k === 'then' || k === 'else' ? 'if' in o : true)) out.push([k, x]); // (only the words that hold subschemas: an "x-ext" the validator never reads held a loop said as the cause)
  }
  return out;
}
// -> [target, its resource] or null
function refAt(root, ref, res = root) {
  const R = resourcesOf(root), abs = absURL(ref, R.base.get(res) || R.base.get(root));
  if (!abs) return null;
  const h = abs.indexOf('#'), doc = R.byId.get(h < 0 ? abs : abs.slice(0, h)), frag = h < 0 ? '' : abs.slice(h + 1);
  if (!doc) return null;
  if (frag === '') return [doc, doc];
  if (!frag.startsWith('/')) { let name; try { name = decodeURIComponent(frag); } catch { return null; } const a = R.anchors.get(doc).get(name); return a ? [a, doc] : null; }
  let o = doc, in_ = doc; // (in_: the resource the pointer ends in -- through a subschema with its own $id it is that one's)
  for (const p of frag.slice(1).split('/')) { let k; try { k = decodeURIComponent(p); } catch { return null; } k = k.replace(/~1/g, '/').replace(/~0/g, '~'); if (o === null || typeof o !== 'object' || !(k in o)) return null; o = o[k]; if (o && typeof o === 'object' && !Array.isArray(o) && o !== root && typeof o.$id === 'string') in_ = o; }
  return [o, in_];
}
// (only a loop the schema uses -- reached from its root, through its
// subschemas and its $refs -- compiling or checking: a loop in $defs no one
// refers to, beside a schema or a document nesting deep, was said as the
// cause; the validator, compiling, goes only where the root leads. Never
// through data: a const, enum, default or examples holding "$ref" is a value)
function refLoop(schema) {
  for (const [o, res] of reachable(schema)) {
    if (typeof o.$ref !== 'string') continue;
    // (by the places reached, not the refs' text: "#B" in two resources is two places)
    // (any length: a loop of 49 or more was "too large or nests too deeply"; a long one said by its ends and its length)
    const seen = [o.$ref], at = new Set(); let cur = refAt(schema, o.$ref, res);
    while (cur && cur[0] && typeof cur[0] === 'object' && typeof cur[0].$ref === 'string' && seen.length < 1e5) { if (at.has(cur[0])) return seen.length > 8 ? [...seen.slice(0, 3), `… ${(seen.length - 5).toLocaleString('en-US')} more …`, ...seen.slice(-2)].join(' → ') : seen.join(' → '); at.add(cur[0]); seen.push(cur[0].$ref); cur = refAt(schema, cur[0].$ref, cur[1]); }
  }
  return null;
}
// (data, not schemas: a const, enum, default or examples holding "$ref" or "$anchor" is a value)
const DATA_WORDS = new Set(['const', 'enum', 'default', 'examples']);
// (keywords holding a subschema or a list of them -- 2020-12's, and older drafts' the hints read)
const SUB_WORDS = new Set(['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'items', 'prefixItems', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedProperties', 'unevaluatedItems']);
// (not 2020-12's additionalItems, nor contentSchema -- an annotation: the validator runs neither; "if" runs only with a
// "then" or an "else", and they only with an "if" -- a loop under one alone was said as the cause)
// (maps of names to subschemas: their keys are names -- "default", "items" -- not words)
const NAME_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']); // (dependencies: draft-07's, names to schemas or name lists)
// (each subschema once, by its place in the schema: from the root, or -- refs
// true -- only those the root reaches, $defs entered through a $ref, a
// $ref's target gone into before what waits. No cap but 2,000,000 places: at
// 200,000 a 260,000-property schema's first property's $ref, or its last's,
// was never followed, by the order of the walk)
function subschemas(schema, refs, visit, any = false) {
  const stack = [[schema, schema]], first = [], seen = new Set(); let n = 0;
  while ((first.length || stack.length) && n++ < 2000000) {
    let [o, res] = first.length ? first.pop() : stack.pop();
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (!Array.isArray(o) && o !== schema && typeof o.$id === 'string') res = o;
    if (!Array.isArray(o) && visit(o, res)) return true;
    if (refs && !Array.isArray(o) && typeof o.$ref === 'string') { const to = refAt(schema, o.$ref, res); if (to && to[0] && typeof to[0] === 'object') first.push(to); }
    for (const [, x, map] of childrenOf(o, any)) { if (refs && (map === '$defs' || map === 'definitions')) continue; stack.push([x, res]); }
  }
  return false;
}
function reachable(schema) { const out = []; subschemas(schema, true, (o, res) => { out.push([o, res]); return false; }); return out; }
// x a multiple of m, exactly: each as the decimal its shortest form spells
// (0.1 is 1e-1, not the double just above it), both scaled to whole numbers
// (two JSON values alike: Ajv's own comparison reads a member "constructor", "valueOf" or "toString" as the object's
// method -- {"constructor": {}} was no const {"constructor": {}}, {"toString": 1} a TypeError)
const isObj = (v) => v !== null && typeof v === 'object';
export function jsonEqual(a, b) {
  if (a === b) return true;
  if (!isObj(a) || !isObj(b) || Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && jsonEqual(a[k], b[k]));
}
const inEnum = (v, list) => list.some((x) => jsonEqual(v, x));
// (the last item equal to one before it, and that one: [j, i], or null)
const canon = (v) => (Array.isArray(v) ? '[' + v.map(canon).join(',') + ']' : isObj(v) ? '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}' : typeof v === 'number' ? String(v) : JSON.stringify(v));
export function sameItems(list) {
  // (numbers and texts as they are, lists and objects as their canonical text; a Map holds 2^24 at most: another past 16 million)
  const plain = [new Map()], made = [new Map()]; let r = null;
  for (let i = 0; i < list.length; i++) {
    const v = list[i], maps = isObj(v) ? made : plain, k = isObj(v) ? canon(v) : v;
    let m = null, j; for (const x of maps) { j = x.get(k); if (j !== undefined) { m = x; break; } }
    if (m) r = [j, i]; else { m = maps[maps.length - 1]; if (m.size >= 16000000) maps.push(m = new Map()); }
    m.set(k, i);
  }
  return r;
}
function decOf(x) { const m = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(String(x)); if (!m) return null; const f = m[3] || ''; return { n: BigInt(m[1] + m[2] + f), e: (+m[4] || 0) - f.length }; }
export function multipleOfExact(x, m) {
  // (a multiple past every double, 1e400: of the finite numbers, only 0 -- 7 was said valid)
  if (m === Infinity && Number.isFinite(x)) return x === 0;
  if (!Number.isFinite(x) || !Number.isFinite(m) || m <= 0) return true; // (not a number this can say: the type and the meta-schema speak of it)
  const a = decOf(x), b = decOf(m); if (!a || !b) return true;
  const e = Math.min(a.e, b.e), A = a.n * 10n ** BigInt(a.e - e), B = b.n * 10n ** BigInt(b.e - e);
  return A % B === 0n;
}
function schemaHas(schema, test) { return subschemas(schema, false, test, true); } // (a draft-07 items array under additionalItems: its hint was lost)
function hasRef(schema) { return subschemas(schema, false, (o) => typeof o.$ref === 'string' || typeof o.$dynamicRef === 'string' || typeof o.$recursiveRef === 'string'); } // (the words the validator runs: a $ref under contentSchema made "nests too deeply" a loop)
function depthOf(v) { let max = 0; const st = [[v, 1]]; while (st.length) { const [o, d] = st.pop(); if (d > max) max = d; if (max >= 1000) return max; if (o && typeof o === 'object') for (const x of Object.values(o)) if (x && typeof x === 'object') st.push([x, d + 1]); } return max; }

if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && !self.__jpDocWorker) {
  self.postMessage({ hello: true }); // (its file came: the document worker waits 20 s for this)
  self.onmessage = async (e) => {
    try {
      // (a message that could not be read: said, not a TypeError on null)
      if (!e.data) throw new Error('the document could not be handed to the validator — it nests too deeply');
      const mark = e.data.mark;
      const doc = typeof e.data.docText === 'string' ? JSON.parse(e.data.docText, (k, v) => (mark && typeof v === 'string' && v.startsWith(mark) ? Number(v.slice(mark.length)) : v)) : e.data.doc;
      self.postMessage(await runValidate(e.data.schemaText, doc, () => self.postMessage({ ready: true })));
    } catch (err) {
      // (a schema's $ref loop or a schema nested past the stack: the schema's, not the document's)
      if (outOfStack(err)) self.postMessage({ error: 'validation ran out of stack — the schema refers to itself in a loop or nests too deeply, or the document nests too deeply' });
      else self.postMessage({ error: String((err && err.message) || err) });
    }
  };
}
