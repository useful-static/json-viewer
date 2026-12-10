// json.place main (M1.1): the tree lives in the worker; this thread holds only
// the text, small descriptors and the row model. Loads a document (paste, drop,
// file, URL, share fragment), drives the worker, and keeps code, tree, search
// and lint in sync. Nothing is uploaded; inputs are capped.
import { parsePath, formatPath } from './path.js';
import { shareUrl, readShareFragment, SHARE_SOFT_CAP } from './share.js';
import { MAX_TEXT, SHARE_HARD_CAP, tooLarge } from './limits.js';
import { createTree } from './tree-view.js';
import { createCode } from './code-view.js';

const $ = (id) => document.getElementById(id);
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
let reqId = 0;
const pending = new Map();
const REQ_TIMEOUT = 120000;
function rejectAll(err) { for (const [, p] of pending) p.reject(err); pending.clear(); }
worker.onmessage = (e) => {
  const p = pending.get(e.data.id);
  if (!p) return;
  pending.delete(e.data.id); clearTimeout(p.timer);
  if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data);
};
worker.onerror = (e) => rejectAll(new Error('worker error: ' + (e.message || 'unknown')));
worker.onmessageerror = () => rejectAll(new Error('worker message error'));
function ask(cmd, data = {}) {
  const id = ++reqId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('worker timeout on ' + cmd)); }, REQ_TIMEOUT);
    pending.set(id, { resolve, reject, timer });
    worker.postMessage({ id, cmd, ...data });
  });
}

const state = { text: '', rootDesc: null, errors: [], stats: null, selectedPath: null };
const query = {
  children: (parts, from, count) => ask('children', { parts, from, count }),
  locate: (parts) => ask('locate', { parts }).then((r) => r.loc),
};
const code = createCode($('code'), { onOffset: async (off) => { const r = await ask('atOffset', { offset: off }); if (r.hit) tree.select(r.hit.parts); } });
const tree = createTree($('tree'), { query, onSelect: (parts, desc) => selectNode(parts, desc) });

function selectNode(parts, desc) {
  state.selectedPath = formatPath(parts);
  if (desc) { code.selectRange(desc.start, desc.end); code.scrollToOffset(desc.start); }
  $('selpath').textContent = '$' + (state.selectedPath ? '.' + state.selectedPath : '');
}

function applyParsed(res, text, opts = {}) {
  state.text = text; state.rootDesc = res.root; state.errors = res.errors; state.stats = res.stats; state.selectedPath = null;
  $('empty').hidden = true; $('viewer').hidden = false;
  code.setSource(text, res.errors);
  if (opts.keepTree) tree.updateRoot(res.root); else tree.setRoot(res.root);
  renderLint();
  $('status').textContent = `${fmtBytes(res.stats.bytes)} · ${res.stats.nodes.toLocaleString()} nodes · depth ${res.stats.depth}` +
    (res.errors.length ? ` · ${res.errors.length} problem${res.errors.length > 1 ? 's' : ''}` : ' · valid');
  document.title = 'json.place' + (opts.name ? ` — ${opts.name}` : '');
  if (opts.path) tree.select(parsePath(opts.path)); else tree.select([]);
}

async function loadText(text, opts = {}) {
  if (text.length > MAX_TEXT) { tell(tooLarge(text.length)); return; }
  let res;
  try { res = await ask('parse', { text }); } catch (err) { tell(err.message); return; }
  applyParsed(res, text, opts);
}

