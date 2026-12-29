// json.place input limits: a document is read in the browser, so an unbounded
// input exhausts the tab. Cap the text, and refuse a share link too large to
// survive a chat app or the URL bar.
export const MAX_TEXT = 100 * 1048576;        // 100 MiB of text
export const SHARE_HARD_CAP = 2 * 1048576;    // 2 MiB encoded fragment
// an inferred schema shown (a textarea, Insight's <pre>): 1M keys made 62M
// chars, and the page froze past 300 s laying them out
export const SCHEMA_MAX = 256 * 1024; // (4 MiB froze the page 6 s, 1 MiB 1.5 s, 384 KiB 0.57 s)
export const URL_MAX = 2 * 1048576;           // Chromium's longest URL, in chars
export const SHARE_SOFT_CAP = 32 * 1024;      // warn past this (chat apps truncate)
// the table's columns: the first this many (a row of a million columns
// never drew -- one grid track and one header cell each; CSV export has all)
export const TABLE_MAX_COLS = 1000;
// the graph draws a selected node's first SEL_KIDS members too (graphWalk); one with fewer is drawn again (graph-view)
export const SEL_KIDS = 12;
export const EDIT_DEFAULT_MAX = 10 * 1048576; // a document up to this opens in the editor
// a YAML one up to this, whatever it did on opening: an edit that makes a
// parse error converts the whole YAML again (the yaml library: ~1 MB/s --
// 28 s a key at 10 MiB); a larger one opens read-only, and Edit warns
export const YAML_EDIT_DEFAULT_MAX = 1048576;
// YAML Format: the library's whole document model, ~1.7 s and ~170 MB a MB -- 50 MB took 50 s and 3 GB, with no Stop
export const YAML_FORMAT_MAX = 4 * 1048576;
// (the deepest YAML read: the library nests recursively, and past it V8 aborted.
// 700, under where its stack runs out: at 800 a file 750-800 deep opened or
// failed from one try to the next -- all of 720 and 740 opened, twice)
export const YAML_NEST = 700;
// where a text begins past its white space and its // and /* */ comments (one left open: at it). Walked, not matched: a pattern
// of comments repeated took 1.2 s on 24 lines of /* */, four times that each two lines more
export function afterComments(s) {
  for (let i = 0; ;) {
    while (i < s.length && /\s/.test(s[i])) i++;
    if (s.startsWith('//', i)) { const n = s.indexOf('\n', i); if (n < 0) return s.length; i = n + 1; }
    else if (s.startsWith('/*', i)) { const e = s.indexOf('*/', i + 2); if (e < 0) return i; i = e + 2; }
    else return i;
  }
}
// (a YAML problem of a value -- a repeated key, a .inf, a map as a key, an alias
// JSON cannot hold -- not of its syntax: read as the converter reads it, said)
export const YAML_VALUE_ERR = /^(?:Map keys must be unique|\.(?:inf|nan)\b|.* has no JSON form|a merge source|merges too many|a node JSON cannot hold|an alias to no anchor|a recursive alias|a map or list as a key)/i;

