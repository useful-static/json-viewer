// JSON Lines: one line's own shape, for the worker that makes the lines one
// array and for the page that writes them back as lines -- one scanner, so
// the comma one puts in is the comma the other takes out

// where a line's value ends: before a comment after it ("{…} // see [x"),
// the spaces before the comment left out, its brackets not counted
export function valueEnd(l) {
  let s = false;
  for (let i = 0; i < l.length; i++) {
    const c = l.charCodeAt(i);
    if (s) { if (c === 92) i++; else if (c === 34) s = false; continue; }
    if (c === 34) s = true; else if (c === 47 && (l.charCodeAt(i + 1) === 47 || l.charCodeAt(i + 1) === 42)) { while (i > 0 && /\s/.test(l[i - 1])) i--; return i; }
  }
  return l.length;
}

// where the comma between two lines is in the first, -1 for none: right
// after its value -- "{…}, // note", the comment after it ("{…} // note,"
// put it inside the comment: a problem of its own, and one more after)
export function separatorAt(l) {
  let k = valueEnd(l);
  while (k > 0 && /\s/.test(l[k - 1])) k--;
  return l[k - 1] === ',' ? k - 1 : -1;
}
