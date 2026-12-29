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
// (YAML's c-printable is tab, LF, CR, U+0085 and the rest past the C0/C1
// controls, but U+FFFE, U+FFFF and a lone surrogate; U+FEFF, checked where it is)
const NOT_PRINTABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u0084\u0086-\u009f\ufeff\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;

import { loadLib } from './lib-load.js';
import { csvShape, startsAsJson, namesOf } from './csv-import.js';
import { YAML_NEST, afterComments } from './limits.js';
import { fastYaml, foldLines, decimalJson, numberKey, differs11, msg11 } from './yaml-fast.js';
// the library's words for the commonest slips, in a person's: what is wrong and what mends it ("Nested mappings are not
// allowed in compact mappings" was said of "title: Note: read this")
const WORDS = [
  [/^Nested mappings are not allowed in compact mappings$/, 'a second "key: value" inside this value: put the value in quotes if its ": " is text — else the line below is indented too far'],
  [/^Implicit keys need to be on a single line$/, 'a key that runs over more than one line: a ":" needs a space after it, or a line here is indented wrongly'],
  [/^Implicit map keys need to be followed by map values$/, 'a "key: value" was expected: the ": " after the key is missing'],
  [/^All mapping items must start at the same column$/, 'this line is indented like none of the keys above it: line it up with the keys it belongs to'],
  [/^Unexpected scalar at node end$/, 'more text after a value has ended: a quoted text ends at its closing quote (inside \'…\' write \'\' for a quote, inside "…" write \\")'],
  [/^A block sequence may not be used as an implicit map key$/, 'a "- " item among "key: value" lines: put the list under a key of its own'],
  [/^Sequence item without - indicator$/, 'a line of a list without its "- ": begin it with "- ", or indent it to line up with the keys of the item above'],
  [/^Plain value cannot start with (?:reserved character|directive indicator character) (.)$/, 'a value cannot start with $1: put it in quotes'],
  [/^Flow sequence in block collection must be sufficiently indented and end with a \]$/, 'the list opened with [ above is not closed: its ] is missing, or stands too far left'],
  [/^Flow map in block collection must be sufficiently indented and end with a \}$/, 'the map opened with { above is not closed: its } is missing, or stands too far left'],
  [/^Tabs are not allowed as indentation$/, 'a tab in the indentation: YAML takes only spaces there'],
  [/^Unexpected flow-(?:seq|map)-end token in YAML stream: "(.)"$/, 'one $1 too many: delete it'],
];
export function plainWords(m) { for (const [re, s] of WORDS) if (re.test(m)) return m.replace(re, s); return m; }

let lib = null;
// the YAML parser (vendor/yaml.mjs, staged by fetch-deps.sh), loaded on first use
// (a text with many problems -- an indent broken high in a 3 MB file has
// 400,000 -- made as many Errors, each taking a stack trace and its
// context lines: 14 s. Their line and column are reported's own: linePos)
function quiet(f) {
  const was = Error.stackTraceLimit;
  Error.stackTraceLimit = 0;
  try { return f(); } finally { Error.stackTraceLimit = was; }
}

export async function loadYaml(ms) {
  if (!lib) lib = await loadLib(new URL('../vendor/yaml.mjs', import.meta.url), 'YAML support (the yaml library)', ms, 'parseDocument');
  return lib;
}

