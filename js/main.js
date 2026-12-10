// json.place main: loads a document (paste, drop, file, URL, share fragment),
// drives the worker, and keeps the code view, tree view, search and lint in
// sync. Everything runs in the browser; no document is ever uploaded.
import { nodeAtOffset } from './json-parse.js';
import { parsePath, resolvePath, formatPath, pathOf } from './path.js';
import { encodeShare, decodeShare, shareUrl, readShareFragment, SHARE_SOFT_CAP } from './share.js';
import { createTree } from './tree-view.js';
import { createCode } from './code-view.js';

const $ = (id) => document.getElementById(id);
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let reqId = 0;
const pending = new Map();
worker.onmessage = (e) => {
  const p = pending.get(e.data.id);
  if (!p) return;
  pending.delete(e.data.id);
  if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data);
};
function ask(cmd, data = {}) {
  const id = ++reqId;
  return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); worker.postMessage({ id, cmd, ...data }); });
}

const state = { text: '', root: null, errors: [], stats: null, selected: null, selectedPath: null };

const code = createCode($('code'), { onOffset: (off) => selectOffset(off) });
const tree = createTree($('tree'), { onSelect: (node, path) => selectNode(node, path) });

// -- loading ---------------------------------------------------------------
async function loadText(text, opts = {}) {
  const t0 = performance.now();
  let res;
  try { res = await ask('parse', { text }); }
  catch (err) { tell('parse failed: ' + err.message); return; }
  state.text = text; state.root = res.root; state.errors = res.errors; state.stats = res.stats;
  state.selected = null; state.selectedPath = null;
  $('empty').hidden = true; $('viewer').hidden = false;
  code.setSource(text, res.errors);
  tree.setRoot(res.root);
  renderLint();
  const ms = (performance.now() - t0).toFixed(0);
  $('status').textContent = `${fmtBytes(res.stats.bytes)} · ${res.stats.nodes.toLocaleString()} nodes · depth ${res.stats.depth} · parsed in ${ms} ms` +
    (res.errors.length ? ` · ${res.errors.length} problem${res.errors.length > 1 ? 's' : ''}` : ' · valid');
  document.title = 'json.place' + (opts.name ? ` — ${opts.name}` : '');
  if (opts.path) { const node = resolvePath(state.root, parsePath(opts.path)); if (node) selectNode(node, opts.path); }
  else if (state.root) selectNode(state.root, '');
}

function selectNode(node, path) {
  state.selected = node;
  state.selectedPath = path ?? (state.root ? formatPath(pathOf(state.root, node) || []) : null);
  tree.select(node);
  code.selectRange(node.start, node.end);
  code.scrollToOffset(node.start);
  $('selpath').textContent = state.selectedPath ? '$' + (state.selectedPath ? '.' + state.selectedPath : '') : '$';
}
function selectOffset(off) {
  const node = nodeAtOffset(state.root, off);
  if (node) selectNode(node);
}

function renderLint() {
  const box = $('lint');
  const errs = state.errors;
  $('lintcount').textContent = errs.length ? `${errs.length}` : '';
  box.hidden = errs.length === 0;
  const list = $('lintlist');
  list.replaceChildren(...errs.slice(0, 200).map((e) => {
    const li = document.createElement('li');
    li.className = 'lint-' + e.severity;
    li.textContent = `${e.severity === 'warning' ? '⚠' : '✕'} line ${e.line}, col ${e.col}: ${e.message}`;
    li.addEventListener('click', () => { code.scrollToOffset(e.offset); code.selectRange(e.offset, e.offset + 1); });
    return li;
  }));
}

// -- input routes ----------------------------------------------------------
function openFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => loadText(String(reader.result), { name: file.name });
  reader.onerror = () => tell('could not read the file');
  reader.readAsText(file);
}
async function loadUrl(url) {
  if (!url) return;
  tell('fetching…');
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    loadText(await res.text(), { name: url });
  } catch (err) {
    tell(`could not fetch ${url}: ${err.message}. If the host sends no CORS header, download the file and drop it here instead.`);
  }
}
async function boot() {
  const frag = readShareFragment(location.hash);
  const params = new URLSearchParams(location.search);
  if (frag) {
    try { loadText(await decodeShare(frag), { path: params.get('path') }); }
    catch (err) { tell('bad share link: ' + err.message); }
    return;
  }
  const url = params.get('url');
  if (url) { loadUrl(url); return; }
  $('empty').hidden = false;
}

