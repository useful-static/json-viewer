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
    return new PieceText(parts, ends);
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

// the text as one flat string (a PieceText's one copy)
export const flatText = (t) => (typeof t === 'string' ? t : t.toString());
