// json.place schema validation, in a worker of its own: started by the
// document worker for one Validate and ended after it -- or ended when it
// takes too long. A schema "pattern" can backtrack for minutes on one long
// value (^(a+)+$ on 36 letters); in the document worker that held every
// other step, Minify queued behind it for two minutes with no way to stop.
// in:  { schemaText, doc }   out: { valid, errors: [{ message, path }], total } | { error }
import { loadLib } from './lib-load.js';

const SHOWN_ERRORS = 200;
// (a member named by the error's own params -- additionalProperties says "$
// must NOT have additional properties", the member it means left out)
const escPtr = (k) => String(k).replace(/~/g, '~0').replace(/\//g, '~1');
// (a key's hidden characters escaped, as the path's are: a U+200B was in the message unseen)
// (a comment's text out, strings kept as written)
function noComments(s) {
  let o = '', i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '"') { let j = i + 1; while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1; o += s.slice(i, j + 1); i = j + 1; }
    else if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; }
    else if (c === '/' && s[i + 1] === '*') { const j = s.indexOf('*/', i + 2); if (j < 0) return s; i = j + 2; o += ' '; } // (one never closed: not a comment, the text refused as it is)
    else { o += c; i++; }
  }
  return o;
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
  const bad = (src) => { if (want != null && src !== want) return false; try { new RegExp(src, 'u'); return false; } catch { return true; } };
  if (typeof s.pattern === 'string' && bad(s.pattern)) return `${at}/pattern ${JSON.stringify(s.pattern)}`;
  if (s.patternProperties && typeof s.patternProperties === 'object') for (const k of Object.keys(s.patternProperties)) if (bad(k)) return `${at}/patternProperties ${JSON.stringify(k)}`;
  // (names: under properties, $defs ... a key is a name -- a property called "enum" is a schema)
  for (const [k, v] of Object.entries(s)) { if (!names && (k === 'enum' || k === 'const' || k === 'examples' || k === 'default')) continue; const r = badPattern(v, want, `${at}/${k.replace(/~/g, '~0').replace(/\//g, '~1')}`, seen, !names && NAMED.has(k)); if (r) return r; }
  return null;
}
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
  let s; try { s = typeof v === 'string' ? shownName(v) : JSON.stringify(v); } catch { s = String(v); }
  if (s === undefined) s = String(v);
  if (s.length <= 80) return s;
  let c = (s.charCodeAt(78) & 0xfc00) === 0xd800 ? 78 : 79; // (not between a pair's halves: a lone \ud83d)
  // (nor inside an escape: "…aaaa\u…" -- read from the start, as \\ is one escape: its second \ looked like one's start, and \\ was cut to a lone \)
  for (let i = 0; i < c; i++) if (s.charCodeAt(i) === 92) { const e = i + (s[i + 1] === 'u' ? 6 : 2); if (e > c) { c = i; break; } i = e - 1; }
  return s.slice(0, c) + '…';
}
// (the first SHOWN_ERRORS placed only: each error's value said cost every one of 500,000 its text)
function shownErrors(all, doc) { const out = []; for (const e of all) { if (out.length >= SHOWN_ERRORS) break; const p = placed(e, doc); if (p) out.push(p); } return out; }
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
  return { message: e.message, path: e.instancePath };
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
const KNOWN = new Set(('$schema $id $ref $anchor $dynamicRef $dynamicAnchor $vocabulary $comment $defs definitions $recursiveRef $recursiveAnchor ' +
  'allOf anyOf oneOf not if then else dependentSchemas prefixItems items contains properties patternProperties additionalProperties propertyNames dependencies ' +
  'unevaluatedItems unevaluatedProperties type enum const multipleOf maximum exclusiveMaximum minimum exclusiveMinimum maxLength minLength pattern ' +
  'maxItems minItems uniqueItems maxContains minContains maxProperties minProperties required dependentRequired format ' +
  'contentEncoding contentMediaType contentSchema title description default deprecated readOnly writeOnly examples ' +
  'nullable discriminator xml externalDocs example').split(' '));
