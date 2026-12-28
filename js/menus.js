// The bar's menus (File / Format / Tools): a button that opens a panel of the
// real controls below it. Click opens and closes; while one menu is open,
// hovering another switches to it; an item click, Esc or a click elsewhere
// closes. Down/Up arrows move through a panel's buttons. A menu that js/fold.js
// has moved into the More panel shows its items inline there (CSS), so every
// handler here ignores a menu inside .morepanel.

// a letter typed in a menu: the focus to the next item whose name starts with
// it, round from the one focused; true if one does
export function typeAhead(list, e) {
  const i = list.indexOf(document.activeElement), ch = e.key.toLocaleLowerCase();
  for (let s = 1; s <= list.length; s++) { const c = list[(i + s) % list.length]; if ((c.textContent || '').trim().toLocaleLowerCase().startsWith(ch)) { e.preventDefault(); c.focus(); return true; } }
  return false;
}
export const isLetter = (e) => e.key.length === 1 && /\S/.test(e.key) && !e.altKey && !e.ctrlKey && !e.metaKey;

export function createMenus(root) {
  const menus = [...root.querySelectorAll('.menu')];
  let openMenu = null;
  let hovered = null; // the menu the pointer's coming onto its button opened
  // (an item double clicked: the menu is gone at the first click, and the second landed on what was under it -- another node
  // selected, the table then of that one, the caret and a word marked in the editor, the shelf's name box left)
  // (and so with every control its own click takes away: an item of More -- two quick Undos on a phone, the second fell on the
  // problems, the keyboard gone -- a panel's ×, a result or a saved document opened, the start page's buttons)
  let tapped = null, eat = false;
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) window.addEventListener(t, (e) => {
    if (t === 'pointerdown') {
      // (a finger's second tap comes down some 5 to 20 px from its first: at 5 it went through)
      // (the same button there again, only drawn anew by its click: pressed twice on purpose)
      const now = e.target.closest ? e.target.closest('button') : null;
      // (or the next one like it, its words another document's: of three quick Undos on the shelf the second did nothing, unsaid)
      eat = !!tapped && !tapped.el.getClientRects().length && !(now && now.className === tapped.el.className && (now.textContent === tapped.text || (now.dataset.id && now.dataset.id === tapped.el.dataset.id))) && !e.button && e.timeStamp - tapped.t < 500 /* (when it was pressed: the page busy with the first, it came here late) */ && Math.hypot(e.clientX - tapped.x, e.clientY - tapped.y) <= (e.pointerType === 'mouse' ? 5 : 30); // (a pen's comes down as far off as a finger's)
      tapped = null;
    }
    if (eat && !(t === 'click' && !e.detail)) { e.preventDefault(); e.stopImmediatePropagation(); return; } // (a click by a key or a script: its own)
    // (the tree's, table's and graph's rows are no such control: drawn again at each click, their second one is meant)
    if (t === 'click') { const el = e.detail && e.target.closest ? e.target.closest('button, .results li') : null; tapped = el ? { el, text: el.textContent, x: e.clientX, y: e.clientY, t: e.timeStamp } : null; }
  }, true);

  const parts = (m) => ({ btn: m.querySelector('.menu-btn'), panel: m.querySelector('.menu-panel') });
  const folded = (m) => !!m.closest('.morepanel');
  const items = (panel) => [...panel.querySelectorAll('button')].filter((b) => !b.hidden && !b.disabled);

  function place(m) {
    const { btn, panel } = parts(m);
    const r = btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    panel.style.top = Math.round(r.bottom + 4) + 'px';
    panel.style.left = '0px';
    const w = panel.offsetWidth;
    panel.style.left = Math.round(Math.max(8, Math.min(r.left, vw - w - 8))) + 'px';
  }
  function close() {
    if (!openMenu) return;
    const { btn, panel } = parts(openMenu);
    panel.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    openMenu.classList.remove('open');
    openMenu = hovered = null;
  }
  function open(m, focusFirst) {
    if (openMenu === m) { if (focusFirst) { const f = items(parts(m).panel)[0]; if (f) f.focus(); } return; } // (opened by the mouse, then Down: the focus stayed on the button)
    close();
    const { btn, panel } = parts(m);
    panel.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    m.classList.add('open');
    openMenu = m;
    place(m);
    if (focusFirst) { const f = items(panel)[0]; if (f) f.focus(); }
  }

  for (const m of menus) {
    const { btn, panel } = parts(m);
    // (not kept from the document: More, open, closes by it where a click gives a button no focus)
    btn.addEventListener('click', (e) => {
      if (folded(m)) return;
      // (File open, then a click on Tools: coming onto it had opened it, and the click shut it)
      if (openMenu === m && hovered === m) { hovered = null; return; }
      if (openMenu === m) close(); else open(m, e.detail === 0); // keyboard activation focuses the first item
    });
    btn.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse' && openMenu && openMenu !== m && !folded(m)) { open(m, false); hovered = m; }
    });
    btn.addEventListener('keydown', (e) => {
      if (folded(m)) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); open(m, true); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); open(m, false); const l = items(panel); if (l.length) l[l.length - 1].focus(); } // (opened on its last item, as a menu button's)
    });
    panel.addEventListener('click', (e) => {
      if (folded(m) || !e.target.closest('button')) return;
      // the item's own handler ran first; if it moved focus (a panel's input),
      // leave it there -- only focus left inside the closing panel returns home
      const stranded = panel.contains(document.activeElement);
      close();
      if (stranded) btn.focus({ preventScroll: true });
    });
    panel.addEventListener('keydown', (e) => {
      if (folded(m)) return;
      // (Left and Right: the next menu in the bar, open on its first item -- a menubar's keys)
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !e.altKey && !e.ctrlKey && !e.metaKey) {
        const bar = menus.filter((x) => !folded(x)); const k = bar.indexOf(m);
        if (bar.length > 1 && k >= 0) { e.preventDefault(); const nx = bar[(k + (e.key === 'ArrowRight' ? 1 : -1) + bar.length) % bar.length]; open(nx, true); }
        return;
      }
      // (a letter: the next item whose name starts with it, as a menu's type-ahead)
      if (isLetter(e)) { typeAhead(items(panel), e); return; }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return; // (Home and End too, as a menu's)
      e.preventDefault();
      const list = items(panel);
      const i = list.indexOf(document.activeElement);
      const n = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : e.key === 'ArrowDown' ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
      if (list[n]) list[n].focus();
    });
  }
  document.addEventListener('click', (e) => { if (openMenu && !openMenu.contains(e.target)) close(); });
  // (the focus Tabbed out of an open menu closes it: it stayed open, under
  // whatever the focus went to)
  document.addEventListener('focusin', (e) => { if (openMenu && !openMenu.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openMenu) { const b = parts(openMenu).btn; close(); b.focus(); e.stopPropagation(); } // (the menu's: the page's Escape closed the panel under it too)
  });
  // (the focus in the panel closed: back to its button -- a phone turned, it fell to the page)
  window.addEventListener('resize', () => {
    if (!openMenu) return;
    const { btn, panel } = parts(openMenu), inside = panel.contains(document.activeElement);
    close();
    if (inside) btn.focus({ preventScroll: true });
  });
  return { close };
}
