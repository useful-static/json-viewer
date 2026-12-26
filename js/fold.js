// The bar's fold: the document controls stay one row. When they do not fit,
// the row first drops its labels (icons only, the `compact` class), and then
// moves whole items -- a direct button or a whole menu -- behind a More button
// in priority order (the family bar contract: "the left controls fold into
// menus in priority order; the logo stays visible"). The real elements move,
// so their ids and listeners are unchanged; a folded menu shows its items
// inline in the More panel (CSS).

import { typeAhead, isLetter } from './menus.js';

// first to fold → last to fold; an item not named folds after all of these
// (Undo after Tools and Format: on a phone it was in More, two taps an undo and the keyboard dropped each time)
const FOLD_ORDER = ['redo', 'toolsmenu', 'formatmenu', 'undo', 'edit', 'linttoggle', 'searchtoggle', 'filemenu'];

export function createFold({ row, more, btn, panel }) {
  const items = [...row.children]; // buttons, menus and separators, in row order
  const isItem = (el) => el.tagName === 'BUTTON' || el.classList.contains('menu');
  const rank = (el) => { const i = FOLD_ORDER.indexOf(el.id); return i < 0 ? FOLD_ORDER.length : i; };
  const foldable = items.filter(isItem).sort((a, b) => rank(a) - rank(b));

  const setOpen = (open) => {
    panel.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (open) place();
  };
  const place = () => {
    const r = btn.getBoundingClientRect();
    panel.style.top = Math.round(r.bottom + 4) + 'px';
    const vw = document.documentElement.clientWidth;
    panel.style.right = Math.max(8, Math.round(vw - r.right)) + 'px';
    // under its button, unless that puts its left edge off the screen (a
    // narrow window, the button left of centre): then shifted right to fit
    const w = panel.getBoundingClientRect().width;
    if (vw - parseFloat(panel.style.right) - w < 8) panel.style.right = Math.max(8, Math.round(vw - 8 - w)) + 'px';
  };
  const overflows = () => row.scrollWidth > row.clientWidth + 1;

  // a separator shows only between two shown items, with no other separator
  // shown since the last one (hidden Undo/Redo, or items folded out, would
  // leave two side by side)
  function separators() {
    const kept = [...row.children];
    const shown = (e) => isItem(e) && !e.hidden && !e.classList.contains('folded-out');
    let prev = null; // the last element shown
    for (let i = 0; i < kept.length; i++) {
      const el = kept[i];
      if (isItem(el)) { if (shown(el)) prev = el; continue; }
      const show = prev !== null && isItem(prev) && kept.slice(i + 1).some(shown);
      el.classList.toggle('folded-out', !show);
      if (show) prev = el;
    }
  }
  function refold() {
    // (moving the focused button drops its focus: given back after)
    const focused = row.contains(document.activeElement) || more.contains(document.activeElement) ? document.activeElement : null;
    const seen = (el) => el.getClientRects().length > 0;
    try { fold(); } finally {
      if (focused && focused.isConnected && (document.activeElement !== focused || (!seen(focused) && !focused.hidden))) {
        // (out of sight where it went -- folded into More, closed, or back into its closed menu: the button that opens it;
        // More itself gone, the window wide again: the bar's first)
        const menu = focused.closest('.menu');
        for (const el of [focused, menu && menu.querySelector('.menu-btn'), ...(focused.hidden ? [] : [btn, ...row.querySelectorAll('button')])]) { if (!el || !seen(el)) continue; el.focus({ preventScroll: true }); if (document.activeElement === el) break; }
      }
    }
  }
  function fold() {
    const wasOpen = !panel.hidden;
    for (const el of items) { el.classList.remove('folded-out'); row.appendChild(el); } // all back, in order
    panel.replaceChildren();
    more.hidden = true;
    row.classList.remove('compact');
    if (!overflows()) { separators(); if (wasOpen) setOpen(false); return; }
    row.classList.add('compact'); // icons only
    if (!overflows()) { separators(); if (wasOpen) setOpen(false); return; }
    more.hidden = false; // its button takes room too
    const out = new Set();
    for (const el of foldable) {
      if (!overflows()) break;
      if (el.hidden) continue; // a hidden button takes no room; folding it frees none
      out.add(el);
      el.classList.add('folded-out'); // display:none in the row while measuring
    }
    // the folded items go into the panel in ROW order; a separator whose
    // neighbours on one side are all gone leaves the row with them
    // (Edit/Done, Undo and Redo first: in row order they came after Format and
    // Tools, below a phone's fold -- scrolled to for each undo)
    const first = ['edit', 'undo', 'redo'];
    const order = [...items.filter((el) => first.includes(el.id)), ...items.filter((el) => !first.includes(el.id))];
    for (const el of order) if (out.has(el)) { el.classList.remove('folded-out'); panel.appendChild(el); }
    separators();
    if (wasOpen) place();
  }

  btn.addEventListener('click', () => setOpen(panel.hidden)); // (the document hears it too: a menu open closes)
  // (pressed while typing in the editor, the focus stays there: taken by More, a
  // phone's keyboard dropped for each Undo in it)
  btn.addEventListener('mousedown', (e) => { const a = document.activeElement; if (a && a.isContentEditable) e.preventDefault(); });
  panel.addEventListener('click', (e) => {
    if (!e.target.closest('button')) return;
    const stranded = () => panel.contains(document.activeElement) || document.activeElement === document.body;
    setOpen(false);
    if (stranded()) btn.focus({ preventScroll: true }); // (the focus was in the panel closed: back to More)
  });
  // (as File's: the arrows open it and move through it, the first item focused)
  const shown = () => [...panel.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled && b.offsetParent !== null);
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault(); e.stopPropagation();
    if (e.key !== 'ArrowDown' && !panel.hidden) { setOpen(false); return; } // (Enter on it open: closed, as File)
    setOpen(true);
    requestAnimationFrame(() => { const l = shown(); if (l[0]) l[0].focus(); });
  });
  panel.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (isLetter(e)) { typeAhead(shown(), e); return; } // (as the bar's menus)
    // (Left and Right the item before and after: its items are side by side)
    if (!['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return; // (Home and End as the bar's menus)
    e.preventDefault();
    const l = shown(), i = l.indexOf(document.activeElement);
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : e.key === 'ArrowDown' || e.key === 'ArrowRight' ? (i + 1) % l.length : (i - 1 + l.length) % l.length;
    if (l[n]) l[n].focus();
  });
  document.addEventListener('click', (e) => { if (!panel.hidden && !more.contains(e.target)) setOpen(false); });
  // (as the menus: Tabbed out of, it closes -- it stayed open over the editor)
  document.addEventListener('focusin', (e) => { if (!panel.hidden && !more.contains(e.target)) setOpen(false); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) { const inMore = more.contains(document.activeElement); setOpen(false); if (inMore) btn.focus(); e.stopPropagation(); } // (opened by the mouse, the focus in the editor: it stays there) // (as the menus: the page's Escape closed the Search panel under it too)
  });
  new ResizeObserver(() => refold()).observe(row.parentElement);
  // a direct button's label or visibility can change (Edit ↔ Done, the
  // Problems count, Undo/Redo shown only while editing); each is observed alone,
  // so refold's own moves do not re-trigger it
  const mo = new MutationObserver(() => refold());
  for (const b of items.filter((el) => el.tagName === 'BUTTON')) {
    mo.observe(b, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
  }
  if (document.fonts) document.fonts.ready.then(refold);
  refold();
  return { refold };
}
