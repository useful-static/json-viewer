// A text held as pieces of flat strings. An edit (replace [from, to) with a
// string) makes a new PieceText that shares the old pieces: nothing is copied.
// The same edit on a JS string, slice + insert + slice, makes a rope that V8
// flattens -- a copy of the whole text -- at the first read (~100 ms at 50 MB),
// so typing into a large document would pay that per pause. The worker keeps
// an edited text like this; what reads it all at once (Format, search, share)
// takes toString(), one flat copy, once. Reads: length, charCodeAt, slice.
export class PieceText {
  constructor(parts, ends) {
    this.parts = parts; // the pieces, none empty
    this.ends = ends; // ends[k]: the offset just past piece k
    this.length = ends.length ? ends[ends.length - 1] : 0;
    this.k = 0; // the piece the last charCodeAt read (reads are mostly in order)
  }
  static of(s) { return s.length ? new PieceText([s], [s.length]) : new PieceText([], []); }
  get pieces() { return this.parts.length; }
  // the piece holding offset i (0 <= i < length)
  at(i) {
    const ends = this.ends;
    let lo = 0, hi = ends.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m] <= i) lo = m + 1; else hi = m; }
    return lo;
  }
  charCodeAt(i) {
    if (!(i >= 0 && i < this.length)) return NaN; // (as a string's: NaN past the end)
    let k = this.k;
    const lo = k ? this.ends[k - 1] : 0;
    if (i < lo || i >= this.ends[k]) { k = this.k = this.at(i); return this.parts[k].charCodeAt(i - (k ? this.ends[k - 1] : 0)); }
    return this.parts[k].charCodeAt(i - lo);
  }
  // as String.prototype.slice for 0 <= a, b (the reads here never pass negatives)
  slice(a = 0, b = this.length) {
    a = Math.min(a, this.length); b = Math.min(Math.max(a, b), this.length);
    if (a === b) return '';
    const x = this.at(a), y = this.at(b - 1);
    const sx = x ? this.ends[x - 1] : 0;
    if (x === y) return this.parts[x].slice(a - sx, b - sx);
    let out = this.parts[x].slice(a - sx);
    for (let k = x + 1; k < y; k++) out += this.parts[k];
    return out + this.parts[y].slice(0, b - this.ends[y - 1]);
  }
  // as String.prototype.lastIndexOf, for one character (the worker's sayBroken looks for the start of a line: an edit
  // that took a string's closing quote threw there -- the bar said "valid", the tree was of the text before)
  lastIndexOf(c, i = this.length - 1) {
    if (!this.length) return -1;
    i = Math.min(Math.max(i, 0), this.length - 1);
    for (let k = this.at(i); k >= 0; k--) { const lo = k ? this.ends[k - 1] : 0, j = this.parts[k].lastIndexOf(c, i - lo); if (j >= 0) return lo + j; }
    return -1;
  }
  // this text with [from, to) replaced by s (0 <= from <= to <= length)
  edit(from, to, s) {
    const parts = [], ends = [];
    let n = 0;
    const put = (p) => { if (p.length) { parts.push(p); ends.push(n += p.length); } };
    let lo = 0, k = 0;
    for (; k < this.parts.length && this.ends[k] <= from; k++) { put(this.parts[k]); lo = this.ends[k]; }
    if (k < this.parts.length) put(this.parts[k].slice(0, from - lo));
    put(s);
    for (; k < this.parts.length; k++) {
      lo = k ? this.ends[k - 1] : 0;
      if (this.ends[k] > to) put(lo >= to ? this.parts[k] : this.parts[k].slice(to - lo));
    }
    const out = new PieceText(parts, ends);
    // (its UTF-8 bytes from this one's, by what changed and a character each side -- a pair may be split or joined there:
    // the whole text counted again at each key was 1.2 ms a MB, 5.5 of one not ASCII)
    if (this.bytes !== undefined) { const a = Math.max(0, from - 1), b = Math.min(this.length, to + 1); out.bytes = this.bytes - utf8Bytes(this.slice(a, b)) + utf8Bytes(out.slice(a, b + out.length - this.length)); }
    return out;
  }
  // many edits at once: [[from, to, s], ...] in this text's offsets, in order and not
  // overlapping -- one pass, its pieces the text between them and each s (an edit() per
  // change copied the piece list each time: Replace all on 100k matches took 118 s).
  // null if they are not in order (the caller edits one by one)
  editMany(changes) {
    const parts = [], ends = [];
    let n = 0, pos = 0;
    const put = (p) => { if (p.length) { parts.push(p); ends.push(n += p.length); } };
    for (const [from, to, s] of changes) {
      if (!(from >= pos && to >= from && to <= this.length)) return null;
      if (from > pos) this.pieceRange(pos, from, put);
      put(s); pos = to;
    }
    if (pos < this.length) this.pieceRange(pos, this.length, put);
    return new PieceText(parts, ends);
  }
  // the pieces of [a, b), each piece's own part (no join), to put
  pieceRange(a, b, put) {
    let k = this.at(a);
    while (a < b) { const lo = k ? this.ends[k - 1] : 0, e = Math.min(this.ends[k], b); put(lo === a && e === this.ends[k] ? this.parts[k] : this.parts[k].slice(a - lo, e - lo)); a = e; k++; }
  }
  toString() { return this.parts.length === 1 ? this.parts[0] : this.parts.join(''); }
}

// the status's "B": UTF-8 bytes, as a file of the text has -- its UTF-16
// length was said ("日本語😀" 13 B, a 21-byte file). ASCII alone: its length
// (one native scan). A PieceText's is kept with it (bytes), and follows its edits
export function utf8Bytes(t) {
  if (typeof t !== 'string') return t && t.parts ? (t.bytes ??= utf8Bytes(t.toString())) : String(t ?? '').length;
  if (!/[^\x00-\x7f]/.test(t)) return t.length;
  let n = t.length;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    if (c < 0x80) continue;
    if (c < 0x800) n += 1;
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < t.length && (t.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 2; i++; } // (a pair: 4 bytes, 2 units)
    else n += 2;
  }
  return n;
}

// the text as one flat string (a PieceText's one copy)
export const flatText = (t) => (typeof t === 'string' ? t : t.toString());
