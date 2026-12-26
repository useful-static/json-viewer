// json.place: a scroll container whose rows may be taller than a browser lets
// an element be (Chromium 33.5 M px of the SCREEN -- 11.2 M at 3 to a CSS px, a
// phone: the last rows past it were never reached; Firefox ~17.9 M). Past the
// cap the spacer is that tall and a scroll position maps to the rows' own
// offset by their ratio k; the views (tree-view.js, code-view.js, table-view.js)
// place rows from top(), so each row is its own height still. k = 1 below it.
//
// The rows' top is held, not read back from scrollTop alone: a scrollTop is
// whole pixels (or the screen's), so one set to y / k reads back up to k px
// off -- with k = 48 the row a key moved to was out of view every other step.
// A drag of the scrollbar moves it by k; the wheel or a finger by its own
// pixels (times k, a notch passed rows never shown), and once it rests the
// scrollbar is put where the rows are. A change of k (a resize, rows opened or
// closed) keeps the same rows at the top.
const ROOM = 2000; // (px left to scroll before either end, while rows are left: the wheel goes on)
const STEP = 5000; // (a frame's move by wheel or finger at most; a scrollbar's least is more)
export function tallScroll(container, spacer, maxPx = 15e6) {
  let k = 1, total = 0, held = 0, last = 0, cap = 0, h0 = -1;
  let fine = false, coarse = false, touching = false, timer = 0;
  const maxTop = () => Math.max(0, total - container.clientHeight);
  const on = (type, f) => container.addEventListener && container.addEventListener(type, f, { passive: true });
  on('wheel', () => { fine = true; coarse = false; });
  on('touchstart', () => { fine = true; coarse = false; touching = true; });
  for (const t of ['touchend', 'touchcancel']) on(t, (e) => { touching = !!(e.touches && e.touches.length); });
  on('pointerdown', (e) => { if (e.pointerType !== 'touch') fine = false; }); // (the scrollbar's, perhaps)
  // (the scrollbar where the rows' offset is)
  function place() {
    clearTimeout(timer); timer = 0;
    const end = cap - container.clientHeight;
    container.scrollTop = Math.min(Math.max(Math.round(held / k), Math.min(held, ROOM)), end - Math.min(maxTop() - held, ROOM));
    last = container.scrollTop;
  }
  function rest() {
    timer = 0;
    if (k === 1) return;
    if (touching) { timer = setTimeout(rest, 250); return; }
    top(); place();
  }
  // (the rows' offset at the top of the view)
  function top() {
    if (k === 1) return container.scrollTop;
    const st = container.scrollTop, h = container.clientHeight, d = st - last;
    if (d) {
      const atEnd = st >= cap - h - 1;
      last = st;
      if (d < 0 && h > h0 && atEnd) { /* (the browser's, the view grown at the end: no scroll) */ }
      else if (fine && !coarse && Math.abs(d) <= STEP) {
        held = Math.max(0, Math.min(held + d, maxTop()));
        if ((st <= 0 && held > 0) || (atEnd && held < maxTop())) place();
        else { clearTimeout(timer); timer = setTimeout(rest, 250); }
      } else { coarse = true; held = atEnd ? maxTop() : st * k; }
    }
    return Math.min(held, maxTop());
  }
  // (shows the rows' offset y at the top)
  function scrollTo(y) {
    y = Math.max(0, Math.min(y, maxTop()));
    if (k === 1) { container.scrollTop = y; return; }
    held = y; place();
  }
  // (the rows' height in all: the spacer's, and k; asked at each draw -- the
  // view's height and the zoom are in it)
  function size(rowsPx) {
    const h = container.clientHeight, c = Math.min(maxPx, Math.floor(30e6 / (globalThis.devicePixelRatio || 1)));
    if (rowsPx === total && h === h0 && c === cap) return;
    const before = top(), k0 = k;
    total = rowsPx; h0 = h; cap = c;
    if (rowsPx <= cap) { k = 1; spacer.style.height = rowsPx + 'px'; } else { spacer.style.height = cap + 'px'; k = (rowsPx - h) / (cap - h); }
    if (k !== k0) scrollTo(before);
  }
  function reset() { clearTimeout(timer); timer = 0; held = 0; coarse = false; container.scrollTop = 0; last = container.scrollTop; }
  return { size, top, scrollTo, reset, get k() { return k; } };
}
