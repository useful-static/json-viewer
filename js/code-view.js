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

// A YAML line, highlighted on its own (a block scalar's or a multi-line
// quoted string's later lines read as plain text): keys, quoted and plain
// scalars (a number, true/false/null/~ by their YAML 1.2 core spellings),
// comments, anchors/aliases/tags and indicators. Flow collections ({ } [ ])
// split plain scalars at commas.
// a plain YAML scalar's token class (the editor's YAML highlighting uses it too)
export const yamlScalarClass = (word) => (YNUM.test(word) ? 'tk-num' : YLIT.test(word) ? 'tk-lit' : 'tk-str');
const YNUM = /^(?:[-+]?(?:0|[1-9][\d_]*)(?:\.[\d_]*)?(?:[eE][-+]?\d+)?|[-+]?\.\d+(?:[eE][-+]?\d+)?|0x[\da-fA-F_]+|0o[0-7_]+|[-+]?\.(?:inf|Inf|INF)|\.(?:nan|NaN|NAN))$/;
const YLIT = /^(?:true|True|TRUE|false|False|FALSE|null|Null|NULL|~)$/;
export function highlightYamlLine(line) {
  if (line.length > 20000) return highlightYamlLine(line.slice(0, 20000)) + esc(line.slice(20000));
  const span = (cls, s) => `<span class="${cls}">${esc(s)}</span>`;
  const n = line.length;
  const sep = (k) => k >= n || line[k] === ' ' || line[k] === '\t';
  let out = '', i = 0, flow = 0;
  // a scalar followed by ": " (or ":" at the end, or in a flow ":," etc.) is a key
  const keyAfter = (k) => { let j = k; while (j < n && line[j] === ' ') j++; return line[j] === ':' && (sep(j + 1) || (flow && ',]}'.includes(line[j + 1]))); };
  if (/^(---|\.\.\.)(\s|$)/.test(line)) { out += span('tk-punc', line.slice(0, 3)); i = 3; }
  while (i < n) {
    const ch = line[i];
    if (ch === ' ' || ch === '\t') { let j = i; while (j < n && (line[j] === ' ' || line[j] === '\t')) j++; out += line.slice(i, j); i = j; continue; }
    if (ch === '#' && (i === 0 || line[i - 1] === ' ' || line[i - 1] === '\t')) { out += span('tk-com', line.slice(i)); break; }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < n) {
        if (ch === '"' && line[j] === '\\') { j += 2; continue; }
        if (line[j] === ch) { if (ch === "'" && line[j + 1] === "'") { j += 2; continue; } j++; break; }
        j++;
      }
      out += span(keyAfter(j) ? 'tk-key' : 'tk-str', line.slice(i, j)); i = j; continue;
    }
    if ('{['.includes(ch)) { flow++; out += span('tk-punc', ch); i++; continue; }
    if ('}]'.includes(ch)) { flow = Math.max(0, flow - 1); out += span('tk-punc', ch); i++; continue; }
    if (ch === ',' && flow) { out += span('tk-punc', ch); i++; continue; }
    if ((ch === '-' || ch === '?' || ch === ':') && sep(i + 1)) { out += span('tk-punc', ch); i++; continue; }
    if (ch === ':' && flow && ',]}'.includes(line[i + 1])) { out += span('tk-punc', ch); i++; continue; }
    if ((ch === '|' || ch === '>') && /^[|>][-+0-9]*(\s|$)/.test(line.slice(i))) { const m = /^[|>][-+0-9]*/.exec(line.slice(i))[0]; out += span('tk-punc', m); i += m.length; continue; }
    if (ch === '&' || ch === '*' || ch === '!') { let j = i + 1; while (j < n && !' \t,[]{}'.includes(line[j])) j++; out += span('tk-punc', line.slice(i, j)); i = j; continue; }
    // a plain scalar: to ": ", " #", or (in a flow) , ] }
    let j = i;
    while (j < n) {
      const c = line[j];
      if (c === ':' && (sep(j + 1) || (flow && ',]}'.includes(line[j + 1])))) break;
      if (c === '#' && (line[j - 1] === ' ' || line[j - 1] === '\t')) break;
      if (flow && ',]}'.includes(c)) break;
      j++;
    }
    let e = j; while (e > i && (line[e - 1] === ' ' || line[e - 1] === '\t')) e--;
    const word = line.slice(i, e);
    const cls = keyAfter(e) ? 'tk-key' : yamlScalarClass(word);
    out += span(cls, word) + line.slice(e, j); i = j;
  }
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
  let highlight = opts.language === 'yaml' ? highlightYamlLine : highlightLine;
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
  container.setAttribute('aria-label', (opts.language === 'yaml' ? 'YAML' : 'JSON') + ' source, read-only');
  container.tabIndex = 0;
  container.addEventListener('scroll', () => requestAnimationFrame(render));
  // Browsers cap an element's height (Chromium 33.5 M px): past MAX_PX the
  // spacer is MAX_PX tall and a scroll position maps to the lines' own offset
  // by their ratio k (tree-view.js does the same); k = 1 below it
  const MAX_PX = 15e6;
  let k = 1;
  function sizeSpacer() {
    const total = lineCount * ROW_H, h = container.clientHeight;
    if (total <= MAX_PX) { k = 1; spacer.style.height = total + 'px'; } else { spacer.style.height = MAX_PX + 'px'; k = (total - h) / (MAX_PX - h); }
  }
  const viewTop = () => (k === 1 ? container.scrollTop : container.scrollTop * k);
  // (the scroll position showing the lines' offset y at the top)
  const scrollToY = (y) => { container.scrollTop = Math.max(0, y) / k; };
  let cursorLine = 0;
  container.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      cursorLine = Math.min(lineCount - 1, Math.max(0, cursorLine + (e.key === 'ArrowDown' ? 1 : -1)));
      selRange = { startLine: cursorLine, endLine: cursorLine };
      const y = cursorLine * ROW_H, top = viewTop();
      if (y < top) scrollToY(y);
      else if (y + ROW_H > top + container.clientHeight) scrollToY(y + ROW_H - container.clientHeight);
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
    sizeSpacer();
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
    if (k !== 1) sizeSpacer(); // (the view's height is in k)
    const top = viewTop(), shift = container.scrollTop - top;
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
      el.style.top = i * ROW_H + shift + 'px';
      el.style.height = ROW_H + 'px';
      el.setAttribute('role', 'listitem');
      el.setAttribute('aria-label', 'line ' + (i + 1));
      const gut = document.createElement('span');
      gut.className = 'code-gutter';
      gut.textContent = i + 1;
      if (errorLines.has(i)) { gut.title = errorLines.get(i).join('\n'); gut.classList.add('err'); }
      const code = document.createElement('span');
      code.className = 'code-text';
      code.innerHTML = highlight(line.length > LINE_CAP ? line.slice(0, LINE_CAP) : line) || '&nbsp;';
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
    // 'json' | 'yaml': how lines are highlighted
    setLanguage(lang) {
      highlight = lang === 'yaml' ? highlightYamlLine : highlightLine;
      container.setAttribute('aria-label', (lang === 'yaml' ? 'YAML' : 'JSON') + ' source, read-only');
      render();
    },
    scrollToOffset(offset) {
      const li = lineOfOffset(offset);
      scrollToY(li * ROW_H - container.clientHeight / 3);
      render();
    },
    selectRange(start, end) {
      selRange = { startLine: lineOfOffset(start), endLine: lineOfOffset(Math.max(start, end - 1)) };
      render();
    },
    clearSelection() { selRange = null; render(); },
    clear() { src = ''; lineStarts = new Int32Array(0); lineCount = 0; errorLines = new Map(); selRange = null; k = 1; spacer.style.height = '0px'; layer.replaceChildren(); },
    get lineCount() { return lineCount; },
  };
}