// -- actions ---------------------------------------------------------------
async function doFormat(minify) {
  if (!state.root) return;
  if (state.errors.some((e) => e.severity === 'error')) { tell('fix the syntax errors before formatting'); return; }
  const keepPath = state.selectedPath;
  const res = await ask('format', { minify, indent: 2 });
  await loadText(res.text, { path: keepPath });
  tell(minify ? 'minified' : 'formatted');
}
async function doCopy() {
  try { await navigator.clipboard.writeText(state.text); tell('copied'); }
  catch { tell('clipboard blocked — select the text and copy manually'); }
}
function doDownload() {
  const blob = new Blob([state.text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'document.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function doShare() {
  const payload = await encodeShare(state.text);
  const url = shareUrl(location.href.split('#')[0], payload);
  try { await navigator.clipboard.writeText(url); } catch { /* show it anyway */ }
  $('shareurl').value = url;
  $('share').hidden = false;
  $('sharewarn').hidden = payload.length <= SHARE_SOFT_CAP;
}
function newDoc() {
  state.text = ''; state.root = null; state.errors = []; state.selected = null;
  code.clear(); tree.clear();
  $('viewer').hidden = true; $('empty').hidden = false; $('lint').hidden = true;
  $('paste').value = ''; $('status').textContent = ''; $('selpath').textContent = '$';
  document.title = 'json.place';
  history.replaceState(null, '', location.pathname);
}

// -- search ----------------------------------------------------------------
let searchTimer = null;
async function runSearch(q) {
  const box = $('searchresults');
  if (!q || !state.root) { box.replaceChildren(); return; }
  const res = await ask('search', { query: q });
  box.replaceChildren(...res.matches.slice(0, 200).map((m) => {
    const li = document.createElement('li');
    const path = formatPath(m.parts);
    li.innerHTML = `<span class="sr-path"></span> <span class="sr-kind"></span> <span class="sr-prev"></span>`;
    li.querySelector('.sr-path').textContent = '$' + (path ? '.' + path : '');
    li.querySelector('.sr-kind').textContent = m.kind;
    li.querySelector('.sr-prev').textContent = m.preview;
    li.addEventListener('click', () => { const node = resolvePath(state.root, m.parts); if (node) selectNode(node, path); });
    return li;
  }));
  if (!res.matches.length) box.innerHTML = '<li class="sr-none">no match</li>';
}

// -- theme / help / tell ---------------------------------------------------
function applyTheme(t) { document.documentElement.dataset.theme = t; localStorage.setItem('jp-theme', t); $('theme').textContent = t === 'dark' ? '☀' : '☾'; }
let tellTimer = null;
function tell(msg) { const el = $('tell'); el.textContent = msg; el.hidden = false; clearTimeout(tellTimer); tellTimer = setTimeout(() => { el.hidden = true; }, 4000); }
function fmtBytes(n) { return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }

// -- wiring ----------------------------------------------------------------
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => { openFile(e.target.files[0]); e.target.value = ''; });
$('new').addEventListener('click', newDoc);
$('format').addEventListener('click', () => doFormat(false));
$('minify').addEventListener('click', () => doFormat(true));
$('copy').addEventListener('click', doCopy);
$('download').addEventListener('click', doDownload);
$('share').addEventListener('click', doShare);
$('shareclose').addEventListener('click', () => { $('share').hidden = true; });
$('theme').addEventListener('click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
$('help').addEventListener('click', () => { $('helpbox').hidden = !$('helpbox').hidden; });
$('helpclose').addEventListener('click', () => { $('helpbox').hidden = true; });
$('searchtoggle').addEventListener('click', () => { const p = $('search'); p.hidden = !p.hidden; if (!p.hidden) $('searchinput').focus(); });
$('searchclose').addEventListener('click', () => { $('search').hidden = true; });
$('searchinput').addEventListener('input', (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(e.target.value.trim()), 120); });
$('linttoggle').addEventListener('click', () => { $('lintlist').hidden = !$('lintlist').hidden; });

$('emptyopen').addEventListener('click', () => $('file').click());
$('emptysample').addEventListener('click', () => loadText(SAMPLE, { name: 'sample.json' }));
$('emptyurlgo').addEventListener('click', () => loadUrl($('emptyurl').value.trim()));
$('paste').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); loadText($('paste').value); } });
$('pastego').addEventListener('click', () => loadText($('paste').value));

window.addEventListener('dragover', (e) => { e.preventDefault(); $('drop').hidden = false; });
window.addEventListener('dragleave', (e) => { if (e.relatedTarget === null) $('drop').hidden = true; });
window.addEventListener('drop', (e) => { e.preventDefault(); $('drop').hidden = true; openFile(e.dataTransfer.files[0]); });
window.addEventListener('paste', (e) => {
  if (document.activeElement === $('paste') || document.activeElement === $('searchinput') || document.activeElement === $('emptyurl')) return;
  const text = e.clipboardData.getData('text');
  if (text && text.trim()) { e.preventDefault(); loadText(text); }
});

window.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  const tag = document.activeElement && document.activeElement.tagName;
  if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); $('file').click(); }
  else if (mod && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').hidden = false; $('searchinput').focus(); }
  else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); doDownload(); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); doFormat(true); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === 'c') { e.preventDefault(); doCopy(); }
  else if (e.key === 'Escape') { $('search').hidden = true; $('helpbox').hidden = true; $('share').hidden = true; }
  else if (e.key === '?' && tag !== 'TEXTAREA' && tag !== 'INPUT') { $('helpbox').hidden = !$('helpbox').hidden; }
});

const SAMPLE = JSON.stringify({
  name: 'json.place', kind: 'viewer', private: true,
  limits: { upload: false, maxDocumentMB: 50 },
  views: ['code', 'tree'],
  sample: { id: 9001111111140993, note: 'a big integer kept exactly', tags: ['json', 'viewer'], nested: { ok: true, when: null } },
}, null, 2);

applyTheme(localStorage.getItem('jp-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
boot();