function renderLint() {
  const errs = state.errors;
  $('lintcount').textContent = errs.length ? `${errs.length}` : '';
  $('lint').hidden = errs.length === 0;
  $('lintlist').replaceChildren(...errs.slice(0, 200).map((e) => {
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
  if (file.size > MAX_TEXT) { tell(tooLarge(file.size)); return; }
  const reader = new FileReader();
  reader.onload = () => loadText(String(reader.result), { name: file.name });
  reader.onerror = () => tell('could not read the file');
  reader.readAsText(file);
}
async function fetchCapped(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const cl = res.headers.get('Content-Length');
  if (cl && Number(cl) > MAX_TEXT) throw new Error(tooLarge(Number(cl)));
  // Known length (or no stream): read whole, then enforce the cap. Streaming
  // is only for an unknown-length response, where the cap must bound the read.
  if (cl || !res.body) {
    const t = await res.text();
    if (t.length > MAX_TEXT) throw new Error(tooLarge(t.length));
    return t;
  }
  const reader = res.body.getReader();
  const chunks = []; let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_TEXT) { reader.cancel(); throw new Error(tooLarge(total)); }
    chunks.push(value);
  }
  const buf = new Uint8Array(total); let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return new TextDecoder().decode(buf);
}
async function loadUrl(url) {
  if (!url) return;
  tell('fetching…');
  try { loadText(await fetchCapped(url), { name: url }); }
  catch (err) { tell(`could not fetch ${url}: ${err.message}. If the host sends no CORS header, download the file and drop it here instead.`); }
}
async function boot() {
  const frag = readShareFragment(location.hash);
  const params = new URLSearchParams(location.search);
  if (frag) {
    try {
      const res = await ask('parseShare', { payload: frag });
      applyParsed(res, res.text, { path: params.get('path') });
    } catch (err) { tell('bad share link: ' + err.message); }
    return;
  }
  const url = params.get('url');
  if (url) { loadUrl(url); return; }
  $('empty').hidden = false;
}

// -- actions ---------------------------------------------------------------
async function doFormat(minify) {
  if (!state.rootDesc) return;
  if (state.errors.some((e) => e.severity === 'error')) { tell('fix the syntax errors before formatting'); return; }
  const keepPath = state.selectedPath;
  let res;
  try { res = await ask('format', { minify, indent: 2 }); } catch (err) { tell(err.message); return; }
  applyParsed(res, res.text, { keepTree: true, path: keepPath });
  tell(minify ? 'minified' : 'formatted');
}
async function doCopy() {
  try { await navigator.clipboard.writeText(state.text); tell('copied'); }
  catch { tell('clipboard blocked — select the text and copy manually'); }
}
function doDownload() {
  const blob = new Blob([state.text], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'document.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function doShare() {
  let payload;
  try { payload = (await ask('share')).payload; } catch (err) { tell(err.message); return; }
  if (payload.length > SHARE_HARD_CAP) { tell('too large to share as a link — download the file and share that instead'); return; }
  const url = shareUrl(location.href.split('#')[0], payload);
  try { await navigator.clipboard.writeText(url); } catch { /* show it anyway */ }
  $('shareurl').value = url; $('share').hidden = false;
  $('sharewarn').hidden = payload.length <= SHARE_SOFT_CAP;
}
function newDoc() {
  state.text = ''; state.rootDesc = null; state.errors = []; state.selectedPath = null;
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
  if (!q || !state.rootDesc) { box.replaceChildren(); return; }
  const res = await ask('search', { query: q });
  box.replaceChildren(...res.matches.slice(0, 200).map((m) => {
    const li = document.createElement('li');
    const path = formatPath(m.parts);
    li.innerHTML = `<span class="sr-path"></span> <span class="sr-kind"></span> <span class="sr-prev"></span>`;
    li.querySelector('.sr-path').textContent = '$' + (path ? '.' + path : '');
    li.querySelector('.sr-kind').textContent = m.kind;
    li.querySelector('.sr-prev').textContent = m.preview;
    li.addEventListener('click', () => tree.select(m.parts));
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
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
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
  limits: { upload: false, maxDocumentMB: MAX_TEXT / 1048576 },
  views: ['code', 'tree'],
  sample: { id: 9001111111140993, note: 'a big integer kept exactly', tags: ['json', 'viewer'], nested: { ok: true, when: null } },
}, null, 2);

applyTheme(localStorage.getItem('jp-theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
boot();