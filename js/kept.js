// Where the open document's texts are kept, for the question the page asks
// before it goes: a text as it came (a file, a link, a paste) or downloaded is
// kept for good (id null); one on the shelf for as long as its entry is there.
// Every such text, not the last one only: an Undo goes back to any of them.
// Known by a hash, not held: eight texts of 18 MB filled what Back may hold.
const MAX_TEXTS = 32;

// (line ends aside: the editor holds \n only)
const lf = (t) => (t.includes('\r') ? t.replace(/\r\n?/g, '\n') : t);
const lengthOf = (t) => {
  if (!t.includes('\r')) return t.length;
  let n = t.length; for (let i = t.indexOf('\r\n'); i >= 0; i = t.indexOf('\r\n', i + 2)) n--;
  return n;
};
// (two 32-bit hashes side by side, of the text with \n line ends)
function hashOf(t) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < t.length; i++) {
    let c = t.charCodeAt(i);
    if (c === 13) { c = 10; if (t.charCodeAt(i + 1) === 10) i++; }
    a = Math.imul(a ^ c, 16777619); b = Math.imul(b + c, 2654435761); b ^= b >>> 15;
  }
  return `${a >>> 0}.${b >>> 0}`;
}

export class Kept {
  constructor() { this.list = []; } // ({ n, text or hash, ids }, the newest last)
  find(text) {
    const n = lengthOf(text); let h = null;
    for (const r of this.list) {
      if (r.n !== n) continue;
      if (r.text !== undefined ? r.text === text || lf(r.text) === lf(text) : r.hash === (h ??= hashOf(text))) return r;
    }
    return null;
  }
  // the places a text is kept in: null, or a shelf entry's id
  where(text) { const r = this.find(text); return r ? [...r.ids] : []; }
  // (hold: the text itself, one the page holds anyway -- no hash of it made at each load)
  add(text, id = null, hold = false) {
    if (typeof text !== 'string') return;
    let r = this.find(text);
    if (!r) {
      this.list.push(r = { n: lengthOf(text), ...(hold ? { text } : { hash: hashOf(text) }), ids: [] });
      if (this.list.length > MAX_TEXTS) this.list.splice(1, 1); // (the first is the text as it came)
    }
    if (!r.ids.includes(id)) r.ids.push(id);
  }
  // a Format or a Minify of a kept text is as good as it, where it is kept
  same(from, to) { if (from !== to) for (const id of this.where(from)) this.add(to, id); }
  ids() { return this.list.flatMap((r) => r.ids).filter((id) => id !== null); }
  size() { return this.list.reduce((n, r) => n + (r.text !== undefined ? r.text.length : 0), 0); } // (characters held)
}
