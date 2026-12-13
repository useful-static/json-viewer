// json.place: a scroll container whose rows may be taller than a browser lets
// an element be (Chromium 33.5 M px, Firefox ~17.9 M). Past maxPx the spacer
// is maxPx tall and a scroll position maps to the rows' own offset by their
// ratio k; the views (tree-view.js, code-view.js) place rows from top(), so
// each row is its own height still. k = 1 below it.
//
// The rows' top is held, not read back from scrollTop alone: a scrollTop is
// whole pixels (or the screen's), so one set to y / k reads back up to k px
// off -- with k = 48 the row a key moved to was out of view every other step.
// It is read from scrollTop again once the user scrolls (a scrollTop other
// than the one last set). A change of k (a resize, rows opened or closed)
// keeps the same rows at the top.
export function tallScroll(container, spacer, maxPx = 15e6) {
  let k = 1, total = 0, held = 0, setAt = -1;
  const maxTop = () => Math.max(0, total - container.clientHeight);
  // (the rows' offset at the top of the view)
  function top() {
    if (k === 1) return container.scrollTop;
    const st = container.scrollTop;
    if (st !== setAt) { held = st * k; setAt = -1; }
    return Math.min(held, maxTop());
  }
  // (shows the rows' offset y at the top)
  function scrollTo(y) {
    y = Math.max(0, Math.min(y, maxTop()));
    if (k === 1) { container.scrollTop = y; return; }
    held = y; container.scrollTop = Math.round(y / k); setAt = container.scrollTop;
  }
  // (the rows' height in all: the spacer's, and k)
  function size(rowsPx) {
    const before = top(), k0 = k, h = container.clientHeight;
    total = rowsPx;
    if (rowsPx <= maxPx) { k = 1; spacer.style.height = rowsPx + 'px'; } else { spacer.style.height = maxPx + 'px'; k = (rowsPx - h) / (maxPx - h); }
    if (k !== k0) scrollTo(before);
  }
  function reset() { held = 0; setAt = -1; container.scrollTop = 0; }
  return { size, top, scrollTo, reset, get k() { return k; } };
}
