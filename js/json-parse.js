// json.place lossless JSON parser: one pass over the text producing a node
// tree with source ranges, every syntax error at once (line/col), and numbers
// kept as their exact literal so big integers survive a round trip. Shared by
// the browser worker and the Node tests; no dependencies.
// (a character the eye does not see -- a no-break space, a zero-width one, a
// BOM mid-text -- named by its code point: the message showed '" "' or '""b""')
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}   -   　ᅟᅠㅤﾠ]/u;
const UNSEEN_NAME = { 0xa0: 'no-break space', 0xfeff: 'byte order mark', 0x200b: 'zero-width space', 0x200c: 'zero-width non-joiner', 0x200d: 'zero-width joiner', 0x2028: 'line separator', 0x2029: 'paragraph separator', 0x3000: 'ideographic space', 0xad: 'soft hyphen' };
const showUnseen = (s) => (UNSEEN.test(s) ? [...s].map((c) => { if (!UNSEEN.test(c)) return c; const cp = c.codePointAt(0); return `<U+${cp.toString(16).toUpperCase().padStart(4, '0')}${UNSEEN_NAME[cp] ? ' ' + UNSEEN_NAME[cp] : ''}>`; }).join('') : s);

export const MAX_DEPTH = 1000;

const WS = new Set([' ', '\t', '\n', '\r']);
const COMMENT_MSG = 'a comment: JSON has none (Repair takes them out)'; // (as json-parse.js / json-compact.js says it: the same words)
const HEX = new Set('0123456789abcdefABCDEF');

