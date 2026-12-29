import { hashText } from './json-parse.js';
// json.place repair worker: jsonrepair, off the document's worker. A repair
// slows with size squared -- minutes on a few MB with many problems -- and
// run on the document's worker it held every query and edit behind it, could
// not be stopped, and, finishing after the page had given up, swapped the
// worker's document for the repaired one the page never showed. Here the page
// ends a run by ending this worker, and the repaired text is only a text: the
// page parses it when it takes it.
// in:  { id, text }   out: { id, text, emptyAt } | { id, error }
import { loadLib } from './lib-load.js';
import { repairNote, afterComments } from './limits.js';
import { nearJson, DRIVE, NAMED } from './near-json.js';
import { repairLines } from './repair-lines.js';
import { repairWrapped } from './json-wraps.js';
import { repairAround } from './json-around.js';
import { checkRepair, checkSaid } from './repair-check.js';

// An empty element -- "[1,2,3,,4]", "[,1]", "{,"a":1}": jsonrepair reads its
// second comma as the start of a new array, [[1,2,3],4], and says nothing.
// Where the first one is, so the page can point at it after the repair (a
// refusal pointed inside strings jsonrepair reads, and stopped repairs that
// were right): a comma whose last significant character before it is "[",
// "{" or another comma; strings -- "...", '...', “...”, ‘...’, `...`,
// ´...´, as jsonrepair reads them -- and comments passed over. (Dropping them
// first was tried: jsonrepair also reads curly quotes, backticks and an
// unclosed string, and a ,, inside one of those went from the value; telling
// the two apart cost a second repair and failed on what JSON.parse rejects.)
const CLOSE = { '"': '"', "'": "'", '\u201c': '\u201d\u201c', '\u2018': '\u2019\u2018', '`': '`', '\u00b4': '\u00b4' };
// (an empty element in an array -- [1,2,,3] became [[1,2],3], valid -- is found by the repairer's own reading, holes() in
// the worker below: a scan of our own here, its strings and comments read otherwise, was wrong both ways)
export function firstEmptyElement(t) {
  let last = '', i = 0;
  const n = t.length;
  while (i < n) {
    const c = t[i];
    const close = CLOSE[c];
    if (close) {
      let j = i + 1;
      while (j < n && !close.includes(t[j])) { if (t[j] === '\\') j++; j++; }
      i = j + 1; last = '"'; continue;
    }
    if (c === '/' && t[i + 1] === '/') { const j = t.indexOf('\n', i); i = j < 0 ? n : j; continue; }
    if (c === '/' && t[i + 1] === '*') { const j = t.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; }
    if (c === ',' && (last === '[' || last === '{' || last === ',')) return i;
    if (c !== ' ' && c !== '\t' && c !== '\n' && c !== '\r') last = c;
    i++;
  }
  return -1;
}

