// Where a caret goes when a text is written again with other white space -- a
// Format, a Minify -- found from the two texts alone, so the change and the
// caret go into the editor as one step. (The editor's own mapping put a caret
// inside the replaced span at its edge, and the node selected again after a
// round trip to the worker moved it later: the keys typed between went to the
// start of the document.)
const ws = (c) => c === 32 || c === 10 || c === 13 || c === 9;

// old, next: the span replaced and its replacement; at: the caret in old;
// prev: the character before the span. The place in next, or null when more
// than the white space differs before it.
export function mapCaret(old, next, at, prev = '') {
  let i = 0;
  for (let k = 0; k < at; k++) {
    const c = old.charCodeAt(k);
    if (ws(c)) continue;
    while (i < next.length && ws(next.charCodeAt(i))) i++;
    if (next.charCodeAt(i) !== c) return null;
    i++;
  }
  const before = at > 0 ? old[at - 1] : prev, after = old.charCodeAt(at);
  // (before a token, not in or after one: before the same token)
  if (at < old.length && !ws(after) && before !== '' && (ws(before.charCodeAt(0)) || ',:[{'.includes(before))) {
    while (i < next.length && ws(next.charCodeAt(i))) i++;
  } else {
    // (after white space, a string's too: "two  words" -- past as much of it, where it is there)
    let run = 0; while (run < at && ws(old.charCodeAt(at - 1 - run))) run++;
    for (; run > 0 && i < next.length && ws(next.charCodeAt(i)); run--) i++;
  }
  return i;
}
