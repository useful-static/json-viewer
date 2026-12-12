// json.place code view: a virtualized, read-only source view. Only the lines
// in the viewport are rendered; each line is highlighted independently (a JSON
// string never spans a raw newline, so per-line highlighting is exact). The
// gutter marks lint errors; clicking a line reports its source offset.
const COARSE = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const ROW_H = COARSE ? 44 : 20;

// a line shows at most LINE_CAP chars, then how many more there are: a whole
// minified document is one line, and putting 50 MB of it in the page cost
// seconds of layout on every render (the rest is in the editor, or Format)
export const LINE_CAP = 10000;

const TOKEN = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b|([{}\[\],:])/g;

function esc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

export function highlightLine(line) {
  // A pathological single line (a whole compact document on one line) must not
  // run the token regex over megabytes: highlight a prefix, escape the rest.
  if (line.length > 20000) return highlightLine(line.slice(0, 20000)) + esc(line.slice(20000));
  let out = '', last = 0, m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(line))) {
    out += esc(line.slice(last, m.index));
    if (m[1] !== undefined) out += `<span class="${m[2] ? 'tk-key' : 'tk-str'}">${esc(m[1])}</span>` + (m[2] ? esc(m[2]) : '');
    else if (m[3] !== undefined) out += `<span class="tk-num">${esc(m[3])}</span>`;
    else if (m[4] !== undefined) out += `<span class="tk-lit">${esc(m[4])}</span>`;
    else if (m[5] !== undefined) out += `<span class="tk-punc">${esc(m[5])}</span>`;
    last = m.index + m[0].length;
  }
  out += esc(line.slice(last));
  return out;
}

// where each '\n'-separated line starts (as text.split('\n') would cut it):
// a count pass, then a fill pass, so the array is allocated once
export function lineStartsOf(text) {
  let n = 1;
  for (let p = text.indexOf('\n'); p >= 0; p = text.indexOf('\n', p + 1)) n++;
  const starts = new Int32Array(n);
  let i = 1;
  for (let p = text.indexOf('\n'); p >= 0; p = text.indexOf('\n', p + 1)) starts[i++] = p + 1;
  return starts;
}

export function createCode(container, opts = {}) {
  const onOffset = opts.onOffset || (() => {});
  // the text and where each line starts: a visible line is sliced out when it
  // is drawn (one string per line of a formatted 50 MB text held ~170 MB)
  let src = '';
  let lineStarts = new Int32Array(0);
  let lineCount = 0;
  const lineAt = (i) => src.slice(lineStarts[i], i + 1 < lineCount ? lineStarts[i + 1] - 1 : src.length);
  let errorLines = new Map(); // line index (0-based) -> [messages]
  let selRange = null; // {startLine, endLine}

  const spacer = document.createElement('div');
  spacer.className = 'code-spacer';
  const layer = document.createElement('div');
  layer.className = 'code-layer';
  container.append(spacer, layer);
  container.setAttribute('role', 'list');
  container.setAttribute('aria-label', 'JSON source, read-only');
  container.tabIndex = 0;
  container.addEventListener('scroll', () => requestAnimationFrame(render));
  let cursorLine = 0;
  container.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      cursorLine = Math.min(lineCount - 1, Math.max(0, cursorLine + (e.key === 'ArrowDown' ? 1 : -1)));
      selRange = { startLine: cursorLine, endLine: cursorLine };
      const y = cursorLine * ROW_H;
      if (y < container.scrollTop) container.scrollTop = y;
      else if (y + ROW_H > container.scrollTop + container.clientHeight) container.scrollTop = y + ROW_H - container.clientHeight;
      render();
    } else if (e.key === 'Enter' && lineCount) {
      e.preventDefault();
      onOffset(lineStarts[cursorLine] || 0);
    }
  });

  function setSource(text, errors) {
    src = text;
    lineStarts = lineStartsOf(text);
    lineCount = lineStarts.length;
    errorLines = new Map();
    for (const e of errors || []) {
      const li = e.line - 1;
      if (!errorLines.has(li)) errorLines.set(li, []);
      errorLines.get(li).push(`${e.severity === 'warning' ? 'warning' : 'error'}: ${e.message} (col ${e.col})`);
    }
    selRange = null;
    spacer.style.height = lineCount * ROW_H + 'px';
    container.scrollTop = 0;
    render();
  }

  let _cw = 0;
  function charWidth() {
    if (_cw) return _cw;
    const probe = document.createElement('span');
    probe.className = 'code-text';
    probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre';
    probe.textContent = '0'.repeat(100);
    container.append(probe);
    _cw = probe.getBoundingClientRect().width / 100 || 8;
    probe.remove();
    return _cw;
  }

  function render() {
    const top = container.scrollTop;
    const h = container.clientHeight;
    const first = Math.max(0, Math.floor(top / ROW_H) - 4);
    const last = Math.min(lineCount, Math.ceil((top + h) / ROW_H) + 4);
    const frag = document.createDocumentFragment();
    for (let i = first; i < last; i++) {
      const line = lineAt(i);
      const el = document.createElement('div');
      el.className = 'code-row';
      if (errorLines.has(i)) el.classList.add('has-error');
      if (selRange && i >= selRange.startLine && i <= selRange.endLine) el.classList.add('selected');
      el.style.top = i * ROW_H + 'px';
      el.style.height = ROW_H + 'px';
      el.setAttribute('role', 'listitem');
      el.setAttribute('aria-label', 'line ' + (i + 1));
      const gut = document.createElement('span');
      gut.className = 'code-gutter';
      gut.textContent = i + 1;
      if (errorLines.has(i)) { gut.title = errorLines.get(i).join('\n'); gut.classList.add('err'); }
      const code = document.createElement('span');
      code.className = 'code-text';
      code.innerHTML = highlightLine(line.length > LINE_CAP ? line.slice(0, LINE_CAP) : line) || '&nbsp;';
      el.append(gut, code);
      if (line.length > LINE_CAP) {
        const more = document.createElement('span');
        more.className = 'code-more';
        more.textContent = ` … +${(line.length - LINE_CAP).toLocaleString()} more characters (Format splits it into lines)`;
        code.append(more);
      }
      el.addEventListener('click', (ev) => {
        const rect = code.getBoundingClientRect();
        let idx = Math.floor((ev.clientX - rect.left) / charWidth());
        idx = Math.max(0, Math.min(line.length, LINE_CAP, idx));
        onOffset(lineStarts[i] + idx);
      });
      frag.append(el);
    }
    layer.replaceChildren(frag);
  }

  function lineOfOffset(offset) {
    let lo = 0, hi = lineStarts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1; }
    return lo;
  }

  return {
    setSource,
    scrollToOffset(offset) {
      const li = lineOfOffset(offset);
      container.scrollTop = Math.max(0, li * ROW_H - container.clientHeight / 3);
      render();
    },
    selectRange(start, end) {
      selRange = { startLine: lineOfOffset(start), endLine: lineOfOffset(Math.max(start, end - 1)) };
      render();
    },
    clearSelection() { selRange = null; render(); },
    clear() { src = ''; lineStarts = new Int32Array(0); lineCount = 0; errorLines = new Map(); selRange = null; spacer.style.height = '0px'; layer.replaceChildren(); },
    get lineCount() { return lineCount; },
  };
}