// Whether the first row under a CSV's header holds a list in one of its cells, itself or inside an object -- as the export
// writes them. (A pattern over the row took "[1] see below" for one, and missed [true] and {"data": {"items": […]}})
export function listInRow(csv) {
  for (let i = 0, row = 0; i < csv.length;) {
    let s = i, e;
    if (csv[i] === '"') {
      let j = csv.indexOf('"', ++s); while (j >= 0 && csv[j + 1] === '"') j = csv.indexOf('"', j + 2);
      if (j < 0) return false;
      e = j; i = j + 1;
    } else { while (i < csv.length && csv[i] !== ',' && csv[i] !== '\n') i++; e = i; }
    if (row && ((csv[s] === '[' && csv[e - 1] === ']' && /^\[(?:[[{\d-]|""|true|false|null)/.test(csv.slice(s, s + 8))) || (csv[s] === '{' && csv[e - 1] === '}' && /"":\[[^\]]/.test(csv.slice(s, e))))) return true;
    while (i < csv.length && csv[i] !== ',' && csv[i] !== '\n') i++;
    if (csv[i] === '\n' && row++) return false;
    i++;
  }
  return false;
}

// A problem in words for somebody who did not write the file, as the Problems list shows it. The parsers' own messages stay
// as they are: other code and the tests know them. t: the text ('' when it is too long to look into), at: the problem's place
const JSON_END = 'unexpected trailing content after the top-level value', NO_COLON = 'expected ":" after object key';
const KEY_HERE = /"[^"\\\n]{0,1000}"\s{0,100}:/y;
export function problemWords(m, t = '', at = 0) {
  let x;
  // (a download cut short: "line 1, col 1: unterminated object" -- the place is where the bracket opens, the fault where the text ends)
  // ("{{": no JSON has two at once -- a "{" typed twice, not a file cut short)
  if ((x = /^unterminated (object|array): missing (.)$/.exec(m))) return x[2] === '}' && /^\{\s{0,100}\{/.test(t.slice(at, at + 102)) ? 'one "{" too many: a key belongs after it, not another "{"' : `the text ends before the "${x[2]}" that closes this "${x[1] === 'object' ? '{' : '['}" — ${t.slice(-100).trimEnd().endsWith(x[2]) ? `a "${x[2]}" left out, or a quote above (the last "${x[2]}" then stands inside a text)` : `a file cut short, or a "${x[2]}" left out`}`; // ({"a": "x}: it does end in one)
  if (m === 'unterminated string') return `the text ends inside this string: its closing quote is missing${/[\]}]$/.test(t.slice(-100).trimEnd()) ? '' : ' — a file cut short?'}`;
  if (m === JSON_END) {
    if (t[at] === '}' || t[at] === ']') return `one "${t[at]}" too many, or its "${t[at] === '}' ? '{' : '['}" is missing above: all that was open is closed before it`;
    // (an object's members without its brackets: "a": 1, "b": 2 -- or without the first alone)
    if (t[at] === ':' && /^\s*"[^"\\\n]{0,200}"\s*$/.test(t.slice(0, Math.min(at, 300)))) return `the "{" before this key is missing${t.slice(-100).trimEnd().endsWith('}') ? '' : ' (and the "}" at the end)'}`;
    // (a letter, a web page: its first character was no JSON, and this only the rest of it; x{"a": 1}, ({"a": 1}): the rest may well be)
    if (at < 200 && /^\s*[^\s[\]{}"\d-]{1,2}\s*$/.test(t.slice(0, at))) return '[{'.includes(t[at] || ' ') ? 'the JSON should begin here: delete what stands before it' : 'nor is what follows JSON';
    // ({"a": 1}, {"b": 2}: a list without its brackets; {"a": 1}, "b": 2}: closed too early)
    if (t[at] === ',') return 'the JSON has ended before this comma: a list needs a "[" at its start and a "]" at its end — or a bracket above closes too early';
    KEY_HERE.lastIndex = at; if (KEY_HERE.test(t)) return 'the JSON has ended before this key: a bracket above closes too early';
    return 'the JSON has ended before this: what follows is no part of it — words after it, or two files in one';
  }
  if (/^unterminated string: a raw newline/.test(m)) {
    const q = /([\u201c-\u201f])[\s,]{0,8}$/.exec(t.slice(Math.max(0, at - 10), at)); // (its place is where the line ends)
    return q ? `this string ends in a curly quote ${q[1]} — JSON takes only the straight double quote, "` : m;
  }
  if (/^raw control character \(0x9\) in string/.test(m)) return 'a tab inside a string: JSON writes it \\t';
  if (m === 'expected "," or "}" after object value' || m === 'expected "," or "]" after array value') {
    KEY_HERE.lastIndex = at; const key = KEY_HERE.test(t);
    // ({"a": [1, 2 "b": 3}: no comma would mend it)
    if (key && m.includes(']')) return 'a "key": value stands here inside a list: a "]" is missing before it, or a "{"';
    // (nor of [7", 8]: a quote that opens no text)
    return (m.includes('}') ? key : '{["'.includes(t[at] || ' ') && !/^"\s{0,20}(?:[,\]}\n]|$)/.test(t.slice(at, at + 24))) ? `a comma is missing before this: ${m}` : m;
  }
  // ("age": 41,5 -- "unquoted key "5"" was said. Not of {1:10,2:20}, whose 2 is a key)
  if (/^unquoted key "\d+"/.test(m) && /\d,$/.test(t.slice(Math.max(0, at - 2), at)) && !/^\d{1,100}\s{0,20}:/.test(t.slice(at, at + 122))) return 'a comma inside a number: JSON takes none — 41,5 is written 41.5, and 4,100 is written 4100';
  if (m === NO_COLON) {
    const b = t.slice(Math.max(0, at - 100), at);
    if (/\d,\d+$/.test(b)) return `${m} (after the comma inside the number)`;
    // ("city: "Rome": the key took the value's first quote for its last)
    if ((x = /"([\w$ .-]{1,60}):[ \t]{0,20}"$/.exec(b))) return `the key before this has no closing quote: write "${x[1]}":`;
  }
  // YAML's, in its library's words
  if (m === 'Map keys must be unique') return 'this key stands twice in the same map: rename one of them, or delete it';
  if ((x = /^Missing closing (["'])quote/.exec(m))) return `a quote ${x[1]} is opened here and never closed${m.slice(x[0].length)}`;
  // (tags: - a -- it has a key of its own, and stands on its line)
  if (/^Unexpected block-seq-ind\b/.test(m)) return /[^\s:]:[ \t]{1,20}$/.test(t.slice(Math.max(0, at - 24), at)) ? 'a list cannot begin on the line of its key: put this "- " on the line below' : 'a "- " item where a "key: value" belongs: put the list under a key of its own';
  return m;
}

// What a text that is no JSON at all is, for the page to say once it is opened, or '': of a letter, an .xml, a settings file
// "unexpected character "D": a value was expected" was all that was said, to somebody who had only picked the wrong file
const OPENS = 'json.place opens JSON, YAML, CSV and JSON Lines';
export function notJson(text) {
  const s = text.slice(0, 65536).replace(/^\ufeff/, '').trimStart();
  // (<https://example.com/a>, a link as mails and Markdown write it, is no tag)
  if (/^<(?:\?xml[\s?]|(?!https?:\/)[A-Za-z][\w:.-]{0,60}[\s/>])/.test(s)) return `this is XML or HTML, not JSON — ${OPENS}`;
  if (s.startsWith('{\\rtf')) return `this is a formatted text (RTF), not JSON — ${OPENS}`;
  if (/^(?:true|false|null)\s*[,\n]/.test(s)) return ''; // (true, false: values, their brackets missing -- Repair makes a list of them)
  const l = s.split('\n', 60).map((x) => x.trim()).filter((x) => x && !/^[#;]/.test(x)); if (s.length === 65536 || text.length > 65536) l.pop();
  // (a program's log -- level=info msg="started" port=8080 --, several to each line, is no settings file)
  if (l.length > 1 && l.every((x) => /^[\w.-]{1,80}=(?:"[^"]*"|[^\s"]+)[ \t]+[\w.-]{1,80}=/.test(x))) return `this is a log (key=value), not JSON — ${OPENS}`;
  if (l.length > 1 && l.some((x) => x.includes('=')) && l.every((x) => /^(?:\[{1,2}[\w .:"-]{1,80}\]{1,2}$|(?:export )?[\w.-]{1,80}\s{0,9}=(?!=|.*;$))/.test(x))) return `this is a settings file (INI, TOML or .env), not JSON — ${OPENS}`;
  // (words, no bracket in them: not "a: 1," over "b: 2,", an object's members without their braces, which Repair reads)
  if (text.length <= 65536 && /^\p{L}/u.test(s) && /\S\s+\S/.test(s) && !/[[\]{}]/.test(s) && !/^[\w$]+\s*[:=]/.test(s)) return `there is no JSON in this text: no { and no [ — ${OPENS}`;
  return '';
}

export function tooLarge(bytes) {
  // (rounded up, and to more places near the limit: 1 byte over read "100.0 MB")
  const mb = bytes / 1048576;
  // (rounded to the nearest: up, 250.0 MiB read 250.1 MB; just over the limit is said by its bytes below)
  let shown = (Math.round(mb * 10) / 10).toFixed(1);
  if (Number(shown) <= MAX_TEXT / 1048576) shown = `${MAX_TEXT / 1048576} MB + ${(bytes - MAX_TEXT).toLocaleString('en-US')} byte${bytes - MAX_TEXT === 1 ? '' : 's'}`;
  else shown += ' MB';
  return `document is too large (${shown}); the limit is ${MAX_TEXT / 1048576} MB`;
}
// The first cap problems to show, errors before warnings (in text order
// still): a syntax error after a thousand repeated-key warnings is shown
export function firstProblems(list, cap) {
  if (list.length <= cap) return list;
  let errors = 0;
  for (const e of list) if (e.severity === 'error') errors++;
  let e = Math.min(errors, cap), w = cap - e;
  const out = [];
  for (const x of list) {
    if (x.severity === 'error' ? e-- > 0 : w-- > 0) out.push(x);
    if (out.length === cap) break;
  }
  return out;
}

// the first n code units of s, one fewer rather than half a surrogate pair
// (a preview cut there would end in a lone surrogate)
// -- and before a character the cut would split: a flag, an emoji of several
// (ZWJ, a skin tone), a letter and its accents ("…🇯…": half a flag)
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const JOINS = /[\p{M}\u200d\ufe0e\ufe0f\u{1f3fb}-\u{1f3ff}\u{e0020}-\u{e007f}\u{1f1e6}-\u{1f1ff}]/u;
export function cutText(s, n) {
  if (n <= 0) return '';
  if (n >= s.length) return s;
  const c = s.charCodeAt(n - 1);
  let at = c >= 0xd800 && c < 0xdc00 ? n - 1 : n;
  // (only where the next character may join the one before: the rest as before)
  if (SEG && (JOINS.test(String.fromCodePoint(s.codePointAt(at))) || s.charCodeAt(at - 1) === 0x200d || /[\u{1f1e6}-\u{1f1ff}]/u.test(s.slice(Math.max(0, at - 2), at)))) {
    const from = Math.max(0, at - 64);
    let last = from;
    for (const g of SEG.segment(s.slice(from, Math.min(s.length, at + 64)))) { const end = from + g.index + g.segment.length; if (end > at) break; last = end; }
    // (only a short step back -- 32 units, a family emoji with skin tones: a
    // cluster longer -- e + 200 marks -- gave '' where 50 units were kept)
    if ((last > from || from === 0) && last > 0 && at - last <= 32) at = last;
  }
  return s.slice(0, at);
}

// The first match of a global re in t that is not inside a double-quoted
// string -- by a walk over the quotes before each match, not a replace of
// every string (that overflowed the stack on a 10 M string, and took 2 s
// and 300 MB on 100 MB of text)
// What Repair did to NaN / Infinity / -Infinity and undefined, said by the
// text before and after it, not by a guess at how the repairer reads quotes:
// it made them strings when the result has more strings that are exactly one
// of them than the original had quoted -- "...", '...', `...`, “...”, ‘...’,
// as the repairer reads them -- and undefined null when the result has more
// nulls and one stood bare (outside those and // or /* */ comments). (A
// scan of the original alone was wrong both ways: a line break that ended a
// string to the repairer, “say NaN” in curly quotes.)
const CLOSE = { 34: 34, 39: 39, 96: 96, 0x201c: 0x201d, 0x2018: 0x2019 };
// (a number JSON has not, as the repairer writes it -- its two rewrites (vendor/jsonrepair.mjs): a number cut short, "-",
// "1.", "2e", "1e+", gets a 0 put after it; one with a leading 0 is quoted, "01234"; and one that is no number to it, -.5,
// 1.e5, --1, becomes text. Counted from what it wrote, per spelling, against the text's own: numbers ending in such a 0
// and string values of a number's shape, less the same spelled in the text -- a bare word there, a quoted literal there
// (its strings and comments lexed out, keys not counted either side). A set of every spelling in the text hid a change
// whenever the spelling was anywhere else -- {"id": "007", "n": 007} -- and held every number of a 95 MB text)
const JSON_NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const NUMBERISH = /^(?:[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d*)?|--\d[\d.]*)$/, ZERO_PUT = /^-0$|\.0$|[eE][+-]?0$/;
const WORD = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45 || c === 43 || c === 46; // ([-+.\w])
// (a string's end as the repairer finds it (vendor/jsonrepair.mjs): a closing quote of its opening one's kind ends it when
// a delimiter, a quote or a digit follows -- else it is the string's own, "5" tall"; one with a delimiter before it, or a
// string open at the end, read again to its first delimiter, ["abc, 1.0]. Ended at the first quote, a stray one inside
// left the rest of the line a string, its numbers unseen)
const QUOTE = (c) => c === 34 || c === 8220 || c === 8221 || c === 39 || c === 8216 || c === 8217 || c === 96 || c === 180;
const DELIM = (c) => c === 44 || c === 58 || c === 91 || c === 93 || c === 47 || c === 123 || c === 125 || c === 40 || c === 41 || c === 10 || c === 43;
const SPACE = (c) => c === 32 || c === 10 || c === 9 || c === 13;
// (and the spaces it passes after a closing quote: a no-break space, U+2000-200A, U+202F, U+205F, U+3000 -- "a"\u00a0, ran on)
const SPACE2 = (c) => SPACE(c) || c === 160 || (c >= 8192 && c <= 8202) || c === 8239 || c === 8287 || c === 12288;
const quoteKind = (o) => (o === 34 ? 0 : o === 39 ? 1 : o === 8216 || o === 8217 || o === 96 || o === 180 ? 2 : 3);
const closes = (kind, c) => (kind === 0 ? c === 34 : kind === 1 ? c === 39 : kind === 2 ? c === 39 || c === 8216 || c === 8217 || c === 96 || c === 180 : c === 34 || c === 8220 || c === 8221);
function stringEnd(t, i) { // -> [its content's end, the last index it takes, the farthest index it read]
  const kind = quoteKind(t.charCodeAt(i)), n = t.length;
  for (let stop = false; ; stop = true) {
    let j = i + 1, again = false;
    while (!again) {
      if (j >= n) { let b = n - 1; while (b > i && SPACE(t.charCodeAt(b))) b--; if (!stop && DELIM(t.charCodeAt(b))) { again = true; break; } return [n, n - 1, n]; }
      const c = t.charCodeAt(j);
      if (closes(kind, c)) {
        let k = j + 1; while (k < n && SPACE2(t.charCodeAt(k))) k++;
        const d = t.charCodeAt(k);
        if (stop || k >= n || DELIM(d) || QUOTE(d) || (d >= 48 && d <= 57)) return [j, j, k];
        let b = j - 1; while (b > i && SPACE(t.charCodeAt(b))) b--;
        if (DELIM(t.charCodeAt(b))) { again = true; break; }
        j++; continue;
      }
      if (stop && DELIM(c)) return [j, j - 1, n]; // (its first reading went to the end)
      j += c === 92 ? 2 : 1;
    }
  }
}
// (the candidates of a text in order: its numbers ending in such a 0, and its string values of a number's shape that the
// repairer could have made -- a leading 0, or no JSON number -- "1.5" it never quotes; keys not; strings and comments
// lexed. Read on demand, a few at a time, into an array: a generator's per-item cost took a 95 MB text of -0 and 1.0 50 s)
function candidateReader(t) {
  const n = t.length, out = []; let i = 0, head = 0, far = 0, to = 0; // (to: read to there, keeping none)
  const isKey = (k) => { while (k < n && SPACE(t.charCodeAt(k))) k++; return t.charCodeAt(k) === 58; };
  const more = (want) => { // (read on until want more are held, or the text ends)
    while (i < n && (i < to || out.length - head < want)) {
      const keep = i >= to;
      const c = t.charCodeAt(i);
      if (QUOTE(c)) {
        const [e, last, seen] = stringEnd(t, i); if (seen > far) far = seen;
        if (keep && e - i - 1 <= 40 && e - i > 1) { const d = t.charCodeAt(i + 1); if ((d >= 48 && d <= 57) || d === 45 || d === 43 || d === 46) { const v = t.slice(i + 1, e); if (NUMBERISH.test(v) && (/^[-+]?0\d/.test(v) || !JSON_NUMBER.test(v)) && !isKey(last + 1)) out.push('"' + v); } }
        i = last + 1; continue;
      }
      if (c === 47 && t.charCodeAt(i + 1) === 47) { const e = t.indexOf('\n', i); i = e < 0 ? n : e + 1; if (i > far) far = i; continue; }
      if (c === 47 && t.charCodeAt(i + 1) === 42) { const e = t.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; if (i > far) far = i; continue; }
      // (another start -- # @ $ * ... -- the repairer reads to its next delimiter or quote as one unquoted string: "# 1.0"
      // was read for its 1.0)
      if (!WORD(c) && !SPACE2(c) && !DELIM(c) && c !== 92 && c !== 59 && c !== 125 && c !== 93) { let j = i + 1; while (j < n) { const d = t.charCodeAt(j); if ((DELIM(d) && d !== 47) || QUOTE(d)) break; j++; } if (j > far) far = j; i = j; continue; }
      if (WORD(c)) { let j = i + 1; while (j < n && WORD(t.charCodeAt(j))) j++; if (j > far) far = j; if (keep && t.charCodeAt(j - 1) === 48 && j - i <= 40 && ((c >= 48 && c <= 57) || c === 45 || c === 43 || c === 46)) { const w = t.slice(i, j); if (ZERO_PUT.test(w)) out.push(w); } i = j; continue; }
      i++;
    }
    if (head > 4096) { out.splice(0, head); head = 0; }
  };
  // (read to a place, the candidates passed: where the text and its repair are the same, from the start)
  const skip = (at) => { to = at; more(0); to = 0; };
  return { out, more, skip, get head() { return head; }, set head(v) { head = v; }, get at() { return i; }, set at(v) { i = v; }, get far() { return far; } };
}
// (the repairer keeps values in their order: the result's candidates are the text's, in order, and those it made. The
// two walked together: the same, matched; the text's next one ahead in the result (within 256), the result's one before
// it was made; the text's not ahead, not repaired into the result -- a # comment's -- passed. Its first like spelling
// matched anywhere ahead, [-, "007", -0] counted 2 and dropped "007"; spliced, the window cost 95 MB 19.6 s)
function changedNumbers(before, after) {
  const A = candidateReader(after), B = candidateReader(before), a = A.out, b = B.out; let n = 0;
  // (the start the two share -- most of a text whose repair is a comma at its end -- read once, in the result, and both
  // begun past it: their candidates there are the same ones. Only where that reading looked no further than the shared
  // part: a string's end is found by what follows it)
  let same = 0; for (let w = 1 << 16; w >= 1; w >>= 1) while (same + w <= before.length && same + w <= after.length && before.slice(same, same + w) === after.slice(same, same + w)) same += w;
  if (same > 1 << 16) { A.skip(same - (1 << 15)); if (A.far < same) B.at = A.at; else { A.at = 0; A.out.length = 0; A.head = 0; } }
  // (and the end they share: once both are read to the same place in it, the rest is the same text, read the same way --
  // done. A repair of the first value of a 95 MB text read every candidate of both)
  let suf = 0; const room = Math.min(before.length, after.length) - same;
  for (let w = 1 << 16; w >= 1; w >>= 1) while (suf + w <= room && before.slice(before.length - suf - w, before.length - suf) === after.slice(after.length - suf - w, after.length - suf)) suf += w;
  const synced = () => A.at >= after.length - suf && after.length - A.at === before.length - B.at;
  for (;;) {
    A.more(1); B.more(1);
    const ah = A.head, bh = B.head;
    if (ah >= a.length) return n;
    if (bh >= b.length) { n++; A.head = ah + 1; continue; }
    if (a[ah] === b[bh]) { A.head = ah + 1; B.head = bh + 1; if (ah + 1 === a.length && bh + 1 === b.length && synced()) return n; continue; }
    A.more(256);
    if (a.indexOf(b[bh], ah + 1) < 0) B.head = bh + 1; else { n++; A.head = ah + 1; }
  }
}
function scanRepair(t) {
  let odd = 0, nulls = 0, undef = false, gaps = 0; // (gaps: a colon with no value after it)
  const word = (c) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36 || (c >= 0x80 && !/\s/.test(String.fromCharCode(c))); // (é before NaN: one word; a no-break space is none)
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i), q = CLOSE[c];
    if (q !== undefined) {
      const s = i + 1;
      for (i++; i < t.length && t.charCodeAt(i) !== q; i++) if (t.charCodeAt(i) === 92) i++;
      const n = i - s; // (only a string of 3, 4, 8 or 9 read: a 10 MB text has many)
      if (n === 3 || n === 4 || n === 8 || n === 9) { const w = t.slice(s, i); if (w === 'NaN' || w === '-NaN' || w === 'Infinity' || w === '-Infinity') odd++; } // (-NaN: as the repairer makes it)
      continue;
    }
    if (c === 47 && t.charCodeAt(i + 1) === 47) { const e = t.indexOf('\n', i); i = e < 0 ? t.length : e; continue; }
    if (c === 47 && t.charCodeAt(i + 1) === 42) { const e = t.indexOf('*/', i + 2); i = e < 0 ? t.length : e + 1; continue; }
    if (c === 35 && (i === 0 || t.charCodeAt(i - 1) <= 32) && !(t.charCodeAt(i + 1) > 32)) { const e = t.indexOf('\n', i); i = e < 0 ? t.length : e; continue; } // (a "# say:, x" over {"a": None}: a key with no value was said. A space after it, as Repair takes one: #fff and #12 are values, and what stood after them on the line was not said)
    if (c === 58) { let k = i + 1; while (k < t.length && t.charCodeAt(k) <= 32) k++; const d = t.charCodeAt(k); if (d === 44 || d === 125) gaps++; i = k - 1; continue; }
    if (!word(c) || (i > 0 && word(t.charCodeAt(i - 1)))) continue;
    let e = i; while (e < t.length && word(t.charCodeAt(e))) e++;
    const n = e - i;
    if (n === 4 && t.startsWith('null', i)) nulls++;
    else if (n === 9 && t.startsWith('undefined', i)) undef = true;
    i = e - 1;
  }
  return { odd, nulls, undef, gaps };
}
// ({"a": , "b": 1}: null put in, unsaid -- {"a": } was said, by near-json.js: not twice)
export const gapsSaid = (note, did) => (note.gaps && !(did || []).some((d) => /given null/.test(d)) ? (note.gaps === 1 ? 'a key with no value given null' : `${note.gaps.toLocaleString('en-US')} keys with no value given null`) : '');
export function repairNote(before, after) {
  const a = scanRepair(before), b = scanRepair(after), e = endScan(before);
  // (MongoDB's shell types -- ObjectId("…"), ISODate("…"), NumberLong(5) -- the repairer writes as their plain values: a type changed, unsaid)
  const MONGO = /\b(?:ObjectId|ISODate|NumberLong|NumberInt|NumberDecimal|Timestamp|BinData|UUID|DBRef|MinKey|MaxKey)\s*\(/g, calls = (s) => (s.match(MONGO) || []).length;
  const mongo = calls(before) > calls(after); // (fewer after: some were read as values -- one in a string stays, "Timestamp(1) here" was said as converted)
  // (from what Repair did, not only the scan of the text before: a stray " -- "it"s" -- turned the scan
  // inside out, and every one-character slip was said as "ended early" and "comments taken out":
  // comments when fewer // and /* are left)
  // (no // or /* gone: the scan's comment was a misread -- "http://" in a string it thought closed -- and its end, there, no end: the text's own)
  const marks = (s) => (s.match(/\/[/*]/g) || []).length, dropped = marks(before) > marks(after);
  const tail = e.comments && !dropped ? before.trimEnd() : before.slice(0, e.end);
  const closers = Math.max(e.closers, brackets(endRun(tail, ']},;)')));
  // (said as the others are: a JSONP wrapper, Python's True/False/None, a "..." left in -- each was "repaired" alone)
  const count = (s, re) => (s.match(re) || []).length, CALL = /^\s*[A-Za-z_$][\w$.]*\s*\(/;
  // (and not from a comment taken out -- "// True or None", "/* more... */" were said as changed -- nor a MongoDB type, said as its own)
  const bare = dropped ? before.replace(/\/\*[^]*?\*\//g, '').replace(/(^|[\s,[{])\/\/[^\n]*/g, '$1') : before;
  const LIT = /\b(?:true|false|null)\b/g;
  const jsonp = CALL.test(before) && !CALL.test(after) && !/^\s*(?:ObjectId|ISODate|NumberLong|NumberInt|NumberDecimal|Timestamp|BinData|UUID|DBRef|MinKey|MaxKey)\s*\(/.test(before);
  const python = count(bare, /\b(?:True|False|None)\b/g) > count(after, /\b(?:True|False|None)\b/g) && count(after, LIT) > count(bare, LIT); // (the text without the comments taken out: "// or null" hid True's note)
  const ellipsis = count(bare, /\.\.\./g) > count(after, /\.\.\./g);
  return { jsonp, python, ellipsis, mongo, badNums: changedNumbers(before, after), nan: b.odd > a.odd, undef: a.undef && b.nulls > a.nulls, cut: (e.openDq && quoteAdded(before, after)) || closedMore(tail, after, closers), comments: e.comments && dropped, ...(a.gaps && b.nulls > a.nulls ? { gaps: Math.min(a.gaps, b.nulls - a.nulls) } : null) }; // (a "…" string still open at the end: cut, whatever it ends in -- {"a":"x} read as closed)
}
// (cut off: Repair's text ends in more ] and } than the text did (its
// comments after the value left out) -- from what it did, not a scan of what
// it read: a scan's rules for ' never matched jsonrepair's. Brackets only: a
// " it adds quoting a last bare value -- [a, b], ["a",] -- is no cut; a lone
// string cut short, its closing quote added, is)
// (a string left open at the end: the repairer's " put before the closers --
// {"a":"x} is {"a":"x"}; a stray " -- {"a": "it"s", "b": 2} -- the scan reads
// as open too, but its end was a " already: escaped, no cut)
// the run at a text's end of these characters and white space, walked back from the end -- a /[…]*$/ pattern tried it from
// every space: 100 KB of them, 12.8 s
function endRun(s, chars) {
  let i = s.length;
  while (i > 0) { const c = s[i - 1]; if (chars.includes(c) || /\s/.test(c)) i--; else break; }
  return s.slice(i);
}
const brackets = (r) => { let n = 0; for (const c of r) if (c === ']' || c === '}') n++; return n; };
function quoteAdded(before, after) {
  const strip = (s) => { s = s.trimEnd(); return s.slice(0, s.length - endRun(s, ']}').length); };
  const a = strip(after), b = strip(before); if (!a.endsWith('"') || b.endsWith('"')) return false;
  // (a word without quotes, whole, is no string cut short: {"s": ""k", "a": x} "ended early")
  const w = a.slice(a.lastIndexOf('"', a.length - 2) + 1, -1), k = b.length - w.length;
  return !(w && b.endsWith(w) && /[,:[]\s*$/.test(b.slice(Math.max(0, k - 40), k)));
}
function closedMore(before, after, closersBefore) {
  const run = (s) => brackets(endRun(s, ']});')); // (JSONP's ); left out)
  const wrapped = /^\[\n/.test(after) && !/^\s*\[\s*\n/.test(before) ? 1 : 0; // (values one after another put in an array: its ] no closer of the text's)
  if (run(after) - wrapped > closersBefore) return true; // (the text's own: counted by its scan, a trailing comma or a comment between them passed over -- {"a":{"b":1},} said "ended early")
  const b = before.trim();
  return /^["'`]/.test(b) && /^"[\s\S]*"$/.test(after.trim()) && !/^(["'`])[\s\S]*[^\\]\1$/.test(b) && !/^(["'`])\1$/.test(b);
}
// (comments, which Repair drops: found outside strings -- "http://" in a '…' one is none;
// end: after the last of the text that is not a comment or space)
function endScan(t) {
  // (a '…' string too, as Repair reads it: "http://" or "{[" inside one read as a comment or as open)
  let inStr = 0, comments = false, end = 0, closers = 0; // (closers: the ] and } at its end)
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (inStr) { if (c === 92) i++; else if (c === inStr) inStr = 0; end = i + 1; continue; }
    if (!(c === 47 && (t.charCodeAt(i + 1) === 47 || t.charCodeAt(i + 1) === 42)) && !/\s/.test(t[i])) { end = i + 1; if (c === 93 || c === 125) closers++; else if (c !== 44 && c !== 41 && c !== 59) closers = 0; } // (, ) ; between them: passed over)
    if (c === 34) inStr = c;
    // (a ' or ` starts a string unless it is inside a word; # is no comment to jsonrepair: its text kept as data)
    else if (c === 39 || c === 96) { if (!/[\p{L}\p{M}\p{Extended_Pictographic}\u200D\uFE0F]$/u.test(t.slice(Math.max(0, i - 2), i))) inStr = c; } // (a letter, a mark, an emoji: in a word -- café's, 😀's; after a digit or _ jsonrepair starts a string)
    else if (c === 47 && (t.charCodeAt(i + 1) === 47 || t.charCodeAt(i + 1) === 42)) { comments = true; const block = t.charCodeAt(i + 1) === 42, j = t.indexOf(block ? '*/' : '\n', i + 2); if (j < 0) break; i = block ? j + 1 : j; } // (past the */: its / began another comment)
  }
  return { comments, end, closers, openDq: inStr === 34 };
}
// A number written with more than a double holds -- "1.0000000000000001",
// "9.007199254740993e15", a schema's "0.30000000000000001": its digits are
// not those of the double it becomes, and a validator comparing doubles
// called 1.0000000000000001 an integer, said valid. Only one of 16 or more
// digits (or an exponent of 3) can be: up to 15 a double keeps exactly.
// (a string -- to its closing quote, or a line end: JSON has none in one -- or a candidate number outside one)
const NUM_TOK = /"[^"\\\n]*(?:\\.[^"\\\n]*)*"?|(?<![\w.])-?(?=[\d.]{16,}|[\d.]+[eE][+-]?\d{3})\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const canonNum = (s) => {
  const m = /^-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(s); if (!m) return null;
  let d = (m[1] + (m[2] || '')).replace(/^0+/, ''), e = Number(m[3] || 0) - (m[2] || '').length;
  const z = /0*$/.exec(d)[0].length; d = d.slice(0, d.length - z); e += z;
  return d ? `${s[0] === '-' ? '-' : ''}${d}e${e}` : '0';
};
// (past a double's range -- 1e400, 400 digits -- it is Infinity: not that number either; written as the double prints it, as
// JSON.stringify writes them: exact, no digits compared -- that took Validate on 20 MB of such numbers from 0.45 s to 1.8)
export const inexactNumber = (lit) => { const v = Number(lit); if (!Number.isFinite(v)) return true; const s = String(v); return s !== lit && canonNum(lit) !== canonNum(s); };
// (any such number outside a string, in a document's or a schema's text)
export function inexactNumberIn(t) {
  if (typeof t !== 'string') return false;
  // (a string is one match, skipped whole by the regex engine -- walked a
  // character at a time, 95 MB of numbers took 2.8 s against 0.47)
  NUM_TOK.lastIndex = 0;
  let m;
  while ((m = NUM_TOK.exec(t))) { if (m[0].charCodeAt(0) !== 34 && inexactNumber(m[0])) return true; }
  return false;
}
export function matchOutsideStrings(t, re) {
  re.lastIndex = 0;
  let p = 0, inStr = false, m;
  while ((m = re.exec(t))) {
    if (m[0] === '') re.lastIndex++; // (a match of nothing: on, not again)
    // (a line end ends a string -- JSON has none in one: an unclosed quote hid the rest)
    for (; p < m.index; p++) { const c = t.charCodeAt(p); if (inStr) { if (c === 92) p++; else if (c === 34 || c === 10) inStr = false; } else if (c === 34) inStr = true; }
    if (p > m.index) { re.lastIndex = Math.max(re.lastIndex, p); continue; } // (an escape skipped past the match's start: inside a string)
    if (!inStr) return m;
  }
  return null;
}

// jq 1.7's index(","), rindex and indices of a text give its place in bytes: "añb,c" | .[:index(",")] was "añb,", a newer
// jq's "añb". Only where the filter asks one -- not a key, .index, nor in a string or a comment -- and a character past
// ASCII is there to count so
export function countsBytes(f, text) {
  return /(?<![.$\w])(?:r?index|indices)\s*\(/.test(f.replace(/"(?:[^"\\]|\\.)*"|#[^\n]*/g, '""')) && /[^\x00-\x7f]|\\u(?!00[0-7])/.test(f + text);
}

// jq's env, $ENV, input_filename used as builtins: the filter's code read --
// comments out, a string's text out but its \( ) code kept ("\(env.HOME)"
// printed the stand-in) -- and not a field (.env), a key ({env: 1}) or an
// object's shorthand ({env})
export function usesEnv(f) {
  let i = 0; const n = f.length;
  const code = (inner) => {
    let out = '', depth = 0;
    while (i < n) {
      const c = f[i];
      if (c === '#') { while (i < n && f[i] !== '\n') i++; out += ' '; continue; }
      if (c === '"') { i++; out += ' '; while (i < n && f[i] !== '"') { if (f[i] === '\\' && f[i + 1] === '(') { i += 2; out += ' (' + code(true) + ') '; continue; } if (f[i] === '\\') i++; i++; } i++; out += ' '; continue; }
      if (inner) { if (c === '(') depth++; else if (c === ')') { if (!depth) { i++; return out; } depth--; } }
      out += c; i++;
    }
    return out;
  };
  let s; try { s = code(false); } catch (err) { if (!(err instanceof RangeError || (err && err.name === 'InternalError'))) throw err; return /(?:^|[^\w$.])(?:env|\$ENV|input_filename)(?![\w$])/.test(f); } // (12,000 nested interpolations: past the stack -- the plain test)
  const re = /(?:env|\$ENV|input_filename)(?![\w$])/g;
  // the innermost bracket open before i: '{' makes "{env}" and "{a, env}" shorthand
  const opener = (i) => { let d = 0; for (let k = i - 1; k >= 0; k--) { const c = s[k]; if (c === '}' || c === ']' || c === ')') d++; else if (c === '{' || c === '[' || c === '(') { if (!d) return c; d--; } } return ''; };
  for (let m; (m = re.exec(s));) {
    const before = s.slice(0, m.index).trimEnd(), prev = before.slice(-1), next = s.slice(m.index + m[0].length).trimStart()[0] || '';
    if (/[\w$.]/.test(s[m.index - 1] || '')) continue; // (.env, $env, myenv)
    if (next === ':') continue; // ({env: 1})
    if (m[0] !== '$ENV' && (prev === '{' || prev === ',') && (next === '}' || next === ',') && opener(m.index) === '{') continue; // ({env}, {a, env}: .env -- not [1, env, 2], and {$ENV} reads $ENV)
    return true;
  }
  return false;
}
