// Where the open document's texts are kept, for the question the page asks
// before it goes: a text as it came (a file, a link, a paste) or downloaded is
// kept for good (id null); one on the shelf for as long as its entry is there.
// Every such text, not the last one only: an Undo goes back to any of them.
// The first and the newest are held as they are; the others, past a few
// characters, known by a hash made in pauses (eight texts of 18 MB filled what
// Back may hold; hashed at each question, a 60 MB one stopped the page 0.8 s).
const MAX_TEXTS = 32, SMALL = 65536, SLICE = 1 << 20;

// (line ends aside: the editor holds \n only)
const lf = (t) => (t.includes('\r') ? t.replace(/\r\n?/g, '\n') : t);
const lengthOf = (t) => {
  if (!t.includes('\r')) return t.length;
  let n = t.length; for (let i = t.indexOf('\r\n'); i >= 0; i = t.indexOf('\r\n', i + 2)) n--;
  return n;
};
// (two 32-bit hashes side by side, of the text with \n line ends, a slice at a time)
const HASH0 = { i: 0, a: 0x811c9dc5, b: 0x9e3779b9 };
function hashMore(t, { i, a, b }, max = Infinity) {
  const to = Math.min(t.length, i + max);
  for (; i < to; i++) {
    let c = t.charCodeAt(i);
    if (c === 13) { c = 10; if (t.charCodeAt(i + 1) === 10) i++; }
    a = Math.imul(a ^ c, 16777619); b = Math.imul(b + c, 2654435761); b ^= b >>> 15;
  }
  return { i, a, b, done: i >= t.length ? `${a >>> 0}.${b >>> 0}` : null };
}
const hashOf = (t) => hashMore(t, HASH0).done;

export class Kept {
  constructor() { this.list = []; this.resting = false; this.packing = false; } // ({ n, text and / or hash, ids }, the newest last)
  find(text) {
    this.resting = false;
    const n = lengthOf(text), of = this.list.filter((r) => r.n === n);
    let r = of.find((x) => x.text === text) || of.find((x) => x.text !== undefined && lf(x.text) === lf(text));
    if (r) return r;
    const hashed = of.filter((x) => x.text === undefined); if (!hashed.length) return null;
    const h = hashOf(text); r = hashed.find((x) => x.hash === h) || null;
    // (the one shown now, it seems: held again, the next question is a comparison)
    if (r) { r.text = text; if (r !== this.list[0]) { this.list.splice(this.list.indexOf(r), 1); this.list.push(r); } this.pack(); }
    return r;
  }
  // the places a text is kept in: null, or a shelf entry's id
  where(text) { const r = this.find(text); return r ? [...r.ids] : []; }
  add(text, id = null) {
    if (typeof text !== 'string') return;
    let r = this.find(text);
    if (!r) {
      this.list.push(r = { n: lengthOf(text), text, ids: [] });
      if (this.list.length > MAX_TEXTS) this.list.splice(1, 1); // (the first is the text as it came)
      this.pack();
    }
    if (!r.ids.includes(id)) r.ids.push(id);
  }
  // a Format or a Minify of a kept text is as good as it, where it is kept
  same(from, to) { if (from !== to) for (const id of this.where(from)) this.add(to, id); }
  ids() { return this.list.flatMap((r) => r.ids).filter((id) => id !== null); }
  // (its document left: the newest is not held either)
  rest() { this.resting = true; this.pack(); }
  size() { return this.list.length ? this.list[0].n : 0; } // (characters held once at rest)
  // the texts between made hashes, then let go
  async pack() {
    if (this.packing) return;
    this.packing = true;
    try {
      for (;;) {
        const r = this.list.find((x, i) => i > 0 && (this.resting || i < this.list.length - 1) && x.text !== undefined && x.n > SMALL);
        if (!r) return;
        const text = r.text;
        for (let s = HASH0; r.hash === undefined;) { await new Promise((f) => { setTimeout(f, 0); }); s = hashMore(text, s, SLICE); if (s.done !== null) r.hash = s.done; }
        if (r !== this.list[0] && (this.resting || r !== this.list[this.list.length - 1])) r.text = undefined;
      }
    } finally { this.packing = false; }
  }
}
