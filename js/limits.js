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
export const EDIT_DEFAULT_MAX = 10 * 1048576; // a document up to this opens in the editor
// a YAML one up to this, whatever it did on opening: an edit that makes a
// parse error converts the whole YAML again (the yaml library: ~1 MB/s --
// 28 s a key at 10 MiB); a larger one opens read-only, and Edit warns
export const YAML_EDIT_DEFAULT_MAX = 1048576;

export function tooLarge(bytes) {
  // (rounded up, and to more places near the limit: 1 byte over read "100.0 MB")
  const mb = bytes / 1048576;
  let shown = (Math.ceil(mb * 10) / 10).toFixed(1);
  if (Number(shown) <= MAX_TEXT / 1048576) shown = `${MAX_TEXT / 1048576} MB + ${(bytes - MAX_TEXT).toLocaleString('en-US')} bytes`;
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
export function cutText(s, n) {
  if (n <= 0) return '';
  const c = s.charCodeAt(n - 1);
  return n < s.length && c >= 0xd800 && c < 0xdc00 ? s.slice(0, n - 1) : s.slice(0, n);
}
