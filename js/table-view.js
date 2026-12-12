// json.place table view (M2): a virtualized table for an array of objects.
// Columns and row windows come from the worker (tableWindow); only the visible
// rows are rendered. The main thread holds no tree.
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 24;
const WINDOW = 64;

export function createTable(container, opts = {}) {
  const query = opts.query;
  let parts = [];
  let columns = [];
  let total = 0;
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
  body.addEventListener('scroll', () => requestAnimationFrame(render));

  function rebuildHead() {
    head.replaceChildren(...columns.map((c) => {
      const el = document.createElement('span');
      el.className = 'table-th';
      el.textContent = c;
      return el;
    }));
    head.style.gridTemplateColumns = `repeat(${columns.length}, minmax(120px, 1fr))`;
    layer.style.gridTemplateColumns = head.style.gridTemplateColumns;
  }

  function fetchWindow(from) {
    const key = from;
    if (inflight.has(key)) return;
    inflight.add(key);
    const gen = generation;
    query.table(parts, from, WINDOW).then((res) => {
      inflight.delete(key);
      if (gen !== generation) return;
      columns = res.columns; total = res.total;
      note.hidden = columns.length > 0;
      res.rows.forEach((row, i) => cache.set(from + i, row));
      rebuildHead();
      spacer.style.height = total * ROW_H + 'px';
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
      el.style.gridTemplateColumns = `repeat(${columns.length}, minmax(120px, 1fr))`;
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
      generation++; parts = p; cache.clear(); columns = []; total = 0; note.hidden = true;
      head.replaceChildren(); layer.replaceChildren(); spacer.style.height = '0px';
      body.scrollTop = 0;
      fetchWindow(0);
    },
    clear() { generation++; parts = []; cache.clear(); columns = []; total = 0; note.hidden = true; head.replaceChildren(); layer.replaceChildren(); spacer.style.height = '0px'; },
  };
}