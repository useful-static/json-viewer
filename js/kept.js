// Where the open document's texts are kept, for the question the page asks
// before it goes: a text as it came (a file, a link, a paste) or downloaded is
// kept for good (id null); one on the shelf for as long as its entry is there.
// Every such text, not the last one only: an Undo goes back to any of them.
const MAX_TEXTS = 8, MAX_CHARS = 200 * 1048576;

// (line ends aside: the editor holds \n only)
const lf = (t) => (t.includes('\r') ? t.replace(/\r\n?/g, '\n') : t);
const sameText = (a, b) => a === b || (a.includes('\r') !== b.includes('\r') && lf(a) === lf(b));

export class Kept {
  constructor() { this.list = []; } // ({ text, ids }, the newest last)
  // the places a text is kept in: null, or a shelf entry's id
  where(text) {
    const out = [];
    for (const r of this.list) if (sameText(text, r.text)) for (const id of r.ids) if (!out.includes(id)) out.push(id);
    return out;
  }
  add(text, id = null) {
    if (typeof text !== 'string') return;
    let r = this.list.find((x) => x.text === text);
    if (!r) {
      this.list.push(r = { text, ids: [] });
      // (the newest two whatever their size: a text forgotten asks once too often, one held for good fills the memory)
      while (this.list.length > MAX_TEXTS || (this.list.length > 2 && this.size() > MAX_CHARS)) this.list.shift();
    }
    if (!r.ids.includes(id)) r.ids.push(id);
  }
  // a Format or a Minify of a kept text is as good as it, where it is kept
  same(from, to) { if (from !== to) for (const id of this.where(from)) this.add(to, id); }
  ids() { return this.list.flatMap((r) => r.ids).filter((id) => id !== null); }
  size() { return this.list.reduce((n, r) => n + r.text.length, 0); }
}