// -- one slip, one problem, named: what both parsers say of it (json-compact.js takes these from here) --
// (a hidden character or an odd space between values: named, and passed over as space; read as the key's or the value's
// first character, it was "object key must be a double-quoted string" of a key whose quotes are there)
const ODD = /[\u00a0\u00ad\u1680\u2000-\u200f\u2028-\u202f\u205f-\u2064\u3000\ufeff]+/y;
export function oddEnd(t, p) { ODD.lastIndex = p; const m = ODD.exec(t); return m ? p + m[0].length : p; }
export const oddMsg = (t, p, e) => `${showUnseen(t[p])}${e - p > 1 ? ` (${e - p} such characters)` : ''} between the values: JSON takes only plain spaces, tabs and line breaks there — delete it`;
export const COLON_MSG = 'one ":" too many: delete it';
export const COMMA_MSG = 'one "," too many: delete it';
export const EQUALS_MSG = '"=" after a key: JSON writes ":"';
export const NEWLINE_MSG = 'unterminated string: a raw newline is not allowed inside a JSON string (its closing quote is missing, or write the line break as \\n)';
const LITERAL = /(?:true|false|null|NaN|Infinity)(?![\w$])/y, BARE = /[^,:{}[\]"\n\r]+/y;
// (2026-12-27, 10px, 1_000: from its first digit on; 1e and 0x1F have their own words)
const NUMBERISH = /-?\d+(?:\.\d+){2,}[^\s,:{}[\]"']*|-?\d[\d.]*(?:[eE][+-]?\d+)?(?=[\p{L}_%-])[^\s,:{}[\]"']*/uy;
// (a time, a URL, a Windows path: their ":" is their own -- of 2026-12-27T10:30:00Z it said to write "2026-12-27T10", of http://… "http")
// (and 127.0.0.1:8080, 16:9, localhost:8080, mailto:…: whole up to a , } ] or the line's end; a comment after a path is none of it)
// (with the path after it, and before a comment too: of localhost:3000/api, and of localhost:8080 // dev, it still said to write "localhost")
const TIME = /(?:\d{4}-\d\d-\d\d[T ])?\d{1,2}:\d\d(?!\d)[^\s,{}[\]"']*(?: ?[AaPp]\.?[Mm]\b\.?)?|\d+(?:\.\d+){3}:\d+(?:\/(?![/*])[^\s",{}[\]]*)?(?=\s*(?:[,}\]]|\/[/*]|#\s|$))|\d{1,5}:\d{1,5}(?=[ \t]*(?:[,}\]\r\n]|\/[/*]|#\s|$))/y;
const PLACE = /[A-Za-z][\w+.-]*:\/\/[^\s",{}[\]]*|[A-Za-z]:[\\/](?:(?!\s+(?:\/[/*]|#\s))[^\n\r",{}[\]])*|mailto:[^\s",{}[\]]+|(?!(?:true|false|null):)[A-Za-z][\w.-]*:\d{2,5}(?:\/(?![/*])[^\s",{}[\]]*)?(?=[ \t]*(?:[,}\]\r\n]|\/[/*]|#\s|$))/y;
// "#": a comment to its line's end -- but {"color": #fff, "id": #42} are texts without quotes, and what follows them on the
// line is read: a word after a ":", or a colour anywhere, and then , } ] or the line's end. Where it ends, or -1
// (after a ":" several words too, up to a , } ] on the line -- "#general chat", "#café": as a comment they took the members after them along)
// (its comma one the object goes on after -- a key, a comment or the line's end next; a key with no quotes only where no space
// follows the "#": of "port": # the port, default 80 over 8080 the port was lost, "default 80" a key)
const HASH = /#[^\n\r"{}[\],]*(?=[}\]]|,[ \t]*(?:["'“}/#]|[\r\n]|$))|#[^\s"{}[\],][^\n\r"{}[\],]*(?=,[ \t]*[\w$-]+[ \t]*:(?!\/\/))|#[\w-]+(?=[ \t]*(?:[\r\n]|$))/y, COLOUR = /#[\da-fA-F]{3,8}(?=[ \t]*[,}\]])/y;
// (a comment after a ":" has the value on a line after it: where the text ends, or a , } ] comes, there is none -- a text, up to its
// , or its line's end: of {tag: # 1 in town, sales: 5} the rest was gone, and so was "title": # Heading as an object's last)
const NO_VALUE = /[^\n]{0,2000}(?![^\n])(?:\n\s{0,200}(?:[,}\]]|$)|$)/y, HASH_LINE = /#[^\n\r"{}[\],]*(?=[,}\]\r\n]|$)/y;
// (hashWide: the last one read is a text only for what the lines after it hold -- an edit there, or a line break put in its line, may make it a comment)
// (hashLook: where what was looked at for it ends)
let hashWide = false, hashLook = 0;
export function hashText(t, p) {
  let b = p - 1; while (b >= 0 && (t[b] === ' ' || t[b] === '\t')) b--;
  const re = t[b] === ':' ? HASH : COLOUR; re.lastIndex = p; let m = re.exec(t);
  hashWide = !m && re === HASH;
  if (!m && re === HASH) { NO_VALUE.lastIndex = p; if (NO_VALUE.test(t)) { hashLook = NO_VALUE.lastIndex; HASH_LINE.lastIndex = p; m = HASH_LINE.exec(t); } }
  const e = m ? m[0].trimEnd().length : 0; return e > 1 ? p + e : -1;
}
const shown = (w) => showUnseen(w.length > 40 ? w.slice(0, 40).replace(/[\ud800-\udbff]$/, '') + '…' : w);
const quoted = (w) => `"${shown(w.replace(/\\/g, '\\\\'))}"`;
// (where a call's ")" is, its own ( ) and "…" passed over; on its line, or -1)
function callEnd(t, o) {
  let d = 0;
  for (let i = o, n = Math.min(t.length, o + 2000); i < n; i++) {
    const c = t[i];
    if (c === '\n') return -1;
    if (c === '"') { for (i++; i < n && t[i] !== '"' && t[i] !== '\n'; i++) if (t[i] === '\\') i++; if (t[i] !== '"') return -1; } else if (c === '(') d++; else if (c === ')' && !--d) return i;
  }
  return -1;
}
// (a curly quote's text ends at a quote before , } ] or the line's end: at any quote, “the "big" one” ended within, and a “x with none took the next key's)
const CURLY_END = /[^\n]{0,2000}?[“”„‟«»`"](?=[ \t]*(?:[,}\]\r\n]|\/[/*]|$))/y;
// (a whole number, a decimal, true, false or null, and its end: no slip. Most values of a text with a fault elsewhere, each
// was put to two patterns or three -- a third of the time a number list with an error took at each key)
const PLAIN_VALUE = /(?:-?\d+(?:\.\d+)?|true|false|null)(?=[,}\] \t\r\n]|$)/y;
// a value that is none, read whole: { message, end, wide: it ends by what is past the next , or bracket }, or null (a value, or nothing this names)
export function slipValue(t, p) {
  const c = t[p];
  PLAIN_VALUE.lastIndex = p; if (PLAIN_VALUE.test(t)) return null;
  if (c === '#') { const e = hashText(t, p); return e < 0 ? null : { message: `a text without quotes: write "${shown(t.slice(p, e))}"`, end: e, wide: hashWide, look: hashWide ? hashLook : 0 }; }
  if (c >= '0' && c <= '9' || c === '-') {
    TIME.lastIndex = p; const tm = TIME.exec(t); if (tm) return { message: `${shown(tm[0])} is no number: a text stands in double quotes — write ${quoted(tm[0])}`, end: p + tm[0].length };
    NUMBERISH.lastIndex = p; const m = NUMBERISH.exec(t), w = m && m[0];
    if (!w || /^-?(?:[\d.]+[eE][+-]?\d*|0[xX][\da-fA-F]+)$/.test(w)) return null;
    return { message: /^-?[1-9][\d_]*$/.test(w) ? `a number with "_" in it: write ${shown(w.replace(/_/g, ''))}` : `${shown(w)} is no number: a text stands in double quotes — write ${quoted(w)}`, end: p + w.length };
  }
  if ('“”„‟«»`'.includes(c)) {
    CURLY_END.lastIndex = p + 1; const m = CURLY_END.exec(t); let e;
    if (!m || /"[ \t]*:/.test(m[0])) { BARE.lastIndex = p; e = p + BARE.exec(t)[0].trimEnd().length; } else e = p + 1 + m[0].length;
    return { message: c === '`' ? 'a text in backticks: JSON takes only double quotes, "' : `a curly quote ${c} — JSON takes only the straight double quote, ", before and after a text`, end: e, wide: true };
  }
  PLACE.lastIndex = p; const at = PLACE.exec(t); if (at) { const w = at[0].trimEnd(); return { message: `a text without quotes: write ${quoted(w)}`, end: p + w.length }; }
  LITERAL.lastIndex = p; if (LITERAL.test(t)) return null;
  BARE.lastIndex = p; const m = BARE.exec(t); if (!m) return null;
  const w = m[0].replace(/(?<=\s)(?:\/[/*]|#(?=\s|$))[^]*$/, '').trimEnd(), low = w.toLowerCase(), end = p + w.length; // ("Room #5" is a text, "x # note" one and a comment)
  const word = low === 'none' || low === 'nil' || low === 'undefined' || w === 'nan' || w === 'inf' ? 'null' : low.length > 1 ? ['true', 'false', 'null'].find((x) => x.startsWith(low)) : undefined; // (nan, inf: Python's -- "a text without quotes" was said of a number)
  if (word) return { message: `${w} is not JSON: write ${word}`, end };
  if (/^\+(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(w)) return { message: `a number with "+" before it: write ${shown(w.slice(1))}`, end };
  if (/^\.\d+(?:[eE][+-]?\d+)?$/.test(w)) return { message: `a number with no digit before its point: write ${shown('0' + w)}`, end };
  if (/^(?:\.\.\.|…)/.test(w)) return { message: '"..." stands for something left out: delete it, or put the values in', end };
  if (!/^[\p{L}_$]/u.test(w)) return null;
  if (/^(?:new\s+)?[\w$.]+\(/.test(w)) { const o = t.indexOf('(', p); let e = callEnd(t, o); if (e < 0) e = end - 1; return { message: `code, not JSON: write the value ${shown(w.slice(0, o - p))}(…) holds, alone`, end: e + 1, wide: true }; }
  if (t[end] === '"' && /^"[ \t]*(?:[,}\]\r\n]|$)/.test(t.slice(end, end + 80))) return { message: `a text without its opening quote: write ${quoted(w)}`, end: end + 1 };
  return { message: `a text without quotes: write ${quoted(w)}`, end };
}
// a key not in double quotes, as it stands (bare: up to its ":")
// where a single-quoted key ends, its ":" after it -- else 0: {'http://x': 1} was cut at its first ":", the key "http", the value lost
// (read by hand: as a pattern, a key never closed in 8 MB on one line was past the stack, and the document not read at all)
const SPACE_COLON = /\s*:/y;
// (sqLook: none found, how far it looked, where that was past a "}" -- its object may end before: an edit up to there may close it)
export let sqLook = 0;
export function quotedKeyEnd(t, p) {
  let i = p + 1, past = false; sqLook = 0;
  for (let c; (c = t.charCodeAt(i)) !== 39; i++) { if (c === 92) c = t.charCodeAt(++i); if (c !== c || c === 10) { if (past) sqLook = i; return 0; } if (c === 125) past = true; }
  SPACE_COLON.lastIndex = ++i; if (SPACE_COLON.test(t)) return i;
  if (past) { while (/\s/.test(t.charAt(i))) i++; sqLook = i; }
  return 0;
}
// where a single-quoted value's text ends: its closing quote, or the line's end. A \' is an apostrophe ('don\'t'), but before a
// "," "}" "]" or the line's end only if the string then closes with one of them after it: in {'p': 'C:\', 'q': 1} it does not,
// the quote there is the closing one, and "q" was lost in it
const SQ_AFTER = /[^\S\n]*(?:[,}\]\n]|$)/y, SQ_CLOSED = /[^\S\n]*(?:[,}\]:\n#]|;[^\S\n]*(?:\n|$)|\/[/*]|$)/y; // (a ';' that ends the line: x = 'a\', b';)
export function quotedValueEnd(t, p) {
  sqLook = 0;
  for (let i = p, c; ; i++) {
    if ((c = t.charCodeAt(i)) !== c || c === 39 || c === 10) return i;
    if (c !== 92) continue;
    const d = t.charCodeAt(i + 1); if (d !== 39 && d !== 92) continue;
    if (d === 39 && !sqLook) {
      SQ_AFTER.lastIndex = i + 2;
      if (SQ_AFTER.test(t)) {
        let k = i + 2; for (let e; (e = t.charCodeAt(k)) === e && e !== 39 && e !== 10; k++) if (e === 92 && t.charCodeAt(k + 1) !== 10) k++;
        SQ_CLOSED.lastIndex = k + 1; const ok = t.charCodeAt(k) === 39 && SQ_CLOSED.test(t); sqLook = ok ? SQ_CLOSED.lastIndex : k + 2;
        if (!ok) { while (/[^\S\n]|;/.test(t.charAt(sqLook - 1))) sqLook++; return i + 1; }
      }
    }
    i++;
  }
}
// a Windows path's start, its backslashes single: C:\temp, C:\new -- not "Q:\nWhat now?", a letter, a colon and a line
// break: \n or \t before anything but a small letter, or after A, B or Q
// (B:\tools\bin all the same: a second backslash that is no line's or tab's, nor a letter's or slash's as Python and PHP
// write them: "A:\nCaf\u00e9 is open", "Q:\nand\/or")
export const DRIVE = /^[A-Za-z]:\\(?!\\)(?:(?![nt])|(?<![ABQabq]:\\)(?=[nt][a-z"])|(?=[\w.$-]{1,80}\\(?!u[\dA-Fa-f]{4})[^nrt\'"\\\n/]))/;
// (its escapes as Python, JavaScript and JSON5 read them, and as Repair writes them: of {'msg': 'one\ntwo'} the tree, a
// search and Copy value had a backslash and an n, unsaid. One they do not all know -- \d, \a -- stays as written; a path's all do)
const SQ_ESC = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0' };
export function unquoteValue(s) {
  if (!s.includes('\\')) return s;
  if (DRIVE.test(s)) return s.replace(/\\(['\\])/g, '$1');
  return s.replace(/\\(?:x([\da-fA-F]{2})|u([\da-fA-F]{4})|0(?!\d)|[nrtbfv'"\\/])/g, (m, x, u) => (x || u ? String.fromCharCode(parseInt(x || u, 16)) : SQ_ESC[m[1]] ?? m[1]));
}
export const unquoteKey = (k) => unquoteValue(k.replace(/^'|'$/g, '')); // (as in a value)
export function slipKey(bare) {
  const k = bare.trim();
  if (!k) return 'object key must be a double-quoted string';
  if (k[0] === "'") return 'single-quoted key: JSON requires double quotes';
  if ('“”„‟«»'.includes(k[0])) return `a curly quote ${k[0]} — JSON takes only the straight double quote, ", before and after a key`;
  if (/^[^"]+"$/.test(k)) return `a key without its opening quote: write "${shown(k.slice(0, -1))}"`;
  return `unquoted key "${shown(k)}": object key must be a double-quoted string`;
}
// what follows a value where "," or its container's end was expected
export function slipAfter(obj, t, p) {
  const m = obj ? 'expected "," or "}" after object value' : 'expected "," or "]" after array value', c = t[p];
  if (c === ':') return m + (obj ? ', not ":" — a "{" is missing before the key here, or a "," before it' : ', not ":" — a "key": value stands only in an object: put { } around it, or close the list with "]" before it');
  if (';.=)'.includes(c)) return `${m}, not "${c}"`;
  if (t[p - 1] === '"' && /["\p{L}\p{N}_]/u.test(c)) return `${m} — or a quote inside the text before must be written \\", or that text's closing quote is missing`;
  return m;
}
// the other kind's closer in a container: one too many ('extra'), this one's own missing before it ('missing': left to the
// container around it), or written for its own ('typed'). par, grand: the containers around, true an object, undefined none
const NEXT_KEY = /[}\]]\s*,\s*"[^"\\\n]*(?:\\.[^"\\\n]*)*"\s*:/y, NEXT_VALUE = /[}\]]\s*(?:,\s*[^"\s]|\])/y, KEY = /"[^"\\\n]*(?:\\.[^"\\\n]*)*"\s*:/y;
const isAt = (re, t, p) => { re.lastIndex = p; return re.test(t); };
export const keyAhead = (t, p) => isAt(KEY, t, p);
const THEN_OBJ_END = /\]\s*\}/y, MORE = /[}\]]\s*\S/y, LIST_ON = /\]\s*(?:\]|,\s*(?:[{[\d-]|"[^"\\\n]*(?:\\.[^"\\\n]*)*"\s*[,\]]))/y;
export function slipCloser(obj, t, p, par, grand) {
  const w = t[p], own = obj ? '}' : ']', key = isAt(NEXT_KEY, t, p);
  let b = p - 1; while (b > 0 && ' \t\r\n'.includes(t[b])) b--;
  if (t[b] === w && (obj ? key || par !== false && isAt(THEN_OBJ_END, t, p) : isAt(NEXT_VALUE, t, p))) return { how: 'extra', message: `one "${w}" too many: delete it` };
  // (the text's own object with members after it, and a list's "[" lost: ended here, all after it was outside the tree)
  if (obj && par === undefined && (key || isAt(THEN_OBJ_END, t, p))) return { how: 'extra', message: `one "]" too many, or its "[" is missing above` };
  // (an object in a list in an object, and the list goes on or ends after it: a "]" for its "}" -- as the list's end, the list's own "]" closed the object around it, and the lines after it were gone)
  if (obj && par === false && grand === true && isAt(LIST_ON, t, p)) return { how: 'typed', message: `"]" where a "}" closes the object: write "}"` };
  // (an object right in the text's own list, and more after it: a "]" for its "}" -- as that list's end, every JSON Lines line after {"id": 2] was gone)
  if (par !== undefined && par !== obj && !(key && !obj && !grand) && !(obj && grand === undefined && isAt(MORE, t, p))) return { how: 'missing', message: `a "${own}" is missing before this "${w}"` };
  return { how: 'typed', message: `"${w}" where a "${own}" closes the ${obj ? 'object' : 'array'}: write "${own}"` };
}
export const OPEN_OBJECT = 'a "}" is missing before this comma: another value of the list follows, not a key';
export const OPEN_ARRAY = 'a "]" is missing before this comma, or a "}" above is one too many: a "key": value follows';
// a string with no closing quote on its line: where it most likely ends -- a key at its ":", a value at the "," the line
// ends in -- or -1 (then the line's end). Not a JSON Lines line kept as its text: the next begins with its comma
export function slipEnd(t, s, nl, asKey) {
  let n = nl + 1; while (' \t\r\n'.includes(t[n] || 'x')) n++;
  if (t[n] === ',' || n >= t.length) return -1;
  const b = t.slice(s + 1, nl); if (b.includes('\n')) return -1; // (a \\ before a line break: more than one line)
  const m = asKey ? /^[\w$ .-]+(?=:[^}\]]*$)/.exec(b) : /^[^]*?(?=,[ \t\r]*$)/.exec(b);
  return m && m[0] ? s + 1 + m[0].length : -1;
}

// (a text of nothing but errors makes ~1.5 per char: the first ERRORS_KEPT are
// kept, the rest counted -- errorsTotal)
export const ERRORS_KEPT = 100000;
export function parse(text) {
  const p = new Parser(text);
  const root = p.parseDocument();
  return {
    ok: root !== null && !p.cutError && !p.errors.some((e) => e.severity === 'error'),
    root,
    errors: p.errors,
    ...(p.cut ? { errorsTotal: p.errors.length + p.cut } : {}),
    stats: { nodes: p.nodes, bytes: text.length, depth: p.maxDepth },
  };
}

class Parser {
  constructor(text) {
    this.text = text;
    this.pos = 0;
    this.line = 1;
    this.col = 1;
    this.errors = [];
    this.cut = 0; this.cutError = false; // (problems past ERRORS_KEPT: counted, not kept)
    this.nodes = 0;
    this.maxDepth = 0;
    this.stack = []; // (the containers open here: { obj, comma: its last plain comma's place, errs: the problems by then })
  }

  // -- scanning helpers ----------------------------------------------------
  peek() { return this.text[this.pos]; }
  eof() { return this.pos >= this.text.length; }

  advance() {
    const ch = this.text[this.pos++];
    if (ch === '\n') { this.line++; this.col = 1; } else { this.col++; }
    return ch;
  }

  // the hot scans compare char codes and move pos/line/col once, as advance()
  // per char would
  skipWs() {
    const t = this.text;
    let p = this.pos;
    for (;;) {
      const c = t.charCodeAt(p);
      if (c === 32 || c === 9 || c === 13) { p++; this.col++; }
      else if (c === 10) { p++; this.line++; this.col = 1; }
      else if (c === 35 && hashText(t, p) < 0 || c === 47 && (t.charCodeAt(p + 1) === 47 || t.charCodeAt(p + 1) === 42)) { this.pos = p; this.comment(); p = this.pos; } // (named, passed over as space -- as json-compact.js)
      else if (c >= 0xa0 && oddEnd(t, p) > p) { const e = oddEnd(t, p); this.pos = p; this.error(oddMsg(t, p, e)); this.col += e - p; p = e; }
      else break;
    }
    this.pos = p;
  }
  comment() {
    const t = this.text, at = this.here(), line = t.charCodeAt(this.pos) === 35 || t.charCodeAt(this.pos + 1) === 47;
    let e = line ? t.indexOf('\n', this.pos) : t.indexOf('*/', this.pos + 2);
    const open = e < 0;
    e = open ? t.length : line ? e : e + 2;
    for (let p = this.pos; p < e; p++) { if (t.charCodeAt(p) === 10) { this.line++; this.col = 1; } else this.col++; }
    this.pos = e;
    this.error(open && !line ? 'unterminated comment: missing */ (and JSON has no comments)' : COMMENT_MSG, at);
  }

  // past a run of digits (none on a line break, so col moves by the run)
  digits() {
    const t = this.text;
    let p = this.pos;
    for (;;) { const c = t.charCodeAt(p); if (c >= 48 && c <= 57) p++; else break; }
    this.col += p - this.pos;
    this.pos = p;
  }

  here() { return { offset: this.pos, line: this.line, col: this.col }; }

  error(message, at) {
    if (this.errors.length >= ERRORS_KEPT) { this.cut++; this.cutError = true; return; }
    const h = at || this.here();
    this.errors.push({ message, line: h.line, col: h.col, offset: h.offset, severity: 'error' });
  }

  warn(message, at) {
    if (this.errors.length >= ERRORS_KEPT) { this.cut++; return; }
    const h = at || this.here();
    this.errors.push({ message, line: h.line, col: h.col, offset: h.offset, severity: 'warning' });
  }

  // Skip to a recovery point: the next ',' or the closing bracket of the
  // current container, without stopping at brackets of nested values.
  resync(closeChar) {
    let depth = 0;
    while (!this.eof()) {
      const ch = this.text[this.pos];
      if (depth === 0 && (ch === ',' || ch === closeChar)) return;
      if (ch === '{' || ch === '[') depth++;
      else if (ch === '}' || ch === ']') {
        if (depth === 0) return; // a closer of an outer container: stop
        depth--;
      } else if (ch === '"') {
        this.skipStringRaw();
        continue;
      }
      this.advance();
    }
  }

  skipStringRaw() {
    this.advance(); // opening quote
    while (!this.eof()) {
      const ch = this.advance();
      if (ch === '\\') { if (!this.eof()) this.advance(); continue; }
      if (ch === '"') return;
      if (ch === '\n') return; // unterminated: stop at the line end
    }
  }

  // -- document ------------------------------------------------------------
  parseDocument() {
    this.skipWs();
    if (this.eof()) { this.error('empty document: no JSON value found'); return null; }
    const node = this.parseValue(0);
    this.skipWs();
    if (!this.eof()) {
      this.error(`unexpected trailing content after the top-level value`);
      // report the rest as one error, do not spin
      this.pos = this.text.length;
    }
    return node;
  }

  parseValue(depth, close = '') {
    if (depth > MAX_DEPTH) {
      this.error(`nesting deeper than ${MAX_DEPTH} levels`);
      this.resync('}');
      if (!this.eof() && this.peek() !== ',' && this.peek() !== close) this.advance(); // (as json-compact.js: a bracket no container here takes)
      return this.errorNode();
    }
    if (depth > this.maxDepth) this.maxDepth = depth;
    this.skipWs();
    while (close && this.peek() === ':') { this.error(COLON_MSG); this.advance(); this.skipWs(); } // (not by a call each: 20,000 of them were past the stack)
    if (this.eof()) { this.error('unexpected end of input: a value was expected'); return this.errorNode(); }
    const start = this.here();
    const ch = this.peek();
    if (ch === '{') return this.parseObject(depth, start);
    if (ch === '[') return this.parseArray(depth, start);
    if (ch === '"') return this.parseString(start);
    const slip = close ? slipValue(this.text, this.pos) : null;
    if (slip) { this.error(slip.message); this.col += slip.end - this.pos; this.pos = slip.end; return this.errorNode(start); }
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.parseNumber(start);
    if (this.text.startsWith('true', this.pos)) return this.literal('true', true, start);
    if (this.text.startsWith('false', this.pos)) return this.literal('false', false, start);
    if (this.text.startsWith('null', this.pos)) return this.literal('null', null, start);
    // common malformed literals, named precisely
    if (this.text.startsWith('NaN', this.pos)) { this.error('NaN is not valid JSON'); this.pos += 3; this.col += 3; return this.errorNode(start); }
    if (this.text.startsWith('Infinity', this.pos)) { this.error('Infinity is not valid JSON'); this.pos += 8; this.col += 8; return this.errorNode(start); }
    if (ch === "'") { this.error('single-quoted string: JSON requires double quotes'); return this.parseSingleQuoted(start); }
    // (the whole character: 😀 was its first half, and a second error at its second)
    const whole = String.fromCodePoint(this.text.codePointAt(this.pos));
    this.error(`unexpected character ${UNSEEN.test(whole) ? showUnseen(whole) : JSON.stringify(whole)}: a value was expected`);
    // (a missing value: the , } ] left to its container -- as json-compact.js)
    if (close && (whole === ',' || whole === close)) return this.errorNode(start);
    this.advance();
    if (whole.length === 2) this.advance();
    return this.errorNode(start);
  }

  literal(word, value, start) {
    this.pos += word.length; this.col += word.length;
    this.nodes++;
    return { type: word === 'null' ? 'null' : 'boolean', start: start.offset, end: this.pos, line: start.line, col: start.col, value };
  }

  errorNode(start) {
    const s = start || this.here();
    return { type: 'error', start: s.offset, end: this.pos, line: s.line, col: s.col, raw: this.text.slice(s.offset, this.pos) };
  }

  node(type, start, extra) {
    this.nodes++;
    return { type, start: start.offset, end: this.pos, line: start.line, col: start.col, ...extra };
  }

  // the other kind's closer in the container open here: true when the container goes on
  wrongCloser() {
    const s = this.stack, f = s[s.length - 1], par = s[s.length - 2], g = s[s.length - 3];
    const r = slipCloser(f.obj, this.text, this.pos, par && par.obj, g && g.obj);
    this.error(r.message);
    if (r.how !== 'missing') this.advance();
    return r.how === 'extra' ? this.after() : false;
  }
  // back to the container's last comma, which is the one's around it
  backToComma(f, message) { this.pos = f.comma.offset; this.line = f.comma.line; this.col = f.comma.col; this.error(message); }
  // what follows a value in its container: true when another may come (json-compact.js after)
  after() {
    const f = this.stack[this.stack.length - 1], close = f.obj ? '}' : ']';
    this.skipWs();
    const ch = this.peek();
    if (ch === ',') { f.comma = this.here(); f.errs = this.errors.length + this.cut; this.advance(); this.skipWs(); if (this.peek() === close) { this.error(f.obj ? 'trailing comma in object' : 'trailing comma in array', f.comma); this.advance(); return false; } return true; } // (said at the comma, not the bracket)
    if (ch === close) { this.advance(); return false; }
    if (this.eof()) { this.error(f.obj ? 'unterminated object: missing }' : 'unterminated array: missing ]', f.start); return false; }
    if (ch === '}' || ch === ']') return this.wrongCloser();
    this.error(slipAfter(f.obj, this.text, this.pos));
    this.resync(close);
    f.comma = null;
    if (this.peek() === ',') { this.advance(); return true; }
    return this.after();
  }

  // -- object --------------------------------------------------------------
  parseObject(depth, start) {
    this.advance(); // {
    const children = [];
    let seen = null; // keys so far: a Set only from the second key on
    let only = null;
    this.skipWs();
    if (this.peek() === '}') { this.advance(); return this.node('object', start, { children, size: 0 }); }
    const f = { obj: true, comma: null, errs: 0, start }, par = this.stack[this.stack.length - 1];
    this.stack.push(f);
    for (;;) {
      this.skipWs();
      if (this.eof()) { this.error('unterminated object: missing }', start); break; }
      if (this.peek() === '}') { this.advance(); break; }
      if (this.peek() === ',') { this.error(COMMA_MSG); f.comma = null; this.advance(); continue; }
      if (this.peek() === ']') { if (this.wrongCloser()) continue; break; }
      if ((this.peek() === '{' || this.peek() === '[') && f.comma && par && !par.obj && f.errs === this.errors.length + this.cut) { this.backToComma(f, OPEN_OBJECT); break; }
      const keyStart = this.here();
      let key = null;
      if (this.peek() === '"') {
        const kn = this.parseString(keyStart, true);
        key = kn.type === 'string' ? kn.value : null;
      } else {
        const sq = this.peek() === "'"; // (named, as a single-quoted value is -- as json-compact.js)
        // read a bare key up to ':' so recovery can continue
        let bare = '';
        for (const e = sq ? quotedKeyEnd(this.text, this.pos) : 0; this.pos < e;) bare += this.advance();
        while (!this.eof() && !':,{}'.includes(this.peek())) bare += this.advance();
        this.error(slipKey(bare), keyStart); // (one problem a key: it was an error and an "unquoted key" warning both)
        key = bare.trim() || null;
        if (sq && key !== null) key = unquoteKey(key);
      }
      this.skipWs();
      // (no ":" and no value -- {a,b}: the colon's error says it; a second,
      // "a value was expected", for the same gap was noise)
      let value;
      if (this.peek() === ':') { this.advance(); value = this.parseValue(depth + 1, '}'); }
      else if (this.peek() === '=') { this.error(EQUALS_MSG); this.advance(); if (this.peek() === '>') this.advance(); value = this.parseValue(depth + 1, '}'); }
      else { this.error('expected ":" after object key'); if (this.peek() === ',' || this.peek() === '}') { if (depth + 1 > this.maxDepth) this.maxDepth = depth + 1; value = this.errorNode(); } else value = this.parseValue(depth + 1, '}'); } // (its depth, as json-compact.js)
      if (key !== null) {
        if (only === null && !seen) only = key;
        else {
          if (!seen) { seen = new Set(); seen.add(only); }
          if (seen.has(key)) this.warn(`duplicate key "${key}"`, keyStart); else seen.add(key);
        }
        children.push({ key, keyStart: keyStart.offset, keyEnd: this.pos, node: value });
      } else {
        children.push({ key: null, keyStart: keyStart.offset, keyEnd: this.pos, node: value });
      }
      if (!this.after()) break;
    }
    this.stack.pop();
    return this.node('object', start, { children, size: children.length });
  }

  // -- array ---------------------------------------------------------------
  parseArray(depth, start) {
    this.advance(); // [
    const children = [];
    this.skipWs();
    if (this.peek() === ']') { this.advance(); return this.node('array', start, { children, size: 0 }); }
    const f = { obj: false, comma: null, errs: 0, start }, par = this.stack[this.stack.length - 1];
    this.stack.push(f);
    for (;;) {
      this.skipWs();
      if (this.eof()) { this.error('unterminated array: missing ]', start); break; }
      if (this.peek() === ']') { this.advance(); break; }
      if (this.peek() === '}') { if (this.wrongCloser()) continue; break; }
      if (this.peek() === '"' && f.comma && par && par.obj && f.errs === this.errors.length + this.cut && keyAhead(this.text, this.pos)) { this.backToComma(f, OPEN_ARRAY); break; }
      children.push(this.parseValue(depth + 1, ']'));
      if (!this.after()) break;
    }
    this.stack.pop();
    return this.node('array', start, { children, size: children.length });
  }

  // -- string --------------------------------------------------------------
  parseString(start, asKey = false) {
    // fast path: a string with no escape and no control char is its slice
    const t = this.text, s = this.pos + 1;
    let q = s;
    for (;;) { const c = t.charCodeAt(q); if (c === 34 || c === 92 || !(c >= 0x20)) break; q++; }
    if (t.charCodeAt(q) === 34) {
      this.col += q + 1 - this.pos; this.pos = q + 1;
      this.nodes++;
      return { type: 'string', start: start.offset, end: this.pos, line: start.line, col: start.col, value: t.slice(s, q) };
    }
    this.advance(); // opening quote
    let out = '';
    for (;;) {
      if (this.eof()) { this.error('unterminated string', start); break; }
      const ch = this.peek();
      if (ch === '"') { this.advance(); break; }
      if (ch === '\n') {
        const nl = this.here(), k = slipEnd(t, start.offset, this.pos, asKey);
        if (k >= 0) { this.col -= this.pos - k; this.pos = k; out = t.slice(start.offset + 1, k); }
        this.error(NEWLINE_MSG, nl);
        break;
      }
      if (ch === '\\') {
        this.advance();
        const esc = this.peek(), escAt = this.here(); // (its letter's place, as json-compact says it)
        if (this.eof()) { this.error('unterminated escape sequence', start); break; }
        this.advance();
        switch (esc) {
          case '"': out += '"'; break;
          case '\\': out += '\\'; break;
          case '/': out += '/'; break;
          case 'b': out += '\b'; break;
          case 'f': out += '\f'; break;
          case 'n': out += '\n'; break;
          case 'r': out += '\r'; break;
          case 't': out += '\t'; break;
          case 'u': {
            let hex = '';
            for (let i = 0; i < 4 && !this.eof() && HEX.has(this.peek()); i++) hex += this.advance();
            if (hex.length !== 4) { this.error(`invalid \\u escape: expected 4 hex digits`); out += '\ufffd'; }
            else out += String.fromCharCode(parseInt(hex, 16));
            break;
          }
          default: this.error(`invalid escape sequence "\\${esc}"`, escAt); out += esc;
        }
        continue;
      }
      const code = ch.charCodeAt(0);
      if (code < 0x20) { this.error(`raw control character (0x${code.toString(16)}) in string: it must be escaped`); out += this.advance(); continue; } // (kept, said as an escaped one is -- <U+0000> -- not as a bad byte's \ufffd)
      out += this.advance();
    }
    return this.node('string', start, { value: out });
  }

  parseSingleQuoted(start) {
    this.advance(); // opening '
    let out = '';
    // (\' and \\ read as the character, as json-compact.js)
    for (const e = quotedValueEnd(this.text, this.pos); this.pos < e;) out += this.advance();
    out = unquoteValue(out);
    if (this.peek() === "'") this.advance();
    return this.node('string', start, { value: out });
  }

  // -- number --------------------------------------------------------------
  parseNumber(start) {
    const begin = this.pos;
    if (this.peek() === '-') this.advance();
    // (named, as Infinity and NaN alone are: -Infinity was "a digit was expected" and a second error after it; 0x1F only the comma's)
    for (const w of ['Infinity', 'NaN']) if (this.text.startsWith(w, this.pos)) { this.error(`-${w} is not valid JSON`, start); this.pos += w.length; this.col += w.length; return this.errorNode(start); }
    // integer part
    if (this.eof()) { this.error('unterminated number', start); return this.errorNode(start); }
    if (this.peek() === '0' && /^0[xX][0-9a-fA-F]/.test(this.text.slice(this.pos, this.pos + 3))) {
      this.error('hexadecimal numbers are not valid JSON (write it in decimal)', start);
      let e = this.pos + 2; for (let c; e < this.text.length && ((c = this.text.charCodeAt(e)) >= 48 && c <= 57 || (c | 32) >= 97 && (c | 32) <= 102); e++); // (| 32 on letters only: U+0010-0019 read as digits) // (by code: a test a digit ran a 2 MB one at 433%) // (all its digits: 80 read 64, and a second error after)
      this.col += e - this.pos; this.pos = e;
      return this.errorNode(start);
    }
    if (this.peek() === '0') {
      this.advance();
      if (!this.eof() && this.peek() >= '0' && this.peek() <= '9') {
        this.error('leading zeros are not allowed in JSON numbers');
        this.digits();
      }
    } else if (this.peek() >= '1' && this.peek() <= '9') {
      this.digits();
    } else {
      this.error('invalid number: a digit was expected');
      return this.errorNode(start);
    }
    // fraction
    if (this.peek() === '.') {
      this.advance();
      if (this.eof() || !(this.peek() >= '0' && this.peek() <= '9')) {
        this.error('invalid number: a digit was expected after the decimal point');
      } else {
        this.digits();
      }
    }
    // exponent
    if (this.peek() === 'e' || this.peek() === 'E') {
      this.advance();
      if (this.peek() === '+' || this.peek() === '-') this.advance();
      if (this.eof() || !(this.peek() >= '0' && this.peek() <= '9')) {
        this.error('invalid number: a digit was expected in the exponent');
      } else {
        this.digits();
      }
    }
    const raw = this.text.slice(begin, this.pos);
    this.nodes++;
    return { type: 'number', start: start.offset, end: this.pos, line: start.line, col: start.col, raw, value: Number(raw) };
  }
}

// Find the deepest node whose [start,end) contains offset. Containers are
// walked in source order; children are sorted by start.
export function nodeAtOffset(root, offset) {
  if (!root || offset < root.start || offset >= root.end) return null;
  let node = root;
  for (;;) {
    if (node.type === 'object') {
      let found = null;
      for (const c of node.children) {
        if (offset >= c.node.start && offset < c.node.end) { found = c.node; break; }
        if (offset >= c.keyStart && offset < c.keyEnd) { found = c.node; break; }
      }
      if (!found) return node;
      node = found;
    } else if (node.type === 'array') {
      let found = null;
      for (const c of node.children) {
        if (offset >= c.start && offset < c.end) { found = c; break; }
      }
      if (!found) return node;
      node = found;
    } else {
      return node;
    }
  }
}