// Documents side by side on a line -- {"a":1}{"b":2}, [1][2] -- one array of
// them, as JSON Lines on separate lines are read: the repairer stopped at the
// second ("Unexpected character "{" at position 8"). Split only where a whole
// top-level value closed -- brackets balanced, strings skipped -- with only
// space between: {"a": 1 {"b": 2}} (a comma missing inside) is one value, and
// fails as before; every part repaired, or the repairer's own failure. No cap:
// one past a cap was dropped unsaid.
export function topValues(text) {
  // (what the repairer reads as strings and comments skipped -- "", '', ``,
  // “”, ‘’, // and /* */: an apostrophe in a comment, a } in one, were
  // counted; a closer closes up to its own opener, as the repairer reads
  // {"a":[1} -- and a value unclosed at the end is no split)
  // (CLOSE above, firstEmptyElement's: a curly quote closed by either of its kind, as the repairer reads “x“)
  const out = []; let i = 0; const n = text.length;
  const space = () => {
    for (;;) {
      while (i < n && /\s/.test(text[i])) i++;
      if (text.startsWith('//', i)) { const e = text.indexOf('\n', i); i = e < 0 ? n : e + 1; }
      else if (text.startsWith('/*', i)) { const e = text.indexOf('*/', i + 2); if (e < 0) return false; i = e + 2; }
      else return true;
    }
  };
  while (i < n) {
    if (!space()) return null;
    if (i >= n) break;
    if (text[i] !== '{' && text[i] !== '[') return null;
    const s = i; const stack = [];
    for (; i < n; i++) {
      const c = text[i];
      if (CLOSE[c]) {
        const q = CLOSE[c]; let j = i + 1;
        for (; j < n && !q.includes(text[j]); j++) if (text[j] === '\\') j++;
        if (j < n) { i = j; continue; }
        if (c === '"' || c === '`') return null; // (unclosed: no split that is not a guess)
        continue; // (a curly, single or acute quote never closed -- ‘x} -- is text, an apostrophe)
      }
      if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); if (e < 0) return null; i = e; continue; }
      if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); if (e < 0) return null; i = e + 1; continue; }
      if (c === '{' || c === '[') stack.push(c);
      else if (c === '}' || c === ']') {
        const k = stack.lastIndexOf(c === '}' ? '{' : '[');
        if (k < 0) return null;
        stack.length = k;
        if (!stack.length) { i++; break; }
      }
    }
    if (stack.length) return null;
    out.push(text.slice(s, i));
  }
  return out;
}
// JSON5's hex numbers -- 0x1F, -0xff -- as their decimal value: the
// repairer made them strings ("0x1F"), a type changed, said only "repaired".
// Outside strings and comments only (the CLOSE table's quotes); a big one
// exactly (BigInt). n: how many were written.
const HEX = /([-+]?)0[xX]([0-9a-fA-F]+)(?![\w.$])/y;
// (a whole value only: in its stretch of the line -- since the start, a line break or
// [ { , : ( -- nothing but quoted strings, numbers and other hex values before it, and
// the end, a line break, a comment, , ] } ), a string or another number after it.
// Anything else makes the stretch an unquoted text, which the repairer keeps as one
// string: "call 0x10 now", "café 0x10", "issue #0x1F", "room 101 0x10", "1.2.3.4
// 0x10", a key 0x1. ["a" 0x10] and [1 2 0x3] are values the repairer splits: numbers.
// The whole run of digits read: a 100-digit one was cut at 80 and written wrong)
const NUM_TOKEN = /^(?:[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[-+]?0[xX][0-9a-fA-F]+)$/;
// U+FEFF outside strings and comments taken out (in a string, a character of its value, kept)
export function stripStrayBom(text) {
  if (!text.includes('\ufeff')) return { text, n: 0, at: [] };
  let out = '', last = 0, n = 0; const at = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34 || c === 39 || c === 96) { i++; while (i < text.length && text.charCodeAt(i) !== c) { if (text.charCodeAt(i) === 92) i++; i++; } } /* (" ' ` strings: a BOM in one is its value's) */
    else if (c === 47 && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; }
    else if (c === 47 && text[i + 1] === '*') { const j = text.indexOf('*/', i + 2); i = j < 0 ? text.length : j + 1; } /* (a quote in a comment no string's start) */
    else if (c === 0xfeff) { out += text.slice(last, i); last = i + 1; n++; at.push(i - n + 1); } /* (at: where each was, in the text after it -- a failure there maps back) */
  }
  return { text: n ? out + text.slice(last) : text, n, at };
}
// (the line's last " before i not a string's close: nothing after it -- "a" # b" -- or a word, not , : ] } --
// ["say "hi 1 # there" -- a stray quote's string runs on to the " in the cut; "a": 1 # 5" screen is a comment's)
function strayBefore(text, i, inObject) {
  // (looked for on this line only: with no " in the lines before, each # read back to the text's start, 500 KB of "a: 1 # b" lines took 4 s)
  let q = i - 1; while (q >= 0 && text[q] !== '"' && text[q] !== '\n' && text[q] !== '\r') q--;
  if (q < 0 || text[q] !== '"') return false;
  // (a value after it -- "a" 1 # 5" screen, a colon missing -- a key's close: only a word, "say "hi 1, is a string's)
  // (in an object only -- in an array, ["it was "true # y" and ["pick "[1] # u" are a stray quote's string)
  return !(inObject ? /^\s*(?:[,:\]}[{"]|-?\d|(?:true|false|null)\b)/ : /^\s*[,:\]}]/).test(text.slice(q + 1, i));
}
// What the repairer reads wrongly, put right first (tried first; if that
// text will not repair, the text as it was is):
// - in a "…" string, a backslash before a character JSON does not escape --
//   \q, \x41 -- doubled: the repairer dropped it, "x\qy" became "xqy" unsaid;
//   a raw control character (but tab and line ends, which it escapes) as
//   \u00XX: "a\u0001b" written raw failed, "Invalid character";
// - JSON5's own escapes in a '…' string -- \x41, \v, \0, which the repairer
//   made x41, v and 0, unsaid -- as JSON's; and a line continued, a backslash
//   at its end, joined in either kind of string: its break stayed, a problem;
// - with hashes, a # comment -- # then a space or the line's end -- taken out
//   to its line's end: one first on its line, whatever it holds ("  # \"y\":
//   \"2\"," a key commented out; a JSON string spans no line); one after [ { ,
//   its cut not ending the text in a closer ("[# -1.5e-3, -0.5]"); one after
//   a whole value (2, true, "x", ], }) and a space, its cut holding no JSON
//   shape -- a ", ": or " and a closer is a stray quote's string ("it"s 5 # y
//   z", "b": [1, 2]} lost "b"). Not after a word: "see # below" is a value's;
// - JSON5's numbers -- +1, .5, -.5, +Infinity -- as JSON's: each failed, or
//   ".5" was kept as it is, still a problem -- a whole token only, its end a
//   , ] } or space ("-.5\"" is a string's, cut by a stray quote).
// (Python's tuple at a value's place, (640, 480): the place of its ")", or -1 -- one bracket pair, a comma of its own in it or
// nothing; a call's, ObjectId(…), has its name before it and is the repairer's; (1 + 2) is no list. To 10,000 characters, and left.n in all: 24,000 never closed took 14 s)
function tupleEnd(text, i, left) {
  let depth = 0, comma = false, any = false;
  for (let j = i, end = Math.min(text.length, i + 10000, i + left.n); j < end; j++) {
    left.n--; const c = text[j];
    if (c === '"' || c === "'") { any = true; for (j++; j < end && text[j] !== c; j++) if (text[j] === '\\') j++; continue; }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { if (!--depth) return c === ')' && (comma || !any) ? j : -1; }
    else if (c === ',' && depth === 1) { if (!any) return -1; comma = true; }
    if (j > i && !/\s/.test(c)) any = true;
  }
  return -1;
}
// (tuples: asked for, when nothing else repairs the text -- in 'O'Neil, (jr, sr)' a stray quote ends the string for this
// scan, and the value's own (jr, sr) became [jr, sr], unsaid)
export function jsonishFixes(text, hashes = false, withTuples = false) {
  let out = '', i = 0, last = 0, esc = 0, hash = 0, other = 0; const len = text.length;
  const put = (from, to, s) => { out += text.slice(last, from) + s; last = to; };
  let start = true; // (at a value's start: after [ { , : ( or a line start)
  const lineOn = (j) => j + (text[j + 1] === '\r' && text[j + 2] === '\n' ? 3 : 2); // (past a backslash and its line end)
  let stray = false; const tupleEnds = new Set(), left = { n: 4 * len + 100000 }; let tuples = 0;
  const open = []; // (the brackets open outside strings: an object's or an array's)
  while (i < len) {
    const c = text[i];
    if (withTuples && c === '(' && start && (open.length || tuples || (i < 1000 && !text.slice(0, i).trim()))) { const e = tupleEnd(text, i, left); if (e > 0) { put(i, i + 1, '['); tupleEnds.add(e); tuples++; i++; continue; } }
    if (c === ')' && tupleEnds.has(i)) { put(i, i + 1, ']'); start = false; i++; continue; }
    if (c === '[' || c === '{') open.push(c); else if ((c === ']' || c === '}') && open.length) open.pop();
    if (c === '"') {
      let j = i + 1, goesOn = null;
      // (a Windows path, its backslashes single -- "C:\temp\new" -- was a tab and a line break: each kept, one before its closing " too)
      const drive = DRIVE.test(text.slice(j, j + 90));
      for (; j < len && text[j] !== '"'; j++) {
        const d = text[j], k = d.charCodeAt(0);
        if (d === '\\') {
          const e = text[j + 1];
          if (drive && e === '"' && /^\s*[,}\]]/.test(text.slice(j + 2, j + 200))) { put(j, j + 1, '\\\\'); esc++; j++; break; }
          if (drive && e !== undefined && !'\\"\n\r'.includes(e)) { put(j, j + 1, '\\\\'); esc++; continue; }
          if (e === "'") { put(j, j + 1, ''); other++; j++; continue; } // (JavaScript's \': "it\'s" was "it\\'s", a backslash more)
          if (e === 'u' ? /^[0-9a-fA-F]{4}$/.test(text.slice(j + 2, j + 6)) : e !== undefined && '"\\/bfnrt'.includes(e)) { j++; continue; }
          if (e === undefined) continue; // (a cut text: the repairer's)
          // (a line continued, where the string ends as one on a line after: "C:\ with its quote missing is the repairer's)
          if (e === '\n' || e === '\r') { const to = lineOn(j); if (goesOn === null) { let k = to; while (k < len && text[k] !== '"') k += text[k] === '\\' ? 2 : 1; goesOn = k < len && /^\s*(?:[,:\]}]|\/[/*]|$)/.test(text.slice(k + 1, k + 200)); } if (goesOn) { put(j, to, ''); other++; j = to - 1; } continue; }
          put(j, j + 1, '\\\\'); esc++; continue;
        }
        if (k < 32 && k !== 9 && k !== 10 && k !== 13) { put(j, j + 1, '\\u' + k.toString(16).padStart(4, '0')); other++; }
      }
      if (/^[ \t]*[^\s,:\]})+;#'"\/]/.test(text.slice(j + 1, j + 60))) stray = true; // (a word right after a string: a quote inside a value)
      i = j + 1; start = false; continue;
    }
    if (CLOSE[c]) {
      const q = CLOSE[c]; let j = i + 1; const five = [], drive = c === "'" && DRIVE.test(text.slice(i + 1, i + 91)); // (a Windows path, its backslashes single: 'C:\x86\vendor' is no U+0086, 'C:\temp' no tab)
      for (; j < len && !q.includes(text[j]); j++) if (text[j] === '\\') {
        const e = text[j + 1];
        if ((c === "'" || c === '`') && start) {
          if (drive && e && !/["'\\\r\n]/.test(e)) { five.push([j, j + 1, '\\\\', true]); continue; }
          if (e === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(j + 2, j + 4))) five.push([j, j + 4, '\\u00' + text.slice(j + 2, j + 4)]);
          else if (e === 'v') five.push([j, j + 2, '\\u000b']);
          else if (e === '0' && !/\d/.test(text[j + 2] || '')) five.push([j, j + 2, '\\u0000']);
          else if (e === '\n' || e === '\r') { five.push([j, lineOn(j), '']); j = lineOn(j) - 1; continue; }
          // (one JSON does not know, as in a "…" string: '\d+' was "d+", unsaid. JavaScript drops the backslash, Python keeps it: kept, and said)
          // (\1, \033, \x4 and \u{1F600} too, as the tree reads them: '(\w)\1' was "(\w)1")
          else if (e && !(e === 'u' ? /^[\da-fA-F]{4}$/.test(text.slice(j + 2, j + 6)) : /["'\\/bfnrt`]/.test(e)) && !(c === '`' && /[${]/.test(e))) five.push([j, j + 1, '\\\\', true]);
        }
        j++;
      }
      // (closed, and as a value or a key is: an apostrophe's text is not one)
      if (five.length && j < len && /^(?:[ \t]*[\r\n]|\s*(?:[,:\]})+;#'"]|\/[/*]|$))/.test(text.slice(j + 1, j + 200))) for (const [a, b, s, kept] of five) { put(a, b, s); if (kept) esc++; else other++; }
      if (j < len && /^[ \t]*[^\s,:\]})+;#'"\/]/.test(text.slice(j + 1, j + 60))) stray = true;
      if (j < len || c === '`') { i = j + 1; start = false; continue; }
    }
    if (c === '/' && text[i + 1] === '/') { const e = text.indexOf('\n', i); i = e < 0 ? len : e; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? len : e + 2; continue; }
    // (a text with a "#" first and a ":" in it, as the parser reads it: the repairer took {"a": # TODO: fill in⏎} for a key, and failed)
    if (hashes && c === '#' && /:[ \t]*$/.test(text.slice(Math.max(0, i - 40), i))) { const e = hashText(text, i); if (e > 0 && text.slice(i, e).includes(':')) { put(i, e, JSON.stringify(text.slice(i, e))); other++; start = false; i = e; continue; } }
    let b = i - 1; if (hashes && c === '#') while (b >= 0 && (text[b] === ' ' || text[b] === '\t')) b--;
    // (after a ":" with no space beside it too, where the parser reads a comment: #the port, default 80 over 8080 was a text and a key)
    if (hashes && c === '#' && (i + 1 >= len || /[ \t\r\n]/.test(text[i + 1]) || (text[b] === ':' && hashText(text, i) < 0 && /^[^"\n]*\n/.test(text.slice(i, i + 2000))))) { /* (no quote in it: "color": #ff6600" lacks its first) */
      const p = b < 0 ? '\n' : text[b], word = /[\w$]/.test(p) ? /([\w$.+-]+)$/.exec(text.slice(Math.max(0, b - 40), b + 1))[1] : '';
      const after = p === '\n' || p === '\r' || '[{,"]}'.includes(p) || (p === ':' && hashText(text, i) < 0) || (word && /^(?:-?\d[\d.eE+-]*|true|false|null|Infinity|NaN)$/.test(word)); // (after a ":" as the parser reads it: "port": # the port, default 80 became the text "# the port", unsaid)
      let e = text.indexOf('\n', i); if (e < 0) e = len; if (text[e - 1] === '\r') e--;
      // (a line's own: always -- a key commented out, '# "y": "2",', is JSON's shape and a comment; a string spans no line.
      // After [ { , : no space needed but the cut not ending in a closer -- "[# -1.5e-3, -0.5]" lost the line. After a value
      // and a space: not a cut holding JSON's shape -- a ", or ": or a " and a closer -- that is a stray quote's string,
      // "it"s 5 # y z", "b": [1, 2]} lost "b"; a comment's own quotes, "# the \"a\" field", are words)
      const line = b < 0 || p === '\n' || p === '\r', cut = text.slice(i, e);
      const ok = line || p === ':' || ('[{,'.includes(p) ? !(e === len && /[\]}]\s*$/.test(cut)) : b < i - 1 && (hashes === 2 ? !/"\s*:/.test(cut) : !/"\s*[,:\]}]/.test(cut) && (!strayBefore(text, i, open[open.length - 1] === '{') || (cut.split('"').length - 1) % 2 === 0))); // (an odd number of " after a string -- "a" # b": a stray quote's string; after 1 or true, '# 5" screen' is a comment's, its closer on the next line -- "a" # b"\n}; hashes 2, when that will not repair: those too but a ": -- "# was \"a\", now \"b\"" is a comment's, "# inch\", \"w\": 60" a key lost)
      // (a closer at the text's end only: "# TODO: fix [3]" is a comment)
      if (after && ok) { put(i, e, ''); hash++; i = e; continue; }
    }
    if (start && (c === '+' || c === '-' || c === '.')) {
      const m = /^([-+]?)(\.\d|Infinity\b|\d)/.exec(text.slice(i, i + 10)), tok = /^[-+]?(?:Infinity|[\d.]+(?:[eE][-+]?\d+)?)(?=$|[\s,\]})/;])/.test(text.slice(i, i + 400)); // (a comment or a call's ) after it too: [.5// c, cb(+1))
      if (m && tok && (m[1] === '+' || m[2][0] === '.')) {
        const sign = m[1] === '-' ? '-' : '', at = i + m[1].length;
        put(i, at, sign + (text[at] === '.' ? '0' : '')); other++;
        i = at; start = false; continue;
      }
    }
    if (c === '\n' || c === '\r' || '[{,:('.includes(c)) start = true;
    else if (!/\s/.test(c)) start = false;
    i++;
  }
  const changed = !!(esc || hash || other || tuples); // (not last: a .5 at 0 is put at 0)
  return { text: changed ? out + text.slice(last) : text, esc, hash, tuples, stray, changed };
}
export function hexToDecimal(text) {
  let out = '', i = 0, n = 0, last = 0, clean = true, tok = ''; const len = text.length;
  const endTok = () => { if (tok && !NUM_TOKEN.test(tok)) clean = false; tok = ''; };
  while (i < len) {
    const c = text[i];
    if (CLOSE[c]) { endTok(); const q = CLOSE[c]; let j = i + 1; for (; j < len && !q.includes(text[j]); j++) if (text[j] === '\\') j++; if (j < len || c === '"' || c === '`') { i = j + 1; continue; } clean = false; i++; continue; }
    if (c === '/' && text[i + 1] === '/') { endTok(); const e = text.indexOf('\n', i); i = e < 0 ? len : e; continue; }
    if (c === '/' && text[i + 1] === '*') { endTok(); const e = text.indexOf('*/', i + 2); i = e < 0 ? len : e + 2; continue; }
    if (!tok && clean && (c === '0' || ((c === '-' || c === '+') && text[i + 1] === '0'))) {
      HEX.lastIndex = i; const m = HEX.exec(text);
      if (m && /^(?:[ \t]*(?:$|[\r\n,\]})"'[{]|\/[/*]|[-+]?[\d.]))/.test(text.slice(HEX.lastIndex, HEX.lastIndex + 200))) { const v = BigInt('0x' + m[2]); out += text.slice(last, i) + (m[1] === '-' && v !== 0n ? '-' : '') + v.toString(); i = HEX.lastIndex; last = i; n++; continue; }
    }
    if (c === '\n' || c === '\r' || '[{,:('.includes(c)) { endTok(); clean = true; }
    else if (c === ']' || c === '}' || c === ')' || /\s/.test(c)) endTok();
    else tok += c;
    i++;
  }
  return { text: n ? out + text.slice(last) : text, n };
}
// Punctuation of another keyboard between the values -- the full-width ， 、 ： ； ｛ ｝ ［ ］ and ＂…＂ of Chinese and
// Japanese, the Arabic ، and ؛, «…» round a text -- as JSON's own, and a direction mark there (U+200E…) as a space. The
// repairer reads each as a letter: ["a"、"b"] became one text, [1، 2، 3] "1، 2، 3", {"a": 1<U+200E>} the text "1\u200e",
// unsaid, and {"a"："b"} failed. One character for one, so every place stays; only where it can be nothing else -- never in
// a quoted text, nor in one without quotes: {a: 你好，世界} is kept. null: none such
const WIDE_ANY = /[\uff0c\u3001\uff1a\uff1b\uff5b\uff5d\uff3b\uff3d\uff02\u060c\u061b\u00ab\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/;
const WIDE_MARK = /[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/;
// (Python's and JavaScript's words and numbers too, and a comment after the mark; a number after it whole: [1、2号楼] is one text)
const VALUE_DONE = /^(?:"|\}|[-+]?(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?n?|0[xX][\da-fA-F]+|[Tt]rue|[Ff]alse|TRUE|FALSE|null|NULL|None|nil|undefined|NaN|[-+]?Infinity)$/;
// (a template too: its own brackets were then read as the document's)
const ITEM_NEXT = /^[\s\u200e\u200f\u061c]*(?:["'`“‘„«＂{[｛［}\]｝］]|[-+]?\.?\d[\w.+-]*[\s\u200e\u200f\u061c]*(?:[,\]，、；،؛］/#]|$)|(?:[Tt]rue|[Ff]alse|TRUE|FALSE|null|NULL|None|nil|undefined|NaN|-?Infinity)\b|\/[/*]|#\s|\.\.\.|…)/;
const KEY_NEXT = /^[\s\u200e\u200f\u061c]*(?:["'“‘„«＂}｝]|\/[/*]|#\s|[\p{L}_$][^\s:：,"]*\s*[:：])/u;
const TEXT_OVER = /^\s*(?:[,:\]}，、：；｝］،؛]|$)/;
export function plainPunct(text) {
  if (!WIDE_ANY.test(text)) return null;
  const open = [], len = text.length, seen = new Set();
  let out = '', last = 0, marks = 0, tok = '', key = false, guil = 0;
  const put = (at, s) => { out += text.slice(last, at) + s; last = at + 1; };
  const top = () => open[open.length - 1];
  const closer = (i, q) => { const end = Math.min(len, i + 5000); for (let j = i + 1; j < end && text[j] !== '\n'; j++) { if (text[j] === '\\') j++; else if (q.includes(text[j])) return j; } return -1; };
  const inText = (j) => /^[\p{L}\p{N}]/u.test(text.slice(j + 1, j + 3)); // (the quote at j closes none: "he said "yes, 1، 2" ok")
  for (let i = 0; i < len; i++) {
    const c = text[i];
    if (/\s/.test(c)) { if (tok && !tok.endsWith(' ')) tok += ' '; continue; } // (one for a run: a long text without quotes grew by its spaces, copied at every letter -- 400 KB 17 s)
    const t = tok.trimEnd();
    if (c === '"') {
      let j = i + 1; while (j < len && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      if (j >= len) break; // (cut off: the rest is in it)
      if (inText(j)) break;
      tok = t.length < 400 ? t + '"' : t; i = j; continue; // (texts one after another, no comma between: not grown by each)
    }
    // (a # comment, its quotes and brackets its own -- not a value after a ":", {"tag": #fff})
    if (c === '#' && /[\s#!]/.test(text[i + 1] || ' ') && (VALUE_DONE.test(t) || (!t && (key || top() !== '{')))) { const e = text.indexOf('\n', i); if (e < 0) break; i = e; continue; }
    if (!t) {
      const q = c === '„' ? '“”' : CLOSE[c];
      // (a template or '''…''' over lines, to its end; no end found, or a letter right after it -- 'it's here, 名：x' -- and
      // what follows may be inside a text: left as it is from there)
      if (q) { let j; if (c === '`') { j = i + 1; while (j < len && text[j] !== '`') j += text[j] === '\\' ? 2 : 1; if (j >= len) j = -1; } else if (text.startsWith("'''", i)) { j = text.indexOf("'''", i + 3); if (j > 0) j += 2; } else j = closer(i, q); if (j < 0 || inText(j)) break; tok = '"'; i = j; continue; }
      if (c === '＂' || c === '«') {
        if (c === '«' && guil >= 0 && guil <= i) guil = text.indexOf('»', i + 1); // (looked for once: 200 KB of « with none took 6 s)
        const j = c === '«' && (guil < 0 || guil - i >= 5000) ? -1 : closer(i, c === '«' ? '»' : c), inner = j > 0 ? text.slice(i + 1, j) : '"';
        if (!/["\\]/.test(inner) && TEXT_OVER.test(text.slice(j + 1, j + 200))) {
          const sp = c === '«' && inner.length > 2 && /^[ \u00a0\u202f][^]*[ \u00a0\u202f]$/.test(inner); // (« nom »: the French spaces are the quotes')
          if (sp) { put(i, ' '); put(i + 1, '"'); put(j - 1, '"'); put(j, ' '); } else { put(i, '"'); put(j, '"'); }
          seen.add(c); tok = '"'; i = j; continue;
        }
      }
    }
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*') && (!t || VALUE_DONE.test(t))) { const e = text.indexOf(text[i + 1] === '/' ? '\n' : '*/', i + 2); if (e < 0) break; i = text[i + 1] === '/' ? e : e + 1; continue; }
    if (WIDE_MARK.test(c) && (!t || (VALUE_DONE.test(t) && /^(?:[\s,:\]}，、：；｝］،؛]|$)/.test(text.slice(i + 1, i + 2).replace(WIDE_MARK, ' '))))) { put(i, ' '); marks++; continue; }
    const o = c === '｛' ? '{' : c === '［' ? '[' : (c === '{' || c === '[') ? c : '';
    if (o && (!t || !open.length)) { /* (at the top: a document after another, or after words) */ if (o !== c) { put(i, o); seen.add(c); } open.push(o); key = o === '{'; tok = ''; continue; }
    const s = c === '｝' ? '}' : c === '］' ? ']' : (c === '}' || c === ']') ? c : '';
    if (s && top() === (s === '}' ? '{' : '[')) { if (s !== c) { put(i, s); seen.add(c); } open.pop(); key = false; tok = '}'; continue; }
    if ((c === ':' || c === '：') && top() === '{' && key && t) { if (c !== ':') { put(i, ':'); seen.add(c); } key = false; tok = ''; continue; }
    if (c === ',') { key = top() === '{'; tok = ''; continue; }
    if ('，、；،؛'.includes(c) && open.length && !key && VALUE_DONE.test(t) && (top() === '{' ? KEY_NEXT : ITEM_NEXT).test(text.slice(i + 1, i + 200))) { put(i, ','); seen.add(c); key = top() === '{'; tok = ''; continue; }
    if (tok.length < 400) tok += c; // (a long text without quotes: no value's end either way)
  }
  if (!seen.size && !marks) return null;
  const said = [seen.size && `${[...seen].slice(0, 6).join(' ')} between the values read as JSON’s own punctuation`, marks && `${marks === 1 ? 'a direction mark' : `${marks.toLocaleString('en-US')} direction marks`} not seen (U+200E and the like) between the values taken out`].filter(Boolean).join('; ');
  return { text: out + text.slice(last), said };
}
// Python's '''…''' and """…""", a text over lines: written as a JSON text. The repairer reads the first two quotes as an
// empty text: {'x': '''a,⏎b'''} became {"x": "", "a,⏎b": ""}, the text a key, unsaid. Only where a key or a value begins,
// and one ends after it; quoted texts and comments passed over. null: none such
let doubledAt = -1, doubledIn = -1; // (where the last text looked through had quotes doubled as CSV does, not Python's: said, should nothing else be; and its place in the text given back, shorter by the ''' before it)
export function tripleTexts(text) {
  doubledAt = doubledIn = -1;
  if (!text.includes("'''") && !text.includes('"""')) return null;
  const len = text.length, none = {}; let out = '', last = 0, n = 0, prev = '', joinFrom = 0;
  for (let i = 0; i < len; i++) {
    const c = text[i];
    if (/\s/.test(c)) continue;
    const starts = !prev || '[{(,:，：、［｛'.includes(prev);
    // ('''a''' + '''b''', 'a' +⏎'''b''': one text -- each was a key of its own, {"x": "", "a": "", "b": ""}, unsaid. With a name or a number among them: as it was)
    if (starts && i >= joinFrom && /^[rRuU]?["']/.test(text.slice(i, i + 2))) {
      const t = joinedTexts(text, i);
      if (t.out) { out += text.slice(last, i) + t.out; last = t.at; i = t.at - 1; n++; prev = '"'; continue; }
      joinFrom = t.at;
    }
    // (r'''…''': its backslashes are its text; u'''…''' as without the u. Of b'''…''' and f'''…''' the value is not known here: left)
    if (starts && 'rRuU'.includes(c) && /^(?:'''|""")/.test(text.slice(i + 1, i + 4)) && !none[text[i + 1]]) {
      const q = text.slice(i + 1, i + 4); let j = i + 4; while (j < len && !text.startsWith(q, j)) j += text[j] === '\\' ? 2 : 1;
      if (j >= len) none[q[0]] = true;
      else if (/^\s*(?:[,:\]})，、：；｝］]|#|\/[/*]|$)/.test(text.slice(j + 3, j + 203))) { const s = text.slice(i + 4, j); out += text.slice(last, i) + (/r/i.test(c) ? JSON.stringify(s.replace(/\r\n?/g, '\n')) : pyText(s)); last = j + 3; i = j + 2; n++; prev = '"'; continue; }
    }
    if ((c === '"' || c === "'") && starts) {
      const q = c + c + c;
      if (text.startsWith(q, i) && !none[c]) {
        let j = i + 3; while (j < len && !text.startsWith(q, j)) j += text[j] === '\\' ? 2 : 1;
        if (j >= len) none[c] = true; // (cut off: looked for once)
        else {
          const s = text.slice(i + 3, j);
          // (after it a mark or a comment; not what stands between two texts of a stray quote each: {x: ''', y: '''})
          if (/^\s*(?:[,:\]})，、：；｝］]|#|\/[/*]|$)/.test(text.slice(j + 3, j + 203)) && !/^\s*[,:\]}][^]*[,:[{]\s*$/.test(s) && !(twoTexts(s, c) && (doubledAt < 0 && (doubledAt = i, doubledIn = out.length + i - last), true))) { out += text.slice(last, i) + pyText(s); last = j + 3; i = j + 2; n++; prev = '"'; continue; }
        }
      }
      let j = i + 1; while (j < len && text[j] !== c && (c === '"' || text[j] !== '\n')) j += text[j] === '\\' ? 2 : 1;
      if (j < len && text[j] === c) i = j; // (none on its line: a stray quote)
      prev = '"'; continue;
    }
    if (c === '"') { let j = i + 1; while (j < len && text[j] !== '"' && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1; if (text[j] === '"') i = j; prev = '"'; continue; }
    if ((c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) || (c === '#' && /[\s#!]/.test(text[i + 1] || ' '))) { const block = c === '/' && text[i + 1] === '*', e = text.indexOf(block ? '*/' : '\n', i + 1); if (e < 0) break; i = block ? e + 1 : e; continue; }
    prev = c;
  }
  return n ? { text: out + text.slice(last), said: `${n === 1 ? 'a text' : `${n.toLocaleString('en-US')} texts`} in three quotes (''' or """) read as Python’s` } : null;
}
// (Python's texts joined with +, one of three quotes among them, a value's or a key's end after: { out, at: its end }; else
// { at }: none looked for before it -- a long chain read to its end once)
const PLUS = /^(?:\s|\\\r?\n|#[^\n]*\n)*\+(?:\s|\\\r?\n|#[^\n]*\n)*/;
function joinedTexts(text, i) {
  let out = '', j = i, parts = 0, three = false;
  for (;;) {
    const m = /^([rRuU]?)('''|"""|'|")/.exec(text.slice(j, j + 4)), none = { at: parts > 1 ? j : 0 }; if (!m) return none;
    const q = m[2], from = j + m[0].length; let k = from;
    while (k < text.length && !text.startsWith(q, k) && (q.length > 1 || text[k] !== '\n')) k += text[k] === '\\' ? 2 : 1;
    if (!text.startsWith(q, k)) return q.length > 1 ? { at: text.length } : none;
    const plus = PLUS.exec(text.slice(k + q.length, k + q.length + 400)); if (!plus && !parts) return none;
    const s = text.slice(from, k); if (q.length > 1 && twoTexts(s, q[0])) return none;
    out += (/r/i.test(m[1]) ? JSON.stringify(s.replace(/\r\n?/g, '\n')) : pyText(s)).slice(1, -1);
    parts++; three = three || q.length > 1; j = k + q.length;
    if (!plus) break;
    j += plus[0].length;
  }
  return three && /^\s*(?:[,:\]})，、：；｝］]|#|\/[/*]|$)/.test(text.slice(j, j + 200)) ? { out: `"${out}"`, at: j } : { at: j };
}
// (two texts, their quotes doubled as CSV and SQL do: {"a": """Hi"" he said", "n": 1, "b": "she said ""yo"""} became the one
// member a. The first quote alone ends a text, the last one begins another)
function twoTexts(s, c) {
  const alone = c === '"' ? /\\[^]|"+/g : /\\[^]|'+/g; let first = -1, end = -1;
  for (const m of s.matchAll(alone)) { if (m[0][0] === '\\' || !(m[0].length % 2)) continue; end = m.index; if (first < 0) { first = end + m[0].length; if (!/^\s*[,:\]})]/.test(s.slice(first, first + 200))) return false; } }
  return first >= 0 && (/[,:[{(]\s*$/.test(s.slice(Math.max(0, end - 200), end)) || /[,:[{(]\s*$/.test(s.slice(-200)));
}
// (Python's escapes: \' \xe9, a line's end after a \ none; one it does not know keeps its \)
const PY_ESC = { "'": "'", a: '\\u0007', v: '\\u000b' };
const pyText = (s) => '"' + s.replace(/\\(?:\r\n|x[\da-fA-F]{2}|u[\da-fA-F]{4}|[^])|\r\n?|["\u0000-\u001f]/g, (m) => {
  if (m[0] !== '\\') return m[0] === '\r' ? '\\n' : JSON.stringify(m).slice(1, -1);
  const c = m[1]; if (c === '\n' || c === '\r') return '';
  if (c === 'x' && m.length === 4) return '\\u00' + m.slice(2);
  if (m.length === 6 || 'bfnrt\\"'.includes(c)) return m;
  return PY_ESC[c] || '\\\\' + (c < ' ' ? JSON.stringify(c).slice(1, -1) : c);
}) + '"';
// The repairer copies all it has written at each text joined with +, and a text whole at each quote inside it: 1 MB of
// "…" +⏎"…" took 11 s and more, 4,000 of them in one value ended its stack ("nests too deeply"). So those texts are written whole
// before it, in one pass, as it reads them itself: a quote ends its text before a mark, a quote, a digit or the end, else it is a
// character of it. Read only as far as that is plain -- a text it would read a second time, a word with a quote in it, a
// comment after a text: from there on as it was. null: nothing to write
const RW = /[ \n\t\r\u00a0\u2000-\u200a\u202f\u205f\u3000]/, RD = /[,:[\]/{}()\n+]/, RQ = /["\u201c\u201d'\u2018\u2019`\u00b4]/;
const R_VALUE = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[tT]rue|[fF]alse|null|None)[ \t\r]*$/, R_STOP = /["\\\u201c\u201d'\u2018\u2019`\u00b4]/g;
export function wholeTexts(text) {
  const len = text.length; let out = '', last = 0, tok = -1, val = false; // (tok: where a bare word began; val: a value's place, after a ":" or a "[". A number
  // or a word elsewhere may be a key: the repairer reads one on to the next quote, over a comment too, and takes that quote with it)
  const skip = (j) => { while (j < len && RW.test(text[j])) j++; return j; };
  // (what is before a place is a mark: the repairer reads such a text again, another way)
  const marked = (j) => { while (j > 0 && ' \n\t\r'.includes(text[j])) j--; return RD.test(text[j]); };
  pass: for (let i = 0; i < len; i++) {
    const c = text[i];
    if (RW.test(c)) continue;
    if (c === '\\') break;
    if (c === '/') {
      if ((tok >= 0 && !(val && R_VALUE.test(text.slice(tok, i)))) || (text[i + 1] !== '/' && text[i + 1] !== '*')) break;
      const e = text[i + 1] === '/' ? text.indexOf('\n', i) : text.indexOf('*/', i + 1); if (e < 0) break; // (it reads /*/ as a whole one)
      i = text[i + 1] === '/' ? e : e + 1; if (tok >= 0) val = false; tok = -1; continue;
    }
    if (!RQ.test(c)) { if (RD.test(c)) { tok = -1; val = c === ':' || c === '['; } else if (tok < 0) tok = i; continue; }
    if (tok >= 0 && !(val && RW.test(text[i - 1]) && R_VALUE.test(text.slice(tok, i)))) break;
    tok = -1; val = false;
    let t = '', n = 0, j = i; // (n: what is put right in it)
    for (let more = true; more;) { // (one text of a chain)
      const q = text[j], ends = q === '"' || q === "'" ? q : '"\u201c\u201d'.includes(q) ? '"\u201c\u201d' : "'\u2018\u2019`\u00b4";
      let from = ++j;
      for (;;) {
        R_STOP.lastIndex = j; const m = R_STOP.exec(text);
        if (!m) { if (marked(len - 1) || !/[^ \n\t\r]/.test(text.slice(from))) break pass; if (n) { out += text.slice(last, i) + '"' + t + text.slice(from); last = len; } break pass; } // (cut off in it: ended by the repairer)
        j = m.index; const d = text[j];
        if (d === '\\') {
          const e = text[j + 1];
          if (e === undefined || e < ' ' || (e === 'u' && !/^[\da-fA-F]{4}$/.test(text.slice(j + 2, j + 6)))) break pass;
          if (!'"\\/bfnrtu'.includes(e)) { t += text.slice(from, j); from = j + 1; }
          j += 2; continue;
        }
        if (!ends.includes(d)) { if (d === '"') { t += text.slice(from, j) + '\\"'; from = j + 1; } j++; continue; }
        t += text.slice(from, j); const k = skip(j + 1), a = text[k];
        if (a === '/') break pass;
        if (a === undefined || RD.test(a) || RQ.test(a) || (a >= '0' && a <= '9')) {
          j++; more = false;
          if (a === '+') { const p = skip(k + 1); if (p >= len || !RQ.test(text[p])) break pass; j = p; n++; more = true; }
          break;
        }
        if (marked(j - 1)) break pass;
        t += '\\"'; n++; from = ++j;
      }
    }
    if (n) { out += text.slice(last, i) + '"' + t + '"'; last = j; }
    i = j - 1;
  }
  return last ? out + text.slice(last) : null;
}
export function repairSideBySide(jsonrepair, text) {
  try { return [jsonrepair(text), 1]; } catch (err) {
    if (!/^Unexpected character "([{[])" at position (\d+)/.test(String(err && err.message || err))) throw err;
    const vals = topValues(text);
    if (!vals || vals.length < 2) throw err;
    const parts = [];
    for (const v of vals) { try { parts.push(jsonrepair(v)); } catch { throw err; } }
    return ['[\n' + parts.join(',\n') + '\n]', parts.length];
  }
}

// Two readings of the repairer's that took a good character out, put right before it. null: neither in the text
// - an empty [ or { shut by the other's closer, {"a": 1, "b": [}}: finding no item in it, it takes out the last comma written,
//   the one between "a" and "b" -- or one in a text: {"Lee, Ann": [}} became {"Lee Ann": []}. Its own closer put in
// - a text ending in + whose closing quote is missing, "A+,⏎ "name": …: the + read as the one between "a" + "b", and "A+"
//   became "A", unsaid. The quote put in, where a key and its colon follow, or on the next line a closer
//   (after a quote that ends no text -- one missing before it, {"g": "A, "t": "[}"} -- what is a text and what is not is the wrong
//   way round: the rest of that line is left as it is. "[}" became "[]}", the regex "[^{]+" "[^{}]+". But for one right after a
//   key's quote and colon, no text's: {"a": 0, b": [}} and {"a": "x" "b": [}} lost the comma before "b". A quote after a
//   colon, a comma, a bracket or another quote, spaces between or not, opens a text, it ends no key: "t": ": [}" became ": []}".
//   After a space alone it may end one: {"a": 0, b ": [}}. 40 spaces at most looked back over)
const EMPTY_SHUT = /"(?:[^"\\\n]|\\.)*"(?=\s*(?:[,:}\]+/;]|$))|'(?:[^'\\\n]|\\.)*'(?=\s*(?:[,:}\]+/;]|$))|(["'][^\n]*(?:\n\s*[}\]])?)|\[(?=\s*\})|\{(?=\s*\])/g;
const KEY_SHUT = /(?<![\\:,{[('"])(?<![:,{[('"][ \t]{1,40})"[ \t]*:[ \t]*(?:\[(?=\s*\})|\{(?=\s*\]))/g;
const PLUS_LAST = /[:,[{]\s*"[^"\\\n]*\+(?=\s*,\s*"[^"\n]*"\s*:|[ \t]*(?:,[ \t]*)?\r?\n\s*(?:"[^"\n]*"\s*:|[}\]]))/g;
export function keepGood(text) {
  try {
    const t = text.replace(PLUS_LAST, '$&"').replace(EMPTY_SHUT, (m, rest) => (m === '[' ? '[]' : m === '{' ? '{}' : rest ? m.replace(KEY_SHUT, (k) => k + (k.endsWith('[') ? ']' : '}')) : m));
    return t === text ? null : t;
  } catch { return null; } // (a text of many MB, past the pattern's stack)
}

if (typeof WorkerGlobalScope !== 'undefined') self.postMessage({ ready: true });
// in, for a JSON Lines document: { id, text, lines: true }   out: { id, text, lines } | { id, notLines } | { id, error }
if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async (e) => {
  const { id, text, lines, around } = e.data;
  try {
    const lib = await loadLib(new URL('../vendor/jsonrepair.mjs', import.meta.url), 'Repair (jsonrepair)', undefined, 'jsonrepair');
    // (a failure is the text's own, at its own places)
    const plainly = (t) => { const w = wholeTexts(t); if (w !== null) try { return lib.jsonrepair(w); } catch { /* the text as it was */ } return lib.jsonrepair(t); };
    const jsonrepair = (t) => { const g = keepGood(t); if (g !== null) try { return plainly(g); } catch { /* the text as it was */ } return plainly(t); };
    const one = (t) => {
      const x = { cut: false, did: [] }; let r = null; repairDoc(jsonrepair, t, x, (m) => { r = m; });
      // (every reader's result, beside the text it was given: where a text may hold several values, said -- repair-check.js)
      if (x.read) t = x.read; // (its punctuation put right first: plainPunct)
      // (only a word beside it: a fault of the check's own is not the repair's)
      if (!r.error) { let say = ''; try { say = checkSaid(checkRepair(noNames(t, x.did), r.text), r.text, !lines); } catch { /* unsaid */ } if (!say && doubledAt >= 0) say = `check${lines ? '' : ` line ${t.slice(0, /three quotes/.test(x.wide || '') ? doubledIn : doubledAt).split(/\r\n|\r|\n/).length}`}: quotes doubled in a text (""…"") may have split it`; if (say) x.did = [...x.did, say]; }
      if (!r.error && x.wide) x.did = [x.wide, ...x.did];
      return r.error ? r : { ...r,...(x.cut ? { cutOff: true } : null), ...(x.did.length ? { did: x.did } : null) };
    };
    // (around: a document read as YAML -- repaired only as JSON with something around it)
    let r = around ? repairAround(text, one) : lines ? repairLines(text, one, topValues, lines === 'texts') : repairWrapped(text, one);
    if (r.error && !lines && !around) { const q = repairAround(text, one); if (!q.error) r = q; }
    // (a line of words or a prompt above it -- ">>> d", "configmap/web created" -- was a text of the array made of both)
    if (!r.error && !lines && !around && text.length < 200000 && (r.did || []).some((d) => d.startsWith('values one after another'))) { const q = repairAround(text, one); if (!q.error && !(q.docs > 1)) r = q; }
    // (kubectl logs --prefix, "[pod/web-1/app] {…}" on every line: the page says Repair leaves that out, and it read [["pod/web-1/app"],{…},…])
    if (!r.error && !lines && !around && /^\s*\[pod\//.test(text)) { const q = repairAround(text, one); if (!q.error) r = q; }
    // (what cannot be read, named: of PHP's print_r it said "Unexpected character "(" at line 2, column 1")
    // (Java's User[id=1, name=Ann] too: it was ["id=1", "name=Ann"], the words around it left out)
    if (r.error || RECORD.test(text.slice(0, 4000))) { const by = printedBy(text); if (by) r = { error: by }; }
    self.postMessage({ ...r, id });
  } catch (err) {
    self.postMessage({ id, error: String(err && err.message || err) });
  } finally { /^/.test(''); } // (the text let go, as worker.js does: kept in RegExp.$_ past New, until the next Repair)
};
// Pairs the repairer read as texts, unsaid: [1, 'a' => 2] as [1, "a", "=> 2"], {⏎ a = 1⏎ b = x y⏎} as {"a = 1": "b = x y"}.
// (counted before and after: a text that holds "=> 2" itself is no such)
function pairsLost(before, after) {
  const n = (s, re) => (s.match(re) || []).length;
  // (or a ['a' => of the text no longer there: ["a\" => \"x"])
  const KEYED = /\[\s*(\\?['"])(?:[^'"\\\n]|\\[^'"\n]){0,200}\1\s*=>/g;
  if (n(after, /[[,]\s*"=>/g) > n(before, /["'`\u201c\u2018]=>/g)) return '=>';
  // (not one in a comment, taken out with it: {a: 1, // e.g. ['x' => 1]⏎ b: 2} was refused)
  { const k = n(after, KEYED); if (n(before, KEYED) > k) { let s = before; try { s = uncommented(before); } catch { /* (many MB, past the pattern's stack: as it is) */ } if (n(s, KEYED) > k) return '=>'; } }
  // (each looked for within 200 characters: a line of 'a = 1', 'b = 2', … read to its end from every one took minutes for 1 MB)
  // ({tags=[a, b]}, Java's and C#'s way: "tags=" was the key, and of {u=http://x/y} "u=http", the rest a comment -- unsaid)
  {
    const name = '[A-Za-z_][\\w.-]* ?=(?:https?|ftp|file)?', Q = '["\'`\\u201c\\u2018]', Z = '["\'`\\u201d\\u2019]', made = n(after, new RegExp(`[{,]\\s*"${name}"\\s*:`, 'g'));
    // (a key that ends in "=" with its colon or one of its quotes missing is the text's own: {"sig=" "x"} was refused as {sig="x"} is)
    if (made && made > n(before, new RegExp(`${Q}${name}${Z}\\s*[:=]`, 'g')) + n(before, new RegExp(`[{,]\\s*(?:${Q}${name}(?:${Z}(?!\\s*[:=,\\]}])|\\s*:(?!//))|${name}${Z}\\s*:)`, 'g'))) return '=';
  }
  const k = n(after, /[{,]\s*"[A-Za-z_][\w.-]* = [^"\n]{0,200}"\s*:/g); return k && k > n(before, /["'`\u201c\u2018][A-Za-z_][\w.-]* = [^\n]{0,200}?["'`\u201d\u2019]\s*[:=]/g) ? '=' : '';
}
// Values one after another that the repairer put in one array: more brackets at its start than the text had
const opening = (s) => /^[[{]*/.exec(s.slice(0, 20000).replace(/^(?:\s|\/\/[^\n]*(?:\n|$)|\/\*[^]*?\*\/)+/, '').slice(0, 1000).replace(/\s+/g, ''))[0].length;
// (the classes' names near-json.js left out and said, blank to the check: of User { id: 1 } it said "“id” had words before it that are gone" too)
// (a quote written twice, read as one and said: \' to the check. A comment as it is: the ' of "don't" in one began a text)
const noNames = (t, did) => { if (did && did.some((d) => d.includes('Python’s bytes'))) { try { t = t.replace(/(?<![\w$])b('(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")|'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, (m, x) => (x ? ' ' + x : m)); } catch { /* (a text of many MB in it) */ } } /* (the b of b'…', said -- not one within a text: of b'a, b' "is not in the original" was said) */ if (did && did.some((d) => d.includes('written twice in'))) { const two = (s) => s.replace(/(\p{L})''(?=(?:s|t|d|m|ll|re|ve)(?![\p{L}\d_]))/giu, "$1\\'"); try { t = t.replace(/\/\/[^\n]*|\/\*[^]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.|'')*'/g, (m) => (m[0] === "'" ? two(m) : m)); /* (in '…' alone: "it''s" beside one is as it is written) */ } catch { t = two(t); /* (a text of many MB in it) */ } } if (!did || !did.some((d) => d.endsWith('before a bracket) left out'))) return t; try { return t.replace(new RegExp(`//[^\\n]*|/\\*[^]*?\\*/|"(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*'|(?<![\\w$.])(?:${NAMED.source})`, 'g'), (m) => (/^["'/]/.test(m) ? m : ' '.repeat(m.length))); } catch { return t; /* (a text of many MB in it: past the pattern's stack) */ } };
// (a text another program prints that no reader here takes: its name and the way to JSON, or '')
const printedBy = (t) => {
  const s = t.slice(0, 4000), ls = s.split('\n');
  if (/^\s*(?:Array|[\w\\]+ Object)\s*\(\s*(?:\[[^\]\n]*\] =>|\))/.test(s)) return 'this is what PHP’s print_r writes, not JSON: echo json_encode($x) in PHP writes JSON';
  if (/^\s*(?:array|object)\([^)\n]{1,200}\)(?:#\d+ \(\d+\))? \{\s*\[[^\]\n]*\]=>/.test(s)) return 'this is what PHP’s var_dump writes, not JSON: echo json_encode($x) in PHP writes JSON';
  if (/^\s*&?map\[[^\]\s:]+:/.test(s)) return 'this is how Go prints a map (%v), not JSON: json.Marshal(x) in Go writes JSON';
  // (not in a text: {"help": "call(x, :status => 200)", … with a fault of its own)
  if (/^\s*[[{]/.test(s) && /[{,]\s*:[A-Za-z_]\w*[?!]?\s*=>/.test(s.replace(/"(?:[^"\\\n]|\\.)*"/g, '""'))) return 'this is how Ruby prints a hash (:a=>1), not JSON: puts x.to_json in Ruby writes JSON';
  if (ls.some((l) => /^-(?!--)\s*["\]}[{]/.test(l)) && ls.some((l) => /^\+(?!\+\+)\s*["\]}[{]/.test(l)) && ls.slice(0, -1).every((l) => !l.trim() || /^(?:[ +\-\\]|@@|diff |index )/.test(l))) return 'this is a diff, not JSON: delete the lines that begin with - and the + of the others, then Repair';
  // (their texts in quotes set aside: a word in one names nothing)
  const b = s.replace(/"(?:[^"\\\n]|\\.){0,4000}"|'(?:[^'\\\n]|\\.){0,4000}'/g, "''"); let m;
  if (RECORD.test(s)) return 'this is how Java prints a record, not JSON: new ObjectMapper().writeValueAsString(x) (Jackson) writes JSON';
  if (/^\s*\[?#</.test(s)) return 'this is how Ruby prints an object, not JSON: puts x.to_h.to_json writes JSON (of a Struct)';
  // (a quote missing or too many: what is in a text and what is not is not known -- {"a": "x, "b": "range(3)", … was "Python's", its place unsaid)
  if (/"/.test(t.length > 4000 ? b.replace(/"[^"\n]*$/, '') : b)) return '';
  if (/^\s*(?:return\s+|\$\w+\s*=\s*)?array\s*\(\s*(?:''|\d+)\s*=>/.test(b)) return 'this is what PHP’s var_export writes, not JSON: echo json_encode($x) in PHP writes JSON';
  if (/^\s*(?:\{:\w+, |%[\w.]*\{)/.test(b)) return 'this is how Elixir prints a value, not JSON: Jason.encode!(x) writes JSON';
  if (/^\s*\{\s*:[\w-]+\s+[^=\s]/.test(b)) return 'this is how Clojure prints a map, not JSON: (clojure.data.json/write-str x) writes JSON';
  // (json.dumps' default= is for values alone: with such keys, Redis' {b'name': b'Ann'}, it raises TypeError)
  if (/^\s*[[{(]/.test(b) && /[{,]\s*b''\s*:/.test(b)) return 'this is Python’s, its keys bytes (b\'…\'), which json.dumps refuses: json.dumps({k.decode(): v.decode() for k, v in x.items()}) writes JSON where the values are bytes too';
  // (not where a } comes before any {: a row's own { is missing there, ["id": 1, "n": 2}, {…}])
  if (/^\s*\[\s*''\s*:/.test(b) && !/^[^{}]*\}/.test(b) && /\]\s*$/.test(t.slice(-100))) return 'keys stand in a list, ["key": value], as Swift prints a dictionary: write { } for those brackets, then Repair';
  if (/^\s*\{%/.test(s)) return ''; // (a template's: {% set x = range(3) %})
  // (the whole text: a script or a YAML that only begins with foo(x=1) is none)
  if (/^\s*[A-Za-z_]\w*\(\w+=/.test(b) && /\)\s*$/.test(t.slice(-100))) return 'this is how Python, Kotlin or Java prints an object, not JSON: write it with a JSON library there (json.dumps, Gson, Jackson)';
  if (/^\s*[[{(]/.test(b) && (m = /(?<![\w.])(?:datetime\.\w+|defaultdict|frozenset|range|deque|array|[A-Z]\w*(?=\(\w+=))\(|<[\w.]+ object at 0x|<[\w.]+: [^>\n]{1,80}>|(?<![\w'])b(?='')/.exec(b))) return `this is Python’s, with a value JSON cannot hold (“${m[0] === 'b' ? "b'" : m[0]}…”): json.dumps(x, default=str) in Python writes JSON`;
  if (/^\s*[A-Z]\w* \{/.test(b) && /\b[A-Z]\w*\(/.test(b) && !/=/.test(b)) return 'this is how Rust prints a value ({:?}), not JSON: serde_json::to_string(&x) writes JSON';
  return '';
};
const RECORD = /^\s*[A-Z][\w$]*\[\w+=[^\n]*\]\s*$/;
const severalIn = (before, after) => /^\s*\[\n/.test(after) && opening(after) > opening(before);
// (the names of calls left out, their values kept: Decimal('1.10'), t('hello'), fn(1) were "1.10", "hello" and 1, unsaid)
// (in texts too, before and after alike; not in comments: "// optional (see docs)" was said as a call's name left out)
const callNames = (s) => s.match(/(?<![\w$.-])(?!(?:ObjectId|ISODate|NumberLong|NumberInt|NumberDecimal|Timestamp|BinData|UUID|DBRef|Date|MinKey|MaxKey)\b|[A-Z][\w$]*\(\d+\) [[{])[A-Za-z_$][\w$.]*(?=\s*\(\s*(?:["'\d[{-]|[A-Za-z_]))/g) || []; // (Map(2) {…} is no call: near-json.js says it)
const uncommented = (s) => s.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`|\/\/[^\n]*|\/\*(?:[^]*?\*\/|[^]*)|#(?=\s)[^\n]*/g, (m) => (m[0] === '/' || m[0] === '#' ? ' ' : m));
// (one text repaired: post({ text, … } | { error }); x: what near-json.js did in it)
const repairDoc = (jsonrepair, text, x, post) => {
  const id = 0;
  try {
    // (the )]}' guard some servers put before JSON, in a saved file: a paste takes it off, here "could not read on". Blanked, the same places --
    // before anything reads the text: its ' opened a string to the end, "comments taken out" and "undefined became null" were not said, "ended early" was)
    let guard = false;
    { const gm = /^(\s*(?:```[\w+-]*[ \t]*\r?\n\s*)?)(\)\]\}'?,?)(?=\s*(?:[[{]|\/[/*]))/.exec(text); if (gm) { guard = true; text = gm[1] + ' '.repeat(gm[2].length) + text.slice(gm[0].length); } }
    let at = firstEmptyElement(text);
    let out;
    // (a failure said with the ,, that may be its cause: "Colon expected at
    // position 11" was all of {"a":1,,"b":2})
    // (only when the failure is at or past it: "{"x" ::: 1, "a": [1,,2]}" failed at 6, the ,, at 21)
    let docs = 0;
    // (hex written in decimal first; if that text will not repair, the text as it was -- its failure, at its own positions, is the one said)
    // (a byte order mark inside the text, outside any string -- two files joined: "Object key expected" was all Repair said)
    // (tried only when the text as it is will not repair: a BOM in a single-quoted string is a value's -- taken out first, it changed -- and the failure said is the text's own, at its own columns)
    let bom = 0, hex = 0;
    // (the fixes first, # comments with them where what is left starts as a JSON value -- "# Title\nSome text" is markdown's, kept; then the text as it was)
    const run = (t0) => { try { return runPlain(t0); } catch (err) { if (!emptySeen) { const g = jsonishFixes(t0, true, true); if (g.tuples && !g.stray) { try { return [...run1(g.text), g]; } catch { /* the first failure said */ } } } throw err; } };
    // (slips of one plain reading, and a text cut off: near-json.js -- first on the text as it is, then with the fixes in)
    const near = (t1, f) => { const r = nearJson(t1); if (!r) return null; x.near = true; x.cut = r.cut; x.did = r.did; return [r.text, 0, 0, f]; };
    const runPlain = (t0) => {
      { const r = near(t0, null); if (r) return r; }
      const value = (s) => { const i = afterComments(s); return /^(?:[[{"\d-]|(?:true|false|null)\b)/.test(s.slice(i, i + 8)); }; // (walked: a pattern of comments took time doubling with every // of a line of slashes)
      let f = jsonishFixes(t0, true); if (f.hash && !value(f.text.replace(/^\ufeff/, ''))) f = jsonishFixes(t0);
      if (f.changed) { const r = near(f.text, f); if (r) return r; try { return [...run1(f.text), f]; } catch { /* the text as it was */ } }
      const bold = () => { const g = jsonishFixes(t0, 2); if (g.hash > f.hash) { try { return [...run1(g.text), g]; } catch { /* the text as it was */ } } return null; };
      if (f.hash) { const r = bold(); if (r) return r; }
      // (no comment taken out carefully: the text as it was first -- "\"a\" # b\"" is a stray quote's -- then those comments, last: "[1, 2] # x \"y")
      try { return [...run1(t0), null]; } catch (err) { if (!f.hash) { const r = bold(); if (r) return r; } throw err; }
    };
    // (an array's empty element, as the repairer itself reads the text: a word put where each may be -- after a , or a [,
    // white space and comments aside, before the next , -- and the marked text repaired; a word come back as an array's
    // item stood in an empty one. Our own reading of strings and comments, tried four ways, missed "[don't, 1,/**/,2]" and
    // refused "{"a":"x,,y"}\n{"b":1}". Seen in any text tried: refused, whatever a later try made of it)
    let emptySeen = null;
    // (the places: after a , or a [, white space and /* */ or // comments aside, a , -- not #: the repairer reads "#fff" as
    // a value, and the # comments taken out are gone from the text it is given. Each comment's end found once: a long
    // line of ", /*" in strings, every one looked for to the end, took 40 s for 16 MB)
    const places = (t1) => {
      const at = [], next = { '*/': [-2, 0], '\n': [-2, 0] };
      const find1 = (s, j) => { const c = next[s]; if (c[0] === -1 && j >= c[1]) return -1; if (c[0] >= j && c[1] <= j) return c[0]; c[1] = j; c[0] = t1.indexOf(s, j); return c[0]; };
      // (every place the repairer's to read: past 8,000,000 characters a "…" string on its line was passed over, and the "
      // of 'it"s' paired with a later one -- [1,,2] between them nested, unsaid. A text of ,, in strings costs the marked
      // copy's repair beside its own)
      for (let i = 0; i < t1.length; i++) {
        const c = t1.charCodeAt(i);
        if (c !== 44 && c !== 91) continue;
        let j = i + 1;
        for (;;) {
          while (j < t1.length && /\s/.test(t1[j])) j++;
          if (t1.startsWith('/*', j)) { const k = find1('*/', j + 2); j = k < 0 ? t1.length : k + 2; continue; }
          if (t1.startsWith('//', j)) { const k = find1('\n', j); j = k < 0 ? t1.length : k + 1; continue; }
          break;
        }
        if (t1[j] === ',' && at[at.length - 1] !== j) at.push(j);
      }
      return at;
    };
    // (a word at each place, the marked text repaired: the places whose word came back as an array's item, and that
    // output with every word taken out -- to be set beside the text's own repair: the same, and no word did harm ("x", "a,,
    // cut off: the word a string's, read again as an item). A word the text spells, joined with + too, made longer)
    const holes = (t1) => {
      const at = places(t1);
      if (!at.length) return null;
      let tag = 'zqjpe'; const plain = t1.replace(/["'`]\s*\+\s*["'`]/g, ''); while (plain.includes(tag)) tag += 'q';
      const find = (ks) => { let m = '', last = 0; ks.forEach((k, n) => { m += t1.slice(last, at[k]) + ` ${tag}${n}x `; last = at[k]; }); m += t1.slice(last);
        const o = repairSideBySide(jsonrepair, m)[0]; m = ''; const seen = new Set(), re = new RegExp(`[\\[,]\\s*"${tag}(\\d+)x"\\s*[,\\]]`, 'g'); let r;
        while ((r = re.exec(o))) { seen.add(ks[+r[1]]); re.lastIndex = r.index + 1; }
        return { seen, o: seen.size ? o.replace(new RegExp(`,\\s*"${tag}\\d+x"`, 'g'), '').replace(new RegExp(`"${tag}\\d+x"\\s*,?`, 'g'), '').replace(new RegExp(` ${tag}\\d+x `, 'g'), '').replace(/\s+/g, '') : null }; };
      // (all at once; if the marked text will not repair, each alone -- to 32, and to 2,000,000 characters in all: a failing
      // 8 MB text repaired 33 times took 56 s)
      try { const r = find(at.map((_, k) => k)); return r.seen.size ? { at: [...r.seen].sort((x, y) => x - y).map((k) => at[k]), o: r.o } : null; } catch { /* each alone */ }
      const n = Math.min(at.length, 32, Math.floor(2e6 / Math.max(1, t1.length)));
      for (let k = 0; k < n; k++) { try { const r = find([k]); if (r.seen.size) return { at: [at[k]], o: r.o }; } catch { /* not read as an item */ } }
      return null;
    };
    // (before its repair, the marked one: the two outputs not held at once when no word came back -- a 50 MB text of ,,
    // in strings peaked at 3 GB)
    const repair1 = (t1, t0) => { const h = holes(t1); const r = repairSideBySide(jsonrepair, t1); if (h && h.o !== r[0].replace(/\s+/g, '')) { emptySeen ??= { t: t0, at: t1 === t0 ? h.at[0] : -1 }; throw new Error('an empty element in an array'); } return r; };
    const run1 = (t0) => { const hx = hexToDecimal(t0); if (hx.n) { let r = null; try { const [o, d] = repair1(hx.text, t0); r = [o, d, hx.n]; } catch (e) { if (emptySeen) throw e; /* the text as it was */ } if (r) return r; } const [o, d] = repair1(t0, t0); return [o, d, 0]; };
    // (taken out first, as before: tried as it was, the repairer kept each as a value's -- [1,\ufeff2] became [1,"\ufeff2"], two documents joined three -- and a failing text was repaired twice. Not when nothing else is left)
    const s0 = stripStrayBom(text); let src = s0.n && s0.text.trim() ? s0.text : text; if (src !== text) bom = s0.n;
    // (a Markdown code fence around the whole text -- \`\`\`json … \`\`\` -- "Unexpected character \"\`\"": its two lines blanked,
    // first -- the ,, check and the failures' lines and columns then read the document's own; one fence only: two blocks
    // read as one became [{"a":1},"","\n\n","","json",{"b":2}])
    let fence = false;
    { const fm = /^(\s*)(```[\w+-]*[ \t]*)(\r?\n)([^]*?)(\r?\n)([ \t]*```)(\s*)$/.exec(src); if (fm && !/^[ \t]*```/m.test(fm[4])) { src = fm[1] + ' '.repeat(fm[2].length) + fm[3] + fm[4] + fm[5] + ' '.repeat(fm[6].length) + fm[7]; fence = true; at = firstEmptyElement(src); } } // (the same places: the fence's ` read as a string's quote, to the end)
    if (guard) { x.read = src; const post2 = post; post = (m) => post2(typeof m.text === 'string' ? { ...m, guard: true, text: m.text.replace(/^\s+/, '') } : m); }
    // (a failure's place, in the text shown: one past each mark taken out before it)
    // (lines as the Problems list counts them: a lone \r, \r\n, \n -- a lone-CR text said line 1 where it said line 3)
    const lineCol = (q) => { const ls = q.split(/\r\n|\r|\n/); return `line ${ls.length}, column ${ls[ls.length - 1].length + 1}`; };
    const back = (p) => { if (src === text) return p; for (const r of s0.at) { if (r <= p) p++; else break; } return p; };
    // (its place in the document: the text tried may be one with fixes made, \q or .5, whose places are not the document's)
    // (a failing text's: the repairer fails on it, nothing nested -- "1,,2" has no array to say)
    const emptyRefusal = () => { const at = emptySeen.t === src && emptySeen.at >= 0 ? emptySeen.at : (() => { try { const h = holes(src); return h ? h.at[0] : -1; } catch { return -1; } })(), where = at >= 0 ? ` at ${lineCol(text.slice(0, back(at)))}` : ''; return emptySeen.fail ? `an empty element (,,)${where} stops Repair — write null there, or take the comma out, then Repair` : `an empty element (,,) in an array${where}: Repair would put the items before it in an array of their own — write null there, or take the comma out, then Repair`; };
    // (the punctuation of another keyboard first, where that text will repair; else the text as it was)
    // (Python's '''…''' before it, its marks a text's: both, then each alone)
    const tri = tripleTexts(src), both = tri && (() => { const w = plainPunct(tri.text); return w && { text: w.text, said: `${tri.said}; ${w.said}` }; });
    let done = null; // (what the try gave: run again for the result, a repair took twice its time)
    for (const f of [both, tri && (() => tri), () => plainPunct(src)]) {
      const wide = f && f(); if (!wide) continue;
      try { const r = run(wide.text); if (!emptySeen) { src = x.read = wide.text; x.wide = wide.said; done = { r, near: x.near, cut: x.cut, did: x.did }; } } catch { /* the text as it was */ }
      emptySeen = null; x.near = false; x.cut = false; x.did = [];
      if (x.wide) break;
    }
    let fix = null;
    try { if (done) { [out, docs, hex, fix] = done.r; x.near = done.near; x.cut = done.cut; x.did = done.did; done = null; } else [out, docs, hex, fix] = run(src); if (emptySeen) { post({ id, error: emptyRefusal() }); return; } if (fence) out = out.replace(/^[ \t]*\r?\n/, '').replace(/(?:\r?\n[ \t]*)+$/, ''); /* (the blanked fence lines only: trimmed whole, the first line lost its indent) */ } catch (err) {
      // (every try failed: one for an array's ,,, or the document's own -- {"k": [1,,2]} the repairer fails on, the marked
      // text it reads -- that said)
      if (!emptySeen && !(err instanceof RangeError || (err && err.name === 'InternalError'))) { try { const h = holes(src); if (h) emptySeen = { t: src, at: h.at[0], fail: true }; } catch { /* not said */ } }
      if (emptySeen) { post({ id, error: emptyRefusal() }); return; }
      // (nested past the stack: said as Format says it -- "Maximum call stack size exceeded" was the repairer's)
      if (err instanceof RangeError || (err && err.name === 'InternalError')) throw new Error('the document nests too deeply to repair here'); const msg0 = String(err && err.message || err), m = /position (\d+)/.exec(msg0), b = text.slice(0, at); const msg = m ? msg0.replace(/at position \d+/, () => { const p = back(+m[1]), q = text.slice(0, p); return `at ${lineCol(q)}`; }) : msg0; /* (a character count said as the Problems list says places) */ throw new Error(msg + (at >= 0 && (!m || back(+m[1]) >= at) ? ` — perhaps the empty element (,,) at ${lineCol(b)}: remove it, then Repair` : '')); }
    // (what it did, read here: on the page's thread, a 95 MB text's scan held it 3 s)
    if (!x.did.length) { const lost = pairsLost(src, out); if (lost) { post({ id, error: `keys and values written with ${lost} could not be read here — write them as "key": value, then Repair` }); return; } }
    const inCall = (s) => s.replace(/^\s*[A-Za-z_$][\w$.]*\s*\(/, ''); // (JSONP's own call: said as such)
    if (!(docs > 1) && severalIn(inCall(fix ? fix.text : src), out)) x.did = [...x.did, 'values one after another became one array, what is no JSON among them as texts'];
    { const s0 = inCall(src), b = callNames(out); let a = callNames(s0); if (a.length > b.length) { try { a = callNames(uncommented(s0)); } catch { a = []; /* (a text of many MB, past the pattern's stack: not said, no failed repair) */ } } const more = a.length - b.length; if (more > 0 && a.length < 1e5) x.did = [...x.did, `${more === 1 ? 'a call’s name' : `${more.toLocaleString('en-US')} calls’ names`} (${a.find((w) => !b.includes(w)) || a[0]}(…)) left out, the value in it kept`]; }
    // (near-json.js keeps every number as written: of ['a' => 1.0] the note read a number changed)
    if (x.near) { const post0 = post, named = x.did.some((d) => d.endsWith('before a bracket) left out')); post = (m) => post0(m.note ? { ...m, note: { ...m.note, cut: false /* (its own cut says it: of [1, 2} in an object "ended early" was said beside the bracket put in) */, badNums: 0, ellipsis: false /* (its own did says it) */, ...(named ? { jsonp: false } : null) } } : m); }
    // (its note by the text the repair read: ｛…｝ was said to have ended early)
    if (x.read) { const post1 = post; post = (m) => post1(m.note ? { ...m, note: repairNote(fix && fix.tuples ? fix.text : src, out) } : m); }
    post({ id, text: out, note: repairNote(fix && fix.tuples ? fix.text : fence ? src : text, out), /* (fenced: the text inside -- the fence's ``` read as cut off) */ ...(at >= 0 ? { emptyAt: at } : null), ...(fence ? { fence } : null), ...(docs > 1 ? { docs } : null), ...(hex ? { hex } : null), ...(bom ? { bom } : null), ...(fix && fix.esc ? { escapes: fix.esc } : null), ...(fix && fix.hash ? { hashes: fix.hash } : null), ...(fix && fix.tuples ? { tuples: fix.tuples } : null) });
  } catch (err) {
    post({ id, error: String(err && err.message || err) });
  }
};
