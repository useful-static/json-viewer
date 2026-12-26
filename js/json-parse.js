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
      else if (c === 47 && (t.charCodeAt(p + 1) === 47 || t.charCodeAt(p + 1) === 42)) { this.pos = p; this.comment(); p = this.pos; } // (named, passed over as space -- as json-compact.js)
      else break;
    }
    this.pos = p;
  }
  comment() {
    const t = this.text, at = this.here(), line = t.charCodeAt(this.pos + 1) === 47;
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
    if (this.eof()) { this.error('unexpected end of input: a value was expected'); return this.errorNode(); }
    const start = this.here();
    const ch = this.peek();
    if (ch === '{') return this.parseObject(depth, start);
    if (ch === '[') return this.parseArray(depth, start);
    if (ch === '"') return this.parseString(start);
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

  // -- object --------------------------------------------------------------
  parseObject(depth, start) {
    this.advance(); // {
    const children = [];
    let seen = null; // keys so far: a Set only from the second key on
    let only = null;
    this.skipWs();
    if (this.peek() === '}') { this.advance(); return this.node('object', start, { children, size: 0 }); }
    for (;;) {
      this.skipWs();
      if (this.eof()) { this.error('unterminated object: missing }', start); break; }
      if (this.peek() === '}') { this.advance(); break; }
      const keyStart = this.here();
      let key = null;
      if (this.peek() === '"') {
        const kn = this.parseString(keyStart);
        key = kn.type === 'string' ? kn.value : null;
      } else {
        const sq = this.peek() === "'"; // (named, as a single-quoted value is -- as json-compact.js)
        this.error(sq ? 'single-quoted key: JSON requires double quotes' : 'object key must be a double-quoted string');
        // read a bare key up to ':' so recovery can continue
        let bare = '';
        while (!this.eof() && !':,{}'.includes(this.peek())) bare += this.advance();
        key = bare.trim() || null;
        if (sq && key !== null) key = key.replace(/^'|'$/g, '');
        else if (key !== null) this.warn(`unquoted key "${showUnseen(bare.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, ''))}"`, keyStart);
      }
      this.skipWs();
      // (no ":" and no value -- {a,b}: the colon's error says it; a second,
      // "a value was expected", for the same gap was noise)
      let value;
      if (this.peek() === ':') { this.advance(); value = this.parseValue(depth + 1, '}'); }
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
      this.skipWs();
      const ch = this.peek();
      if (ch === ',') { const comma = this.here(); this.advance(); this.skipWs(); if (this.peek() === '}') { this.error('trailing comma in object', comma); this.advance(); break; } continue; } // (said at the comma, not the bracket)
      if (ch === '}') { this.advance(); break; }
      if (this.eof()) { this.error('unterminated object: missing }', start); break; }
      this.error('expected "," or "}" after object value');
      this.resync('}');
      if (this.peek() === ',') { this.advance(); continue; }
      if (this.peek() === '}') { this.advance(); break; }
      if (this.eof()) { this.error('unterminated object: missing }', start); break; }
    }
    return this.node('object', start, { children, size: children.length });
  }

  // -- array ---------------------------------------------------------------
  parseArray(depth, start) {
    this.advance(); // [
    const children = [];
    this.skipWs();
    if (this.peek() === ']') { this.advance(); return this.node('array', start, { children, size: 0 }); }
    for (;;) {
      this.skipWs();
      if (this.eof()) { this.error('unterminated array: missing ]', start); break; }
      if (this.peek() === ']') { this.advance(); break; }
      children.push(this.parseValue(depth + 1, ']'));
      this.skipWs();
      const ch = this.peek();
      if (ch === ',') { const comma = this.here(); this.advance(); this.skipWs(); if (this.peek() === ']') { this.error('trailing comma in array', comma); this.advance(); break; } continue; }
      if (ch === ']') { this.advance(); break; }
      if (this.eof()) { this.error('unterminated array: missing ]', start); break; }
      this.error('expected "," or "]" after array value');
      this.resync(']');
      if (this.peek() === ',') { this.advance(); continue; }
      if (this.peek() === ']') { this.advance(); break; }
      if (this.eof()) { this.error('unterminated array: missing ]', start); break; }
    }
    return this.node('array', start, { children, size: children.length });
  }

  // -- string --------------------------------------------------------------
  parseString(start) {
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
      if (ch === '\n') { this.error('unterminated string: a raw newline is not allowed inside a JSON string', this.here()); break; }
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
    while (!this.eof() && this.peek() !== "'" && this.peek() !== '\n') out += this.advance();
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