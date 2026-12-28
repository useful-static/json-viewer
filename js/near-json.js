// JSON with slips whose one reading is plain, read in one pass and put right
// in place, every other character as it was -- tried before the repairer
// (vendor/jsonrepair.mjs), which refuses some of them and reads others as
// another value, unsaid: {"a"::1} and a text cut inside a key ("Colon
// expected"), 'it's' as it"s, {"a":1"b":2} as "1", [1, …] with a "…" in it.
// null when anything else is met -- a bare word, a line break in a string, an
// empty element, brackets that fit two ways: the repairer's, as before.
// out: { text, cut, did } -- did: what was done, in the message's words
const QUOTES = { '"': '"', "'": "'", '`': '`', '\u201c': '\u201d\u201c', '\u2018': '\u2019\u2018', '\u00b4': '\u00b4', '\u201e': '\u201c\u201d' }; // („a“, German's: a key of „a“ was "„a")
const NUM = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?(?=[\s,;\]}"'[{/\u2026]|\.\.\.|$)/y;
const NUM_CUT = /-?(?:(?:0|[1-9]\d*)(?:\.\d*)?(?:[eE][+-]?\d*)?)?$/y;
const WORD = /[A-Za-z_$][\w$]*/y;
const LITERAL = { true: 'true', false: 'false', null: 'null', True: 'true', False: 'false', None: 'null', undefined: 'null' };
// (numpy's np.int64(1), in every dict of its numbers, and Rust's Some(⏎"x",⏎): "could not read on")
const CALL = /(?:new\s+Date|ObjectId|ISODate|NumberLong|NumberInt|NumberDecimal|Some|np\.(?:u?int|float)\d+)\s*\(\s*("(?:[^"\\\n]|\\.)*"|'[^'"\\\n]*'|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*,?\s*\)/y;
// (Python's bytes, b'abc', where each is a character JSON writes too; with a \x in it the value is no text)
const BYTES = /b('(?:[^'\\\n]|\\['"\\nrt]){0,10000}'|"(?:[^"\\\n]|\\['"\\nrt]){0,10000}")(?=\s*(?:[,\]}]|$))/y;
const KEY = /(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[A-Za-z_$][\w$-]*|[\u201c\u2018][^\u201d\u2019\n]*[\u201d\u2019])\s*(?::|=)/y;
// (PHP's array with keys, ['a' => 1] -- was ["a", "=> 1"], unsaid -- and Python's set, {'x', 'y'}: {"x', 'y": …})
// (a key to 1,000 characters: a list's 10 MB text, an image in base64, was past the pattern's stack -- "nests too deeply")
const PAIRS = /\[\s*(?:'(?:[^'\\]|\\.){0,1000}'|"(?:[^"\\]|\\.){0,1000}"|-?\d+)\s*=>/y, SET = /\{\s*(?:'(?:[^'\\\n]|\\.){0,1000}'|-?\d+(?:\.\d+)?)\s*[,}]/y;
const NUMKEY1 = /-?\d+(?:\.\d+)?\s*:\s*['"[{]/y; // (the first such key, by the value after it: {'a': 'x', 5: 'y'} was {"a": "x', 5: 'y"})
const NUMKEY = /(-?\d+(?:\.\d+)?)\s*(?::|=)/y; // (a number for a key, as JavaScript, Python and PHP write one)
// (what console.log prints for the parts it leaves out: "... 98 more items" was the values 98 and "more items"; [Object], [Circular *1] a list of a word)
const MORE = /(?:\.\.\.|\u2026)\s*\d+ more (?:item|character)s?\b/y;
const SHOWN = /\[(?:Object|Array|Getter|Setter|Getter\/Setter|Circular(?: \*\d+)?|(?:Async)?(?:Generator)?Function(?:: [^\]\n]+| \(anonymous\))?|class [^\]\n]+)\]/y;
// (one long text as Python's pprint writes it, 'the first words '⏎'the rest': each piece was a text of its own. Ruby's, SQL's and PHP's words)
const PIECE = /['"][ \t]*\r?\n[ \t]*(['"])/y;
// (Python's nan and inf as NaN and Infinity are written: {'a': nan} was the text "nan", unsaid)
// (minified JavaScript's !0, !1 and void 0, Perl's undef, numpy's np.True_: each was a text, "!0", unsaid)
const OTHER = /(?:nil|NULL|TRUE|FALSE|nan|-?inf|undef|![01]|void 0|np\.(?:True|False)_)(?=\s*(?:[,;\]}]|$|\/[/*]))/y, OTHERS = { undef: 'null', '!0': 'true', '!1': 'false', 'void 0': 'null', 'np.True_': 'true', 'np.False_': 'false', nil: 'null', NULL: 'null', TRUE: 'true', FALSE: 'false', nan: '"NaN"', inf: '"Infinity"', '-inf': '"-Infinity"' };
// (a date without quotes, as console.log prints a Date: { at: 2026-12-27T10:30:00.000Z } was refused, "Object key expected")
const DATE = /\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?)?(?=\s*(?:[,;}\]]|\/[/*]|$))/y;
// (the class's name console.log and Rust print before an object -- User {…}, [Object: null prototype] {…}, Map(2) {…},
// Uint8Array(2) […]: [ User { id: 1 } ] was ["User", {"id": 1}], a value more, unsaid; at a key it was refused)
export const NAMED = /\[(?:Object|[A-Z]\w*): null prototype\] (?=\{)|(?!(?:True|False|None|NULL|TRUE|FALSE|NaN|Infinity)\b)(?:[A-Z_$][\w$.]*(?:\(\d+\))? ?(?=\{)|[A-Z][\w$]*\(\d+\) (?=\[))/y;
const at = (re, t, i) => { re.lastIndex = i; return re.exec(t); };
import { DRIVE } from './json-parse.js';
export { DRIVE }; // (a Windows path's start, its backslashes single)
const some = (n, one, many) => (n ? (n === 1 ? one : many.replace('#', n.toLocaleString('en-US'))) : '');

export function nearJson(t) {
  const two = { seen: false, put: null }, r = read(t, null, two);
  if (r && !r.brackets && !(r.cut && /[\]}]\s*$/.test(t.slice(-200)))) return r;
  // (a bracket at fault, or a text "cut" that ends in one: where its lines are set out by indentation, they say which)
  const g = byIndent(t); if (g || r) return g || r;
  // (a bracket that fits two ways: the one reading that comes out whole, or none)
  const all = two.seen ? ['kind', 'missing', 'extra'].map((m) => read(t, m, {})).filter((x) => x && !x.cut && !x.undone) : [];
  if (!all.length) return (two.put && oneBracket(t, two.put)) || (two.soft ? asBefore(t) : null);
  // ("dim":{"w":1},"h":2}} -- the } after 1, or the last: h beside dim or in it, no one can say. Said so)
  if (all.length === 1) all[0].did = all[0].did.map((s) => (/^a closing bracket (?:too many taken out|left out put in)$/.test(s) ? `${s} — check that what stands before it is where it belongs` : s));
  return all.length === 1 ? all[0] : null;
}
// ([1[}]: the [ after a value taken for one too many, and the text not whole without it: a comma missing, as it was read before)
function asBefore(t) {
  const two = { seen: false, put: null }, r = read(t, 'soft', two);
  if (r || !two.seen) return r;
  const all = ['kind', 'missing', 'extra'].map((m) => read(t, m, {})).filter((x) => x && !x.cut && !x.undone);
  return all.length === 1 ? all[0] : null;
}
import { byIndent } from './near-indent.js';
// One bracket left out or too many, where only one place can take it: a value where an object's key should be -- {"a":
// "x","y"], … -- lacks its [; a key in an array its ], or the { before it; an opener right after a value with a , or a
// closer after it opens nothing. Each tried, the rest read as it stands: the one that comes out whole, no bracket more
// at fault, or none. (Not {"a":"x"], …: its [ missing or its ] too many. Nor {"b":{"c":1},{…: where the } was is not known)
const line = (t, i) => { let n = 1; for (let k = t.indexOf('\n'); k >= 0 && k < i; k = t.indexOf('\n', k + 1)) n++; return n.toLocaleString('en-US'); };
function oneBracket(t, put) {
  const all = [];
  for (const [i, del, ins, what] of put) {
    const s = t.slice(0, i) + ins + t.slice(i + del), did = `${what} at line ${line(t, i)}`;
    try { JSON.parse(s); all.push({ text: s, cut: false, did: [did], undone: false }); continue; } catch { /* another slip in it */ }
    const q = read(s, null, {}); if (q && !q.cut && !q.undone && !q.brackets) all.push({ ...q, did: [did, ...q.did] });
  }
  // (the one that needs no other slip: [{"id":1,}"n":2}] is a } too many, not a { and a comma missing)
  const sure = all.filter((x) => x.brackets === undefined); if (sure.length === 1) return sure[0];
  return all.length === 1 ? all[0] : null;
}
const ITEM = /(?:"(?:[^"\\\n]|\\.){0,1000}"|-?\d[\d.eE+-]*|true|false|null)\s*[,\]]|[[{]/y, KEY2 = /"(?:[^"\\\n]|\\.){0,1000}"\s*:/y;
function read(t, mode, two) {
  const n = t.length, out = []; let last = 0, i = 0;
  const put = (from, to, s) => { out.push(t.slice(last, from), s); last = to; };
  const stack = [], vals = []; // '{' '['
  const c = { inner: 0, quote2: 0, colon2: 0, equals: 0, semi: 0, extra: 0, kind: 0, missing: 0, dots: 0, more: 0 /* (dots with "5 more items" after them) */, date: 0, keyNull: 0, word: 0 };
  c.pairs = c.set = 0; const own = []; let numKeys = false; // (own: by depth, a bracket written as the other kind, its closer too)
  c.shown = c.joined = 0; const words = new Set();
  c.bare = 0;
  c.named = 0; const names = new Set();
  let cutKey = null, cut = false, undone = false, changed = false, rootAt = -1, comma = -1;
  // (white space -- a non-breaking one too, written as a space -- and comments)
  const blank = (j) => {
    for (;;) {
      while (j < n && /\s/.test(t[j]) && t[j] !== '\ufeff') j++;
      if (t[j] === '/' && t[j + 1] === '/') { const e = t.indexOf('\n', j); j = e < 0 ? n : e; } else if (t[j] === '/' && t[j + 1] === '*') { const e = t.indexOf('*/', j + 2); if (e < 0) return n; j = e + 2; } else return j;
    }
  };
  const space = () => { const j = blank(i); if (j > i) { const s = t.slice(i, j); if (/[^ \t\r\n]/.test(s)) { put(i, j, s.replace(/\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)/g, '').replace(/[^ \t\r\n]/g, ' ')); changed = true; } i = j; } };
  const dots = (j) => { const m = at(MORE, t, j); return m ? m[0].length : t.startsWith('...', j) ? 3 : t[j] === '\u2026' ? 1 : 0; };
  const starts = (j) => j >= n || QUOTES[t[j]] || '[{-'.includes(t[j]) || (t[j] >= '0' && t[j] <= '9') || dots(j) || at(OTHER, t, j) || at(NAMED, t, j) || /^(?:true|false|null|True|False|None|undefined|new\s+Date\b|[A-Z]\w+\()/.test(t.slice(j, j + 24));
  const keyAt = (j) => j >= n || QUOTES[t[j]] || dots(j) || at(KEY, t, j) || at(numKeys ? NUMKEY : NUMKEY1, t, j);
  // is the quote at j its string's end: 1 yes, 0 a character of the string, 2 yes and the one after it is one too many, -1 cannot say
  const ends = (j, where) => {
    const k = blank(j + 1), d = t[k], gap = k > j + 1;
    if (k >= n) return 1;
    if (at(MORE, t, k)) return 1; // ('aaa'... 5 more characters)
    if (where === 'key') {
      if (d === ':' || d === '=') return 1;
      if (!gap && d === t[j] && /^\s*:/.test(t.slice(k + 1, k + 50))) return 2;
      return (gap && starts(k)) || '[{'.includes(d) || (QUOTES[d] && !gap) || /^(?:-?\d[\d.eE+-]*|true|false|null|True|False|None)\s*[,}\]]/.test(t.slice(k, k + 40)) ? 1 : 0; // ('on'true, 'b': its colon missing)
    }
    if (d === '}' || d === ']') return 1;
    if (d === ',' || d === ';') { const m = blank(k + 1); return m >= n || ']},'.includes(t[m]) || (where === '{' ? keyAt(m) : starts(m)) ? 1 : where === '{' ? 0 : -1; } // (["a",b","c"]: b's own quote is missing, or the first is a character)
    // (a second quote on it: one too many -- after a digit perhaps an inch mark, "5"": not said which)
    if (!gap && d === t[j] && /^\s*(?:[,\]}]|$)/.test(t.slice(k + 1, k + 50))) return /\d/.test(t[j - 1]) ? -1 : 2;
    if (!gap && d === t[j] && where !== '{') return -1; // (["a""b"]: a comma missing)
    if (!gap && where === '[' && '\u201d\u2019'.includes(t[j]) && '\u201c\u2018'.includes(d)) return 1; // ([“a”“b”]: one closes, the next opens)
    if (gap && dots(k)) return 1;
    if (where === '{' && (d === '{' || d === '[') && /^\s*[,\]}]/.test(t.slice(k + 1, k + 50))) return 1; // ("a":"x"{,"b": … -- an opener that opens nothing)
    if (where === '{') return at(KEY, t, k) && (QUOTES[d] || /\n/.test(t.slice(j, k))) ? 1 : 0;
    return where === '[' && (gap ? starts(k) : '[{'.includes(d)) ? 1 : 0;
  };
  // the string at i, its place past it; false: not to be read here
  const string = (where) => {
    let q = i;
    // (""name" -- one quote too many before it)
    if (t[q] === '"' && t[q + 1] === '"' && /[^\s,;:\]}"'/=.\u2026]/.test(t[q + 2] || ' ')) { put(q, q + 1, ''); c.quote2++; changed = true; q++; }
    let close = QUOTES[t[q]], plain = t[q] === '"'; if (!plain) { put(q, q + 1, '"'); changed = true; }
    let inner = 0, j = q + 1;
    if ((plain || (t[q] === "'" && !c.pairs)) && DRIVE.test(t.slice(j, j + 90))) return false; // (a Windows path, its \t no tab: repair-worker.js jsonishFixes first)
    for (; j < n; j++) {
      const d = t[j];
      if (d === '\n' || d === '\r') c.lines = 1;
      if (d === '\n' || d === '\r') { const tpl = t[q] === '`' && stack.length; if (!c.pairs && !tpl) return false; const w = d === '\r' && t[j + 1] === '\n' ? 2 : 1; put(j, j + w, tpl ? '\\n' : w === 2 ? '\\r\\n' : d === '\r' ? '\\r' : '\\n'); changed = true; j += w - 1; continue; } // (PHP's string and a `…` go over lines: the repairer made `it's⏎` it"s)
      if (d === '\\' && c.pairs && t[q] === "'" && !"'\\".includes(t[j + 1])) { put(j, j + 1, '\\\\'); continue; } // (in its '…' only \' and \\ are escapes)
      if (c.pairs && close.includes(d) && /^[ \t]*\.\s*['"$A-Za-z]/.test(t.slice(j + 1, j + 40))) return false; // ('a' . 'b', two texts joined: not read here)
      if (d === '\\') {
        const e = t[j + 1];
        if (e === undefined || (e === 'u' && j + 6 > n && /^[0-9a-fA-F]*$/.test(t.slice(j + 2)))) break; // (cut inside an escape)
        if (e === 'u' ? !/^[0-9a-fA-F]{4}$/.test(t.slice(j + 2, j + 6)) : !'"\\/bfnrt'.includes(e)) { if (e !== "'" && !(e === '`' && !plain) && !(e === '$' && t[q] === '`')) return false; put(j, j + 1, ''); changed = true; }
        j++; continue;
      }
      if (d < ' ') { put(j, j + 1, '\\u' + d.charCodeAt(0).toString(16).padStart(4, '0')); changed = true; continue; }
      // (a piece ends in a space or a \n, the next is on a line below, no key; one of the two in '…': JSON with a comma missing has "…" only)
      if ((d === "'" || d === '"') && where !== 'key' && close.includes(d) && /[ \t]|n/.test(t[j - 1])) {
        const m = at(PIECE, t, j);
        // (or an apostrophe in both, for which Python writes "…": ["it's one, "⏎"it's two"] was two values, unsaid)
        const both = m && d === '"' && m[1] === '"' && t.slice(Math.max(q + 1, j - 400), j).includes("'") && /^[^"\n]*'[^"\n]*"/.test(t.slice(j + m[0].length, j + m[0].length + 400));
        if (m && (d === "'" || m[1] === "'" || both) && /(?:[ \t]|(?:^|[^\\])(?:\\\\)*\\n)$/.test(t.slice(Math.max(q + 1, j - 40), j)) && !(where === '{' && at(KEY, t, j + m[0].length - 1))) { put(j, j + m[0].length, ''); c.joined++; changed = true; close = QUOTES[m[1]]; plain = m[1] === '"'; j += m[0].length - 1; continue; }
      }
      // (a quote doubled, as YAML and SQL write one in '…', where a word goes on as English does: ['it''s', 'b'] was ["it", "s", "b"], unsaid)
      // (not a key after a comma forgotten: {'a':'b''s':'c'})
      if (d === "'" && t[q] === "'" && t[j + 1] === "'" && (/\p{L}/u.test(t[j - 1]) && /^(?:s|t|d|m|ll|re|ve)(?![\p{L}\d_])/iu.test(t.slice(j + 2, j + 6))) && !(where === '{' && /^\p{L}+'\s*:/u.test(t.slice(j + 2, j + 40)))) { put(j, j + 2, "'"); c.doubled = (c.doubled || 0) + 1; changed = true; j++; continue; }
      if (close.includes(d)) {
        const e = ends(j, where);
        if (e < 0) return false;
        if (e && !(e === 2 && inner % 2)) { // ("run "x"": the first of the two closes the one inside)
          if (!plain) put(j, j + 1, '"');
          if (e === 2) { put(j + 1, j + 2, ''); c.quote2++; changed = true; }
          i = j + e; return true;
        }
        // (its own quote inside it: not after a , : [ { -- "Dev,"followers": 12 is a string whose end is missing, all after it taken in)
        if (d === '"' && (/[,:[{]\s*$/.test(t.slice(Math.max(q + 1, j - 20), j)) || /^\s*[:=]/.test(t.slice(j + 1, j + 20)))) return false;
        if (/^\s*\+\s*["'`\u201c\u2018\u00b4]/.test(t.slice(j + 1, j + 50))) return false; // ("a" + "b": the repairer joins them)
        // (no apostrophe within a word, and where a string begins or ends: it may as well be another string's -- the dogs' bowl, rock 'n' roll are neither)
        if ((!/\p{L}/u.test(t[j - 1]) || !/\p{L}/u.test(t[j + 1] || '')) && (/[,:[{(=>]\s*$/.test(t.slice(Math.max(q + 1, j - 20), j)) || /^\s*[,:=\]}]/.test(t.slice(j + 1, j + 20)))) c.loose = 1;
        inner++; if (d === '"') { put(j, j + 1, '\\"'); changed = true; }
      } else if (d === '"') { put(j, j + 1, '\\"'); changed = true; }
    }
    // (the text ends in it)
    if (inner) return false;
    if (/[\]}]\s*$/.test(t.slice(Math.max(q, n - 200)))) return false; // (the brackets are there: its closing quote is missing, not the end)
    cut = true;
    if (where === 'key') { cutKey = t.slice(q + 1, n); return true; }
    put(j, n, '"'); i = n; return true;
  };
  const value = () => { // at i, white space passed
    const where = stack[stack.length - 1] || '', d = t[i];
    if (d === '[' && stack.length) { const m = at(SHOWN, t, i); if (m) { put(i, i + m[0].length, JSON.stringify(m[0])); c.shown++; changed = true; i += m[0].length; return 'done'; } }
    if (d === '{' || d === '[') {
      // (an empty one by its name: Set(0) {} was {}, where Set(1) { 1 } is [1])
      const k = d === '[' && at(PAIRS, t, i) ? '{' : d === '{' && (at(SET, t, i) || (/\bSet(?:\(0\))? ?$/.test(t.slice(Math.max(0, i - 8), i)) && /^\{\s*\}/.test(t.slice(i, i + 20)))) ? '[' : d;
      if (!stack.length) rootAt = i; stack.push(k); own[stack.length] = k !== d;
      if (k !== d) { put(i, i + 1, k); changed = true; if (k === '{') c.pairs++; else c.set++; }
      i++; return 'open';
    }
    if (QUOTES[d]) return string(where) ? 'done' : null;
    { const b = at(DATE, t, i); if (b) { put(i, i + b[0].length, `"${b[0]}"`); c.bare++; changed = true; i += b[0].length; return 'done'; } }
    let m = at(NUM, t, i);
    if (m && m[0]) { i += m[0].length; return 'done'; }
    if ((m = at(NUM_CUT, t, i)) && m[0]) { const s = m[0].replace(/(?:\.|[eE][+-]?|-)$/, ''); if (s) put(i + s.length, n, ''); else { put(i, n, 'null'); c.keyNull++; } i = n; cut = changed = true; return 'done'; }
    if ((m = at(BYTES, t, i))) { put(i, i + m[0].length, `"${m[1].slice(1, -1).replace(/\\'|\\[^]|"/g, (x) => (x === "\\'" ? "'" : x === '"' ? '\\"' : x))}"`); c.bytes = (c.bytes || 0) + 1; changed = true; i += m[0].length; return 'done'; }
    if ((m = at(CALL, t, i))) { const v = m[1][0] === "'" ? `"${m[1].slice(1, -1)}"` : m[1]; put(i, i + m[0].length, v); if (/^new/.test(m[0])) c.date++; changed = true; i += m[0].length; return 'done'; }
    if ((m = at(OTHER, t, i))) { put(i, i + m[0].length, OTHERS[m[0]]); words.add(m[0]); changed = true; i += m[0].length; return 'done'; }
    if ((m = at(WORD, t, i))) {
      const e = i + m[0].length;
      if (Object.hasOwn(LITERAL, m[0]) && (e >= n || /[\s,;\]}"/]/.test(t[e]))) { if (LITERAL[m[0]] !== m[0]) { put(i, e, LITERAL[m[0]]); changed = true; } i = e; return 'done'; }
      // (cut inside true, false, null: "tru" was put as a text)
      if (e >= n) { const w = ['true', 'false', 'null'].find((x) => x.startsWith(m[0])); if (w) { put(i, n, w); c.word++; i = n; cut = changed = true; return 'done'; } }
    }
    return null;
  };
  let want = 'value'; // value | first (a value or a closer) | key | colon | after
  for (;;) {
    const past = i; // (right after the value before)
    space();
    const top = stack[stack.length - 1], d = t[i];
    if (i >= n) break;
    if (want === 'after' && !stack.length) {
      if (d === ';') { put(i, i + 1, ''); changed = true; i++; continue; }
      if (d === '}' || d === ']') { if (/^[\s}\];]*$/.test(t.slice(i))) { put(i, n, ''); c.extra += t.slice(i).replace(/[\s;]/g, '').length; /* (each: of }}} "a closing bracket" was said) */ changed = true; i = n; break; } return null; }
      // ({"a": {"b": 1}}, "c": 2} -- the closer before this one too many: the document goes on, to a closer of its own)
      if (d === ',' && !undone && rootAt >= 0 && comma >= last && comma > 0 && ']}'.includes(t[comma - 1]) && (t[rootAt] === '[' || keyAt(blank(i + 1)))) { put(comma, comma + 1, ''); stack.push(t[rootAt]); undone = true; c.extra++; changed = true; continue; }
      return null;
    }
    if (d === '}' || d === ']') {
      // (a ] between a colon and its value closes nothing: {"a":]1} was refused, "could not read on")
      if (want === 'value' && top === '{' && d === ']') { const k = blank(i + 1); if (k < n && starts(k) && !dots(k)) { put(i, i + 1, ''); c.extra++; c.early = (c.early || 0) + 1; changed = true; i++; continue; } }
      // (a } between a colon and its value, too: [{"id":}5,"n":2}] was [{"id":null},5,{"n":2}])
      if (!mode && want === 'value' && top === '{' && d === '}') { const k = blank(i + 1); if (k < n && !'[{'.includes(t[k]) && starts(k) && !dots(k)) two.put ??= [[i, 1, '', 'a closing } too many taken out']]; }
      if (want === 'colon' || (want === 'value' && top === '{')) { if (d !== '}') return null; if (want === 'colon') return null; put(i, i, 'null'); c.keyNull++; changed = true; want = 'after'; continue; }
      const mine = own[stack.length] && d === (top === '{' ? ']' : '}'), open = mine ? top : d === '}' ? '{' : '[';
      if (top !== open) {
        // (another one's missing before it, or this one of the other kind, or one too many: each read to the end, by nearJson below)
        if (stack.includes(open)) {
          if (mode === 'soft') { two.seen = true; return null; }
          two.seen = true; if (!mode) { if (d === '}' && /[^\s\]}]\s*$/.test(t.slice(past - 1, i))) two.put ??= [[i, 1, '', 'a closing } too many taken out']]; return null; } // (["a"},"b"]: no { it could be the end of)
          if (mode === 'missing') { put(i, i, top === '{' ? '}' : ']'); stack.pop(); c.missing++; changed = true; continue; }
          if (mode === 'extra') { if (t[i - 1] !== d) return null; put(i, i + 1, ''); c.extra++; changed = true; i++; continue; }
        } else if (stack.length > 1 && want === 'after' && /^\s*(?:,|$)/.test(t.slice(i + 1, i + 50)) && t[i - 1] === d) { put(i, i + 1, ''); c.extra++; changed = true; i++; continue; }
        if (stack.length === 1 && t[i - 1] === d) { put(i, i + 1, ''); c.extra++; changed = true; i++; continue; }
        put(i, i + 1, top === '{' ? '}' : ']'); c.kind++; changed = true;
      }
      if ((want === 'value' || want === 'key') && comma >= last) { put(comma, comma + 1, ''); changed = true; } else if ((want === 'value' || want === 'key') && comma >= 0) return null; // (a comma before a closer)
      if (mine) put(i, i + 1, top === '{' ? '}' : ']');
      stack.pop(); if (!stack.length) comma = out.length && last > i ? -1 : i; i++; want = 'after'; continue;
    }
    if (want === 'after') {
      const dd = dots(i);
      if (dd) { put(i, i + dd, ''); if (at(MORE, t, i)) c.more++; else c.dots++; changed = true; i += dd; continue; }
      // (PHP's last comma, a comment after it before the closer, as its config files have: read as no pairs, ["a\" => \"x"] came of it)
      if (d === ',' && c.pairs) { const k = blank(i + 1); if (t[k] === ']' || t[k] === '}') { put(i, i + 1, ''); changed = true; comma = -1; i++; continue; } }
      if (d === ',' || d === ';') { if (d === ';') { put(i, i + 1, ','); c.semi++; changed = true; comma = -1; } else comma = i; i++; space(); if (t[i] === ',' || t[i] === ';') return null; if (d === ';' && (t[i] === '}' || t[i] === ']')) return null; want = top === '{' ? 'key' : 'value'; continue; }
      // ("n":1{,"b":2 and "n":1{}} -- an opener that opens nothing; [1 []] is a comma missing)
      if (top === '[' && (d === '{' || d === '[') && !mode) two.soft = true;
      if ((d === '{' || d === '[') && !mode) { const e = t[blank(i + 1)]; if (e === ',' || e === '}' || e === ']') { two.put ??= [[i, 1, '', `an opening ${d} too many taken out`]]; if (top === '{' || e !== (d === '{' ? '}' : ']')) return null; } }
      if (top === '{' ? !at(KEY, t, i) : !starts(i)) return null;
      if (last <= past) put(past, past, ','); else put(i, i, ','); comma = -1; changed = true; want = top === '{' ? 'key' : 'value'; continue; // (a comma missing)
    }
    if (want === 'colon') {
      if (d === ':') { i++; const k = blank(i); if (t[k] === ':') { put(i, k + 1, ''); c.colon2++; changed = true; i = k + 1; } } else if (d === '=') { const w = t[i + 1] === '>' ? 2 : 1; put(i, i + w, ':'); if (w === 1 || !c.pairs) c.equals++; /* (PHP's => is said as such) */ changed = true; i += w; } else if (starts(i)) { put(i, i, ':'); changed = true; } else return null;
      want = 'value'; continue;
    }
    // (a "..." or "…" for parts left out, and the comma after it)
    const dd = dots(i);
    if (dd && want !== 'colon' && !(top === '{' && want === 'value') && stack.length) {
      const k = blank(i + dd); let to = i + dd; if (t[k] === ',') { to = k + 1; if (t[blank(to)] === ',') return null; } else if (t[k] !== '}' && t[k] !== ']' && k < n && !(top === '{' ? at(KEY, t, k) : starts(k))) return null;
      if ((t[k] === '}' || t[k] === ']') && comma >= last) { put(comma, comma + 1, ''); comma = -1; want = 'after'; } // ([1, 2, …]: its comma with it)
      put(i, to, ''); if (at(MORE, t, i)) c.more++; else c.dots++; changed = true; i = to; continue;
    }
    if ((want === 'key' || (want === 'first' && top === '{')) && t[i] !== '"') { const m = at(NUMKEY, t, i); if (m) { put(i, i + m[1].length, `"${m[1]}"`); changed = numKeys = true; i += m[1].length; want = 'colon'; continue; } }
    if (c.pairs && want === 'colon' && t[i] === '=' && t[i + 1] !== '>') return null;
    if (want === 'key' && vals[stack.length] !== undefined && at(ITEM, t, i)) {
      // (of one sort with the value before it; "a":["x"],"y"], … has a ] too many)
      const v = vals[stack.length], sort = (x) => ('[{'.includes(x) ? x : ''); let k = i - 1; while (k > v && /[\s,]/.test(t[k])) k--;
      if (sort(t[v]) === sort(d)) two.put ??= [[v, 0, '[', 'an opening [ left out put in']]; else if (t[v] === '[' && t[k] === ']') two.put ??= [[k, 1, '', 'a closing ] too many taken out']];
      return null;
    }
    if (want === 'key' || (want === 'first' && top === '{')) {
      if (QUOTES[d]) { const from = i, z = out.length, l = last; if (!string('key')) return null; if (cutKey !== null) { out.length = z; last = l; i = from; break; } } else { const m = at(WORD, t, i); if (!m) return null; const e = i + m[0].length; if (e >= n) { cut = true; cutKey = m[0]; break; } if (!/^\s*[:=]/.test(t.slice(e, e + 50))) return null; put(i, e, `"${m[0]}"`); changed = true; i = e; }
      want = 'colon'; continue;
    }
    { const m = at(NAMED, t, i); if (m) { put(i, i + m[0].length, ''); c.named++; if (names.size < 4) names.add(m[0].trim()); changed = true; i += m[0].length; } }
    if (top === '[' && d === '"' && !own[stack.length] && at(KEY2, t, i)) {
      let k = i - 1; while (k > 0 && /\s/.test(t[k])) k--;
      // (after an object, its first key again: [{"id":1},"id":2}] -- [{"id":1},"n":2}] has a } too many as likely)
      const v = vals[stack.length], own1 = at(KEY2, t, i)[0], put = [];
      if (t[k] !== ',' || t[v] !== '{' || t.startsWith(own1, blank(v + 1))) put.push([i, 0, '{', 'an opening { left out put in']);
      if (t[k] === ',' && stack[stack.length - 2] === '{') put.push([k, 0, ']', 'a closing ] left out put in']);
      if (t[k] === '}' && t[v] === '{' && !t.startsWith(own1, blank(v + 1))) put.push([k, 1, '', 'a closing } too many taken out']);
      two.put ??= put; return null;
    }
    if (top === '{' && want === 'value' && d === '"' && at(KEY2, t, i)) { two.put ??= [[i, 0, '{', 'an opening { left out put in']]; return null; } // ("a":"b":1}, …)
    vals[stack.length] = i; vals.length = stack.length + 1; // (where the last value of each open bracket began)
    const v = value(); if (!v) return null;
    if (v === 'open') { want = 'first'; comma = -1; } else want = 'after';
    if (v === 'done' && !stack.length) comma = -1;
  }
  // the text's end: what is open is closed there. A key cut inside is left
  // out -- no one can say what it was -- one whole with no value is given null
  if (undone && stack.length) return null; // (two documents, a comma between: no closer too many)
  if (c.extra && c.keyNull) return null; // ({"a":}}: its opening bracket is missing, the closers are right)
  // (a ] before a value, and a closer after it that fits nothing: the ] was a [ -- {"a":]1]} was {"a": 1}, and in
  // [{"a":]1],"b":2}] the members after it went to the object around)
  if (c.early && (c.missing || c.kind || c.extra > c.early)) return null;
  // (its own quote kept inside a string, in a text with a string over several lines, numbers for keys or PHP's pairs: the string's
  // end is missing as likely -- {a: `x,⏎ b: `y`} was {"a": "x,⏎ b: `y"}, b gone unsaid. The repairer's, as before those were read here)
  if (c.loose && (c.lines || numKeys || c.pairs || c.set)) return null;
  if (want === 'value' && !stack.length) return null;
  if (stack.length) {
    const inObj = stack[stack.length - 1] === '{'; cut = changed = true; let end = '';
    if (cutKey !== null || want === 'key' || (want === 'value' && !inObj)) { const k = cutKey !== null ? i : n; if (comma >= last) { put(comma, comma + 1, ''); } else if (want !== 'first') return null; put(k, n, ''); } else if (want === 'colon') { end = ': null'; c.keyNull++; } else if (want === 'value') { end = 'null'; c.keyNull++; }
    for (let k = stack.length - 1; k >= 0; k--) end += stack[k] === '{' ? '}' : ']';
    // (the closers before the text's last line end)
    if (last < n) { const w = /\s*$/.exec(t.slice(Math.max(last, n - 1000), n))[0].length; put(n - w, n - w, end); } else out.push(end);
  }
  if (!changed) return null;
  const text = out.join('') + t.slice(last);
  try { JSON.parse(text); } catch { return null; }
  const did = [
    cutKey !== null && (cutKey ? `the last key, cut off (“${cutKey.length > 40 ? cutKey.slice(0, 40) + '…' : cutKey}”), left out` : ''), // (nothing of it but its quote: nothing to say)
    some(c.keyNull, 'a key with no value given null', '# keys with no value given null'),
    some(c.word, 'the last word, cut off, completed (true, false or null)', ''),
    some(c.inner, 'a quote inside a string kept as a character of it', '# quotes inside strings kept as characters of them'),
    some(c.missing, 'a closing bracket left out put in', '# closing brackets left out put in'),
    some(c.quote2, 'a quote too many taken out', '# quotes too many taken out'),
    some(c.doubled, 'a quote written twice in a text (it\'\'s) read as one', '# quotes written twice in texts (it\'\'s) read as one each'),
    some(c.colon2, 'a colon too many taken out', '# colons too many taken out'),
    some(c.equals, '= read as a colon', '= read as a colon in # places'),
    some(c.semi, 'a semicolon read as a comma', '# semicolons read as commas'),
    some(c.extra, 'a closing bracket too many taken out', '# closing brackets too many taken out') + (undone ? ' — check that what follows it is where it belongs' : ''),
    some(c.kind, 'a closing bracket of the wrong kind put right', '# closing brackets of the wrong kind put right'),
    some(c.dots, 'a "…" placeholder taken out', '# "…" placeholders taken out'),
    some(c.date, 'new Date(…) became the text or number in it', '# new Date(…) became the text or number in them'),
    some(c.pairs, 'an array written with => (PHP) became an object', '# arrays written with => (PHP) became objects'),
    some(c.set, 'a set {…} became an array', '# sets {…} became arrays'),
    c.more && `what “${/(?:\.\.\.|\u2026)\s*\d+ more (?:item|character)s?/.exec(t)[0]}” stands for was not in the text: it is taken out`,
    some(c.shown, 'a value printed only as its kind ([Object], [Function]) kept as that text', '# values printed only as their kind ([Object], [Function]) kept as that text'),
    c.named && `${c.named === 1 ? 'a name' : `${c.named.toLocaleString('en-US')} names`} (${[...names].slice(0, 3).map((s) => (s.length > 40 ? s.slice(0, 40) + '…' : s)).join(', ')}${names.size > 3 ? ', …' : ''} before a bracket) left out`,
    some(c.bare, 'a date without quotes became a text', '# dates without quotes became texts'),
    some(c.bytes, 'Python’s bytes (b\'…\') became a text', '# of Python’s bytes (b\'…\') became texts'),
    c.joined && 'a text written in pieces (\'…\' \'…\') joined into one',
    words.size && [...words].map((w) => `${w} became ${OTHERS[w]}`).join(', '),
  ].filter(Boolean);
  return { text, cut, did, undone, brackets: !!(c.extra || c.missing || c.kind) };
}
