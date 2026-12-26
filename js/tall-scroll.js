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
// A drag of the scrollbar moves it by k; any smaller move -- the wheel, a finger,
// the scrollbar's arrows, Space, a selection drawn past the edge, the browser
// bringing the focus in view -- by its own pixels (times k, a notch passed rows
// never shown), and once it rests the scrollbar is put where the rows are. A change of k (a resize, rows opened or
// closed) keeps the same rows at the top.
const ROOM = 2000; // (px left to scroll before either end, while rows are left: the wheel goes on)
const STEP = 5000; // (a small move's most; a scrollbar's least drag is more. The wheel's may be any: a slow frame's many notches)
const FLING = 20; // (px a ms a finger's swipe goes at most: a slow frame's many swipes too -- a phone's scrollbar dragged goes 700)
export function tallScroll(container, spacer, maxPx = 15e6, signal = undefined) {
  let k = 1, total = 0, held = 0, last = 0, cap = 0, h0 = -1;
  let wheel = false, finger = false, seen = 0, bar = false, coarse = false, touching = false, moved = false, timer = 0;
  let away = false; // (hidden -- the table over the tree: a scrollTop then reads 0 and takes none, so held alone is the place, put back when shown)
  const maxTop = () => Math.max(0, total - container.clientHeight);
  const on = (type, f) => container.addEventListener && container.addEventListener(type, f, { passive: true, signal });
  if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); k = 1; }); // (the view replaced)
  on('wheel', () => { wheel = true; finger = bar = coarse = false; });
  // (its end heard on the row touched: drawn again meanwhile, the row is out of the page and its events do not reach here)
  on('touchstart', (e) => {
    if (!finger) seen = performance.now();
    finger = true; wheel = bar = coarse = false; touching = true;
    const el = e.target, end = (u) => { touching = !!(u.touches && u.touches.length); for (const t of ['touchend', 'touchcancel']) el.removeEventListener(t, end); };
    for (const t of ['touchend', 'touchcancel']) el.addEventListener(t, end, { passive: true });
  });
  on('pointerdown', (e) => { if (e.pointerType !== 'touch') { wheel = finger = coarse = false; bar = e.target === container; if (moved) place(); } }); // (on the pane itself: its scrollbar)
  on('keydown', () => { wheel = finger = bar = false; });
  // (the scrollbar where the rows' offset is)
  function place() {
    clearTimeout(timer); timer = 0;
    if (!container.clientHeight) { away = true; return; }
    const end = cap - container.clientHeight;
    moved = false;
    container.scrollTop = Math.min(Math.max(Math.round(held / k), Math.min(held, ROOM)), end - Math.min(maxTop() - held, ROOM));
    last = container.scrollTop;
  }
  function rest() {
    timer = 0;
    if (k === 1) return;
    if (touching) { timer = setTimeout(rest, 250); return; }
    top(); coarse = false;
    if (moved) place(); else clearTimeout(timer);
  }
  // (the rows' offset at the top of the view)
  function top() {
    if (k === 1) return container.scrollTop;
    if (away || !container.clientHeight) return Math.min(held, maxTop());
    const st = container.scrollTop, h = container.clientHeight, d = st - last;
    if (d) {
      const atEnd = st >= cap - h - 1, now = performance.now(), most = finger ? STEP + FLING * Math.min(3000, now - seen) : STEP;
      last = st; seen = now;
      if (d < 0 && h > h0 && atEnd) { /* (the browser's, the view grown at the end: no scroll) */ }
      else {
        if (bar && !moved && (st <= 0 || atEnd)) held = st <= 0 ? 0 : maxTop(); // (the scrollbar at its end: the rows' too -- not by its arrow held, step by step, with rows still to come)
        else if (wheel || (!coarse && Math.abs(d) <= most)) { held = Math.max(0, Math.min(held + d, maxTop())); moved = true; }
        else { coarse = true; moved = false; held = atEnd ? maxTop() : st * k; }
        if (moved && ((st <= 0 && held > 0) || (atEnd && held < maxTop()))) place();
        else { clearTimeout(timer); timer = setTimeout(rest, 250); }
      }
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
    if (!h && (k > 1 || rowsPx > c)) {
      if (k === 1) held = 0;
      total = rowsPx; h0 = 0; cap = c; k = Math.max(1, rowsPx / c); away = k > 1;
      spacer.style.height = Math.min(rowsPx, c) + 'px';
      return;
    }
    const before = top(), k0 = away ? 0 : k;
    away = false;
    total = rowsPx; h0 = h; cap = c;
    if (rowsPx <= cap) { k = 1; spacer.style.height = rowsPx + 'px'; } else { spacer.style.height = cap + 'px'; k = (rowsPx - h) / (cap - h); }
    if (k !== k0) scrollTo(before);
  }
  function reset() { clearTimeout(timer); timer = 0; held = 0; coarse = moved = false; container.scrollTop = 0; last = container.scrollTop; away = k > 1 && !container.clientHeight; }
  return { size, top, scrollTo, reset, get k() { return k; } };
}