const SUBS = new Set(['not', 'if', 'then', 'else', 'items', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties', 'contentSchema']);
const LISTS = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems', 'items']);
function unknownKeywords(s, out = new Set(), depth = 0) {
  if (!s || typeof s !== 'object' || Array.isArray(s) || depth > 200) return [...out];
  for (const [k, v] of Object.entries(s)) {
    if (!KNOWN.has(k) && !/^x-/i.test(k)) out.add(k);
    if (MAPS.has(k) && v && typeof v === 'object' && !Array.isArray(v)) for (const x of Object.values(v)) unknownKeywords(x, out, depth + 1);
    else if (LISTS.has(k) && Array.isArray(v)) for (const x of v) unknownKeywords(x, out, depth + 1);
    else if (SUBS.has(k)) unknownKeywords(v, out, depth + 1);
    else if (k === 'dependencies' && v && typeof v === 'object') for (const x of Object.values(v)) if (!Array.isArray(x)) unknownKeywords(x, out, depth + 1);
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
  const Ajv = (await loadLib(new URL('../vendor/ajv2020.mjs', import.meta.url), 'the schema validator')).default;
  // (ownProperties: a document member only -- not an object's inherited
  // "constructor"; multipleOfPrecision: 0.3 is a multiple of 0.1, which a
  // double's remainder said it was not)
  // ("format" is an annotation in 2020-12, not checked -- the panel says so: validateFormats off,
  // as it was, without Ajv's "unknown format … ignored" in the console for each)
  const ajv = new Ajv({ allErrors: true, strict: false, ownProperties: true, multipleOfPrecision: 12, validateFormats: false });
  let schema;
  // (comments, as a .jsonc or a schema.json headed "// see …" has them: read past -- dropped, it was refused as "not JSON")
  try { schema = JSON.parse(schemaText); } catch (err) { const s2 = noComments(schemaText); try { if (s2 === schemaText) throw err; schema = JSON.parse(s2); } catch { throw new Error('the schema is not JSON: ' + err.message); } } // (said as the schema's: it read as the document's)
  if (schema === null || (typeof schema !== 'object' && typeof schema !== 'boolean') || Array.isArray(schema)) throw new Error('the schema must be an object (or true / false)'); // ("Cannot read properties of null")
  // (another draft said in the validator's words: no schema with key or ref
  // "http://json-schema.org/draft-07/schema#")
  // ("http://json-schema.org/schema#" is "the latest": read as 2020-12, not refused under its URL)
  if (schema && typeof schema === 'object' && typeof schema.$schema === 'string' && /^https?:\/\/json-schema\.org\/schema#?$/.test(schema.$schema)) { schema = { ...schema }; delete schema.$schema; }
  const draft = schema && typeof schema === 'object' && typeof schema.$schema === 'string' ? schema.$schema : null;
  if (draft && !/draft\/2020-12\/schema/.test(draft)) {
    const name = /draft-0?(\d+)/.exec(draft) ? `draft-${/draft-0?(\d+)/.exec(draft)[1].padStart(2, '0')}` : /2019-09/.test(draft) ? 'draft 2019-09' : draft;
    // (the items hint only where items is an array: said of every draft-07 schema)
    throw new Error(`this schema is ${name}: the validator here reads JSON Schema draft 2020-12 only — change its "$schema", and what differs${schemaHas(schema, (o) => Array.isArray(o.items)) ? ' (items as an array is prefixItems now)' : ''}`);
  }
  let validateFn;
  try { validateFn = ajv.compile(schema); } catch (err) {
    // (100,000 properties: said as a loop or nesting, which it had not)
    if (err instanceof RangeError && /call stack/i.test(err.message)) { const loop = refLoop(schema); throw new Error(loop ? `the schema's "$ref" leads back to itself with nothing between (${loop}): it cannot be compiled` : 'the schema is too large or nests too deeply for the validator here to compile (it ran out of stack)' + recNote(schema)); }
    // (a key under properties with half a surrogate pair: "URI malformed" was all it said)
    if (err instanceof URIError) { const k = loneKey(schema); throw new Error(`the validator here cannot compile a property name with half of a surrogate pair${k != null ? ` — ${shownName(k)}` : ''}: describe it under "patternProperties", or leave it out`); }
    // (a $ref elsewhere: not fetched, said so)
    // (a local one, "#/$defs/missing", is not there: no fetching to speak of)
    const ref = /can't resolve reference (\S+)/.exec(String(err && err.message));
    if (ref && !ref[1].startsWith('#')) throw new Error(`${err.message} — references to other files or URLs are not fetched here: put the referenced schema in "$defs"`);
    // (each failing place said once -- "data/items must be object,boolean" came
    // eight times -- and an items array named as the older drafts' form)
    // (a pattern this engine cannot read: named with its place, not "/[/u: Unterminated character class" alone)
    if (err instanceof SyntaxError && /regular expression/i.test(err.message)) { const src = /Invalid regular expression: \/(.*)\/[a-z]*: /s.exec(err.message); const b = badPattern(schema, src ? src[1] : null) || (src ? badPattern(schema) : null); throw new Error(`a pattern in the schema is not a regular expression this validator reads${b ? ` — ${b}` : ''}: ${err.message}`); }
    const m = /^schema is invalid: (.*)$/s.exec(String(err && err.message));
    if (!m) { const n = recNote(schema); if (n && err && err.message) throw new Error(err.message + n); throw err; }
    const parts = [...new Set(m[1].split(/, (?=data)/))];
    const old = parts.some((p) => /items must be object,boolean/.test(p)) && /"items"\s*:\s*\[/.test(JSON.stringify(schema)); // (anywhere: under properties/a too)
    throw new Error(`schema is invalid: ${parts.join('; ')}${old ? ' — "items" as an array is draft-07\'s form: 2020-12 calls it "prefixItems"' : ''}${recNote(schema)}`);
  }
  if (ready) ready();
  // (no $ref in it: not a loop -- 50,000 properties on a flat document were said as one, or as the document's depth)
  let valid; try { valid = validateFn(doc); } catch (err) { if (err instanceof RangeError && /call stack/i.test(err.message)) { const loop = refLoop(schema); if (loop) throw new Error(`the schema's "$ref" leads back to itself with nothing between (${loop}): it cannot be checked`); } if (err instanceof RangeError && /call stack/i.test(err.message) && !hasRef(schema)) throw new Error(depthOf(doc) < 1000 ? 'the schema is too large for the validator here (it ran out of stack checking it)' : 'the document nests too deeply for the validator here (it ran out of stack)'); if (err instanceof RangeError && /call stack/i.test(err.message)) throw new Error('the validator ran out of stack on this document — the schema refers to itself without end (a $ref to itself, with nothing to stop it), or the document nests too deeply for it' + recNote(schema)); throw err; } // ("Maximum call stack size exceeded" alone)
  const all = validateFn.errors || [];
  const unknown = unknownKeywords(schema);
  return { valid, errors: shownErrors(all, doc), total: all.filter((e) => e.keyword !== 'propertyNames' && !underContains(e.schemaPath)).length, unknown: unknown.slice(0, 20), unknownMore: Math.max(0, unknown.length - 20), ...scan(schema, { formats: false, proto: false }) };
}

// (a local $ref chain that comes back to where it began, nothing between: "#/$defs/a → #/$defs/a")
// (an absolute ref to this schema's own $id -- with or without a fragment --
// is local; "#name" is the $anchor of that name in the root's own resource:
// not one inside a subschema with an $id of its own, as the validator reads
// it -- the first of either, found walking across $ids, named a loop that
// was none)
const anchorMaps = new WeakMap();
function anchorsOf(schema) {
  let m = anchorMaps.get(schema);
  if (m) return m;
  m = new Map(); anchorMaps.set(schema, m); // (one walk a schema: a walk a ref, 12,000 of them, took 95 s)
  const stack = [schema], seen = new Set(); let n = 0;
  while (stack.length && n++ < 400000) {
    const o = stack.pop();
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (o !== schema && !Array.isArray(o) && typeof o.$id === 'string') continue; // (another resource)
    if (!Array.isArray(o) && typeof o.$anchor === 'string' && !m.has(o.$anchor)) m.set(o.$anchor, o);
    for (const [k, x] of Array.isArray(o) ? o.entries() : Object.entries(o)) if (x && typeof x === 'object' && !DATA_WORDS.has(k)) stack.push(x);
  }
  return m;
}
function refAt(schema, ref) {
  const h = ref.indexOf('#'), base = typeof schema.$id === 'string' ? schema.$id.replace(/#.*$/, '') : null;
  if (base && (h > 0 ? ref.slice(0, h) : ref) === base) ref = h > 0 ? ref.slice(h) : '#';
  if (ref === '#') return schema;
  if (/^#[A-Za-z_][\w.-]*$/.test(ref)) return anchorsOf(schema).get(ref.slice(1));
  if (!ref.startsWith('#/')) return undefined;
  let o = schema;
  for (const p of ref.slice(2).split('/')) { let k; try { k = decodeURIComponent(p); } catch { return undefined; } k = k.replace(/~1/g, '/').replace(/~0/g, '~'); if (o === null || typeof o !== 'object' || !(k in o)) return undefined; o = o[k]; }
  return o;
}
// (only a loop the schema uses -- reached from its root, through its
// subschemas and its $refs -- compiling or checking: a loop in $defs no one
// refers to, beside a schema or a document nesting deep, was said as the
// cause; the validator, compiling, goes only where the root leads. Never
// through data: a const, enum, default or examples holding "$ref" is a value)
function refLoop(schema) {
  for (const o of reachable(schema)) {
    if (typeof o.$ref !== 'string') continue;
    const seen = [o.$ref]; let cur = refAt(schema, o.$ref);
    while (cur && typeof cur === 'object' && typeof cur.$ref === 'string' && seen.length < 50) { if (seen.includes(cur.$ref)) return [...seen, cur.$ref].join(' → '); seen.push(cur.$ref); cur = refAt(schema, cur.$ref); }
  }
  return null;
}
// (schema words, not data: a property named "$ref", a const or enum holding one, is no reference)
const DATA_WORDS = new Set(['const', 'enum', 'default', 'examples']);
// (maps of names to subschemas: their keys are names -- "default", "items" -- not words)
const NAME_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas', 'dependencies']); // (dependencies: draft-07's, names to schemas or name lists)
// (each subschema once, by its place in the schema: from the root, or -- refs
// true -- only those the root reaches, $defs entered through a $ref. A
// $ref's target is gone into before what waits: under the cap's 200,000, a
// 260,000-property schema's first property's $ref was never followed)
function subschemas(schema, refs, visit) {
  const stack = [schema], first = [], seen = new Set(); let n = 0;
  while ((first.length || stack.length) && n++ < 200000) {
    const o = first.length ? first.pop() : stack.pop();
    if (o === null || typeof o !== 'object' || seen.has(o)) continue;
    seen.add(o);
    if (!Array.isArray(o) && visit(o)) return true;
    if (refs && !Array.isArray(o) && typeof o.$ref === 'string') { const to = refAt(schema, o.$ref); if (to && typeof to === 'object') first.push(to); }
    for (const [k, x] of Array.isArray(o) ? o.entries() : Object.entries(o)) {
      if (!x || typeof x !== 'object' || DATA_WORDS.has(k)) continue;
      if (NAME_MAPS.has(k) && !Array.isArray(x)) { if (refs && (k === '$defs' || k === 'definitions')) continue; const v = Object.values(x); for (let i = v.length - 1; i >= 0; i--) stack.push(v[i]); continue; } // (in reverse: the first property first)
      stack.push(x);
    }
  }
  return false;
}
function reachable(schema) { const out = []; subschemas(schema, true, (o) => { out.push(o); return false; }); return out; }
function schemaHas(schema, test) { return subschemas(schema, false, test); }
function hasRef(schema) { return schemaHas(schema, (o) => typeof o.$ref === 'string' || typeof o.$dynamicRef === 'string' || typeof o.$recursiveRef === 'string'); }
function depthOf(v) { let max = 0; const st = [[v, 1]]; while (st.length) { const [o, d] = st.pop(); if (d > max) max = d; if (max >= 1000) return max; if (o && typeof o === 'object') for (const x of Object.values(o)) if (x && typeof x === 'object') st.push([x, d + 1]); } return max; }

if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && !self.__jpDocWorker) {
  self.onmessage = async (e) => {
    try { self.postMessage(await runValidate(e.data.schemaText, e.data.doc, () => self.postMessage({ ready: true }))); } catch (err) {
      // (a schema's $ref loop or a schema nested past the stack: the schema's, not the document's)
      if (err instanceof RangeError && /call stack/i.test(err.message)) self.postMessage({ error: 'validation ran out of stack — the schema refers to itself in a loop or nests too deeply, or the document nests too deeply' });
      else self.postMessage({ error: String((err && err.message) || err) });
    }
  };
}
