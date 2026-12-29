// json.place graph view (M3): a horizontal node-link tree rendered as SVG from
// the worker's bounded graph model. x is depth, y is a tidy leaf-order layout.
// Clicking a node selects its path. The pane scrolls for a large graph.
import { cutText, SEL_KIDS } from './limits.js';
import { hiddenRe } from './hidden.js';
const X_GAP = 190, Y_GAP = 34, NODE_W = 150, NODE_H = 26, PAD = 24;
// (in cells: a wide character -- CJK, Hangul, fullwidth, an emoji -- two;
// counted as one, a CJK label ran 154-197 px in the 150 px box)
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
// (by grapheme: a flag cut in half left a lone regional indicator; any
// emoji -- 🀄 past the U+1F300 block too -- two cells)
const SEG = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;
const graphemes = (s) => (SEG ? Array.from(SEG.segment(s), (g) => g.segment) : Array.from(s));
// (a keycap -- 1️⃣, #️⃣ -- is drawn as an emoji too: one cell overflowed the box)
// (an Indic, Burmese or Khmer cluster by its letters and its vowel signs that take room -- "क्षत्रि" is two clusters of
// two and more letters: one cell each, a Hindi value ran out of its box)
const INDIC = /[\u0900-\u0dff\u1000-\u109f\u1780-\u17ff]/, ROOM = /[\p{L}\p{Mc}]/gu;
const cellW = (g) => (WIDE.test(g) || /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(g) ? 2 : INDIC.test(g) ? Math.max(1, (g.match(ROOM) || []).length) : 1);
const cellsOf = (s) => { let w = 0; for (const g of graphemes(s)) w += cellW(g); return w; };
// (only the label's head is segmented: a label is cut to a few cells, and
// all of a 50,000-character one took 1.7 s over 200 keys)
const HEAD = 256;
function cutCells(s, max) {
  if (s.length <= max / 2) return s;
  const long = s.length > HEAD;
  const gs = graphemes(long ? cutText(s, HEAD) : s);
  let w = 0; for (const g of gs) w += cellW(g);
  if (w <= max && !long) return s;
  let out = ''; w = 0;
  for (const g of gs) { const cw = cellW(g); if (w + cw > max - 1) break; w += cw; out += g; }
  // (not inside a hidden character's mark: "a<U+…" -- cut before it, as the table does)
  // (back over a mark cut through -- "<", "<U", "<U+00" -- only: a "<U+ " typed in the value took all of it)
  const lt = out.lastIndexOf('<'); if (lt >= 0 && out.indexOf('>', lt) < 0 && /^<U\+[0-9A-F]{1,6}>/.test(s.slice(lt, lt + 10))) out = out.slice(0, lt);
  return out + '…';
}
// a label as the tree shows text: hidden characters by code point, line
// breaks and tabs as marks (U+202E drew "pay\u202Eusd" as "paydsu"; SVG
// folds spaces: "a  b" was "a b"); a key of spaces or none quoted
const HIDDEN = hiddenRe(); // (hidden.js: the one list)
const shown = (s) => String(s).replace(/\r\n|[\n\r]/g, '⏎').replace(/\t/g, '⇥').replace(HIDDEN, (c) => '<U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + '>');
// (a string as the tree shows it: its text, quoted only when it reads as
// another type -- "10", "null"; it was its JSON, "line1\nline2" and
// "a\u0001b<U+007F>", two notations in one label)
const LOOKS_TYPED = /^(?:|null|true|false|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[+-]?(?:NaN|Infinity)|\{\d+\}|\[\d+\])$/;
const shownStr = (s) => { const x = String(s); return LOOKS_TYPED.test((x.endsWith('…') ? x.slice(0, -1) : x).trim()) ? shown(JSON.stringify(x)) : shown(x); }; // (quoted, its hidden characters marked too: "\ufeff" -- trim() takes a BOM -- drew as "")
// (quoted, shown too: " \u202Eabc" was drawn reversed, "\t" as a tab; a no-break space as itself is " ")
const shownKey = (k) => (/^\s*$/.test(k) || /^\s|\s$/.test(k) ? '"' + shown(k).replace(/\u00a0/g, '<U+00A0>') + '"' : shown(k));
const TIP = 300; // (a tooltip and a node's name cut: a 1 MB key was both, whole, on each of 40 nodes)
const tipCut = (s) => (s.length > TIP ? cutText(s, TIP) + '…' : s);
const MAX_CHARS = 18; // 12px monospace: ~7.2px a char, in NODE_W less 8px each side (21 at 12px: 152 px in a 150 px box)

export function createGraph(container, opts = {}) {
  const onSelect = opts.onSelect || (() => {});
  // (zoom: Ctrl+wheel, or + - 0 -- 0 fits the width; a 150-level graph was
  // 28,738 px wide with no way to see it whole)
  let zoom = 1, gw = 0, gh = 0;
  const applyZoom = () => { if (!gw) return; svg.setAttribute('width', Math.round(gw * zoom)); svg.setAttribute('height', Math.round(gh * zoom)); };
  // (the point under the pointer kept, measured on the drawing itself: the
  // note above it moved the point 65 px in six steps)
  const zoomTo = (z, x = null, y = null) => {
    const old = zoom; zoom = Math.max(0.05, Math.min(3, z)); if (zoom === old) return;
    const r = svg.getBoundingClientRect(), c = container.getBoundingClientRect();
    const px = (x ?? c.left + container.clientWidth / 2) - r.left, py = (y ?? c.top + container.clientHeight / 2) - r.top;
    const k = zoom / old;
    applyZoom(); container.scrollLeft += px * (k - 1); container.scrollTop += py * (k - 1);
  };
  container.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey) || !gw) return;
    e.preventDefault();
    // (by how far it turned: a pinch's many small steps were 15% each, 3x at once)
    const d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    zoomTo(zoom * Math.exp(-Math.max(-300, Math.min(300, d)) * 0.0015), e.clientX, e.clientY);
  }, { passive: false });
  // (fit: all of it in the pane, width and height -- it fitted the width alone,
  // 23 of 200 nodes of a 1000-item array seen; then its top-left shown)
  // (past the least zoom -- a chain 300 deep, 1902 x 4 px at 5%, wider than the pane still, nothing readable: the height
  // fitted, the selected node shown, and said)
  const fit = () => {
    if (!gw) return; const h = container.clientHeight - head.offsetHeight - 8, z = Math.min(1, (container.clientWidth - 8) / gw, h / gh);
    // (a strip under 40 px high -- a chain 60 deep, 632 x 4 px at 5.6% -- is no fit either: nothing on it read)
    const note2 = (msg) => { const s = msg ? msg + (noteBase ? ' — ' + noteBase : '') : noteBase; /* (Fit's own words first: at 360 px the note was cut before them) */ note.hidden = !s; note.title = note.textContent = s; svg.setAttribute('aria-label', s ? `Nodes of the document: ${s}` : 'Nodes of the document'); };
    // (and not under a tenth: 1000 keys fitted at 8.6%, a 37 px column -- the long side scrolls instead. Above it
    // Fit is the whole shape, its labels small: at a fifth 80 keys fitted at 21.7% and 100 went to full size)
    if (z >= 0.1 && gh * z >= 40 && gw * z >= 40) { zoomTo(z); container.scrollTop = 0; container.scrollLeft = 0; note2(''); return; }
    // (too tall as well as too wide: 1000 keys fitted as a 37 px column at 8.6%, "too wide" at 360 px -- the long side scrolls, said as that)
    const tall = gh / Math.max(1, h) > gw / Math.max(1, container.clientWidth - 8);
    // (the other side fitted, when that is readable; else both scroll at full size -- a 40-deep chain with 150 leaves fitted its height at 11.3%)
    let zf = Math.min(1, tall ? (container.clientWidth - 8) / gw : h / gh); const both = zf < 0.1; if (both) zf = 1;
    zoomTo(zf); container.scrollTop = 0; container.scrollLeft = 0;
    const s = svg.querySelector('.selected'); if (s) reveal(s);
    note2(both ? 'too large to fit at a size that can be read — scroll, or move with the arrow keys' : `too ${tall ? 'tall' : 'wide'} to fit at a size that can be read — scroll ${tall ? 'down' : 'sideways'}, or move with the arrow keys`);
  };
  container.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !gw) return;
    if (e.key === 'Escape' && opts.onClose) { e.stopPropagation(); opts.onClose(); } // (the graph alone: on to the page, every open panel closed with it)
    else if (e.target.closest && e.target.closest('.graph-head')) return; // (its buttons' own keys)
    else if (e.key === '+' || e.key === '=') { zoomTo(zoom * 1.25); zoomSaid(); }
    else if (e.key === '-') { zoomTo(zoom / 1.25); zoomSaid(); }
    else if (e.key === '0') { fit(); said(`fitted to the pane — zoom ${Math.round(zoom * 100)}%`); }
    else return;
    e.preventDefault();
  });
  // (two fingers zoom it: on a phone only the root was seen, the page's pinch did nothing to it)
  let pinch = null;
  const span = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  container.addEventListener('touchstart', (e) => { if (e.touches.length === 2 && gw) pinch = { d: span(e.touches), z: zoom }; }, { passive: true });
  container.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    if (!e.cancelable) { pinch = null; return; } // (a one-finger scroll already under way: the browser's -- zoomed too, it ran 7,000 px)
    e.preventDefault();
    zoomTo(pinch.z * span(e.touches) / pinch.d, (e.touches[0].clientX + e.touches[1].clientX) / 2, (e.touches[0].clientY + e.touches[1].clientY) / 2);
  }, { passive: false });
  container.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinch = null; });
  // (buttons, for a pointer with no wheel and no keys: a phone had no way to see more)
  const head = document.createElement('div'); head.className = 'graph-head';
  const zb = (label, text, f) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text; b.setAttribute('aria-label', label); b.title = label; b.addEventListener('click', f); return b; };
  const ctrls = document.createElement('div'); ctrls.className = 'graph-ctrls';
  // (each said: a screen reader heard nothing of a zoom or a Fit)
  // (through the page's own announce when given: written straight, a "copied" just after was cut short)
  const said = (s) => { if (opts.announce) { opts.announce(s, { key: 'graphzoom' }); return; } // (keyed: five clicks said the last zoom, not all five joined)
    const a = document.getElementById('announce'); if (a) { a.textContent = ''; requestAnimationFrame(() => { a.textContent = s; }); } };
  const zoomSaid = () => said(`zoom ${Math.round(zoom * 100)}%`);
  ctrls.append(zb('Zoom out', '−', () => { zoomTo(zoom / 1.25); zoomSaid(); }), zb('Zoom in', '+', () => { zoomTo(zoom * 1.25); zoomSaid(); }), zb('Fit the graph to the pane', 'Fit', () => { fit(); said(`fitted to the pane — zoom ${Math.round(zoom * 100)}%`); }));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'graph-svg');
  svg.setAttribute('role', 'tree'); svg.setAttribute('aria-label', 'Nodes of the document'); // (unnamed, to a reader)
  // (what was drawn, said where the graph is -- a toast gone in 5 s, and the
  // root's "[500]" over 199 children)
  const note = document.createElement('p'); note.className = 'graph-note'; note.hidden = true;
  let noteBase = '';
  head.append(note, ctrls);
  container.append(head, svg);
  // (marked text copied without the isolates drawn around an object's or array's key: "big" went out as U+2068 and "big", unseen.
  // The document's own are drawn as <U+2068>: none of them is one)
  document.addEventListener('copy', (e) => {
    const s = getSelection(); if (e.defaultPrevented || !e.clipboardData || !s || s.isCollapsed || !(container.contains(s.anchorNode) || container.contains(s.focusNode))) return;
    const a = document.activeElement; if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) return; // (a box's own copy)
    const t = String(s); if (/[\u2068\u2069]/.test(t)) { e.clipboardData.setData('text/plain', t.replace(/[\u2068\u2069]/g, '')); e.preventDefault(); }
  });
  const byParts = new Map(); let selKey = null;
  // (the window resized: the selected node shown again -- it was left outside the pane)
  // (only when it was in view: a graph scrolled away from it by hand was taken back on every resize)
  let selShown = false;
  const seen = () => { const g = selKey && byParts.get(selKey); if (!g || !g.isConnected) return false; const r = g.getBoundingClientRect(), c = container.getBoundingClientRect(); return r.bottom > c.top && r.top < c.bottom && r.right > c.left && r.left < c.right; };
  container.addEventListener('scroll', () => { selShown = seen(); }, { passive: true });
  if (typeof ResizeObserver === 'function') { let rt = 0, w0 = -1, h0 = -1; new ResizeObserver(() => { const w = container.clientWidth, h = container.clientHeight; if (w === w0 && h === h0) return; w0 = w; h0 = h; const was = selShown; clearTimeout(rt); rt = setTimeout(() => { const g = selKey && byParts.get(selKey); if (was && g && g.isConnected && container.clientHeight) { reveal(g); selShown = seen(); } }, 150); }).observe(container); }
  // (a step as the worker writes it -- nth 0 left out: a table's pick, {key, nth: 0}, matched no node)
  const pk = (parts) => JSON.stringify((parts || []).map((p) => (p.index !== undefined ? { index: p.index } : p.nth ? { key: p.key, nth: p.nth } : { key: p.key })));

  function setModel(model) {
    const { nodes, links } = model;
    const focusedKey = svg.contains(document.activeElement) ? document.activeElement.dataset.parts : null; // (kept over a redraw: it went to the page)
    svg.replaceChildren(); byParts.clear();
    note.hidden = !model.truncated && !model.from && !model.guess;
    // (started above a deep selection: said -- its first node looked like the root)
    const up = model.from ? `starts ${model.from} level${model.from === 1 ? '' : 's'} down, above the selection; ` : '';
    // (a recovered tree: said, as Search and the table say it -- an "invalid" node stood unexplained)
    // (a nesting past the parser's limit only: said as the limit -- a valid 2000-deep document was said to have syntax errors)
    const guess = model.guess ? (typeof model.guess === 'number' ? `the document nests deeper than ${model.guess} levels, the most this page reads — drawn to there` : 'the document has syntax errors — a guess at what was meant') + (model.truncated || model.from ? '; ' : '') : '';
    if (!note.hidden) note.title = note.textContent = guess + up + (model.truncated ? `${nodes.length} nodes drawn, breadth first, with the selected node and its parents — the tree shows all; nodes marked +N have more not drawn` : model.from ? 'the tree shows all' : '');
    svg.setAttribute('aria-label', !note.hidden ? `Nodes of the document: ${note.textContent}` : 'Nodes of the document'); // (the note whole: on a phone it shows two lines)
    noteBase = note.hidden ? '' : note.textContent; // (Fit's word added to it, not in its place)
    if (!nodes.length) return;
    const children = new Map();
    for (const l of links) {
      if (!children.has(l.source)) children.set(l.source, []);
      children.get(l.source).push(l.target);
    }
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const y = new Map();
    let leaf = 0;
    const roots = nodes.filter((n) => !links.some((l) => l.target === n.id));
    const assign = (id) => {
      const kids = children.get(id) || [];
      if (!kids.length) { y.set(id, leaf++); return y.get(id); }
      const ys = kids.map(assign);
      const avg = (Math.min(...ys) + Math.max(...ys)) / 2;
      y.set(id, avg);
      return avg;
    };
    roots.forEach((r) => assign(r.id));
    const maxDepth = Math.max(...nodes.map((n) => n.depth));
    const width = PAD * 2 + (maxDepth + 1) * X_GAP;
    const height = PAD * 2 + Math.max(1, leaf) * Y_GAP;
    gw = width; gh = height; applyZoom();
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svg.setAttribute('aria-description', 'Ctrl+wheel, + and −, or two fingers zoom; 0 or Fit shows all of it');
    const pos = (n) => ({ x: PAD + n.depth * X_GAP, y: PAD + (y.get(n.id) ?? 0) * Y_GAP });
    // links first (under nodes)
    for (const l of links) {
      const s = pos(byId.get(l.source)), t = pos(byId.get(l.target));
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      const x1 = s.x + NODE_W, y1 = s.y + NODE_H / 2, x2 = t.x, y2 = t.y + NODE_H / 2;
      const mx = (x1 + x2) / 2;
      path.setAttribute('d', `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`);
      path.setAttribute('class', 'graph-link');
      svg.append(path);
    }
    let order = []; // (the nodes in tree order)
    for (const n of nodes) {
      const { x, y: yy } = pos(n);
      const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', 'graph-node t-' + n.type);
      g.setAttribute('transform', `translate(${x},${yy})`);
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('width', NODE_W); rect.setAttribute('height', NODE_H); rect.setAttribute('rx', 5);
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', 8); text.setAttribute('y', 17);
      // a container: its label and size; a scalar: its label, then its value
      // in the value's colour -- MAX_CHARS fit the box, the rest is an ellipsis
      // (the size whole, the key cut before it: "coordinates [5000…" read as 5000)
      const size = n.type === 'object' ? ` {${n.size}}` : n.type === 'array' ? ` [${n.size}]` : '';
      const label = n.depth === 0 && !n.parts.length ? n.label : shownKey(n.label); // (deep, the graph starts at an ancestor: its key)
      const head = cutCells(label, Math.max(4, MAX_CHARS - cellsOf(size))) + size;
      // (the key isolated, FSI..PDI: an Arabic key took the count to its left, "{1} تجربة" -- the tree reads "تجربة {1}")
      const k = document.createElementNS('http://www.w3.org/2000/svg', 'tspan'); k.setAttribute('class', 'graph-key'); k.textContent = size ? '\u2068' + head.slice(0, head.length - size.length) + '\u2069' + size : head; text.append(k); // (a span of its own: isolated from the value)
      if (n.preview !== undefined && cellsOf(head) < MAX_CHARS - 4) { /* (room for some of it: a bare "…" was all of the value) */
        const v = document.createElementNS('http://www.w3.org/2000/svg', 'tspan');
        v.setAttribute('class', 'graph-val');
        const full = n.type === 'string' ? shownStr(n.preview) : String(n.preview), cut = cutCells(full, MAX_CHARS - cellsOf(head) - 1);
        v.textContent = ' ' + cut;
        if (cut === full || cut !== '…') text.append(v); else { v.textContent = ' …'; text.append(v); } // (cut to nothing -- a mark cut through -- not shown; a value that is "…" itself, shown) // (a mark cut back to nothing -- "<U+0000>" -- left a bare "…": not shown)
      } else if (n.preview !== undefined) { if (!size && cellsOf(head) > MAX_CHARS - 2) k.textContent = cutCells(label, MAX_CHARS - 2); const v = document.createElementNS('http://www.w3.org/2000/svg', 'tspan'); v.setAttribute('class', 'graph-val'); v.textContent = ' …'; text.append(v); } /* (the key cut to leave its room: past the box's edge) */ // (a key filling the box: its value left out said by a mark -- it read as a node with none)
      const tip = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      // (its type said: "s: 1" and "n: 1" were one to a reader; children not drawn said)
      const drawn = (children.get(n.id) || []).length, hidden = (n.type === 'object' || n.type === 'array') ? n.size - drawn : 0;
      tip.textContent = (n.preview !== undefined ? `${tipCut(label)}: ${tipCut(n.type === 'string' ? shownStr(n.preview) : String(n.preview))} (${n.type})` : `${tipCut(label)}${size}`) + (hidden > 0 ? ` — ${hidden.toLocaleString('en-US')} not drawn` : '');
      g.append(rect, text, tip);
      if (hidden > 0) { const more = document.createElementNS('http://www.w3.org/2000/svg', 'text'); more.setAttribute('class', 'graph-more'); more.setAttribute('x', NODE_W + 4); more.setAttribute('y', 6); /* (above the links' line at mid-height: struck through at 17) */ more.textContent = `+${hidden.toLocaleString('en-US')}`; g.append(more); }
      g.dataset.parts = pk(n.parts); byParts.set(g.dataset.parts, g);
      if (hidden > 0 && (children.get(n.id) || []).filter((c) => (byId.get(c).pos ?? SEL_KIDS) < SEL_KIDS).length < Math.min(n.size, SEL_KIDS)) g.dataset.kids = '0'; // (its first members, not as many: m0..m10 and m15 left m11 out) // (fewer than a selection draws -- only the child it was reached from: "+2" stayed)
      g.setAttribute('aria-level', String(n.parts.length + 1)); // (the document's level: deep, the graph starts at an ancestor, and its first node said 1)
      // (which have children, and where it stands among its siblings: a reader heard levels only)
      // (expanded only with its children drawn: "false" promised an expand no key does; set
      // size and place the document's own -- the drawn siblings said 198 of 198 for item 601 of 1000)
      if ((n.type === 'object' || n.type === 'array') && drawn > 0) g.setAttribute('aria-expanded', 'true');
      { const pl = links.find((l) => l.target === n.id), par = pl && byId.get(pl.source), sib = pl ? children.get(pl.source) || [] : [n.id], last = n.parts.length ? n.parts[n.parts.length - 1] : null;
        g.setAttribute('aria-setsize', String(par && typeof par.size === 'number' ? par.size : sib.length)); g.setAttribute('aria-posinset', String(typeof n.pos === 'number' ? n.pos + 1 : last && last.index !== undefined ? last.index + 1 : sib.indexOf(n.id) + 1)); }
      g.addEventListener('click', () => onSelect(n.parts)); g.jpParts = n.parts; // (its path, for a copy of the node in focus)
      // (a node clicked: its value is what Ctrl+C takes. What the press marked on its way -- a double click's word, one letter
      // under a hand's tremble -- was copied in its place, unsaid: "zed" for 99. Text marked over several nodes is no click)
      // (nor is text marked in one node by a drag of more than a tremble: that is what was marked, and Ctrl+C takes it)
      let at = null; g.addEventListener('pointerdown', (e) => { at = { x: e.clientX, y: e.clientY }; });
      g.addEventListener('click', (e) => { const s = getSelection(), drawn = e.detail === 1 && at && (Math.abs(e.clientX - at.x) > 4 || Math.abs(e.clientY - at.y) > 4); if (!drawn && s && !s.isCollapsed && container.contains(s.anchorNode)) s.removeAllRanges(); });
      // (by keyboard too: one Tab stop for the graph -- every node was one,
      // 200 for a large graph -- and the arrows move between nodes; Enter
      // or Space selects one)
      g.setAttribute('tabindex', svg.querySelector('[tabindex="0"]') ? '-1' : '0'); g.setAttribute('role', 'treeitem'); /* (its size in words, as the tree's rows say it: "nums [4]" was read as brackets) */ g.setAttribute('aria-label', (n.preview !== undefined ? tip.textContent : `${tipCut(label)}, ${n.type}, ${n.size.toLocaleString('en-US')} ${n.type === 'object' ? (n.size === 1 ? 'key' : 'keys') : (n.size === 1 ? 'item' : 'items')}${hidden > 0 ? ` — ${hidden.toLocaleString('en-US')} not drawn` : ''}`));
      g.addEventListener('keydown', (e) => {
        // (chosen by key: what was marked in another node goes, as at a click -- Chromium and Firefox kept it, and Ctrl+C took that)
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(n.parts); const s = getSelection(); if (s && !s.isCollapsed && container.contains(s.anchorNode)) s.removeAllRanges(); return; }
        // (Left: its parent; Right: its first child -- as a tree's; Up/Down in order)
        const par = links.find((l) => l.target === n.id), kid = (children.get(n.id) || [])[0];
        const rel = e.key === 'ArrowLeft' ? (par ? par.source : null) : e.key === 'ArrowRight' ? (kid ?? null) : undefined;
        const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : e.key === 'Home' ? -Infinity : e.key === 'End' ? Infinity : 0;
        if (!step && rel === undefined) return;
        e.preventDefault();
        // (Up/Down in tree order, parent before its children -- the drawn order is by
        // level: Down from the last top-level node jumped back up to a first child)
        const all = order, i = all.indexOf(g);
        const to = rel !== undefined ? (rel === null ? null : byParts.get(pk(byId.get(rel).parts))) : all[step === -Infinity ? 0 : step === Infinity ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + step))];
        if (!to || to === g) return;
        g.setAttribute('tabindex', '-1'); to.setAttribute('tabindex', '0'); to.focus({ preventScroll: true }); reveal(to); // (not under the head)
      });
      svg.append(g);
    }
    // (in the document in tree order, a parent before its children -- drawn by
    // level, a reader took b and c, under a, for children of the n before them)
    order = []; { const walk = (id) => { order.push(byParts.get(pk(byId.get(id).parts))); for (const c of children.get(id) || []) walk(c); }; for (const m of nodes) if (!links.some((l) => l.target === m.id)) walk(m.id); }
    for (const x of order) svg.append(x);
    if (focusedKey && byParts.has(focusedKey)) { for (const x of svg.querySelectorAll('[tabindex="0"]')) x.setAttribute('tabindex', '-1'); const f = byParts.get(focusedKey); f.setAttribute('tabindex', '0'); f.focus({ preventScroll: true }); }
    select(model.sel || null);
    if (focusedKey && !byParts.has(focusedKey)) { const f = (selKey && byParts.get(selKey)) || svg.querySelector('g[tabindex="0"]'); if (f) f.focus({ preventScroll: true }); } // (the node in focus gone -- an Undo, another document: the selected one, or the first)
    if (!selKey || !byParts.has(selKey)) reveal(svg.querySelector('g.graph-node'));
  }
  // (scrolled into view -- the root of 300 items was 1700 px below it)
  function reveal(g) {
    if (!g) return;
    const r = g.getBoundingClientRect(), c = container.getBoundingClientRect(), top = c.top + head.offsetHeight; // (under the head kept in view: a node there was hidden)
    if (r.top < top || r.bottom > c.bottom) container.scrollTop += r.top - top - (container.clientHeight - head.offsetHeight) / 3;
    if (r.left < c.left || r.right > c.right) container.scrollLeft += r.left - c.left - 24;
  }
  // the selected node marked and shown; false when it is not drawn
  function select(parts) {
    if (selKey && byParts.has(selKey)) { const o = byParts.get(selKey); o.classList.remove('selected'); o.removeAttribute('aria-selected'); }
    selKey = parts ? pk(parts) : null;
    const g = selKey && byParts.get(selKey);
    if (!g) return false;
    // (the one Tab stop with it: a node chosen from Search, Diff or Validate, then Shift+Tab, focused the root, the view scrolled away)
    // (a click too: the focus was in the graph, the stop left on the root)
    if (g.getAttribute('tabindex') !== '0') { for (const x of svg.querySelectorAll('[tabindex="0"]')) x.setAttribute('tabindex', '-1'); g.setAttribute('tabindex', '0'); }
    g.classList.add('selected'); g.setAttribute('aria-selected', 'true'); reveal(g); selShown = seen();
    return g.dataset.kids !== '0'; // (drawn without its first members: false, drawn again with them)
  }

  return {
    setModel, select,
    // (the selected node, as shown: the root was focused 1,464 px above the view)
    focus() { const sel = selKey && byParts.get(selKey), f = sel || svg.querySelector('g[tabindex="0"]'); if (!f) return false; for (const x of svg.querySelectorAll('[tabindex="0"]')) x.setAttribute('tabindex', '-1'); f.setAttribute('tabindex', '0'); f.focus({ preventScroll: true }); reveal(f); return true; },
    clear() { svg.replaceChildren(); byParts.clear(); note.hidden = true; gw = 0; zoom = 1; },
    resetZoom() { zoom = 1; applyZoom(); }, // (another document: at its own size)
  };
}