// json.place table view (M2): a virtualized table for an array of objects.
// Columns and row windows come from the worker (tableWindow); only the visible
// rows are rendered. The main thread holds no tree.
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 24;
const WINDOW = 64;
const MIN_COL = 48, MAX_COL = 320, PAD = 18; // px; PAD: a cell's padding + border

export function createTable(container, opts = {}) {
  const query = opts.query;
  let parts = [];
  let columns = [];
  let total = 0;
  let template = '';
  const cache = new Map();
  const inflight = new Set();
  let generation = 0;

  const head = document.createElement('div');
  head.className = 'table-head';
  const body = document.createElement('div');
  body.className = 'table-body';
  const spacer = document.createElement('div');
  spacer.className = 'table-spacer';
  const layer = document.createElement('div');
  layer.className = 'table-layer';
  body.append(spacer, layer);
  // shown instead of an empty grid when the target is no array
  const note = document.createElement('p');
  note.className = 'table-note';
  note.hidden = true;
  note.textContent = 'Not an array. Select an array (in the tree or the code) to see it as a table.';
  container.append(head, note, body); // (above the body, which takes the pane's height)
  body.addEventListener('scroll', () => { head.scrollLeft = body.scrollLeft; requestAnimationFrame(render); });

  // each column as wide as its header and its first window's cells (clamped);
  // the last one also takes what is left of the pane. The body scrolls across
  // the whole width, and the header follows it.
  let measure = null;
  function textWidth(text, font) {
    if (!measure) measure = document.createElement('canvas').getContext('2d');
    measure.font = font;
    return measure.measureText(text).width;
  }
  function sizeColumns() {
    const cellFont = getComputedStyle(body).font || '12px sans-serif';
    const headFont = getComputedStyle(head).font || cellFont;
    const widths = columns.map((c, j) => {
      let w = textWidth(String(c), headFont);
      for (let i = 0; i < WINDOW; i++) { const row = cache.get(i); if (row && row[j] != null) w = Math.max(w, textWidth(String(row[j]).slice(0, 80), cellFont)); }
      return Math.round(Math.min(MAX_COL, Math.max(MIN_COL, w + PAD)));
    });
    const full = widths.reduce((a, b) => a + b, 0);
    template = widths.map((w, j) => j === widths.length - 1 ? `minmax(${w}px, 1fr)` : `${w}px`).join(' ');
    head.style.gridTemplateColumns = template;
    head.style.paddingRight = (body.offsetWidth - body.clientWidth) + 'px'; // (the body's scrollbar: so both scroll as far)
    layer.style.minWidth = spacer.style.width = full + 'px';
  }

  function rebuildHead() {
    head.replaceChildren(...columns.map((c) => {
      const el = document.createElement('span');
      el.className = 'table-th';
      el.textContent = c;
      return el;
    }));
    sizeColumns();
  }

  function fetchWindow(from) {
    const key = from;
    if (inflight.has(key)) return;
    inflight.add(key);
    const gen = generation;
    query.table(parts, from, WINDOW).then((res) => {
      inflight.delete(key);
      if (gen !== generation) return;
      const fresh = String(res.columns) !== String(columns) || !template;
      columns = res.columns; total = res.total;
      note.hidden = columns.length > 0;
      res.rows.forEach((row, i) => cache.set(from + i, row));
      spacer.style.height = total * ROW_H + 'px'; // (first: the header's padding reads the body's scrollbar)
      if (fresh) rebuildHead();
      render();
    }).catch(() => inflight.delete(key));
  }

  function render() {
    const top = body.scrollTop, h = body.clientHeight;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(total, Math.ceil((top + h) / ROW_H) + 4);
    const frag = document.createDocumentFragment();
    let needFrom = -1;
    for (let i = first; i < last; i++) {
      const row = cache.get(i);
      const el = document.createElement('div');
      el.className = 'table-row';
      el.style.top = i * ROW_H + 'px';
      el.style.height = ROW_H + 'px';
      el.style.gridTemplateColumns = template;
      if (row) {
        el.replaceChildren(...row.map((cell) => {
          const c = document.createElement('span');
          c.className = 'table-td';
          c.textContent = cell;
          c.title = cell;
          return c;
        }));
      } else {
        el.classList.add('pending');
        if (needFrom < 0) needFrom = Math.floor(i / WINDOW) * WINDOW;
      }
      frag.append(el);
    }
    layer.replaceChildren(frag);
    if (needFrom >= 0) fetchWindow(needFrom);
  }

  return {
    setTarget(p) {
      generation++; parts = p; cache.clear(); columns = []; total = 0; template = ''; note.hidden = true;
      head.replaceChildren(); layer.replaceChildren(); spacer.style.height = '0px'; spacer.style.width = '1px'; layer.style.minWidth = '';
      body.scrollTop = 0; body.scrollLeft = 0; head.scrollLeft = 0;
      fetchWindow(0);
    },
    // the same target after an edit: its rows read again where the view is
    // (setTarget starts it over at the top)
    refresh(p) {
      if (JSON.stringify(p) !== JSON.stringify(parts)) { this.setTarget(p); return; }
      generation++; cache.clear(); inflight.clear();
      fetchWindow(Math.floor(body.scrollTop / ROW_H / WINDOW) * WINDOW);
    },
    clear() { generation++; parts = []; cache.clear(); columns = []; total = 0; template = ''; note.hidden = true; head.replaceChildren(); layer.replaceChildren(); spacer.style.height = '0px'; },
  };
}