// Does a pasted text look like YAML rather than JSON? JSON (and anything
// starting like JSON: an object, array or string) is never taken for YAML;
// beyond that, a `key:` line, a `- ` item line or a `---` document start.
export function looksLikeYaml(text) {
  const s = lfForCR(text.replace(/^﻿/, '').trimStart());
  if (neverYaml(s)) return false; // (here, not in sniffYaml alone: the page asks this too before it says "this text reads as YAML")
  // (a Helm template that begins with its "{{- if … }}", keys below it: a YAML with a problem, said as such -- it was a broken JSON)
  const helm = s.startsWith('{{') && /^\{\{[-\s]*(?:\/\*|[\w.$"])[^\n]*\}\}[ \t]*\r?\n(?:[ \t\r]*(?:(?:\{\{|#)[^\n]*)?\n)*[ \t]*["']?[\w./-]+["']?:(?:\s|$)/.test(s.slice(0, 8192)); // (one way only to read a line's \r: with two, 30 such lines of a CRLF file took minutes)
  if (!s || (!helm && '{['.includes(s[0]))) return false;
  // (JSON after comments -- "// config: prod" then {"a": 1}, a .jsonc's head -- is JSON: it was a YAML key "// config")
  if (s[0] === '/' && /^[{[]/.test(s.charAt(afterComments(s)))) return false;
  // (a quoted key -- the app's own YAML export of {"n": 1} is '"n": 1', n
  // being "no" in YAML 1.1 -- is YAML, pasted back; a JSON fragment -- its
  // members end in commas -- stays the repairer's)
  if (s[0] === '"') {
    // (4 KB past the first line, up to 64 KB: a first line of 5 KB cut at 4 KB was a string never closed -- JSON)
    const nl = s.indexOf('\n', 0);
    const head = s.slice(0, Math.min(Math.max(4096, (nl < 0 ? s.length : nl) + 4096), 65536));
    // (nor a line 1 whose value opens a double-quoted string it never closes
    // -- '"a": "hello' -- broken JSON, Repair's; a quote inside a value, a
    // single-quoted one or a comment is YAML's: 12" vinyl)
    // (on the first 4 KB only: a 13-million-character quoted string ran the
    // regex out of stack, and nothing opened)
    const openValue = /^"(?:[^"\\\n]|\\.)*"[ \t]*:[ \t]*"(?:[^"\\\n]|\\.)*$/m.test(/^[^\n]*/.exec(head)[0]);
    return /^"(?:[^"\\\n]|\\.)*"[ \t]*:(?:[ \t]|\r?\n|$)/.test(head) && !/,[ \t]*(?:\r?\n|$)/.test(head) && !/^[^\n]*,[ \t]*"/.test(head) && !openValue;
  }
  // (a piece of a YAML file, indented, its first line a comment: that line trimmed, no key after it stood at the margin --
  // JSON with 2 problems. A key of one word: indented code after a comment is none)
  if (s[0] === '#' && /^["']?[\w./-]+["']?:(?:\s|$)/.test(s.slice(0, 65536).replace(/^(?:#[^\n]*\n\s*)+/, ''))) return true;
  // (more than 64 KB of comments first: what stands after them is read alone -- a "? key" map was JSON with problems)
  if (s[0] === '#') { let z = 0; while (s[z] === '#' || s[z] === '\n' || s[z] === '\r') { const n = s.indexOf('\n', z); if (n < 0) break; z = n + 1; } if (z > 65536 && looksLikeYaml(s.slice(z))) return true; }
  // ("? key" then ": value": an explicit-key map, taken for broken JSON)
  // (one way only to read a comment's \r in both patterns of comments: with two, 30 lines of "# …" first in a CRLF file, no key below, took a minute)
  return /^---(\s|$)/.test(s) || /^[^\s#{[\]},][^\n]*?:(\s|$)/m.test(s) || /^(?:(?:#[^\n]*|\r)?\n)*-[ \t]*(?:\r?\n[ \t]*)*\r?\n[ \t]+[^\s]/.test(s.slice(0, 65536)) /* (a list, each dash on a line of its own) */ || /^[ \t]*- \S/m.test(s) /* ([ \t], not \s: the same lines -- ^ is tried at each -- and not quadratic: 160 KB of " \n" took 14 s) */ || /^(?:(?:[#%][^\n]*|(?:---[ \t]*)?\r?)\n)*(?:---[ \t]+)?\?[ \t][^\n]*\r?\n[ \t]*:(\s|$)/.test(s.slice(0, 65536) /* (1 MB of comments overflowed the regex's stack) */); // (at the start only -- after comments, directives, "---": a JS ternary, a "? " line of prose was YAML)
}

// Is a text whose name says nothing YAML -- for a paste, a file, a drop and a
// fetch alike? Not a JSON text sequence, not a table whose header has no ":"
// (a cell "disk: low", "- todo" made a log CSV YAML -- on a file, not a paste) -- or one with it, "Time: UTC,Value", over rows
// that are no YAML: under "key: value" a line is another key, a list's, indented or a comment
// (a table's header that reads as YAML, or prose: "items: [a, b," -- a list left open -- and "Note: one, two" over one
// line. By its cells, the quoted ones apart: "Temp: min, max", quoted, or "Range: [low]" is a header's)
function yamlHead({ rows, delim }) {
  if (!rows) return false;
  const bare = rows[0].filter((f) => !f.q).map((f) => f.v), all = bare.join(' ');
  if (!bare.some((v) => /:(?:\s|$)/.test(v))) return false;
  if (/:\s+["'&*!|>]/.test(all) || (/:\s+[[{]/.test(all) && all.split(/[[{]/).length > all.split(/[\]}]/).length)) return true;
  return delim === ',' && rows.length < 3 && bare.some((v) => /^\s/.test(v));
}
// Lines of JSON with a few others among them -- a server's "Listening on: 8080" before its log, a stack trace in it -- :
// of the first 20, 3 or more a whole object or array at the margin, three quarters of them. (Indented, they may be a
// block text's in a YAML; after "---", its documents)
export function mostlyJsonLines(text) {
  let n = 0, whole = 0;
  for (let i = text.charCodeAt(0) === 0xfeff ? 1 : 0; i < text.length && n < 20;) {
    let j = text.indexOf('\n', i); if (j < 0) j = text.length;
    const l = text.slice(i, Math.min(j, i + 65536)).trimEnd(); i = j + 1;
    if (!l) continue;
    n++;
    if (/^---(?:\s|$)/.test(l)) return false;
    if (/^[[{].*[\]}]$/.test(l)) { try { JSON.parse(l); whole++; } catch { /* (no whole one) */ } }
  }
  return whole >= 3 && whole * 4 >= n * 3;
}
// (texts that are "valid" YAML and never meant: the members of an object without its braces -- "a: 1,"/"b: 2,", the values "1," and "2," --;
// a style's or a type's lines, each ending in ";"; Python's def, class, if, for over a line of code; a stack trace; a log of lines that begin
// with a date and time. The first lines only)
// (YAML's own look like them: "if needed:" over "code: x = 1" -- a name's type is one of Python's --, "Error:" over "at startup: exit", "2024-01-05
// 10:00:00 UTC: start")
const CODE_LINE = '[ \\t]+(?:(?:return|raise|import|yield|await|assert|del|global|self)\\b(?!:)|(?:pass|break|continue)[ \\t]*(?:[#;]|\\r?\\n|$)|from[ ]+[\\w.]+[ ]+import\\b|@\\w|"""|(?:async[ ]+)?def[ ]|[\\w.\\[\\]]+[ ]*(?::[ ]*(?:(?:int|str|float|bool|bytes|dict|list|set|tuple|object|Any|None)\\b|[\\w.]+\\[)[^\\n=]*)?[-+*/|&]?=[ ]|[\\w.]+\\([^\\n]*\\)[ \\t]*(?:\\r?\\n|$))';
const PYTHON = new RegExp(`^\\s*(?:(?:async[ ]+)?def[ ]+\\w+\\([^\\n]*\\)(?:[ ]*->[^\\n]+)?|class[ ]+\\w+(?:\\([^\\n]*\\))?|(?:for|while|if|with)[ ][^\\n]+|try):[ \\t]*\\r?\\n(?:[ \\t]*\\r?\\n)*${CODE_LINE}`);
// (a place after "at": a bracket, "<anonymous>" -- Chrome's console, "at <anonymous>:1:7" --, a line and a column -- not a time, "at 10:30:15" --,
// or a name alone over an "at" with one, React's "at div")
const TRACE = /^\s*(?:Traceback \(most recent call last\):|(?:Uncaught[ ]+|Exception in thread "[^"\n]*"[ ]+)?[\w.$]*(?:Error|Exception)\b[^\n]*\r?\n[ \t]+at[ ](?:[^\n]*(?:\(|<anonymous>|(?<![ \t]\d{1,2}):\d+:\d+)|[\w.$]+[ \t]*(?:\r?\n[ \t]+at[ ][\w.$]+[ \t]*)*\r?\n[ \t]+at[ ][^\n]*(?:\(|<anonymous>|(?<![ \t]\d{1,2}):\d+:\d+)))/;
// (" - app - INFO - start", the format of Python's own manual: csv-import.js noTable knew its dash, this did not, and it opened as neither, unsaid. Not " - 2024-…", a span)
export const LOG_TIME = /^\[?(?:\d{4}[-/]\d\d[-/]\d\d[ T]\d\d:\d\d:\d\d(?:[.,]\d+)?(?:Z|[ ]?[+-]\d\d:?\d\d)?\]?|[A-Z][a-z]{2}[ ]{1,2}\d{1,2}[ ]\d\d:\d\d:\d\d)[ \t]+(?!(?:[AP]M|UTC|GMT|[CEW]ES?T|[ECMP][SD]T|BST|[IJK]ST|AE[SD]T):(?:[ ]|$))(?:[\w[(<]|-[ ]+[A-Za-z[(<])/;
const JS_VALUE = /:[ \t]+(?:-?[\d.]+|true|false|null|'[^'\n]*'|"[^"\n]*"|\[.*\]|\{.*\})[ \t]*,[ \t]*$/;
const STYLE_OR_TYPE = /^[ \t]*(?:--[\w-]+|-(?:webkit|moz|ms)-[\w-]+|(?:color|background|margin|padding|border|font|display|position|width|height|(?:min|max)-(?:width|height)|top|left|right|bottom|flex|grid|gap|overflow|opacity|cursor|transition|transform|animation|float|z-index|line-height|letter-spacing|text-(?:align|decoration|transform|overflow)|white-space|box-(?:shadow|sizing)|outline|visibility|align-\w+|justify-\w+)(?:-[\w-]+)?:|[\w$]+\?:|[\w$]+:[ \t]+(?:(?:string|number|boolean|bigint|any|unknown|never|void|undefined|Date)\b|(?:Array|Record|Promise|Map|Set|Partial)<|[\w.]+\[\]))/;
// (more of a style's names -- none that is a word of its own, "content", "order", "filter" -- SCSS's variables, a type's => and "| null")
const MORE_STYLE = /^[ \t]*(?:(?:fill|stroke|stroke-\w+|(?:row|column)-gap|list-style(?:-\w+)?|object-(?:fit|position)|(?:pointer|touch)-(?:events|action)|user-select|vertical-align|word-(?:break|spacing|wrap)|aspect-ratio|clip-path|will-change|table-layout|backdrop-filter|accent-color|scroll-[\w-]+|\$[\w-]+):|(?:filter|content):[ \t]+(?:[a-z-]+\(|["'])|[\w$]+:[ \t]+(?:\([^\n]*\)[ \t]*=>|[^\n]*\|[ \t]*(?:null|undefined)[ \t]*;))/;
function neverYaml(text) {
  const head = text.slice(0, 8192);
  if (TRACE.test(head)) return 'an error with its stack trace'; if (PYTHON.test(head)) return 'Python code'; // (the page's words: readsLike)
  // (its "following actions:" a key, all below it one folded text, the "# … will be created" lines gone as comments: valid, and nothing said)
  // (the plan's own next line with it, "  # a_b.c will be created", an older one's "  + a_b.c": a runbook's key of these words over a list is YAML)
  if (/^(?:Terraform|OpenTofu) (?:will perform the following actions:\s*\n(?:[ \t]|\x1b\[[\d;]*m)*(?:#|(?:[+~]|-\/\+|<=)[ ])|used the selected providers to generate the following )/m.test(head)) return 'Terraform’s plan';
  const ls = head.split(/\r\n?|\n/); if (text.length > head.length) ls.pop();
  const l = ls.filter((x) => x.trim()).slice(0, 40); if (l.length < 2) return false;
  if (LOG_TIME.test(l[0]) && LOG_TIME.test(l[1])) return l.slice(0, 2).some((x) => /^\S+(?:[ ]+[\d:.,]+\S*|[ ]+\d+[ ][\d:]+)?(?:\t|[ ]+\w+[,;])/.test(x)) ? true : 'a log'; // (no YAML; but a tab, or a word and a comma, after the time: a table's cells more likely, not said)
  // (one of them a style's name or a type at least: "up: CREATE TABLE a (id int);" over "down: DROP TABLE a;" is YAML, its values SQL, commands or
  // texts that end so)
  if (l.every((x) => /^[ \t]*[\w$-]+\??:[ \t].*;[ \t]*$/.test(x)) && l.some((x) => STYLE_OR_TYPE.test(x) || MORE_STYLE.test(x))) return 'lines of a style sheet or of a type';
  if (/[[{][^\]}]*$/.test(l[0])) return false; // ("limits: {cpu: 1," over "mem: 2}": a flow map or list over lines)
  return l.some((x) => JS_VALUE.test(x)) && l.every((x, i) => /^[ \t]*[\w$]+:[ \t]+[^\s#]/.test(x) && (i === l.length - 1 || /,[ \t]*$/.test(x))); // ("greeting: Hello," over "name: Bob" is YAML)
}
// What a text refused as YAML reads like, for the page to say once it is opened -- "unexpected character "d"" was all that was said --, or ''.
// (not of "a: 1," over "b: 2,": members without their braces, a broken JSON)
const LIKE_HEAD = 65536;
export function readsLike(text) { const w = neverYaml(lfForCR(text.slice(0, LIKE_HEAD).replace(/^\ufeff/, '').trimStart())); return typeof w === 'string' ? w : ''; }
export function sniffYaml(text) {
  // (a line of Python's logging, a defaultdict's repr: INFO:root:{'a': 1} was "valid" YAML, the key "INFO:root:{'a'" and the text
  // "1}", and Repair, for JSON only, did not run. With a space after its colon it is YAML: WARN:x: [1, 2])
  if (/^\s*(?:(?:DEBUG|INFO|WARN|WARNING|ERROR|CRITICAL):[\w.]+:[[{(]|defaultdict\((?:<[^>\n]*>|[\w.]+), \{)/.test(text.slice(0, 400))) return false;
  // (Elixir's %{a: 1} was a directive, the document null; Jupyter's Out[3]: {'a': None}, Node's Map(2) { 'a' => { x: 1 } }: keys, "valid")
  if (/^\s*(?:%[\w.]*\{|Out\[\d+\]: *[[{(]|(?:Map|Set)\(\d+\) \{|(?:while\s*\(1\)|for\s*\(;;\))\s*;\s*[[{])/.test(text.slice(0, 400))) return false;
  if (/^\ufeff?\u001e/.test(text) && startsAsJson(text.replace(/^\ufeff?\u001e+/, ''))) return false;
  // (a sequence of strings or numbers too: "a: b" in its second record made it YAML)
  if (/^\ufeff?\u001e/.test(text)) { try { JSON.parse(text.replace(/^\ufeff?\u001e+/, '').split('\u001e', 1)[0]); return false; } catch { /* (YAML after a mark) */ } }
  if (mostlyJsonLines(text)) return false;
  const table = csvShape(text);
  if (table) {
    const lines = text.trimStart().slice(0, 65536).split(/\r\n?|\n/, 21), head = lines.shift();
    if (!/^\s*(?:-\s|#|---|%|[?!&*|>])/.test(head) && (!head.includes(':') || (!yamlHead(table) && !lines.some((l) => /^\s+\S|^[-#]|:(?:\s|$)/.test(l) /* (\S: "Time: UTC,Value" over its rows and a last line of spaces was YAML) */)))) return false;
  }
  return looksLikeYaml(text);
}

export const isYamlName = (name) => namesOf(name).some((n) => /\.ya?ml$/i.test(n));

// A YAML document, held as YAML: YAML text -> { text: its JSON (pretty,
// 2-space indent), src: where each JSON value is in the YAML, errors,
// documents }. Nothing throws but the size bound: a YAML error is listed and
// the rest still converts (the yaml library recovers what it can), and a value
// JSON cannot hold (.inf, a map as a key, a recursive or dangling alias) is
// listed and stands as null. src.start/end/key are per JSON value in the order
// they are written -- pre-order, the compact tree's node ids -- in YAML
// offsets (key: the member's key start, -1 for none); an alias's values all
// have the alias's range. Several documents are one array (range: the text).
// opts.pad: the root's JSON indent (yamlEdit's pieces); opts.minSpan: the
// least YAML a nested block map or list spans to keep its entries (segs)
const TEMPLATE_LINE = 'a template’s {{ … }} or {% … %} on a line of its own, which is no YAML: a Helm or Jinja template is YAML only once it is rendered (if it is a value, put it in quotes: "{{ … }}")';
const DEFAULT_MIN_SPAN = 16384;
// opts.fast: false, the library's conversion even where js/yaml-fast.js
// reads the text itself (the tests compare the two)
// (collections nested some thousands deep: the library composes them
// recursively, and the stack runs out -- said so, not as a RangeError)
// (an explicit !!float on an integer's digits: the library's float tags read
// only text with a point or an exponent -- "!!float 1" stayed the string "1",
// exported so, one warning in Problems. Taken only where the test matches
// (default + test: the library's own float tags first-matched for the rest --
// 1.1's 190:20:30.15, .inf; anything else unresolved as before). Plain digits
// never reach it: the int tags before it read them)
const FLOAT_TAG = { tag: 'tag:yaml.org,2002:float', default: true, test: /^[-+]?[0-9]+$/, resolve: (s) => Number(s) };
// Whether a text's aliases expand past maxLen, counted with nothing expanded:
// nine levels of nine took 2-5 s of writing JSON up to the limit. First by the
// text's & and * alone, a guess (a "*x" in a string is counted): only past a
// 40th of maxLen in expansions, and 20 times the aliases written, is the text
// parsed (it takes as long as the conversion: 5,000 jobs of one 40-line base
// opened in twice the time) and each anchored node counted once -- never more than its JSON has, so what is
// refused is what the conversion refuses; anything unsure is left to it.
const ALIAS_TOKEN = /(?:^|[\s[{,])([&*])([^\s[\]{},]+)/g;
function aliasesPast(Y, text, maxLen) {
  if (!(maxLen < Infinity) || !text.includes('&') || !text.includes('*')) return false;
  text = lfForCR(text); // (as it is read)
  const size = new Map(), open = [], named = new Map(); let w = 0, n = 0, ls = 0, at0 = -1, i = 0, nl = text.indexOf('\n'), hit = false;
  const close = (o) => { if (named.get(o.name) !== o) return; named.delete(o.name); size.set(o.name, w - o.w + 1); };
  ALIAS_TOKEN.lastIndex = 0;
  for (let m; (m = ALIAS_TOKEN.exec(text));) {
    const p = ALIAS_TOKEN.lastIndex - m[2].length - 1;
    while (nl >= 0 && nl < p) { ls = nl + 1; nl = text.indexOf('\n', ls); }
    if (at0 !== ls) { at0 = i = ls; while (text.charCodeAt(i) === 32) i++; }
    const col = i - ls, dash = text[i] === '-';
    while (open.length) { const o = open[open.length - 1]; if (o.ls === ls || col > o.col || (col === o.col && dash && !o.dash)) break; close(open.pop()); }
    if (m[1] === '&') {
      // (a scalar's, a key's: one node -- 60,000 of them on a line, each open to its first use, were guessed at any size)
      let e = ALIAS_TOKEN.lastIndex; while (text.charCodeAt(e) === 32 || text.charCodeAt(e) === 9) e++;
      if (e < text.length && !'[{!#\r\n'.includes(text[e])) { named.delete(m[2]); size.set(m[2], 1); continue; }
      const o = { name: m[2], ls, col, dash, w }; open.push(o); named.set(m[2], o); continue;
    }
    // (one still open by this guess: it ended before its first use)
    const at = named.get(m[2]); if (at) close(at);
    n++; w += size.get(m[2]) || 0;
    if (w > maxLen / 40 && w > 20 * n) { hit = true; break; }
  }
  if (!hit || nestBound(text) > YAML_NEST) return false;
  const docs = quiet(() => [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: false, customTags: [FLOAT_TAG], prettyErrors: false })]);
  let total = 0, loop = false;
  for (const d of docs) {
    const last = new Map(), to = new Map(), known = new Map(), busy = new Set();
    Y.visit(d, { Node: (_, x) => { if (Y.isAlias(x)) to.set(x, last.get(x.source)); if (x.anchor) last.set(x.anchor, x); } });
    const count = (x) => {
      // -> [its length, its line breaks]: each line of it is two further in than its parent's
      if (Y.isAlias(x)) x = to.get(x);
      if (Y.isScalar(x)) return [typeof x.value === 'string' ? x.value.length + 2 : 1, 0];
      if (!Y.isMap(x) && !Y.isSeq(x)) return [1, 0];
      if (known.has(x)) return known.get(x);
      if (busy.has(x)) { loop = true; return [1, 0]; }
      busy.add(x); let c = 2, lines = 0;
      // (a merge: what it brings is not counted; the map's own members are, they win over it)
      for (const it of x.items) { if (Y.isPair(it) && Y.isScalar(it.key) && (it.key.value === '<<' || typeof it.key.value === 'symbol')) continue; const [l, b] = count(Y.isPair(it) ? it.value : it); c += l + 2 * b + (Y.isPair(it) ? 7 : 3); lines += b + 1; }
      busy.delete(x); const r = [c, lines]; known.set(x, r); return r;
    };
    total += count(d.contents)[0];
  }
  return !loop && total > maxLen;
}
export function yamlDocument(Y, text, maxLen, opts) {
  try {
    if (aliasesPast(Y, text, maxLen)) throw new Error(`YAML: as JSON, the document is too large — past the ${maxLen >= 1048576 ? Math.round(maxLen / 1048576) + ' MB' : maxLen.toLocaleString('en') + ' char'} limit (an alias expanding?)`);
    return yamlDocument0(Y, text, maxLen, opts);
  } catch (err) {
    // (V8 and JavaScriptCore: a RangeError; Firefox: InternalError, too much recursion)
    if ((err instanceof RangeError && /call stack/i.test(err.message)) || (err && err.name === 'InternalError' && /recursion/i.test(err.message))) throw new Error('YAML: nested too deeply to convert — this browser ran out of room for it (some hundreds of levels are read)');
    throw err;
  }
}
const EXACT_DUPS_MAX = 65536;
// How deep the library would nest, at most: per line its block depth (a
// stack of indents) and the "- " / "? " indicators that open its line, and
// the open flow brackets. The library composes recursively and, deep enough,
// V8 aborts the whole process inside it (a RegExp compile out of stack at
// 999 "- " levels): past YAML_NEST it is refused before.
function nestBound(text) {
  // (a bracket counted unless it surely opens nothing: inside a quoted
  // string, a comment, a block-context plain scalar, a block scalar's body --
  // 800 "[" in quoted strings across a CI file refused it whole. A quote
  // left open at a sure value's start -- after ": ", "- ", "? ", "---", in a
  // flow -- is read on to its close on a later line (an OpenAPI description
  // wrapped onto "[0, 1). Clipped." counted a "[" never closed, and every
  // "[" after it); one opening a line alone may be a plain scalar's text,
  // and is read on as plain. Whatever is unsure is counted: under the
  // library's real depth V8 aborts inside it)
  // (a line more indented than a plain value's key, right after it: that
  // value's next line of text -- "[0, 1). Clipped." counted a "[" never closed)
  let max = 0, flow = 0, flowBase = -1, block = -1, quote = 0, quoteInd = 0, plainCol = -1;
  const stack = [];
  const sep = (x) => x === 32 || x === 9;
  const flowInd = (y) => y === 44 || y === 91 || y === 93 || y === 123 || y === 125;
  // (the close of a quote from r on this line, or -1)
  const close = (x, r, j) => { for (; r < j; r++) { const y = text.charCodeAt(r); if (x === 34 && y === 92) r++; else if (y === x) { if (x === 39 && text.charCodeAt(r + 1) === 39) r++; else return r; } } return -1; };
  for (let i = 0, n = text.length; i < n; ) {
    let j = text.indexOf('\n', i); if (j < 0) j = n;
    let p = i, d = 0, indCol = 0, keyCol = 0, start = true, sure = false, lineInd = quoteInd;
    // (the library ends a quote left open at a line no more indented than the
    // node holding it (quoteInd), and at "---" / "..." -- read on to its close,
    // a "[" 3,000 deep under it went uncounted, and overflowed the library's stack)
    if (quote) {
      let s = i; while (s < j && text.charCodeAt(s) === 32) s++;
      const c = text.charCodeAt(s);
      if (s < j && c !== 13 && (s - i <= quoteInd || ((text.startsWith('---', i) || text.startsWith('...', i)) && (i + 3 >= j || sep(text.charCodeAt(i + 3)) || text.charCodeAt(i + 3) === 13)))) quote = 0;
    }
    if (quote) {
      const r = close(quote, i, j);
      if (r < 0) { i = j + 1; continue; }
      quote = 0; p = r + 1; start = false;
    } else {
      while (p < j && text.charCodeAt(p) === 32) p++;
      lineInd = p - i;
      const c = text.charCodeAt(p), blank = p >= j || c === 13 || (c === 9 && /^[\t \r]*$/.test(text.slice(p, j)));
      if (block >= 0 && (blank || p - i > block)) { i = j + 1; continue; } // (a block scalar's body)
      block = -1;
      if (blank) { i = j + 1; continue; }
      if (c === 35) plainCol = -1; // (a comment ends a plain value)
      if (plainCol >= 0 && !flow && c !== 35 && p - i > plainCol) start = false; // (its text: no indicators, no indent)
      else plainCol = -1;
      if (start && c !== 35 && !flow) { // (in a flow its lines' indents nest nothing)
        const ind = p - i;
        while (stack.length && ind < stack[stack.length - 1]) stack.pop();
        if (!stack.length || ind > stack[stack.length - 1]) stack.push(ind);
      }
      // ("---" / "..." at the line's start: what follows is a value's start)
      if (p === i && (text.startsWith('---', p) || text.startsWith('...', p)) && (p + 3 >= j || sep(text.charCodeAt(p + 3)) || text.charCodeAt(p + 3) === 13)) { p += 3; sure = true; }
      indCol = p - i;
      if (!flow && start) for (;;) { // ("- ", "? ", ": " -- an explicit key's value)
        while (p < j && sep(text.charCodeAt(p))) p++;
        const x = text.charCodeAt(p);
        if ((x === 45 || x === 63 || x === 58) && (p + 1 >= j || sep(text.charCodeAt(p + 1)) || text.charCodeAt(p + 1) === 13)) { indCol = p - i; d++; p += 1; sure = true; } else break;
      }
      keyCol = p - i;
      if (flow) sure = true;
    }
    let afterColon = false, inPlain = !start && plainCol >= 0;
    for (let q = p; q < j; q++) {
      const x = text.charCodeAt(q);
      if (sep(x) || x === 13) continue;
      if (x === 35 && (q === i || sep(text.charCodeAt(q - 1)))) { inPlain = false; break; } // (a comment)
      if ((x === 91 || x === 123) && (start || flow)) { inPlain = false; if (!flow) flowBase = afterColon ? keyCol : d ? indCol : lineInd ? lineInd - 1 : -1; flow++; /* (a flow at column 0, the document's own value: its quotes wrap at any indent) */ start = true; sure = true; afterColon = false; if (stack.length + d + flow > max) max = stack.length + d + flow; continue; }
      if ((x === 93 || x === 125) && flow) { flow--; start = false; continue; }
      if (flow && x === 44) { start = true; sure = true; continue; }
      if (x === 58) {
        const y = text.charCodeAt(q + 1);
        if (q + 1 >= j || sep(y) || y === 13 || (flow && flowInd(y))) { start = true; sure = true; afterColon = true; inPlain = false; continue; }
      }
      if (start && (x === 38 || x === 33)) { // (&anchor, !tag -- !<verbatim> to its ">" or a space, where the library ends it: the value after it)
        if (x === 33 && text.charCodeAt(q + 1) === 60) { while (q + 1 < j) { const y = text.charCodeAt(q + 1); if (sep(y) || y === 13) break; q++; if (y === 62) break; } continue; }
        while (q + 1 < j) { const y = text.charCodeAt(q + 1); if (sep(y) || y === 13 || flowInd(y)) break; q++; }
        continue;
      }
      if (start && (x === 34 || x === 39)) {
        const r = close(x, q + 1, j);
        if (r >= 0) {
          q = r; start = false;
          // (a JSON-like key: its ":" needs no space after it -- '"a":[' opens the value)
          if (text.charCodeAt(r + 1) === 58) { q = r + 1; start = true; sure = true; afterColon = true; }
          continue;
        }
        // (ended by the library at a line no more indented than the node holding
        // it: the key's or the "- "'s column -- "- - \"x" then "  - - z" -- the
        // collection's in a flow; a document's own top value, by none)
        if (sure) { quote = x; quoteInd = flow ? flowBase : afterColon ? keyCol : d ? indCol : -1; break; } // (read on to its close below)
        start = false; continue; // (a line's own start: perhaps plain text, read on as plain)
      }
      if (start && !flow && (x === 124 || x === 62)) { block = afterColon ? keyCol : d ? indCol : p - i; break; } // (| or >: the lines more indented than its key or "-" are its text)
      if (!flow && !start) continue; // (a block plain scalar's text)
      if (!flow) inPlain = true;
      start = false;
    }
    // (the line ends in a plain value: lines below more indented than its key or "-" go on with it)
    if (inPlain && !flow && !quote && block < 0) { if (plainCol < 0) plainCol = afterColon ? keyCol : d ? indCol : -1; } else plainCol = -1;
    if (stack.length + d + flow > max) max = stack.length + d + flow;
    i = j + 1;
  }
  return max;
}
// Block scalars the library reads wrong, their values made right in its nodes:
// - one ended by the text's end, not by a line break ("token: |" over
//   "  abc123" and nothing after): it gave the last line a line break the text
//   does not have. YAML 1.2.2 (b-chomped-last) and libyaml give none;
// - one with an indentation digit: its lines of spaces past that indent are
//   text, and the last ones were lost.
// -> whether the first was found. ends: false, it is only found (Format writes
// the value the library has, then takes the line break off again)
const BLOCK_DIGIT = /[|>](?:[-+]?[1-9]|[1-9][-+])[ \t]*(?:[ \t]#[^\n]*)?\r?$/m;
function mendBlocks(Y, docs, text, ends = true) {
  if (BLOCK_DIGIT.test(text)) for (const d of docs) Y.visit(d, { Scalar: (_, n) => { if (n.type === 'BLOCK_LITERAL' || n.type === 'BLOCK_FOLDED') mendDigit(n, text); } });
  if (!docs.length || text.endsWith('\n')) return false;
  let n = docs[docs.length - 1].contents;
  while (n && n.items && n.items.length) { const it = n.items[n.items.length - 1]; n = Y.isPair(it) ? (it.value && it.value.range && it.value.range[1] > it.value.range[0] ? it.value : it.key) : it; }
  if (!n || (n.type !== 'BLOCK_LITERAL' && n.type !== 'BLOCK_FOLDED') || !n.srcToken || !n.range || n.range[1] !== text.length) return false;
  const src = n.srcToken.source, head = blockHead(n.srcToken);
  if (n.mended) { if (ends || head.includes('-') || !n.value || n.value.endsWith('\n')) return false; n.value += '\n'; return true; }
  if (!src || head.includes('-') || !n.value.endsWith('\n')) return false;
  // (its last line text, or -- "|+" -- the only one, of spaces: no line break in it)
  const last = src.slice(src.lastIndexOf('\n') + 1);
  if (/^ *$/.test(last) && src.includes('\n') && last.length <= /^(?: *\r?\n)*( *)/.exec(src)[1].length) return false;
  if (ends) n.value = n.value.slice(0, -1);
  return true;
}
const blockHead = (t) => (t.props || []).filter((p) => p.type === 'block-scalar-header').map((p) => p.source).join('');
function mendDigit(n, text) {
  const t = n.srcToken, head = t ? blockHead(t) : '', digit = /[1-9]/.exec(head);
  if (!digit || !(t.indent >= 0) || !n.range) return; // (a whole document's own: the library's)
  const ind = t.indent + +digit[0], from = n.range[1] - t.source.length;
  // (the lines of spaces after it, to the last one that is text)
  let end = n.range[1];
  if (!head.includes('+') && (end === from || text.charCodeAt(end - 1) === 10)) for (let p = end; p < text.length;) {
    let x = p; while (text.charCodeAt(x) === 32) x++;
    const e = text.startsWith('\r\n', x) ? x + 1 : x;
    if (e < text.length && text.charCodeAt(e) !== 10) break;
    if (x - p > ind) end = Math.min(e + 1, text.length);
    p = e + 1;
  }
  const lines = text.slice(from, end).split('\n').map((l) => { if (l.endsWith('\r')) l = l.slice(0, -1); let x = 0; while (x < ind && l.charCodeAt(x) === 32) x++; return l.slice(x); });
  // (breaks: the line breaks from the last line of text on)
  let k = lines.length; while (k && lines[k - 1] === '') k--;
  const breaks = lines.length - (k || 1), body = lines.slice(0, k);
  const v = !k ? '' : head[0] === '>' ? foldLines(body) : body.join('\n');
  n.value = v + '\n'.repeat(head.includes('-') ? 0 : head.includes('+') ? breaks : k ? Math.min(1, breaks) : 0);
  n.range = [n.range[0], end, Math.max(end, n.range[2])];
  n.mended = true;
}
const lfForCR = (t) => (/\r(?!\n)/.test(t) ? t.replace(/\r(?!\n)/g, '\n') : t);
function yamlDocument0(Y, text, maxLen = Infinity, { pad: rootPad = 0, minSpan = DEFAULT_MIN_SPAN, fast = true, keepSegs = false, adopt = true, inner = false } = {}) {
  // (a lone CR ends a line in YAML, as the editor reads it; the library took it for text -- "a: 1" CR was "1\r", said valid.
  // One character for one: no offset moves)
  const hadCR = text.includes('\r'); text = lfForCR(text);
  // (fast 'only': null where yaml-fast.js declines -- refinePiece cuts finer)
  if (fast) { const f = fastYaml(text, maxLen, { pad: rootPad, minSpan }); if (f || fast === 'only') return f; }
  // (keepSourceTokens: an entry's indicator, for yamlEdit's entry boundaries)
  // (uniqueKeys: false -- the library checks each key against every one
  // before it, quadratic: duplicateKeys finds them in one pass, where the
  // library would)
  if (nestBound(text) > YAML_NEST) throw new Error(`YAML: nested too deeply to convert (deeper than ${YAML_NEST} levels)`);
  let docs = quiet(() => [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: false, keepSourceTokens: true, customTags: [FLOAT_TAG], prettyErrors: false })]);
  let dups = docs.map((d) => duplicateKeys(Y, d));
  // (the library's own check, where it orders them among other errors -- a
  // pass per key, quadratic: a small text only; a larger keeps the offsets
  // found in one pass, its problems in another order)
  if (dups.includes(null) && text.length <= EXACT_DUPS_MAX) {
    docs = quiet(() => [...Y.parseAllDocuments(text, { intAsBigInt: true, uniqueKeys: sameKey, keepSourceTokens: true, customTags: [FLOAT_TAG], prettyErrors: false })]);
    dups = docs.map(() => []);
  } else if (dups.includes(null)) dups = docs.map((d) => duplicateKeys(Y, d, true));
  mendBlocks(Y, docs, text);
  // (a problem's line and column: counted in the text -- the library's
  // LineCounter, counting the line breaks its lexer passes, misses one in
  // some recoveries from a parse error)
  let starts = null;
  const linePos = (offset) => {
    if (!starts) { starts = [0]; for (let x = text.indexOf('\n'); x >= 0; x = text.indexOf('\n', x + 1)) starts.push(x + 1); }
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= offset) lo = m; else hi = m - 1; }
    return { line: lo + 1, col: offset - starts[lo] + 1 };
  };
  const errors = [], reported = new Set();
  let mergeHinted = false, hinted11 = false, at11 = -1, binHinted = false;
  const report = (message, offset, severity = 'error') => {
    // (once at a place: a map's problem seen through 2,000 aliases was said 2,001 times)
    const said = offset + ' ' + message;
    if (reported.has(said)) return;
    reported.add(said);
    const p = linePos(offset);
    errors.push({ message, line: p.line, col: p.col, offset, severity });
  };
  // (a template's line of its own -- Helm's "{{- if .Values.on }}", "{{- end }}", Jinja's "{% if x %}" --: five problems each, of
  // keys over more than one line and flow map items, and none said what it is. One, at its start; -1: o is on no such line)
  let tplLine = -1, tplAt = -1;
  const templateLine = (o) => {
    const { line } = linePos(o); if (line === tplLine) return tplAt;
    tplLine = line; const from = starts[line - 1], to = line < starts.length ? starts[line] : text.length;
    // (Helm's own words with no space before them, "{{if .x}}", "{{end}}", and its "{{/* a note */}}", too: looksLikeYaml's helm takes them)
    return tplAt = to - from < 2000 && /^[ \t]*(?:\{\{(?:-?[ \t]|[.$]|\/\*|(?:if|else|end|range|with|include|template|define|block)\b(?![ \t]*[:,]))[^\n]*\}\}|\{%[^\n]*%\})[ \t\r]*\n?$/.test(text.slice(from, to)) ? from + /^[ \t]*/.exec(text.slice(from, to))[0].length : -1;
  };
  // (the library's message without its "at line L, column C": each problem
  // has its own line and column)
  const said = (m) => plainWords(m.split('\n')[0].replace(/:$/, '').replace(/ at line \d+, column \d+$/, ''));
  // (parse errors: the yaml library's recovery from one reads the text around
  // it, so a whole conversion with one keeps no segs -- or, keepSegs, keeps
  // them with parseEnd, where its last parse error is, which yamlEdit does not
  // take; a piece's are taken when they are all inside it: checkPiece)
  let parseErrors = 0, parseStart = Infinity, parseEnd = 0;
  // (the library out of stack inside the text: the rest is not in the tree, and only its "Maximum call stack" said so, last of
  // hundreds -- a log of "ERROR: disk: full" lines, each nested in the one before. Said first)
  let ranOut = -1;
  for (const d of docs) d.errors = d.errors.filter((e) => { if (e.code !== 'RESOURCE_EXHAUSTION' && !/call stack|too much recursion/i.test(e.message)) return true; if (ranOut < 0 || e.pos[0] < ranOut) ranOut = e.pos[0]; return false; });
  for (const [x, d] of docs.entries()) {
    // (an unclosed quote: the library says it where the text ends -- line 201 for
    // a quote opened on line 5, the lines between swallowed; said at the quote)
    const opened = new Map();
    if (d.errors.some((e) => e.code === 'MISSING_CHAR' && /quote/.test(e.message))) {
      Y.visit(d, { Scalar(k, s) { if ((s.type === 'QUOTE_DOUBLE' || s.type === 'QUOTE_SINGLE') && s.range) opened.set(s.range[1], s.range[0]); } });
    }
    // (a string whose last quote is an escaped one -- the library takes it as the string's close, with no problem: a: "x\" over
    // b: "y" was valid, a being x"; and 'it'' its two as one. Counted here)
    if (text.includes('\\"') || text.includes("''")) {
      Y.visit(d, { Scalar(k, s) {
        const dq = s.type === 'QUOTE_DOUBLE', c = dq ? 34 : 39; if ((!dq && s.type !== 'QUOTE_SINGLE') || !s.range) return;
        const [a, z] = s.range; if (text.charCodeAt(a) !== c || text.charCodeAt(z - 1) !== c || opened.has(z)) return;
        let b = 0;
        for (let i = z - 2; i > a && text.charCodeAt(i) === (dq ? 92 : 39); i--) b++;
        if (b % 2) { d.errors.push({ code: 'MISSING_CHAR', message: `Missing closing ${dq ? '"' : "'"}quote`, pos: [z, z] }); opened.set(z, a); }
      } });
    }
    const at = [...d.errors.map((e) => {
      const o = e.code === 'MISSING_CHAR' && /quote/.test(e.message) ? opened.get(e.pos[0]) : undefined;
      return o === undefined ? [e.pos[0], said(e.message)] : [o, said(e.message) + (linePos(o).line === linePos(e.pos[0]).line ? '' : `: this string runs on to line ${linePos(e.pos[0]).line}`), e.pos[0]];
    }), ...dups[x].map((o) => [o, 'Map keys must be unique'])];
    parseErrors += at.length;
    for (const [o, msg, o2 = o] of at) { const tl = templateLine(o); if (tl < 0) report(msg, o); else report(TEMPLATE_LINE, tl); parseStart = Math.min(parseStart, o); parseEnd = Math.max(parseEnd, o2 + 1); }
    for (const w of d.warnings) report(said(w.message), w.pos[0], 'warning');
  }
  // Characters YAML has no place for (it reads printable text only), and a
  // byte-order mark inside a document: the library takes them in, and the
  // document was called valid -- a BEL in a key, a BOM inside one. One
  // problem a line, with how many more it holds: a piece's and an edit's are
  // its lines' (a cap of 1000 a conversion gave 75,428 in pieces, 1000 whole)
  const bomOk = (i) => {
    // (a document's prefix: a BOM then comments, before ---, a directive, or
    // a bare document at the stream's start or after a "..." line)
    if (i > 0 && text.charCodeAt(i - 1) !== 10) return okBom === i - 1; // (BOM BOM: two prefixes, each a BOM -- allowed)
    return /^(?:---|\.\.\.)(?=[ \t\r\n]|$)|^%/.test(text.slice(i + 1, i + 5)) || inPrefix(text, i, inner);
  };
  let lineEnd = -1, more = 0, last = null, okBom = -2;
  // (grouped past 999 only: toLocaleString each line, 10 MB loaded in 21 s, not 11)
  const flush = () => { if (last && more) last.message += ` (and ${more < 1000 ? more : more.toLocaleString('en-US')} more on this line)`; more = 0; };
  for (let m; (m = NOT_PRINTABLE.exec(text));) {
    const i = m.index, c = text.charCodeAt(i), u = 'U+' + c.toString(16).toUpperCase().padStart(4, '0');
    if (c === 0xfeff && bomOk(i)) { okBom = i; continue; }
    if (i < lineEnd) { more++; continue; }
    flush();
    lineEnd = text.indexOf('\n', i);
    if (lineEnd < 0) lineEnd = text.length;
    const n0 = errors.length;
    if (c === 0xfeff) report(`a byte-order mark (${u}) is allowed only before a document — inside one, write it as "\\uFEFF" in a double-quoted string`, i);
    else if (c >= 0xd800 && c <= 0xdfff) report(`a lone surrogate (${u}) is not allowed in YAML`, i);
    else report(`the character ${u} is not allowed in YAML — in a double-quoted string, write it as "\\${c < 0x100 ? 'x' + c.toString(16).padStart(2, '0') : 'u' + c.toString(16).toUpperCase()}"`, i);
    last = errors.length > n0 ? errors[errors.length - 1] : null;
  }
  flush();
  NOT_PRINTABLE.lastIndex = 0;
  const out = [];
  let len = 0;
  const put = (s) => {
    len += s.length;
    if (len > maxLen) throw new Error(`YAML: as JSON, the document is too large — past the ${maxLen >= 1048576 ? Math.round(maxLen / 1048576) + ' MB' : maxLen.toLocaleString('en') + ' char'} limit${/(^|\n)[^#\n]*\*[A-Za-z0-9_-]/.test(text) ? ' (an alias expanding?)' : ''}`);
    out.push(s);
  };
  const S = [], E = [], K = [];
  const at = (s, e, k) => { S.push(s); E.push(e); K.push(k); };
  // For yamlEdit, "segs": the entries of the root and of every nested block
  // map or list spanning minSpan or more whose parent keeps its entries too
  // (a tree of them): per entry its line start, [start, end) of its JSON,
  // its first src index, its key, and the entry's value's segs if kept. A
  // collection keeps them when each entry starts its own line at one column,
  // nothing before it on that line; none does under an anchor. anchors: where
  // each anchored node and alias is (an edit there converts the whole text).
  const rootNode = docs.length === 1 ? docs[0].contents : null;
  const anchors = [];
  const scalar = (node) => {
    const v = node.value;
    if (typeof v === 'string') return JSON.stringify(v);
    // (written as JSON writes a number: as written -- -0, and 1e400 past a
    // double, which JSON holds as its text; .inf has no JSON form)
    const asJson = typeof node.source === 'string' && JSON_NUM.test(node.source);
    if (typeof v === 'bigint') return asJson ? node.source : String(v);
    if (typeof v === 'number') {
      if (!Number.isFinite(v) && asJson) return node.source;
      if (!Number.isFinite(v) && typeof node.source === 'string' && decimalJson(node.source)) return decimalJson(node.source); // (+1e400 as 1e400)
      if (!Number.isFinite(v)) { report(`${node.source ?? v} has no JSON form (null here)`, node.range[0]); return 'null'; }
      if (typeof node.source === 'string' && JSON_NUM.test(node.source)) return node.source;
      return (typeof node.source === 'string' && decimalJson(node.source)) || JSON.stringify(v); // (+1.5, -.0, a long decimal: exact)
    }
    if (v === null || v === undefined) return 'null';
    if (typeof v === 'boolean') return String(v);
    return JSON.stringify(objectText(node, v));
  };
  // A scalar whose value is an object, as text -- a value's or a key's: a 1.1
  // timestamp as written (its Date's string is the viewer's time zone's, a
  // day off in some); !!binary its bytes in base64, not a list
  const objectText = (node, v) => {
    if (v instanceof Date) return typeof node.source === 'string' ? node.source : Number.isNaN(+v) ? String(v) : v.toISOString();
    if (v instanceof Uint8Array) {
      let s = '';
      for (let i = 0; i < v.length; i += 0x8000) s += String.fromCharCode(...v.subarray(i, i + 0x8000));
      return btoa(s);
    }
    return String(v);
  };
  // An alias's node: the last one before it (in the library's visit order)
  // with its anchor -- the library's own rule, but every alias of a
  // document in one visit (its alias.resolve(doc) visits the document per
  // alias: quadratic, minutes on a CI file with an alias in every job)
  const targets = new Map();
  const resolve = (doc, a) => {
    let t = targets.get(doc);
    if (!t) {
      const last = new Map();
      t = new Map();
      Y.visit(doc, { Node: (_, n) => { if (Y.isAlias(n)) t.set(n, last.get(n.source)); if (n.anchor) last.set(n.anchor, n); } });
      targets.set(doc, t);
    }
    return t.get(a);
  };
  // (as yaml-fast.js says it: the first plain scalar a 1.1 reader reads otherwise, in a document read as 1.2)
  const hint11 = (doc, n) => {
    // (!!binary: its base64 text, as JSON has no bytes -- exported so, unsaid)
    if (n.tag === 'tag:yaml.org,2002:binary') binHinted = true;
    if ((at11 >= 0 && n.range && n.range[0] >= at11) || n.type !== 'PLAIN' || n.tag /* (!!str yes: a string to both) */ || !n.range || doc.directives?.yaml?.version === '1.1') return;
    const s = text.slice(n.range[0], n.range[1]).trimEnd(), d = s.includes('\n') ? null : differs11(s);
    if (d) { hinted11 = msg11(s, d); at11 = n.range[0]; } // (the first in the text: the fast path's)
  };
  const keyText = (doc, k) => {
    if (Y.isAlias(k)) k = resolve(doc, k);
    if (k == null) return 'null';
    if (!Y.isScalar(k)) {
      // ("path: {{ home }}/a", "name: {{ .Values.x }}": a map with a map for its key, to YAML -- said so, no one knew what to mend)
      const at = k.range ? k.range[0] : 0, tpl = at > 0 && text[at] === '{' && text[at - 1] === '{';
      const tl = k.range ? templateLine(at) : -1;
      if (tl >= 0) report(TEMPLATE_LINE, tl); else report(tpl ? 'a template’s {{ … }}, which YAML reads as a map: put the whole value in quotes ("{{ … }}") — a Helm or Jinja template is YAML only once it is rendered' : 'a map or list as a key has no JSON form (its text is the key here)', at);
      // (the library's own text for it, or -- when making that throws, as a
      // bad merge in it does -- its text in the YAML)
      try { return String(k); } catch {
        const first = k.items && k.items[0] && k.items[0].key && k.items[0].key.range;
        return k.range ? text.slice(Math.min(k.range[0], first ? first[0] : Infinity), k.range[1]).trim() : '';
      }
    }
    const v = k.value;
    // (a 1.1 merge key "<<" is a symbol: "<<", as in 1.2)
    return v === null || v === undefined ? 'null' : typeof v === 'symbol' ? (v.description ?? '') : typeof v === 'object' ? objectText(k, v) : typeof v === 'number' ? numberKey(k.source, v) : String(v); // (a number's digits kept when a double loses them)
  };
  // A map's entries with its 1.1 merges done, as the library's toJS does
  // them: "<<: *a" or "<<: [*a, *b]" brings each source map's entries (its
  // own merges done) the map has no key for -- an explicit key wins wherever
  // it is, kept at the place of the entry it overrides; among sources the
  // first. A brought entry: { key, value, via: the "<<"'s value }.
  const isMerge = (it) => Y.isScalar(it.key) && typeof it.key.value === 'symbol';
  // (a bound on the merging's work: a chain of maps each merging the one
  // before grows as its cube -- 3,000 took 78 s, the worker held; past it,
  // the merges left undone, said)
  const MERGE_WORK = 3e8; let mergeWork = 0, mergeCut = false;
  const mergedItems = (doc, items, active, fixed) => {
    const out = [], at = new Map();
    // (a map's own key wins over what its own merges brought, at any
    // depth: "mid: {<<: *b, x: 2}" merged elsewhere brings x 2, not b's 1 --
    // but not over what another source brought; among sources, the first.
    // up: the maps whose merges brought an entry, the map itself first)
    const TOP = {};
    const add = (pair, via, src, up) => {
      mergeWork += up ? up.length : 1;
      const kt = keyText(doc, pair.key);
      const j = at.get(kt);
      const entry = via ? { key: pair.key, value: pair.value, via, src, up } : pair;
      const owner = src || TOP;
      if (j !== undefined && (via || out[j].via)) { const was = out[j]; if (was.up && was.up.includes(owner) && was.src !== owner) out[j] = entry; return; } // (in the overridden entry's place)
      if (j === undefined) at.set(kt, out.length);
      out.push(entry); // (explicit twice: both, a duplicate key)
    };
    const seen = new Set(active);
    const inSeq = new Set();
    const sources = (v) => {
      const pos = v && v.range ? v.range[0] : 0;
      if (Y.isAlias(v)) {
        if (!fixed) anchors.push(pos);
        v = resolve(doc, v);
        // (a map merging one it is inside, "&a k: {<<: *a}": brought again
        // and again, it ran to the size limit -- as any recursive alias)
        if (v && active.has(v)) { report('a recursive alias has no JSON form (merged as nothing here)', pos); return []; }
      }
      if (Y.isMap(v)) return [v];
      if (Y.isSeq(v)) {
        // ("<<: &a [*a]": a list holding itself -- it recursed to the depth
        // limit, and the whole document was refused)
        if (inSeq.has(v)) { report('a recursive alias has no JSON form (merged as nothing here)', pos); return []; }
        inSeq.add(v);
        try { return v.items.flatMap((x) => (Y.isAlias(x) || Y.isMap(x) ? sources(x) : (report('a merge source that is no map (ignored here)', x && x.range ? x.range[0] : pos), []))); } finally { inSeq.delete(v); }
      }
      // ("<<: 5" -- the library refuses it; dropped silently, the document read otherwise)
      if (v != null) report('a merge source that is no map (ignored here)', pos);
      return [];
    };
    const expand = (m, via, up) => {
      if (seen.has(m)) return; // (a map merged into itself)
      if (mergeWork > MERGE_WORK) { if (!mergeCut) { mergeCut = true; report('merges too many to expand here (a long chain of maps merging each other): the rest left out', m.range ? m.range[0] : 0); } return; }
      seen.add(m);
      const mine = [m, ...up];
      for (const p of m.items) { if (isMerge(p)) for (const src of sources(p.value)) expand(src, via, mine); else add(p, via, m, mine); }
      seen.delete(m);
    };
    for (const it of items) { if (isMerge(it)) for (const src of sources(it.value)) expand(src, it.value, [TOP]); else add(it, null, null, null); }
    return out;
  };
  // where a block collection's entry starts: its "-" or "?" indicator, else
  // its key (the syntax tree's tokens: a value may start lines below its "-")
  const entryAt = (cst, i) => {
    const it = cst && cst.items && cst.items[i];
    if (!it) return -1;
    const ind = it.start.find((t) => t.type === 'seq-item-ind' || t.type === 'explicit-key-ind');
    return ind ? ind.offset : it.key ? it.key.offset : -1;
  };
  // node's value at [s, e) (fixed: inside an alias, every value is the
  // alias); for a block map or list, its segs or null. A block collection's
  // range is from its first entry to its last value's end (the yaml library's
  // own end varies with what follows it: one rule, whatever is converted).
  const emit = (doc, node, pad, active, s, e, k, fixed) => {
    if (!fixed && node && (node.anchor || Y.isAlias(node))) anchors.push(node.range ? node.range[0] : s);
    if (Y.isAlias(node)) {
      const target = resolve(doc, node);
      if (!target || active.has(target)) {
        report(target ? 'a recursive alias has no JSON form (null here)' : `an alias to no anchor (null here)`, node.range[0]);
        at(s, e, k); put('null'); return null;
      }
      active.add(target);
      emit(doc, target, pad, active, s, e, k, true);
      active.delete(target);
      return null;
    }
    const idx = S.length;
    at(s, e, k);
    if (node == null) { put('null'); return null; }
    if (Y.isScalar(node)) { hint11(doc, node); put(scalar(node)); return null; }
    const inner = pad + '  ';
    const where = (n) => (fixed || !n || !n.range ? [s, e] : [n.range[0], n.range[1]]);
    const isMap = Y.isMap(node), isSeq = Y.isSeq(node);
    if (!isMap && !isSeq && !Y.isPair(node)) {
      report('a node JSON cannot hold (null here)', node.range ? node.range[0] : s);
      put('null');
      return null;
    }
    let items = Y.isPair(node) ? [node] : node.items; // (a pair in a flow list: a one-key map)
    // (a 1.1 merge "<<: *base": the entries it brings, where it is)
    const merging = isMap && items.some(isMerge);
    // ("<<: *base" in YAML 1.2 is a key named "<<" -- most tools merge it, so said how to: it was a "<<" member, silently)
    // (a plain "<<" only: a quoted one merges in neither version -- and a
    // plain one in a 1.1 document is merging already. The text's "%YAML 1.1"
    // was looked for: another document's, or one in a string, kept it unsaid)
    // (a map, or a list holding maps, merges in 1.1 too: "<<: {k: 1}" went out as a "<<" member, unsaid)
    if (isMap && !merging && !mergeHinted) { const it = items.find((x) => Y.isScalar(x.key) && x.key.type === 'PLAIN' && x.key.value === '<<' && (Y.isAlias(x.value) || Y.isMap(x.value) || (Y.isSeq(x.value) && x.value.items.length && x.value.items.every((y) => Y.isAlias(y) || Y.isMap(y))))); if (it) { mergeHinted = true; report('"<<" is a plain key in YAML 1.2 — to merge, as YAML 1.1 tools do, begin the text with the lines "%YAML 1.1" and "---" (1.1 also reads plain y, n, yes, no, on and off as true or false)', it.key.range ? it.key.range[0] : s, 'warning'); } }
    if (merging) items = mergedItems(doc, items, active, fixed);
    const block = !fixed && !merging && !node.flow && (isMap || isSeq) && items.length > 0;
    if (!items.length) { put(isSeq ? '[]' : '{}'); return null; }
    // (the entries kept: while every one qualifies)
    let keep = block && !node.anchor;
    const n = items.length, ls = keep ? new Int32Array(n) : null, js = keep ? new Int32Array(n) : null, je = keep ? new Int32Array(n) : null, sa = keep ? new Int32Array(n) : null;
    const keys = keep && isMap ? new Array(n) : null, keyCount = keep && isMap ? new Map() : null, kids = keep ? new Array(n).fill(null) : null;
    // (prevEnd: where the last entry's value ends -- its src end, one rule
    // wherever it is converted: past the next entry's line start, an unclosed
    // flow or quote recovered, the entries are not separate)
    let col = -1, first = -1, lastVal = -1, prevEnd = -1;
    // (two keys YAML tells apart -- 1 and "1", ~ and "null" -- one name in
    // JSON: a problem, as a repeated key is; the same key twice is that one)
    const names = isMap && !fixed ? new Map() : null;
    put(isSeq ? '[\n' : '{\n');
    items.forEach((it, i) => {
      const j0 = len, s0 = S.length;
      let kid, kt = null;
      if (isSeq) {
        put(inner);
        const [vs, ve] = where(it);
        kid = emit(doc, it, inner, active, vs, ve, -1, fixed);
      } else {
        kt = keyText(doc, it.key);
        if (names && !it.via) {
          const was = names.get(kt), kv = Y.isScalar(it.key) ? it.key.value : it.key;
          if (was === undefined) names.set(kt, kv);
          else if (was !== kv && !(Y.isScalar(it.key) && was === it.key.value)) report(`key ${JSON.stringify(kt)} twice in JSON: an earlier key reads as the same name`, it.key && it.key.range ? it.key.range[0] : s, 'warning');
        }
        if (Y.isAlias(it.key) && !resolve(doc, it.key)) report('an alias to no anchor (null here)', it.key.range ? it.key.range[0] : s); // (as a value's: the key was "null", the text "valid")
        if (!fixed && it.key && (it.key.anchor || Y.isAlias(it.key))) anchors.push(it.key.range ? it.key.range[0] : s);
        put(inner + JSON.stringify(kt) + ': ');
        if (it.via) {
          // (merged: at the "<<"'s value, as an alias's values are at the alias)
          const [vs, ve] = fixed || !it.via.range ? [s, e] : [it.via.range[0], it.via.range[1]];
          // (its source map is on the way, as an alias's target: one merged again under it is recursive)
          const had = active.has(it.src); active.add(it.src);
          kid = emit(doc, it.value, inner, active, vs, ve, fixed ? k : vs, true);
          if (!had) active.delete(it.src);
        } else {
          const kr = it.key && it.key.range;
          let [vs, ve] = where(it.value);
          // (no value -- `key:` -- is null, at its key)
          if (!fixed && kr && (!it.value || vs === ve)) [vs, ve] = [kr[0], kr[1]];
          kid = emit(doc, it.value, inner, active, vs, ve, fixed ? k : kr ? kr[0] : vs, fixed);
        }
      }
      lastVal = s0;
      if (block) {
        const at0 = entryAt(node.srcToken, i);
        if (i === 0) first = at0;
        if (keep) {
          const l = at0 < 0 ? -1 : text.lastIndexOf('\n', at0 - 1) + 1;
          if (at0 < 0 || (i && (l <= ls[i - 1] || prevEnd > l)) || !/^[ ]*$/.test(text.slice(l, at0)) || (col >= 0 && at0 - l !== col)) keep = false;
          else if (keys && keyCount.has(kt)) keep = false;
          else {
            col = at0 - l; ls[i] = l; js[i] = j0; je[i] = len; sa[i] = s0; kids[i] = kid;
            if (keys) { keys[i] = kt; keyCount.set(kt, 1); }
          }
        }
      }
      prevEnd = E[s0];
      put(i < n - 1 ? ',\n' : '\n');
    });
    put(pad + (isSeq ? ']' : '}'));
    if (block) {
      if (first >= 0) S[idx] = first;
      E[idx] = E[lastVal];
    }
    if (!keep || !(node === rootNode || E[idx] - S[idx] >= minSpan)) return null;
    return { kind: isMap ? 'map' : 'seq', col, pad: pad.length, idx, tEnd: S.length, ls, js, je, sa, keys, keyCount, kids };
  };
  const docRange = (d) => (d.contents && d.contents.range ? [d.contents.range[0], d.contents.range[1]] : [d.range[0], d.range[0]]);
  let rootSegs = null;
  if (docs.length === 0) { at(0, 0, -1); put('null'); }
  else if (docs.length === 1) { const [s, e] = docRange(docs[0]); rootSegs = emit(docs[0], docs[0].contents, ' '.repeat(rootPad), new Set(), s, e, -1, false); }
  else {
    at(0, text.length, -1);
    put('[\n');
    docs.forEach((d, i) => { put('  '); const [s, e] = docRange(d); emit(d, d.contents, '  ', new Set(), s, e, -1, false); put(i < docs.length - 1 ? ',\n' : '\n'); });
    put(']');
  }
  put('\n');
  errors.sort((a, b) => a.offset - b.offset);
  if (ranOut >= 0) { const p = linePos(ranOut); errors.unshift({ message: 'nested too deeply to read on from here: what is below is not in the tree', line: p.line, col: p.col, offset: ranOut, severity: 'error', first: true }); }
  // (kept with warnings and values JSON cannot hold -- each one at one node)
  let segs = rootSegs && (!parseErrors || keepSegs || adopt) ? { root: rootSegs, anchors: Int32Array.from(new Set(anchors)).sort(), minSpan } : null;
  const json = out.join('');
  // (a parse error: segs kept, its span marked, when the root entries holding
  // it convert alone as they do here -- adoptErrors -- else only for keepSegs,
  // marked parseEnd)
  if (segs && parseErrors) {
    const span = adopt && docs.length === 1 ? adoptErrors(Y, text, json, errors, segs, parseStart, parseEnd, maxLen) : null;
    if (span) segs.errorSpan = span; else if (keepSegs) segs.parseEnd = parseEnd; else segs = null;
  }
  // (a text with \r: no segs, as yaml-fast.js keeps none for one -- edits are
  // the editor's, which holds \n line ends only)
  // (nor one the library ran out of stack in: an edit's problems are put together by place, and that one is first)
  if (segs && (hadCR || ranOut >= 0)) segs = null;
  // (said with an export: a value as YAML 1.1 tools read it otherwise, a !!binary kept as text)
  return { text: json, src: { start: Int32Array.from(S), end: Int32Array.from(E), key: Int32Array.from(K) }, errors, documents: docs.length, segs, y11: hinted11 || null, y11at: hinted11 ? at11 : -1, binary: binHinted };
}

// (yamlEdit's probe entry's key)
const PROBE = '__json_place_probe__';
// (yamlEdit's moves of a kept collection and all kept below it: text offsets,
// JSON offsets and src indices, each by its own amount)
function moveSegs(g, dt, dj, ds) {
  if (!g) return;
  for (let m = 0; m < g.ls.length; m++) { g.ls[m] += dt; g.js[m] += dj; g.je[m] += dj; g.sa[m] += ds; moveSegs(g.kids[m], dt, dj, ds); }
  g.idx += ds; g.tEnd += ds;
}
const firstAtLeast = (a, v) => { let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < v) lo = m + 1; else hi = m; } return lo; };
const countLines = (t, a0, a1) => { let c = 0; for (let x = t.indexOf('\n', a0); x >= 0 && x < a1; x = t.indexOf('\n', x + 1)) c++; return c; };

// The kept collection and its entries [i, j] that [from, to) of a text
// falls in, going down from the root to the smallest one whose one entry
// holds it (an edit ending AT an entry's start touches it too: a deleted line
// break joins it to the line before; and one starting AT an entry's start
// touches the entry before: lines typed there may be that one's -- its block
// scalar's, its plain scalar's); regionEnd: where its last entry's text
// ends. null: before the root's first entry.
// (exact: no widening -- yamlLocate's placeholder starts an entry line,
// which ends any scalar above it)
function locate(G, textLen, from, to, exact = false) {
  if (!G || from < G.root.ls[0]) return null;
  const hiOff = Math.max(from, to);
  const find = (g, off) => { let lo = 0, hi = g.ls.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.ls[m] <= off) lo = m; else hi = m - 1; } return lo; };
  let C = G.root, regionEnd = textLen, i, j;
  const chain = [];
  for (;;) {
    i = find(C, from); j = find(C, hiOff);
    // (an edit up to the entry's column -- its indent -- may join its line to
    // the entry before: a blank line ends a keep-chomp block scalar "|+")
    if (!exact && i > 0 && from <= C.ls[i] + C.col) i--;
    const D = i === j ? C.kids[i] : null;
    if (!D || from < D.ls[0] || (!exact && from === D.ls[0])) break;
    chain.push([C, i]);
    if (i + 1 < C.ls.length) regionEnd = C.ls[i + 1];
    C = D;
  }
  return { C, chain, i, j, regionEnd, oldEnd: j + 1 < C.ls.length ? C.ls[j + 1] : regionEnd };
}

// A piece of the new text -- whole entries of C at [base, end) -- converted
// alone, as a document of C's kind at its column and JSON indent. When text
// follows, with a probe entry after it -- one more sibling at its column --
// which must read as its own entry: the entries close where they end (an
// unclosed quote the yaml library takes without a parse error would swallow
// it, as it would the text after).
const probeFor = (C, end, textLen) => (end < textLen ? ' '.repeat(C.col) + (C.kind === 'map' ? `${PROBE}: 0\n` : '- 0\n') : '');
// sub (the piece's conversion) -> its entry count, or -1 when it is not C's
// entries: a parse error past the piece, an anchor or alias, another kind or
// column, the probe not its own entry, none at all. (A parse error in the
// piece with the probe its own entry after it: the library's recovery ended
// in it -- its next line read at C's column as a line of a document's. One
// at the piece's end, the text's: it would be the next entry's start once
// text follows.)
function checkPiece(sub, C, pieceLen, probe) {
  const SG = sub.segs, sg = SG && SG.root;
  if (!sg || SG.parseEnd > pieceLen || SG.errorSpan || SG.anchors.length || sub.documents !== 1 || sg.kind !== C.kind || sg.col !== C.col) return -1;
  const k = sg.ls.length - (probe ? 1 : 0);
  if (k < 1 || (probe && (sg.ls[k] !== pieceLen || (sg.keys && sg.keys[k] !== PROBE)))) return -1;
  return k;
}
// (why: told .parse when its conversion had a parse error)
function convertPiece(Y, text, base, end, C, minSpan, maxLen, errorsOk = false, fast = true, why = null, inner = false) {
  const piece = text.slice(base, end);
  // (a document marker or directive in it splits or changes the whole text)
  if (/^(?:---|\.\.\.)(?:[ \t\r\n]|$)|^%/m.test(piece)) return null;
  // (ending in a line of spaces, text after it: where a block scalar before
  // it ends -- its range -- is read from the line after, which the probe is
  // not)
  if (end < text.length && /(?:^|\n)[ \t]+\n$/.test(piece)) return null;
  const probe = probeFor(C, end, text.length);
  const opts = { pad: C.pad, minSpan, keepSegs: true, adopt: false, fast, inner: piece.includes('\ufeff') ? !inPrefix(text, base, inner) : true }; // (inner: its start in a document -- a BOM there is inside; after comments only, at the stream's start, it is not. Asked only with a BOM in it: the walk over 2 MB of comments before was each keystroke's)
  const sub = yamlDocument(Y, piece + probe, maxLen, opts);
  if (why && sub && (!sub.segs || sub.segs.parseEnd)) why.parse = true;
  const k = sub ? checkPiece(sub, C, piece.length, probe) : -1;
  if (k < 0) return null;
  return !sub.segs.parseEnd || (errorsOk && recoversAlone(Y, sub, k, piece, probe, C, maxLen, opts)) ? { sub, k, base, end } : null;
}
// A whole conversion's parse errors (offsets [p0, p1)), in the root entries
// holding them all -> their span, when those entries converted alone
// (convertPiece, as an edit's) give its JSON and problems there; else null
function adoptErrors(Y, text, json, errors, G, p0, p1, maxLen) {
  const C = G.root, n = C.ls.length;
  if (p0 < C.ls[0] || directed(text, G)) return null;
  const find = (off) => { let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (C.ls[m] <= off) lo = m; else hi = m - 1; } return lo; };
  const i = find(p0), j = find(p1 - 1), base = C.ls[i], end = j + 1 < n ? C.ls[j + 1] : text.length;
  if (end < text.length && text.charCodeAt(end - 1) !== 10) return null;
  const an = firstAtLeast(G.anchors, base);
  if (an < G.anchors.length && G.anchors[an] < end) return null;
  const p = convertPiece(Y, text, base, end, C, G.minSpan, maxLen, true);
  if (!p || p.k !== j - i + 1) return null;
  const sg = p.sub.segs.root;
  if (p.sub.text.slice(sg.js[0], sg.je[p.k - 1]) !== json.slice(C.js[i], C.je[j])) return null;
  const said = (es, d, lim) => JSON.stringify(es.filter((e) => e.offset - d >= 0 && e.offset - d < lim).map((e) => [e.offset - d, e.col, e.message, e.severity]));
  return said(errors, base, end - base) === said(p.sub.errors, 0, end - base) ? [base, end] : null;
}
// A parse error in a piece: the library's recovery from one reads the text
// around it, so the piece holds no line left of C's column, nor one at it but
// an entry line of C's kind or a comment (one ends C, and more, in the whole
// text), and converted after one more entry -- a sibling
// before it, as the text has unless it is C's first -- its entries' JSON and
// its problems are the same: the recovery ended in it
function recoversAlone(Y, sub, k, piece, probe, C, maxLen, opts) {
  for (let x = 0; x < piece.length;) {
    let y = x;
    while (y < piece.length && piece.charCodeAt(y) === 32) y++;
    const nl = piece.indexOf('\n', y), e = nl < 0 ? piece.length : nl;
    if (e > y && !/^[ \t\r]*$/.test(piece.slice(y, e))) {
      if (y - x < C.col) return false;
      if (y - x === C.col && piece.charCodeAt(y) !== 35) {
        ENTRY_LINE.lastIndex = y;
        const m = ENTRY_LINE.exec(piece);
        if (!m || !!m[1] !== (C.kind === 'seq')) return false;
      }
    }
    x = e + 1;
  }
  const pre = ' '.repeat(C.col) + (C.kind === 'map' ? `${PROBE}0: 0\n` : '- 0\n');
  const chk = yamlDocument(Y, pre + piece + probe, maxLen, opts);
  const sg = chk.segs && chk.segs.root, sg0 = sub.segs.root;
  if (!sg || sg.kind !== C.kind || sg.col !== C.col || sg.ls.length !== sg0.ls.length + 1 || sg.ls[1] !== pre.length) return false;
  if (chk.text.slice(sg.js[1], sg.je[k]) !== sub.text.slice(sg0.js[0], sg0.je[k - 1])) return false;
  const inPiece = (o) => o >= 0 && (o < piece.length || !probe);
  const said = (es, d) => JSON.stringify(es.map((e) => [e.offset - d, e.col, e.message, e.severity]).filter((e) => inPiece(e[0])));
  return chk.errors.every((e) => inPiece(e.offset - pre.length)) && said(chk.errors, pre.length) === said(sub.errors, 0);
}

// Pieces, each { sub, k, base, end }, side by side in the new text from the
// first's base -> one run of entries: its JSON (the entries' pieces joined
// as a whole conversion writes them), its entries and values, offsets from
// the first base, JSON offsets in the run, src indices from 0.
function joinPieces(text, pieces) {
  const base0 = pieces[0].base;
  let n = 0, T = 0;
  for (const p of pieces) { n += p.k; const sg = p.sub.segs.root; T += (p.k < sg.ls.length ? sg.sa[p.k] : p.sub.src.start.length) - sg.sa[0]; }
  const ls = new Int32Array(n), js = new Int32Array(n), je = new Int32Array(n), sa = new Int32Array(n), kids = new Array(n);
  const S = new Int32Array(T), E = new Int32Array(T), K = new Int32Array(T);
  const keys = pieces[0].sub.segs.root.keys ? [] : null, frags = [], errors = [];
  let m = 0, y = 0, jOff = 0, line = 0;
  for (let q = 0; q < pieces.length; q++) {
    const { sub, k, base, end } = pieces[q], sg = sub.segs.root, src = sub.src;
    const off = base - base0, sa0 = sg.sa[0], subT = k < sg.ls.length ? sg.sa[k] : src.start.length;
    const frag = sub.text.slice(sg.js[0], sg.je[k - 1]);
    if (q) jOff += 2; // (',\n' between two entries)
    const jd = jOff - sg.js[0], sd = y - sa0;
    for (let x = 0; x < k; x++, m++) {
      ls[m] = sg.ls[x] + off; js[m] = sg.js[x] + jd; je[m] = sg.je[x] + jd; sa[m] = sg.sa[x] + sd;
      kids[m] = sg.kids[x]; moveSegs(sg.kids[x], off, jd, sd);
      if (keys) keys.push(sg.keys[x]);
    }
    for (let x = sa0; x < subT; x++, y++) { S[y] = src.start[x] + off; E[y] = src.end[x] + off; K[y] = src.key[x] < 0 ? -1 : src.key[x] + off; }
    // (not the probe's; at the text's end, no probe: one at the end too)
    for (const e of sub.errors) if (e.offset < end - base || end === text.length) errors.push({ ...e, offset: e.offset + off, line: e.line + line });
    frags.push(frag); jOff += frag.length;
    line += countLines(text, base, end);
  }
  return { base: base0, end: pieces[pieces.length - 1].end, frag: frags.join(',\n'), n, ls, js, je, sa, kids, keys, S, E, K, start0: pieces[0].sub.src.start[0], errors };
}

// The entries [i, j] of loc.C in prev replaced by a run (joinPieces) in the
// new text: JSON text, src, segs (prev's, updated in place) and problems as a
// whole conversion of the new text has them. null: a key the run repeats,
// in itself or outside the replaced entries.
function splice(prev, prevText, text, loc, run, maxLen) {
  const G = prev.segs, { C, chain, i, j, oldEnd } = loc, n = C.ls.length;
  const { base, end, n: k } = run, delta = text.length - prevText.length;
  if (C.keys) {
    const leaving = new Map(), seen = new Set();
    for (let m = i; m <= j; m++) leaving.set(C.keys[m], (leaving.get(C.keys[m]) || 0) + 1);
    for (const key of run.keys) {
      if (seen.has(key) || (C.keyCount.get(key) || 0) - (leaving.get(key) || 0) > 0) return null;
      seen.add(key);
    }
  }
  // the JSON: the replaced entries' piece replaced by the run's
  const o0 = C.js[i], o1 = C.je[j], frag = run.frag;
  const json = prev.text.slice(0, o0) + frag + prev.text.slice(o1);
  if (json.length > maxLen) throw new Error(`YAML: the JSON it makes is past the ${maxLen / 1048576} MB limit — JSON is larger (quotes, brackets); open part of it`);
  const jd = frag.length - (o1 - o0);
  // where the JSON changed, narrowed to what differs: the compact tree can
  // splice just that (editCompact)
  let pre = 0, suf = 0;
  const fl = frag.length, ol = o1 - o0;
  while (pre < fl && pre < ol && frag.charCodeAt(pre) === prev.text.charCodeAt(o0 + pre)) pre++;
  while (suf < fl - pre && suf < ol - pre && frag.charCodeAt(fl - 1 - suf) === prev.text.charCodeAt(o1 - 1 - suf)) suf++;
  // the positions: the run's (moved to where it is), the rest's after it
  // moved by the edit's length change
  const P = prev.src, T = P.start.length, RT = run.S.length;
  const a = C.sa[i], b = j + 1 < n ? C.sa[j + 1] : C.tEnd;
  const sd = RT - (b - a), T2 = T + sd;
  const S = new Int32Array(T2), E = new Int32Array(T2), K = new Int32Array(T2);
  S.set(P.start.subarray(0, a)); E.set(P.end.subarray(0, a)); K.set(P.key.subarray(0, a));
  for (let x = 0, y = a; x < RT; x++, y++) { S[y] = run.S[x] + base; E[y] = run.E[x] + base; K[y] = run.K[x] < 0 ? -1 : run.K[x] + base; }
  for (let x = b, y = a + RT; x < T; x++, y++) {
    S[y] = P.start[x] + delta; E[y] = P.end[x] + delta;
    K[y] = P.key[x] < 0 ? -1 : P.key[x] + delta;
  }
  // the collection's entries: the replaced ones by the run's, the rest (and
  // all kept below them) moved
  const n2 = n - (j - i + 1) + k;
  const ls = new Int32Array(n2), js = new Int32Array(n2), je = new Int32Array(n2), sa = new Int32Array(n2), kids = new Array(n2);
  ls.set(C.ls.subarray(0, i)); js.set(C.js.subarray(0, i)); je.set(C.je.subarray(0, i)); sa.set(C.sa.subarray(0, i));
  for (let m = 0; m < i; m++) kids[m] = C.kids[m];
  for (let m = 0; m < k; m++) {
    ls[i + m] = run.ls[m] + base; js[i + m] = run.js[m] + o0; je[i + m] = run.je[m] + o0; sa[i + m] = run.sa[m] + a;
    kids[i + m] = run.kids[m]; moveSegs(run.kids[m], base, o0, a);
  }
  for (let m = j + 1, y = i + k; m < n; m++, y++) {
    ls[y] = C.ls[m] + delta; js[y] = C.js[m] + jd; je[y] = C.je[m] + jd; sa[y] = C.sa[m] + sd;
    kids[y] = C.kids[m]; moveSegs(C.kids[m], delta, jd, sd);
  }
  if (C.keys) {
    const keyCount = C.keyCount;
    for (let m = i; m <= j; m++) { const c = keyCount.get(C.keys[m]) - 1; if (c) keyCount.set(C.keys[m], c); else keyCount.delete(C.keys[m]); }
    for (const key of run.keys) keyCount.set(key, 1);
    C.keys = C.keys.slice(0, i).concat(run.keys, C.keys.slice(j + 1));
  }
  Object.assign(C, { ls, js, je, sa, kids, tEnd: C.tEnd + sd });
  // (its range: from its first entry to its last value's end)
  if (i === 0) S[C.idx] = run.start0 + base;
  E[C.idx] = E[sa[n2 - 1]];
  // the collections around it: the entries after the replaced one moved, its
  // JSON end moved, their ends again
  for (let c = chain.length - 1; c >= 0; c--) {
    const [A, m] = chain[c];
    A.je[m] += jd;
    for (let x = m + 1; x < A.ls.length; x++) { A.ls[x] += delta; A.js[x] += jd; A.je[x] += jd; A.sa[x] += sd; moveSegs(A.kids[x], delta, jd, sd); }
    A.tEnd += sd;
    E[A.idx] = E[A.sa[A.sa.length - 1]];
  }
  for (let x = firstAtLeast(G.anchors, oldEnd); x < G.anchors.length; x++) G.anchors[x] += delta;
  // the problems (warnings, values JSON cannot hold, parse errors inside
  // entries): the replaced entries' by the run's, those after moved by the
  // edit's length and lines
  const pe = prev.errors;
  let errors = pe;
  if (pe.length || run.errors.length) {
    let e0 = 0, e1;
    while (e0 < pe.length && pe[e0].offset < base) e0++;
    // (the replaced entries' to the text's end: one at the end is theirs too)
    const tail = oldEnd === prevText.length;
    for (e1 = e0; e1 < pe.length && (pe[e1].offset < oldEnd || tail); e1++);
    const baseLine = run.errors.length ? countLines(text, 0, base) : 0;
    const dl = e1 < pe.length ? countLines(text, base, end) - countLines(prevText, base, oldEnd) : 0;
    errors = pe.slice(0, e0).concat(
      run.errors.map((x) => ({ ...x, offset: x.offset + base, line: x.line + baseLine })),
      pe.slice(e1).map((x) => ({ ...x, offset: x.offset + delta, line: x.line + dl })));
  }
  return { text: json, jsonEdit: [o0 + pre, o1 - suf], src: { start: S, end: E, key: K }, errors, documents: 1, segs: G };
}

// An edit to a YAML document, converted where it landed: prev is the last
// conversion (yamlDocument's or this function's answer) of the text before
// the edit, and [from, to) the edit's span in that text. The edit goes down
// prev.segs to the smallest kept block map or list whose one entry holds it;
// only the entries it touches there are converted -- their new text alone
// (convertPiece) -- and spliced into the JSON text and the positions, the
// rest moved. The answer is yamlDocument's for the new text, exactly
// (tests/yaml.test.mjs checks it against a full conversion), plus jsonEdit:
// where its JSON differs from prev's ([from, to) in prev.text). prev.segs is
// updated in place: the answer replaces prev. null: the edit needs a full
// conversion -- it touched the text before the first entry, or an anchor or
// alias, or prev is a whole conversion with a parse error (its segs, kept,
// have parseEnd); the new entries have a parse error past them, or an anchor
// or alias, a document marker, a key repeated outside them, another kind or
// column, or none at all. (A parse error the new entries hold stays in the
// answer, its segs kept: typing a quote does not convert the whole text --
// when they are the root's: the library's recovery reaches the collections
// around them. segs.errorSpan: where those entries are; while it is there, an
// edit converts where it landed only when its entries hold it all -- the
// recovery read them all, its error may be in another of them than its cause
// -- or none of it, and no parse error of their own: that recovery was
// checked with any entry around it.)
export function yamlEdit(Y, prev, prevText, text, from, to, maxLen = Infinity) {
  // (a \r typed: the text's conversion keeps no segs -- yamlDocument)
  const typed = text.slice(from, to + text.length - prevText.length);
  const G = prev.segs, loc = !G || G.parseEnd || typed.includes('\r') || directed(prevText, G) ? null : locate(G, prevText.length, from, to);
  if (!loc) return null;
  const y = editAt(Y, prev, prevText, text, loc, maxLen);
  if (y !== 'up') return y;
  // (in a nested collection, a parse error there or a kept one's span in
  // part: the root entry holding it, converted as the root's -- the library
  // reads it twice, recoversAlone: when it is at most a quarter of the text,
  // else the whole text is less)
  const R = G.root, m = loc.chain[0][1], oldEnd = m + 1 < R.ls.length ? R.ls[m + 1] : prevText.length;
  if ((oldEnd - R.ls[m]) * 4 > prevText.length) return null;
  return editAt(Y, prev, prevText, text, { C: R, chain: [], i: m, j: m, regionEnd: prevText.length, oldEnd }, maxLen) || null;
}
// (a directive before the root's entries -- %YAML 1.1 changes what a scalar
// is: a piece converted alone would not have it)
const directed = (text, G) => /^%/m.test(text.slice(0, G.root.ls[0]));
// loc's entries converted and spliced -> the answer, null, or 'up': nested,
// and the root entry holding it may convert where this did not
function editAt(Y, prev, prevText, text, loc, maxLen) {
  const G = prev.segs, nested = loc.chain.length > 0;
  const sp = G.errorSpan, b0 = loc.C.ls[loc.i];
  const covers = !sp || (b0 <= sp[0] && loc.oldEnd >= sp[1]), clear = sp && (loc.oldEnd <= sp[0] || b0 >= sp[1]);
  if (!covers && !clear) return nested ? 'up' : null;
  const delta = text.length - prevText.length, base = loc.C.ls[loc.i], end = loc.oldEnd + delta;
  // (the converted piece must end at a line start: the next entry's line whole)
  if (end < text.length && text.charCodeAt(end - 1) !== 10) return null;
  const an = firstAtLeast(G.anchors, base);
  if (an < G.anchors.length && G.anchors[an] < loc.oldEnd) return null;
  const why = {};
  const piece = convertPiece(Y, text, base, end, loc.C, G.minSpan, maxLen, covers && !nested, true, why);
  if (!piece) return nested && why.parse ? 'up' : null;
  const y = splice(prev, prevText, text, loc, joinPieces(text, [piece]), maxLen);
  if (y && covers) { if (piece.sub.segs.parseEnd) G.errorSpan = [base, end]; else delete G.errorSpan; }
  else if (y && loc.oldEnd <= sp[0]) G.errorSpan = [sp[0] + delta, sp[1] + delta];
  return y;
}

// A large YAML document converted in pieces side by side (the worker hands
// them to helper workers): yamlSplit finds one block collection holding most
// of the text -- the root's entries at column 0, or a nested one's at a
// deeper column -- and cuts its entries into up to `parts` runs, each
// starting an entry line; the outer text is the document with that region
// one placeholder entry. yamlLocate finds the placeholder in the outer text's
// conversion (minSpan 0: every collection keeps its entries); the pieces are
// converted (pieceJob says how), and yamlJoin puts them in where it was --
// an edit replacing the placeholder, as yamlEdit makes one. The answer is
// yamlDocument's for the text, exactly; null wherever a piece or the outer
// text is not what the split took it for (the caller converts the whole
// text). Lines that look like entries, by indent and a "- " or "key:" start:
const ENTRY_LINE = /(?:(-)(?=[ \t\r\n]|$)|[^\s#'"[\]{},&*!|>%@`?:-][^\n]*?:(?=[ \t\r\n]|$))/y;
const SPLIT_COLS = [0, 2, 4, 6];
// (where a node starts: after its indentation, "- ", "? ", ": ", or a flow [ { , -- not
// "make a && make b", "&amp;" or "2 *3" in a plain scalar, which cost the split)
// Whether line start i of text is in a document prefix: only blank and comment
// lines before it, back to the stream's start (a piece's: as inner says) or a
// "..." line -- where a BOM may stand
function inPrefix(text, i, inner = false) {
  for (let e = i; ;) {
    if (e === 0) return !inner;
    const s = e >= 2 ? text.lastIndexOf('\n', e - 2) + 1 : 0, line = text.slice(s, e - 1); // (e 1: the line before is the empty one at 0 -- lastIndexOf(-1) found that \n again, the walk stood still)
    if (/^[ \t]*(?:#.*)?\r?$/.test(line)) { e = s; continue; }
    return /^\.\.\.(?:[ \t]+(?:#.*)?)?\r?$/.test(line);
  }
}
const ANCHOR_TOKEN = /(?:^[ \t]*(?:[-?:][ \t]+)*|:[ \t]+|[[{,][ \t]*)(?:![^ \t\r\n,[\]{}]*[ \t]+)?[&*][^ \t\r\n[\]{},]/gm; // (a tag before it too: !!str &a)
export function yamlSplit(text, parts, { minPiece = 65536 } = {}) {
  if (parts < 2 || /^(?:---|\.\.\.)(?:[ \t\r\n]|$)|^%/m.test(text)) return null;
  // one pass over the lines: at each of SPLIT_COLS, the runs of lines at least
  // that deep (a region: one collection's entries) and their entry lines
  const st = SPLIT_COLS.map((col) => ({ col, r0: -1, kind: null, cands: [], ok: true }));
  const best = { span: 0 };
  const close = (c, r1) => {
    if (c.r0 >= 0 && c.ok && c.cands.length >= parts && r1 - c.r0 > best.span) Object.assign(best, { span: r1 - c.r0, col: c.col, kind: c.kind, r0: c.r0, r1, cands: c.cands });
    c.r0 = -1; c.kind = null; c.cands = []; c.ok = true;
  };
  const N = text.length;
  for (let at = 0; at < N;) {
    let x = at;
    while (x < N && text.charCodeAt(x) === 32) x++;
    const ind = x - at, ch = x < N ? text.charCodeAt(x) : 10;
    let nl = text.indexOf('\n', x);
    if (nl < 0) nl = N;
    // (blank and comment lines belong to the entry before them)
    if (ch !== 10 && ch !== 13 && ch !== 35) {
      for (const c of st) {
        if (ind < c.col) close(c, at);
        else if (ind === c.col) {
          ENTRY_LINE.lastIndex = x;
          const m = ENTRY_LINE.exec(text);
          const k = m && m.index === x && m.index + m[0].length <= nl + 1 ? (m[1] ? 'seq' : 'map') : null;
          if (!k) { if (c.r0 >= 0) c.ok = false; }
          else if (c.r0 < 0) { c.r0 = at; c.kind = k; c.cands.push(at); }
          else if (k !== c.kind) c.ok = false;
          else c.cands.push(at);
        }
      }
    }
    at = nl + 1;
  }
  for (const c of st) close(c, N);
  if (!best.span || best.span < minPiece * 2) return null;
  const { col, kind, r0, r1, cands } = best;
  // (an anchor or alias in the region: every piece holding one is refused
  // (checkPiece) after its conversion, and the text converted whole again --
  // 10 MB of anchored entries 32 s, then 34 s. A plain "*x" taken for one
  // converts whole, as before; the same values)
  ANCHOR_TOKEN.lastIndex = r0;
  const an = ANCHOR_TOKEN.exec(text);
  if (an && an.index < r1) return null;
  const n = Math.min(parts, Math.floor(best.span / minPiece));
  const cuts = [r0];
  for (let q = 1; q < n; q++) {
    const want = r0 + Math.floor((r1 - r0) * q / n);
    const c = cands[Math.min(cands.length - 1, firstAtLeast(cands, want))];
    if (c > cuts[cuts.length - 1]) cuts.push(c);
  }
  cuts.push(r1);
  if (cuts.length < 3) return null;
  const ph = ' '.repeat(col) + (kind === 'map' ? `${PROBE}: 0\n` : '- 0\n');
  return { col, kind, r0, r1, cuts, ph, outer: text.slice(0, r0) + ph + text.slice(r1) };
}
// the placeholder's collection in the outer conversion, or null; pieceJob(q):
// what to convert for piece q -- its text with a probe when text follows, and
// the options -- for yamlDocument (a helper worker, or the caller)
export function yamlLocate(outerConv, split) {
  if (!outerConv.segs || outerConv.segs.errorSpan) return null; // (a parse error)
  const loc = locate(outerConv.segs, split.outer.length, split.r0, split.r0, true);
  if (!loc || loc.i !== loc.j || loc.C.ls[loc.i] !== split.r0 || loc.oldEnd !== split.r0 + split.ph.length) return null;
  if (loc.C.col !== split.col || loc.C.kind !== split.kind) return null;
  return loc;
}
export function pieceJob(text, split, loc, q) {
  const base = split.cuts[q], end = split.cuts[q + 1], C = loc.C;
  return { text: text.slice(base, end) + probeFor(C, end, text.length), pieceLen: end - base, C: { col: C.col, kind: C.kind, pad: C.pad }, root: !loc.chain.length, inner: text.indexOf('\ufeff', base) >= 0 && text.indexOf('\ufeff', base) < end ? !inPrefix(text, base) : true };
}
// A piece job (pieceJob; a helper worker runs it, or the caller) -> the
// piece's conversion, on yaml-fast.js; where it declines, for the root's
// entries, { pieces, bad }: the piece cut finer (refinePiece, offsets in the
// piece) -- a parse error converted in the one entry holding it, the rest
// on yaml-fast.js or, in small pieces, the library -- else the library's
// conversion of it all
export function runPieceJob(Y, job, maxLen = Infinity) {
  const opts = { pad: job.C.pad, adopt: false, inner: !!job.inner };
  const conv = yamlDocument(Y, job.text, maxLen, { ...opts, fast: 'only' });
  if (conv) return conv;
  const pieces = [], bad = [];
  if (job.root && refinePiece(Y, job.text, job.C, 0, job.pieceLen, maxLen, pieces, bad, !!job.inner)) return { pieces, bad, errors: [] };
  return yamlDocument(Y, job.text, maxLen, opts);
}
// [base, end) of the root's entries C, which did not convert as one piece:
// cut at its entry lines into REFINE_PARTS, each converted on yaml-fast.js
// alone -- or, up to REFINE_LIB, on the library where it declines -- one
// that does not cut again, down to one entry, which converts as an edit's, a
// parse error and all (convertPiece): the parse error's span one entry, the
// library's work little more. Its pieces go onto pieces, those with a parse
// error onto bad as [base, end); false: a piece that does not convert even so.
const REFINE_PARTS = 8, REFINE_LIB = 16384;
function refinePiece(Y, text, C, base, end, maxLen, pieces, bad, inner = false) {
  const cuts = [base];
  {
    const step = (end - base) / REFINE_PARTS;
    for (let x = text.indexOf('\n', base) + 1; x > 0 && x < end; x = text.indexOf('\n', x) + 1) {
      if (x - cuts[cuts.length - 1] < step) continue;
      let y = x;
      while (y < end && text.charCodeAt(y) === 32) y++;
      if (y - x !== C.col) continue;
      ENTRY_LINE.lastIndex = y;
      const m = ENTRY_LINE.exec(text);
      if (m && !!m[1] === (C.kind === 'seq')) cuts.push(x);
    }
  }
  cuts.push(end);
  if (cuts.length === 2) {
    const p = convertPiece(Y, text, base, end, C, DEFAULT_MIN_SPAN, maxLen, true, true, null, inner);
    if (!p) return false;
    pieces.push(p);
    if (p.sub.segs.parseEnd) bad.push([base, end]);
    return true;
  }
  for (let q = 0; q + 1 < cuts.length; q++) {
    const p = convertPiece(Y, text, cuts[q], cuts[q + 1], C, DEFAULT_MIN_SPAN, maxLen, false, cuts[q + 1] - cuts[q] <= REFINE_LIB || 'only', null, inner);
    if (p) pieces.push(p);
    else if (!refinePiece(Y, text, C, cuts[q], cuts[q + 1], maxLen, pieces, bad, inner)) return false;
  }
  return true;
}
export function yamlJoin(Y, text, outerConv, split, loc, subs, maxLen = Infinity) {
  const G = outerConv.segs;
  const an = firstAtLeast(G.anchors, split.r0);
  if (an < G.anchors.length && G.anchors[an] < split.r0 + split.ph.length) return null;
  const pieces = [], bad = [];
  for (let q = 0; q < subs.length; q++) {
    const base = split.cuts[q], end = split.cuts[q + 1];
    if (/^(?:---|\.\.\.)(?:[ \t\r\n]|$)|^%/m.test(text.slice(base, end))) return null;
    // (a piece cut finer: its pieces, moved to where it is)
    if (subs[q].pieces) {
      for (const p of subs[q].pieces) pieces.push({ ...p, base: p.base + base, end: p.end + base });
      for (const [b0, b1] of subs[q].bad) bad.push([b0 + base, b1 + base]);
      continue;
    }
    const k = checkPiece(subs[q], loc.C, end - base, probeFor(loc.C, end, text.length));
    if (k < 0) return null;
    pieces.push({ sub: subs[q], k, base, end });
  }
  const y = splice(outerConv, split.outer, text, loc, joinPieces(text, pieces), maxLen);
  if (!y) return null;
  // (what an export says, from the pieces too: the first in the text -- the outer text's when it is before them)
  { const all = [outerConv, ...subs.flatMap((s) => (s.pieces ? s.pieces.map((p) => p.sub) : [s]))]; const has = all.filter((c) => c && c.y11), y1 = has[0] === outerConv && has.length > 1 && outerConv.y11at > split.r0 ? has[1] : has[0]; y.y11 = y1 ? y1.y11 : null; y.y11at = -1; y.binary = all.some((c) => c && c.binary); }
  // (one span for the parse errors: the pieces holding them, and all between)
  if (bad.length) G.errorSpan = [bad[0][0], bad[bad.length - 1][1]];
  G.minSpan = DEFAULT_MIN_SPAN; // (the outer text's 0: later edits keep only large collections)
  delete y.jsonEdit;
  return y;
}
// in-thread, for tests: the same pieces converted one after another
export function yamlDocumentInPieces(Y, text, parts, opts = {}) {
  const split = yamlSplit(text, parts, opts);
  if (!split) return null;
  const outerConv = yamlDocument(Y, split.outer, Infinity, { minSpan: 0 });
  const loc = yamlLocate(outerConv, split);
  if (!loc) return null;
  const subs = [];
  for (let q = 0; q + 1 < split.cuts.length; q++) subs.push(runPieceJob(Y, pieceJob(text, split, loc, q)));
  return yamlJoin(Y, text, outerConv, split, loc, subs);
}

// A document's repeated keys, as the library's uniqueKeys finds them (a key
// equal to one before it in its map: the same node, or both scalars with ===
// values -- NaN never), where it reports them: their offsets, in one pass a
// map (its own check is one pass per key: quadratic). In a block map that is
// where the entry's leading tokens end (its anchor, tag, the spaces before
// its key), or where the entry before it ended when it has none (its value's
// end, or past the tokens after its key) -- read from
// the source tokens (keepSourceTokens); in a flow map the key's start. null
// where only the library's check gives its answer: a repeated empty key in a
// flow map, or repeated keys in a document with other errors (it puts them
// in compose order among those).
// A key as the converter writes it, for "is it the same key": a number by
// its JSON text (12345678901234567890123.5 and .6 are one double, two keys),
// anything else by its value (1 and "1" stay two, as the library has them)
// (one pass: an id a key at a time; the library's check, pairwise, compares
// doubles first -- two doubles apart are two keys, and NaN is never one --
// and only equal ones by their text: the text of every pair took 30 s on
// 6,600 keys, and a cache of them cleared at 10,000 lost a repeat)
const KEY_TEXT = new WeakMap(); // (a number key's text, made once: a pair at a time it was made again for every pair)
const keyText0 = (k) => { let t = KEY_TEXT.get(k); if (t === undefined) { t = numberKey(k.source, k.value); KEY_TEXT.set(k, t); } return t; };
function keyId(k) {
  const v = k.value;
  if (typeof v !== 'number') return v;
  if (v !== v) return {}; // (NaN: no key repeats it, as the library has it)
  return '\u0000n' + keyText0(k);
}
const sameKey = (a, b) => {
  if (a === b) return true;
  if (!a || !b || !('value' in a) || !('value' in b)) return false;
  if (typeof a.value === 'number' && typeof b.value === 'number') return a.value === b.value && keyText0(a) === keyText0(b);
  return a.value === b.value;
};
function duplicateKeys(Y, d, loose = false) {
  const out = [];
  let exact = true;
  Y.visit(d, { Map: (_, m) => {
    if (m.items.length < 2) return;
    const seen = new Set();
    m.items.forEach((it, x) => {
      const k = it.key;
      if (!Y.isScalar(k) || k.value !== k.value) return;
      const id = keyId(k);
      if (!seen.has(id)) { seen.add(id); return; }
      if (m.flow) { out.push(k.range[0]); if (k.range[0] === k.range[1]) exact = false; return; }
      const st = it.srcToken && it.srcToken.start, last = st && st[st.length - 1];
      if (!st) { exact = false; return; }
      // (where the entry before ended: its value's end, or past the tokens
      // after its key when it has no value)
      const prev = m.items[x - 1], sep = prev.srcToken && prev.srcToken.sep, ps = sep && sep[sep.length - 1];
      const o = last ? last.offset + last.source.length : prev.value ? prev.value.range[2] : ps ? ps.offset + ps.source.length : prev.key ? prev.key.range[2] : -1;
      if (o < 0) exact = false; else out.push(o);
    });
  } });
  return !loose && out.length && (!exact || d.errors.length) ? null : out;
}

// Format for a YAML document: the yaml library writes each document again
// (indent, spacing; comments, anchors, quoting style and block scalars kept),
// joined as they were (its "---" and "..." markers are kept). Refuses a text
// with errors, as Format refuses JSON with errors.
// A number is written as it was (the library writes its value again:
// 0.1000000000000000055511151231257827 as 0.1, 0x1F as 0x1f). A document's
// directives (%YAML 1.1) come again before each document after the first,
// and a directive is only after a document's end: "..." before it.
class RawNumber { constructor(s) { this.s = s; } }
const RAW_NUMBER = { identify: (v) => v instanceof RawNumber, default: true, tag: 'tag:json.place,2026:raw-number', stringify: ({ value }) => value.s };
// A folded text (">", ">-", ">+", ">2", "> # note"), or a plain or quoted one written over several lines, with the lines it
// was written in, indented as the library would: it wrote each paragraph as one line. Its tag (!!str, a !Sub) and a folded
// one's comment are in the head. null: one the library writes (another tag, a key, in a [ ] or { }, lines not simply indented)
class RawFolded { constructor(head, lines, pad, keep) { this.head = head; this.lines = lines; this.pad = pad; this.keep = keep; } }
const RAW_FOLDED = { identify: (v) => v instanceof RawFolded, default: true, tag: 'tag:json.place,2026:raw-folded', stringify: ({ value }, ctx, _, onChompKeep) => { if (value.keep && onChompKeep) onChompKeep(); return value.head + '\n' + value.lines.map((l) => (l ? (ctx.indent || (value.pad ? '  ' : '')) + l : '')).join('\n'); } };
function foldedAsWritten(n, key, path) {
  const t = n.srcToken; if (!t || typeof n.value !== 'string' || !n.value.trim()) return null;
  const tag = !n.tag ? '' : n.tag === 'tag:yaml.org,2002:str' ? '!!str ' : /^![\w-]+$/.test(n.tag) ? n.tag + ' ' : null; if (tag === null) return null;
  const split = () => t.source.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (t.type === 'scalar' || t.type === 'double-quoted-scalar' || t.type === 'single-quoted-scalar') {
    if (!t.source.includes('\n') || key === 'key' || path.some((p) => p.flow)) return null;
    const [first, ...rest] = split(); // (the space a line starts with is no text in any of the three)
    return new RawFolded(tag + first, rest.map((l) => l.replace(/^[ \t]+/, '')), rest.some((l) => /^[ \t]/.test(l)));
  }
  if (n.type !== 'BLOCK_FOLDED' || t.type !== 'block-scalar') return null;
  const h = /^>(?:([1-9])([+-]?)|([+-])([1-9]?))?$/.exec((t.props || []).filter((p) => p.type === 'block-scalar-header').map((p) => p.source).join('')); if (!h) return null;
  const own = +(h[1] || h[4] || 0), chomp = h[2] || h[3] || '', keep = chomp === '+'; if (own && !(t.indent >= 0)) return null;
  // (blank: spaces alone. The last line's own trailing space is text -- cut off with the line ends, the check below failed and
  // every folded text of the document was joined; and a pattern for them took 4 s on 40,000 blanks)
  const blank = (l) => /^ *$/.test(l), lines = split();
  const pad = own ? ' '.repeat(t.indent + own) : /^ */.exec(lines[0])[0]; if (blank(lines[0])) return null;
  if (keep) { if (lines.pop() !== '' || lines.some((l) => blank(l) && l.length > pad.length)) return null; } // (its blank lines at the end are text)
  else while (blank(lines[lines.length - 1])) { if (lines[lines.length - 1].length > pad.length) return null; lines.pop(); }
  if (!lines.every((l) => l.startsWith(pad) || blank(l))) return null;
  const text = lines.map((l) => l.slice(pad.length)), note = n.comment; n.comment = undefined;
  return new RawFolded(tag + '>' + (text[0][0] === ' ' ? '2' : '') + chomp + (note ? ' #' + note : ''), text, pad, keep); // (pad: a whole document's, at the margin or not) (2: the indent it is written with)
}
// (a comment after the whole document's own anchor or tag -- "&a # note" over its first key: the library reads it as the
// document's and writes it above the anchor, where it reads it as the first key's and writes it below: each Format moved it)
function rootNote(Y, d) {
  const c = d.contents; if (!c || !c.items || c.flow || !(c.anchor || c.tag) || !c.commentBefore || (d.directives && d.directives.docStart)) return;
  const i = c.items[0], first = Y.isPair(i) ? i.key : i; if (!Y.isNode(first)) return;
  first.commentBefore = c.commentBefore + (first.commentBefore ? '\n' + first.commentBefore : ''); c.commentBefore = undefined;
}
// (a comment on its own line after an empty value -- "data:" over "# for the backup" over "backup:" -- is the value's to the
// library, which wrote it beside "data:": the note was on the wrong key. One no deeper than the key is given to what comes
// next, or to the end of the list or map it is in line with; a deeper one -- a child commented out -- stays under its key)
function notesAfterEmpty(Y, d, text) {
  const places = new Map(), indexIn = (c, x) => { let m = places.get(c); if (!m) places.set(c, m = new Map(c.items.map((y, i) => [y, i]))); return m.get(x) ?? -1; };
  const col = (p) => p - (text.lastIndexOf('\n', p - 1) + 1), todo = [];
  const colOf = (c) => { const i = c.items[0], k = Y.isMap(c) ? i && i.key : null; return k && k.range ? col(k.range[0]) : c.srcToken ? col(c.srcToken.offset) : -1; };
  Y.visit(d, { Scalar: (key, n, path) => {
    if (key === 'key' || n.comment == null || n.value !== null || n.source || !n.range || path.some((p) => p.flow)) return;
    const up = path.filter((p) => Y.isCollection(p) || Y.isPair(p)); if (up.length) todo.push([n, up]);
  } });
  for (const [n, up] of todo) {
    const own = text.slice(n.range[1], n.range[2]).trimEnd(), end = n.range[1] + own.length, lines = own.split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)); if (lines.length < 2 && !up[up.length - 1].items) continue;
    let ci = up.length - 1, item = n; if (Y.isPair(up[ci])) item = up[ci--];
    let c = up[ci]; if (!c || !Y.isCollection(c)) continue;
    const k = colOf(c), at = lines.findIndex((l, i) => i && /^ *#/.test(l) && l.indexOf('#') <= k); // (the first one no deeper than the key)
    const words = (ls) => ls.map((l) => { const m = /^[ \t]*#(.*)$/.exec(l); return m ? m[1] || ' ' : ''; }).join('\n');
    // (an empty "-": the library joins the comments above it to its own)
    let above = '';
    if (item === n && c.srcToken && c.srcToken.items) { const it = c.srcToken.items[indexIn(c, n)], st = it && it.start || [], dash = st.findIndex((x) => x.type === 'seq-item-ind'); above = words(st.slice(0, Math.max(0, dash)).map((x) => x.source).join('').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l))).replace(/^\n+|\n+$/g, ''); if (above && !n.comment.startsWith(above)) continue; }
    if (above) n.commentBefore = above;
    if (at < 0) { if (above) n.comment = words(lines).replace(/^\n+|\n+$/g, '') || undefined; if (item !== n && n.commentBefore == null && !n.anchor && !n.tag && !/#/.test(lines[0]) && lines.filter((l) => /#/.test(l)).length === 1) { n.commentBefore = n.comment; n.comment = undefined; } continue; }
    const c0 = lines[at].indexOf('#'), blank = at > 1 && !lines[at - 1].trim(), gap = /^[ \t]*\r?\n[ \t]*(?:\r?\n|$)/.test(text.slice(end, end + 400));
    // (what comes next: in this list or map, or in one around it the comment is in line with)
    let next = null;
    for (;;) {
      const i = indexIn(c, item); if (i < 0) break;
      if (i + 1 < c.items.length) { next = c.items[i + 1]; break; }
      let pi = ci - 1, it = c; if (pi >= 0 && Y.isPair(up[pi])) it = up[pi--];
      if (pi < 0 || c0 > colOf(up[pi])) break;
      ci = pi; c = up[pi]; item = it;
    }
    if (next && Y.isPair(next)) next = next.key;
    if (next && !Y.isNode(next)) continue;
    const kept = words(lines.slice(0, at)).replace(/^\n+|\n+$/g, ''), moved = words(lines.slice(at));
    n.comment = kept || undefined; if (!kept) n.spaceBefore = undefined;
    else if (item !== n && n.commentBefore == null && !n.anchor && !n.tag && !/#/.test(lines[0]) && !kept.includes('\n')) { n.commentBefore = kept; n.comment = undefined; }
    if (next) { next.commentBefore = moved + (gap ? '\n' : '') + (next.commentBefore ? '\n' + next.commentBefore : ''); next.spaceBefore = blank || undefined; }
    else if (gap) { // (the blank line after it: before what comes next in what it is in)
      for (let j = ci, it = item; j >= 0; ) { const l = up[j], i = indexIn(l, it), x = l.items[i + 1], y = Y.isPair(x) ? x.key : x; if (i < 0) break; if (y) { if (Y.isNode(y)) y.spaceBefore = true; break; } it = l; if (--j >= 0 && Y.isPair(up[j])) it = up[j--]; }
    }
    if (!next) c.comment = (blank ? '\n' : '') + moved + (c.comment ? '\n' + (gap ? '\n' : '') + c.comment : '');
  }
}
// (comments under a last empty value, before a "---": the library reads them into no node -- "spec:" over "# paused: true"
// over "---" -- and Format deleted them. Given to that value, else to the document's end)
function notesBeforeNext(Y, d, next, text) {
  if (!d.range || !next.range || next.range[0] <= d.range[2]) return;
  if (/(?:^|\n)\.\.\.[^\n]*\n?$/.test(text.slice(Math.max(0, d.range[2] - 400), d.range[2]))) return; // (ended by "...": what is after it is read, the next one's)
  const lost = text.slice(d.range[2], next.range[0]).split(/^\.\.\.(?=\s|$)/m)[0]; if (!/^[ \t]*#/m.test(lost)) return;
  const words = lost.split('\n').map((l) => /^[ \t]*#(.*?)\r?$/.exec(l)).filter(Boolean).map((m) => m[1] || ' ').join('\n');
  let n = d.contents;
  while (n && n.items && n.items.length && !n.flow) { const it = n.items[n.items.length - 1]; n = Y.isPair(it) ? it.value : it; }
  if (n && Y.isScalar(n) && n.value === null && !n.source && n.range) { n.comment = n.comment == null ? words : n.comment + '\n' + words; n.range = [n.range[0], n.range[1], d.range[2] + lost.trimEnd().length]; }
  else d.comment = d.comment ? d.comment + '\n' + words : words;
}
// (how many comments a text has: after the scalar mark, a "#" is a text's)
const MAY_NOTE = /(?:^|[ \t])#/m;
function countNotes(Y, text) { if (!MAY_NOTE.test(text)) return 0; let k = 0, prev = ''; for (const t of new Y.Lexer().lex(text)) { if (t[0] === '#' && prev !== '\x1f') k++; prev = t; } return k; }
// (Y.parseAllDocuments, its comments counted as it reads them: the text's own were counted by reading it once more)
function parseCounting(Y, text, opts) {
  const p = new Y.Parser(); let k = 0, prev = '';
  const tokens = function* () { for (const t of new Y.Lexer().lex(text)) { if (t[0] === '#' && prev !== '\x1f') k++; prev = t; yield* p.next(t); } yield* p.end(); };
  const docs = [...new Y.Composer(opts).compose(tokens())]; return { docs, notes: MAY_NOTE.test(text) ? k : 0 };
}
export function formatYaml(Y, text, indent = 2) { return formatYamlConverted(Y, text, indent).text; }
// (a comment beside a bare "-", an anchor or a tag, or on the line under one: the library writes it at a place where it reads
// it as another node's, and a second Format moved it again. Written until it stays: once more, mostly, and only where one is left so)
const MOVING = /(?:^|[ \t])(?:-|\?|[&!]\S*)(?:[ \t]+#|[ \t]*\r?\n\s*#)/m;
export function formatYamlConverted(Y, text, indent = 2, before = null, maxLen = Infinity) {
  let r = formatYamlOnce(Y, text, indent, before, maxLen);
  if (r.text !== text && MOVING.test(text)) for (let i = 0; i < 4 && MOVING.test(r.text); i++) { const last = r.text; r = formatYamlOnce(Y, last, indent, r.converted, maxLen); if (r.text === last) break; }
  return r;
}
// (and the formatted text's conversion, made by its check: the worker holds
// it as the new document's -- not converted again. before: the text's own,
// when the caller holds it)
// (openEnd: a last block scalar with no line break at its end is written so
// again, its "|" kept -- a line break put there would be one in its value;
// where that does not read back the same, "|-" and a line break)
function formatYamlOnce(Y, text, indent, before, maxLen, folded = true, openEnd = true) {
  text = lfForCR(text); // (as it is read)
  const { docs, notes } = quiet(() => parseCounting(Y, text, { intAsBigInt: true, uniqueKeys: false, keepSourceTokens: true, customTags: [RAW_NUMBER, RAW_FOLDED], prettyErrors: false }));
  // (comments alone: no document to write -- an empty text came back, "formatted")
  if (!docs.length) return { text, converted: before ?? yamlDocument(Y, text, maxLen) };
  // (the library's own first error named: one the page's reading does not list -- 700 levels of maps -- left "fix the problems" over "no problems")
  { const bad = docs.find((d) => d.errors.length || duplicateKeys(Y, d)?.length !== 0); if (bad) { const m = bad.errors.length ? String(bad.errors[0].message).split('\n')[0] : ''; if (/call stack|too much recursion/i.test(m)) throw new Error('the YAML nests too deeply for the YAML writer to format it — Export JSON still works'); throw new Error('YAML: fix the problems before formatting' + (m ? ` — the YAML writer reads: ${m.length > 160 ? m.slice(0, 159) + '…' : m}` : '')); } }
  const open = mendBlocks(Y, docs, text, !openEnd) && openEnd;
  for (let i = 1; i < docs.length; i++) notesBeforeNext(Y, docs[i - 1], docs[i], text);
  for (const d of docs) {
    rootNote(Y, d);
    notesAfterEmpty(Y, d, text);
    Y.visit(d, { Scalar: (key, n, path) => {
      // (a plain scalar's own text; one with a tag, the tag's to write)
      // (a 1.1 timestamp too: the library wrote it again as UTC -- 2001-12-14t21:59:43.10-05:00 as 2001-12-15T02:59:43.100Z)
      if (!n.tag && (typeof n.value === 'number' || typeof n.value === 'bigint' || n.value instanceof Date) && n.srcToken && n.srcToken.type === 'scalar') n.value = new RawNumber(n.srcToken.source);
      // (!!timestamp too, its tag written with it: the library's own wrote
      // the date again as UTC; a !!float 1e3 as 1000, which the check below refused, the whole document with it)
      else { const tag = /^tag:yaml\.org,2002:(timestamp|int|float)$/.exec(n.tag || ''), src = n.srcToken; if (tag && (tag[1] === 'timestamp' ? n.value instanceof Date : typeof n.value === 'number' || typeof n.value === 'bigint') && src && (src.type === 'scalar' || (tag[1] !== 'timestamp' && /^(?:single|double)-quoted-scalar$/.test(src.type) && !src.source.includes('\n')))) { n.value = new RawNumber(`!!${tag[1]} ${src.source}`); n.tag = undefined; }
        else if (folded) { const f = foldedAsWritten(n, key, path); if (f) { n.value = f; n.tag = undefined; } } }
    } });
  }
  let out = '';
  for (const d of docs) {
    let s = d.toString({ indent, lineWidth: 0, flowCollectionPadding: false });
    s = s.replace(/^((?:[#%][^\n]*\n|\n)*---\n)\n+(?=(?:\.\.\.\n)?$)/, '$1'); // (an empty document -- directives, ---, maybe ...: it grew a blank line each Format)
    if (!d.contents || (Y.isScalar(d.contents) && d.contents.value === null && !d.contents.source)) s = s.replace(/^ +(?=#)/gm, ''); // (an empty one's comment: at the margin)
    if (out && s.startsWith('%') && !/(^|\n)\.\.\.\n$/.test(out)) out += '...\n';
    out += s;
  }
  // (a DEL, a BOM, U+FFFE/F written as an escape: the library writes the character itself, which YAML may not hold -- the check
  // below refused the Format, of our own export too. None in the text itself: each one here stood as an escape in "...")
  if (!/[\x7f-\x84\x86-\x9f\ufeff\ufffe\uffff]/.test(text)) out = out.replace(/[\x7f-\x84\x86-\x9f\ufeff\ufffe\uffff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  if (open && out.endsWith('\n')) out = out.slice(0, -1);
  // (the library's writing, checked: a key !!null "" it wrote "!!null :", the
  // map under it lost on the next read. A Format that changes a value is none)
  before ??= yamlDocument(Y, text, maxLen);
  const after = yamlDocument(Y, out, maxLen);
  const said = (r) => r.errors.map((e) => e.message).sort().join('\n');
  if ((before.text !== after.text || said(before) !== said(after)) && folded && docs.some((d) => { let f = false; Y.visit(d, { Scalar: (_, n) => { if (n.value instanceof RawFolded) { f = true; return Y.visit.BREAK; } } }); return f; })) return formatYamlOnce(Y, text, indent, before, maxLen, false, openEnd);
  if (open && (before.text !== after.text || said(before) !== said(after))) return formatYamlOnce(Y, text, indent, before, maxLen, true, false);
  if (before.text !== after.text || said(before) !== said(after)) throw new Error('YAML: formatting would change this document (a construct the YAML library writes back wrong) — left as written');
  if (countNotes(Y, out) !== notes) throw new Error('YAML: formatting would drop or repeat a comment of this document (one the YAML library does not read right) — left as written');
  return { text: out, converted: after };
}

// a string as a YAML scalar: plain when it cannot read as anything else (a
// word, a path, a dotted name), else JSON's double-quoted form, which YAML
// reads the same (its escapes are YAML's too)
const RESERVED = /^(true|false|null|yes|no|on|off|y|n|~|[eE][-+]?[0-9]+)$/i; // (e5: YAML 1.1 reads a float -- NaN)
export const LONG_KEY = 1000;
export function yamlString(s) {
  if (/^[A-Za-z_/][A-Za-z0-9_ ./@-]*$/.test(s) && !/ $/.test(s) && !RESERVED.test(s)) return s;
  // (JSON leaves DEL, C1, U+2028/9 and BOM raw: YAML may not hold them
  // unescaped -- PyYAML refused the file, U+0085 read back as a space)
  return JSON.stringify(s).replace(/[\x7f-\x9f\u2028\u2029\ufeff\ufffe\uffff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}
// a number as YAML: as written, but an exponent form YAML 1.1 reads as a
// float (a '.' and a signed exponent): "1e5" was the string '1e5' to
// PyYAML and every 1.1 reader -- 1.0e+5 is the same number to both
export function yamlNumber(raw) {
  const m = /^(-?\d+)(\.\d+)?[eE]([+-]?)(\d+)$/.exec(raw);
  if (!m || (m[2] && m[3])) return raw;
  return `${m[1]}${m[2] || '.0'}e${m[3] || '+'}${m[4]}`;
}

// a JSON tree (parse()'s, or the compact tree's view: type, children, key,
// node, raw, value) -> YAML text, block style, 2-space indent
export function jsonToYaml(root) {
  const out = [];
  const leaf = (n) => {
    switch (n.type) {
      case 'string': return yamlString(n.value);
      case 'number': return yamlNumber(n.raw);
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
      // (a repeated key: the last, as JSON reads it -- both, the YAML would not
      // open: "Map keys must be unique")
      // (where the key first comes, its last value: JSON.parse's object)
      const lastOf = new Map(), done = new Set(); n.children.forEach((m, i) => lastOf.set(m.key ?? '', i));
      for (const first of n.children) {
        if (done.has(first.key ?? '')) continue;
        done.add(first.key ?? '');
        const m = n.children[lastOf.get(first.key ?? '')];
        const k = yamlString(m.key ?? '');
        // (a key past LONG_KEY chars: "? key" and ": value" -- an implicit
        // key's ":" must come within 1024 chars of it)
        if (k.length > LONG_KEY) { line(`? ${k}\n`); if (open(m.node)) { line(':\n'); block(m.node, pad + '  ', pad + '  '); } else line(`: ${leaf(m.node)}\n`); }
        else if (open(m.node)) { line(k + ':\n'); block(m.node, pad + '  ', pad + '  '); }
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
