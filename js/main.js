// json.place main (M1.1): the tree lives in the worker; this thread holds only
// the text, small descriptors and the row model. Loads a document (paste, drop,
// file, URL, share fragment), drives the worker, and keeps code, tree, search
// and lint in sync. Nothing is uploaded; inputs are capped.
import { parsePath, formatPath, jsonPath, partsKey } from './path.js';
import { placeAfter, grownBy } from './caret-map.js';
import { shownText, jsonShown, noMatchHint } from './fuzzy.js';
import { shareUrl, readShareFragment, SHARE_SOFT_CAP, secretHints } from './share.js';
import { afterComments, MAX_TEXT, SHARE_HARD_CAP, URL_MAX, EDIT_DEFAULT_MAX, YAML_EDIT_DEFAULT_MAX, YAML_VALUE_ERR, tooLarge, firstProblems, cutText, repairNote, usesEnv, countsBytes, gapsSaid } from './limits.js';
import { createTree, showHidden } from './tree-view.js';
import { createCode, LINE_CAP as CODE_LINE_CAP } from './code-view.js';
import { createTable, gridText } from './table-view.js';
import { createGraph } from './graph-view.js';
import { collectTexts, resultDocument } from './tree-query.js';
import { createEditor } from './editor.js';
import { previewLabel } from './preview.js';
import { lateWorker } from './late-worker.js';
import { Kept } from './kept.js';
import { shelfSave, shelfSaveReplacing, shelfList, shelfLoad, shelfDelete, shelfDropOrphan, onShelfChange, textBytes } from './shelf.js';
import { createFold } from './fold.js';
import { createMenus } from './menus.js';
import { looksLikeYaml, sniffYaml, isYamlName, readsLike, mostlyJsonLines } from './yaml.js';
import { listInRow, notJson, problemWords } from './limits.js';
import { jsonAround, holdsJson, jsonIn, insideSaid } from './json-around.js';
import { maybeStartYamlHelpers } from './yaml-helpers.js';
import { looksLikeCsv, looksLikeCsvLoosely, csvDelimiterOfName, startsAsJson, valuesByLine } from './csv-import.js';
import { modKey, keyLetter, MOD } from './keys.js';
import { separatorAt, isOpenLine, decodes } from './jsonl-lines.js';
import { linesSaid, SAID as REPAIR_SAID } from './repair-lines.js';
import { busyAfter } from './busy.js';
import { urlFailText, localTarget, shownUrl, maskUrl } from './url-fail.js';
import { hiddenRe } from './hidden.js';
const NAME_HIDDEN = hiddenRe('g'); // (plainName: what hidden.js counts hidden, taken out of a name)

// Framed by another site (a host that does not send frame-ancestors): the
// page is hidden, a link to open it in its own tab shown, and the rest of
// this module never runs -- no handler, no worker, no service worker (its
// handlers, on a page cleared, threw; its buttons were under another site's
// clicks). A frame of this site's own is the page as it is.
if (framedElsewhere()) {
  for (const el of document.body.children) el.hidden = true;
  const a = document.createElement('a'); a.href = location.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = 'Open json.place in its own tab';
  document.body.append(a);
  window.__jpStarted = true; // (js/boot-check.js: this is the page as meant, not one that failed)
  await new Promise(() => {});
}

const $ = (id) => document.getElementById(id);
let modules = false; // (whether this browser reads a worker's type: one that does not runs a module as a classic script, and it fails)
const worker = new Worker(new URL('./worker.js', import.meta.url), { get type() { modules = true; return 'module'; } });
let reqId = 0;
const pending = new Map();
const REQ_TIMEOUT = 120000;
// A time limit in time awake: a laptop asleep, or a tab the browser froze, past it stopped the work with it -- on waking
// the limit fired first, "worker timeout on parse", a paste not opened, a jq run said not to end. In four parts; a part
// that fires long after its time (the machine slept in it) is given once more. Returns what ends the wait.
function awakeLimit(fn, ms) {
  let left = 4, again = true, t = 0;
  const arm = () => {
    const due = performance.now() + ms / 4;
    t = setTimeout(() => {
      if (again && performance.now() - due > Math.min(5000, ms / 4)) { again = false; arm(); return; }
      again = true;
      if (--left) arm(); else fn();
    }, ms / 4);
  };
  arm();
  return () => clearTimeout(t);
}
function rejectAll(err) { for (const [, p] of pending) p.reject(err); pending.clear(); }
let onStoppable = null; // (the validation running can be stopped: it runs apart)
worker.onmessage = (e) => {
  if (e.data && e.data.validateStoppable) { if (onStoppable) onStoppable(); return; }
  if (e.data.ver !== undefined) workerVer = e.data.ver;
  const p = pending.get(e.data.id);
  if (!p) { if (e.data.ver !== undefined) giveBack(); return; } // (answered after its time limit: the text it left there is not the page's)
  pending.delete(e.data.id); if (p.timer) p.timer();
  if (e.data.error) p.reject(new Error(e.data.error)); else p.resolve(e.data);
};
// (failed, it answers nothing more: every request after refused at once --
// they waited 120 s, the reload toast replaced by "still working")
const WORKER_DEAD = !modules ? 'json.place cannot run in this browser: it lacks module workers — open it in a current browser' : 'the page’s document worker failed — reload the page (Download first to keep your edits)';
let workerDead = false;
worker.onerror = (e) => { workerDead = true; rejectAll(new Error(WORKER_DEAD)); tell(WORKER_DEAD, 0); freshPage(); };
// (WebKit -- Safari -- gives up the worker's file when the page is left before it came, and keeps the page: come back to, it could
// open nothing until reloaded by hand. Nothing opened nor typed here: loaded anew; else said, as any failed worker)
let cameBack = false;
const WORKER_STUCK = 'this page was left while it was starting, and has not started since — if this stays, reload the page and open the document again';
function freshPage(silent = false) { if (cameBack && (workerDead || silent) && modules && !loadGen && !loading && !docOpen() && !unsaved() && !$('emptyurl').value.trim()) location.reload(); } // (an address typed in its box: a reload emptied it)
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  cameBack = true; freshPage();
  // (its file came, a part of it not -- its parser: it answers a ping, and no command ever; "opening…" stood for good. Perhaps
  // slow only: loaded anew while nothing is asked of it, else said)
  if (workerDead || loading || docOpen()) return;
  let said = false; const late = () => { if (workerDead) return; said = true; tell(WORKER_STUCK, 0); }, t = [setTimeout(() => freshPage(true), 1000), setTimeout(late, 10000)], up = () => { t.forEach(clearTimeout); if (said) hideTell(WORKER_STUCK); };
  ask('locate', { parts: [] }, true).then(up, up);
});
// While a command waits, the worker is asked every PING_MS whether it is
// alive (a ping is answered out of its queue, between tasks). No answer in
// PING_WAIT is said -- it may have stopped (ended, out of memory), or be in
// one long step (a repair of a 95 MB text with 630 errors: 57 s), which
// answers nothing while it runs -- and nothing is failed: an answer clears
// the warning. (Failing the waiting commands lost that repair.)
const PING_MS = 5000, PING_WAIT = 30000;
const WORKER_SLOW = 'the page’s document worker has not answered for 30 s — still working, or stopped: if this stays, reload the page (Download first to keep your edits)';
let pingTimer = null, pingOut = 0, warned = false;
function watchWorker() {
  if (pingTimer) return;
  pingTimer = setInterval(() => {
    if (![...pending.values()].some((p) => !p.ping)) { clearInterval(pingTimer); pingTimer = null; return; }
    if (pingOut && ![...pending.values()].some((p) => p.ping)) { pingOut = 0; warned = false; } // (its entry dropped -- a timeout's rejectAll: ask again, warn again)
    if (pingOut) { if (!warned && !workerDead && performance.now() - pingOut > PING_WAIT) { warned = true; tell(WORKER_SLOW, 0); } return; } // (one ping out at a time)
    const id = ++reqId;
    pingOut = performance.now();
    pending.set(id, { resolve() { pingOut = 0; if (warned) { warned = false; hideTell(WORKER_SLOW); } }, reject() { pingOut = 0; }, timer: null, ping: true });
    worker.postMessage({ id, cmd: 'ping' });
  }, PING_MS);
}
worker.onmessageerror = () => rejectAll(new Error('worker message error'));
function ask(cmd, data = {}, endless = false) {
  const id = ++reqId;
  if (workerDead) return Promise.reject(new Error(WORKER_DEAD));
  // (asked of a worker already said not to answer: said again -- "saved as …" had taken the warning's place, and a file
  // opened then did nothing, unsaid, for good)
  if (warned && ($('tell').hidden || $('tell').textContent !== WORKER_SLOW)) tell(WORKER_SLOW, 0);
  return new Promise((resolve, reject) => {
    // (a load includes a download, which takes as long as the network does)
    const timer = cmd === 'load' || endless ? null : awakeLimit(() => { pending.delete(id); warned = false; reject(new Error(`not done in ${REQ_TIMEOUT / 60000} minutes, so given up — the document may be too large for this here`)); }, REQ_TIMEOUT); // (warned again: its message replaced the warning) // ("worker timeout on csv" named a thing of the page's own)
    pending.set(id, { resolve, reject, timer });
    watchWorker();
    maybeStartYamlHelpers(worker, cmd, data);
    worker.postMessage({ id, cmd, ...data });
  });
}

// kind: the document's language, 'json' | 'yaml' (the worker says which; a
// YAML document is shown, edited, saved and shared as YAML)
const state = { kind: 'json', text: '', rootDesc: null, errors: [], stats: null, selectedPath: null, selectedParts: [], tableView: false, graphView: false, editMode: false };
const query = {
  children: (parts, from, count) => ask('children', { parts, from, count }),
  locate: (parts) => ask('locate', { parts }).then((r) => r.loc),
  locateAll: (items) => ask('locateAll', { items }).then((r) => r.locs),
  // (said when it takes a while: the table of a 100 MB text stood empty for a second)
  table: (parts, from, count) => { const done = busyAfter($('status'), 'reading the table…', 250, $('loadbar')); return ask('table', { parts, from, count }).finally(done); },
};
let code = null;
// (a timing mark kept once by name, the last: each load added its own, and
// a long session held thousands)
const mark = (name) => { performance.clearMarks(name); performance.mark(name); };
// (a no-match said on its own timer, 750 ms after the last key -- the shared announce timer held every other message
// with it, "copied value" 800 ms late -- and dropped by a move or another document: said after either, of neither)
// (and by Escape, or the focus gone from the tree before it was said; said, it goes with the next move)
let taTimer = 0, taSaid = '';
const taDrop = () => { clearTimeout(taTimer); if (taSaid) hideTell(taSaid); taSaid = ''; };
$('tree').addEventListener('keydown', (e) => { if (e.key === 'Escape') taDrop(); });
let tellAt = 0; // (when the toast was last set: one older than a load or New is of what came before)
// (a toast older than the action that starts a load or New is hidden: "the gzip file is cut short", "too large"
// stood over the next document and the start page; one this action said just now -- "2 items dropped" -- stays)
const hideOldTell = () => { const t = document.getElementById('tell'); if (t && !t.hidden && Date.now() - tellAt > 50) t.hidden = true; /* (50: what the action said in its own task; a failure 200 ms before stood over the next document) */ };
// (as the messages say it: on touch the button's name, there being no Ctrl+Z to press)
const UNDO = matchMedia('(pointer: coarse)').matches ? 'Undo' : MOD + '+Z';
const tree = createTree($('tree'), { query, onSelect: (parts, desc, behind) => { taDrop(); if (behind) pickBehind(parts, desc, behind); else selectNode(parts, desc); }, onNoMatch: (w, unseen) => { if (w == null) { taDrop(); return; } clearTimeout(taTimer); const n = tellCount; taTimer = setTimeout(() => { if (tellCount === n && $('tree').contains(document.activeElement)) tell(taSaid = `no key starting with “${w}”${unseen ? ' among the rows looked at — Search (' + MOD + '+F) finds any' : ''}`, 4000); }, 750); } }); // (on the screen too: only a screen reader was told) // (not over what was said since the key -- "copied value", "saved as", New's; and gone once a key is found)
// (a cell picked: the member, or its row when it holds a container or is none
// -- the table kept on this array while the tree selects it)
let tablePick = null;
// a cell's node: the member, or its row's item (a scalar item, a nested value, no such key)
// (copy: the member even when it is a container -- picked, a nested cell selects its row)
function cellNode({ parts, row, col, index, text, rowsMode }, copy = false) {
  const item = [...parts, { index: row }];
  const nested = !copy && (/^[[{]\d+[\]}]$/.test(text) || text === '');
  const at = rowsMode ? (nested || index < 0 ? item : [...item, { index }]) : col === null || nested ? item : [...item, { key: col }];
  // (a repeated key: its last member, the one the cell shows)
  return { item, at, want: at.length > item.length ? ask('lastParts', { parts: [...at.slice(0, -1).map((p) => (p.index !== undefined || p.nth !== undefined ? p : { key: p.key, nth: 0 })), at[at.length - 1]] }).then((r) => (r && r.parts) || at, () => at) : Promise.resolve(at) };
}
const table = createTable($('tablepane'), { query, onNotArray: async (note) => {
  // (the arrays there are, to press: a document whose top is an object -- most are -- showed no table and named none)
  const gen = loadGen, was = note.textContent; let r; try { r = await ask('arrays'); } catch { return; }
  if (gen !== loadGen || note.hidden || note.textContent !== was) return;
  const arrs = r.arrays;
  if (!arrs) { note.textContent = state.len ? 'Nothing to show — the document holds no value: see the problems listed.' : 'The document is empty — nothing in it to show.'; return; } // (emptied with the table open: no list came, and this threw -- "select an array" stood over no document)
  // (none to select: "select an array" could not be done)
  if (!arrs.length && !r.cut) { note.textContent = 'Not an array, and no array with items is in this document — the table shows arrays only. Table again, or Esc, closes it.'; return; }
  if (!arrs.length) { if (r.cut) note.textContent = 'Not an array, and the document is too large to look for its arrays here. Select one in the tree or the code.'; return; }
  // (which are counted, said: "The largest of 8 arrays in this document" named seven of 1 item, $.groups[0].members of 50 unsaid)
  note.textContent = `Not an array. ${r.cut ? 'Some arrays' : r.of > arrs.length ? `The largest of ${r.of.toLocaleString('en-US')} arrays` : 'Arrays'} with items in this document, not counting any inside another array: `;
  for (const n of arrs) { const b = document.createElement('button'); b.type = 'button'; b.className = 'preview-load'; b.textContent = `${cutLabel(jsonPath(n.parts), 80)} [${n.size.toLocaleString('en-US')}]`; b.addEventListener('click', () => { Promise.resolve(tree.select(n.parts)).then(() => $('tablepane').focus()); }); note.append(b, ' '); }
}, onClose: () => { if (state.tableView) { toggleTable(); $('tree').focus(); } }, onCopyEmpty: () => tell('the cell is empty (no such member) — nothing copied'), onCopy: (cell) => {
  // (a string as its text, any other value as its JSON -- as a spreadsheet takes a
  // cell. The text shown is already on the clipboard (table-view.js): written over
  // when the value is read, kept when it is not or the clipboard refuses)
  if (loading) { copySeq++; tell(`copied the cell as shown${String(cell.text).endsWith('…') ? ', cut short' : ''} — another document is being opened`); return; } // (the worker's next answer is of that one: its cell went over this one's on the clipboard)
  const gen = loadGen, seq = ++copySeq, c = cellNode(cell, true);
  // (a scalar item is its row's one cell -- "value", or column 1 of rows: that member is none, the item is)
  const itself = cell.rowsMode ? cell.index === 0 : cell.col === 'value';
  const json = (p) => ask('nodeJson', { parts: p }).then((r) => (r && r.text != null ? r.text : null));
  c.want.then(json).then((j) => (j == null && itself ? json(c.item) : j)).then((j) => {
    if (gen !== loadGen || seq !== copySeq) return; // (another copy asked meanwhile: that one stays on the clipboard)
    // (an unpaired surrogate: the clipboard holds U+FFFD for it -- "copied cell" said nothing of it)
    const copied = (s) => (typeof s === 'string' && typeof s.isWellFormed === 'function' && !s.isWellFormed() ? 'copied cell — an unpaired surrogate in it is U+FFFD on the clipboard (Copy the document keeps it as an escape)' : 'copied cell');
    if (j == null) { tell(copied(cell.text)); return; }
    let v = j; if (j[0] === '"') { try { v = JSON.parse(j); } catch {} }
    // (said on success too, as before: a copy that worked was silent)
    if (v === cell.text) { tell(copied(v)); return; }
    const put = toClipboard(v), mine = copySeq, still = () => gen === loadGen && mine === copySeq; // (a slow clipboard said meanwhile)
    put.then(() => { if (still()) tell(copied(v)); }, () => { if (still()) tell('copied the cell as shown — the clipboard did not take its whole value'); });
  }, () => {});
}, onPick: (cell) => {
  const { item, at, want } = cellNode(cell), from = codeMoves();
  tablePick = { arr: cell.parts, row: cell.row };
  want.then((p) => tree.select(p, { from })).then((d) => (d || at === item ? d : tree.select(item, { from }))).then((d) => { if (!d) tablePick = null; }, () => { tablePick = null; }); // (nothing selected: not left for the next selection to take)
}, onCopyBlock: (rows0, cut = null) => { // (cut: a drag that scrolled -- its rows, of how many, its columns, the rows on the clipboard already; rows0 may be a promise of them)
  // (several cells: the text shown is on the clipboard already, as onCopy's; written over by their
  // values. A string a spreadsheet would run as a formula has a ' first, as in Export CSV, and that is said)
  // (as one cell's. Of a block longer than the rows held here only those are on the clipboard: 64 of 5,000 marked, said as "the cells")
  if (loading) { copySeq++; Promise.resolve(rows0).catch(() => {}); const few = cut && cut.have < cut.of; tell(few && !cut.have ? 'nothing copied — another document is being opened' : `copied ${few ? `only ${cut.have.toLocaleString('en-US')} of the ${cut.of.toLocaleString('en-US')} rows marked` : 'the cells'} as shown, long values cut — another document is being opened`, 8000); return; }
  const gen = loadGen; let seq = ++copySeq, quoted = 0, drops = 0; const texts = [];
  // (007 pasted into a spreadsheet is 7, 3/4 a date: said, by csv.js's rule, as Export CSV says it)
  const seen = (s, text) => { texts.push([s, text]); return s; };
  const json = (p) => ask('nodeJson', { parts: p }).then((r) => (r && r.text != null ? r.text : null));
  const safe = (s) => (/^[=+\-@\t\r]/.test(s) && !/^-\d[\d.,]*(?:[eE][+-]?\d+)?$/.test(s) ? (quoted++, "'" + s) : s);
  const value = async (cell) => {
    if (!cell || cell.text === '') return cell;
    if (cell.head) return { text: safe(cell.text) }; // (a key is the document's as a value is: "@id", "=HYPERLINK(…)")
    const c = cellNode(cell, true); let j = await c.want.then(json);
    if (j == null && (cell.rowsMode ? cell.index === 0 : cell.col === 'value')) j = await json(c.item);
    if (j == null) return cell;
    if (j[0] !== '"') return { text: seen(j, false) };
    let s; try { s = JSON.parse(j); } catch { return { text: j }; }
    return { text: safe(seen(s, true)) };
  };
  const n = (k, w) => `${k.toLocaleString('en-US')} ${w}${k === 1 ? '' : 's'}`, size = `${cut && cut.of > cut.rows ? `the first ${cut.rows.toLocaleString('en-US')} of ` : ''}${n(cut ? cut.of : rows0.length, 'row')} × ${n(cut ? cut.cols : rows0[0].length, 'column')}${cut && cut.of > cut.rows ? ' (1,500 cells at most)' : ''}`;
  Promise.resolve(rows0).then((rows) => Promise.all(rows.map((r) => Promise.all(r.map(value))))).then(async (vals) => {
    if (gen !== loadGen || seq !== copySeq) return;
    const put = toClipboard(gridText(vals)); seq = copySeq; await put; await import('./csv.js').then((m) => { drops = texts.filter((x) => m.sheetReads(...x)).length; }, () => { /* (not said) */ }); // (a slow clipboard said meanwhile; the copy counted there is this one)
    if (gen === loadGen && seq === copySeq) tell(`copied ${size}, for a spreadsheet${quoted ? ` — ${n(quoted, 'cell')} that would run as a formula ${quoted === 1 ? 'has' : 'have'} a ' put first` : ''}${drops ? ` — a spreadsheet may change ${n(drops, 'cell')} (007 to 7, digits past the 15th to 0, 3/4 to a date, 12E3 to 12000): paste into cells set to Text to keep ${drops === 1 ? 'it' : 'them'}` : ''} — Export CSV has the whole table`, 8000);
  }).catch(() => { if (gen === loadGen && seq === copySeq) tell(cut && cut.have < cut.rows ? `the clipboard did not take the ${n(cut.rows, 'row')} — ${cut.have ? `only the ${cut.have.toLocaleString('en-US')} held here are on it, as shown` : 'nothing copied'}; Export CSV has the whole table` : `copied ${size} as shown — long values are cut; Export CSV has them whole`, 8000); });
} });
const graph = createGraph($('graphpane'), { announce: (s, o) => announce(s, o), onSelect: (parts) => tree.select(parts), onClose: () => { if (state.graphView) toggleGraph(); } });

// A document up to EDIT_DEFAULT_MAX opens in the CodeMirror editor; a larger
// one opens in the fast read-only virtualized view, and editing it is opt-in
// (the Edit toggle): the editor's copy of a large document costs ~6x its size
// in memory and a fill of ~0.75-1 s at 50 MB (tests/perf-probe.sh EDIT=1),
// which a reader should not pay. Edits re-parse in the worker
// (debounced) from the CHANGES alone: the worker holds the text it last parsed and patches it, so a pause in typing neither
// builds the whole document as a string nor copies it across (at 50 MB those
// two cost ~0.5 s of frozen page). While editing, state.text is null and
// currentText() reads the editor; the whole text goes over only if the
// worker's copy is stale.
// the same document parsed again from a text of it (its kind kept)
const reparse = (text, kind = state.kind) => ask('parse', { text, yaml: kind === 'yaml' });
let editTimer = null, formatHold = 0;
function scheduleEdit() {
  { const t = $('tell'); if (!t.hidden && /^(?:(?:already )?(formatted|minified|repaired|replaced)\b|nothing to repair\b|no problems in this document)/.test(t.textContent)) t.hidden = true; } /* ("already minified" stood over re-formatted text) */ // (the text changed since -- typed, undone, redone: "formatted" no longer says what it is)
  searchEdit++; { const box = $('searchresults'); if (box.children.length && box.dataset.q) box.dataset.stale = '1'; } $('transformresults').dataset.stale = '1'; // (stale from the key: a row clicked before the re-parse selected the text where its node was)
  clearTimeout(editTimer);
  editTimer = setTimeout(sendEdits, 300);
  if (!$('insightpanel').hidden) { $('insightbody').classList.add('insight-stale'); $('insightbody').setAttribute('aria-busy', 'true'); } // (marked at the key: the value before it showed unmarked until the edit's parse came back; asked again after it -- asked at the key too, each edit was read twice)
}
// One edit in flight at a time: changes made meanwhile collect in the editor
// and go together when it lands (a YAML edit that converts the whole text
// takes seconds on a large one; each queued alone would convert it again).
// A caller awaiting this has every change so far applied -- after a Format
// under way, as typing during one is held until it ends (an export, Share
// or Repair then reads the text with that typing in it).
let flushing = null, formatRun = null, editsSent = 0, newGen = 0, followP = null;
async function flushEdits() {
  while (formatRun) await formatRun;
  return sendEdits();
}
// (Format's own: the edits so far, not waiting for itself)
async function sendEdits() {
  clearTimeout(editTimer);
  if (flushing) { await flushing; return sendEdits(); }
  flushing = flushOnce();
  try { await flushing; } finally { flushing = null; }
}
async function flushOnce() {
  if (!code || !code.isEditor) return;
  sentNow = null; // (the last edit's is in: a node picked while the next one waits here was moved by it twice)
  if (followP) { await followP; if (!code || !code.isEditor) return; } // (first: a load, a Format or a composition begun while it was asked is checked after it)
  if (loading) { dropEdits(); return; }
  if (formatHold) return; // (held in the editor while the worker formats: doFormat sends them)
  // (a composition under way: its text is not typed yet -- sent, the worker read "にほ" before the commit; its end sends, as onChange waits for it)
  if (code.composing) { clearTimeout(editTimer); editTimer = setTimeout(sendEdits, 300); return; }
  let wholeLen = null;
  const delta = code.takeChanges();
  if (!delta) { if ($('insightbody').classList.contains('insight-stale')) insightFollows(); if (marked) settleMark(); return; } // (nothing changed after all: the mark put at the key taken off -- only then: every JSONPath run re-read the panel)
  editsSent++; const sent = sentNow = [delta.changes]; for (const l of copyLogs) l.push(delta.changes);
  const gen = newGen;
  mark('jp:reparse-start');
  let res;
  // which path ran, counted on <html data-reparse-delta/-full/-spliced> for the tests:
  // a fallback hides a broken patch, so a test asserts it did not happen
  const count = (k) => { const d = document.documentElement.dataset; d[k] = String(Number(d[k] || 0) + 1); };
  try {
    // (said past a second: an anchor typed in a 20 MB YAML converts it all again -- 11 s, "valid" and the old tree, unsaid)
    { const unbusy = busyAfter($('status'), 're-reading the edited text…', 1000, $('loadbar')); try { res = await ask('edit', { ...delta, ver: docVer }); } finally { unbusy(); } }
    if (res.stale) {
      // (a new text is going in -- a load under way, or its fill -- it brings
      // its own parse: the editor's text, the old one's, sent now would be
      // parsed after it and win. A reply, stale or not, that went before the
      // load is applied: the load's own comes after it, and one that fails
      // leaves this edit's text as the document)
      if (loading) { droppedEdits = true; return; }
      // (the whole text holds the changes typed since this edit was taken:
      // sent again after it, they were applied twice)
      // (Done pressed since, or Edit again: the text held has this edit in it -- let go here, the worker never had it,
      // and the Format waiting on it wrote the text from before it over the typing)
      if (code.isEditor) { const more = code.takeChanges(); if (more) { sent.push(more.changes); for (const l of copyLogs) l.push(more.changes); } }
      const held = currentText(), whole = code.isEditor ? toLF(held) : held;
      count('reparseFull'); wholeLen = whole.length; res = await reparse(whole);
    }
    else { count('reparseDelta'); if (res.spliced) count('reparseSpliced'); } // spliced: only the container around the edit re-parsed
  } catch (err) { tell(err.message); return; }
  mark('jp:reparse-parsed');
  if (gen !== newGen) return; // (New since: the empty page stays empty -- the old document came back on it)
  if (res.editMs) { const d = document.documentElement.dataset; d.editMs = (d.editMs ? d.editMs.split(';').slice(-19).join(';') + ';' : '') + JSON.stringify({ ...res.editMs, ...(res.yamlMs ? { yaml: res.yamlMs, spliced: res.yamlSpliced } : null) }); } // (the perf probe)
  const selD = state.selectedDesc, selP = state.selectedParts;
  applyParsed(res, null, { fromEdit: true, keepTree: true, len: wholeLen ?? delta.len, sent });
  mark('jp:reparse-applied');
  // (the selected node followed by its text: "new" put in before $[2] "c" left $[2] selected, now "b" -- its start
  // moved by the changes before it; one inside it or around it leaves the path as it is)
  if (selD && typeof selD.start === 'number' && typeof selD.end === 'number' && selP && selP.length) {
    let shift = 0, touched = false; const e0 = editsSent;
    for (const changes of sent) { const s = selD.start + shift, e = selD.end + shift; for (const [from, to, ins] of changes) { if (to <= s) shift += ins.length - (to - from); else if (from < e) touched = true; } }
    if (!touched && shift) {
      const want = selD.start + shift, at = selP;
      // (asked before any later edit, so of this edit's text: typing queued meanwhile goes after it, waiting on it)
      followP = nodeAt(want, selD.end + shift, at.length).then((n) => {
        if (gen !== newGen || e0 !== editsSent || partsKey(state.selectedParts || []) !== partsKey(at) || !n) return;
        if (partsKey(n.parts) !== partsKey(at)) caretNode({ hit: n }, false, true);
      }, () => {}).finally(() => { followP = null; });
    }
  }
  if (marked) settleMark();
}
// A new document is going to the worker: the edits not yet sent are to the
// one it replaces -- sent after its parse they would land on the new text
// (its length the old one's: applied to it, silently). So while it loads,
// edits are dropped, those the editor registers late too (CodeMirror reads
// typing on its next DOM flush); a load that fails leaves the old text in
// the editor, which then goes over whole.
let loading = 0, loadGen = 0, droppedEdits = false;
let preHeld = null; // (a Repair's, Format's or Replace's Undo while a load runs: given back when nothing was opened -- a picture dropped by mistake took "Ctrl+Z puts the original back" with it, the original nowhere else)
const WAIT_LOAD = 'wait for the document to load'; // (taken away when the load ends: it stood 10 s over the document loaded)
// the worker's text the editor holds, by its version (worker.js send): an
// edit is made against it
let docVer = 0;
// (the version it holds now, from every reply with a text, applied here or not. A large file given up for another that
// then failed -- a picture, a 404, Stop -- was still read to its end and held: the page showed its own document, and
// Search, Share and Format answered from the file, a link of it copied, its text put over the document)
let workerVer = 0;
// the page's document given to the worker again, whole, when the worker holds another text (or force: edits were dropped)
function giveBack(force = false) {
  if (loading || !code || !docOpen() || !(force || workerVer !== docVer)) return;
  if (code.isEditor) code.takeChanges(); // (in the text sent)
  const t = currentText(), gen = loadGen;
  // (no time limit: a document that takes longer to read was answered late, and given back again for that, for ever)
  ask('parse', { text: t, yaml: state.kind === 'yaml' }, true).then((r) => {
    if (gen !== loadGen) return;
    if (currentText() !== t) { giveBack(); return; } // (a Format's answer, or typing, meanwhile)
    applyParsed(r, code.isEditor ? null : t, { fromEdit: true, keepTree: true, len: t.length });
  }, (err) => tell(err.message));
}
function dropEdits() {
  clearTimeout(editTimer);
  if (code && code.isEditor && code.takeChanges()) droppedEdits = true;
}
async function asLoad(fn) {
  // (a fetch still going for an earlier load is cancelled: the worker's queue
  // waits on it; and a jq run on the document being replaced is stopped)
  worker.postMessage({ cmd: 'abortFetch' }); worker.postMessage({ cmd: 'abortValidate' });
  if (preRepair) preHeld = { p: preRepair, doc: shownDoc() };
  setPre(null);
  if (jqStop) jqStop();
  hideOldTell();
  const nav = navLoad; navLoad = false;
  if (!nav) leaving();
  dropEdits(); loading++; loadGen++; dropBigJq();
  const myGen = loadGen;
  let ok = false;
  try { ok = await fn(); } finally {
    if (!ok && pushFor === myGen) pushFor = 0; // (nothing replaced: no new entry)
    if (!ok) titleAfter = null; else setTimeout(titleNow, 0); // (a load no address follows: titled all the same)
    if (--loading === 0) {
      hideTell(WAIT_LOAD);
      if (!ok && !state.rootDesc && !state.len && !$('search').hidden) closePanel('search'); // (opened during a load that failed or was stopped: nothing to search, the panel left open over the start page)
      if (!ok) dropEdits();
      // (or Done or Edit pressed meanwhile: read-only, or not in the editor yet)
      if (!ok) giveBack(droppedEdits);
      if (preHeld) { if (!ok && !preRepair && docOpen() && preHeld.doc === shownDoc()) setPre(preHeld.p); preHeld = null; }
      // (a ?src= link followed, given up for another load, and that one failed: the document before is shown still, under the
      // link's address -- a reload opened the link in its place. The entry made its, as a failed share link's is: onNav1)
      if (!ok && docOpen() && shownEntry && entryDocs.has(shownEntry) && history.state && history.state.jp !== shownEntry && !location.hash && srcParam(new URLSearchParams(location.search))) history.replaceState({ ...hstate(), dup: true }, '', location.pathname);
      droppedEdits = false;
    }
  }
  return ok;
}
// The document as a string: the editor's when editing, else the loaded text.
let docSeq = 0, origSeq = 0, shelfOrigSeq = -1, cameSeq = 0; // (a load's text, numbered: the shelf entry shown is the one opened -- a Format since read as it)
// (unsaved(): what the page asks about before it goes. keptIn: where the document's texts are kept; shelfIds: the shelf's
// entries as last listed, null before)
let keptIn = new Kept(), shelfIds = null, pasteTyped = !!window.__jpTyped; // (typed before this module ran: js/boot-check.js)
const isKept = (ids) => ids.some((id) => id === null || !shelfIds || shelfIds.has(id));
const keepOnShelf = (k, text, id) => { k.add(text, id); if (shelfIds) shelfIds.add(id); };
// (keys waiting for a Format's text to go in: both in now, the document about to be left -- they were lost, unsaid)
function finishFill() { if (code && code.finish) { try { code.finish(); } catch (err) { editorFailed(err); } } }
function currentText() { return code && code.isEditor && !code.isFilling() ? code.getText() : state.text; }
// (a tap in the code answered after another choice -- a tree row, another tap: the later one stands)
// (numbered when made, not when answered: a Search result picked, then a tap -- the result's answer came first, and the
// tap was dropped. asked: the nodes being looked for, chosen already; tapPick: the one a tap is selecting)
let picks = 0, tapPick = null; const asked = [];
let loadSel = null, loadPicks = -1; // (a load's own selection, under way; the count at it: another since is the person's)
{ const select = tree.select; tree.select = async (parts, o = {}) => {
  if (o.quiet) return select(parts, o);
  if (!o.tap) picks++;
  const key = partsKey(parts); asked.push(key); askedAt.set(key, { from: o.from ?? codeMoves(), page: !!o.page });
  try { return await select(parts, o); } finally { asked.splice(asked.indexOf(key), 1); if (!asked.includes(key)) askedAt.delete(key); }
}; }
// (the clicks and keys in the code when a node was asked for -- or, o.from, when its cell was clicked; page: by a load, not picked: selectNode)
const askedAt = new Map(), codeMoves = () => caretMoves + ',' + searchEdit, inCode = () => !!(code && code.isEditor) && $('code').contains(document.activeElement);
function makeReadOnly() {
  return createCode($('code'), { language: state.kind, splitAdvice: () => (state.kind === 'yaml' ? '' : state.hasError ? ' (Repair, then Format, splits it into lines)' : ' (Format splits it into lines)'), onPastCap: (off) => { capTold = -1; tellPastCap(off); }, onOffset: async (off) => { const my = ++picks, r = await ask('atOffset', { offset: off }); if (my !== picks || !r.hit) return; const key = tapPick = partsKey(r.hit.parts); try { await tree.select(r.hit.parts, { tap: true }); } finally { if (tapPick === key) tapPick = null; } } });
}
async function initCode() {
  if (code && code.destroy) code.destroy();
  $('code').replaceChildren();
  code = makeReadOnly();
  syncEditButtons();
}
// A document up to EDIT_DEFAULT_MAX opens in the editor, unless the user last
// left it with Done: that choice is kept (localStorage) until they press Edit.
const MODE_KEY = 'jp.mode';
// (on touch read-only unless Edit was pressed: a tap to read a line raised the
// keyboard over half the document)
function editByDefault() { let v = null; try { v = localStorage.getItem(MODE_KEY); } catch { /* private mode */ } v = modeHeld || v; return v === 'read' ? false : v === 'edit' ? true : !matchMedia('(pointer: coarse)').matches; }
let modeHeld = null; // (refused by the browser: the choice for this page only, as theme.js holds the theme's -- the next document opened in the mode just left)
function rememberMode(read) { const v = read ? 'read' : 'edit'; try { localStorage.setItem(MODE_KEY, v); modeHeld = null; } catch { modeHeld = v; } }
function onEditClick() { if (!state.editMode && $('viewer').hidden && loading) return; /* (during a load on the start page: nothing -- the mode was kept as Edit's) */ rememberMode(state.editMode); toggleEdit(true); }
let doneTyped = 0; // (Done pressed with edits not yet sent, counted: a Format or Repair under way sees them no more in an editor)
let entering = false; // an editor is being created: a second enter must not make another
let yamlChecking = -1; // (the loadGen a YAML check is out for)
// (Search, Insight, Transform and the shelf share one place: the one the focus comes into drawn over the others, under
// the toolbar (z 20) -- by their order in the page, Ctrl+F with Transform open put the caret in a box under it, unseen)
const panelStack = [], lastField = new WeakMap(); // (each one's field last typed in: brought up again, the caret back there -- jq's went to the JSONPath box)
document.addEventListener('focusin', (e) => {
  const p = e.target.closest && e.target.closest('.panel:not(.dialog)');
  if (p && e.target.matches('input, textarea')) lastField.set(p, e.target);
  if (!p || panelStack[0] === p) return;
  const i = panelStack.indexOf(p); if (i > 0) panelStack.splice(i, 1);
  panelStack.unshift(p); panelStack.forEach((x, n) => { x.style.zIndex = 19 - n; });
});
// (open, another over it: its button brings it up -- it closed unseen, as if the press did nothing)
const isCovered = (p) => { const top = panelStack.find((x) => !x.hidden); return !p.hidden && !!top && top !== p; };
let lastPanelFocus = null; document.addEventListener('focusin', (e) => { const p = e.target.closest && e.target.closest('.panel'); if (p && p.id !== 'helpbox') lastPanelFocus = e.target; else if (!p && e.target.id !== 'help' && !e.target.closest('.menu-panel, #morepanel, .menu-btn, #morebtn')) lastPanelFocus = null; }); /* (a menu on the way to Help: no leaving the field) */ /* (left for the tree or the page: forgotten -- Help then sent the focus back into a panel left before it) */ // (where the focus was in a panel: Help closed over it returns there)
let editLoadFailed = false; addEventListener('online', () => { editLoadFailed = false; }); // (offline's failure not kept past it: online, loads open in the editor again)
// (above: the editor's library failed to load -- later loads open read-only, Edit tries again)
let yamlNoted = -1; // (the loadGen the read-only notice was said for)
// (its size in bytes, as the status bar says it: 4M CJK characters, 12 MB, opened in an editor said to hold 10 MB)
const docBytes = () => (state.stats && state.stats.bytes != null ? state.stats.bytes : state.len);
// (the limit in bytes too: "past 10.0 MB" over a status bar of 10.0 MB)
const limitText = (n) => `${fmtBytes(n)} (${n.toLocaleString('en-US')} bytes)`;
const roNote = () => `a document past ${limitText(EDIT_DEFAULT_MAX)} opens read-only — Edit to edit it anyway`;
const yamlSlowText = () => `a YAML document past ${limitText(YAML_EDIT_DEFAULT_MAX)} opens read-only: an edit that makes a parse error converts all of it again (seconds per key) — Edit to edit anyway`;
async function toggleEdit(ev) {
  if (ev && !state.editMode && $('viewer').hidden) { if (!loading) tell('open a document first'); return; } // (a load under way: not said, nor on -- a load that failed left Done and Undo over the start page) // (no document: the toolbar went to Done with no editor, "no problems in this document")
  if (!state.editMode) hideTell(roNote()); // (Edit pressed: "opens read-only" stood over the editor)
  // (edits since: Ctrl+Z would drop them. None: kept, past the editor's own history -- a Repair's original went at Edit, a
  // Replace's at Done, "Ctrl+Z puts it back" still up)
  if (preRepair) { const t = currentText(); if (t !== preRepair.after && !sameButCR(t, preRepair.after)) { setPre(null); const el = $('tell'); if (!el.hidden && / — (?:(?:Ctrl|Cmd)\+Z|Undo) /.test(el.textContent)) el.hidden = true; } }
  if (!state.editMode) {
    if (entering) { if (ev) tell('the editor is still loading — the text can be edited once it is in'); return; } // (10 s on a slow line: Edit did nothing, unsaid)
    hideTell('the editor could not be loaded — try Edit again'); // (tried again: it stood over the editor that came)
    const text0 = state.text; // (by the text: a load begun and failed meanwhile -- a damaged .gz -- is no other document)
    if (ev && state.kind === 'yaml' && docBytes() > YAML_EDIT_DEFAULT_MAX) tell('editing a large YAML document: an edit that makes a parse error converts all of it again — seconds per key', 8000);
    entering = true; const new0 = newGen;
    const roTop = code && !code.isEditor && code.topOffset ? code.topOffset() : 0; // (where the read-only view was: Edit opened at line 1)
    if (code && code.destroy) code.destroy(); // (the read-only view: its listeners on #code)
    $('code').replaceChildren();
    let ed;
    let edErr = null;
    try { ed = await createEditor($('code'), { language: state.kind, onLoadError: (err) => { edErr = err; }, onFind: (m, heard) => { if (m === null) hideTell(heard); else tell(m, undefined, heard); }, onChange: scheduleEdit, onCaret: () => onCaret(), onStep: () => onCaret(true), onTyped: () => onCaret('typed'), onMove: () => { caretMoves++; }, onBusy: (typed) => tell(typed ? 'the text is still going in — that was not taken; do it again once it is in' : editorBroke ? 'the editor could not take the text in — reload the page to edit again; Download and Copy still have all of it' : 'the text is still going in — Undo and Redo once it is in', 2500), onUndoPast: () => undoPast() || undoEnd(), onRedoPast: () => (doRedo(), true), onMinify: () => { if (loading || haveDoc()) doFormat(true); } }); /* (the editor's Ctrl+Shift+M as the page's: an emptied editor said so) */ } catch (err) { edErr = err; $('code').replaceChildren(); /* (its file not what it was, or no memory: read-only, said -- the pane stood blank) */ } finally { entering = false; }
    if (!ed) { code = makeReadOnly(); code.setSource(state.text, state.errors); const keptEd = navigator.onLine === false && self.caches ? await caches.match(new URL('vendor/codemirror.mjs', location.href).href).catch(() => null) : null; /* (kept, and still failing: damaged -- "not kept" was untrue) */ tell(keptEd ? 'the editor\'s files kept for offline use did not run (damaged?) — online, a reload fetches them again; read-only here' : navigator.onLine === false ? 'the editor is not available offline — it was not kept from an online visit; read-only here' : edErr && /\(HTTP \d+|not a script/.test(edErr.message) ? `${edErr.message.replace(/ — try again$/, '')} — read-only here` : 'the editor could not be loaded — try Edit again'); editLoadFailed = true; return; } // (fetch-deps.sh: the developer's words, not a visitor's)
    hideTell('the editor is still loading — the text can be edited once it is in'); editLoadFailed = false; mark('jp:edit-created');
    // (New while the editor loaded: Done and Undo stood over the start page, and Done there made the next file open read-only)
    if (newGen !== new0 && !loading && $('viewer').hidden) { if (ed.destroy) ed.destroy(); $('code').replaceChildren(); code = makeReadOnly(); return; }
    // (a YAML past the limit opened while the editor loaded -- not asked for
    // by Edit: it stays read-only, said; it opened in the editor unsaid)
    // (Edit pressed on another document, this one opened since: the same)
    if ((!ev || state.text !== text0) && state.kind === 'yaml' && docBytes() > YAML_EDIT_DEFAULT_MAX) {
      if (ed.destroy) ed.destroy();
      $('code').replaceChildren(); code = makeReadOnly(); code.setSource(state.text, state.errors);
      tell(yamlSlowText(), 8000);
      return;
    }
    code = ed; state.editMode = true;
    const hadCR = state.text.includes('\r'); // its offsets shift with the line breaks
    if (hadCR) {
      // the editor holds \n line breaks only; the worker must hold the same text
      const lf = toLF(state.text);
      // (a load under way: sent now it would be read after the new document, and the worker hold the old one under
      // its name -- a Minify then wrote the old text into it. Sent if the load fails, as the edits dropped are)
      if (loading) { state.text = lf; droppedEdits = true; }
      // (New while it re-parsed -- the read-only view back: that stays, the old came back over an empty page;
      // another document -- Back -- loaded into this editor meanwhile: it is there, the button still said "Edit".
      // By the text, not loadGen: a load begun and failed -- a damaged .gz -- bumped it, the editor left empty, 0 B saved)
      const t0 = state.text;
      const later = () => { if (code !== ed) return true; if (state.text === t0) return false; $('edit').setAttribute('aria-pressed', 'true'); setEditLabel(); syncEditButtons(); return true; };
      if (!loading) try { const r = await reparse(lf); if (later()) return; applyParsed(r, lf, { fromEdit: true, keepTree: true, sameText: true }); } // (its line ends only)
      catch (err) { if (later()) return; tell(err.message); }
    }
    // (a key or a click while it fills -- a large document's editor came 190 ms
    // after it showed: Ctrl+F's "item" ended "m" typed into the document)
    let acted = false; const act = () => { acted = true; };
    document.addEventListener('keydown', act, true); document.addEventListener('pointerdown', act, true);
    editorBroke = false;
    const filled = code.setText(state.text).catch((err) => { editorFailed(err); return false; });
    filled.finally(() => { document.removeEventListener('keydown', act, true); document.removeEventListener('pointerdown', act, true); });
    if (code.setDiagnostics) code.setDiagnostics(state.errors); // (marked from the start: a document opened with errors had none in the editor until a key was pressed)
    $('edit').setAttribute('aria-pressed', 'true');
    setEditLabel();
    syncEditButtons();
    if (await filled) {
      // the caret starts at the node selected before the editor came (a ?path=
      // link): a caret, not the node's range, or the first key would replace it
      const d = state.selectedDesc, back = doneAt && !hadCR && doneAt.text === text0 && doneAt.roTop === roTop && doneAt.caret <= state.text.length ? doneAt : null; doneAt = null;
      if (back) { code.selectRange(back.caret, back.caret); code.scrollTopTo(back.top); }
      else if (d && state.selectedParts.length && !hadCR) { const [x, y] = codeSpot(d, d.start, d.end); code.selectRange(x, x); valueSpot(d, x, y); code.scrollToOffset(d.start); }
      else if (roTop > 0 && code.scrollToOffset) { const o = hadCR ? toLF(text0.slice(0, roTop)).length : roTop; code.selectRange(o, o); code.scrollTopTo(o); } // (the caret there too: the first arrow took it to line 1's next) (at the top, as it was: centred, it opened half a screen higher)
      // (not on a touch screen when a document opens: each raised its keyboard
      // over half of it; Edit pressed is asked for, and focused)
      if (!acted && (ev || !(document.activeElement && document.activeElement.closest('.panel:not([hidden])'))) && (ev || !matchMedia('(pointer: coarse)').matches)) code.focus(); // (not from an open panel: Search opened during the load, its next keys went into the document)
      mark('jp:edit-filled');
    }
  } else {
    // leaving: the editor's text becomes the loaded text now; unsent edits
    // re-parse from it in the background (the switch does not wait)
    clearTimeout(editTimer);
    finishFill();
    const top = code.topOffset ? code.topOffset() : 0; // (where the editor was: Done after typing, or with the selected node deleted, went to line 1)
    const caret = code.cursorOffset ? code.cursorOffset() : 0;
    const place = unreadPlace(), p0 = picks, unsent = code.takeChanges();
    if (!code.isFilling()) state.text = code.getText(); // mid-fill, state.text is the incoming text
    if (unsent) doneTyped++;
    if (unsent && loading) droppedEdits = true; // (as Edit's: not behind the load)
    else if (unsent) {
      const text = state.text;
      reparse(text).then((res) => { if (state.text !== text) return; applyParsed(res, text, { fromEdit: true, keepTree: true }); if (place) nodeAt(...place).then((n) => { if (n && state.text === text && picks === p0) caretNode({ hit: n }); }, () => {}); }, (err) => tell(err.message));
    }
    if (code.destroy) code.destroy();
    $('code').replaceChildren();
    code = makeReadOnly(); code.setSource(state.text, state.errors); state.editMode = false;
    if ($('insightbody').classList.contains('insight-stale')) insightFollows(); // (marked at the key, and no edit left to send: it stayed dimmed)
    // (the caret and the top line kept for Edit, if the read-only view is left where it opened: Edit put
    // the caret at its top, line 2955 col 1 for 3000:7, and the view crept up a few lines each round)
    { const kept = { text: state.text, caret, top, roTop: null }; doneAt = kept; requestAnimationFrame(() => { if (doneAt === kept && code && !code.isEditor && code.topOffset) kept.roTop = code.topOffset(); }); }
    // (at the selected node: Done went back to line 1, the path bar naming a node at line 400,000)
    { const d = state.selectedDesc; if (d && state.selectedParts.length && !unsent && d.end <= state.text.length && code.selectAndScroll) code.selectAndScroll(d.start, d.end); else if (top > 0 && code.scrollTopTo) code.scrollTopTo(top); }
  }
  $('edit').setAttribute('aria-pressed', String(state.editMode));
  setEditLabel();
  syncEditButtons();
}

// a11y: dialog roles/labels from each panel's heading, a search label, and
// aria-pressed on the toggle buttons reflecting their panel's visibility.
const TOGGLES = { table: 'tablepane', graph: 'graphpane', insight: 'insightpanel', schema: 'schemapanel', transform: 'transformpanel', diff: 'diffpanel', shelf: 'shelfpanel', searchtoggle: 'search' };
function syncPressed() {
  for (const [btn, panel] of Object.entries(TOGGLES)) {
    const b = $(btn), p = $(panel);
    if (b && p) b.setAttribute('aria-pressed', String(!p.hidden));
  }
}
// (a dialog open: what is behind it inert -- aria-modal alone left the tree, File and the editor in a screen reader's
// reach; pointers were already kept out by the stylesheet. The same ones it keeps out, and a dialog under Help; the
// live regions, the file input and the drop overlay left as they were. Watched on each dialog: every way one opens or
// closes)
function syncInert() {
  const open = [...document.querySelectorAll('body > .panel.dialog:not([hidden])')];
  const top = open.find((d) => d.id === 'helpbox') || open[0] || null;
  for (const el of document.body.children) {
    if (!el.matches('header, main, .panel')) continue;
    el.inert = !!top && el !== top;
  }
}
// (at once as .hidden is set, too: closing gives focus back to its opener in the same turn -- an observer's turn after,
// the opener still inert, took none)
{
  const hid = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'hidden');
  for (const d of document.querySelectorAll('body > .panel.dialog')) {
    Object.defineProperty(d, 'hidden', { configurable: true, get() { return hid.get.call(this); }, set(v) { hid.set.call(this, v); syncInert(); } });
    new MutationObserver(syncInert).observe(d, { attributes: true, attributeFilter: ['hidden'] });
  }
}
syncInert();
function initA11y() {
  for (const p of document.querySelectorAll('.panel')) {
    p.setAttribute('role', 'dialog');
    const h = p.querySelector('.panelhead strong');
    if (h) p.setAttribute('aria-label', h.textContent);
    const x = p.querySelector('.panelhead .x');
    if (x && h) x.setAttribute('aria-label', 'Close ' + h.textContent);
    // (a centred dialog over the page is modal, and Tab stays in it; the
    // side panels -- Search, Insight, Transform, Shelf -- are not)
    if (p.classList.contains('dialog')) {
      p.setAttribute('aria-modal', 'true');
      p.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab') return;
        const f = [...p.querySelectorAll('button, input, textarea, select, a[href], [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.getClientRects().length > 0);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        // (from the dialog itself -- focused on open, tabindex -1 -- Shift+Tab left it for the page behind: as from the first)
        const self = document.activeElement === p || !p.contains(document.activeElement);
        if (e.shiftKey && (document.activeElement === first || self)) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && self) { e.preventDefault(); first.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      });
    }
  }
  $('searchinput').setAttribute('aria-label', 'Fuzzy search keys and values');
  $('searchresults').setAttribute('aria-label', 'Search results');
  if (!$('transformresults').hasAttribute('aria-label')) $('transformresults').setAttribute('aria-label', 'JSONPath results'); // (named before a first run: it was a nameless listbox)
  $('jqinput').addEventListener('blur', (e) => { e.target.scrollLeft = 0; }); // (its start shown when left, as the JSONPath box does)
  $('help').setAttribute('aria-label', 'Help');
  $('linttoggle').setAttribute('aria-expanded', 'false'); // (no problems shown yet: renderLint says when there are)
  // (named by their placeholder alone, which goes as one types)
  const LABELS = { paste: 'Paste a JSON or YAML document', emptyurl: 'Address of a JSON document to open', validatetext: 'JSON Schema to validate against', jpathinput: 'JSONPath query', jqinput: 'jq filter', difftext: 'Second document to compare with', shareurl: 'Share link', shelfname: 'Name to save the document under' };
  for (const [id, label] of Object.entries(LABELS)) if ($(id) && !$(id).getAttribute('aria-label')) $(id).setAttribute('aria-label', label);
  syncPressed();
}
// (who opened a panel: Escape gives the focus back to it, not to the page)
const PANEL_BUTTON = { search: 'searchtoggle', share: 'sharebtn', helpbox: 'help', insightpanel: 'insight', schemapanel: 'schema', transformpanel: 'transform', diffpanel: 'diff', shelfpanel: 'shelf' };
const opener = new Map();
// (an item in a menu or in More goes with its closing panel: its button is the opener)
function openerOf(el) {
  // (More first: a menu folded into it has its button hidden with it)
  if (el.closest('#morepanel')) return $('morebtn');
  const m = el.closest('.menu-panel');
  return m ? (m.parentElement.querySelector('.menu-btn') || el) : el;
}
// (on touch: nothing to drop, no Ctrl/Cmd+Enter to press)
if (matchMedia('(pointer: coarse)').matches) {
  const tl = document.querySelector('.tagline'); if (tl) tl.textContent = tl.textContent.replace('Paste, drop or open', 'Paste or open');
  $('paste').placeholder = 'Paste JSON or YAML here, then press View…';
}
function focusPanel(id, again = false) {
  showSeq++;
  const p = $(id);
  // (one dialog at a time: Schema opened behind Diff, its field focused under it, Escape closing the one not seen)
  // (a panel too -- Ctrl+F, the shelf -- over a dialog: what is behind a dialog is inert, it opened where no key reached it)
  if (id !== 'helpbox') { /* (Help over a dialog: on top, closing alone back to it) */ for (const d of document.querySelectorAll('.panel.dialog')) if (d !== p && !d.hidden) d.hidden = true; syncPressed(); }
  if (document.activeElement && document.activeElement !== document.body && !p.contains(document.activeElement)) opener.set(id, openerOf(document.activeElement));
  // (on touch the panel itself: a field focused raised the keyboard over it as it
  // opened, and its first button is x -- Enter from a keyboard closed it)
  if (matchMedia('(pointer: coarse)').matches) { p.tabIndex = -1; p.focus(); return; }
  const was = again && lastField.get(p), f = was && p.contains(was) && was.getClientRects().length ? was : p.querySelector('input:not([readonly]), textarea:not([readonly])'); // (the schema shown read-only is no field to type in) // (a field first: × came first in the document, and Enter there closed the shelf)
  // (no field: the panel itself, as on touch -- its first button was ×, and the next Enter closed Insight)
  if (f) f.focus(); else { p.tabIndex = -1; p.focus(); }
}
// Undo/Redo only act in edit mode; they show (and work) only while editing.
function syncEditButtons() {
  for (const id of ['undo', 'redo']) { $(id).disabled = !state.editMode; $(id).hidden = !state.editMode; }
  $('searchreplace').hidden = !(state.editMode && code && code.isEditor); // (Replace is the editor's: Ctrl+F in it alone opened it, which a phone has not. Here, not with the panels: Search stays open over Edit and Done)
  if (!state.editMode && preRepair) { $('undo').disabled = false; $('undo').hidden = false; } // (read-only: a Format's or Repair's original to put back)
  if (state.rootDesc && code) renderLint(); // (the Problems bar steady while editing: shown from the start, a line high)
}
// the Edit toggle keeps its icon and its accessible name ("Edit"; aria-pressed
// carries the state); only the visible label reads Done while editing
function setEditLabel() {
  $('edit').querySelector('.lbl').textContent = state.editMode ? 'Done' : 'Edit';
  $('edit').setAttribute('aria-label', state.editMode ? 'Edit: Done' : 'Edit'); // (the name holds the label shown -- "Done" said as "Edit")
}

// (a Hero-style "a.0.b": the 0 a key where the document has an object there --
// it was read as an index only, "obj.0" not found)
async function heroParts(parts) {
  if (!parts.some((p) => p.dotted)) return parts;
  const r = await ask('heroParts', { parts: parts.map(plainPart), dotted: parts.map((p) => !!p.dotted) }).catch(() => null);
  return r && r.parts ? r.parts : parts.map(plainPart);
}
const plainPart = (p) => (p.index !== undefined ? { index: p.index } : p.nth ? { key: p.key, nth: p.nth } : { key: p.key });
const BAD_LINK_PATH = 'the link’s path is not one this document has: the top is shown';
const BASE_TITLE = document.title;
let capTold = -1, shownParts = null;
// (the window narrowed: the path fitted again -- its leaf hidden by the end-ellipsis)
if (typeof ResizeObserver === 'function') { let w0 = 0; new ResizeObserver((es) => { const w = Math.round(es[0].contentRect.width); if (w !== w0) { w0 = w; if (shownParts) showPath(shownParts); } }).observe(document.querySelector('.statusbar') || document.body); }
function showPath(parts) {
  shownParts = parts;
  const sp = jsonPath(parts);
  // (a long one by its end -- the node selected -- the whole in its name and
  // title; cut at its end it hid the leaf, and squeezed the status to "2…")
  const el = $('selpath');
  el.textContent = sp.length > 160 ? '…' + sp.slice(-159) : sp; el.dataset.path = sp;
  // (cut further from its start to fit: the bar's own end-ellipsis then hid the leaf too)
  // (by the text's own width: scrollWidth rounds -- 296.2 px of text in 296 read as fitting, the bar's ellipsis then cut the leaf, "…xxxx_de…")
  const over = () => { const rg = document.createRange(); rg.selectNodeContents(el); return rg.getBoundingClientRect().width > el.clientWidth + 0.01; };
  if (el.clientWidth > 0 && over()) {
    let lo = 1, hi = Math.min(sp.length, 159);
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; el.textContent = '…' + tail(sp, mid); if (over()) hi = mid - 1; else lo = mid; }
    el.textContent = '…' + tail(sp, lo);
  }
  $('selpath').title = 'Copy this path: ' + sp;
  $('selpath').setAttribute('aria-label', 'Copy this path: ' + sp); // (its name was the bare path)
}
// (the last n characters, a surrogate pair not split)
function tail(s, n) { let i = s.length - n; if (i > 0 && s.charCodeAt(i) >= 0xdc00 && s.charCodeAt(i) < 0xe000) i++; return s.slice(Math.max(0, i)); }
// (the node selected, still so after the editor's text was written again: its new place read, the caret left alone; gone, the caret's node)
let descAsked = 0; // (the selected node's place in a new text, being asked for)
// (another node the selection's by then -- Back's own came as a Format began: that one marked, not this under its path)
function keepNode(p, stay = false) { descAsked++; tree.select(p, { quiet: true, stay }).finally(() => { descAsked--; }).then((d) => { const now = state.selectedParts || []; if (state.rootDesc && partsKey(p) !== partsKey(now)) { tree.select(now, { quiet: true, stay }).catch(() => {}); return; } if (!d && p.length) onCaret(); else if (d && partsKey(p) === partsKey(state.selectedParts || [])) state.selectedDesc = d; }, () => {}); }
// (a node picked whole, then repaired: the node now where it starts, all of it selected -- a broken text's node is less than its
// value, plain's its p, and the next key replaced only that. By its place, not its path: several documents made one array, $[1] was
// another's, and the key replaced it. Unless a key or a click came since: the caret's node then)
let caretMoves = 0, filled = null; // (filled: the editor's text going in)
async function pickWhole() {
  const at = caretMoves, e0 = searchEdit, gen = loadGen; let a = 0, b = 0;
  // (the selection still the Repair's, too: a tree row clicked since, or a Format -- its place then another's -- was undone)
  const still = () => gen === loadGen && code.isEditor && at === caretMoves && e0 === searchEdit && !code.isFilling() && !code.hasChanges() && code.selectionFrom() === a && code.selectionTo() === b;
  const leave = () => { if (gen === loadGen && code.isEditor && (at !== caretMoves || code.selectionFrom() === code.selectionTo())) onCaret(); };
  try {
    await filled;
    if (gen !== loadGen || !code.isEditor) return;
    a = code.selectionFrom(); b = code.selectionTo();
    if (!still()) { leave(); return; }
    const h = await ask('atOffset', { offset: a });
    if (!still()) { leave(); return; }
    caretNode(h);
    const parts = state.selectedParts, d = parts.length ? await tree.select(parts, { quiet: true }) : null;
    if (!still()) { leave(); return; }
    if (d && partsKey(parts) === partsKey(state.selectedParts) && d.start === a) { state.selectedDesc = d; code.selectRange(d.start, d.end); }
    else if (a !== b) code.selectRange(a, a); // (no node there: a caret -- the next key replaced a part of one)
  } catch { /* (another document since) */ }
}
// (a node picked while edits were not read yet: its place was a guess from their text. Settled by its path once they are
// in, unless the caret, the text or the choice is another since)
let marked = null;
// (what the editor selects of a node at [start, end). A YAML "key:" with no value is null, its place its key's: a caret
// after the colon -- the key was selected, and the next key typed renamed it, the bar saying the value)
function codeSpot(d, start, end) {
  if (!d || (d.type !== 'null' && d.type !== 'string') || state.kind !== 'yaml' || !code || !code.isEditor) return [start, end];
  // (before the space there, a comment after it: at the "#", the value typed joined it)
  if (start === end) { const at = start > 0 && / #/.test(code.around(start)) ? start - 1 : start; return [at, at]; }
  // (after an anchor or a tag alone, and one space there already; a key without a colon -- {a, b} -- selected as before)
  const colon = /^[ \t]*:((?:[ \t]+[&!][^\s,[\]{}]*)*)(?:[ \t](?!#))?/.exec(currentText().slice(end, end + 400));
  if (!colon || (d.type === 'string' && !colon[1])) return [start, end]; // (a text: "k: !!str", empty, its place the key's)
  const at = end + colon[0].length; return [at, at];
}
// (set by a pick, that caret, or a "- " item's: what is typed there is the value)
let spotOf = null; // (the node it was set for: an Undo, a Redo or a Format that leaves its caret there sets it again -- not "http:" typed)
const valueSpot = (d, x, y) => { spotOf = null; if (x === y && d && (d.type === 'null' || d.type === 'string') && state.kind === 'yaml' && code.isEditor) { code.valueSpot(); spotOf = partsKey(state.selectedParts || []); } };
const spotAgain = () => { if (spotOf !== null && code && code.isEditor && !code.hasChanges() && spotOf === partsKey(state.selectedParts || []) && nodeWhole()) code.valueSpot(); };
async function settleMark() {
  const m = marked;
  const mine = () => { if (marked !== m) return false; if (m.gen === loadGen && code.isEditor && !code.isFilling() && m.moves === caretMoves && code.selectionFrom() === m.from && code.selectionTo() === m.to) return true; marked = null; return false; };
  try {
    if (followP) await followP;
    if (!mine()) return;
    let parts = state.selectedParts;
    if (m.how !== 2) { // (its place first: its path is the one before the edits)
      const n = await nodeAt(m.a, m.b, parts.length);
      if (!mine() || code.hasChanges() || flushing) return;
      if (n) { caretNode({ hit: n }); parts = state.selectedParts; }
    }
    const loc = await query.locate(parts);
    if (!mine() || code.hasChanges() || flushing) return; // (another edit: settled after it)
    marked = null;
    if (!loc) { onCaret(); return; }
    if (partsKey(parts) !== partsKey(state.selectedParts)) return;
    state.selectedDesc = loc.desc;
    if (m.behind) tree.select(parts, { quiet: true, stay: true }).catch(() => {}); // (its row by its place now)
    // (one that starts where it did, in a text without errors, is itself: a YAML list, the key line after it deleted, has
    // the items below it too)
    // (not over text neither picked nor put in by the edit: a quote left open, a "/*" -- the node there is the rest of the
    // text, or the root, and the next key replaced it all. The bar says that node; the value picked stays selected)
    const { start, end } = loc.desc;
    if ((start !== m.a || end !== m.b) && parts.length && (((m.how || start === m.a) && !state.hasError) || grownBy(m.edits, currentText(), m.a, m.b, start, end))) { const still = code.inSight(m.from); const [x, y] = codeSpot(loc.desc, start, end); code.selectRange(x, y, !still); valueSpot(loc.desc, x, y); if (m.how === 2 && still) code.scrollToOffset(start); } // (scrolled away since the pick: the view left there)
  } catch { /* (another document since) */ }
}
// (the node whose text is just there, as deep as the one asked for: a YAML map begins where its first key does, and
// atOffset answers the key's)
async function nodeAt(start, end, depth) {
  const h = await ask('atOffset', { offset: start }), loc = h && h.hit ? await query.locate(h.hit.parts) : null;
  if (!loc) return null;
  const up = [{ parts: h.hit.parts, desc: loc.desc }, ...loc.ancestors.slice().reverse()].filter((n) => n.desc), all = up.filter((n) => n.desc.start === start);
  return all.find((n) => n.desc.end === end && n.parts.length === depth) || all.find((n) => n.desc.end === end) || up.find((n) => n.parts.length === depth && n.desc.start <= start && n.desc.end >= end) || all.find((n) => n.parts.length === depth) || null; // (as deep, and around it: grown at its start, or joined to the one before)
}
// (a row picked after an edit was read and before the rows were: its place and its path are the text's from so many reads
// before -- its place moved by the edits between, at once, and settled as any other. Not known, a Format's: asked for by its
// path, dropped if a key or another choice came first)
let rowsBehind = [], rowsAsked = 0; // (one entry a read not drawn yet: its edits, or null)
function pickBehind(parts, desc, reads) {
  const by = rowsBehind.slice(-reads);
  if (!parts.length) { selectNode(parts, desc); return; }
  if (by.length < reads || by.includes(null)) {
    const my = ++picks, m0 = caretMoves, e0 = searchEdit, gen = loadGen;
    query.locate(parts).then((loc) => {
      if (my !== picks || m0 !== caretMoves || e0 !== searchEdit || gen !== loadGen) return;
      if (!loc) { onCaret(); return; }
      selectNode(parts, loc.desc); tree.select(parts, { quiet: true, stay: true }).catch(() => {});
    }, () => {});
    return;
  }
  let at = [desc.start, desc.end], how = 0; const edits = by.flat();
  for (const c of edits) { at = placeAfter(c, at[0], at[1]); how = Math.max(how, at[2]); }
  selectNode(parts, { ...desc, start: at[0], end: at[1] }, how, edits);
}
// (behind: how sure the place is of a row not read again yet, as placeAfter says it; edits: those it was moved by)
function selectNode(parts, desc, behind = -1, edits = []) {
  const key = partsKey(parts), ask0 = askedAt.get(key), typing = inCode(), page = typing && !!ask0 && ask0.page;
  // (answered late, a click or a key in the code since: the caret stays -- a table cell's node was selected under the
  // typing, and the next key replaced it)
  if (typing && parts.length && ask0 && ask0.from !== codeMoves()) { tablePick = null; keepNode(state.selectedParts || [], true); onCaret(); return; }
  clearTimeout(caretTimer); caretStep = null; caretAsk++; marked = null; // (the caret's node, being asked for from before: this one is chosen since)
  const tap = tapPick === key; if (!asked.includes(key)) picks++;
  state.selectedPath = formatPath(parts);
  state.selectedParts = parts; state.selectedDesc = desc;
  saveView();
  // the root is the whole text: selected, it is a caret at its start, never
  // all of it (in the editor that was a whole-document selection after every
  // load, which the next keystroke replaced), and no highlight in the view
  const mark = (d) => { if (code.selectAndScroll) code.selectAndScroll(d.start, d.end, !tap); else { code.selectRange(d.start, d.end); code.scrollToOffset(d.start); } };
  // (edits not read yet: desc is a place in the text before them -- a row clicked within 300 ms of an Undo selected other
  // text, for the next key to replace. Its place after them, at once: marked when the edit was in, 0.3 s later, the caret's
  // node had taken the bar and the tree back, and a scroll made since was undone. selectedDesc stays the old text's, as copyNode and the edit's own follow read it)
  if (desc && parts.length) {
    let at = [desc.start, desc.end], how = Math.max(0, behind), unread = behind >= 0;
    if (code.isEditor && !code.isFilling()) for (const c of [...(flushing && sentNow || []), code.changesNow()]) if (c) { unread = true; edits = [...edits, c]; at = placeAfter(c, at[0], at[1]); how = Math.max(how, at[2]); }
    const [x, y] = codeSpot(desc, at[0], at[1]);
    mark({ start: x, end: page ? x : y }); valueSpot(desc, x, y); // (a load's, the code in focus -- Back, a link: a caret, as Edit's; the whole node selected, the next key replaced it)
    if (how === 3 || (page && unread)) onCaret(); // (deleted by them: its path is another's then -- the caret's node, once they are read)
    else if (unread && code.isEditor) { // (whatever they touched: a list's first item typed is before its old start, a YAML map's last key after its end)
      marked = { gen: loadGen, moves: caretMoves, from: code.selectionFrom(), to: code.selectionTo(), a: at[0], b: at[1], how, edits, behind: behind >= 0 };
      if (!flushing && !code.hasChanges()) settleMark(); // (else as the edit is in)
    }
  }
  else if (desc) { if (code.clearSelection) code.clearSelection(); else code.selectRange(desc.start, desc.start); }
  // (past the part of a long line shown: said where -- line 1 was marked, the node 19 MB along it, unsaid)
  // (once a line, not at each key: ten arrow moves were ten messages, each read out)
  if (desc && parts.length) tellPastCap(desc.start);
  showPath(parts);
  if (state.tableView) tableTo(parts);
  if (state.graphView && !graph.select(parts)) refreshGraph(); // (marked; drawn again, with it, when it is not drawn)
  if (!$('insightpanel').hidden) updateInsight(parts);
}

// The table views the selection when it is an array, else its nearest enclosing
// array (or the root). An index part means its container (the path BEFORE the
// index) is the array.
// (the table at the selected item's array, that item's row marked)
function tableTo(parts) { if (tablePick) { const p = tablePick; tablePick = null; table.setTarget(p.arr, p.row); return; } const arr = nearestArray(parts, undefined, true), at = parts.length > arr.length ? parts[arr.length].index : undefined, m = parts[arr.length + 1]; const inner = arr.length < parts.length - 1 ? nearestArray(parts) : null, ia = inner && parts[inner.length] ? parts[inner.length].index : undefined; table.setTarget(arr, at !== undefined ? at : -1, m ? (m.key ?? `column ${m.index + 1}`) : null, inner && inner.length !== arr.length ? { arr: inner, row: ia !== undefined ? ia : -1, col: null } : null); }
// (the table's array for these parts: the one it shows when that is either reading of them -- the outer for a
// cell of an array row, or the row's own -- else the outer: a refresh to the other one started it over)
// (an edit's: the table's array read again, as tableTo would pick it -- the row's own when the outer's column is gone)
// (a row that is an array itself, pressed in the table: selected, the table still the one it is a row of -- Format turned
// [[1,2],[3,[4]]] into the table of [3,[4]], and Export CSV wrote that row alone. Selected in the tree or the code, the
// table shows that array, and is not over it)
function tableOver(parts) { const t = table.target, n = parts.length - 1; return t && n >= 0 && t.length === n && parts[n].index !== undefined && partsKey(t) === partsKey(parts.slice(0, n)) ? t : null; }
function tableRefresh(parts) { const over = tableOver(parts); if (over) { table.refresh(over); return; } const o = nearestArray(parts, undefined, true), i = nearestArray(parts), m = parts[o.length + 1]; if (JSON.stringify(o) === JSON.stringify(i)) { table.refresh(o); return; } const ia = parts[i.length] ? parts[i.length].index : undefined; table.refresh(o, { col: m ? (m.key ?? `column ${m.index + 1}`) : null, alt: { arr: i, row: ia !== undefined ? ia : -1, col: null } }); }
function tableArr(parts) { const over = tableOver(parts); if (over) return over; const o = nearestArray(parts, undefined, true), i = nearestArray(parts), k = JSON.stringify(table.target); return k === JSON.stringify(i) ? i : o; }
function nearestArray(parts, desc = state.selectedDesc, outer = false) {
  if (desc && desc.type === 'array') return parts;
  for (let i = parts.length; i >= 1; i--) {
    // (a cell of a row that is an array -- $[1][1] -- is the outer table's, column 2, as $[1].b is column b:
    // the inner array's table came at a toggle, a Search pick, a Back)
    if (parts[i - 1].index !== undefined) return outer && i === parts.length && i >= 2 && parts[i - 2].index !== undefined && !(desc && (desc.type === 'object' || desc.type === 'array')) ? parts.slice(0, i - 2) : parts.slice(0, i - 1); // (a value only -- an object in a row had its own table, its members another)
  }
  return [];
}

// a document's kind shows in what acts on it: Export offers the other
// language (YAML's is JSON), Minify and Repair are JSON's, and the code panes
// read it (highlighting, the editor's language)
function setKind(kind) {
  if (kind === state.kind && document.documentElement.dataset.kind === kind) return;
  state.kind = kind;
  document.documentElement.dataset.kind = kind;
  const yaml = kind === 'yaml';
  $('yamlout').querySelector('.lbl').textContent = yaml ? 'Export JSON' : 'Export YAML';
  $('yamlout').title = yaml ? 'Download the document as JSON' : 'Download the document as YAML';
  for (const id of ['minify', 'repair']) {
    const b = $(id);
    if (b.dataset.title == null) b.dataset.title = b.title;
    // (aria-disabled, not disabled: a tap on it says why -- the reason was in a title touch never shows, the arrows passing it by)
    if (yaml) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
    b.title = yaml ? 'For JSON documents (export this one as JSON first)' : b.dataset.title;
  }
  if (code && code.setLanguage) code.setLanguage(kind);
}

// CodeMirror turns \r\n and a lone \r into one \n line break, so a text with
// \r has different offsets in the editor than in the worker: every selection
// lands off by a char per line and edits cannot be patched. While editing, a
// text goes in as \n-only, and the worker parses that same text. (Read mode
// keeps the file's own line endings.)
const toLF = (t) => t.replace(/\r\n?/g, '\n');
// (a document open: no Stop beside the fetch -- Escape stops it, said in the toast; only New cancelled it, closing the document)
// (on touch there is no Esc: New stops it, and Back then opens the document again)
const FETCHING = matchMedia('(pointer: coarse)').matches ? 'fetching… (New stops it; Back then brings this document back, if it is no more than 8 MB)' : 'fetching… (Esc stops it, once no panel or table is open)'; // (those close first)
let loadStoppable = false;
// (the encoding note as the load writes it, alone or after "— ": "2 items dropped: not UTF-8: n.json opened" was hidden)
const ENC_NOTE = /(?:^|— )not (?:UTF-8: read as \S+ — Download saves it as UTF-8|valid UTF-8: \S+(?: \S+)? bad bytes? shown as �)/; // (any locale's count: de-CH writes 1'500)
// (a JSON document's text replaced in the editor by a YAML one -- select all, paste -- stays JSON, "unexpected
// character" only: its kind is the document's. Said once a document, with the way to open it as YAML)
let yamlHinted = -1;
const YAML_HINT = 'this text reads as YAML — the document is JSON: copy it, New, then paste it to open it as YAML';
// (a table, or lines of JSON, the same way, or in a file named .json: "unexpected trailing content" was all that was said)
let linesHinted = -1;
const linesHint = (as) => `this text reads as ${as} — the document is JSON: copy it, New, then paste it to open it as ${as}`;
let doneAt = null; // (Done's caret and top, for the Edit after it)
let repairUndone = false; // (a Repair or Replace undone: its text is not in the editor's history -- Redo said so, not "undone" left standing)
// (true once it is applied; for a text with \r going into the editor a
// promise of it: its \n copy is parsed first, and nothing is changed until
// then -- the new document's line ends and name were on the old text
// meanwhile, and a load said it was done: a Back in that moment put one
// document's text into another's entry, its edits lost)
let applyTells = 0; // (tellCount as the last one began)
function applyParsed(res, text, opts = {}) {
  if (!opts.fromEdit && code.isEditor && text.includes('\r')) {
    const lf = toLF(text), gen = loadGen;
    // (a load still, to its end: an edit to the old text meanwhile is dropped,
    // as during the load -- sent after, it would go whole over this one)
    loading++;
    return reparse(lf, res.kind).then((r) => (gen === loadGen ? applyParsed(r, lf, { ...opts, came: { text, bom: res.bom, from: res.from } }) : false), (err) => { droppedEdits = true; tell(err.message); return false; })
      .finally(() => { if (--loading === 0) droppedEdits = false; });
  }
  applyTells = tellCount;
  // (the document it replaces, as it is now: typed into while this one
  // loaded, Back gave it as it was when the load began)
  if (opts.load) keepShown(history.state && history.state.jp);
  const came = opts.came || { text, bom: res.bom, from: res.from };
  // (the text as it came, its line ends -- CRLF, mixed, a lone CR -- and a
  // BOM: while it is unedited it is written back as it came; the editor holds
  // its \n copy, and one yes/no for CRLF rewrote mixed ones, dropped CRs, and
  // a document opened over another lost them)
  // (a BOM is a file's: a converted CSV's JSON has none; one put back -- Back,
  // Ctrl+Z -- comes as opts.bom)
  // (an undoable change in the editor -- Repair, Format -- keeps them: its own
  // Ctrl+Z gives back the original, which then went out as LF, no BOM)
  if (!opts.fromEdit && text != null && !(opts.undoable && code && code.isEditor)) { state.crlf = opts.keepCrlf ? state.crlf : came.text.includes('\r\n'); if (!opts.keepCrlf) state.crOnly = !state.crlf && came.text.includes('\r') && !came.text.includes('\n'); state.orig = opts.keepCrlf && state.crlf && !came.text.includes('\r') ? came.text.replace(/\n/g, '\r\n') : opts.keepCrlf && state.crOnly && !came.text.includes('\r') ? came.text.replace(/\n/g, '\r') : came.text; /* (CR alone too: read-only Format wrote LF) */ origSeq++; if (!opts.undoable && !opts.inPlace) { docSeq++; cameSeq = origSeq; } /* (cameSeq: the text as it came -- a link's -- not one a read-only Format or Repair made) */ if (!opts.undoable) { keptIn = new Kept(); keptIn.add(state.orig); } /* (undoable: a Format or a Repair, read-only -- the same document) */ /* (pasteTyped kept: text typed into the box and not opened stays for New and Back -- it was cleared, unasked; unsaved() asks of it only while the box shows) */ state.bom = !!(came.bom || opts.bom || (opts.undoable && state.bom)) && !came.from; ranOn = null; } // (a Repair or Format of a BOM file keeps it)
  // (the editor holds this reply's text from here: an edit taken now is
  // against it -- the fill voids the ones before it)
  if (res.ver !== undefined) docVer = res.ver;
  // text is null for an edit re-parse (the editor holds it; opts.len its length)
  setKind(res.kind || 'json');
  // (null: the editor holds it -- but an edit's reply that comes after Done,
  // or while a text fills the editor, keeps the text held: it was the
  // document's, and Download, Copy and Edit read it)
  // (the same text back -- a read-only Format of a formatted document: nothing
  // changed, as the editor's sameText says)
  const unchanged = opts.sameText || (text != null && text === state.text);
  if (text != null || (code.isEditor && !code.isFilling())) state.text = text;
  state.len = text != null ? text.length : opts.len; state.rootDesc = res.root; state.errors = commaLeft(res.errors); state.stats = res.stats;
  // (the worker sends the first problems: how many, and whether any is an error)
  state.errorsTotal = res.errorsTotal ?? res.errors.length; state.hasError = res.hasError ?? res.errors.some((e) => e.severity === 'error');
  table.setGuess(state.hasError ? (yamlValuesOnly() ? 'values' : true) : false); // (a YAML .inf, a repeated key: no syntax error -- the banner said one)
  if (!opts.fromEdit && !opts.caret) state.selectedPath = null; // (caret: the editor's Format -- its selection as it was)
  $('empty').hidden = true; $('viewer').hidden = false; openMark(true);
  $('urlwarn').hidden = true;
  // (a document past the editor's size opened while the editor was on, from an earlier one: read-only before its text
  // goes in -- filled into the editor, a 50 MB line held the page 858 ms in its bracket matching, then left it anyway)
  if (!opts.fromEdit && !opts.undoable && code.isEditor && text != null && (res.stats && res.stats.bytes != null ? res.stats.bytes : text.length) > (res.kind === 'yaml' ? YAML_EDIT_DEFAULT_MAX : EDIT_DEFAULT_MAX)) {
    const hadFocus = $('code').contains(document.activeElement);
    if (code.destroy) code.destroy();
    $('code').replaceChildren(); code = makeReadOnly(); state.editMode = false; $('edit').setAttribute('aria-pressed', 'false'); setEditLabel(); syncEditButtons(); // (Undo and Redo hidden, as a fresh open)
    // (the load's own note -- JSON Lines read, a share's, a Replace's -- kept, as on a fresh open; the editor's focus to the tree)
    yamlNoted = loadGen; const yamlRo = res.kind === 'yaml'; setTimeout(() => { if ($('tell').hidden) tell(yamlRo ? yamlSlowText() : roNote(), 8000); if (hadFocus) focusLoaded(); }, 0);
  }
  if (!opts.fromEdit) { if (code.isEditor) { editorBroke = false; filled = code.setText(text, { undoable: !!opts.undoable, caret: opts.caret }).catch(editorFailed); } else code.setSource(text, res.errors); }
  else if (!code.isEditor && state.text != null) code.setSource(state.text, res.errors, { keep: true }); // (after Done: its problems, the read-only view's -- its scroll kept)
  if (code.setDiagnostics) code.setDiagnostics(res.errors);
  // (the rows drawn are of the text before it until they are read again: rowsBehind)
  if (opts.keepTree) { const mine = ++rowsAsked; rowsBehind = [...rowsBehind, opts.sent || null]; tree.updateRoot(res.root).then(() => { if (mine === rowsAsked) rowsBehind = []; }, () => {}); } else { rowsAsked++; rowsBehind = []; tree.setRoot(res.root); }
  if (opts.fromEdit || !opts.keepTree) repairUndone = false; // (typed, or another document: the undone Repair is no Redo's to speak of -- a Format leaves it)
  if (!opts.fromEdit && !opts.keepTree) { lintSaid = -1; clearTimeout(taTimer); const t = $('tell'); if (!t.hidden && (ENC_NOTE.test(t.textContent) || t.textContent === FETCHING || t.textContent === YAML_HINT || t.textContent.startsWith('this text reads as '))) t.hidden = true; } // (a fetch this replaced: its toast stayed 4 s over the file) (another document: the last one's encoding note -- also after "YAML: 2 documents —" -- does not stand over it; a paste, New's next, a file) // (a document opened, not typed: its count is the status's to say -- "4 problems" was announced on a load)
  if ((opts.fromEdit || !opts.keepTree) && state.kind === 'json' && state.hasError && linesHinted !== loadGen && (opts.len ?? (text || '').length) < (1 << 20) && !opts.inPlace) { // (inPlace, an Undo: read out before its "undone", which stood over it)
    // (what ends in ] or } is JSON whose start is gone -- the [ of thirty lines of numbers deleted -- or stands under a "# comment, with a comma")
    const tx = typeof text === 'string' ? text : currentText(), as = /^\s*[[{]/.test(tx) ? (/^\s*[[{][^\n]*[\]}]\s*\n/.test(tx) && mostlyJsonLines(tx) ? 'JSON Lines' : '') : !']}'.includes(tx.trimEnd().slice(-1)) && !readsLike(tx) && looksLikeCsv(tx) && !sniffYaml(tx) ? 'a table (CSV)' : ''; // ("[" alone on the first line: an array whose commas are missing)
    if (as) { linesHinted = loadGen; tell(linesHint(as), 10000); }
  }
  if ((opts.fromEdit || !opts.keepTree) && state.kind === 'json' && state.hasError && yamlHinted !== loadGen && (opts.len ?? (text || '').length) < (1 << 20) && ((tx) => !/^[{["]/.test(tx.charAt(afterComments(tx))) && /^(?:["']?[\w$][^:{}[\]\n]*:(?:[ \t]+(?![{[]\s*")(?!.*,\s*$)|[ \t]*$)|- |---|%YAML)/m.test(tx.replace(/^(?:\s*#[^\n]*\n)*\s*/, '').split(/[\r\n]/, 1)[0] /* (a line end of CR alone too: the whole text was its first line, read on from each of its lines, 7 s for 576 KB) */) && looksLikeYaml(tx))(typeof text === 'string' ? text : currentText())) { /* (edits pass no text: the editor's, under 1 MiB; a file named .json that is YAML too) */ const g = loadGen, tx = typeof text === 'string' ? text : currentText(); if (yamlChecking !== g) { yamlChecking = g; work(null, 'yamlClean', { text: tx }, { quiet: true }).then((r) => { if (yamlChecking === g) yamlChecking = -1; if (r && r.ok && g === loadGen && yamlHinted !== g && state.hasError && (typeof text === 'string' || currentText() === tx)) { yamlHinted = g; tell(YAML_HINT, 10000); } }, () => { if (yamlChecking === g) yamlChecking = -1; }); } } /* (used up only when told: a text not yet YAML, fixed after, was hinted no more; one check at a time) */ /* (told only if it parses as YAML with no error -- and still this text) */
  renderLint();
  // (written only when it changes: a live region says each write -- ten edits
  // said the same line ten times)
  state.depth = res.stats.depth;
  const st = (state.kind === 'yaml' ? 'YAML · ' : '') + `${fmtBytes(res.stats.bytes)} · ${res.stats.nodes.toLocaleString('en-US')} node${res.stats.nodes === 1 ? '' : 's'} · depth ${res.stats.depth}` +
    (state.errorsTotal ? ` · ${state.errorsTotal.toLocaleString('en-US')} problem${state.errorsTotal > 1 ? 's' : ''}` : ' · valid');
  // (typing: the bar written, not said -- a reader heard the size after every key; a load, a Format, said)
  $('status').setAttribute('aria-live', opts.fromEdit ? 'off' : 'polite');
  if ($('status').textContent !== st) $('status').textContent = st;
  // (the document's name: kept across a Format, a Repair or an edit -- it
  // named the shelf entry and the downloads; a new load without one has none)
  if (opts.name !== undefined) { let isData = false; if (opts.nameUrl) { try { isData = new URL(opts.name, location.href).protocol === 'data:'; } catch { /* (not a URL) */ } } // (as the URL reads it: " data:" and "da\tta:" too)
    state.name = isData ? 'data' : opts.name; // (a data: link's content was the title; no host named -- this page's was)
    state.nameUrl = !!opts.nameUrl && !isData; } else if (!opts.keepTree && !opts.fromEdit) state.name = null;
  // (a URL's file name only: the whole ?src= string, its query and fragment
  // included, put a link's own words in the title)
  // (a load that pushes an entry: titled once it is pushed -- set before, the entry
  // left took the new document's title, "json.place — hB.json" on A's)
  { const t = state.name ? docTitle() : '', title = 'json.place' + (t ? ` — ${t}` : ''); if (pushFor && pushFor === loadGen) titleAfter = title; else { titleAfter = null; document.title = title; } } // (a name of controls alone: no dangling dash)
  if (!opts.fromEdit && !opts.keepTree && shelfNamed !== null && $('shelfname').value === shelfNamed) $('shelfname').value = shelfNamed = shelfDefaultName(); // (Save to shelf open as another document came in: it was saved under the last one's name. A name typed stays)
  if (!opts.fromEdit) {
    // (a ?path= that does not parse -- [-1] -- selects the root, said; it threw,
    // and the rest of the load was skipped)
    let sel = opts.parts || [];
    if (!opts.parts && opts.path) { try { sel = parsePath(opts.path); } catch { sel = []; setTimeout(() => tell(BAD_LINK_PATH), 0); } } // (not echoed: a link's text in the page's voice)
    // (a path this document has not: the top, said -- nothing was selected,
    // and the last document's path stayed shown)
    // (a link's path names a repeated key's last member, as JSONPath and jq
    // read it: the first was selected, "$.a" one member here and the other there)
    const gen0 = loadGen;
    const want = !opts.parts && opts.path && sel.length ? heroParts(sel).then((s2) => ask('lastParts', { parts: s2 }).then((r) => (r && r.parts) || s2, () => s2)) : Promise.resolve(sel);
    loadSel = want.then((p) => { if (gen0 !== loadGen) return; const stay = !!opts.stay; /* (Format: the rows are the same, the view stays where it was scrolled; a Repair's are not) */ if (opts.caret) { keepNode(p, stay); return; } const sel1 = tree.select(p, { stay, page: true }).then((d) => { if (gen0 !== loadGen) return; if (!d && p.length) { const mine = picks === loadPicks; tree.select([]); if (mine) loadPicks = picks; if (!opts.parts) tell(BAD_LINK_PATH); } }, () => {}); loadPicks = picks; return sel1; /* (a kept selection a Repair took away: $, not a link's message) */ });
  }
  if (state.graphView) refreshGraph(opts.fromEdit || opts.caret ? null : []); else graph.clear(); // ([]: the last document's selection is not this one's; an edit's is) // (hidden: the last document's graph was shown on reopening, until this one's came)
  // (the search list is this document's: run again on a load or an edit --
  // the last document's matches selected the wrong node)
  // (with the box closed, no search work -- it queued ahead of each edit:
  // the list is dropped, and run again when the box opens)
  { const q = $('searchinput').value.trim(), box = $('searchresults');
    if (!$('search').hidden && (q || box.children.length)) { if (opts.fromEdit && box.children.length) box.dataset.stale = '1'; clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(q), opts.fromEdit ? 300 : 0); }
    else if (box.children.length) { searchSeq++; box.replaceChildren(); box.dataset.q = ''; } }
  // (the Transform list is the last document's: a load drops it -- its
  // matches selected nodes of this one; a jq result replaced this one)
  // (a Format, a Repair or its Undo of a large one is a load too: said, the lists went without a word)
  // (marked stale, as an edit's own line: the next key typed said it a second time over it)
  if (!opts.fromEdit) { const same = opts.undoable || opts.inPlace, gone = (id, words) => { if (!same || !$(id).children.length) return []; const li = fineLi(words); li.classList.add('stale'); return [li]; }; $('transformresults').replaceChildren(...gone('transformresults', 'the document changed since — run it again')); $('diffresults').replaceChildren(...(diffBusy && diffBusy === diffSeq ? [fineLi('the diff was dropped: a document was opened while it ran — Diff again')] : gone('diffresults', 'the document changed since — compare it again'))); diffBusy = 0; } // (another document's diff: not shown over this one)
  // (an edit: the list is the text before it, said -- shown as current, a
  // match clicked selected what was gone)
  else if (!opts.sameText) {
    editSeq++;
    // (Validate's errors too: an edit left "$.a must
    // be string" about a value fixed since, unmarked)
    for (const [id, words] of [['transformresults', 'the document changed since — run it again'], ['validateerrors', 'the document changed since — validate it again'], ['diffresults', 'the document changed since — compare it again']]) {
      const tb = $(id); if (!tb || !tb.children.length || tb.querySelector('.stale:not(.schemastale)')) continue; // (the schema's own mark is no document's)
      const li = fineLi(words); li.classList.add('stale'); tb.prepend(li); { const tl = $('tell'); if (tl.hidden || tl.textContent !== words || Date.now() - tellAt > 1500) announce(words); } /* (said just now, not a refusal still shown from before) */ // (each panel's, not only Transform's; not again when Replace has just said it -- the edit's parse came after, said twice)
    }
  }
  // (Validate's list, the inferred schema and the Share link followed no
  // load or Repair/Format/jq Replace: "✓ valid" over a document never
  // validated, an object's schema over an array, a link to the text before)
  if (!opts.fromEdit) {
    const vb = $('validateerrors');
    if (!opts.keepTree) vb.replaceChildren();
    else if (!unchanged && vb.children.length && !vb.querySelector('.stale:not(.schemastale)')) { const li = fineLi('the document changed since — validate it again'); li.classList.add('stale'); vb.prepend(li); }
  }
  if (!unchanged) {
    schemaFollows(!!opts.fromEdit);
    if (opts.fromEdit || opts.caret) insightFollows(); // (an edit: the panel kept the value from before it)
    if (!$('share').hidden) closePanel('share'); // (the focus, if inside, to its button or the view shown)
  }
  // after an edit the selected node moved or changed: its desc read again
  // (copy-node takes its range from it) and the table it shows read again --
  // after every edit: one that took the selected node away leaves the table
  // showing what is there now, and the edits after it too
  // (the table's rows are of the document they were read from: another
  // document, or an edit while it was hidden, and they are read again --
  // the last one's rows stayed, its row 1 marked)
  // (Format, Minify, Repair -- the same document's tree kept: its rows read again where the view is)
  if (opts.keepTree && !opts.fromEdit && state.tableView) tableRefresh(state.selectedParts || []);
  else if (!opts.fromEdit || !state.tableView) table.forget();
  if (!opts.keepTree && !opts.fromEdit) graph.resetZoom();
  if (opts.fromEdit) {
    if (!state.hasError) { const t = $('tell'); if (!t.hidden && /^fix the (?:problems listed|syntax errors) before\b/.test(t.textContent)) t.hidden = true; } // (fixed by this edit: it stood 10 s over a valid document)
    const parts = state.selectedParts;
    descAsked++;
    ask('locate', { parts }).finally(() => { descAsked--; }).then((r) => {
      if (state.selectedParts !== parts) return;
      state.selectedDesc = r.loc ? r.loc.desc : null;
      // (the selected node's path gone -- its key renamed, a parent deleted:
      // the node at the caret named, the editor's selection left as it is;
      // the old path stood in the bar, and the graph lost its mark)
      if (!r.loc && parts.length && code && code.cursorOffset) {
        ask('atOffset', { offset: code.selectionFrom ? code.selectionFrom() : code.cursorOffset() }).then((h) => {
          if (state.selectedParts !== parts) return;
          caretNode(h, true, !!(h && h.hit) && h.hit.parts.length === parts.length); // (as deep: a table's last row deleted, or one before it -- the table stays, as over any other row's; it went to the neighbour's own array)
        }, () => {});
        // (the array shown read again now -- rows deleted before the caret stayed shown; which array, the caret's node decides when it is followed)
        if (state.tableView && table.target) table.refresh(table.target);
      }
      // (Done pressed meanwhile: no caret -- the nearest node around it that is there; the old path stayed in the bar)
      else if (!r.loc && parts.length) (async () => {
        for (let n = parts.length - 1; n >= 0; n--) {
          const up = parts.slice(0, n), h = await ask('locate', { parts: up });
          if (state.selectedParts !== parts) return;
          if (h.loc || !n) { caretNode({ hit: { parts: h.loc ? up : [], desc: h.loc ? h.loc.desc : null } }, true); return; }
        }
      })().catch(() => {});
      else if (state.tableView) tableRefresh(parts);
    }, () => {});
  }
  // (past 1 MiB a YAML one read-only, whatever it did on opening: an edit
  // that makes a parse error converts the whole -- 28 s at 10 MiB, 8 s at 8
  // MiB of documents that converted fast as they opened)
  const editMax = state.kind === 'yaml' ? YAML_EDIT_DEFAULT_MAX : EDIT_DEFAULT_MAX;
  // (not again on each load once the editor's file failed -- a 404: asked again at every open, said each time; Edit tries it)
  if (!opts.fromEdit && !state.editMode && docBytes() <= editMax && editByDefault() && !editLoadFailed) toggleEdit();
  // (the editor on from an earlier document: a 10 MB YAML opened in it, 29 s a
  // key -- read-only, said; Edit then still opens it, warned)
  else if (!opts.fromEdit && state.editMode && state.kind === 'yaml' && docBytes() > YAML_EDIT_DEFAULT_MAX) { toggleEdit().then(() => tell(yamlSlowText(), 8000)); }
  // (on a fresh page too: one that would have opened in the editor, read-only, nothing said)
  // (once a document: Format and Ctrl+Z said it again over their own words)
  else if (!opts.fromEdit && !state.editMode && state.kind === 'yaml' && docBytes() > YAML_EDIT_DEFAULT_MAX && docBytes() <= EDIT_DEFAULT_MAX && editByDefault() && yamlNoted !== loadGen) { yamlNoted = loadGen; tell(yamlSlowText(), 8000); }
  // (JSON past the editor's size: read-only, said as YAML's is -- only the Edit button's tooltip said it; not over a load's own note)
  else if (!opts.fromEdit && !state.editMode && docBytes() > EDIT_DEFAULT_MAX && editByDefault() && yamlNoted !== loadGen && $('tell').hidden) /* (YAML past it too: a 20 MB YAML opened read-only, unsaid) */ { yamlNoted = loadGen; tell(roNote(), 6000); }
  return true;
}

// a load's busy line: the status bar's, and the empty card's while it shows --
// the status bar is in the hidden viewer there: a 30 s hang said nothing
// (New while one loads: its busy line and bar gone with it -- they stayed until the worker finished)
let loadDone = null;
// (a load from the start page, read-only: the focus was on its card, hidden
// now -- to the body, Tab starting over at the top; the document's view takes it)
// (a file picked: the toolbar's button that opened the chooser left as the others are -- View and the sample focused the
// document, File -> Open left focus on File)
let picked = false;
function focusLoaded(text = null) {
  const a = document.activeElement, fromPick = picked; picked = false;
  if (a && a !== document.body && !$('empty').contains(a) && !(fromPick && a.closest('header'))) return;
  // (the paste box typed into while another document loaded -- a ?src= link: left there; keys went to the tree)
  if (a && a.id === 'paste' && a.value.trim() && (text == null || a.value.trim() !== text.trim())) return;
  // (a dialog open, its list emptied by the load with the focus in it: the dialog -- the page behind it is inert)
  const d = [...document.querySelectorAll('body > .panel.dialog')].find((x) => !x.hidden); if (d) { d.tabIndex = -1; d.focus(); return; }
  focusShownView();
}
function loadBusy(label, stoppable = false) {
  loadStoppable = stoppable;
  $('status').setAttribute('aria-live', 'polite');
  const d1 = busyAfter($('status'), label, 150, $('loadbar'));
  const d2 = !$('empty') || $('empty').hidden ? () => {} : ($('emptystop').hidden = !stoppable, busyAfter($('emptybusytext'), label, 150));
  const done = () => { d1(); d2(); if (document.activeElement === $('emptystop') && !$('empty').hidden) $('emptyurl').focus(); /* (Stop hidden with focus: it fell to the page) */ $('emptystop').hidden = true; if (loadDone === done) { loadDone = null; loadStoppable = false; } };
  loadDone = done;
  return done;
}
$('emptystop').addEventListener('click', () => { worker.postMessage({ cmd: 'abortFetch', why: 'stopped' }); loadStoppable = false; /* (as Escape: loadBytes1 reads it) */ if (document.activeElement === $('emptystop')) $('emptyurl').focus(); /* (hidden with focus: it fell to the page) */ $('emptystop').hidden = true; });
// a worker request the user waits on: the loader (busy.js) if it runs long
async function work(label, cmd, data, { quiet = false } = {}) {
  checkVersion(true).catch(() => {});
  if (!quiet) $('status').setAttribute('aria-live', 'polite'); // (said again: typing left the bar silent, and "writing YAML…" after it unsaid)
  const done = label == null ? () => {} : busyAfter($('status'), label, 150, $('loadbar')); // (no label: a check the user does not wait on -- past 150 ms it left the status line empty, till the next edit)
  try { return await ask(cmd, data); } finally { done(); }
}
// opts.yaml: the text is YAML (held as YAML); opts.csv: a table, which the
// worker converts to JSON (its text comes back, and is the document from then on)
async function loadText(text, opts = {}) {
  if (text.length > MAX_TEXT) { navLoad = false; tell(tooLarge(text.length)); return; } // (an Undo's "this entry" not left for the next load)
  const ok = await asLoad(() => loadText1(text, opts));
  if (ok && !opts.inPlace) pageUrl(null); // (an Undo: this entry's address -- ?src=, #data= -- kept; it was set to the bare page)
  return ok;
}
// The address names the document open: a URL's (?src=), a shared one's
// (#data=, left as it is), or none -- a link to a document since replaced,
// kept, would open that one again on a reload or when copied.
// A load that replaces a document shown gets an entry of its own: the one
// it replaced is kept (keepShown) under the entry it had, and Back brings it
// back -- every load replaced the one entry, and Back left the page, the
// edited document with it. A load Back or Forward made is that entry's.
// (pushFor: the load that pushes -- its generation: a load cancelled by the
// next one unset the flag the next had set, and replaced the entry kept.
// navLoad: the next load is Back's or Forward's, taken by it alone -- a paste
// while Back's fetch ran was taken as Back's too)
let navigating = 0, pushFor = 0, navLoad = false;
let titleAfter = null; // (the title of a load whose entry is pushed next)
const titleNow = () => { if (titleAfter !== null) { document.title = titleAfter; titleAfter = null; } };
function pageUrl(src, path = null) {
  if (src && /^(?:blob|data):/i.test(src)) src = null; // (a blob: link lives one page session: written as ?src= it failed on reload)
  // (?path= kept with ?src=: the link still selects that node -- README)
  const want = location.pathname + (src ? '?src=' + encodeURIComponent(src) + (path ? '&path=' + encodeURIComponent(path) : '') : '');
  shownEntry = nextEntry();
  // (over a failed share link's entry -- a copy of the document before it --
  // in its place: pushed after it, Back from here showed that document twice)
  if (pushFor && pushFor === loadGen && !(history.state && history.state.dup)) { pushed(); putState(true, hstate(), want); }
  else putState(false, hstate(), want);
  pushFor = 0;
  titleNow();
  saveView(); // (its node and view, in its own state now)
}
// (before a load replaces the document shown: it kept, the next address a new entry)
function leaving() {
  // (a load still going holds this entry -- Back's refetch: the next load is
  // a new entry, not this one's)
  // (nor the start page with text typed into its box: a file opened over it left no entry, the text lost)
  if (!docOpen() && !pushFor && !loading && !(pasteTyped && $('paste').value.trim())) return;
  if (docOpen()) keepShown();
  pushFor = loadGen + 1; // (this load's, asLoad's next)
}
// Back / Forward: each history entry is the document it showed -- a share
// link's is in its address, a dropped or pasted one's only here (the last
// ENTRY_KEEP, each at most ENTRY_MAX chars, as it was left: its edits too).
// An entry with neither shows what its address names, or the empty page.
const entryDocs = new Map();
let shownEntry = 0, entrySeq = 0;
// (each entry's place in the history, in its state: a new entry pushed cuts
// the ones after it from the history, and their edits can no longer be
// reached -- "leave?" asked over them still)
// (each entry's own place, by its id: kept by the place shown at the time
// it was left, a Forward pressed while another loaded filed it under the
// newer place, and the next push dropped its edits)
// (an entry with no place -- the first, or one the browser made for a link
// typed or followed to a share fragment -- is given one: it was 0, and the
// entries after the one left stayed kept, "leave?" asked over them)
if (!history.state || history.state.pos == null) history.replaceState({ ...(history.state || {}), pos: 0 }, '');
let shownPos = history.state.pos;
const posOf = new Map();
const hstate = () => { posOf.set(shownEntry, shownPos); return { jp: shownEntry, pos: shownPos }; };
// (the node selected and the view, kept in this entry's state -- a reload of a
// share link or a ?src= address read them back; they were lost: the root, no
// table. Not in the address: a share link is the document, megabytes of it)
let viewT = 0;
function saveView() {
  clearTimeout(viewT);
  // (not while a load is going: its selection is the next entry's -- pageUrl saves it once that is pushed)
  viewT = setTimeout(() => { viewT = 0; if (!loading && !pushFor) writeView(); }, 500);
}
// (a browser's limit on state changes -- Safari's, 100 in 30 s -- throws: the entry stays as it was, what called goes on)
function putState(push, st, url) {
  if (push) { try { history.pushState(st, '', url); return; } catch { /* (its own entry, then, in place of the last) */ } }
  try { history.replaceState(st, '', url); } catch { /* (kept as it was) */ }
}
function writeView() {
  const hs = history.state; if (!hs || hs.jp !== shownEntry || !state.rootDesc) return;
  try { history.replaceState({ ...hs, sel: state.selectedParts || [], view: state.tableView ? 'table' : state.graphView ? 'graph' : null }, ''); } catch { /* a browser's limit on state changes: kept as it was */ }
}
// (a view changed less than 500 ms before another document opened: written now, for this entry --
// Back gave the Table it was in before the Graph it was left in)
function flushView() { if (viewT) { clearTimeout(viewT); viewT = 0; writeView(); } }
function pushed() {
  const ahead = [...entryDocs].filter(([, e]) => e.pos > shownPos);
  for (const [id] of ahead) { entryDocs.delete(id); posOf.delete(id); }
  // (not one whose text another entry has still: a Replace undone, then Back)
  const lost = ahead.filter(([, e]) => e.dirty && ![...entryDocs.values()].some((o) => o.text === e.text)).map(([, e]) => plainName(e.name) || 'an earlier document');
  // (Back from an edited document, then New or another file: the browser drops what was ahead -- its edits went unsaid)
  // (with the load's own note, not over it: "converted from CSV" was never seen)
  if (lost.length) setTimeout(() => {
    const t = $('tell'), prev = !t.hidden && Date.now() - tellAt < 1000 ? t.textContent + '; ' : '';
    const msg = `the edits of ${lost.join(', ')} are gone — ${lost.length === 1 ? 'it was' : 'they were'} ahead in the history (Forward), and a new document takes that place`;
    tell(prev + msg, 10000, msg);
  }, 0);
  shownPos++;
}
// (an id is this page load's: entries from before a reload keep theirs,
// which must name nothing kept now)
const ENTRY_RUN = Math.random().toString(36).slice(2, 10);
const nextEntry = () => `${ENTRY_RUN}:${++entrySeq}`;
const ENTRY_KEEP = 8, ENTRY_MAX = 8 * 1048576, ENTRY_HELD_MAX = 200 * 1048576; // (characters held for Back, all entries: some 400 MB)
const heldDropped = new Set(); // (entries let go by the total: Back to one says so, not "the last 8")
let droppedSay = null; // (said after a Back or Forward has loaded: the load's "fetching…" stood over it at once)
// (edits not read yet: the selected node by its place after them, [start, end, depth] -- its path is the text's before:
// an item put in ahead of $.a[1].k and another file opened at once, Back had $.a[1].k selected, by then another value;
// Done pressed at once the same. Null when its path holds, or it went with them)
function unreadPlace() {
  const d = state.selectedDesc, depth = (state.selectedParts || []).length;
  if (!depth || !d || !code || !code.isEditor || code.isFilling() || !(flushing || code.hasChanges())) return null;
  let at = [d.start, d.end]; for (const c of [...(flushing && sentNow || []), code.changesNow()]) if (c) { at = placeAfter(c, at[0], at[1]); if (at[2] === 3) return null; }
  return [at[0], at[1], depth];
}
let unreadLeft = null; // (that place as the load began: kept again once the load is applied, the edits are dropped by then)
function keepShown(keep = null) { // keep: the entry a Back or Forward goes to -- never the one let go
  flushView();
  finishFill();
  if (!shownEntry || !docOpen()) return; // (comments alone, or emptied, too: New then Back lost the notes typed over a document)
  const text = String(asLoaded(currentText() ?? '')); // (its line ends as it came: Back gave its \n copy)
  entryDocs.delete(shownEntry);
  // (its edits, if none is saved anywhere, kept as edits: Back brought the
  // text back as if loaded so, and a reload lost it unasked)
  // (dirty: read when asked -- its shelf entry may be deleted, or put back, while it waits here)
  const at = keptIn.where(currentText() ?? ''), dirty = !isKept(at), orig = dirty ? state.orig ?? '' : undefined;
  let where = keptIn; if (!dirty) { where = new Kept(); for (const p of at) where.add(text, p); }
  where.rest();
  const now = currentText() ?? '', asCame = origSeq === cameSeq && (dirty || (state.orig != null && (now === state.orig || sameButCR(now, state.orig)))), asShelf = shelfOrigSeq === origSeq; // (asShelf: the text the shelf entry opened -- Back to it then read as another)
  // (an edited one kept whatever its size, and dropped last: a 9 MB edit, or
  // one under 8 pastes after it, went unasked)
  if (dirty || text.length <= ENTRY_MAX) entryDocs.set(shownEntry, { text, bom: state.bom, kind: state.kind, name: state.name, nameUrl: state.nameUrl, parts: state.selectedParts ? [...state.selectedParts] : [], get dirty() { return !!text && !isKept(at); }, keptIn: where, orig, asShelf, asCame, pos: posOf.get(shownEntry) ?? shownPos, jsonlAs: state.jsonlAs, jsonlFrom: state.jsonlFrom }); // (and the node selected; a JSON Lines file's lines, for Download)
  while (entryDocs.size > ENTRY_KEEP) {
    let drop = null;
    // (nor the one just left: 8 edited ones before it, it was the only one without unsaved edits -- downloaded, then New, and Back said "no longer kept")
    for (const [id, e] of entryDocs) if (!e.dirty && id !== keep && id !== shownEntry) { drop = id; break; }
    if (drop == null) break;
    entryDocs.delete(drop);
  }
  { const e = entryDocs.get(shownEntry), p = unreadPlace(), u = unreadLeft; unreadLeft = p ? { id: shownEntry, gen: loadGen, text, p } : u && u.id === shownEntry && u.gen === loadGen - 1 && u.text === text ? u : null; if (e) e.place = unreadLeft && unreadLeft.p; }
  // (edited ones too past a total: four 50 MB edits, New after each, held
  // 288 MB and grew on -- the oldest let go first, and said, not the one
  // just left)
  const held = () => { let n = 0; for (const e of entryDocs.values()) n += e.text.length + (e.orig === undefined ? 0 : e.keptIn.size()); return n; };
  const lost = [];
  while (held() > ENTRY_HELD_MAX) {
    let drop = null;
    // (those without edits first, at the last the one just left too: kept, it cost the oldest its edits, which are nowhere else)
    for (const [id, e] of entryDocs) if (!e.dirty && id !== keep) { drop = id; if (id !== shownEntry) break; }
    if (drop == null) for (const id of entryDocs.keys()) if (id !== shownEntry && id !== keep) { drop = id; break; }
    if (drop == null) break;
    const e = entryDocs.get(drop); entryDocs.delete(drop); heldDropped.add(drop);
    if (e.dirty) lost.push(plainName(e.name) || 'an earlier document');
  }
  // (one message for all: two let go at once showed only the second's)
  if (lost.length) { const msg = `the edits of ${lost.join(', ')} are no longer kept for Back and Forward — too much held (Download keeps edits; a shelf entry has only what was saved)`; if (navigating) droppedSay = msg; else setTimeout(() => { const t = $('tell'), prev = !t.hidden && Date.now() - tellAt < 1000 ? t.textContent + '; ' : ''; tell(prev + msg, 10000, msg); }, 0); /* (after New's own word, not under it: "new document — Back brings back the one before" stood at once in its place) */ }
}
// (a web page pasted or opened -- an error page saved as .json -- said as one, as a fetched one is: it opened as "0 nodes · 2 problems", unsaid)
const WEB_PAGE = /^\s*<(!doctype html|html[\s>])/i;
// (enc: a file's or a link's encoding note, '' for none; null for a paste, whose wrapping is off already)
const webPageSaid = (text, res, enc = null) => {
  if (!state.hasError || typeof text !== 'string') return false;
  if (WEB_PAGE.test(text.slice(0, 1024))) { tell('this is a web page (HTML), not JSON — an error or sign-in page saved in its place?', 8000); return true; }
  // (JSON in a code fence, behind )]}', below a command: a paste opens what is inside; the file was "unexpected character "`"", the way to it unsaid)
  const un = enc !== null && !res.from && text.length < (1 << 20) ? unwrapPasted(text) : null, inside = un ? insideSaid(un, state.kind === 'yaml', !yamlValuesOnly()) : '';
  if (inside) { yamlHinted = linesHinted = loadGen; tell(inside + (enc ? ` — ${enc}` : ''), 12000); return true; }
  // (code, a log, a stack trace, a style: opened as JSON with problems, "unexpected character "d"", and nothing said why. After a load only, never while typing)
  const mine = state.kind === 'json' && !res.from, like = mine ? readsLike(text) : '';
  // (a table or a YAML named .json: said as one already, and how to open it -- "there is no JSON in this text" took that hint's place)
  const no = mine && !like && linesHinted !== loadGen ? notJson(text) : '', not = no && !sniffYaml(text) ? no : ''; if (!like && !not) return false;
  const also = [unwrapNote, enc].filter(Boolean).map((s) => ` — ${s}`).join(''); unwrapNote = null;
  if (not) { tell(not + also, 10000); return true; }
  tell(`this reads like ${like}, not JSON — to open it as YAML, save it as a .yaml file and open that${also}`, 10000);
  return true;
};
// (the last load's failure: it stood over this one, and past its Stop. The
// ask-first card is a question still open -- its button -- and stays till one is)
function hideFailure() { if (!$('urlwarn').querySelector('button')) $('urlwarn').hidden = true; }
async function loadText1(text, opts) {
  let res;
  hideFailure();
  mark('jp:load-asked');
  const gen = loadGen; // (New since: this load is not wanted)
  const done = loadBusy(`reading ${fmtBytes(text.length)}…`);
  try { res = await ask('parse', { text, yaml: !!opts.yaml, csv: opts.csv || false, jsonl: !!opts.jsonl, jsonlHint: !!opts.jsonlNamed }); } catch (err) { done(); tell(err.message); return; } /* (jsonlNamed: lines known to be JSON Lines -- a shelf record: its "1\n2" lines were one value) */
  done();
  if (gen !== loadGen || (opts.stopped && opts.stopped())) return; // (stopped: repairYaml's)
  mark('jp:load-parsed');
  // for the tests: which parser ran in the worker (wasm | js), and its ms
  Object.assign(document.documentElement.dataset, { parser: res.parser, parseMs: res.parseMs, parseSteps: JSON.stringify(res.parseSteps) });
  if (!(await applyParsed(res, res.from || res.dropped ? res.text : text, { ...opts, load: true }))) return;
  focusLoaded(text); state.jsonlAs = res.from && res.from.kind === 'JSON Lines' ? state.orig : null; state.jsonlFrom = res.from && { ...res.from, bom: res.from.bom || !!res.bom }; /* (a file's BOM is taken off as it is read: said by the load) */ // (Download writes it back as lines while unedited)
  if (webPageSaid(text, res)) { /* said */ } else if (res.from) toldFrom(res.from);
  // (with a fence's note, as toldFrom joins it -- the fence's alone was said over it; not again on Back, as JSON Lines)
  else if (res.documents > 1 && !opts.noNote) { const also = unwrapNote ? ` — ${unwrapNote}` : ''; unwrapNote = null; tell(`YAML: ${res.documents.toLocaleString('en-US')} documents read as an array${also}`, also ? 8000 : undefined); }
  mark('jp:load-applied');
  return true;
}
// pasted text: YAML when it reads as YAML and not as JSON (yaml.js
// looksLikeYaml), else a table when it reads as one (csv-import looksLikeCsv)
// (JSON as it is often copied: in a Markdown code fence, behind an XSSI
// guard ")]}'", or as a JSONP call -- read as CSV, as YAML, as broken; the
// wrapping taken off and said, the JSON inside opened)
// (past the part of a long line shown: said where -- line 1 was marked, the
// node 19 MB along it, unsaid; a problem clicked there too. Once a line, not
// at each key: ten arrow moves were ten messages, each read out. Format
// splits a line of a valid document; a broken one's, Repair)
function tellPastCap(offset) {
  if (code.isEditor || !code.lineCol) return;
  const lc = code.lineCol(offset);
  if (lc.col > CODE_LINE_CAP && capTold !== lc.line) { capTold = lc.line; const el = $('tell'), was = !el.hidden && el.textContent.startsWith('undone — ') ? `${el.textContent.split('; it is at line ')[0]}; ` : ''; /* (an Undo's word stood 80 ms, then this over it; one place with it, the last: each problem pressed after an Undo added its own) */ const at = `it is at line ${lc.line.toLocaleString('en-US')}, column ${lc.col.toLocaleString('en-US')} — past the ${CODE_LINE_CAP.toLocaleString('en-US')} characters of the line shown` + (state.kind === 'yaml' ? '' : state.hasError ? ': Repair, then Format, splits the line' : ': Format splits the line'); tell(was + at, 8000, at); }
  else if (lc.col <= CODE_LINE_CAP) capTold = -1;
}
let lintClick = 0;
let unwrapNote = null; // (an unwrapped paste's note, said with a conversion's: the CSV one was overwritten)
function unwrapPasted(text) {
  if (text.length > 64 << 20) return null;
  const head = text.slice(0, 64), tail = text.slice(-64);
  let m;
  // (words around one code fence, as a chat's answer is copied -- "Here is the config:" made it YAML of 6 problems with
  // valid JSON inside, and Repair refused it. Not one in a table's quoted cell -- an export of issues was cut to it --, nor
  // of another language; two blocks: left as they are.
  // The closing fence may be missing, the end not copied)
  if (text.length < 4 << 20 && !/^\s*[[{]/.test(head)) {
    const f = [...text.matchAll(/^```.*$/gm)], o = f.length && f.length < 3 ? /^```([\w+-]*)\s*$/.exec(f[0][0]) : null;
    const q = o ? text.slice(0, f[0].index).replace(/""/g, '') : '', inCell = (q.split('"').length & 1) === 0 && /^$|[\n,;\t|]/.test(q.charAt(q.lastIndexOf('"') - 1)); // (a quote open there, at a cell's start)
    if (o && !inCell && (!f[1] || /^```\s*$/.test(f[1][0]))) {
      const from = f[0].index + f[0][0].length, inner = text.slice(from, f[1] ? f[1].index : text.length).replace(/^\r?\n/, ''), words = text.slice(0, f[0].index) + (f[1] ? text.slice(f[1].index + f[1][0].length) : '');
      if (words.trim() && inner.trim() && !holdsJson(words, true) && (/^(?:json[5cl]?|ndjson|ya?ml)$/i.test(o[1]) || (!o[1] && /^\s*(?:\{|\[\s*(?:[[{"'\]]|(?:true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*[,\]]))/.test(inner)))) { const j = jsonIn(words); return { text: inner, what: `the words${j ? `, with ${j} in them,` : ''} and the \`\`\` code fence around it` }; }
    }
  }
  // (one fence: a fence line inside is two blocks, text between them)
  if (/^\s*```/.test(head) && /```\s*$/.test(tail) && (m = /^\s*```[\w+-]*[ \t]*\r?\n([^]*?)\r?\n[ \t]*```\s*$/.exec(text)) && !/^[ \t]*```/m.test(m[1])) return { text: m[1], what: 'the ``` code fence around it' };
  if ((m = /^\s*\)\]\}'?,?[ \t]*\r?\n?/.exec(head)) && /^\s*[[{]/.test(text.slice(m[0].length, m[0].length + 64))) return { text: text.slice(m[0].length), what: `the ${m[0].trim()} prefix before it` };
  // (a call around JSON: what is inside must be JSON -- "Results ([a] and [b])" and two calls were cut into broken JSON)
  if (/^\s*[A-Za-z_$][\w$.]*\s*\(\s*[[{]/.test(head) && /[\]}]\s*\)\s*;?\s*$/.test(tail)) { const a = text.indexOf('('), b = text.lastIndexOf(')'); try { JSON.parse(text.slice(a + 1, b)); } catch { const inner = text.slice(a + 1, b).trim(); if (!/^\s*[A-Za-z_$][\w$.]*\(\s*\{/.test(head) || !inner.endsWith('}') || /\)\s*(?:[-+*/%,;|&^<>!=?:]+\s*)?[A-Za-z_$][\w$.]*\s*\(/.test(inner.replace(/"(?:[^"\\\n]|\\.)*"?/g, '""'))) return null; } /* (outside its strings: "y(t)=x(t)" in one is no second call) */ /* (an object's only: "f([1,2]) + g([3])" and a CSV "id([x],…)" were cut) */ /* (not JSON inside: still a callback's, written name( -- broken JSON or JSON Lines in it shown as such -- but no second call) */ return { text: text.slice(a + 1, b).trim(), what: `the ${text.slice(0, a).trim()}( … ) call around it` }; }
  return jsonAround(text); // (words, line numbers, a command, HTTP headers, a log's time around JSON that is whole: json-around.js)
}
// a share link of this page, pasted: opened as the link is, by its fragment
// (fetched, it was "the server sent a web page"; in the paste box, a broken document)
function openOwnShare(text) {
  let u; try { u = new URL(String(text).trim()); } catch {
    // (a link made in another browser, too long an address for this one -- Firefox's 1,048,576 characters: "that is not a web address")
    const s = String(text).trim(); if (!s.startsWith(location.origin + location.pathname) || !/^[^#\s]*#(?:path=[^&\s]*&)?(?:data|yaml)=\S*$/i.test(s)) return false;
    tell(`that share link is too long for this browser to open (${s.length.toLocaleString('en-US')} characters) — open it in another one (Chrome, Edge or Safari), or ask for the file`, 10000);
    return true;
  }
  if (u.origin !== location.origin || u.pathname !== location.pathname) return false;
  // (this page's ?src= link: followed as a link is -- a local address in it asked first -- not fetched: "the server sent a web page")
  if (!readShareFragment(u.hash)) { if (!srcParam(u.searchParams)) return false; u.hash = ''; history.pushState(null, '', u.href); onNav(); return true; } // (in the page, an entry of its own: loaded anew, the document before and its edits were lost past the browser's own cache -- the same link again put the file over them, no Back to them)
  // (the link open now: said -- its hash set to '' and back made two entries,
  // the second's cancelled run left the address bare, and a reload lost it)
  if (u.search === location.search && u.hash === location.hash) {
    // (edited: the link's own document on an entry of its own, the edits a Back
    // away -- "the one open" left no way to it but a reload)
    if (docOpen() && docUnsaved()) { history.pushState(null, '', u.href); onNav(); return true; }
    tell('that share link is the one open'); return true;
  }
  // (another query -- an old ?path=, or this page on a ?src= -- the link in
  // full: its hash alone kept this page's query, two documents in one address)
  if (u.search !== location.search) { history.pushState(null, '', u.href); onNav(); return true; } // (in the page, as above)
  location.hash = u.hash; // (a navigation: its own entry, opened by hashchange as a link is)
  return true;
}
// (typed by hand in the box, View pressed: it has no other copy until it is open. A load that failed -- the worker's file
// did not come, "reload the page" -- left it as if kept: the reload dropped it unasked)
// (View pressed twice: the second load is the typed text's too, and the first, given up for it, puts nothing back)
let boxOpening = false, boxSeq = 0;
const loadPasted = (text) => {
  const box = $('paste').value, typed = (pasteTyped || boxOpening) && text === box && !/^\s*https?:\/\/\S+\s*$/i.test(text), my = typed ? ++boxSeq : 0;
  const settled = (r) => { if (typed && my === boxSeq) { boxOpening = false; if (!r && $('paste').value === box) pasteTyped = true; } return r; };
  if (typed) boxOpening = pasteTyped = true;
  return Promise.resolve(loadPasted1(text)).then(settled, (err) => { settled(false); throw err; });
};
const loadPasted1 = (text) => {
  if (!text.replace(/^\uFEFF/, '').trim()) { tell('nothing to open — the box is empty'); return; } // (spaces only: "empty document" opened in the editor; pasted on the page it was "nothing to open")
  if (/^\s*https?:\/\/\S+\s*$/i.test(text)) {
    if (openOwnShare(text)) return;
    if (text === $('paste').value) { pasteTyped = false; return loadUrl(text.trim()); } // (an address alone in the box, Open pressed: fetched, as Load URL does -- it opened as a document of 2 problems)
  }
  const typed = pasteTyped && text === $('paste').value; if (text === $('paste').value) pasteTyped = false; // (another text pasted on the page: the box's typed text stays, kept as on a file open)
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1); // (a byte order mark, as an opened file's: pasted, it was "unexpected character")
  const un = unwrapPasted(text);
  if (un) text = un.text;
  unwrapNote = un ? `${un.what} left out` : null;
  // (a table whose header has no ":" is a table, whatever its cells say: a cell "disk: low" made a log CSV YAML)
  const yaml = sniffYaml(text); // (the box's own text: a document pasted on the page is the clipboard's)
  // (by the load's own number: a CSV's original is the JSON it became, and
  // "the original is the typed text" missed it)
  if (yaml) text = text.replace(/^\u001e+\ufeff?/, ''); // (a record mark before YAML: dropped, as before JSON -- the YAML reader kept it in the first key)
  const p = loadText(text, { yaml, csv: !yaml && looksLikeCsv(text), jsonl: !yaml }), g = loadGen;
  // (a table pasted with uneven rows or a space before a quote: "unexpected character" and nothing of CSV --
  // the same file named .csv opens as one)
  const csvish = !yaml && text.length < (1 << 20) && !readsLike(text) && looksLikeCsvLoosely(text);
  return Promise.resolve(p).then((r) => { if (csvish && r && loadGen === g && state.kind === 'json' && state.hasError) tell('this reads like a table (CSV) with uneven rows or quotes — save it as a .csv file and open that to read it as one, its problems said', 10000); if (typed && r && loadGen === g) keptIn = new Kept(); if (un && r && loadGen === g && unwrapNote) tell(`opened what was inside — ${unwrapNote}`, 8000); unwrapNote = null; return r; });
};
// ("opens read-only", said as the load ended, was replaced 3 ms later by what the file was converted from: said with it)
const roSaid = () => { const s = $('tell').hidden ? '' : $('tell').textContent; return s && (s === roNote() || s === yamlSlowText()) ? ` — ${s}` : ''; };
// (a table converted to JSON says so)
function toldFrom(f, enc = '') {
  const ro = roSaid(), also = (unwrapNote ? ` — ${unwrapNote}` : '') + (enc ? ` — ${enc}` : '') + ro; unwrapNote = null; enc ||= ro; // (enc: its bytes' note -- not UTF-8, bad bytes -- said with it: the conversion's alone hid them)
  if (f.kind === 'JSON Lines') { tell(`JSON Lines: ${f.rows.toLocaleString('en-US')} line${f.rows === 1 ? '' : 's'} read as an array${f.broken ? ` — ${f.broken.toLocaleString('en-US')} not a whole JSON value, kept as ${f.broken === 1 ? 'its' : 'their'} text` : ''}${also}`, also ? 8000 : undefined); return; } // (longer with a note joined: the encoding's went at 4 s)
  if (f.kind === 'JSON text sequence') { tell(`JSON text sequence: ${f.rows.toLocaleString('en-US')} record${f.rows === 1 ? '' : 's'} read as an array${also}`, also ? 8000 : undefined); return; }
  const made = [f.numHeader ? `its first row, ${f.numHeader === 'json' ? 'with JSON in it' : 'all numbers or dates'}, read as the header — a data row?` : '', f.blankRows ? `${f.blankRows.toLocaleString('en-US')} blank line${f.blankRows === 1 ? '' : 's'} read as an empty cell` : '', f.blankSkipped ? `${f.blankSkipped.toLocaleString('en-US')} blank line${f.blankSkipped === 1 ? '' : 's'} between rows skipped` : '', f.shortRows ? `${f.shortRows.toLocaleString('en-US')} row${f.shortRows === 1 ? '' : 's'} shorter than the header — ${f.shortRows === 1 ? 'its' : 'their'} last keys left out` : '', f.renamed ? `${f.renamed.toLocaleString('en-US')} header${f.renamed === 1 ? '' : 's'} renamed (empty or repeated)` : '', f.extraCols ? `${f.extraCols.toLocaleString('en-US')} column${f.extraCols === 1 ? '' : 's'} past the header named "column N"` : '', f.jsonCells ? `${f.jsonCells.toLocaleString('en-US')} cell${f.jsonCells === 1 ? '' : 's'} of JSON text read as ${f.jsonCells === 1 ? 'its value' : 'their values'}` : ''].filter(Boolean).join('; ');
  const dn = (d) => (d === '\t' ? 'tabs' : `“${d}”`); const by = f.guessed ? ` (separated by ${dn(f.delim)} — a guess: its first row has as many ${typeof f.guessed === 'string' ? `${dn(f.guessed[0])} as ${dn(f.guessed[1])}` : '“,” as “;”'})` : f.delim && f.delim !== ',' && f.delim !== '\t' ? ` (separated by ${f.delim === ' ' ? 'spaces' : `“${f.delim}”`})` : ''; // (the separator it took, when not the kind's own)
  const past = f.pastQuote ? `${f.pastQuote.toLocaleString('en-US')} quoted cell${f.pastQuote === 1 ? ' has' : 's have'} more text after ${f.pastQuote === 1 ? 'its' : 'their'} closing quote — a quote inside is written "" in CSV, not \\"` : '', all = [made, past].filter(Boolean).join('; ');
  tell(`converted from ${f.kind}${by}: ${f.rows.toLocaleString('en-US')} row${f.rows === 1 ? '' : 's'}, ${f.columns.toLocaleString('en-US')} column${f.columns === 1 ? '' : 's'}${all ? ` (${all})` : ''}${also}`, all || enc || f.guessed ? 8000 : undefined);
}

// the node at the editor's caret, selected as a click in the read-only view
// selects it -- quietly, the caret and the typing left where they are
// (moved: the same node, its place another since an edit before it)
function caretNode(h, renamed = false, moved = false) {
  const np = h && h.hit ? h.hit.parts : [];
  if (!renamed && partsKey(np) === partsKey(state.selectedParts || [])) return;
  // (a row that is an array, pressed in the table, and a row typed before it: the table still the one it is a row of, as over an edit after it)
  const row = moved && state.tableView && np.length && np[np.length - 1].index !== undefined && tableOver(state.selectedParts || []) ? np[np.length - 1].index : -1;
  // (the pressed cell gone -- its row deleted, or the cell itself -- and the caret in another row of the array the table shows: that table stays. Told
  // by the table's own array, not by the depth: a number in a row that is an array, [3][1], gone, the caret on [1], and the table went to row 1's own)
  const t0 = renamed && state.tableView ? table.target : null, stay = t0 && np.length > t0.length && np[t0.length].index !== undefined && partsKey(np.slice(0, t0.length)) === partsKey(t0) && partsKey((state.selectedParts || []).slice(0, t0.length)) === partsKey(t0) ? np.slice(0, t0.length) : null;
  // (no node there -- past the text's end: the root, its place with it -- without, Ctrl+C in the tree did nothing, unsaid)
  state.selectedParts = np; state.selectedPath = formatPath(np); state.selectedDesc = (h && h.hit ? h.hit.desc : state.rootDesc) || null;
  showPath(np);
  // (the tree too, quietly -- the caret stays: the bar said $.bb, the tree had none selected and its keyboard row elsewhere)
  tree.select(np, { quiet: true }).catch(() => {});
  if (state.graphView && !graph.select(np)) refreshGraph(); // (not drawn: drawn again, with it -- as selectNode)
  if (state.tableView) { if (renamed) table.refresh(tableArr(np)); if (row >= 0) table.setTarget(np.slice(0, -1), row); else tableTo(np); } // (the renamed array's: the old path read "Not an array") (its row marked, as a tree click marks it: the caret on item 2 left the last clicked row marked)
  if (stay) { const m = np[stay.length + 1]; table.setTarget(stay, np[stay.length].index, m ? (m.key ?? `column ${m.index + 1}`) : null); }
  if (!renamed && !$('insightpanel').hidden) updateInsight(np); // (a rename's: insightFollows reads it)
  saveView(); // (in the entry, as a tree click's: a reload went back to $)
}
// (a click or an arrow in the editor: the node there, after a moment -- the
// path bar and the tree stayed on the last one; while edits wait, the
// worker's text is not the editor's: left to the edit's own follow)
// (a node picked in the tree, all of it still selected -- the root, its caret at the start: a Format keeps it. Asked of
// its offset, a YAML map's is its first key's too: $.b went to $.b.x)
// (as the editor selects it: a YAML block text without its last line break, a value not there as a caret)
const nodeWhole = () => { const d = state.selectedDesc; if (!d || !code.selectionTo) return false; const a = code.selectionFrom(), b = code.selectionTo(), [x, y] = codeSpot(d, d.start, d.end); return state.selectedParts.length ? (a !== b || x === y) && a === x && (b === y || (state.kind === 'yaml' && b === y - 1)) : a === b && a === d.start; };
// (typing past a value's end, a comma, a line break: the node around it is no better a name than the one there)
const isAbove = (h) => { const np = h && h.hit ? h.hit.parts : [], sp = state.selectedParts || []; return np.length <= sp.length && partsKey(np) === partsKey(sp.slice(0, np.length)); };
// (a log's lines, a YAML file's documents are one array here: "Cannot index array" and "0 matches" said no more)
// (where its first item is an object: of [1, 2] the query said would have failed too)
function itemsHint(box, q) {
  if (!state.rootDesc || state.rootDesc.type !== 'array' || state.hasError) return;
  const li = fineLi(`${state.jsonlAs != null ? 'the lines are one array here' : 'the document is an array'} — for each of its items: ${cutText(q, 200)}`); li.hidden = true; box.append(li);
  ask('graph', { parts: [], maxNodes: 2, sel: [] }).then((r) => { li.hidden = !(r.nodes[1] && r.nodes[1].type === 'object'); }, () => {});
}
let caretTimer = 0, caretAsk = 0, caretStep = null;
function onCaret(step = false) {
  clearTimeout(caretTimer);
  // (a click, a key at once after it: the click's node still, whatever the key made of the text)
  if ((step === 'typed' || step === 'spot') && caretStep !== null) step = caretStep;
  caretStep = step;
  caretTimer = setTimeout(caretNow, 150);
}
// (at once: Copy path asks for the node just typed)
let caretBusy = null;
function caretNow() {
  clearTimeout(caretTimer); const step = caretStep; caretStep = null;
  if (!code || !code.isEditor || !state.rootDesc) return;
  // (edits waiting: asked again once they are in -- a click then a key at once left the bar on the old node)
  // (a load under way: its document's caret then -- the old one's node was marked in the new tree)
  if (code.hasChanges() || code.isFilling() || flushing || loading || (step && (descAsked || followP))) { onCaret(step); return; }
  if (step === 'spot') { spotAgain(); return; }
  // (typing: not on a text broken for the moment, nor while a pick waits for its place)
  if (step === 'typed' && (marked || state.hasError || code.selectionFrom() !== code.selectionTo())) return;
  if (step && nodeWhole()) { if (step === true) spotAgain(); return; } // (an Undo that gave back a node picked whole: that one still, not its first key's)
  const gen = loadGen, my = ++caretAsk, off = code.selectionFrom ? code.selectionFrom() : code.cursorOffset();
  // (an Undo that gave back a node picked whole, another one selected since: that node -- a YAML map's start is its first key's too, and the bar said $.a[1].k over all of $.a[1])
  const to = code.selectionTo ? code.selectionTo() : off; caretBusy = (step === true && to > off ? nodeAt(off, to, -1) : Promise.resolve(null)).then((n) => (n ? { hit: n } : ask('atOffset', { offset: off }))).then((h) => { if (gen !== loadGen || my !== caretAsk) return; if (code.isEditor && (code.hasChanges() || flushing)) onCaret(step); else if (step !== 'typed' || !isAbove(h)) caretNode(h); }, () => {}).finally(() => { if (my === caretAsk) caretBusy = null; });
}
let lintSaid = -1;
function renderLint() {
  const errs = state.errors, n = state.errorsTotal ?? errs.length;
  let whole = null; const words = (e) => problemWords(e.message, state.len < 4 << 20 ? (whole ??= currentText()) : '', e.offset ?? 0); // (the text asked for once, and only with a problem to show)
  const at = [...$('lintlist').children].indexOf(document.activeElement); // (the row in focus, by its place: drawn again, it fell to the page -- Ctrl+Z on a problem)
  // (editing: a change of the count said, quietly -- a comma typed that broke the document said nothing; the status is silent while typing)
  if (state.editMode && n !== lintSaid && lintSaid >= 0) announce(n ? `${n.toLocaleString('en-US')} problem${n === 1 ? '' : 's'}` : 'no problems', { key: 'lint', ms: 1200 });
  lintSaid = state.editMode ? n : -1;
  $('lintcount').textContent = n ? n.toLocaleString('en-US') : ''; // (grouped, as the list's note: "120000" beside "120,000")
  // the icons-only bar hides the label, so the count is in the name too
  $('linttoggle').setAttribute('aria-label', n ? `Problems (${n.toLocaleString('en-US')})` : 'Problems');
  $('lint').hidden = n === 0 && !state.editMode; // (kept while editing: each pause on a broken state opened it and the text moved down 37 px, and back)
  $('linttoggle').setAttribute('aria-expanded', String(!$('lint').hidden && !$('lintlist').hidden)); // (as shown: the editing bar's "no problems" list is shown too)
  $('lint').classList.toggle('editing', !!state.editMode && !$('lintlist').hidden); // (one height while editing, whatever the count: each problem's row moved the text; folded, none -- a blank 76 px band) // (as shown: "expanded" with the bar hidden and no problems)
  // (listed by place: as raised, an unclosed bracket's said at its start after what followed it, a repeated key after its
  // value -- the first row was not the first problem in 2,449 of 23,792 broken texts. Which ones: as before)
  $('lintlist').replaceChildren(...firstProblems(errs, 200).slice().sort((a, b) => (b.first ? 1 : 0) - (a.first ? 1 : 0) || (a.offset ?? 0) - (b.offset ?? 0)).map((e) => { // (first: "what is below is not in the tree")
    const li = document.createElement('li');
    li.className = 'lint-' + e.severity;
    // (read-only: line and column as the code view counts them -- a lone \r is
    // a line break there; the editor makes every break a \n)
    const lc = !code.isEditor && code.lineCol && e.offset != null ? code.lineCol(e.offset) : e;
    // (shown, not as raised: a key's U+202E in "duplicate key …" turned the message around)
    // (a long message -- a duplicate key of 200,000 characters -- cut, as the tree cuts the key: the bar scrolled 1.5 million pixels)
    const why = e.said || words(e), msg = why.length > 300 ? cutText(why, 300) + '…' : why; // (said: a JSON Lines line's own fault)
    li.textContent = `${e.severity === 'warning' ? '⚠' : '✕'} line ${lc.line}, col ${lc.col}: ${shownText(msg)}`;
    li.setAttribute('aria-label', `${e.severity === 'warning' ? 'warning' : 'error'}, line ${lc.line}, column ${lc.col}: ${shownText(msg)}`); // (the glyph and colour alone said which)
    // (typed since the list: its place there -- the edit sent and read first, the
    // same problem then; the old offset put the caret inside the new text)
    actionable(li, async () => {
      const my = ++lintClick; // (the last click's place: three quick ones ended on the first)
      let off = e.offset;
      if (code.isEditor && (flushing || (code.hasChanges && code.hasChanges()))) {
        const i = errs.indexOf(e);
        await sendEdits();
        if (my !== lintClick) return;
        // (the same problem: its message, the nearest in the list to where it was -- by index alone, one deleted before it said "the list is new")
        const now = state.errors || [];
        let e2 = null; for (let d = 0; d < now.length && !e2; d++) for (const j of [i - d, i + d]) if (now[j] && now[j].message === e.message) { e2 = now[j]; break; }
        if (!e2) { tell('the problems changed with the edit — the list is new'); return; }
        off = e2.offset;
      }
      code.scrollToOffset(off); code.selectRange(off, off + 1); capTold = -1; tellPastCap(off);
      // (the tree, path bar and graph to the node there, quietly -- the caret stays on the problem: the tree stayed at $)
      ask('atOffset', { offset: off }).then((h) => {
        if (my !== lintClick || !h || !h.hit) return;
        const np = h.hit.parts;
        state.selectedParts = np; state.selectedPath = formatPath(np); state.selectedDesc = h.hit.desc || null;
        showPath(np); saveView();
        tree.select(np, { quiet: true }).catch(() => {});
        if (state.graphView && !graph.select(np)) refreshGraph(); // (a problem far down the document: the graph stayed at the root, nothing marked)
        if (!$('insightpanel').hidden) updateInsight(np); // (Insight too: it kept the node before)
        if (state.tableView) tableTo(np);
      }, () => {});
      // (the editor focused, a caret at the problem: Enter on the item left the focus in the list; the
      // problem's character left selected, the next key typed replaced it -- [1,] became [1a])
      if (code.isEditor && code.focus) { code.selectRange(off, off); code.focus(); }
      else $('code').focus({ preventScroll: true }); // (read-only: the code's line, as the editor's -- it went to the tree)
    });
    return li;
  }));
  // (one Tab stop, arrows within: each of 200 problems was a stop between the
  // bar and the document)
  { const l = [...$('lintlist').children], k = Math.max(0, Math.min(at, l.length - 1)); l.forEach((li, i) => { li.tabIndex = i === k ? 0 : -1; }); if (at >= 0) { if (l.length) l[k].focus(); else focusShownView(); } }
  // (editing, none: a row saying so, the list a line high -- the first problem's row moved the text down 24 px, and back)
  if (!n && state.editMode && !$('lintlist').hidden) { const li = document.createElement('li'); li.className = 'lint-note'; li.textContent = 'no problems'; $('lintlist').append(li); }
  // (the count is every problem; the list, the first 200: said)
  if (n > Math.min(200, errs.length) && errs.length) { const li = document.createElement('li'); li.className = 'lint-note'; li.textContent = `the first ${Math.min(200, errs.length).toLocaleString('en-US')} of ${n.toLocaleString('en-US')} problems listed`; $('lintlist').append(li); }
}

// -- input routes ----------------------------------------------------------
// A file or a URL is read by the worker, as bytes (worker.js 'load'): the
// parser takes them as they are, and the decoded text comes back with the tree.
function loadBytes(src, opts, failed) { return asLoad(() => loadBytes1(src, opts, failed)); }
let loadNote = ''; // (what the last file or address said of itself as it opened: openFile's words go after it)
const NO_MEMORY = /allocation failed|allocation size overflow|out of memory|invalid (?:array|string) length|string longer than/i; // (the engines' words)
async function loadBytes1(src, opts, failed) {
  let res;
  mark('jp:load-asked');
  const gen = loadGen; // (New since: this load is not wanted)
  const what = src.file ? `opening ${saidName(src.file.name)} · ${fmtBytes(src.file.size)}…` : `fetching ${opts.name}…`;
  hideFailure();
  const done = loadBusy(what, !src.file); // (a fetch: Stop beside it)
  try {
    res = await ask('load', src);
    // (stopped once its bytes were in, the worker reading them: nothing there to abort, and it opened all the same)
    if (!src.file && !loadStoppable && gen === loadGen) {
      if (!docOpen()) worker.postMessage({ cmd: 'drop' });
      throw new Error('stopped');
    }
  } catch (err) {
    done();
    if (gen !== loadGen) return;
    const text = await Promise.resolve(failed(err));
    if (text) tell(text);
    return;
  }
  done();
  if (gen !== loadGen) return;
  mark('jp:load-parsed');
  // for the tests: which parser ran in the worker (wasm | js), and its ms
  Object.assign(document.documentElement.dataset, { parser: res.parser, parseMs: res.parseMs, parseSteps: JSON.stringify(res.parseSteps), readMs: res.readMs, yamlMs: res.yamlMs ? JSON.stringify(res.yamlMs) : '' });
  // (the host it came from, not the one asked: a redirect from a trusted host's open redirect read as that host's)
  if (res.finalUrl && opts.nameUrl) { try { if (new URL(res.finalUrl).host !== new URL(opts.name, location.href).host) opts = { ...opts, name: res.finalUrl }; } catch { /* (not one) */ } }
  // (a link's public address redirected into this device's network: not
  // shown unasked -- an open redirect anywhere walked past the ask-first card)
  if (res.finalUrl && opts.fromLink) {
    const host = localTarget(res.finalUrl, location.href);
    if (host) { hideTell(FETCHING); askLocal(host, res.finalUrl, opts.path, true); return false; }
  }
  if (!(await applyParsed(res, res.text, { ...opts, load: true }))) return;
  focusLoaded(); state.jsonlAs = res.from && res.from.kind === 'JSON Lines' ? state.orig : null; state.jsonlFrom = res.from && { ...res.from, bom: res.from.bom || !!res.bom }; /* (a file's BOM is taken off as it is read: said by the load) */ const encNote = res.encoding === 'utf-8' ? `not valid UTF-8: ${res.badBytes.toLocaleString('en-US')} bad byte${res.badBytes === 1 ? '' : 's'} shown as � (Download writes � in their place)` : res.encoding ? `not UTF-8: read as ${res.encoding}${res.maybe ? ` (if its letters look wrong: it reads as ${res.maybe.join(' or ')} too — open it from an address whose server names that charset)` : ''}${res.badBytes ? `, ${res.badBytes.toLocaleString('en-US')} place${res.badBytes === 1 ? '' : 's'} no character in it, shown as �` : ''} — Download saves it as UTF-8` : res.notNamed ? `read as UTF-8, though the server named ${res.notNamed}: its bytes are valid UTF-8` : '';
  if (webPageSaid(res.text, res, encNote)) { /* said */ } else if (res.from) toldFrom(res.from, encNote);
  else if (res.documents > 1) tell(`YAML: ${res.documents.toLocaleString('en-US')} documents read as an array${encNote ? ` — ${encNote}` : ''}${roSaid()}`, encNote || roSaid() ? 8000 : undefined); // (as JSON Lines says it: three documents became an array, unsaid)
  // (beside "this text reads as a table": over it, that stood for no time at all)
  else if (encNote) { const t = $('tell'), hint = linesHinted === gen && !t.hidden && t.textContent.startsWith('this text reads as ') ? `${t.textContent} — ` : ''; tell(hint + encNote, hint ? 12000 : 8000, encNote); }
  loadNote = tellCount !== applyTells ? $('tell').textContent : '';
  mark('jp:load-applied');
  return true;
}
// (the installed app, opened on a file: manifest file_handlers)
if ('launchQueue' in window) window.launchQueue.setConsumer(async (p) => {
  if (!p.files || !p.files.length) return;
  const files = [];
  for (const h of p.files) { try { files.push(await h.getFile()); } catch { /* (a folder, or access refused) */ } }
  if (!files.length) { tell(p.files[0].kind === 'directory' ? 'a folder cannot be opened — open a file' : 'could not read the file'); return; } // (nothing was said)
  openFirst(files, p.files.length > 1 ? (n) => `${p.files.length} files opened: ${n} shown (one at a time)` : null); // (the rest went unsaid)
});
// of several files, the first that opens -- those that may be text first: an
// image first was refused, the JSON after it not opened
function openFirst(files, said) {
  const notText = (f) => /^(image|video|audio|font)\/|^application\/wasm$/.test(f.type) || /\.(png|jpe?g|gif|webp|bmp|ico|zip|7z|rar|pdf|exe|wasm|mp[34]|wav)$/i.test(f.name);
  const tries = [...files.filter((f) => !notText(f)), ...files.filter(notText)].slice(0, 5); // (five at most: each is read to be refused)
  openFile(tries[0], { rest: tries.slice(1), said });
}
// a document on screen, one with no value in it too (comments only: the
// start page's card was drawn beside it)
const docOpen = () => !!state.rootDesc || !$('viewer').hidden;
// rest: the files that came with it, tried in turn while each is refused
// (jq.wasm, then sample.json: neither opened); said: the words for the one
// opened, of several -- once it is ("opened" was said of one refused)
// first: why the first was refused; lost: why those that are text were
function openFile(file, { rest = [], said = null, first = null, lost = '' } = {}) {
  if (!file) return;
  const refused = (failed) => {
    const why = `could not open ${saidName(file.name)}: ${failed}`; // (over an open document too: "CSV: the quoted field opened on line 2 is never closed" named no file, and read as of the one shown)
    if (rest.length) openFile(rest[0], { rest: rest.slice(1), said, first: first || why, lost: lost || (/^not a text file/.test(failed) ? '' : ` — ${why}`) });
    else shareFail(first || why);
  };
  if (file.size > MAX_TEXT) { refused(tooLarge(file.size)); return; } // (on the card with no document open: an earlier file's failure stood there)
  const nm = file.name.replace(/\.gz$/i, ''); // (x.json.gz: unpacked in the worker, read as x.json)
  const yaml = isYamlName(nm) || /yaml/i.test(file.type);
  const csv = !yaml && (csvDelimiterOfName(nm) || /^text\/(csv|tab-separated-values)$/i.test(file.type));
  // (a name that says nothing of its kind -- no extension, .txt: its text tells, as a paste's)
  const sniff = !yaml && !csv && !/\.(json|jsonc|json5|geojson)$/i.test(nm);
  let failed = null;
  loadBytes({ file, yaml, csv, sniff }, { name: file.name }, (err) => { failed = err.message === WORKER_DEAD || /^(YAML|CSV|TSV|JSON Lines|not a text file|the file could not be read)|too large|gzip|could not be loaded|nests too deeply/.test(err.message) ? err.message : NO_MEMORY.test(err.message) ? 'this browser tab has too little memory left for it — close other tabs, or reload the page and open it first' : 'could not read the file'; return ''; })
    // (no document open: the failure on the start page's card, as a link's is -- an earlier card, "opened before the page was
    // reloaded", stood as the alert, this one a passing toast. The card or the toast: both, it was heard twice)
    .then((ok) => {
      if (ok) {
        pageUrl(null);
        // (after what the load itself said, if it did: a CSV's note, an encoding's)
        // (heard: its own part -- the load's note, said a moment ago, was read out twice)
        if (said) { const own = said(saidName(file.name)) + lost; tell((loadNote ? loadNote + ' — ' : '') + own, loadNote || lost ? 10000 : 8000, own); }
        return;
      }
      if (failed) refused(failed); // (else another load since)
    });
}
// selectPath: ?path=, the node to select once it is open
// fromLink: the page's own ?src= (asked first if it leads into this network)
// a link's password out of the address (?src=, #src=): refused before any
// request, the message masks it -- the address bar and history kept it whole
function scrubPassword(abs) {
  try {
    { const u = new URL(abs); if (!u.password && !u.username) return; } // (a user name alone too: a token is sent as one)
    const here = new URL(location.href);
    const clean = (params) => { let changed = false; for (const k of ['src', 'url']) { const v = params.get(k); if (!v) continue; try { const w = new URL(v, location.href); if (w.password || w.username) { w.password = ''; w.username = ''; params.set(k, w.href); changed = true; } } catch { /* (no URL: left) */ } } return changed; };
    const q = here.searchParams, h = new URLSearchParams(here.hash.slice(1));
    const cq = clean(q), ch = here.hash.length > 1 && clean(h);
    if (ch) here.hash = h.toString();
    if (cq || ch) history.replaceState(history.state, '', here.href);
  } catch { /* (an address no URL: nothing to take out) */ }
}
// (an address no URL with a password in it -- "user:sec ret@[x": the card
// masked it, the address bar and history kept it whole): masked there too
function scrubMasked() {
  try {
    const here = new URL(location.href); let changed = false;
    const q = here.searchParams;
    for (const k of ['src', 'url']) { const v = q.get(k); if (v && maskUrl(v) !== v) { q.set(k, maskUrl(v)); changed = true; } }
    if (changed) history.replaceState(history.state, '', here.href);
  } catch { /* (nothing to take out) */ }
}
function loadUrl(url, selectPath = null, fromLink = false) {
  const nav = navLoad; // (Back's: the address is this one's -- read before the load takes it)
  if (!url) { navLoad = false; return; }
  // (absolute: the worker resolves a relative URL against its own script)
  let abs;
  try { abs = new URL(url, location.href).href; } catch {
    // (Back's, to an address no URL: the flag left set made the next load
    // Back's too, and the document shown -- another entry's -- stayed)
    navLoad = false;
    if (nav && docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); }
    // (none of the link's words: a sentence after the address, quoted and cut
    // to 80, still read as this page telling you something -- a quote in it
    // closed ours)
    scrubMasked();
    { const raw = maskUrl(url), w0 = raw.split(/[\s\p{Cf}\u2800\u3164\u115F\u1160\uFFA0]/u)[0], w = shownUrl(w0, 80); /* (cut before shown: at a space, or a blank that is none -- braille, Hangul fillers, zero-width; "http://[x\u200Byour\u200Bsession" read as one run) */ shareFail(`could not fetch ${w}${w0.length < raw.length && !w.endsWith('…') ? '…' : ''}: that is not a web address — nothing was fetched`); } /* (to its first space: the words after it a sentence of the link's, read as the page's) */ /* (its password masked, cut to 80: a link's words, a whole sentence, read as the page's) */ return; // (the start page's card, as every other failed link: a toast at boot went unseen -- ?src=example.com:99999 said nothing)
  }
  // (a data: link is the document itself, in the address: ?src=data:... sent it to the page's server on every open -- refused, as a share link keeps it in the fragment)
  if (/^data:/i.test(abs)) { navLoad = false; if (nav && docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); } shareFail('a data: link is not opened here — it puts the document in the address, which goes to the server; Share link makes one that keeps it in the #fragment'); return; }
  if ($('empty').hidden) tell(FETCHING); // (the start page says it beside Stop) (after the data: refusal: said, then left in the status region)
  const path = new URL(abs).pathname.replace(/\.gz$/i, ''), yaml = isYamlName(path), csv = !yaml && csvDelimiterOfName(path);
  // (a path that says nothing of its kind: the server's type, else the text)
  return loadBytes({ url: abs, yaml, csv, sniff: !yaml && !csv && !/\.(json|jsonc|json5|geojson)$/i.test(path) }, { name: url, nameUrl: true, path: selectPath, fromLink }, async (err) => {
    if (/^cancelled:/.test(err.message)) { hideTell(FETCHING); return null; } // (another document opened: no failure card for this one -- nor its toast, 4 s over the file)
    scrubPassword(abs); scrubMasked(); /* (and one the card masks that no URL holds as a password -- "user:pw d@[x", a user: link) */ // (refused, a password in it: kept in the address bar and history -- taken out)
    // (Back to this address, stopped: another entry's document was left under it -- the start page, as a failed one leaves)
    if (err.message === 'stopped') { hideTell(FETCHING); if (nav && docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); $('empty').hidden = false; } tell('stopped — nothing was opened'); return ''; } // (Stop pressed: no failure card)
    // (YAML's and CSV's limits too; and Back's, to an address that no longer opens: another entry's document stayed under it)
    if (/^(YAML|CSV|TSV|JSON Lines|not a text file)/.test(err.message) && (nav || !docOpen())) { if (docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); } $('empty').hidden = false; $('urlwarn').hidden = false; $('urlwarn').textContent = `could not open ${shownUrl(abs)}: ${err.message}`; hideTell(FETCHING); return ''; } // (on the start page's card, as a 404 is: a 10 s toast over an empty page, then nothing)
    if (/^(YAML|CSV|TSV|JSON Lines|not a text file)/.test(err.message)) return err.message; // (TSV: its own word for its limit -- "could not read the file" said in its place)
    // A blocked read stays on the empty card. The status line hides after 4 s.
    // (a document open: asked for over it, it stays, and the failure is said;
    // Back to this address, it was another entry's -- the card alone, as the
    // address says: it was shown under the card)
    if (docOpen() && !nav) { tell(await urlFailText(abs, err), 10000); return ''; }
    if (docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); }
    $('empty').hidden = false;
    $('urlwarn').hidden = false;
    $('urlwarn').textContent = await urlFailText(abs, err);
    $('urlwarn').scrollIntoView({ block: 'nearest' }); // (above the URL box: on a phone scrolled down to it, off the screen -- nothing seen to happen)
    hideTell(FETCHING); // (said on the card: the toast stayed past 60 s)
    return '';
  }).then((ok) => { if (ok) { pageUrl(url, selectPath); hideTell(FETCHING); } return ok; }); // (the toast hidden on success too: it stayed 4 s over the opened document)
}
// A link's ?src= at this device or its local network: asked first, on the
// empty page's card. (Opened unasked, a link made the visitor's browser send a
// GET to their own router or intranet; the Load URL box, typed here, is not a link.)
// (blanks that are no space -- zero-width, braille, Hangul fillers -- around a link's address: trimmed as spaces are; ?src=%E2%80%8B was this site's path, HTTP 404)
const BLANKS = /^[\s\p{Cf}\u2800\u3164\u115F\u1160\uFFA0]+|[\s\p{Cf}\u2800\u3164\u115F\u1160\uFFA0]+$/gu;
const trimLink = (v) => String(v ?? '').replace(BLANKS, '');
// a link's address parameter: ?src=, or ?url= (a link already shared) -- the one holding an address, src first; both blank, the one there
function srcParam(params) {
  for (const name of ['src', 'url']) if (trimLink(params.get(name))) return { name, value: params.get(name) };
  for (const name of ['src', 'url']) if (params.has(name)) return { name, value: '' };
  return null;
}
// (a link's address written as it is, "?src=https://h/q?id=5&token=7": the address ends at its first & -- another document
// opened as if it were the one meant, unsaid. Not joined again: an &path= may be either's)
function cutAddress(search, name) {
  const m = new RegExp(`[?&]${name}=https?://([^&]*)&(.*)$`, 'i').exec(search);
  const more = m && m[1].includes('?') ? m[2].split('&').filter((p) => p && !/^(?:path|src|url|utm_\w+|fbclid|gclid)(?:=|$)/.test(p)) : [];
  return more.length ? cutText(more[0].split('=')[0], 40) : null;
}
// (a link's document, and the cut said: with the load's own notice, which it wiped -- "read as windows-1252" -- and not over
// another document opened meanwhile, or "stopped")
async function openLink(sp, path) {
  const at = cutAddress(location.search, sp.name), ok = await openSrc(sp.value, path, sp.name);
  if (at !== null && (ok === true || (!docOpen() && !$('urlwarn').hidden))) {
    const t = $('tell'), had = ok === true && !t.hidden ? t.textContent.trim() : '';
    tell(`${had ? had + '; ' : ''}the link’s address was read only up to “&${at}” — in a link, an address with & in it must be percent-encoded (& as %26)`, 12000);
  }
  return ok;
}
function openSrc(url, selectPath = null, pname = 'src') {
  if (!trimLink(url)) { const nav = navLoad; navLoad = false; if (nav && docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); } /* (Back to it: the document shown was another entry's) */ shareFail(`the link’s address (?${pname}=) is empty — nothing was fetched`); return Promise.resolve(false); } // (?src=%20%20%20: the start page, nothing said)
  url = withScheme(trimLink(url), false); // (?src=127.0.0.1:8080/x.json: a host, as the box reads it -- it was this site's path, HTTP 404; a bare domain stays a path here: a link's my.data/x.json was this site's)
  const host = localTarget(url, location.href);
  if (!host) return loadUrl(url, selectPath, true);
  // (a load still going is cancelled: landing after, it replaced the card,
  // and this entry's address became its)
  worker.postMessage({ cmd: 'abortFetch' }); worker.postMessage({ cmd: 'abortValidate' });
  if (jqStop) jqStop();
  loadGen++;
  askLocal(host, url, selectPath, false);
  return Promise.resolve(false);
}
// the ask-first card, on the empty page (a document shown is cleared, the
// entry's address kept)
function askLocal(host, url, selectPath, redirected) {
  navLoad = false;
  if (docOpen()) { const st = history.state, href = location.href; newDoc(); history.replaceState(st, '', href); }
  $('empty').hidden = false;
  const card = $('urlwarn');
  card.textContent = redirected
    ? `This link was redirected to ${host}, an address on this device or its local network. Its document was not shown. Open it only if you expected that. `
    : `This link opens a document from ${host}, an address on this device or its local network. Nothing has been fetched yet. Open it only if you expected that. `;
  const go = document.createElement('button');
  go.type = 'button'; go.textContent = `${redirected ? 'Open' : 'Fetch'} from ${host}`;
  go.addEventListener('click', () => { card.hidden = true; loadUrl(url, selectPath); });
  card.append(go);
  card.hidden = false;
}
// a shared document (#data=...): on opening the page, and when a share link
// is pasted into this tab's address bar (only its fragment changes: no reload)
// (on the start page too, as a failed URL's: the toast alone went, the plain page left)
function shareFail(msg) { if (!docOpen()) { $('empty').hidden = false; $('urlwarn').textContent = msg; $('urlwarn').hidden = false; } else tell(msg); } // (the card or the toast: both, a screen reader heard it twice)
function openShare(frag, path) {
  // (a document open: kept, the card not drawn over it, and the Back flag cleared -- the next load was taken as Back's)
  if (!frag.payload) { navLoad = false; shareFail('bad share link: it holds no document — the link was cut short'); return Promise.resolve(false); }
  return asLoad(async () => {
    try {
      const gen = loadGen;
      const res = await work('opening the shared document…', 'parseShare', frag);
      if (gen !== loadGen) return false; // (New since)
      if (!(await applyParsed(res, res.text, { path, load: true }))) return false;
      // (an older link has no check: one changed in transit opened as another document, "valid", unsaid)
      const notes = [res.badBytes && `not valid UTF-8: ${res.badBytes.toLocaleString('en-US')} bad byte${res.badBytes === 1 ? '' : 's'} shown as �`, res.unchecked && 'an older share link — it has no check for damage: if this is not the document meant, ask for the link again'].filter(Boolean);
      if (notes.length) tell(notes.join('; '), 10000); // (as a file's: a link's bad bytes opened unsaid)
      return true;
    } catch (err) { shareFail('bad share link: ' + err.message); return false; }
  });
}
// (popstate: a load since may have replaced an entry's address with
// another's -- the same address both, no hash change between them; and
// hashchange for a fragment navigation a browser fires no popstate for --
// one of them per navigation, popstate first where both come)
let navSeen = null; // (the address popstate handled: its hashchange, if one comes, is the same navigation)
addEventListener('popstate', () => { navSeen = location.href; onNav(); });
addEventListener('hashchange', () => {
  const seen = navSeen === location.href; navSeen = null;
  if (seen) return;
  // (#notes, a link within the page: no document's -- it closed the one open)
  if (!readShareFragment(location.hash) && docOpen() && !(history.state && history.state.jp)) { history.replaceState(hstate(), ''); return; }
  onNav();
});
// an entry's kept selection and view put back on its document, opened again
// from its link or address -- as a reload's viewBack does
function entryViewBack(hs0, keptSel) {
  if (keptSel) tree.select(keptSel).catch(() => {});
  if (hs0 && 'view' in hs0) { const v = hs0.view; if (v === 'table' && !state.tableView) toggleTable(); else if (v === 'graph' && !state.graphView) toggleGraph(); }
}

async function onNav() {
  navigating++;
  try { await onNav1(); } finally { navigating--; if (droppedSay && !navigating) { tell(droppedSay, 10000); droppedSay = null; } }
}
async function onNav1() {
  hideTell(BAD_LINK_PATH); // (the last link's: it stood over the next link's document, found)
  // (a fragment that is no share link -- #notes, a link within the page --
  // on a new entry: the document stays, the entry its; it closed the
  // document, popstate coming before hashchange)
  // (a bare '#' too: location.hash is '' for it)
  if (docOpen() && !(history.state && history.state.jp) && (location.hash || location.href.endsWith('#')) && !readShareFragment(location.hash)) {
    keepShown(); pushed(); history.replaceState(hstate(), ''); return; // (a link within the page: an entry of its own, after the one left)
  }
  keepShown(history.state && history.state.jp);
  if (history.state && history.state.pos != null) shownPos = history.state.pos;
  else {
    // (a new entry the browser made: a share link typed or followed in the
    // page. Its place written at once: one whose link failed stayed with
    // none, and Forward onto it later cut every entry after it as if new)
    pushed();
    history.replaceState({ ...(history.state || {}), pos: shownPos }, '');
  }
  const id = history.state && history.state.jp;
  const hs0 = history.state; // (read before newDoc: it wrote {pos} over the entry's shelf id, and a Back after a reload found none)
  const kept = id ? entryDocs.get(id) : null;
  const frag = readShareFragment(location.hash);
  const params = new URLSearchParams(location.search);
  if (kept) {
    // (as it was left; the address stays the entry's own)
    navLoad = true;
    if (await asLoad(() => loadText1(kept.text, { yaml: kept.kind === 'yaml', name: kept.name ?? undefined, nameUrl: kept.nameUrl, parts: kept.parts, bom: kept.bom, noNote: true }))) {
      shownEntry = id; posOf.set(id, kept.pos);
      // (the entry's view, as a reload restores it: Back kept the Graph a later document was shown in)
      if (hs0 && 'view' in hs0) { const v = hs0.view; if (v === 'table' && !state.tableView) toggleTable(); else if (v === 'graph' && !state.graphView) toggleGraph(); else if (!v && state.tableView) toggleTable(); else if (!v && state.graphView) toggleGraph(); }
      keptIn = kept.keptIn; if (kept.orig !== undefined) state.orig = kept.orig; // (still edited: leaving asks)
      if (kept.asShelf) shelfOrigSeq = origSeq;
      if (!kept.asCame) cameSeq = -1; // (its Format was not the link's text; an edited one has the link's in orig, and edited back is it)
      if (kept.jsonlFrom) { state.jsonlAs = kept.jsonlAs; state.jsonlFrom = kept.jsonlFrom; } // (Back to a JSON Lines file: it downloaded as a .json array)
      if (kept.place && code.isEditor) { const m0 = codeMoves(), gen = loadGen; await loadSel; /* (its old path gone, a key renamed: $ first) */ const n = await nodeAt(...kept.place).catch(() => null); if (n && gen === loadGen && loadPicks === picks && m0 === codeMoves() && partsKey(n.parts) !== partsKey(state.selectedParts || [])) tree.select(n.parts, { page: true }).catch(() => {}); }
    }
  } else if (frag) {
    navLoad = true;
    // (a ?src= page's own &path= is its document's: not the link's -- "not one this document has", and kept in the address)
    const own = new URLSearchParams(params); if (srcParam(own)) own.delete('path'); /* (a blank ?src= as a set one: its &path= was taken as the link's) */
    // (the entry's own selection and view, as a reload restores them: Back to it after a reload opened it at $, no table, and wrote that over them)
    const keptSel = hs0 && Array.isArray(hs0.sel) && hs0.sel.length ? hs0.sel : null;
    if (await openShare(frag, keptSel ? null : frag.path ?? own.get('path'))) { entryViewBack(hs0, keptSel); shownEntry = nextEntry(); history.replaceState(hstate(), '', fragOnly(frag, own)); }
    // (a link that opened nothing, the document before still shown: the entry
    // made its -- left as "#data=", the Back from the next document landed on
    // it, that document still shown and the link refused again; A a Back later)
    else if (docOpen() && shownEntry && entryDocs.has(shownEntry)) history.replaceState({ ...hstate(), dup: true }, '', location.pathname + location.search);
  } else if (srcParam(params)) { const sp = srcParam(params); navLoad = true; const keptSel = hs0 && Array.isArray(hs0.sel) && hs0.sel.length ? hs0.sel : null; if (await openLink(sp, keptSel ? null : params.get('path'))) entryViewBack(hs0, keptSel); }
  else if (docOpen() || loading) {
    newDoc(); shownEntry = 0; if (hs0) putState(false, hs0); // (this entry's own state: newDoc left its place alone -- Back pressed twice after a reload, a Forward to it was an empty page, no word, its shelf document unnamed)
    { const a = document.activeElement; if (!$('empty').hidden && (!a || a === document.body || !a.isConnected || a.closest('[hidden]'))) $('emptyopen').focus(); } /* (not offsetParent: a fixed dialog's -- Help open -- has none, and the focus left it) */ // (Forward to the start page: the focus was left on the page, as New puts it on Open)
    // (an entry that had a document no longer kept -- past the last 8: said,
    // not an empty page unexplained)
    if (id) notKeptOrShelf(id, hs0);
  }
  else if (id) notKeptOrShelf(id, hs0);
  else $('urlwarn').hidden = true; // (an entry's failure card: not this one's) // (a load still going is cancelled: it landed on this entry)
}
// (framed by another site: shown as a link only -- frame-ancestors is a
// header, and a host that does not send it left the page frameable, its
// buttons under another site's clicks)
function framedElsewhere() {
  if (window.top === window.self) return false;
  try { return window.top.location.origin !== location.origin; } catch { return true; }
}
// (an old link's ?path= into the fragment: left in the address, a reload, a
// bookmark, a copy of it sent the document's keys to the server again)
function fragOnly(frag, params) {
  // (a ?src= page's query: not this document's -- a link typed over it kept ?src= beside #data=, two documents in one address)
  if (srcParam(params)) { const u = new URL(location.href); u.search = ''; return u.href; }
  if (!params.get('path')) return undefined;
  if (frag.path != null) { const u = new URL(location.href); u.searchParams.delete('path'); return u.href; } // (both: the fragment's is the one opened)
  return shareUrl(location.href, frag.payload, frag.kind);
}
// (said on the empty page's card, as a failed load is: a toast was gone by the
// time it was read)
// (an entry of an earlier load of the page: forgotten by the reload, not by
// the cap -- "the last 8 are kept" after a reload with 2 open was wrong)
function notKept(id) {
  $('urlwarn').hidden = false;
  $('urlwarn').textContent = heldDropped.has(id) ? `that document is no longer kept — the documents held for Back and Forward passed some ${fmtBytes(ENTRY_HELD_MAX)} in all. Open it again to see it.`
    : String(id).startsWith(ENTRY_RUN + ':')
    ? `that document is no longer kept — the last ${ENTRY_KEEP} opened are, up to ${fmtBytes(ENTRY_MAX)} each. Open it again to see it.`
    : 'that document was opened before the page was reloaded — documents are kept only until then. Open it again to see it.';
}
async function boot() {
  await initCode();
  const frag = readShareFragment(location.hash);
  const params = new URLSearchParams(location.search);
  // (reloaded: the node and the view this entry had, over the address's path)
  const hs = history.state && history.state.jp ? history.state : null;
  // (not as the link's path: written into the address as &path= -- sent to the
  // page's server on the next reload -- and one gone said "the link's path is
  // not one this document has"; selected after, silently, if it is still there)
  const kept = hs && Array.isArray(hs.sel) && hs.sel.length ? hs.sel : null, keptView = hs && hs.view;
  const bootHref = location.href;
  // (a share link over a ?src= page's address: its &path= is that page's, not the link's -- as onNav has it)
  const own = new URLSearchParams(params); if (frag && srcParam(own)) own.delete('path');
  const viewBack = (ok) => {
    // (the address as the link wrote it: its own &path= went -- a bookmark of it then selected nothing)
    if (ok && kept && location.href !== bootHref && new URL(bootHref).searchParams.get('path') != null) history.replaceState(history.state, '', bootHref);
    // (the node kept gone -- the file changed: the link's own path, as a first open selects it; $ the first reload, the path the second)
    const linkPath = frag ? frag.path ?? own.get('path') : params.get('path');
    if (ok && kept) tree.select(kept).then((d) => { if (d == null && linkPath) { let p = []; try { p = parsePath(linkPath); } catch {} if (p.length) tree.select(p).catch(() => {}); } }, () => {});
    if (ok && keptView === 'table' && !state.tableView) toggleTable(); else if (ok && keptView === 'graph' && !state.graphView) toggleGraph();
  };
  if (frag) { const ok = await openShare(frag, kept ? null : frag.path ?? own.get('path')); if (ok) { shownEntry = nextEntry(); history.replaceState(hstate(), '', fragOnly(frag, own)); } viewBack(ok); return; }
  // src is the name, as on cad.place. url still opens a link already shared.
  const sp = srcParam(params); // (blank -- ?src=, spaces alone -- openSrc says the address is empty: trimmed here, the start page said nothing)
  if (sp) { openLink(sp, kept ? null : params.get('path')).then(viewBack, () => {}); return; }
  $('empty').hidden = false;
  if (history.state && history.state.jp) notKeptOrShelf(history.state.jp, history.state, viewBack); // (reloaded on a document's entry: said, as Back to one says -- an empty page, no word)
}

// -- actions ---------------------------------------------------------------
async function doFormat(minify) {
  // (a Format of a document as it came is no edit to keep: the page asked
  // before leaving after a Format alone)
  const st = { clean: true };
  const run = formatOnce(minify, st).catch((err) => tell(err.message)).finally(() => {
    if (code && code.isEditor && !code.isFilling() && code.hasChanges()) scheduleEdit(); // (typing held while it formatted)
    else if (spotOf !== null) onCaret('spot');
  });
  formatRun = run;
  try { await run; } finally { if (formatRun === run) formatRun = null; }
  if (st.clean && !(code && code.isEditor && code.hasChanges())) {
    // (as kept as it was, where it was: on the shelf only, a delete there asks still)
    if (st.from != null) st.keptIn.same(st.from, currentText());
  }
}
// (a nesting past the parser's limit is no problem to fix: said as the limit)
// (the limit, when it is the only error: a syntax one beside it is to fix)
function deepOnly() { const errs = (state.errors || []).filter((e) => e.severity === 'error'), deep = errs.length === 1 && /^nesting deeper than/.test(errs[0].message) ? errs[0] : null; const n = deep && /\d+/.exec(deep.message); return n ? +n[0] : 0; }
// (Repair named for JSON, as Transform's refusal names it: a comment or a trailing comma was to be mended by hand)
const fixBefore = (what) => `fix the problems listed before ${what}` + (state.kind === 'yaml' ? '' : ' (Repair mends many of them: comments, trailing commas, quotes)');
function fixFirst() {
  if (!state.rootDesc && afterComments(currentText()) >= currentText().length) return 'nothing to format — the document holds no value: see the problems listed'; // (comments alone: sent to Repair, which failed)
  const n = deepOnly() ? [String(deepOnly())] : null;
  return n ? `cannot format: the document nests deeper than ${n[0]} levels, the most this page reads` : fixBefore('formatting');
}
// (st.clean: nothing was typed since st.from, the text it formats -- read
// before the Format alone, words typed while it ran were taken as saved, and a
// reload lost them unasked)
async function formatOnce(minify, st = {}) {
  await sendEdits(); // format the text as typed, and judge its errors, not the last pause's
  st.from = currentText(); st.keptIn = keptIn;
  // (a load under way: hasError is still the old document's, and the worker
  // would format the new one -- a text with syntax errors, its values lost)
  if (loading) { tell(WAIT_LOAD); return; }
  if (!state.rootDesc) { if (state.hasError) tell(fixFirst()); return; } // (comments or white space only: no value, its problems listed -- said, not silence)
  if (state.hasError && !(!minify && yamlInfOnly())) { tell(fixFirst()); return; } // (a YAML .inf is valid YAML: formatted as YAML, kept -- it was refused, fixable only by changing the data)
  // (its parts, not its path: which of a repeated key is selected)
  const keepParts = () => (state.selectedPath !== null ? state.selectedParts : null); // (when the text is put in: a row clicked while it formatted was undone)
  const what = minify ? 'minifying…' : 'formatting…';
  const gen = loadGen; // (a load since: the document is another -- not this Format's)
  // Typing while the worker formats is held in the editor (flushOnce): sent
  // then, an edit would land on the formatted text the worker holds, come back
  // stale, and send the editor's unformatted text whole behind it. After the
  // reply, typing since goes first -- whole, as the worker's text is the
  // formatted one -- and the text is formatted again.
  const format = async (opts) => { formatHold++; try { return await work(what, 'format', opts); } finally { formatHold--; } };
  // (in the editor still, or taken out of it by Done: "typed, Done" formatted the text before, the typing gone, no question on leaving)
  let done0 = doneTyped, clean = st.clean; st.clean = false;
  const typed = () => doneTyped !== done0 || (code.isEditor && !code.isFilling() && code.hasChanges());
  let res;
  mark('jp:edit-format-asked');
  // editing: only the changed span comes back, and only it goes into the editor
  const diff = code.isEditor && !code.isFilling();
  try { res = await format({ minify, indent: 2, diff }); } catch (err) { tell(err.message); return; }
  if (gen !== loadGen) return;
  mark('jp:edit-format-answered');
  if (res.formatter) Object.assign(document.documentElement.dataset, { formatter: res.formatter, formatMs: res.formatMs, formatSteps: JSON.stringify(res.formatSteps) });
  if (res.mid != null) {
    // the editor must still hold the text the worker formatted (no typing since)
    if (code.isEditor && !code.isFilling() && !typed() && code.length() === res.base) {
      const old = code.getText();
      const sameText = old.slice(res.from, res.to) === res.mid; // (nothing to format: no stale mark)
      const mixed = mixedNote(minify); // (the text as it came: before it is the formatted one)
      const whole = nodeWhole();
      editorBroke = false; code.replaceRange(res.from, res.to, res.mid).catch(editorFailed);
      const d = document.documentElement.dataset; d.formatSpan = String(Number(d.formatSpan || 0) + 1); // for the tests
      applyParsed(res, null, { fromEdit: true, keepTree: true, len: res.len, sameText });
      if (code.isFilling()) state.text = old.slice(0, res.from) + res.mid + old.slice(res.to); // (a large span goes in by parts: Download and Copy read this meanwhile)
      // (quietly: the editor put the caret with the text -- selected again here, after a trip to the worker, it took the
      // caret from the keys typed since, or back from where a click had put it. The tree then follows the caret)
      keepNode(keepParts() || []); if (!whole) onCaret();
      st.clean = clean;
      // (nothing changed, said -- after the version step: returned before it, the next key was reparsed whole)
      tell(sameText ? (minify ? 'already minified — nothing changed' : 'already formatted — nothing changed') : (minify ? 'minified' : 'formatted') + linesNote() + mixed);
      return;
    }
    res = null; // it does not: the whole formatted text
  }
  for (let tries = 0; res === null || typed(); tries++) {
    if (typed()) clean = false;
    // (typing again each time: given up, the typing sent -- the worker then
    // holds the editor's text again)
    if (tries === 3) { tell('the text changed while formatting; format again'); await sendEdits(); return; }
    done0 = doneTyped; // (Done's own is on its way to the worker, before the Format asked next)
    await sendEdits();
    if (gen !== loadGen) return;
    if (state.hasError && !(!minify && yamlInfOnly())) { tell(fixFirst()); return; } // (as the first check: a .inf was refused here, typed during the Format)
    try { res = await format({ minify, indent: 2 }); } catch (err) { tell(err.message); return; }
    if (gen !== loadGen) return;
  }
  // (read-only -- past the editor's size: its text before kept, as a
  // Repair's, for Ctrl+Z; nothing could undo a 12 MB Format)
  const before = code.isEditor ? null : docBefore();
  // (nothing changed -- a minified text minified: said, and no copy kept for an Undo of nothing)
  // (a CRLF one too: the worker's text has LF)
  // (all CRLF: a mixed one is made CRLF by a Format)
  // (a CR-only one too)
  const curT = currentText();
  if (res.same || (!editorBroke && res.text === curT)) {
    // (res.same: only the line ends differ -- the worker kept its text, as the page does)
    tell(minify ? 'already minified — nothing changed' : 'already formatted — nothing changed'); return;
  }
  // (its line ends the file's: a CRLF file formatted read-only went out LF, the editor's CRLF)
  const mixed = mixedNote(minify);
  const whole = code.isEditor && nodeWhole();
  applyParsed(res, res.text, { keepTree: true, stay: true, parts: keepParts(), undoable: true, keepCrlf: true, caret: code.isEditor });
  if (code.isEditor && !whole) onCaret();
  st.clean = clean;
  // (a Repair's or a Format's before it kept: the oldest -- Repair then Format, Ctrl+Z gave the repaired text)
  // (a second change: Ctrl+Z gives the text before the first -- said so; "undoes it" promised one step)
  const second = before && preRepair;
  if (before) { if (!preRepair) setPre(before); preRepair.after = currentText(); }
  tell((minify ? 'minified' : 'formatted') + linesNote() + mixed + (second ? ` — ${UNDO} puts back the document as it was before the first change` : before ? ` — ${UNDO === 'Undo' ? 'Undo takes it back' : UNDO + ' undoes it'}` : ''));
}
// (the text as it came, CRLF and LF both: all CRLF after a Format, said -- the Download's bytes changed, unsaid; the editor's copy is all LF)
const mixedNote = (minify) => !minify && state.crlf && typeof state.orig === 'string' && /(?:^|[^\r])\n/.test(state.orig) ? ' — its mixed line ends are all CRLF now' : '';
// (a JSON Lines file laid out so its values are no longer one a line: Download saves the JSON array, .json -- said only by Share before)
function linesNote() {
  if (state.jsonlAs == null || state.kind === 'yaml') return '';
  const t = currentText();
  return t === state.jsonlAs || sameButCR(t, state.jsonlAs) || editedLines(t) != null ? '' : ' — its values are no longer one a line, so Download saves it as a JSON array (.json)';
}
// the selected node: its path (the status bar's button), or its JSON exactly
// as written (Ctrl/Cmd+C in the tree, when no text is selected)
const copyText0 = (text, what) => copyText(text, what); // (copyNode's own copyText puts the file's line ends back, then this)
// (the browser asking whether the page may, or the clipboard slow: said, a Copy with no word at all is taken for done)
const COPY_WAIT = 'waiting for the browser to allow the copy…';
let tellAt0 = 0; // (tellCount as the copy began)
const waitedFor = (t0) => tellCount === t0 + 1 && $('tell').textContent === COPY_WAIT;
let copySeq = 0;
// (the browser's own copy too -- a text selected elsewhere, the editor's: the table's cells, read meanwhile, were written over it)
window.addEventListener('copy', () => { copySeq++; }, true);
const shownDoc = () => `${docSeq}.${newGen}`; // (the document shown, not its text: a copy refused is said after a Format -- loadGen counts a load begun: "copied" pressed during one stood over what it opened)
async function toClipboard(s) {
  copySeq++;
  const gen = shownDoc(), t0 = tellCount, note = $('tell').hidden ? '' : $('tell').textContent; let up = false;
  const t = setTimeout(() => { if (tellCount === t0 && gen === shownDoc()) { up = true; tell(COPY_WAIT, 0); } }, 3000);
  // (a NUL: WebKit's clipboard ended at it, the rest of the document or the cell gone under "copied"; Firefox's left it out.
  // As U+FFFD the text after it is kept, and it is said, after the copy's own word)
  const nul = typeof s === 'string' && s.includes('\0') ? s.split('\0').length - 1 : 0; if (nul) s = s.replaceAll('\0', '\ufffd');
  // (over: its words taken away, a note of the copy's own -- a surrogate escaped -- back; they stayed up for good)
  try { await navigator.clipboard.writeText(s); } finally { clearTimeout(t); if (up && tellCount === t0 + 1) { if (note && tellAt0 !== t0) tell(note); else hideTell(COPY_WAIT); } }
  if (nul) setTimeout(() => {
    if (gen !== shownDoc()) return;
    const own = $('tell').hidden || tellCount === t0 ? '' : $('tell').textContent + ' — ';
    const words = `${nul.toLocaleString('en-US')} NUL character${nul === 1 ? '' : 's'} (U+0000) in it ${nul === 1 ? 'is' : 'are'} U+FFFD on the clipboard`;
    tell(own + words, 10000, words);
  }, 0);
}
// (text marked and copied, in the source or the editor: the same, once its own part has written it)
// (cut, or dragged out of the source, too: WebKit lost the text from the NUL on, unsaid. Pasted back into the editor it is itself
// again -- editor.js; a drag within the editor is CodeMirror's)
for (const type of ['copy', 'cut', 'dragstart']) window.addEventListener(type, (e) => {
  const drag = type === 'dragstart', d = drag ? e.dataTransfer : e.clipboardData;
  if (!d || (drag ? code && code.isEditor : !e.defaultPrevented)) return;
  const s = d.getData('text/plain'); if (!s.includes('\0')) return;
  const n = s.split('\0').length - 1; d.setData('text/plain', s.replaceAll('\0', '\ufffd'));
  tell(`${drag ? 'dragged' : type === 'cut' ? 'cut' : 'copied'} — ${n.toLocaleString('en-US')} NUL character${n === 1 ? '' : 's'} (U+0000) in it ${n === 1 ? 'is' : 'are'} U+FFFD ${drag ? 'where it is dropped' : 'on the clipboard'}`, 10000);
});
// (a slow clipboard, another document opened meanwhile: "copied" stood over that one)
async function copyText(text, what) {
  const gen = shownDoc();
  try { const t0 = tellAt0 = tellCount, out = what === 'value' ? wellFormed(text, state.kind === 'yaml' ? 'application/yaml' : 'application/json') : text; await toClipboard(out); if (gen === shownDoc() && (tellCount === t0 || waitedFor(t0))) tell(`copied ${what}${what === 'text' && typeof out.isWellFormed === 'function' && !out.isWellFormed() ? ' — an unpaired surrogate in it is U+FFFD on the clipboard' : ''}`); } // (a value's lone surrogate escaped, or said, as Copy's)
  // (a jq result past what is shown: its text selected was the first part alone, unsaid)
  catch { if (gen === shownDoc()) tell(what === 'jq result' ? 'clipboard blocked — Download result saves all of it as a file' : 'clipboard blocked — select the text and copy manually'); }
}
// (or the tree has the focus, the selection not in it: a row reached by the
// arrow keys left the page's selection on the row before -- "5" -- and the
// editor's own copy ran, "*b")
const isNodeSelection = (sel) => {
  const s = getSelection(), tree = $('tree');
  if (tree.contains(document.activeElement) && !(sel && s.anchorNode && tree.contains(s.anchorNode))) return true;
  return sel === '' || (!!state.selectedDesc && sel === currentText().slice(state.selectedDesc.start, state.selectedDesc.end));
};
// (looked for again once every edit is in: its old place in the new text -- Undo, then Ctrl+C at once -- copied
// ',"target":"RI' for "RIGHT VALUE")
// (a: at the path now, b: at it before the edits. By its kind, length and value as shown; or it starts where it did and
// has grown by what the document has -- the edit was inside it)
const sameNode = (a, b, grown) => a.type === b.type && ((a.end - a.start === b.end - b.start && a.preview === b.preview) || (grown !== 0 && a.start === b.start && (a.end - a.start) - (b.end - b.start) === grown));
// (or every edit since the press was inside it, and the node now fills just that room: the text before and after it is as it
// was, so what is there is what replaced it -- 100 made 777, then Ctrl+C and Down at once, was "nothing copied".
// copyLogs: the edits sent while a Copy waits, one list each; sentNow: the last ones sent)
const copyLogs = new Set(); let sentNow = null;
function filledSame(log, a, b, len0) {
  if (!log || !log.length) return false;
  let end = b.end, len = len0;
  for (const changes of log) { let grew = 0; for (const [from, to, ins] of changes) { if (from < b.start || to > end) return false; grew += ins.length - (to - from); } end += grew; len += grew; }
  return a.start === b.start && a.end === end && state.len === len;
}
function copyNode() {
  const d0 = state.selectedDesc;
  if (!d0) return false;
  const doc0 = shownDoc();
  // (nothing on its way: at once)
  if (!loading && !flushing && !formatRun && !followP && !descAsked && !(code && code.isEditor && (code.hasChanges() || code.isFilling()))) { copyNodeAt(d0); return true; }
  let parts = state.selectedParts || []; const pick = picks, len0 = state.len; // (the node of this press: an arrow key at once after it copied the next one. While nothing else is chosen, an edit that moves it takes the selection with it)
  const seq = copySeq; // (another copy asked meanwhile -- the path's button: that one stays on the clipboard)
  const log = loading || formatRun || followP || descAsked ? null : flushing && sentNow ? sentNow.slice() : []; // (null: d0's place is of a text already gone)
  if (log) copyLogs.add(log);
  (async () => {
    for (let i = 0; loading && i < 100; i++) await new Promise((r) => { setTimeout(r, 50); }); // (an Undo of a Repair, read-only: a load)
    if (loading) { tell(WAIT_LOAD); return; }
    if (doc0 !== shownDoc()) { tell('nothing copied — another document was opened; press it again'); return; } // (the same path in that one was copied. An Undo's load is this document still)
    const gen = loadGen;
    let loc;
    for (let i = 0; i < 5; i++) {
      await flushEdits(); if (followP) await followP;
      if (pick === picks) parts = state.selectedParts || [];
      loc = await query.locate(parts);
      if (gen !== loadGen) return;
      if (!(code && code.isEditor && code.hasChanges())) break; // (typed since: again)
    }
    if (seq !== copySeq) return;
    if (loc && pick !== picks && !sameNode(loc.desc, d0, state.len - len0) && !filledSame(log, loc.desc, d0, len0)) tell('nothing copied — an edit was moving the selected node; press it again'); else if (loc) copyNodeAt(loc.desc, parts); else tell('nothing copied — the selected node is no longer in the document');
  })().catch(() => { if (state.selectedDesc === d0 && !(code && code.isEditor)) copyNodeAt(d0); else tell('nothing copied — the document could not be read'); }).finally(() => copyLogs.delete(log)); // (the worker gone: read-only, the text has not changed)
  return true;
}
function copyNodeAt(d, parts = state.selectedParts) {
  const t = currentText().slice(d.start, d.end);
  // (the file's line ends: the editor's text is LF -- a CRLF file's value came out LF, its document CRLF)
  const le = (s) => (state.crlf && !s.includes('\r') ? s.replace(/\n/g, '\r\n') : state.crOnly && !s.includes('\r') ? s.replace(/\n/g, '\r') : s);
  // (a YAML value whose text read alone is not its value -- an alias ("*b"),
  // a merge ("<<: *b" read back as null), a tag before it, on its line or the
  // one before ("!!int \"42\"" copied as the string "42"): its JSON. The
  // worker reads the text as YAML and compares -- a "*" or "!" in a quoted
  // string, a block scalar or a comment is no reason: the text as written)
  const copyText = (s) => {
    if (state.kind !== 'yaml') { copyText0(le(s), 'value'); return; }
    const gen = loadGen;
    /* (the edits typed so far sent first: the worker read the value before them, "1.0" copied over the 7.5 shown) */
    const seq = ++copySeq; // (another copy asked meanwhile: that one stays on the clipboard)
    flushEdits().catch(() => {}).then(() => ask('nodeJson', { parts, check: s })).then((r) => { if (gen === loadGen && seq === copySeq) copyText0(le(r && !r.same && r.text != null ? r.text : s), 'value'); }, () => { if (seq === copySeq) copyText0(le(s), 'value'); });
  };
  // (a YAML block value of several lines: each out-dented by its first
  // line's column -- "x: 1\n  y: [1, 2]" kept the others' indent, and
  // parsed as no YAML)
  if (state.kind === 'yaml' && t.includes('\n') && !/^[|>]/.test(t)) { // (a block scalar | or >: its lines are its text, kept)
    const all = currentText(), col = d.start - (all.lastIndexOf('\n', d.start - 1) + 1);
    if (col > 0) { const re = new RegExp('\\n {1,' + col + '}', 'g'); copyText(t.replace(re, '\n'), 'value'); return true; }
  }
  // (a block scalar with an indentation digit, |2: its lines sit that many
  // columns past its entry's -- a key's column, or a "- " item's dash. Kept
  // where they were, alone they read as more indented: "  a" came back "    a")
  if (state.kind === 'yaml' && /^[|>](?:[-+]?[1-9]|[1-9][-+]?)[ \t]*(?:#.*)?\n/.test(t)) {
    // (an anchor or tag before it, "- &x |2", is not its entry; on a line of
    // its own under "k:", the entry is the line before's)
    const all = currentText(), ls = all.lastIndexOf('\n', d.start - 1) + 1;
    let lead = all.slice(ls, d.start).replace(/(?:[&!]\S*\s+)+$/, '');
    // (blank and comment-only lines between them passed over)
    for (let e = ls; !lead.trim() && e > 0;) {
      const s = e >= 2 ? all.lastIndexOf('\n', e - 2) + 1 : 0; // (lastIndexOf at -1 is at 0: a blank first line kept e at 1, the tab hung)
      lead = all.slice(s, e - 1).replace(/\r$/, '').replace(/\s*(?:#.*)?$/, '').replace(/(?:\s+[&!]\S*)+$/, '');
      e = s;
    }
    const dash = /^(.*)-\s*$/.exec(lead);
    const p = dash ? dash[1].length : /^(?:\s*-\s+)*\s*/.exec(lead)[0].length;
    if (p > 0) { copyText(t.replace(new RegExp('\\n {1,' + p + '}', 'g'), '\n'), 'value'); return true; }
  }
  copyText(t, 'value');
  return true;
}
// an action on the open document: none, and it says so (it downloaded an
// empty file, "copied" nothing, shared an empty link)
function haveDoc() { if (state.rootDesc || state.len || (code && code.isEditor && code.getText().trim())) return true; // (the editor's text: typing not yet parsed counts)
  if (loading && $('viewer').hidden) { tell(WAIT_LOAD); return false; } // (one on its way: "open, paste or drop one first" was said, Format beside it saying to wait)
  tell($('viewer').hidden ? 'no document open — open, paste or drop one first' : 'the document is empty — nothing in it to use'); return false; } // (an empty file open: "no document open" under its status)
// the downloads' name: the opened file's, its extension replaced
// (a URL's last path part, decoded -- never its query, a token in it; a
// file's name as it is -- "report #3.json")
function docName() {
  let n = state.name || '';
  // (the path's last part, without its ;parameters -- then decoded, and cut again: a
  // part that is itself an address (a redirect's %3F, %2F) or a ;jsessionid=…
  // put its token in the file name and the title)
  if (state.nameUrl) {
    n = (n.split(/[?#]/)[0].split('/').pop() || '').split(';')[0];
    try { n = decodeURIComponent(n); } catch { /* (as written) */ }
    // (an address inside it -- a %2F decoded: its own last part, without its query or ;parameters;
    // a name alone keeps its ; -- "a%3Bb.json" was "a")
    n = n.includes('/') ? n.split(/[?#]/)[0].split('/').pop().split(';')[0] : n.split(/[?#]/)[0];
  }
  return n;
}
// the title's name: a URL's file name and its host, beside it -- the link's
// own words are the address's, said as such ("Your session expired" as a
// file name was the page speaking); controls out, 60 characters at most
// (controls and direction controls out: "evil\u202Egpj.json" shown reversed)
// (ZWJ, ZWNJ kept after an emoji -- a skin tone, a keycap, U+FE0F -- or a
// letter of a script joined with them, its marks between: 👩🏽‍💻, Persian,
// Devanagari's virama; after a Latin letter, its marks or CGJ between, or
// alone they are unseen: "pay‍pal.json", "pay\u034F\u200Dpal" read paypal)
const joinsHere = (base, marks) => !!base && ((/[\ufe0f\u20e3]/u.test(marks) && /[0-9#*]/.test(base)) || /[\p{Extended_Pictographic}\p{Emoji_Modifier}]/u.test(base) /* (FE0F after a Latin letter: not an emoji -- "a\uFE0F\u200Db" kept its ZWJ) */
  || !/[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Common}\p{Script=Inherited}]/u.test(base));
const stripJoiners = (n) => n.replace(/(^|[^\p{M}])(\p{M}*)([\u200c\u200d]+)/gsu, (m, base, marks) => (joinsHere(base, marks) ? m : base + marks));
const plainName = (n) => String(n ?? "").replace(/[\t\n\r\u0085\u2028\u2029]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff\u115f\u1160\u3164\uffa0\u034f]/g, '').replace(NAME_HIDDEN, '') /* (and the rest hidden.js lists: a soft hyphen or U+180E kept made two names look one) */ // (Hangul fillers: unseen letters; CGJ, as the download name)
  .replace(/[^]*/su, stripJoiners).trim(); // (a line break a space: words ran together)
// (as a message says it: cut -- a name of 250 characters filled the toast)
const saidName = (n) => { const p = plainName(n) || 'the file'; return p.length > 80 ? cutText(p, 80) + '…' : p; };
// an Insight link's words: the address as the browser reads it -- the host
// in punycode (a Cyrillic о in gооgle.com shown as xn--...), direction
// controls out (U+202E showed it reversed)
// (a run of %XX escapes decoded only to letters, marks and digits past ASCII --
// %25, %2F, a direction control, a look-alike ∕ stay escaped: decodeURI made
// %2525 read %25, and dropped U+202E unseen)
// (a letter, mark or digit of the Basic Multilingual Plane outside its
// right-to-left blocks -- a list of RTL scripts missed Phoenician, Old
// Hungarian and more past it -- or an emoji)
const shownInLink = (ch) => {
  const c = ch.codePointAt(0);
  if (/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Script=Han}]/u.test(ch)) return true; // (an emoji's skin tone; CJK past the BMP: 𠮷野家)
  // (unseen or look-alike: CGJ, variation selectors, Hangul fillers, fullwidth ASCII)
  if (c === 0x34f || (c >= 0xfe00 && c <= 0xfe0f) || c === 0x20e3 || c === 0x115f || c === 0x1160 || c === 0x3164 || c === 0xffa0 || (c >= 0xff01 && c <= 0xff5e)) return false;
  if (c < 0x80 || c > 0xffff || (c >= 0x590 && c <= 0x8ff) || (c >= 0xfb1d && c <= 0xfdff) || (c >= 0xfe70 && c <= 0xfeff)) return false;
  return /[\p{L}\p{M}\p{N}]/u.test(ch);
};
const readableEscapes = (t) => t.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run, at) => {
  let dec; try { dec = decodeURIComponent(run); } catch { return run; }
  const cs = [...dec];
  // (a ZWJ between two emoji shown: 👨‍👩 was 👨%E2%80%8D👩)
  const zwjOk = (i) => i > 0 && i < cs.length - 1 && /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]/u.test(cs[i - 1]) && /\p{Extended_Pictographic}/u.test(cs[i + 1]);
  // (a mark, FE0F or a keycap shown only on a base shown: after an escaped
  // letter it drew over the % sign; FE0F alone is unseen)
  const shown = [];
  for (let i = 0; i < cs.length; i++) {
    // (the base before the run, as written: cafe%CC%81, 1%EF%B8%8F%E2%83%A3)
    const before = i > 0 ? cs[i - 1] : at > 0 ? t[at - 1] : '';
    const ch = cs[i], c = ch.codePointAt(0), prev = i > 0 ? shown[i - 1] : /[\p{L}\p{N}#*]/u.test(before);
    if (c === 0xfe0f || c === 0x20e3) shown.push(!!prev && /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f0-9#*]/u.test(before) && (c === 0xfe0f || before === '\ufe0f'));
    else if (/\p{M}/u.test(ch)) shown.push(!!prev && shownInLink(ch));
    else shown.push(shownInLink(ch) || (ch === '\u200d' && zwjOk(i)));
  }
  return cs.map((ch, i) => (shown[i] ? ch : encodeURIComponent(ch).replace(/[!'()*~]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()))).join('');
});
function cutLink(href) {
  const t = linkText(href);
  if (t.length <= 300) return t;
  let host = '';
  try { const u = new URL(href); host = `${u.protocol}//${u.host.length > 100 ? cutText(u.host, 100) + '…' : u.host}`; } catch { return cutText(t, 300) + '…'; } // (a 250,000-character host: cut too)
  return `${host} ${cutText(t, 300)}…`;
}
function linkText(href) {
  let t = href;
  try { t = readableEscapes(new URL(href).href); } catch { /* (as written) */ } // (the path read: 東京, not %E6%9D%B1...; the host stays punycode)
  return plainName(t);
}
function docTitle() {
  let n = plainName(docName());
  if (n.length > 60) n = n.slice(0, /[\ud800-\udbff]/.test(n[58]) ? 58 : 59) + '…'; // (not between a surrogate pair's halves)
  if (!state.nameUrl) return n;
  let host = '';
  try { host = new URL(state.name, location.href).host; } catch { /* (not one) */ }
  return n && host && n !== host ? `${n} (${host})` : n || host; // ("example.com": its name is its host, said once)
}
// (files that are JSON under a name of their own: site.har came back as site.har.json, to be renamed before its program took it)
const JSON_NAMES = /[^.]\.(?:ipynb|har|tfstate|jsonld|topojson|webmanifest|sarif|avsc|code-workspace|gltf|map|lock)$/i;
function docBase() {
  let n = docName();
  // (a bare .gz too: "data.gz" downloaded as data.gz.json)
  n = n.replace(/[.\s]+$/, '').replace(/\.gz$/i, '').replace(/\.txt$/i, '').replace(/\.gz$/i, '').replace(/\.(json|jsonc|json5|geojson|ndjson|jsonl|ya?ml|csv|tsv|psv|tab|txt)$/i, '') /* (x.psv: x.psv.json) */ // (x.json.txt: x, not x.json.json)
.replace(/[\\/:*?"<>|\u0000-\u001f\u007f-\u009f]/g, '_') // (DEL and the C1 controls too: the browser made them "_" on disk, the name asked for held them)
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(/[\u034f\u2060-\u2065\u200b\ufeff\u115f\u1160\u3164\uffa0]/g, '') // (invisible: the title drops them too; a ZWJ as there -- direction controls: "photo\u202Egpj.json" read as another extension)
    .replace(/^[.\s]+/, '').trim(); // (leading dots: a hidden file, or "..")
  n = stripJoiners(n);
  // (cut: a 250-character name was cancelled by the browser, unsaid; a trailing dot made "trail.json..json")
  if (n.length > 120) n = cutText(n, 120);
  // (and in bytes: 130 CJK characters, 365 bytes, were cancelled -- a file name holds 255)
  const enc = new TextEncoder(); while (enc.encode(n).length > 200) n = cutText(n, n.length - 1);
  n = n.replace(/[.\s]+$/, '');
  return n || 'document';
}
// a converted copy's name: conv.json.yaml as JSON is conv.json, not conv.json.json
function asExt(ext) { const b = docBase(), m = (ext === 'yaml' ? /\.ya?ml$/i : /\.json$/i).exec(b); return m && m.index ? b.slice(0, m.index) + (ext === 'yaml' ? m[0].toLowerCase() : '.json') : (m ? 'document' : ext === 'yaml' ? (b.replace(/\.json$/i, '').replace(/[.\s]+$/, '') || 'document') : b) + '.' + ext; } /* (x.yml.json: x.yml; dd2.json.json: dd2.yaml, data..json.json: data.yaml -- as csvName) */
// the JSON Lines file's own lines, as Download writes them (no BOM), or null
// when the document is not lines read as an array, or was edited out of them
function jsonlText() {
  if (state.jsonlAs == null || state.kind === 'yaml') return null;
  const t = currentText();
  if (t === state.jsonlAs || sameButCR(t, state.jsonlAs)) return jsonlBack(state.jsonlAs, state.jsonlFrom.endNl, state.jsonlFrom.marks);
  return editedLines(t);
}
async function doCopy() {
  if (!haveDoc()) return;
  // (a lone surrogate written as its escape, said, as Download does: the clipboard held U+FFFD, the text changed unsaid)
  const gen = shownDoc();
  try { const t0 = tellAt0 = tellCount, lines = jsonlText(), out = lines != null ? wellFormed(lines, 'application/json') /* (each line JSON: a lone surrogate escaped as there) */ : wellFormed(asLoaded(currentText()), state.kind === 'yaml' ? 'application/yaml' : 'application/json'); /* (JSON Lines: its lines, as Download -- the clipboard held the array the page reads them as, unsaid) */ const before = loading ? docName() || 'the document shown' : ''; /* (another one opening: "copied" stood over that one, the clipboard holding this) */ await toClipboard(out); if (gen === shownDoc() && (tellCount === t0 || waitedFor(t0))) tell(before ? `copied ${saidName(before)} — the document being opened is not in it` : 'copied'); }
  catch { if (gen === shownDoc()) tell('clipboard blocked — select the text and copy manually'); }
}
// (a lone surrogate -- "\ud800" kept by the tree, the share link -- has no
// UTF-8: a Blob wrote U+FFFD for it, silently. In JSON, where one can only
// be in a string, it is written as its escape; elsewhere it is said)
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g;
// (json: the JSON rule -- a lone surrogate in a string escaped; a JSON Lines
// file's, a .jsonc kept as text/plain: their strings are JSON's)
function wellFormed(text, type, json = /^application\/(json|x-ndjson|geo\+json)$/.test(type)) {
  LONE.lastIndex = 0; // (a /g regex's test() goes on from its last match)
  if (typeof text.isWellFormed === 'function' ? text.isWellFormed() : !LONE.test(text)) return text;
  let n = 0;
  if (json) {
    // (one after a backslash -- "\" then U+D800, a broken escape -- is not
    // escaped: "\\ud800" read back is six other chars, a valid string)
    const out = text.replace(LONE, (c, at) => {
      let k = at; while (k > 0 && text.charCodeAt(k - 1) === 92) k--;
      if ((at - k) % 2) { n++; return c; }
      return '\\u' + c.charCodeAt(0).toString(16);
    });
    if (!n) return out;
    text = out;
  } else n = (text.match(LONE) || []).length;
  tell(`${n.toLocaleString('en-US')} unpaired surrogate${n === 1 ? '' : 's'} written as U+FFFD — ${json ? 'each follows a backslash, a broken escape' : 'this format has no escape for them'}`, 10000);
  return text;
}
// Edits not downloaded nor on the shelf: the browser asks before the page
// goes -- a reload to take an update dropped them without a word
// (a document typed by hand -- in the paste box -- has no copy anywhere: it
// asks from the start; one pasted is on the clipboard still, a file's in it)
// (a schema or a second document typed by hand in its box, still there as typed, too: a reload dropped it unasked)
const typedIn = new Map(); // (the box's id -> its text as last typed; filled from a file or emptied since, it is another)
const noteTyped = (e) => { const b = e.target; if ((e.inputType && !/^insertFrom(?:Paste|Drop)/.test(e.inputType)) || typedIn.has(b.id)) typedIn.set(b.id, b.value); };
function unsaved() {
  if ((pasteTyped || boxOpening) && $('paste').value.trim() && $('paste').getClientRects().length) return true;
  for (const [id, t] of typedIn) if (t.trim() && $(id).value === t) return true;
  // (another entry's edits, kept for Back only: in memory, nowhere else)
  for (const [id, e] of entryDocs) if (e.dirty && id !== shownEntry) return true;
  return docUnsaved();
}
function docUnsaved() {
  if (code && code.holdsKeys && code.holdsKeys()) return true;
  const t = currentText();
  return !!t && !isKept(keptIn.where(t));
}
addEventListener('beforeunload', (e) => { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
// (ended by the browser -- a crash, its memory taken: no question asked, and the reload showed an empty page, or the link's
// document without the edits, no word. A mark in this tab's sessionStorage while a document is open -- that one was, nothing of
// it -- taken away as the page leaves in order; found by a reload, it did not. Not by another way in: a duplicated tab has a
// copy of the storage, its first still open)
// (WebKit -- Safari -- calls the reload after its page's process ended a first visit, "navigate": nothing was said there, the edits
// gone. So a mark found by such a visit too, once no open tab answers for it: each page's mark is its own, and the one a
// duplicated tab has a copy of is asked for by a storage event -- a lock or a channel held may keep a page out of Back)
const ASK_KEY = 'jp.open.ask', HERE_KEY = 'jp.open.here', OPEN_ID = Math.random().toString(36).slice(2) + Date.now().toString(36);
const OPEN_KEY = 'jp.open';
function openMark(on) { try { if (on) sessionStorage.setItem(OPEN_KEY, OPEN_ID); else sessionStorage.removeItem(OPEN_KEY); } catch { /* (storage refused: no mark, nothing said) */ } }
addEventListener('storage', (e) => { if (e.key === ASK_KEY && e.newValue && e.newValue.startsWith(OPEN_ID + ' ')) try { localStorage.setItem(HERE_KEY, e.newValue); localStorage.removeItem(HERE_KEY); } catch { /* (as above) */ } });
addEventListener('pagehide', () => openMark(false));
addEventListener('pageshow', (e) => { if (e.persisted) openMark(docOpen()); }); // (Back, the page kept as it was)
{
  let was = null; try { was = sessionStorage.getItem(OPEN_KEY); } catch { /* (as above) */ }
  openMark(false);
  const how = performance.getEntriesByType('navigation')[0];
  const ended = () => {
    const p = document.createElement('p'), x = document.createElement('button');
    p.id = 'endednote'; p.className = 'updatenote';
    p.textContent = 'the browser ended this page (a crash, or low memory) — edits not downloaded or saved to the shelf are gone';
    { const words = p.textContent; setTimeout(() => announce(words), 1000); } // (a live region that comes with its text is not heard: said by the page's own, once it is up)
    x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Dismiss'); x.addEventListener('click', () => { p.remove(); focusShownView(); });
    p.append(x); document.body.append(p);
  };
  if (was && ((how && how.type === 'reload') || document.wasDiscarded)) ended();
  else if (was && how && how.type === 'navigate') try {
    // (an answer late, its tab busy or asleep: the note is taken away again -- it stayed, nothing of that tab gone)
    const q = `${was} ${OPEN_ID}`, heard = (e) => { if (e.key === HERE_KEY && e.newValue === q) { removeEventListener('storage', heard); clearTimeout(t); const p = document.getElementById('endednote'); if (p) p.remove(); } };
    const t = setTimeout(ended, 1500);
    addEventListener('storage', heard);
    localStorage.setItem(ASK_KEY, q); localStorage.removeItem(ASK_KEY);
  } catch { /* (storage refused: the time is up, and it is said) */ }
}
function saveAs(text, type, name, note, ms, json) {
  const t0 = tellCount, blob = new Blob([wellFormed(text, type, json)], { type }), told = tellCount !== t0;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  if (note) { const prev = told ? $('tell').textContent : ''; tell(note, told ? Math.max(ms || 0, 10000) : ms); if (told) $('tell').textContent = `${note}; ${prev}`; } /* (both on screen; the surrogates' note heard once -- announced already) */ /* (both: the export's note took the surrogates' place on screen) */ else if (!told) tell('saved as ' + name); // (said, as Copy and Share are: a download, YAML or CSV said nothing; a note of the text's -- unpaired surrogates -- not replaced)
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
// (the file's own line breaks: the editor holds \n only -- a CRLF file came
// back LF from edit mode, from read mode CRLF)
// (and after Done: the text held is the editor's, \n only -- one with a \r
// in it is the file's own)
// t is orig with its line ends made \n (compared in place: a cached \n copy
// was a third copy of a large document)
function sameButCR(t, o) {
  if (!o.includes('\r') || t.length > o.length) return false;
  let i = 0, j = 0;
  for (; j < o.length; i++, j++) {
    const c = o.charCodeAt(j);
    if (c === 13) { if (t.charCodeAt(i) !== 10) return false; if (o.charCodeAt(j + 1) === 10) j++; }
    else if (t.charCodeAt(i) !== c) return false;
  }
  return i === t.length;
}
function asLoaded(t, { bom = false } = {}) {
  let out;
  if (state.orig != null && (t === state.orig || sameButCR(t, state.orig))) out = state.orig; // (unedited: as it came)
  else out = state.crlf && !t.includes('\r') ? t.replace(/\n/g, '\r\n') : state.crOnly && !t.includes('\r') ? t.replace(/\n/g, '\r') : t; // (CR alone too: an old Mac file's edits came out LF)
  // (its final line end, as its line ends: a Format writes none, and a file that had one lost it)
  return bom && state.bom ? '\uFEFF' + out : out;
}
// (a JSON Lines file unedited: its lines back, as opened -- it went out as a .json array; the brackets and commas jsonlToJson added taken off)
// (each line end as it was; the "]" alone off the end, with the line end
// added before it when the file had no final one -- "[1,2]\n[3,4]\n" lost
// its last "]")
// (marks: the lines that began with a BOM of their own -- files joined with cat -- read as a space)
function jsonlBack(t, endNl, marks = null) {
  t = t.replace(/\s*$/, '').slice(0, -1);
  if (!endNl) t = t.replace(/\r?\n$/, '');
  const parts = t.split(/(\r?\n)/); // (lines at even places, their ends between)
  let last = -1, open = false;
  for (let i = 0; i < parts.length; i += 2) {
    if (!parts[i].trim()) continue;
    // (the one separator between two lines: at the end of the one before, or
    // -- after a line kept as its text, or that line fixed in the editor --
    // at the start of this one; one taken off, so "a,\n,b" stays a problem)
    if (last < 0) parts[i] = parts[i].replace(/^(\s*)\[/, '$1');
    else if (!open && separatorAt(parts[last]) >= 0) { const k = separatorAt(parts[last]); parts[last] = parts[last].slice(0, k) + parts[last].slice(k + 1); } // (where the worker put it: before a comment after the value)
    else parts[i] = parts[i].replace(/^,/, '');
    open = isOpenLine(parts[i]) && decodes(parts[i]);
    if (open) { parts[i] = JSON.parse(parts[i] + '"'); if (/\r$/.test(parts[i]) && /^\r/.test(parts[i + 1] || '')) parts[i] = parts[i].slice(0, -1); } // (a line kept as its text: written back as it came -- its CR in it, once: the editor's line ends made CRLF again)
    last = i;
  }
  if (marks) for (const l of marks) { const s = parts[l * 2]; if (s && s[0] === ' ') parts[l * 2] = '\ufeff' + s.slice(1); }
  return parts.join('');
}
// an edited JSON Lines document, as lines again when each value is still on
// its own line (it was saved as the wrapper JSON, "[{…},\n{…}\n]", .json)
// (a line kept as its text is one of them, as it came; laid out again --
// "[" then a line end, Format's -- is not: its values one a line no more;
// the file's line ends as it had them: the editor's are LF)
// (its first or last line deleted, the wrapper's "[", "]" or a comma went with it or stayed over: put right, tried after the
// text as it is -- Download saved the broken array, ".json")
// (its problem, said as what it is: the line it is on is a good one, listed as the broken one was, and was deleted next)
function commaLeft(errors) {
  if (state.jsonlAs == null || !errors.some((e) => e.col === 1 && /^unexpected character ",": a value/.test(e.message))) return errors;
  const t = currentText();
  return errors.map((e) => (e.col === 1 && /^unexpected character ",": a value/.test(e.message) && t[e.offset] === ',' && /,\s*$/.test(t.slice(Math.max(0, e.offset - 200), e.offset)) ? { ...e, message: 'only the comma here is over, left by the line deleted above — delete the comma, not the line' } : e));
}
// (a line kept as its text deleted whole: the comma after it, at the start of the next line, stayed over beside the one
// before it -- "a," over ",b": the next line a problem, and Download saved the array)
function spareCommas(t) {
  if (!/(?:^|\n),/.test(t)) return t; // (at the text's start: the first line deleted -- a log's, cut off by its rotation)
  const ls = t.split('\n'); let prev = '';
  for (let i = 0; i < ls.length; i++) {
    if (!ls[i].trim()) continue;
    const bare = prev.replace(/^\s*\[/, '');
    if (ls[i][0] === ',' && (!prev || bare.trimEnd().endsWith(',') && !isOpenLine(bare.replace(/^,/, '')))) ls[i] = ls[i].slice(1);
    prev = ls[i];
  }
  return ls.join('\n');
}
function editedLines(t) {
  // (trimEnd, not /\s*$/: that one starts again at each space of a run -- 80,000 in a string froze a Format 3.4 s)
  const cut = (s, c) => { const u = s.trimEnd(); return u.endsWith(c) ? u.slice(0, -1) : u; };
  const tail = (s) => cut(s.trimEnd().endsWith(']') ? cut(s, ']') : s, ',') + '\n]';
  const one = spareCommas(t);
  for (const f of [(s) => s, tail, (s) => '[' + s.trimStart(), (s) => '[' + tail(s).trimStart(), (s) => cut(s, ',') + '\n]']) for (const x of one === t ? [t] : [t, one]) { const r = asLines(f(x)); if (r != null) return r; }
  return null;
}
function asLines(t) {
  if (!/^\s*\[[^\r\n]/.test(t) || !t.trimEnd().endsWith(']')) return null;
  // (its first line read before the rest is split: a 20 MB one formatted was split into its 2.5 million lines, twice, only to fail at "[")
  { const at = t.search(/\S/), nl = t.indexOf('\n', at), l = (nl < 0 ? t.trimEnd().slice(at + 1, -1) : t.slice(at + 1, nl)).replace(/\r$/, ''), u = l.trimEnd(); if (!isOpenLine(l)) try { JSON.parse(u.endsWith(',') ? u.slice(0, -1) : u); } catch { return null; } }
  const ls = t.trimEnd().slice(0, -1).split(/\r?\n/).filter((l) => l.trim());
  let open = false;
  for (let i = 0; i < ls.length; i++) {
    let l = i === 0 ? ls[i].replace(/^\s*\[/, '') : ls[i];
    // (the separator before it: on the line before, else at its start -- jsonlBack's rule)
    if (i > 0 && (open || !ls[i - 1].trimEnd().endsWith(','))) l = l.replace(/^,/, '');
    open = isOpenLine(l);
    if (open) { if (!decodes(l)) return null; continue; } // (edited into what is no string: the document as JSON, as a broken edit is -- Download threw, nothing saved)
    if (i < ls.length - 1) { const u = l.trimEnd(); if (u.endsWith(',')) l = u.slice(0, -1); }
    try { JSON.parse(l); } catch { return null; }
  }
  return jsonlBack(state.crlf && !t.includes('\r') ? t.replace(/\n/g, '\r\n') : t, state.jsonlFrom.endNl);
}
// (a file that others may refuse, said as it is saved: "saved as contacts.json" was all a broken one said)
// (not of a .jsonc or .json5: its comments are its own)
// (nor of a YAML with a .inf or a list for a key: good YAML, only no JSON. A repeated key is refused by many)
const goodYaml = () => state.kind === 'yaml' && yamlValuesOnly() && !state.errors.some((e) => /^Map keys must be unique/.test(e.message));
const stillBroken = (name) => (state.errorsTotal && state.hasError && !/\.json[c5]$/i.test(name) && !goodYaml() ? `saved as ${name} — still with ${state.errorsTotal.toLocaleString('en-US')} problem${state.errorsTotal === 1 ? '' : 's'}: other programs may refuse it` : undefined);
const saveDoc = (text, type, name, note, ms) => { const still = stillBroken(name); saveAs(text, type, name, note ? note + (still || '').slice(`saved as ${name}`.length) : still, still ? 8000 : ms); };
function doDownload() { if (!haveDoc()) return; keptIn.add(currentText()); /* (the document itself: an export -- a CSV of one array -- is not it) */ if (state.jsonlAs != null && state.kind !== 'yaml' && (currentText() === state.jsonlAs || sameButCR(currentText(), state.jsonlAs))) { const ext = (/\.(jsonl|ndjson)(?:\.gz)?$/i.exec(docName() || '') || [, 'jsonl'])[1]; saveDoc((state.jsonlFrom.bom ? '\ufeff' : '') + jsonlBack(state.jsonlAs, state.jsonlFrom.endNl, state.jsonlFrom.marks), 'application/x-ndjson', `${docBase()}.${ext}`); return; } { const l = state.jsonlAs != null && state.kind !== 'yaml' ? editedLines(currentText()) : null; if (l != null) { const ext = (/\.(jsonl|ndjson)(?:\.gz)?$/i.exec(docName() || '') || [, 'jsonl'])[1]; saveDoc((state.jsonlFrom.bom ? '\ufeff' : '') + l, 'application/x-ndjson', `${docBase()}.${ext}`); return; } } if (state.kind === 'yaml') saveDoc(asLoaded(currentText(), { bom: true }), 'application/yaml', docBase() + (/\.yml(?:\.gz)?$/i.test(docName() || '') ? '.yml' : '.yaml')); else if (/\.geojson(\.gz)?$/i.test(docName() || '')) saveDoc(asLoaded(currentText(), { bom: true }), 'application/geo+json', docBase() + '.geojson'); /* (a .geojson kept as one: it came back .json) */ else if (state.jsonlAs == null && JSON_NAMES.test((docName() || '').replace(/\.gz$/i, ''))) saveDoc(asLoaded(currentText(), { bom: true }), 'application/json', docBase()); else { const ext = (/\.(jsonc|json5|jsonl|ndjson)(\.gz)?$/i.exec(docName() || '') || [])[1]; /* (a .jsonl not read as lines -- too many broken -- its own text: as .json it was misnamed; one read as lines is an array here, .json) */ if (ext && /^(jsonl|ndjson)$/i.test(ext) && state.jsonlAs != null) { saveDoc(asLoaded(currentText(), { bom: true }), 'application/json', docBase() + '.json'); return; } { const keep = ext && state.hasError, name = docBase() + '.' + (keep ? ext.toLowerCase() : 'json'), seq = state.jsonlFrom && state.jsonlFrom.kind === 'JSON text sequence' && /^\s*\[/.test(currentText()); /* (still the array: edited into an object, said of it all the same) */ /* (a JSON text sequence read as an array: written as the array, said -- "saved as s1.json-seq.json" alone, its records' marks gone unsaid) */ saveDoc(asLoaded(currentText(), { bom: true }), keep && /^json[c5]$/i.test(ext) ? 'text/plain' : 'application/json', name, seq ? `saved as ${name} — the JSON text sequence as the JSON array it was read as (its record marks left out)` : undefined, seq ? 8000 : undefined, true); } /* (a .jsonc kept with its comments is no JSON: not typed as it) */ } } /* (a .jsonc with its comments kept as one: as .json it was invalid) */
// the document in the other language: a JSON one as YAML (worker: yaml.js
// jsonToYaml; numbers as written, an exponent as YAML 1.1 reads it too), a YAML one as the JSON it converts to
// (comments or white space only: an export did nothing, unsaid)
function noValue() {
  if (loading) { tell(WAIT_LOAD); return true; } // (another document on its way: the worker answers from that one -- it was saved under this one's name)
  if (state.rootDesc) return false;
  tell(loading ? WAIT_LOAD : `nothing to export — the document holds no value${state.errorsTotal ? ': see the problems listed' : ''}`);
  return true;
}
async function doExportYaml() {
  if (!haveDoc()) return;
  await flushEdits(); // export the text as typed
  if (noValue()) return;
  if (state.hasError && !yamlInfOnly()) { tell(fixBefore('exporting')); return; } // (a YAML .inf: exported as null, said with the notes)
  let res; const fname = asExt(state.kind === 'yaml' ? 'json' : 'yaml'); // (at the press: New while it is written, and it was "document")
  if (state.kind === 'yaml') {
    try { res = await work('writing JSON…', 'json', { notes: true }); } catch (err) { tell(err.message); return; }
    // (said as it is saved: three documents became one array, comments and the Problems' warnings -- an unresolved tag, a "<<" kept as a key -- silent before)
    const notes = [];
    if (res.documents > 1) notes.push(`its ${res.documents.toLocaleString('en-US')} documents are one array`);
    if (res.comments) notes.push('comments are left out (JSON has none)');
    if (res.binary) notes.push('a !!binary value is its base64 text (JSON has no bytes)');
    if (res.y11) notes.push(res.y11);
    if (state.hasError) notes.push('.inf and .nan are written as null (JSON has no infinity or NaN)'); // (exported now, not refused: said)
    const warns = (state.errors || []).filter((e) => e.severity === 'warning').length;
    if (warns) notes.push(warns === 1 ? 'a warning in Problems applies to it' : `${warns.toLocaleString('en-US')} warnings in Problems apply to it`);
    saveAs(res.text, 'application/json', fname, notes.length ? `saved as ${fname} — ${notes.join('; ')}` : undefined, 8000); // (one message: "saved as x.json — saved as x.json — …")
    document.documentElement.dataset.jsonOut = res.text.length <= 1 << 16 ? res.text : ''; // for the tests (a 100 MB one stayed held on <html>)
    return;
  }
  try { res = await work('writing YAML…', 'yaml', { depth: state.depth }); } catch (err) { tell(err.message); return; }
  // (written, but deeper than YAML is read here: its own file would not open again, unsaid)
  // (both said, in one: the second tell took the first's place -- and "saved as" once, said by saveAs with the notes)
  const notes = [];
  // (PyYAML stops at about 500 levels: below json.place's own limit nothing was said, past it "other YAML readers may")
  if (res.over) notes.push(`it is larger than json.place opens (${MAX_TEXT / 1048576} MB), so it will not open here again`);
  if (res.reopens === false && !res.over) notes.push(`nested ${state.depth.toLocaleString('en-US')} levels deep, it is deeper than json.place reads YAML, so it will not open here again — common readers such as PyYAML stop near 500 levels too`);
  else if (state.depth >= 500) notes.push(`nested ${state.depth.toLocaleString('en-US')} levels deep — some YAML readers, PyYAML among them, stop near 500 levels`);
  // (written as they are: YAML readers refuse a repeated key)
  if ((state.errors || []).some((e) => /^duplicate key/.test(e.message))) notes.push('the document repeats keys — the YAML keeps each key’s last member, as JSON reads it; the earlier ones are left out');
  saveAs(res.text, 'application/yaml', fname, notes.length ? `saved as ${fname} — ${notes.join('; ')}` : undefined, 8000);
  document.documentElement.dataset.yamlOut = res.text.length <= 1 << 16 ? res.text : ''; // for the tests (a 100 MB one stayed held on <html>)
}
async function doShare() {
  if (!haveDoc()) return;
  const gen = loadGen;
  await flushEdits(); // the worker encodes its copy: give it the last keystrokes
  if (loading) { tell(WAIT_LOAD); return; } // (the worker would make the link of the document being opened, the press being on this one -- copied even when that one was then stopped)
  let payload, kind;
  // (the file's own line ends when it is unedited: the worker holds the \n copy)
  const asCame = asLoaded(currentText(), { bom: true }), held = currentText(); // (its BOM too: a download from the link had none)
  try { ({ payload, kind } = await work('making the link…', 'share', asCame !== held ? { text: asCame } : {})); } catch (err) { tell(err.message); return; }
  if (payload.length > SHARE_HARD_CAP) { tell('too large to share as a link — download the file and share that instead'); return; } // (the worker refuses one as it deflates: share.js)
  if (gen !== loadGen) return; // (New, or another document, since)
  // (the node selected now goes with the link, as ?path= -- the address's
  // was the load's, and a dropped document had none)
  const base = new URL(location.href.split('#')[0]);
  base.searchParams.delete('path');
  // (a path names a repeated key's first member: past it, the node is not
  // said -- the link would open at another one)
  // (a path names a repeated key's last member, as the link opens it: a part
  // that is not the last -- the first of two "dup" -- is left out, the top
  // shown; it opened the other member)
  // (the last member of a repeated key is shared by its plain path: it is
  // the one that path opens)
  if (state.selectedParts && state.selectedParts.length) {
    const plain = state.selectedParts.map((p) => (p.nth ? { key: p.key } : p));
    const last = await ask('lastParts', { parts: plain }).then((r) => r && r.parts, () => null);
    if (gen !== loadGen) return; // (another document while it was asked)
    if (last && partsKey(last) === partsKey(state.selectedParts)) base.searchParams.set('path', formatPath(plain));
  }
  const url = shareUrl(base.href, payload, kind);
  // (the whole link counts: Chromium refuses one past 2 MiB chars -- the
  // fragment at the cap made a link that opened nothing)
  if (url.length > URL_MAX) { tell('too large to share as a link — download the file and share that instead'); return; }
  // (an address this browser itself does not take -- Firefox's, 1,048,576 characters -- opens nothing in it)
  { let taken = false; try { taken = new URL(url).hash.length > 1; } catch { /* (refused) */ } if (!taken) { tell(`too large to share as a link from this browser: it opens no link of ${url.length.toLocaleString('en-US')} characters — download the file and share that instead`, 10000); return; } }
  let copied = true;
  // (no answer -- a permission asked, not given: the link shown all the same; Share did nothing, unsaid)
  try { await Promise.race([navigator.clipboard.writeText(url), new Promise((_, rej) => { setTimeout(() => rej(new Error('no answer')), 2000); })]); } catch { copied = false; }
  if (gen !== loadGen) return; // (the link of a document gone since: not shown over the new one)
  $('shareurl').value = shareLink = url; $('share').hidden = false;
  { const m = /[#&](?!path=)([a-z]+)=/i.exec(url.slice(url.indexOf('#'))); if (m) $('sharemark').textContent = '#' + m[1] + '='; } /* (not path=: first with a node selected) */ // (a YAML one's is #yaml=, not the #data= said)
  $('sharewarn').hidden = payload.length <= SHARE_SOFT_CAP;
  // (a link Chromium and Safari open, and Firefox does not: a press on it does nothing there, unsaid)
  { const w = $('sharewarn'); w.dataset.words = w.dataset.words || w.textContent; w.textContent = w.dataset.words + (url.length > 1048576 ? ' Firefox does not open a link this long.' : ''); }
  // (what looks like a secret, named: a token went out in a link, unsaid -- a word
  // only, the link made either way; heard with the link, its field focused)
  { const found = secretHints(currentText()); const el = $('sharesecret'); el.hidden = !found.length;
    if (found.length) { el.textContent = `It seems to hold a secret (${found.join(', ')}): anyone with this link can read it.`; $('shareurl').setAttribute('aria-describedby', 'sharesecret'); } else $('shareurl').removeAttribute('aria-describedby'); }
  $('sharenoquery').hidden = !($('jqinput').value.trim() || $('jpathinput').value.trim()); // (a query typed: left out of the link, unsaid)
  // (said, and the link focused and selected: a blocked clipboard was silent)
  // (a JSON Lines or CSV file goes as its JSON: said -- the one it reached was an array, unsaid; and the link's length)
  // (by what the load read -- a pasted CSV has no name -- and only as it came: edited into an object, it is no array of its lines)
  const fk = state.jsonlFrom && state.kind !== 'yaml' && !state.hasError && currentText().trimStart().startsWith('[') ? state.jsonlFrom.kind : null; // (still the array it was read as -- Formatted too; edited into an object, not)
  const conv = !fk ? '' : /JSON Lines|sequence/i.test(fk) ? ' — as JSON: its lines as one array' : ' — as JSON: its rows as an array';
  tell(`${copied ? 'link copied' : 'the clipboard is blocked — the link is selected: copy it'} (${url.length.toLocaleString('en-US')} characters)${conv}`, conv ? 10000 : undefined);
  $('shareurl').focus(); $('shareurl').setSelectionRange(0, url.length, 'backward'); $('shareurl').scrollLeft = 0; // (selected, its start in sight: the host -- it opened at the payload's tail)
}
// (WebKit -- Safari -- keeps 524,288 characters of a box's text: of a longer link the box held the start only, and copied from it, as
// asked where the clipboard is blocked, it opened nothing -- "cut short". The whole box copied is the whole link)
let shareLink = '';
$('shareurl').addEventListener('copy', (e) => {
  const b = $('shareurl'), v = b.value;
  if (!v || v.length >= shareLink.length || !shareLink.startsWith(v) || b.selectionStart !== 0 || b.selectionEnd !== v.length || !e.clipboardData) return;
  e.clipboardData.setData('text/plain', shareLink); e.preventDefault();
});
function newDoc(asked = false) {
  hideOldTell();
  hideTell(FETCHING); // (a fetch New cancelled: its toast stayed over the start page)
  { const tl = $('tell'); if (!tl.hidden && ENC_NOTE.test(tl.textContent)) tl.hidden = true; } // (nor the closed document's encoding note)
  $('urlwarn').hidden = true; // (a bad link's card stayed on New's start page; a card wanted after -- not kept, ask first -- is set after this)
  // (a Format or Repair still running is of the document cleared: it must not
  // put that document back; nor may Share/Schema/Validate read it)
  const push = !navigating && docOpen();
  keepShown(navigating ? history.state && history.state.jp : null); // (Back brings it back) (a Back's too, its fetch failed: typed into meanwhile, it was kept as it was before)
  worker.postMessage({ cmd: 'abortFetch' }); worker.postMessage({ cmd: 'abortValidate' }); // (a fetch still going: its bar and its bytes stopped)
  worker.postMessage({ cmd: 'drop' });
  shownParts = null;
  if (loadDone) loadDone();
  loadGen++; newGen++; transformSeq++; dropEdits(); if (jqStop) jqStop(); dropBigJq(); state.name = null; setPre(null); ranOn = null; state.orig = null; keptIn = new Kept(); state.jsonlAs = null; // (a 20 MB text was held past New)
  clearTimeout(taTimer); searchSeq++; dropQueued(); clearTimeout(searchTimer); $('searchresults').replaceChildren(); $('searchresults').dataset.q = ''; $('searchinput').value = ''; $('search').hidden = true; // (the last document's matches -- its values -- were shown over New's empty page)
  $('schematext').value = ''; $('schematext').placeholder = SCHEMA_PH; $('validateerrors').replaceChildren(); $('transformresults').replaceChildren(); $('diffresults').replaceChildren(); diffBusy = 0; // (dropped with the panel: not said on a later load)
  setDiffOther(null); if (asked || !$('difftext').value.trim() || typedIn.get('difftext') !== $('difftext').value) $('difftext').value = ''; // (typed by hand, it stays when a link that opened nothing or a Back cleared the page: nobody was asked)
  $('jpathinput').value = ''; $('jqinput').value = ''; // (the queries too: a select(.secret=="…") stayed past New) // (the second document too: the next one was diffed against it, a pasted secret kept)
  if (state.editMode) { if (code.destroy) code.destroy(); $('code').replaceChildren(); code = makeReadOnly(); state.editMode = false; $('edit').setAttribute('aria-pressed', 'false'); setEditLabel(); }
  syncEditButtons();
  setKind('json');
  state.text = ''; state.len = 0; state.rootDesc = null; state.errors = []; state.errorsTotal = 0; state.hasError = false; state.selectedPath = null; state.selectedParts = []; state.selectedDesc = null; state.tableView = false; state.graphView = false;
  renderLint(); // (the last document's "Problems 1" stood on the empty page)
  // (the share panel with it: the closed document's link stood over the empty page, selected)
  if (!$('share').hidden) { $('share').hidden = true; $('shareurl').value = shareLink = ''; syncPressed(); }
  code.clear(); tree.clear(); table.clear(); graph.clear();
  $('tablepane').hidden = true; $('graphpane').hidden = true; $('tree').hidden = false;
  $('insightpanel').hidden = true; $('schemapanel').hidden = true; $('transformpanel').hidden = true; $('diffpanel').hidden = true; $('shelfpanel').hidden = true;
  syncPressed(); // (the panes closed, their buttons up: Table stayed pressed over the tree after New)
  $('viewer').hidden = true; $('empty').hidden = false; $('lint').hidden = true; openMark(false);
  if (!(pasteTyped && $('paste').value.trim())) { $('paste').value = ''; pasteTyped = false; } $('status').textContent = ''; // (text typed into the box and not opened stays: New threw it away, unasked)
   $('selpath').textContent = '$'; $('selpath').dataset.path = '$'; $('selpath').title = 'Copy this path: $'; $('selpath').setAttribute('aria-label', 'Copy this path: $'); // (the last document's path stayed in its title)
  document.title = BASE_TITLE; // (as the page starts: "json.place" after New, the full title on load)
  shownEntry = 0; // (first: a throw below left the closed document the one shown, and closing the tab asked nothing)
  if (push && !(history.state && history.state.dup)) { pushed(); putState(true, { pos: shownPos }, location.pathname); } else putState(false, { pos: shownPos }, location.pathname);
}

// -- search ----------------------------------------------------------------
let searchTimer = null;
// the latest search wins (an older reply arriving late is dropped); the list
// records the query it shows, so Enter can tell a stale list from a current one
let searchSeq = 0;
// (one search at a time in the worker: typed while one runs, the latest
// query waits and runs after it -- each key's search ran to its end, a word
// typed into 48 MB took 3.2 s for one search's 0.6 s)
// (the queued one's promise: Enter waits for the query typed, not the one
// running -- it clicked the old list's first row; a cleared box drops it)
let searchBusy = false, searchNext = null, searchEdit = 0;
function dropQueued() { if (searchNext) { const n = searchNext; searchNext = null; n.done(); } }
async function runSearch(q) {
  const box = $('searchresults');
  const seq = ++searchSeq;
  if (!q || !state.rootDesc) {
    dropQueued(); box.replaceChildren(); box.dataset.q = q || ''; delete box.dataset.stale;
    if (q && state.len && !loading) { box.append(fineLi('nothing to search — the document holds no value: see the problems listed')); announce(box.lastChild.textContent, { key: 'search', ms: 800 }); } // (comments only: an empty list, unsaid)
    return;
  }
  if (searchBusy) {
    if (!searchNext) { let done; const p = new Promise((r) => { done = r; }); searchNext = { q, p, done }; } else searchNext.q = q;
    return searchNext.p;
  }
  let res;
  searchBusy = true;
  const edit0 = searchEdit; // (an edit while it ran: its list is the text before, still stale)
  try { res = await work('searching…', 'search', { query: q }); } catch (err) { if (seq === searchSeq) { box.replaceChildren(errLi('search: ' + err.message)); box.dataset.q = ''; } return; } // (uncaught, a worker timeout)
  finally { searchBusy = false; if (searchNext) { const n = searchNext; searchNext = null; runSearch(n.q).then(n.done, n.done); } }
  if (seq !== searchSeq) return;
  box.dataset.q = q; if (edit0 === searchEdit) delete box.dataset.stale;
  box.replaceChildren(...res.matches.slice(0, 200).map((m) => {
    const li = document.createElement('li');
    li.innerHTML = `<span class="sr-path"></span> <span class="sr-kind"></span> <span class="sr-prev"></span>`;
    // (which of a repeated key: {"a":1,"a":2} listed two rows "$.a", alike)
    // (and of a key above it: {"a":{"x":1},"a":{"x":2}} two rows "$.a.x")
    // (every level repeated: {"a":{"b":..,"b":..},"a":{"b":..,"b":..}} gave two rows "(#2 of this key)"; a key cut with its mark)
    const last = m.parts.length - 1, reps = m.parts.flatMap((p, i) => (p && p.nth ? [`#${p.nth + 1} of ${i === last ? 'this key' : jsonShown(JSON.stringify(String(p.key).length > 40 ? cutText(String(p.key), 39) + '…' : String(p.key)))}`] : []));
    { const fp = jsonPath(m.parts); li.querySelector('.sr-path').textContent = (fp.length > 200 ? '…' + tail(fp, 199) : fp) + (reps.length ? /* (a 3000-character key: a 419 px row) */ ` (${reps.join(', ')})` : ''); if (fp.length > 200) li.title = fp; } /* (cut from the start, as the path bar is: a 1000-deep path hid its leaf) */ // (1 MiB keys: 1.2 s laying the list out)
    li.querySelector('.sr-kind').textContent = m.kind;
    li.jpParts = m.parts;
    li.querySelector('.sr-prev').textContent = m.kind === 'key' && /^[\s⇥⏎]|[\s⇥⏎]$/.test(m.preview) ? `"${m.preview}"` : m.preview; // (" lead" quoted, as the tree's and graph's keys) // (shown as the tree shows it, by matchPreview: a U+202E turned it around)
    li.addEventListener('click', () => { if (box.dataset.stale) { tell('the document changed — searching again'); return; } showFrom('search', m.parts); }); /* (as Diff's and Validate's: at 320 px the node stayed under the panel) */ // (a row of the text before an edit selected another node)
    return li;
  }));
  if (!res.matches.length) {
    box.innerHTML = '<li class="sr-none" role="none">no match</li>'; // (no option of the listbox)
    // (a path pasted -- "server.port", "$.server" -- found nothing, unsaid: Search reads one key or value at a time)
    { const hint = noMatchHint(q); if (hint) box.append(fineLi(hint)); }
  }
  // (a document with syntax errors: its results are of the tree recovered -- said, as Insight says it)
  // (cut, said -- as JSONPath's list says it)
  else if (res.matches.length > 200) { const n = res.total ?? res.matches.length; box.append(fineLi(`the best 200 matches shown of ${n.toLocaleString('en-US')}${n === 500 && res.total == null ? ' or more' : ''} — a longer query narrows them`)); }
  // (after the list's own note: prepended, the note above was taken by its else)
  if (state.hasError && !yamlValuesOnly()) box.prepend(fineLi('the document has syntax errors — these results are from a guess at what was meant')); // (a YAML .inf, a repeated key: read as the library read it -- "syntax errors" said of valid YAML)
  if (!$('search').hidden) announce(res.matches.length > 200 ? box.lastChild.textContent : res.matches.length ? `${res.matches.length} match${res.matches.length === 1 ? '' : 'es'}` : 'no match', { key: 'search', ms: 900 }); // (the list's own words when it is cut)
}

// -- M2 insight / table / schema / export ----------------------------------
// (chosen from a menu -- Tools, More -- by keyboard: the focus into the view, not back on the menu's button, 10 Tabs away)
const fromMenu = () => { const a = document.activeElement; return !!(a && a.closest && a.closest('.menu-panel, #morepanel')); };
function toggleTable() {
  const menu = fromMenu(), inView = ['tree', 'tablepane', 'graphpane'].some((id) => $(id).contains(document.activeElement)); // (Back to a document shown as a table: the tree hidden with the focus in it -- it fell to the page)
  state.tableView = !state.tableView;
  if (state.tableView) state.graphView = false;
  $('tablepane').hidden = !state.tableView;
  $('graphpane').hidden = true;
  $('tree').hidden = state.tableView || state.graphView;
  table.drop(); if (state.tableView) tableTo(state.selectedParts || []); // (its row marked again)
  if (menu) setTimeout(() => $(state.tableView ? 'tablepane' : 'tree').focus(), 0); // (after the menu closes, its button focused)
  else if (inView) focusShownView();
  syncPressed(); saveView();
}
let insightSeq = 0, insightTimer = 0, insightAt = -1e4;
function insightFollows() {
  clearTimeout(insightTimer);
  if ($('insightpanel').hidden) return;
  $('insightbody').classList.add('insight-stale'); $('insightbody').setAttribute('aria-busy', 'true'); // (the text before's values, 400 ms and more: marked)
  insightTimer = setTimeout(() => { if (!$('insightpanel').hidden) updateInsight(state.selectedParts); }, 400);
}
async function updateInsight(parts) {
  const body = $('insightbody'), my = ++insightSeq;
  if (body.contains(document.activeElement)) { $('insightpanel').tabIndex = -1; $('insightpanel').focus(); } // (its schema box in focus, drawn again: the panel, not the page)
  body.replaceChildren(); body.classList.remove('insight-stale');
  if (!state.rootDesc && !$('viewer').hidden && !loading) { body.append(fineText(state.len ? 'nothing to show — the document holds no value: see the problems listed' : 'the document is empty — nothing in it to show')); body.removeAttribute('aria-busy'); return; } // ("no document open" was said over an open one)
  if (!state.rootDesc) { body.append(fineText('no document open')); body.removeAttribute('aria-busy'); return; } // (a wait cut short by New: busy, said so, until the next update)
  body.append(fineText('reading…')); body.setAttribute('aria-busy', 'true'); // (a blank panel while it worked)
  // (a moment's pause: arrows held through a 1M-item array asked for each row passed -- 7 moves, 5.8 s before the last one's)
  // (not for one asked alone of a document read in a moment: the panel opened 0.12 s late. 700 ms: a held key's first repeat comes within.
  // A large one's reading holds up what is asked next: a row of 1M items opened 0.35 s late)
  const now = performance.now(), alone = now - insightAt > 700 && state.len < 4 << 20; insightAt = now;
  if (!alone) { await new Promise((r) => setTimeout(r, 120)); if (my !== insightSeq) return; }
  let ins, cen, sch;
  // (a recovered tree's schema is a guess, as the Schema panel says)
  const schemaAsk = state.hasError && !yamlValuesOnly() ? Promise.resolve({ text: '(fix the syntax errors first — the tree is a guess)' }) : ask('schema', { parts }).catch((err) => ({ text: `(${err.message})` }));
  try { [ins, cen, sch] = await Promise.all([ask('inspect', { parts }), ask('census', { parts }), schemaAsk]); } // (a schema it cannot write: said in its place)
  catch (err) { if (my === insightSeq) { body.textContent = err.message; body.removeAttribute('aria-busy'); } return; }
  if (my !== insightSeq) return; // (a later selection's sections are the ones shown: two quick moves stacked both)
  body.replaceChildren(); body.removeAttribute('aria-busy');
  // (every section from the tree: a broken document's value and related values
  // were a guess said only under Schema; a YAML .inf shown as null, unsaid)
  if (state.hasError) { const g = document.createElement('p'); g.className = 'insight-sec fine'; g.textContent = yamlValuesOnly() ? 'read as the converter reads the YAML: .inf, -.inf and .nan as null, a repeated key its last value' : 'the document has syntax errors — these values are from a guess at what was meant'; body.append(g); }
  const pv = document.createElement('div'); pv.className = 'insight-sec';
  const h = document.createElement('h3'); h.textContent = 'Value'; pv.append(h);
  // (a plain value shown, not its type alone: "number" was all a number said)
  // (an object or array with its size, as its tree row: "object" alone said nothing of {2} or [1,000,000])
  const plain = () => { const d = ins.desc, t = !d ? 'no value' : d.type === 'object' && d.size != null ? `object · ${d.size.toLocaleString('en-US')} key${d.size === 1 ? '' : 's'}` : d.type === 'array' && d.size != null ? `array · ${d.size.toLocaleString('en-US')} item${d.size === 1 ? '' : 's'}` : d.type; if (ins.value == null || !ins.desc) return fineText(t); const p = fineText(`${t}: `); const b = document.createElement('bdi'); b.className = 'asis'; const v = ins.desc.type === 'string' ? JSON.stringify(String(ins.value)) : String(ins.value); b.textContent = (ins.desc.type === 'string' ? jsonShown : showHidden)(v.length > 300 ? cutText(v, 299) + '…' : v); p.append(b); return p; }; // (a string as JSON, its hidden characters as \u escapes: \u0000 and <U+200B> were mixed in one)
  pv.append((ins.preview && ins.preview.kind !== 'none' && renderPreview(ins.preview, ins.value)) || plain());
  { const x = ins.desc && ins.desc.type === 'string' && (!ins.preview || ins.preview.kind === 'none') && stringText(String(ins.value), parts); if (x) pv.append(x); }
  body.append(pv);
  if (cen.census && cen.census.arrayPath !== null && cen.census.total > 1) {
    const cs = document.createElement('div'); cs.className = 'insight-sec';
    const ch = document.createElement('h3'); ch.append('Related values · '); const fp = document.createElement('bdi'); fp.className = 'asis'; fp.textContent = cutLabel(cen.census.fieldPath || '(item)', 300); /* (a 3,000,000-character key filled the heading: 1.3 s) */ ch.append(fp, cen.census.read != null && cen.census.read < cen.census.total ? ` across the first ${cen.census.read.toLocaleString('en-US')} of ${cen.census.total.toLocaleString('en-US')}` : ` across ${cen.census.total.toLocaleString('en-US')}`); cs.append(ch); // (the key as written: the heading's capitals made status and Status one)
    { const ap = document.createElement('bdi'); ap.className = 'asis'; ap.textContent = cutLabel(!cen.census.arrayPath ? '$' : (cen.census.arrayPath[0] === '[' ? '$' : '$.') + cen.census.arrayPath, 300); /* (as the path bar writes it: "in x.ys" beside $.x.ys[0].k) */ ch.append(' in ', ap); } // (which array: an item's tags across 2 -- of which?)
    const ul = document.createElement('ul'); ul.className = 'results';
    // (the value isolated, its hidden characters shown: "a\u202E" × 12 read
    // "a21 × ", "admin" and "admin\u200B" as one)
    for (const v of cen.census.values) { const li = document.createElement('li'); const b = document.createElement('bdi'); b.textContent = showHidden(String(v.value)); li.append(b, ` × ${v.count.toLocaleString('en-US')}`); ul.append(li); }
    // (the values past the first ones said: 50 listed of a million read as all;
    // null is among the values, not listed again)
    const fineLi = (s) => { const li = document.createElement('li'); li.className = 'fine'; li.textContent = s; return li; }; // (a list item of the list: the listbox's role=none put it outside)
    if (cen.census.distinct > cen.census.values.length) ul.append(fineLi(`${(cen.census.distinct - cen.census.values.length).toLocaleString('en-US')} more distinct values not listed`));
    if (cen.census.bySize) ul.append(fineLi('objects and arrays counted by their size: too many to compare by content'));
    if (cen.census.missing) ul.append(fineLi(`missing × ${cen.census.missing.toLocaleString('en-US')}`));
    cs.append(ul); body.append(cs);
  }
  const ss = document.createElement('div'); ss.className = 'insight-sec';
  const sh = document.createElement('h3'); sh.textContent = 'Schema (this node)'; ss.append(sh);
  const pre = document.createElement('pre'); pre.className = 'insight-schema'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Schema of this node'); pre.setAttribute('role', 'group'); pre.textContent = sch.text; /* (group: a name on a plain pre's role is not allowed) */ ss.append(pre); // (focusable as it scrolls: it had no name)
  body.append(ss);
}
// A string of several lines, a long one, or one holding JSON: its text as it reads -- line breaks and tabs
// as such -- copied whole, and the JSON in it opened as a document (Back returns to this one)
function stringText(v, parts) {
  const json = /^\s*[[{]/.test(v) && /(?:[\]}]\s*|…)$/.test(v);
  if (!json && !/[\r\n]/.test(v) && v.length <= 300) return null;
  const box = document.createElement('div');
  const pre = document.createElement('pre'); pre.className = 'insight-schema'; pre.style.whiteSpace = 'pre-wrap'; pre.dir = 'auto'; pre.tabIndex = 0; pre.setAttribute('role', 'group'); pre.setAttribute('aria-label', 'Text of this string');
  pre.textContent = v.replace(/\r\n?/g, '\n').split(/([\n\t])/).map((s) => (s === '\n' || s === '\t' ? s : showHidden(s))).join('');
  const bar = document.createElement('p');
  // (read when asked, whole: the panel's copy of a long one is cut at 4,096 characters)
  const whole = async () => { if (loading) { tell(WAIT_LOAD); return null; } /* (the worker's next answer is of the document being opened: its string at this path was copied) */ const gen = loadGen; await flushEdits(); const r = await ask('inspect', { parts, whole: true }); if (gen !== loadGen) return null; return typeof r.value === 'string' ? r.value : null; }; // (as the panel reads it: a broken text's string, cut off, is no JSON to parse)
  const btn = (label, f) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'preview-load'; b.textContent = label; b.addEventListener('click', () => { whole().then((s) => { if (s != null) f(s); }).catch((err) => tell('could not read the string: ' + err.message)); }); bar.append(b, ' '); };
  btn('Copy text', (s) => copyText(s, 'text'));
  if (json) btn('Open its JSON', (s) => {
    s = s.replace(/^\ufeff/, '');
    try { JSON.parse(s); } catch { tell('not JSON as a whole — Copy text, then paste it on the page to see its problems'); return; }
    const k = parts.length ? parts[parts.length - 1] : null;
    loadText(s, { name: `${docBase()}.${k ? String(k.key ?? k.index).replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) : 'value'}.json`, nameUrl: null });
  });
  box.append(pre); if (v.length >= 4096 && v.endsWith('…')) box.append(fineText('the first 4,095 characters shown — Copy text takes all')); box.append(bar);
  return box;
}
// a list item that acts on a click -- and on Enter or Space, focused by Tab
function actionable(li, fn, role = 'button') {
  li.tabIndex = 0; li.setAttribute('role', role); // ('option' in a listbox: a list of buttons was no list to a reader)
  li.addEventListener('click', fn);
  li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
}
// (a dialog's result shown: on a phone the dialog fills the screen -- the node
// selected under it, unseen; closed then, the list kept for the next opening)
let showSeq = 0; // (a pick, a panel opened, its list redrawn: a pending close is of a moment gone)
function showFrom(panel, parts) {
  const picked = tree.select(parts), my = ++showSeq; // (async: the row measured once it is the one selected -- the one before was, the dialog closed over nothing or left over the node)
  // (700 px: the dialogs' narrow layout's own width -- at 601-700 it stayed over the node; said, not a toast over the status path)
  // (wider: closed too when it covers the row -- Diff's centred dialog over the node it selected, a band's edge seen)
  // (a path the document no longer holds -- edited since the list: the panel kept and that said; the top was selected, unsaid)
  const gone = () => { const m = 'not in the document now — it was edited since this list was made'; tell(m); announce(m); };
  if (!matchMedia('(max-width: 700px)').matches) { Promise.resolve(picked).then((d) => { if (d == null) { if (my === showSeq) gone(); return; } requestAnimationFrame(() => { if (my !== showSeq) return; const row = state.graphView ? $('graphpane').querySelector('.selected') : state.tableView ? $('tablepane').querySelector('.selected') : $('tree').querySelector('[aria-selected="true"]'); if ($(panel).hidden || !row) return; /* (the view's own: in the graph the node stayed under the panel -- the tree's row was measured) */ const a = row.getBoundingClientRect(), b = $(panel).getBoundingClientRect(); if (a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right) { hidePanel(panel); $(state.tableView ? 'tablepane' : state.graphView ? 'graphpane' : 'tree').focus(); announce('shown in the document — its list is kept: open it again for the next'); } }); }).catch(() => {}); return; }
  // (Search's box collapsed with its panel, as Escape does: aria-expanded stayed true)
  function hidePanel(id) { $(id).hidden = true; syncPressed(); if (id === 'search') { $('searchinput').setAttribute('aria-expanded', 'false'); $('searchinput').removeAttribute('aria-activedescendant'); } }
  const close = () => { if (!$(panel).hidden) { hidePanel(panel); $(state.tableView ? 'tablepane' : state.graphView ? 'graphpane' : 'tree').focus(); announce('shown in the document — its list is kept: open it again for the next'); } };
  Promise.resolve(picked).then((d) => { if (my !== showSeq) return; if (d == null) gone(); else close(); }, close);
}
// (a listbox only while it holds options: "✓ valid" or a failure alone in one was a listbox of nothing)
function listRole(box) { box.setAttribute('role', box.querySelector('li[role="option"]') ? 'listbox' : 'list'); listSum(box); }
// (a listbox holds options only: its count and notes -- "3 errors", "format is not checked" -- were text inside one.
// Shown where they are; to a reader, hidden there and said once by a summary beside the list, its description)
function listSum(box) {
  const lb = box.getAttribute('role') === 'listbox';
  const notes = [...box.children].filter((li) => li.tagName === 'LI' && li.classList.contains('sr-none') && li.getAttribute('role') !== 'alert');
  for (const li of notes) { if (lb) li.setAttribute('aria-hidden', 'true'); else li.removeAttribute('aria-hidden'); }
  let sum = document.getElementById(box.id + '-sum');
  if (!sum) { sum = document.createElement('div'); sum.id = box.id + '-sum'; sum.className = 'sr-only'; box.before(sum); }
  const t = lb ? notes.map((li) => li.textContent).join('. ') : '';
  if (sum.textContent !== t) sum.textContent = t;
  if (t) box.setAttribute('aria-describedby', sum.id); else box.removeAttribute('aria-describedby');
}
// (on every change of them: each exit setting it by hand missed some -- Diff against "{not json" left a listbox of one alert)
for (const id of ['diffresults', 'validateerrors']) { const b = document.getElementById(id); if (b) new MutationObserver(() => { showSeq++; listRole(b); }).observe(b, { childList: true }); }
function rovingRows(rows) {
  rows.forEach((li, i) => {
    li.tabIndex = i === 0 ? 0 : -1;
    // (options of a listbox: the one in focus said selected -- none was, to a screen reader)
    li.setAttribute('aria-selected', 'false');
    li.addEventListener('focus', () => { for (const r of rows) r.setAttribute('aria-selected', r === li ? 'true' : 'false'); });
    li.addEventListener('keydown', (e) => {
      const j = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
      if (j == null || j < 0 || j >= rows.length || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault(); li.tabIndex = -1; rows[j].tabIndex = 0; for (const r of rows) r.setAttribute('aria-selected', r === rows[j] ? 'true' : 'false'); rows[j].focus(); // (by the key too: a window without focus fires no focus event)
    });
  });
}
function fineText(t) { const p = document.createElement('p'); p.className = 'fine'; p.textContent = t; return p; }
// a results list driven from its input: Up/Down move the active row (shown
// and announced: listbox / option / aria-activedescendant), Enter picks it --
// or the first row when none is active yet. A new result set starts unpicked.
let listSeq = 0;
function listKeys(input, list, { stale = () => false, refresh = null } = {}) {
  let entering = false, enterTok = 0;
  list.setAttribute('role', 'listbox');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('role', 'combobox'); input.setAttribute('aria-autocomplete', 'list'); input.setAttribute('aria-expanded', 'false');
  const rows = () => [...list.children].filter((li) => li.tagName === 'LI' && !li.classList.contains('sr-none') && !li.classList.contains('jqout') && !li.classList.contains('jqactions')); // (a jq result's pre and buttons are no rows)
  const mark = (li) => {
    for (const r of rows()) { r.classList.toggle('active', r === li); r.setAttribute('aria-selected', String(r === li)); }
    if (li) { if (!li.id) li.id = 'opt-' + (++listSeq); input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  };
  new MutationObserver(() => { const all = rows(); for (const r of all) { r.setAttribute('role', 'option'); r.tabIndex = -1; } /* (arrows from the box move here: 200 Tab stops) */ const role = list.getAttribute('role'); if (role === 'listbox' && list.children.length && !all.length) list.setAttribute('role', 'list'); else if (role === 'list' && all.length) list.setAttribute('role', 'listbox'); /* (a listbox of one alert -- "$[", 0 matches -- is no listbox; jq's "group", its run's mark, left alone) */ input.setAttribute('aria-expanded', String(all.length > 0)); mark(null);  listSum(list);}).observe(list, { childList: true });
  input.addEventListener('keydown', async (e) => {
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) return;
    // (a second Enter while the first waits: the same query, ignored -- it
    // dropped the search the first waited for; another, it takes over, and
    // the first clicks nothing -- the old list's row was clicked)
    if (e.key === 'Enter' && entering && input.value === entering) { e.preventDefault(); return; }
    if (e.key === 'Enter' && refresh && stale()) { e.preventDefault(); const tok = ++enterTok; entering = input.value; try { await refresh(); } finally { if (tok === enterTok) entering = false; } if (tok !== enterTok) return; const first = rows()[0]; if (first) first.click(); return; }
    const all = rows();
    if (!all.length) return;
    e.preventDefault();
    const at = all.findIndex((r) => r.classList.contains('active'));
    if (e.key === 'Enter') { (all[at] || all[0]).click(); return; }
    const next = at < 0 ? (e.key === 'ArrowDown' ? 0 : all.length - 1) : Math.min(all.length - 1, Math.max(0, at + (e.key === 'ArrowDown' ? 1 : -1)));
    mark(all[next]);
  });
}
// (a long label cut on a whole character, said with …)
// (a line of code-like text with each quoted string and word in its own <bdi>: no characters added, a copy unchanged)
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
function isoTokens(el, s) { // (the text between two such tokens one node: a node a token was 13,499 for 4,500 lines)
  const re = /"(?:[^"\\]|\\.)*"?|[^\s"{}[\],:.=$]+/g; let at = 0, m; el.replaceChildren();
  while ((m = re.exec(s))) if (RTL.test(m[0])) { if (m.index > at) el.append(s.slice(at, m.index)); const b = document.createElement('bdi'); b.textContent = m[0]; el.append(b); at = re.lastIndex; }
  if (at < s.length) el.append(s.slice(at));
}
const cutLabel = (t, n) => (t.length > n ? cutText(t, n) + '…' : t);
function fineLi(t) { const li = document.createElement('li'); li.className = 'sr-none'; li.setAttribute('role', 'none'); li.textContent = t; return li; } // (in a listbox: no option)
// said to a screen reader (the focus stays on the button: a result's count,
// a message, was not heard) -- cleared first, so the same words again are said
let announceTimer = null;
// (several at once are said together -- the search count cancelled a "replaced"
// before it was heard; a keyed one, a count while typing, waits for a pause,
// the latest of its key kept: each keystroke's count was said)
const announcing = new Map();
function announce(t, { key = null, ms = 60 } = {}) {
  const el = $('announce');
  if (key == null && [...announcing.values()].includes(t)) return; // (one message said once: an edit's stale note and Replace's refusal joined as two) // (one message said once: an edit's stale note and Replace's refusal joined as two)
  announcing.set(key ?? Symbol(), t);
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => { el.textContent = ''; const all = [...announcing.values()]; announcing.clear(); setTimeout(() => { el.textContent = all.join(' — '); }, 30); }, Math.max(ms, key ? ms : 60));
}
// (an error in a panel's list: said by a screen reader as it comes)
// (its hidden characters as escapes: jq's and JSONPath's errors quote the document and the query -- a raw U+202E turned them around)
function errLi(t) { const li = fineLi(jsonShown(String(t))); li.setAttribute('role', 'alert'); return li; }
// (the field whose text the error is about: invalid, described by it, until it is typed in or the error goes)
let invalidSeq = 0;
function markInvalid(input, li) {
  if (!li.id) li.id = 'err-' + (++invalidSeq);
  input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', li.id);
  const clear = () => { mo.disconnect(); input.removeEventListener('input', clear); if (input.getAttribute('aria-describedby') === li.id) { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); } };
  const mo = new MutationObserver(() => { if (!li.isConnected) clear(); }); if (li.parentNode) mo.observe(li.parentNode, { childList: true });
  input.addEventListener('input', clear);
}
function renderPreview(p, value) {
  const wrap = document.createElement('div'); wrap.className = 'preview';
  if (p.kind === 'color' && !(globalThis.CSS && CSS.supports('color', p.color))) return null; // ("rgb(garbage)": no colour, an empty swatch -- a plain string, said as one, its value too)
  if (p.kind === 'color') { const sw = document.createElement('span'); sw.className = 'swatch'; sw.style.background = p.color; const t = document.createElement('span'); t.textContent = p.color; wrap.append(sw, t); }
  else if (p.kind === 'image') {
    const img = document.createElement('img'); img.className = 'preview-img'; img.alt = 'image preview'; img.referrerPolicy = 'no-referrer';
    // (a data: image is the document's own; one on another host is fetched
    // only when asked -- loading it tells that host the document was opened)
    if (/^data:/i.test(p.src)) { img.src = p.src; wrap.append(img); }
    else {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'preview-load';
      let host = ''; try { host = new URL(p.src).host; } catch { /* (shown as the link) */ }
      b.textContent = `load image from ${host || p.src}`;
      // (focus kept, on the image: it went to the page; and a failure said -- a broken icon alone)
      b.addEventListener('click', () => { img.tabIndex = -1; img.addEventListener('error', () => { const n = document.createElement('span'); n.className = 'fine'; n.textContent = `the image did not load from ${host || 'its address'}`; img.after(n); }, { once: true }); img.src = p.src; b.replaceWith(img); img.focus(); });
      wrap.append(b);
    }
  }
  else if (p.kind === 'date') { const t = document.createElement('span'); t.textContent = p.text; wrap.append(t); }
  // (its text cut: a 300,000-character link held the page 37 s laying it out)
  // (cut after its host, never in it: "https://good.example" + 290 a's +
  // "@evil/x" read as good.example's while it went to evil)
  else if (p.kind === 'url') {
    // (a password in it shown as …, as the note says it: the link text showed it whole)
    // (masked in the URL before cutLink: it decodes "%E5%AF%86" to 密 -- the password matched no more -- and cuts a long one through)
    let shown = p.href, masked = false; try { const m = new URL(p.href); if (m.password) { m.password = '*'; shown = m.href; masked = true; } } catch { shown = p.href.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/?#@:\\]*):[^/?#@\\]*@/i, (_, a) => { masked = true; return a + ':*@'; }); } // (the authority ends at \ too) // (a one-character stand-in: a long one cut showed through; one new URL refuses, by its form)
    const a = document.createElement('a'); a.href = p.href; a.target = '_blank'; a.rel = 'noopener noreferrer'; a.textContent = masked ? cutLink(shown).replace(':*@', ':…@') : cutLink(shown); wrap.append(a); /* (masked by the flag: a password "*" is the stand-in itself) */ /* (the … after cutLink: put in before, it was %E2%80%A6) */
    // (a name before an @ -- https://paypal.com@evil.example/ -- is a sign-in,
    // not the site: the site said, as the browser goes to it)
    // (a name that does not decode -- %E0%A4%A -- shown as written: the note was dropped)
    let u = null; try { u = new URL(p.href); } catch { /* (no URL: as before) */ }
    if (u && (u.username || u.password)) { let name = u.username; try { name = decodeURIComponent(name); } catch { /* (as written) */ } wrap.append(fineText(`goes to ${u.host} — the “${plainName(name)}${u.password ? ':…' : ''}@” before it is a sign-in name, not the site`)); }
  }
  else if (p.kind === 'jwt') {
    const pre = document.createElement('pre'); pre.className = 'insight-schema'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Decoded token'); pre.setAttribute('role', 'group'); pre.textContent = showHidden(p.json || JSON.stringify({ header: p.header, payload: p.payload }, null, 2)); // (its hidden and direction characters marked, as the rest of the panel: a U+202E in a claim turned it around)
    // (decoded, not checked: said, and alg "none" -- a token anyone can make)
    const note = fineText(typeof p.header.alg === 'string' && p.header.alg.toLowerCase() === 'none' ? 'decoded only — alg "none": this token is unsigned, anyone can make one' : 'decoded only — the signature is not checked');
    wrap.append(pre, note);
  }
  else { const t = document.createElement('span'); t.textContent = String(value ?? ''); wrap.append(t); }
  return wrap;
}
function toggleInsight() { const p = $('insightpanel'); if (isCovered(p)) { focusPanel(p.id, true); return; } p.hidden = !p.hidden; if (!p.hidden) { updateInsight(state.selectedParts); focusPanel('insightpanel'); } syncPressed(); }
// (the inferred schema follows the document: inferred again while its panel
// is open -- an edit's after a pause -- else emptied, so Download schema asks
// the worker for this document's)
let schemaTimer = 0, schemaSeq = 0;
const SCHEMA_PH = $('schematext').placeholder;
function schemaFollows(fromEdit) {
  clearTimeout(schemaTimer); schemaSeq++;
  $('schematext').value = ''; $('schematext').placeholder = SCHEMA_PH; // (the last document's "too large" not said of this one)
  if ($('schemapanel').hidden || !state.rootDesc) return;
  schemaTimer = setTimeout(() => { if (!$('schemapanel').hidden) inferSchema(false); }, fromEdit ? 400 : 0);
}
async function toggleSchema() {
  const p = $('schemapanel'); p.hidden = !p.hidden;
  await inferSchema(true);
  if (!p.hidden) focusPanel('schemapanel');
  syncPressed();
}
async function inferSchema(asked) {
  const p = $('schemapanel');
  // (a recovered tree's schema is a guess -- a key "]" made up, members lost)
  if (!p.hidden && state.rootDesc && state.hasError && !yamlValuesOnly()) { $('schematext').value = ''; $('schematext').placeholder = 'fix the syntax errors before inferring a schema'; if (asked) tell('fix the syntax errors before inferring a schema'); } /* (the box blank, nothing said, as the panel stood open) */
  else if (!p.hidden && state.rootDesc) { $('schematext').placeholder = ''; const gen = loadGen, seq = schemaSeq; try { const r = await work('inferring the schema…', 'schema', { parts: [] }, { quiet: !asked }); if (gen === loadGen && state.hasError && !yamlValuesOnly()) { inferSchema(asked); return; } /* (asked while it loaded: a guess's schema, with YAML's words) */ if (asked && state.hasError && gen === loadGen) tell(YAML_GUESS.slice(1, -1)); /* (a .inf: described as the null it is read as) */ /* (after a pause in typing: not said -- the bar is off while typing) */ if (gen === loadGen && seq === schemaSeq) { $('schematext').value = r.text; $('schematext').placeholder = SCHEMA_PH; } } catch (err) { if (gen === loadGen && seq === schemaSeq) { $('schematext').value = ''; $('schematext').placeholder = err.message; } tell(err.message); } } // (said in the box too: the toast went) // (refused: the last document's schema stayed in the box; an edit since: its own is coming)
  else if (!p.hidden) { $('schematext').value = ''; $('schematext').placeholder = loading ? '' : $('viewer').hidden ? 'no schema — no document open' : state.len ? 'no schema — the document holds no value: see the problems listed' : 'no schema — the document is empty'; } // (blank, nothing said)
}
async function downloadSchema() {
  await flushEdits(); // (an edit typed just before: its schema, not the one before it)
  // (the box empty -- the schema too large to show: the whole of it, from the
  // worker, not an empty file)
  let text = $('schematext').value;
  if (!text && loading) { tell(WAIT_LOAD); return; } // (the worker's next answer is of the document being opened)
  if (!text && state.rootDesc && (!state.hasError || yamlValuesOnly())) { const gen = loadGen; /* (a YAML .inf: a schema shown, "no schema to download") */ try { text = (await work('inferring the schema…', 'schema', { parts: [], whole: true })).text; } catch (err) { if (gen === loadGen) tell(err.message); return; } if (gen !== loadGen) return; } // (another document since: not its schema)
  if (!text) { tell(state.rootDesc && state.hasError && !yamlValuesOnly() ? 'fix the syntax errors before downloading a schema' : 'no schema to download'); return; } // (an edit that broke it: why said)
  saveAs(text, 'application/schema+json', docBase() + '.schema.json'); // (named for its document, as a CSV export is; said, as the others are -- it was silent)
}
let validateSeq = 0;
let validateEs = null; // (editSeq as the validation is asked -- after its flushEdits: a typed edit it applies is in what it checks)
let editSeq = 0; // (edits applied: a validation answered after one is of the text before it)
// (one at a time: a second click's validation waited in the worker behind
// the first, and the page's 2-minute clock, started at the click, ran out
// first -- "worker timeout", not the validator's own words)
let validateBusy = false;
// (a click with the schema edited since: run again with it once this one
// ends -- refused, the old schema's verdict stood beside the new schema)
let validateAgain = false, validatedSchema = null;
async function doValidate() {
  if (validateBusy) {
    if ($('validatetext').value.trim() !== validatedSchema) { validateAgain = true; tell('validating — the edited schema is checked when this ends'); }
    else tell($('validateerrors').querySelector('.validate-stop') ? 'validating — Stop, or Esc, ends it' : 'validating — wait for it, or open another document to stop it');
    return;
  }
  validateBusy = true;
  const gen = loadGen;
  try {
    do { validateAgain = false; validatedSchema = $('validatetext').value.trim(); await validateOnce(); } while (validateAgain && gen === loadGen);
  } finally { validateBusy = false; validateAgain = false; }
}
async function validateOnce() {
  // (an edit while it ran -- apart, the queue no longer waits for it: its list came after the edit, unmarked -- marked as the edit marks one already there)
  const gen = loadGen; validateEs = null; await validateRun();
  const box = $('validateerrors');
  if (validateEs !== null && editSeq !== validateEs && gen === loadGen && box.children.length && !box.querySelector('.stale:not(.schemastale)')) { const words = 'the document changed since — validate it again'; const li = fineLi(words); li.classList.add('stale'); box.prepend(li); announce(words); }
  // (the schema typed into as it ran: its result is of the schema before -- the box's own listener found the list still empty)
  schemaStale();
}
async function validateRun() {
  const box = $('validateerrors'); box.replaceChildren(); listRole(box);
  const seq = ++validateSeq; // (clicked twice: the list once, the last one's)
  const schemaText = $('validatetext').value.trim();
  if (!schemaText) { tell('paste a JSON Schema to validate against'); return; }
  if (!haveDoc()) return;
  const gen = loadGen, doc0 = shownDoc(), over = () => { if (gen !== loadGen && seq === validateSeq) runDropped(box, doc0, () => seq === validateSeq, 'the check was dropped: a document was being opened while it ran — Validate again'); };
  await flushEdits(); // the worker validates its copy: give it the last keystrokes
  validateEs = editSeq; // (after it: the keystrokes it gave are in what is checked)
  // (a verdict on a document with syntax errors is on the tree recovered from
  // it -- a guess: "{"a": , "b": 1}" said "$.a must be integer", as Schema says)
  if (state.hasError && !yamlValuesOnly()) { const li = document.createElement('li'); li.className = 'lint-error'; li.setAttribute('role', 'alert'); li.textContent = 'fix the syntax errors before validating — the tree is a guess at what was meant'; box.append(li); return; } // (in the list, where its verdict goes: a passing message went unseen)
  let r;
  // (a Stop while it runs: a pattern that backtracks held it 30 s, nothing to end it but a new document)
  // (in an item of the list -- a button in a <ul> is no list's; offered only once
  // the worker says it runs apart: in place nothing reads the Stop till it is done)
  const stopLi = document.createElement('li'); stopLi.className = 'validate-stop-item';
  const stop = document.createElement('button'); stop.type = 'button'; stop.textContent = 'Stop'; stop.className = 'validate-stop'; stopLi.append(stop);
  let canStop = false, late = false;
  const offer = () => { if (canStop && late && gen === loadGen && seq === validateSeq && !stopLi.isConnected) { box.append(stopLi); announce('still validating — Stop is in the list', { key: 'validate' }); } }; // (shown only: a reader heard nothing of it)
  const halt = () => worker.postMessage({ cmd: 'abortValidate', why: 'validation stopped' });
  // (its panel closed -- Escape, ×, the toolbar's button: stopped, as a jq run is with its panel. A schema of
  // 5,000 "$ref"s compiled on for 3-16 s, its Stop in the closed panel)
  // (New, or another document: its own load ends the run, nothing said of it there)
  const shut = () => { if (!canStop || !$('schemapanel').hidden || gen !== loadGen) return; closed.disconnect(); validateAgain = false; halt(); tell('validation stopped'); };
  const closed = new MutationObserver(shut); closed.observe($('schemapanel'), { attributes: true, attributeFilter: ['hidden'] });
  onStoppable = () => { canStop = true; offer(); shut(); };
  stop.addEventListener('click', halt);
  const stopT = setTimeout(() => { late = true; offer(); }, 400);
  try { r = await work('validating…', 'validate', { schemaText, notifyStop: true }).finally(() => closed.disconnect()); if (gen !== loadGen || seq !== validateSeq) { over(); return; } } // (New or another document since: not its answer)
  catch (err) { if (gen !== loadGen || seq !== validateSeq) { over(); return; } const li = document.createElement('li'); li.className = 'lint-error'; li.setAttribute('role', 'alert'); li.textContent = err.message; box.append(li); markInvalid($('validatetext'), li); return; } /* (its alert says it: announced too, it was heard twice) */ // (announced: the live region still said the last run's "valid")
  finally { clearTimeout(stopT); onStoppable = null; const had = document.activeElement === stop; stopLi.remove(); if (had) $('validatebtn').focus(); } // (its focus not dropped to the page)
  // (asked while a document loaded, and that one has syntax errors: refused as above -- "✓ valid" was said of a guess)
  if (state.hasError && !yamlValuesOnly()) { const li = document.createElement('li'); li.className = 'lint-error'; li.setAttribute('role', 'alert'); li.textContent = 'fix the syntax errors before validating — the tree is a guess at what was meant'; box.append(li); return; }
  // (what the validator does not check, said beside its verdict)
  const notes = () => {
    if (r.capped) box.append(fineLi('past 100,000 errors, the others are counted, not kept — all of them would not fit in memory'));
    if (r.inexact) box.append(fineLi('a number here is past what a double holds — more digits (1.0000000000000001 is read as 1) or past its range (1e400 is read as Infinity): type, maximum, minimum, multipleOf, const, enum and uniqueItems on it are checked on the double, and may be wrong'));
    if (r.formats) box.append(fineLi('"format" is not checked — draft 2020-12 makes it an annotation'));
    if (r.nullable) box.append(fineLi('"nullable" is OpenAPI 3.0\'s word, not one of draft 2020-12: it is not read, and null fails there — to allow it, write "type": ["string", "null"], or "anyOf": [{"$ref": "…"}, {"type": "null"}]'));
    if (r.unknown && r.unknown.length) box.append(fineLi(`not keywords of draft 2020-12, so not checked: ${r.unknown.map((k) => JSON.stringify(k)).join(', ')}${r.unknownMore ? ` and ${r.unknownMore.toLocaleString('en-US')} more` : ''} — a misspelling?`));
    if (r.proto) box.append(fineLi('a schema property named "__proto__" is not checked by this validator'));
    if (r.dyn) box.append(fineLi('"$dynamicRef" is read by this validator only in part: a verdict that rests on it may be wrong'));
    if (state.hasError) box.append(fineLi(YAML_GUESS)); // (a .inf validated as its null)
    else if (r.repeated) box.append(fineLi('a repeated key is checked by its last value only, as JSON.parse reads it — the earlier ones are not checked'));
  };
  // (keyed: two runs close together said as one -- "1 error — valid"; the verdict scrolled into sight -- on a phone it was under the panel's edge)
  // (and with "$dynamicRef", or a number past a double's digits: "✓ valid" beside "may be wrong" --
  // {"n":9007199254740993} under maximum 9007199254740992 was ✓)
  if (r.valid && r.dyn) { box.append(fineLi('no errors found — not a verdict: it rests on "$dynamicRef", which this validator reads only in part')); notes(); announce('no errors found, not a verdict', { key: 'validate' }); box.firstElementChild.scrollIntoView({ block: 'nearest' }); return; }
  // (a number past a double's digits: ✓, said on its line -- not a verdict, a 19-digit id
  // anywhere took the ✓ from a schema whose number checks never reached it)
  // (no ✓ either: 9007199254740993 under maximum 9007199254740992 is not valid, and was ✓ -- which number a
  // check reached is not known here; said as what it is)
  if (r.valid) { const v = r.inexact ? 'valid as its numbers read as doubles — a number here is past what a double holds, see below' : '✓ valid against the schema'; box.append(fineLi(v)); notes(); announce(r.inexact ? 'valid as its numbers read as doubles, which may be wrong' : 'valid against the schema', { key: 'validate' }); box.firstElementChild.scrollIntoView({ block: 'nearest' }); return; }
  // (no verdict: even its first error past the cap -- said as such, not as invalid)
  if (r.unchecked) { const li = document.createElement('li'); li.className = 'lint-error'; li.setAttribute('role', 'alert'); li.textContent = 'not checked: the validator counted over 2,000,000 errors — some may be of branches it tried, which a match drops — and stopped there, with no verdict'; box.append(li); announce(li.textContent); return; }
  box.append(fineLi(`${r.total.toLocaleString('en-US')} error${r.total === 1 ? '' : 's'}${r.total > r.errors.length ? (r.capped ? ` (${r.errors.length.toLocaleString('en-US')} listed: past 100,000 only the first of each kind at each place is kept)` : r.errors.length < 200 ? ` (${r.errors.length.toLocaleString('en-US')} listed — the others repeat a place and message)` : ` (the first ${r.errors.length} shown)`) : ''}`)); announce(box.lastChild.textContent, { key: 'validate' }); /* (a repeat not listed again: "65,536 errors (the first 1 shown)" read as one of many found) */ box.lastChild.scrollIntoView({ block: 'nearest' });
  for (const e of r.errors) {
    const li = document.createElement('li'); li.className = 'lint-error';
    li.textContent = `${jsonPath(e.parts)} ${shownText(e.message)}`;
    li.title = 'Show in the document';
    actionable(li, () => { if (box.querySelector('.stale:not(.schemastale)')) { tell('the document changed since — validate it again'); return; } if (box.querySelector('.schemastale')) { tell('the schema changed since — validate it again'); return; } showFrom('schemapanel', e.parts); }, 'option'); // (by keyboard too) (stale: its path another value since -- $[1].id now held 1, selected unsaid)
    box.append(li);
  }
  rovingRows([...box.querySelectorAll('li[role="option"]')]); listRole(box); // (one Tab stop, the arrows within: 200 errors were 200 Tabs)
  notes();
}
async function doCSV() {
  if (!haveDoc()) return;
  await flushEdits(); // (the worker writes its copy)
  if (noValue()) return;
  if (state.hasError && !yamlValuesOnly()) { tell(fixBefore('exporting')); return; } // (a recovered tree: keys made up, members lost; a YAML .inf read as the table and jq read it: said)
  // (named at the press: New while a large one was written, and it was saved as "document.csv")
  // (the name saved and the name said: data.csv.json saved data.csv, said data.csv.csv; data..json.json no "data..csv")
  const csvName = (docBase().replace(/\.(?:json|ya?ml|csv)$/i, '').replace(/[.\s]+$/, '') || 'document') + '.csv';
  // (at: the array written -- the selection's; [{"id":1,"tags":["x"]}] with the caret in "x" saved the one tag, "saved as data.csv" all that was said)
  let r, at = [];
  try { at = state.tableView ? tableArr(state.selectedParts || []) : nearestArray(state.selectedParts); r = await work('writing CSV…', 'csv', { parts: at }); } catch (err) { tell(err.message); return; }
  // ([{}, {}]: no column -- blank lines, read back as no rows)
  if (/^\n*$/.test(r.text)) { tell('nothing to export as CSV: the rows have no members'); return; }
  if (/^[^\n]*\n?$/.test(r.text)) { tell('nothing to export as CSV: the array is empty'); return; } // (a header alone: [] gave a file of "value")
  // (a BOM: Excel reads UTF-8 without one as its own code page -- Ünïcödé as
  // mojibake; and "ID" first read as SYLK. json.place drops it on import)
  const defusedNote = r.defused ? `saved as ${csvName} — ${r.defused.toLocaleString('en-US')} cell${r.defused === 1 ? '' : 's'} starting with = + - @, a tab or a carriage return ${r.defused === 1 ? 'has' : 'have'} a ' put first, so a spreadsheet does not run ${r.defused === 1 ? 'it' : 'them'} as a formula` : undefined;
  // (a repeated key -- a warning, no error -- said as YAML's export says it: {"a":1,"a":2} wrote a=2, unsaid)
  const dupNote = !state.hasError && r.dups ? `${defusedNote || `saved as ${csvName}`} — ${r.dups === 1 ? 'a row repeats a key' : `${r.dups.toLocaleString('en-US')} rows repeat keys`}: its column has the key’s last member, as JSON reads it; the earlier ones are left out` : null;
  const csvNote = state.hasError ? `${defusedNote || `saved as ${csvName}`} (a value JSON cannot hold — .inf, .nan, an alias to no anchor — is an empty cell, a repeated key its last value)` : dupNote || defusedNote; // ("null" said; the cell is empty)
  // (what reads back otherwise, opened again: said with the rest)
  const back = [];
  if (r.shared) back.push(`${r.shared.toLocaleString('en-US')} item${r.shared === 1 ? '' : 's'} that ${r.shared === 1 ? 'is' : 'are'} no object written in the "value" column the objects have of their own — read back, ${r.shared === 1 ? 'it is an object' : 'they are objects'} with that key`);
  if (r.missing) back.push(`${r.missing.toLocaleString('en-US')} empty cell${r.missing === 1 ? '' : 's'} where a row has no value for the column, read back as null`);
  if (r.jsonText) back.push(`${r.jsonText.toLocaleString('en-US')} string${r.jsonText === 1 ? '' : 's'} holding JSON text, read back as that value`);
  const csvNote1 = back.length ? `${csvNote || `saved as ${csvName}`} — opened again: ${back.join('; ')}` : csvNote;
  // (007, 9007199254740993: as written in the file, another number once a spreadsheet opened it, unsaid)
  const csvNote2 = r.sheet ? `${csvNote1 || `saved as ${csvName}`} — a spreadsheet may change ${r.sheet.toLocaleString('en-US')} cell${r.sheet === 1 ? '' : 's'} (007 to 7, digits past the 15th to 0, 3/4 to a date, 12E3 to 12000): import ${r.sheet === 1 ? 'its column' : 'their columns'} as text to keep ${r.sheet === 1 ? 'it' : 'them'}` : csvNote1;
  const csvNote3 = at.length ? `saved as ${csvName} — only the array ${cutLabel(jsonPath(at), 80)}, where the selection is${(csvNote2 || '').slice(`saved as ${csvName}`.length)}` : csvNote2;
  // (an object whose rows are in a list of it, {"contacts": [{…}, …]}: one row, the list in one cell, "saved as contacts.csv" all that was said)
  const inCell = !at.length && state.rootDesc && state.rootDesc.type === 'object' && listInRow(r.text);
  const csvNote4 = inCell ? `saved as ${csvName} — one row, each list in it in a single cell; for a list’s items as rows, select the list, then Export CSV${(csvNote3 || '').slice(`saved as ${csvName}`.length)}` : csvNote3;
  saveAs('\uFEFF' + r.text, 'text/csv;charset=utf-8', csvName, csvNote4, 8000); /* (data.csv.json: data.csv, not data.csv.csv) */ // (one message: two tells at once were said joined, "saved as x.csv — saved as x.csv — 6 cells…")
}

// -- M3 workbench: edit / repair / transform / diff / graph / shelf ---------
// (the editor's own first; past its history, a document a jq Replace or a
// read-only Repair replaced)
// (the button's Undo said to a screen reader: the text came back, nothing read -- "saved as …" left the last word)
function doUndo() { if (code && code.undo) { if (code.undo()) announce('undone'); else if (!undoPast()) undoEnd(); } else undoRepair(); }
// (nothing older in the editor's history, and no Repair to put back: said when the text is not the one opened -- the
// editor keeps 100 steps; past them Undo did nothing, unsaid, the original out of reach)
const undoPast = () => (preRepair ? (undoRepair(), true) : false);
function undoEnd() { const t = currentText(); const say = (m) => { if ($('tell').hidden || $('tell').textContent !== m) tell(m); }; /* (once while shown: Ctrl+Z held said it 15 times) */ if (state.orig != null && t != null && t !== state.orig && !sameButCR(t, state.orig)) say('nothing older to undo — the editor’s history starts at its last Edit, Back or reload, and keeps 100 steps; the document as opened is past it (open the file again for it)'); else say('nothing to undo'); return true; } /* (Done then Edit, Back: a new editor -- "100 steps" alone blamed the cap for one edit) (nothing changed: the button did nothing, unsaid) */
// The editor could not take a text in (out of memory, splitting it): the
// page keeps the whole text -- Download and Copy read it -- and says so; it
// was a rejection in the console only
// (until the next text goes in: Undo said "still going in" for good after it)
let editorBroke = false;
function editorFailed(err) { editorBroke = true; tell(`the editor could not take the text in (${err && err.message ? err.message : err}) — Download and Copy still have all of it; reload the page to edit again`, 12000); }
// (while the text goes in: said, and nothing else -- a Repair's "Redo cannot bring back" note was dropped)
function doRedo() { if (code && code.isFilling && code.isFilling()) { code.redo(); return; } if (code && code.redo && code.redo()) { repairUndone = false; announce('redone'); return; } if (repairUndone) { repairUndone = false; tell('Redo cannot bring back a Repair or Replace that was undone — run it again'); } else if ($('tell').hidden || $('tell').textContent !== 'nothing to redo') tell('nothing to redo'); } /* (once while shown, as undoEnd: Ctrl+Y held said it 7 times) */ // (the button pressed with nothing undone: it did nothing, unsaid)
// (read-only, a repair's original is kept: Ctrl+Z puts it back -- a repair
// can guess wrong, and the read-only view has no undo of its own)
let preRepair = null;
// (jsonlAs, jsonlFrom: the JSON Lines file it was read from -- its Undo downloaded an array)
const docBefore = () => ({ text: asLoaded(currentText()), bom: state.bom, name: state.name, nameUrl: state.nameUrl, kind: state.kind, keptIn, jsonlAs: state.jsonlAs, jsonlFrom: state.jsonlFrom, seq: state.orig != null && (currentText() === state.orig || sameButCR(currentText(), state.orig)) ? origSeq : undefined }); // (seq: the text as it came, its number -- given back by the Undo)
// (and the Undo button with it: read-only, a phone had "Ctrl+Z puts the original back" and no Undo to tap)
function setPre(v) { preRepair = v; syncEditButtons(); }
// (a JSON Lines document's lines kept as their text, given to Repair as they
// came -- the comma after it at its end: as strings the repairer could not
// see into them, and made a fifth element of 4)
function linesForRepair(t) {
  const ls = spareCommas(t).split('\n');
  let prev = -1, prevOpen = false;
  for (let i = 0; i < ls.length; i++) {
    if (!ls[i].trim()) continue;
    let line = ls[i], lead = '';
    // (the last line cut off, a log still being written: the text ends where it does, without the "]" the page put after
    // it -- a line cut in a key took it in, "Colon expected at line 401", and nothing was repaired)
    if (prevOpen && line.trim() === ']' && !ls.slice(i + 1).some((l) => l.trim())) { while (i > 0 && !ls[i - 1].trim()) i--; return ls.slice(0, i).join('\n').replace(/\r$/, ''); } // (nor the empty lines and the CR after it: they went into the string cut)
    // (the separator back at the end of the line before, before its CR -- not
    // after a backslash there, which made it a character of the string: "x,"
    // saved as "repaired"; and not a second one after its own comma: ",,"
    // failed the repair)
    if (prevOpen && line.startsWith(',')) {
      line = line.slice(1);
      if (/(?:^|[^\\])(?:\\\\)*\\\r?$/.test(ls[prev])) lead = ',';
      else if (!/,[ \t]*\r?$/.test(ls[prev])) ls[prev] = ls[prev].replace(/(\r?)$/, ',$1');
    }
    const head = prev < 0 ? (/^\s*\[/.exec(line) || [''])[0] : '';
    const body = line.slice(head.length);
    prevOpen = isOpenLine(body) && decodes(body);
    ls[i] = lead + (prevOpen ? head + JSON.parse(body + '"') : line);
    prev = i;
  }
  return ls.join('\n');
}
// A document read as YAML, with problems, that is JSON with something around it (a file, or a paste whose JSON has a
// problem of its own): repaired as that -- only where something was taken off, else refused as before. Loaded as a jq
// Replace is, the kind changing with it; its Undo puts the YAML back
async function repairYaml(gen) {
  const no = () => tell('Repair is for JSON documents' + (state.errorsTotal ? ' — YAML problems are listed in Problems' : ''));
  if (!state.hasError || yamlValuesOnly()) { no(); return; }
  const t0 = currentText();
  let rep;
  try { rep = await repairText(t0, gen, false, true); } catch (err) { if (gen !== loadGen) return; if (err.message === 'stopped') tell('repair stopped — the document is as it was'); else if (/^this is /.test(err.message)) tell('repair failed: ' + err.message); /* (another program's print, named with its way to JSON) */ else no(); return; }
  if (gen !== loadGen) return;
  await flushEdits();
  if (gen !== loadGen) return;
  if (currentText() !== t0) { tell('the text changed while repairing; repair again'); return; }
  const before = { ...docBefore(), ...(preRepair && preRepair.orig !== undefined ? { orig: preRepair.orig, origSeq: preRepair.origSeq } : { orig: state.orig, origSeq }) };
  // (a stop pressed as the repairer's answer came, while the worker reads it: not taken, as in doRepair -- the worker is given the YAML back)
  let stopped = false; const stop = () => { stopped = true; }; repairStop = stop;
  const load = loadText(rep.text, { stopped: () => stopped, name: state.name == null ? undefined : state.nameUrl ? docBase() + '.json' /* (an address: its last part, as Download names it) */ : String(state.name).replace(/\.ya?ml$/i, '.json'), nameUrl: null }), mine = loadGen;
  let ok; try { ok = await load; } finally { if (repairStop === stop) { repairStop = null; hideTell(REPAIRING); } }
  if (!ok) {
    if (!stopped || mine !== loadGen) return;
    if (code.isEditor) code.takeChanges();
    const whole = currentText();
    try { const r = await reparse(whole, 'yaml'); if (mine !== loadGen) return; const ro = !code.isEditor; if (!ro || state.text === whole) applyParsed(r, ro ? whole : null, { fromEdit: true, keepTree: true, len: whole.length, sameText: whole === t0 }); } catch (err) { tell(err.message); return; }
    tell('repair stopped — the document is as it was');
    return;
  }
  keptIn = new Kept(); setPre(before); preRepair.after = currentText();
  // (all it did, as doRepair says it: "Here it is:⏎{"a": NaN}" said the words left out, not that NaN became a text)
  const note = rep.note || {}, more = [(rep.cutOff || note.cut) && 'the text ended early: what was open is closed — check the end', ...Object.keys(REPAIR_SAID).map((k) => (note[k] || (k === 'comments' && rep.hashes)) && REPAIR_SAID[k])].filter(Boolean);
  // (and what was put right before the repairer: 0x1F became 31, (1, 2) a list, unsaid)
  if (rep.escapes) more.push('backslashes before characters JSON does not escape kept as text'); if (rep.hex) more.push('hex numbers (0x…) written in decimal'); if (rep.tuples) more.push('Python tuples (…) became arrays');
  tell(`${state.hasError ? 'repaired in part — problems remain, listed in Problems' : 'repaired'}, as JSON, not YAML — ${UNDO} puts the original back; ${[...rep.did, ...more].join('; ')}`, 12000);
}
async function doRepair() {
  if (!haveDoc()) return;
  // (pressed again: stopped, as Esc does -- a phone has no Esc. Not by a double press)
  if (repairStop && repairStop === secondStop) repairStop(); // (Diff's, of the second document: this one is asked for now -- the press only stopped that)
  if (repairStop) { if (performance.now() - repairFrom > 600) repairStop(); else tell(REPAIRING, 120000); return; }
  const gen = loadGen;
  await flushEdits(); // the worker repairs its copy: give it the last keystrokes
  if (loading) { tell(WAIT_LOAD); return; } // (as Format: the text read here is the old document's, its repair parsed behind the new one -- and put over it, under its name)
  if (state.kind === 'yaml') { await repairYaml(gen); return; }
  // (valid JSON: nothing to repair -- "repaired" was said for a no-op)
  if (!state.hasError) { tell(state.errorsTotal ? 'nothing to repair — the JSON parses; the problems listed are warnings' : 'nothing to repair — the document is valid'); return; }
  // (values JSON has not, turned into others by the repair: said)
  const orig0 = currentText();
  // (a large table under a .json name: the repairer copies all it has written at each row -- 400 KB 6 s, 10 MB given up after
  // 2 minutes -- and what it makes is one flat list of the cells, no rows. The page's own CSV reader takes 10 MB in seconds)
  // (not a list's inside, tuples or an object's inside, repaired in 1 to 3 s: valuesByLine)
  if (state.jsonlAs == null && orig0.length > BIG_PASTE && !valuesByLine(orig0) && (looksLikeCsv(orig0) || looksLikeCsvLoosely(orig0))) { tell('not repaired: this reads like a table (CSV), and one this large does not get through Repair — save it as a .csv file and open that to read it as rows', 12000); return; }
  const sent0 = editsSent, done0 = doneTyped, inEditor = code.isEditor;
  let res, rep;
  if (repairStop) return; // (two presses at once: the first's runs)
  const sentOrig = state.jsonlAs == null;
  try {
    // (JSON Lines: each broken line on its own, js/repair-lines.js -- as one text, a line cut in a key kept every other from
    // being mended; its values no longer one a line: the text whole, as before)
    rep = await repairText(sentOrig ? orig0 : spareCommas(orig0), gen, !sentOrig);
    if (rep.notLines) { if (gen !== loadGen) return; rep = await repairText(linesForRepair(orig0), gen); }
  } catch (err) {
    // (blanks or comments alone: the library's "Unexpected end of json string at line 2, column 2")
    if (gen === loadGen && /^Unexpected end of json string/.test(err.message) && !state.rootDesc) { tell('repair failed: no value was found in the document — see the problems listed'); return; }
    // (the repairer slows with size squared: "worker timeout" said nothing of why)
    if (gen !== loadGen) return;
    // (the library's own words, "Object key expected": what to do unsaid, and its place often past the fault, which Problems names)
    { const m = /^[^—]* at (line \d+, column \d+)$/.exec(err.message); if (m) { tell(`repair failed: it could not read on at ${m[1]} — see the problems listed`); return; } }
    tell(err.message === 'timeout' ? 'repair did not finish in 2 minutes — it slows sharply with size (about 10 s for 1 MB with many problems): repair a smaller part' : err.message === 'stopped' ? 'repair stopped — the document is as it was' : /^the repairer/.test(err.message) ? err.message : 'repair failed: ' + err.message);
    return;
  }
  if (gen !== loadGen) return; // (New, or another document, since: not this one's)
  // (the page's ] on a line of its own again: Download lost the file's last line end)
  if (!sentOrig && state.jsonlFrom.endNl && /^\s*\[/.test(rep.text) && /[^\n]\]$/.test(rep.text)) rep.text = rep.text.slice(0, -1) + (rep.text.includes('\r\n') ? '\r\n]' : '\n]');
  // (the worker holds the repaired text only now, taken: a repair given up
  // finished later and swapped it for the one shown)
  // (an empty element: pointed at, not repaired -- jsonrepair made [1,2,3,,4] [[1,2,3],4])
  // (a stop pressed as the repairer's answer came, while the worker reads it: Esc did nothing, the menu's Repair began a second
  // run, and the text came out repaired -- the worker is given the page's own text back, as after typing)
  let stopped = false; const stop = () => { stopped = true; }; repairStop = stop;
  try { res = await work('repairing…', 'parse', { text: rep.text, yaml: false }); } catch (err) { tell('repair failed: ' + err.message); return; } finally { if (repairStop === stop) { repairStop = null; hideTell(REPAIRING); /* (said again by a second press: it stood 2 minutes over a file opened meanwhile) */ } }
  if (gen !== loadGen) return;
  if (stopped || (code.isEditor && !code.isFilling() && code.hasChanges()) || editsSent !== sent0 || doneTyped !== done0) {
    // (typed while it repaired -- still in the editor, or sent behind it: the repair is of the text before, and the
    // typing was dropped. The worker holds the repaired text: given the
    // editor's back, whole, and the repair asked again)
    // (or Done pressed after it: read-only, the typing in the text held -- the repair went over it, no Undo)
    if (code.isEditor) code.takeChanges();
    const whole = currentText();
    try { const r = await reparse(whole); if (gen !== loadGen) return; const ro = !code.isEditor; if (!ro || state.text === whole) applyParsed(r, ro ? whole : null, { fromEdit: true, keepTree: true, len: whole.length, sameText: whole === orig0 }); } catch (err) { tell(err.message); } // (stopped, nothing typed: no list marked stale)
    tell(stopped ? 'repair stopped — the document is as it was' : 'the text changed while repairing; repair again');
    return;
  }
  const before = code.isEditor ? null : docBefore(); // (its line ends as it came) (as it is now: Done pressed meanwhile, the editor's Undo is gone)
  const whole = code.isEditor && rep.emptyAt == null && nodeWhole();
  // (awaited: a text with \r into an editor opened meanwhile is read again first -- "in part" was said of the errors before)
  if (!(await applyParsed(res, rep.text, { keepTree: true, undoable: true, keepCrlf: inEditor && !code.isEditor, caret: code.isEditor && 'repair', parts: state.selectedPath !== null && rep.emptyAt == null ? state.selectedParts : null }))) return; // (the parse's reply has no text: the repairer's) (an empty element (,,) put the items before it in an array of their own: the same path, another value -- $ then) (the selection kept, as Format keeps it: it went to $)
  if (code.isEditor) { if (whole && state.selectedParts.length) pickWhole(); else if (!whole) onCaret(); } // (the tree follows the caret, as after a Format: the node selected again moved the caret, or took the whole value for the next key to replace)
  // (the oldest kept, as Format's: a second Repair, the first one in part, made its Undo the half-repaired text)
  const second = before && preRepair;
  if (before) { if (!preRepair) setPre(before); preRepair.after = currentText(); }
  if (rep.lines) { tell(linesSaid(rep.lines, second ? ` — ${UNDO} puts back the document as it was before the first change` : before ? ` — ${UNDO} puts the original back` : ''), 15000); return; }
  // (said by the text before and after: limits.js repairNote)
  const bare = sentOrig && rep.note && rep.text === currentText() ? rep.note : repairNote(orig0, currentText()); /* (the repairer's own reading when it read this text and its result is the one shown) */ // (walks, not replaces -- that overflowed on a 10 M string)
  // (an empty element: said where, after -- the repairer may have read it as a new array, [1,2,3,,4] as [[1,2,3],4])
  if (rep.cutOff) bare.cut = true;
  let emptyNote = '';
  if (rep.emptyAt != null) { const b0 = orig0.slice(0, rep.emptyAt); emptyNote = `; check the empty element (,,) that was at line ${b0.split('\n').length}, column ${rep.emptyAt - b0.lastIndexOf('\n')}: the repairer may read it as a new array`; }
  const made = [rep.guard && "the )]}' before it left out", bare.cut && 'the text ended early: what was open is closed — check the end', (bare.comments || rep.hashes) && 'comments taken out', rep.escapes && `${rep.escapes === 1 ? 'a backslash' : `${rep.escapes.toLocaleString('en-US')} backslashes`} before a character JSON does not escape kept as text, \\q as \\\\q`, rep.docs > 1 && `${rep.docs.toLocaleString('en-US')} documents side by side became one array`, rep.hex && `${rep.hex === 1 ? 'a hex number' : `${rep.hex.toLocaleString('en-US')} hex numbers`} (0x…) written in decimal`, bare.mongo && 'MongoDB types (ObjectId(…), ISODate(…), NumberLong(…)) became plain strings and numbers', bare.nan && 'NaN and Infinity became strings', bare.badNums && `${bare.badNums === 1 ? 'a number' : `${bare.badNums.toLocaleString('en-US')} numbers`} JSON does not allow written as the repairer read ${bare.badNums === 1 ? 'it' : 'them'} (01234 as the text "01234", a lone - as -0, 2e as 2e0) — check ${bare.badNums === 1 ? 'it' : 'them'}`, rep.tuples && `${rep.tuples === 1 ? 'a Python tuple' : `${rep.tuples.toLocaleString('en-US')} Python tuples`} (…) became ${rep.tuples === 1 ? 'an array' : 'arrays'}`, rep.fence && 'the Markdown code fence (```) taken off', bare.jsonp && 'the function call around it (JSONP) taken off', bare.python && 'Python\'s True, False and None became true, false and null', bare.ellipsis && 'a "..." placeholder taken out', bare.undef && 'undefined became null', gapsSaid(bare, rep.did), rep.bom && `${rep.bom === 1 ? 'a byte order mark' : `${rep.bom.toLocaleString('en-US')} byte order marks`} (U+FEFF) inside the text taken out`].filter(Boolean).join(', ');
  // (a result that still has problems -- a JSON5 line continuation became a raw line break -- is no "repaired")
  if (rep.did) emptyNote = `; ${rep.did.join('; ')}${emptyNote}`; // (what near-json.js and json-wraps.js put right or left out)
  // (prose, XML: put in quotes and said "repaired" alone -- no JSON was in it)
  if (state.rootDesc && /^(?:string|array)$/.test(state.rootDesc.type) && !/[[{]/.test(orig0) && /^\s*[^\s"'`“‘\d/#-]/.test(orig0)) emptyNote = `; no object or array was in the text — it became ${state.rootDesc.type === 'string' ? 'one JSON string' : 'an array of its parts'}${emptyNote}`;
  const left = state.hasError && !yamlValuesOnly();
  // (nothing changed -- a nesting past the limit: "repaired in part" was said, and an Undo offered, of the same text)
  if (left && !made && !emptyNote && (currentText() === orig0 || sameButCR(currentText(), orig0))) { if (before && !second) setPre(null); tell('not repaired — Repair cannot mend the problems listed; the document is as it was', 10000); return; }
  tell((left ? 'repaired in part — problems remain, listed in Problems' : 'repaired') + (second ? ` — ${UNDO} puts back the document as it was before the first change` : before ? ` — ${UNDO} puts the original back` : '') + (made ? ` (${made})` : '') + emptyNote, emptyNote || left ? 12000 : undefined);
}
// Repair runs in its own worker (js/repair-worker.js), ended on Esc, after
// 2 minutes, or by another document: the document's worker stays free
// (one worker, kept between runs -- a new one per run fetched its script
// again, and a hung server held each Repair 2 minutes, said as the
// document's size; it says when it has loaded, so a load that never came is
// said as that)
// (one run at a time, each message by its run's id: a second click's run
// took the worker's onmessage, the first's timer then ended the worker under
// a later repair. Esc in the capture phase -- CodeMirror took it to clear a
// selection -- after an open menu, Help, the editor's find bar and an IME
// have had theirs)
let repairStop = null, repairW = null, repairId = 0, repairFrom = 0;
const REPAIRING = 'repairing… (Esc, or Repair again, stops it)';
function repairEsc(e) {
  if (e.key !== 'Escape' || !repairStop || e.isComposing) return;
  // (a menu's Escape first: ours are groups -- open while a .menu-panel shows -- and the site switcher's only with the focus in it, as escMenu reads it)
  const sw = document.querySelector('[role="menu"]:not([hidden])'), t = e.target instanceof Element ? e.target : null;
  if ([...document.querySelectorAll('.menu-panel:not([hidden])')].some((p) => !p.closest('.morepanel')) || (sw && t && (sw.contains(t) || (sw.parentElement && sw.parentElement.contains(t)))) || !$('helpbox').hidden || (t && t.closest('.cm-panel'))) return;
  e.preventDefault(); e.stopPropagation(); repairStop();
}
addEventListener('keydown', repairEsc, true);
function repairText(text, gen, lines = false, around = false) {
  return new Promise((resolve, reject) => {
    if (!repairW) checkVersion(true).catch(() => {});
    let w = repairW, unwait = () => {}, done = false; const id = ++repairId;
    const end = (err, v, keep) => {
      if (done) return; done = true; timer(); unwait(); clearInterval(watch); repairStop = null;
      if (w && !keep) { w.terminate(); if (repairW === w) repairW = null; }
      hideTell(REPAIRING);
      if (err) reject(new Error(err === 'timeout' && !w ? 'the repairer did not load — check the connection and try again' : err)); else resolve(v);
    };
    const timer = awakeLimit(() => end('timeout'), 120000);
    const watch = setInterval(() => { if (gen !== loadGen) end('stopped'); }, 250);
    repairStop = () => end('stopped'); repairFrom = performance.now();
    const noStart = () => end(navigator.onLine === false ? 'the repairer is not available offline — it was not kept from an earlier visit' : 'the repairer could not start');
    const run = () => {
    w.onmessage = (e) => { if (e.data.id !== id) return; if (e.data.error) end(e.data.error, null, true); else end(null, e.data, true); };
    w.onerror = (e) => { e.preventDefault(); noStart(); };
    w.postMessage({ id, text, lines, around });
    };
    tell(REPAIRING, 120000);
    if (w) run(); else unwait = lateWorker(new URL('./repair-worker.js', import.meta.url), 20000, (err, got) => { if (err) { if (err.message === 'no answer') end('timeout'); else noStart(); return; } w = repairW = got; run(); });
  });
}
const isTextControl = (el) => !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
function undoRepair() {
  const p = preRepair; setPre(null);
  if (p) preHeld = { p, doc: shownDoc() }; // (this Undo given up for a load that then fails: there to press again)
  // (the change undone is not kept for Back as unsaved -- it asked on leaving
  // after the Undo, and after New -- and the text back is as unsaved as it was)
  // (said: 30 MB put back in silence, the "formatted" message still up)
  if (p) navLoad = true; // (in this entry: an Undo is no new page -- it pushed one, Back then showed the change undone)
  // (the text as opened as it was before the Replace -- its Undo made the typed text it: "nothing to undo", the opened text past reach;
  // the one after the Replace kept instead said "past it" with the opened text back)
  const keep = p && p.orig !== undefined ? { orig: p.orig, seq: p.origSeq } : null;
  // (p.parts: a Replace's, the node selected in the document before it -- the result's own path is another value there: $[3] of a filtered list)
  if (p) Promise.resolve(loadText(p.text, { inPlace: true, name: p.name ?? undefined, nameUrl: p.nameUrl, yaml: p.kind === 'yaml', bom: p.bom, parts: p.parts ?? (state.selectedPath !== null ? state.selectedParts : undefined) })).then((ok) => { if (ok && keep) { state.orig = keep.orig; origSeq = keep.seq; } else if (ok && p.seq !== undefined) origSeq = p.seq; if (ok && p.jsonlFrom) { state.jsonlAs = p.jsonlAs; state.jsonlFrom = p.jsonlFrom; } if (ok) { repairUndone = true; keptIn = p.keptIn; tell('undone — the document as it was before'); } }); // (a YAML document back as YAML)
  return !!p;
}
function toggleTransform() { const p = $('transformpanel'); if (isCovered(p)) { focusPanel(p.id, true); return; } p.hidden = !p.hidden; if (!p.hidden) focusPanel('transformpanel'); else if (jqStop) jqStop(); syncPressed(); } // (closed: its jq run stopped, as Escape stops it -- its Stop was in the closed panel) // (as every panel: on touch the keyboard raised as it opened)
// (a query with a character not seen -- "$.s" and a U+200B: "0 matches", unsaid; a U+202E drew it
// reordered): named by code point and place, as a key's are
const QUERY_HIDDEN = hiddenRe('g');
function queryHiddenLi(q) {
  // (its place by character, in the box as typed: an emoji before it counted 2, the spaces before it trimmed)
  const at = []; for (const m of q.matchAll(QUERY_HIDDEN)) { if (at.length < 3) at.push(`U+${m[0].codePointAt(0).toString(16).toUpperCase().padStart(4, '0')} at ${[...q.slice(0, m.index)].length + 1}`); else { at.push('…'); break; } }
  return at.length ? fineLi(`the query holds a character not seen: ${at.join(', ')}`) : null;
}
// (an empty file open: "open a document first" was said over it)
const emptyOpen = () => !state.rootDesc && !state.len && !loading && !$('viewer').hidden;
async function runJsonPath() {
  const box = $('transformresults'); box.replaceChildren();
  box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'JSONPath results'); // (matches are options)
  const typed = $('jpathinput').value, expr = typed.trim(); // (the query as typed to the parser: its places counted in the box, as the note's)
  const my = ++transformSeq; // (a later run's results only: two quick runs appended both lists)
  if (jqStop) jqStop();
  if (emptyOpen()) { box.append(fineLi('the document is empty — nothing in it to query')); announce(box.lastChild.textContent); return; }
  if (!state.rootDesc && !loading) { box.append(fineLi(state.len ? 'nothing to query — the document open holds no value: see the problems listed' : 'open a document first — JSONPath queries the document shown')); announce(box.lastChild.textContent); return; } // (Enter did nothing, unsaid) // (comments only: "open a document first" was said of one open)
  if (!expr) { box.append(fineLi('type a JSONPath query first')); announce(box.lastChild.textContent); return; } // (Query and Enter: the last result gone, nothing said)
  await flushEdits(); // (the worker queries its copy)
  if (!state.rootDesc || my !== transformSeq) return;
  // (a broken document's tree is a guess: "$.b = null" was invented, a comment read as a key -- refused, as Diff does)
  if (state.hasError && !yamlValuesOnly() && !keptLinesOnly()) { box.append(errLi(queryGuess())); return; } /* (the alert says it: announced too, twice) */ // (YAML's problems -- a repeated key, a .inf -- leave a document read as the library read it: queried, said)
  const gen = loadGen, edit0 = searchEdit, doc0 = shownDoc(), over = () => { if (my === transformSeq) runDropped(box, doc0, () => my === transformSeq, 'the query was dropped: a document was being opened while it ran — run it again'); }; // (another document since -- New, a paste -- its answer dropped)
  let r; try { r = await work('querying…', 'jsonpath', { expr: typed }); } catch (err) { if (my === transformSeq && gen === loadGen) { const li = errLi(err.message); box.append(li); markInvalid($('jpathinput'), li); const h = queryHiddenLi(typed); if (h) box.append(h); } else if (gen !== loadGen) over(); return; } /* (an error at an unseen character: named too) */
  if (my !== transformSeq || gen !== loadGen) { over(); return; }
  if (state.hasError && !yamlValuesOnly() && !keptLinesOnly()) { box.replaceChildren(errLi(queryGuess())); return; } // (asked while a document loaded: that one's tree, a guess)
  if (edit0 === searchEdit) delete box.dataset.stale;
  box.replaceChildren();
  box.append(fineLi(r.more ? `more than ${r.total.toLocaleString('en-US')} matches (the first ${Math.min(200, r.total)} shown)` : `${r.total.toLocaleString('en-US')} match${r.total === 1 ? '' : 'es'}${r.total > 200 ? ' (the first 200 shown)' : ''}`));
  announce(box.lastChild.textContent);
  { const h = queryHiddenLi(typed); if (h) box.append(h); } // (the query that ran: the box may hold another by now)
  if (state.hasError && state.kind === 'yaml') box.append(fineLi(YAML_GUESS));
  // (as jq's result says it: {"a":1,"a":2} $.a gave the 2 alone, unsaid)
  if ((state.errors || []).some((e) => /^duplicate key/.test(e.message))) box.append(fineLi('the document repeats keys — a name selects the last member of its key'));
  if (!r.total && /^\s*\$(?:\.[A-Za-z_]|\[\s*['"])/.test(typed)) itemsHint(box, typed.trim().replace('$', '$[*]'));
  if (r.badRegex != null) box.append(fineLi(`match() or search() was given ${jsonShown(JSON.stringify(r.badRegex).length > 40 ? cutText(JSON.stringify(r.badRegex), 39) + '…' : JSON.stringify(r.badRegex))}, not a regular expression JSONPath reads (I-Regexp, RFC 9485): it matches nothing`)); // ("0 matches" alone for match(@.a, '('))
  // (nothing matched '^abc$': no anchors in I-Regexp, and unsaid)
  else if (!r.total && anchored(typed)) box.append(fineLi('^ and $ are ordinary characters in JSONPath\'s regular expressions (I-Regexp, RFC 9485): match() already asks for the whole string, search() for a part of it'));
  for (const m of r.matches.slice(0, 200)) {
    const li = document.createElement('li');
    { const s = cutLabel(m.path, 1000) + ' = ' + jsonShown(m.preview); if (RTL.test(s)) isoTokens(li, s); else li.textContent = s; } li.dir = 'ltr'; /* (isolated only with right-to-left letters in it: 1000 <bdi> doubled a list's time) */ /* (each string and word isolated: Hebrew keys and an Arabic value ran together, drawn right to left over the JSON's punctuation) */ // (worker: jsonpath.js previewJSON, a big integer as its digits; a path of 1 MiB keys froze the list)
    actionable(li, () => { if (box.dataset.stale || box.querySelector('.stale')) { tell('the document changed since — run it again'); return; } tree.select(m.parts || parsePath(m.path)); }); // (its path another value since: [{..},{..}] with one put in front)
    li.jpParts = m.parts || parsePath(m.path);
    box.append(li);
  }
  if (r.matches.length) jpathCopy(box, r);
}
// (what matched, out: jq's result had a Copy, JSONPath's none. One match as its value; several as a JSON array, each as
// written. Above the list, not in it -- a listbox holds options only -- and gone with its rows)
function jpathCopy(box, r) {
  const bar = document.createElement('div'), b = document.createElement('button'), gen = loadGen;
  bar.id = 'jpathcopy'; bar.className = 'transformrow'; b.textContent = 'Copy result'; bar.append(b);
  if ($('jpathcopy')) $('jpathcopy').remove();
  box.before(bar);
  b.addEventListener('click', async () => {
    if (box.dataset.stale || gen !== loadGen) { tell('the document changed since — run it again'); return; }
    const texts = [], seq = ++copySeq; let size = 0;
    try {
      for (const m of r.matches) {
        const j = await ask('nodeJson', { parts: m.parts || parsePath(m.path) });
        if (gen !== loadGen || seq !== copySeq) return; // (another document, or another copy, since)
        if (box.dataset.stale) { tell('the document changed since — run it again'); return; }
        texts.push(j.text); size += j.text.length;
        if (size > 1 << 26) { tell('too large to copy — jq, below JSONPath, saves a result as a file'); return; }
      }
    } catch { tell('nothing copied — the document could not be read'); return; }
    if (texts.length === 1) { copyText(texts[0], 'value'); return; }
    const n = texts.length.toLocaleString('en-US');
    copyText(wellFormed('[\n' + texts.join(',\n') + '\n]\n', 'application/json'), r.more ? `the first ${n} values as a JSON array — the query matches more` : `${n} values as a JSON array`);
  });
}
new MutationObserver(() => { const bar = $('jpathcopy'); if (bar && ![...$('transformresults').children].some((li) => li.jpParts)) bar.remove(); }).observe($('transformresults'), { childList: true });
// jq runs in its own worker (js/jq-worker.js): seconds on a large document
// without freezing the page; while it runs the jq button reads Stop, and
// stopping ends the worker (a new one starts with the next run). jqStop ends
// the current run AND undoes its busy state at once, so a run replacing it
// starts clean; the ended run then writes nothing.
let jqWorker = null, jqSeq = 0, jqStop = null, jqEnded = 0, transformSeq = 0;
// (a jq worker that ran on a document over 1 MB ended when another opens: its
// wasm memory never shrinks -- 86 MB held for the rest of the session, a 1 MB
// document's runs after a 5 MB one's; idle, its next run starts it again)
function dropBigJq() { if (jqWorker && jqWorker.big && !jqStop) { jqWorker.terminate(); jqWorker = null; } }
// (a YAML document whose every error is of a value -- a repeated key, a .inf,
// a map as a key, an alias JSON cannot hold -- read as the converter reads it;
// a syntax error's guess ("c": null for "{c") refused, as JSON's is)
// (Format and Export JSON: a .inf or .nan only -- valid YAML, null in JSON, said. A repeated key
// was exported twice in one object, an alias to no anchor said in the library's words: refused)
const yamlInfOnly = () => yamlValuesOnly() && state.errors.every((e) => e.severity !== 'error' || /^[-+]?\.(?:inf|nan)\b/i.test(String(e.message)));
function yamlValuesOnly() {
  if (state.kind !== 'yaml' || (state.errorsTotal ?? 0) > state.errors.length) return false;
  return state.errors.every((e) => e.severity !== 'error' || YAML_VALUE_ERR.test(String(e.message)));
}
const YAML_GUESS = '(the problems listed are read as the converter reads them: a value JSON cannot hold is null, a repeated key its last)';
// (Repair named for JSON only: it is off for YAML)
const QUERY_GUESS_JSON = 'fix the problems listed before querying (Repair takes out comments and trailing commas) — the tree is a guess at what was meant';
const QUERY_GUESS_YAML = 'fix the problems listed before querying — the tree is a guess at what was meant';
const queryGuess = () => (state.kind === 'yaml' ? QUERY_GUESS_YAML : QUERY_GUESS_JSON);
// (a JSON Lines document whose only problems are its lines kept as their text: no guess, each is that string -- one line
// cut off in 50,000 refused every query, and Repair could not always mend it)
function keptLinesOnly() {
  return state.jsonlAs != null && state.kind !== 'yaml' && (state.errorsTotal ?? 0) <= state.errors.length && state.errors.every((e) => e.severity !== 'error' || /^unterminated string: a raw newline/.test(String(e.message))) && errorLinesKept();
}
// (each on a line that is such a string from its start: a quote deleted at the end of a good line's last text was one too)
function errorLinesKept() {
  const t = currentText();
  return state.errors.every((e) => { if (e.severity !== 'error') return true; const a = e.offset > 0 ? t.lastIndexOf('\n', e.offset - 1) + 1 : 0; let b = t.indexOf('\n', a); if (b < 0) b = t.length; const l = t.slice(a, b).replace(/\r$/, '').replace(a ? /^,/ : /^\s*\[/, ''); return isOpenLine(l) && decodes(l); });
}
// the same text with those strings closed, for jq
const closedLines = (t) => t.split('\n').map((l, i) => {
  const cr = l.endsWith('\r') ? '\r' : '', head = i === 0 ? (/^\s*\[/.exec(l) || [''])[0] : /^,?/.exec(l)[0], b = l.slice(head.length, l.length - cr.length);
  return isOpenLine(b) && decodes(b) ? `${head}${b}"${cr}` : l;
}).join('\n');
// (a JSONPath of names, numbers and [*] alone, as jq writes it, with what is piped after it; another: null -- "$..a" has no such form)
function jqOfPath(q) {
  const m = /^\$((?:\.[A-Za-z_]\w*(?![\w(-])|\.?\[(?:\d+|\*|"(?:[^"\\]|\\.)*"|'[^'\\]*')\])+)(\s*(?:\|[^]*)?)$/.exec(q); if (!m) return null;
  const p = m[1].replace(/\[\*\]|\['([^'\\]*)'\]|\["(?:[^"\\]|\\.)*"\]/g, (s, a) => (s === '[*]' ? '[]' : a !== undefined ? `[${JSON.stringify(a)}]` : s));
  return (p[0] === '.' ? '' : '.') + p + m[2];
}
const JQ_MS = 120000; // (a run's longest)
const JQ_SHOWN = 1 << 18; const JQ_LINES = 5000;
let ranOn = null; // (the text jq ran on)
async function runJq(retried = null) {
  // (a jq result is text and a button, no options: no listbox, unnamed)
  { const b = $('transformresults'); b.setAttribute('role', 'group'); b.setAttribute('aria-label', 'jq result'); }
  const lg0 = loadGen; // (stopped by New or a load: not "jq: stopped" over the next document)
  if (jqStop) jqStop(); // (a new run replaces one still going)
  ++transformSeq; // (a JSONPath query still answering: its list not put under this)
  const box = $('transformresults'); box.replaceChildren();
  const typed = retried ?? $('jqinput').value, filter = typed.trim(); // (a retry: the filter that failed, not what the box holds since; typed: the note's places in the box)
  if (emptyOpen()) { box.append(fineLi('the document is empty — nothing in it to query')); announce(box.lastChild.textContent); return; }
  if (!state.rootDesc && !loading) { box.append(fineLi(state.len ? 'nothing to query — the document open holds no value: see the problems listed' : 'open a document first — jq reads the document shown')); announce(box.lastChild.textContent); return; } // (Enter did nothing, unsaid)
  if (!filter) { box.append(fineLi('type a jq filter first')); announce(box.lastChild.textContent); return; } // (as JSONPath's)
  // (a document still opening: run once it is open, as JSONPath waits -- "run it again" was cleared by the load 250 ms later, unheard)
  if (loading) { const g = loadGen; box.append(fineLi('jq: runs once the document is open…')); announce('jq: runs once the document is open'); while (loading && g === loadGen) await new Promise((r) => setTimeout(r, 100)); if (!$('transformpanel') || $('transformpanel').hidden) return; if (g !== loadGen) { tell('jq: not run — the document changed while it waited (opened, failed or cleared); run it again'); return; } /* (a toast: a line in the list was cleared by the next load 200 ms later) */ return runJq(retried); } // (dropped unsaid: "runs once open" was the last word heard) // (it read the document being replaced)
  // (a YAML .inf or .nan went to jq as null, unsaid; a broken JSON one gave jq's parse error)
  const keptLines = state.hasError && keptLinesOnly() ? state.errors.filter((e) => e.severity === 'error').length : 0;
  if (state.hasError && !yamlValuesOnly() && !keptLines) { box.append(errLi(queryGuess())); return; } /* (the alert says it: announced too, twice) */ // (YAML's problems -- a repeated key, a .inf -- leave a document read as the library read it: queried, said)
  if (!jqWorker) { checkVersion(true).catch(() => {}); } // (a first use: its files the live version's)
  let w = jqWorker, unwait = () => {}; const id = ++jqSeq, btn = $('jqgo');
  const done = busyAfter($('status'), 'running jq…', 150, $('loadbar'));
  btn.textContent = 'Stop';
  let settle;
  const result = new Promise((res) => { settle = res; });
  const finish = (r) => {
    if (jqStop !== stop) return; // (already ended)
    limit(); unwait();
    jqStop = null; btn.textContent = 'jq'; if (!r.stopped && performance.now() - began > 600) jqEnded = performance.now(); done(); settle(r);
  };
  // (a run past JQ_MS ended, said: repeat(1) ran on, 1.1 to 1.7 GB, until Stop.
  // A worker that never answered may still be loading jq: said as either)
  // The page's other waits -- Validate's -- are as long)
  const limit = awakeLimit(() => { if (jqStop === stop) { end(); finish({ error: w && (w.answered || w.loaded) ? `stopped after ${JQ_MS / 60000} minutes — the filter may not end (repeat, a recursion with no base case); a run that long is ended` : `stopped after ${JQ_MS / 60000} minutes — jq may still have been loading (a slow or hung network), or the filter may not end; try again` }); } }, JQ_MS);
  const end = () => { if (!w) return; w.terminate(); if (jqWorker === w) jqWorker = null; };
  const stop = () => { end(); finish({ stopped: true }); };
  jqStop = stop; const began = performance.now();
  const noStart = (m) => finish({ error: m || (navigator.onLine === false ? 'jq is not available offline — it was not kept from an earlier visit' : 'jq did not load') });
  const listen = () => {
  w.onmessage = (e) => { if (e.data.loaded) w.loaded = true; if (e.data.hello || e.data.loaded || e.data.id !== id) return; w.answered = true; if (e.data.loadFailed) end(); finish(e.data); }; // (jq not loaded: a fresh worker next time -- this one keeps the failure)
  w.onerror = (e) => { e.preventDefault(); end(); noStart(e.message); };
  };
  const up = new Promise((res) => {
    if (w) { listen(); res(); return; }
    unwait = lateWorker(new URL('./jq-worker.js', import.meta.url), 20000, (err, got) => { if (err) { if (err.message === 'no answer') finish({ error: 'jq could not be loaded — the network did not answer; try again' }); else noStart(err.message); return; } w = jqWorker = got; listen(); res(); });
  });
  // (jq reads JSON: a YAML document's is the worker's)
  // (after the last keystrokes reach it)
  ranOn = currentText();
  const docText = state.kind === 'yaml' ? flushEdits().then(() => ask('json')).then((r) => r.text) : Promise.resolve(keptLines ? closedLines(currentText()) : currentText());
  const raw = $('jqraw').checked; // (jq -r: a string out as its text -- @csv, @tsv, a name -- not JSON-quoted)
  Promise.all([docText, up]).then(([t]) => { if (jqStop === stop) { w.runs = (w.runs || 0) + 1; w.postMessage({ id, text: t, filter, raw }); } }, (err) => finish({ error: err.message }));
  const r = await result;
  // (jq's wasm memory only grows: after a 100 MB document it held 1.1 GB for
  // the session -- a large run's worker ended, the next starts afresh)
  // (and a run that aborted -- out of memory: [range(1e8)] held 1.7 GB after
  // -- or gave a large result)
  // (the engine's own words only: "Aborted(by user)" in a value jq quoted in
  // its error read as out of memory, the worker ended)
  const aborted = r.error != null && (/^Aborted\(\)(?:\. Build with -sASSERTIONS[^]*)?$|^Aborted\([^)]*\)\. Build with -sASSERTIONS/.test(r.error.trim()) || /^(?:RangeError: )?(?:Invalid array length|Array buffer allocation failed)$/.test(r.error.trim()));
  // (a 200-deep array's getpath ended so, on 400 bytes: past the engine's depth too)
  // (its engine never came up -- jq.wasm cut short: no memory's fault)
  if (aborted && w && !w.loaded) { end(); r.error = 'could not be loaded — its engine file (jq.wasm) did not come whole: offline, or the connection was cut; try again'; }
  else if (aborted) r.error = 'ran out of memory — the result is too large, the filter calls itself without end, or a value nests too deep for the engine (past about 40 levels)';
  // (the engine failed: this worker ended. On one that had run before, an
  // earlier run may have left it broken -- run once more, afresh)
  if (r.crashed && !aborted) {
    end();
    if (retried == null && w.runs > 1 && !r.stopped) return runJq(typed);
    r.error = 'jq failed inside its engine — too deep for it: a document or a value nested past about 40 levels, a filter nested or chained very long, or a filter that calls itself too deeply';
  }
  else if (r.crashed) end();
  if (!r.stopped && (state.len > 8 << 20 || aborted || (r.out && r.out.length > 8 << 20))) end();
  if (w && state.len > 1 << 20) w.big = true;
  if (keptLines) box.append(fineLi(`${keptLines.toLocaleString('en-US')} line${keptLines === 1 ? ' is' : 's are'} not whole JSON: a string here, its text — map(objects) leaves ${keptLines === 1 ? 'it' : 'them'} out`));
  if (r.stopped) { if (!jqStop && lg0 === loadGen) { box.append(fineLi('jq: stopped')); announce('jq: stopped'); } return; }
  // (a JSONPath run since took the list: the later ask's -- the jq result,
  // or its error, dropped, not put under it)
  if (box.getAttribute('role') !== 'group') return;
  if (r.error != null) {
    // (the path as the status bar copies it, a JSONPath: "unexpected FIELD, expecting '$'" said nothing of why)
    if (/^syntax error/.test(r.error) && /^\s*\$(?:\.[A-Za-z_]|\[)/.test(typed)) { const q = jqOfPath(typed.trim()); box.append(fineLi(`a path that starts with $ is a JSONPath, for the box above${q ? `; in jq: ${cutText(q, 200)}` : ''}`)); }
    // (the outputs before a runtime error, as jq prints them -- no Replace:
    // the run did not finish)
    if (r.out != null) { const pre = jqPre(), n = jqFill(pre, r.out, raw); box.append(pre.parentNode); if (n < r.out.length) box.append(fineLi(`the first ${n.toLocaleString('en-US')} of ${r.out.length.toLocaleString('en-US')} characters before the error shown`)); } // (escaped and cut as a full result is: 100,000 lines were laid out)
    jqStderr(box, r); // (the run's debug output up to its error too)
    { const li = errLi('jq: ' + r.error); box.append(li); markInvalid($('jqinput'), li); const h = queryHiddenLi(typed); if (h) box.append(h); }
    if (/annot index array with/.test(r.error) && /^\s*(?:select\s*\(\s*)?\.[A-Za-z_"]/.test(typed)) itemsHint(box, `.[] | ${typed.trim()}`);
    if (ranOn == null || (currentText() !== ranOn && !sameButCR(currentText(), ranOn))) { const li = fineLi('the document changed since — run it again'); li.classList.add('stale'); box.append(li); } // (an error of the text before too)
    // (said: the last run's "jq result" stood for a screen reader)
    announce(''); // (the alert says it -- said twice, with this; the last result's words cleared)
    if (r.partialSkipped) box.append(fineLi('(outputs before the error are not shown for a document this large)'));
    return;
  }
  const text = r.out ?? '';
  if (state.hasError && state.kind === 'yaml') box.append(fineLi(YAML_GUESS)); // (jq read the YAML's JSON: a .inf as null)
  // (debug and stderr: in the console only, as a worker's warning)
  jqStderr(box, r);
  if (r.none) { box.append(fineLi('jq: no output')); announce('jq: no output'); return; } // (`empty`, `select(false)`)
  // (raw: "" and blank strings are outputs, not "no output"; and its text ends no string at a NUL -- the engine leaves it out)
  if (raw && !text.trim()) box.append(fineLi(text ? 'jq: the output is white space only' : 'jq: the output is an empty string'));
  if (r.nul) box.append(fineLi('raw output leaves out the NUL character (\\u0000), which this result holds'));
  // (env, $ENV, input_filename: the engine's own stand-ins -- USER web_user, HOME /home/web_user -- read as real, unsaid)
  // (the builtins only: strings and comments out, and not a key -- .env, {env: 1}, "env" were said)
  { const h = queryHiddenLi(typed); if (h) box.append(h); }
  if (countsBytes(filter, ranOn || '')) box.append(fineLi('index, rindex and indices count a text’s place in bytes in the jq here: after a letter past a–z (é, ñ, 中) it is too high — split(…) or match(…).offset count characters'));
  if (usesEnv(filter)) box.append(fineLi('env, $ENV and input_filename are stand-ins here: the page has no environment and no file name'));
  // (a repeated key: jq's input has its last member only -- a result of the whole document, copied or downloaded, lost the others unsaid, as Export YAML and CSV say it)
  if ((state.errors || []).some((e) => /^duplicate key/.test(e.message))) box.append(fineLi('the document repeats keys — jq reads each key’s last member; the earlier ones are not in its input'));
  // (jq writes a number with an exponent its own way -- 1e5 as 1E+5 -- the same value, in the result and in a Replace, unsaid)
  // (a number of the document's spelled another way -- not one jq computed, 1e300*10 --; numbers only, outside strings, and whole: "1E+5" in a string, raw text, and 1e5 beside a 21E+5 in the document were taken for it)
  // (raw output: the lines that are a number alone -- the text of a string is not one; a document number written
  // without an exponent too -- 0.00000001 came out 1E-8, unsaid)
  let bigEx = false;
  { const strip = (s) => s.slice(0, 1 << 20).replace(/"(?:[^"\\]|\\.)*"/g, '""'), NUM = /-?(?<![\w.])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
    const outEx = raw ? (text.slice(0, 1 << 20).match(/^-?\d+(?:\.\d+)?E[+-]\d+$/gm) || []) /* (E only: raw, a string "1e+20" is the line a computed 1e+20 is -- noted wrongly; a computed one in raw unsaid) */ : (strip(text).match(/-?(?<![\w.])\d+(?:\.\d+)?[eE][+-]?\d+/g) || []);
    if (outEx.length) { const srcNums = strip(ranOn || '').match(NUM) || [], spelt = new Set(srcNums), vals = new Set(srcNums.map(Number)); const re = outEx.slice(0, 2000).filter((x) => !spelt.has(x) && vals.has(Number(x)));
      // (from 2^53 up, the value may be one jq computed and rounded onto the document's: [100000000000000000] .[0]+1 printed 1e+17, "the same values".
      // jq 1.7 writes a document's own number as its literal, E upper -- 1E+20 --, and one it computed in doubles e lower: those only)
      const computed = (x) => x.includes('e') && Math.abs(Number(x)) >= 2 ** 53 && Math.abs(Number(x)) < Number.MAX_VALUE /* (infinite, as jq writes it: said below) */;
      if (re.length) box.append(fineLi('numbers with an exponent are written as jq writes them (1e5 as 1E+5, 0.0000001 as 1E-7)' + (re.some(computed) ? '' : ': the same values')));
      if (outEx.slice(0, 2000).some((x) => computed(x) && !spelt.has(x))) bigEx = true; } }
  // (jq computes in doubles: .big+1 on 9007199254740993 gave 9007199254740992, unsaid -- an integer of 16 digits or
  // more in the output that the document does not have)
  // (a double's print only -- 17 significant digits at most: .a + .b joining two digit strings is none, .big+1|tostring
  // is one, in a string or not -- against every run of digits in the document, its strings and "ID7777…" too, not a
  // fraction's: an id copied out by -r or tonumber is its own)
  { const LONG = /-?(?<![\w.])\d{16,}(?![\d.eE])/g, dbl = (x) => String(Number(x)).replace(/^(-?)(\d)(?:\.(\d+))?e\+(\d+)$/, (_, s, h, f = '', e) => s + h + f + '0'.repeat(+e - f.length)) === x; // (as a double prints: "99999999" + "99999999" is not one, 9999999999999999 reading 10000000000000000)
    const outL = (text.slice(0, 1 << 20).match(LONG) || []).filter(dbl);
    if (outL.length) { const src = new Set(((ranOn || '').match(/-?(?<![\d.])\d{16,}/g) || []).flatMap((x) => (x[0] === '-' ? [x, x.slice(1)] : [x]))); if (outL.slice(0, 2000).some((x) => !src.has(x) && Math.abs(Number(x)) >= 2 ** 53)) bigEx = true; }
    // (a small result of large ones: .big%10 on 9007199254740993 is 2 -- a number the document has not, a sum or the like in the
    // filter, and an integer in the document that a double does not hold)
    if (!bigEx && jqReckons(filter)) {
      const NUM = /-?(?<![\w.])\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g, lost = (x) => { try { return BigInt(Number(x)) !== BigInt(x); } catch { return false; } };
      const src = (ranOn || '').slice(0, 1 << 22).replace(/"(?:[^"\\]|\\.)*"/g, '""') /* (numbers, not the digits of a string) */;
      if ((src.match(/(?<![\w.])\d{16,309}(?![\d.eE])/g) || []).some(lost)) { const has = new Set((src.match(NUM) || []).map(Number)); const outN = raw ? [...text.slice(0, 1 << 18).matchAll(/^[ ]*(?:"(?:[^"\\]|\\.)*": )?(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?),?$/gm)].map((m) => m[1]) /* (a list's and an object's too: raw writes those as JSON) */ : text.slice(0, 1 << 18).replace(/"(?:[^"\\]|\\.)*"/g, '""').match(NUM); /* (numbers: "item 42!" is none) */ if ((outN || []).some((x) => !has.has(Number(x)))) box.append(fineLi('jq computes in doubles: the document holds integers past 9,007,199,254,740,992, and what is worked out from them may be off')); }
    }
    if (bigEx) box.append(fineLi('jq computes in doubles: an integer from 9,007,199,254,740,992 up that it worked out may be rounded')); }
  // (infinite and nan: jq 1.7 writes the largest double and null -- a Replace kept them so, unsaid)
  if (!raw && /(?<![\w.])1\.7976931348623157e\+308/.test(text.slice(0, 1 << 20).replace(/"(?:[^"\\]|\\.)*"/g, '""') /* (in a string: no number) */)) box.append(fineLi('jq writes infinite as ±1.7976931348623157e+308, the largest number JSON here holds, and nan as null'));
  // (typed into while it ran: its result is of the text before -- said, as an
  // edit after it says)
  // (ranOn null: a Format meanwhile reset it)
  if (ranOn == null || (currentText() !== ranOn && !sameButCR(currentText(), ranOn))) { const li = fineLi('the document changed since — run it again'); li.classList.add('stale'); box.append(li); }
  // (the first JQ_SHOWN chars shown: a 20 MB result laid out in the page
  // froze it for 19 s; Replace document takes all of it)
  const pre = jqPre(), shownLen = jqFill(pre, text, raw); box.append(pre.parentNode); // (its hidden characters as JSON escapes, as JSONPath's results: keys of U+202E drawn raw turned them around)
  // (said, as JSONPath's count is: a short result itself, a long one by its size)
  // (outputs counted, not lines: .arr[] and one pretty object both read "3 lines")
  { const one = text.trim(), size = () => fmtBytes(new Blob([text]).size); /* (in bytes, as the status line and the file: Chinese read a third of it) */ announce(!one ? (text ? 'jq result: white space only' : 'jq result: an empty string') : one.length <= 120 && !one.includes('\n') ? `jq result: ${jsonShown(one)}` : (() => { const k = !raw && text.length <= 1 << 20 ? collectTexts(text).length : 0; if (k > 1) return `jq result: ${k.toLocaleString('en-US')} outputs`; if (k === 1) return `jq result: one value, ${size()}`; if (text.length > 1 << 20) return `jq result: ${size()}`; /* (not counted past 1 MB: "120,002 lines" for one value) */ const n = (text.replace(/\n+$/, '').match(/\n/g) || []).length + 1; return `jq result: ${n.toLocaleString('en-US')} line${n === 1 ? '' : 's'}`; })()); }
  if (shownLen < text.length) box.append(fineLi(`the first ${shownLen.toLocaleString('en-US')} of ${text.length.toLocaleString('en-US')} characters shown — ${raw ? 'Copy or Download result has all of it' : 'Replace document opens all of it'}`)); // (raw: Replace refuses it)
  const apply = document.createElement('button'); apply.textContent = 'Replace document with result';
  apply.addEventListener('click', () => {
    if (raw) { tell('Replace takes jq\'s JSON output — clear "raw" and run it again'); return; } // (a raw "1" read as the number 1)
    const vals = collectTexts(text);
    if (!vals.length) { tell('no JSON result to apply'); return; }
    // (undoable, as Repair: Ctrl+Z in the editor, or the document back when read-only)
    // (undoable as a document -- its text, name and kind back -- in the
    // editor or read-only: a large one shown read-only had its result in the
    // editor, and a YAML one came back as JSON)
    // (typed into since jq ran: the result is the old text's -- applied, the
    // typing went, silently)
    if (ranOn == null || (currentText() !== ranOn && !sameButCR(currentText(), ranOn))) { tell('the document changed since — run it again'); return; }
    const before = { ...docBefore(), parts: state.selectedPath !== null ? state.selectedParts : undefined, ...(preRepair && preRepair.orig !== undefined ? { orig: preRepair.orig, origSeq: preRepair.origSeq } : { orig: state.orig, origSeq }) }; // (orig: the text as opened, before this load makes the result it -- its Undo puts it back; a Replace after a Replace: the first one's, not its result)
    // (the document's name and line ends: saved as "jq result.json", LF, from a CRLF file; and the result is nowhere else -- leaving asks)
    const crlf = state.crlf && before.kind !== 'yaml', out = resultDocument(vals);
    // (named as a result: it kept "ryd.yaml" -- Download then saved ryd.json, a
    // re-save over the source's name; Undo gives the name back)
    // (Compare's list was of the text before: said, as after a Format -- it went without a word)
    const compared = $('diffresults').children.length > 0;
    loadText(crlf ? out.replace(/\r?\n/g, '\r\n') : out, { name: jqBase() + '.jq.json', nameUrl: null }).then((ok) => { if (ok) { if (compared && !$('diffresults').children.length) { const li = fineLi('the document changed since — compare it again'); li.classList.add('stale'); $('diffresults').append(li); } keptIn = new Kept(); setPre(before); preRepair.after = currentText(); tell('replaced' + (before.kind === 'yaml' ? ` (as JSON: jq writes JSON${/(?:^|[ \t])#/m.test(before.text) ? ', which has no comments' : ''})` : '') + (vals.length > 1 ? ` (its ${vals.length.toLocaleString('en-US')} outputs as one array)` : '') + ` — ${UNDO} puts the document back`, 8000); } }); // (numbers as jq wrote them)
    focusShownView(); // (the button goes with the results it replaced; the tree is hidden under Table and Graph)
  });
  // (the result out without replacing the document: a 20 MB result showed its
  // first 38,883 characters, and Replace was the only way to all of it)
  const copy = document.createElement('button'); copy.textContent = 'Copy result';
  // (of the document as jq read it: edited since, refused, as Replace is)
  const fresh = () => { if (ranOn == null || (currentText() !== ranOn && !sameButCR(currentText(), ranOn))) { tell('the document changed since — run it again'); return false; } return true; };
  copy.addEventListener('click', () => { if (fresh()) copyText(text, 'jq result'); });
  const dl = document.createElement('button'); dl.textContent = 'Download result';
  dl.addEventListener('click', () => { if (!fresh()) return; const one = !raw && collectTexts(text).length === 1; saveAs(text, one ? 'application/json' : 'text/plain', jqBase() + (one ? '.jq.json' : '.jq.txt')); }); // (several outputs: jq's stream, as text)
  { const li = document.createElement('li'); li.className = 'jqactions'; li.append(apply, copy, dl); pre.parentNode.before(li); } // (in an <li>: buttons straight in the <ul> were no list's items) // (above the output: under it, on a phone, they were past the list's 190 px, the output scrolled through to reach them)
}
// (a jq result's <pre>: in an <li>, as the list it is in wants; focusable -- a wide
// one scrolls sideways, which the keyboard could not reach)
// (debug and stderr: in the console only, as a worker's warning; a long one's cut said)
function jqStderr(box, r) {
  if (!r.stderr) return;
  const pre = jqPre(); pre.setAttribute('aria-label', 'jq stderr (debug)'); pre.classList.add('jq-stderr'); jqText(pre, jsonShown(r.stderr.replace(/\n+$/, '')) + (r.stderrCut ? '\n…' : ''));
  box.append(fineLi(r.stderrCut ? `jq stderr (debug, stderr) — the first ${r.stderr.length.toLocaleString('en-US')} of ${r.stderrCut.toLocaleString('en-US')} characters:` : 'jq stderr (debug, stderr):'), pre.parentNode);
}
// (a jq result's name: the document's, its own .jq not doubled -- ry.jq.jq.json after a second Replace; a pasted one's "document", as Download names it)
const jqBase = () => docBase().replace(/\.jq$/i, '');
// (the text into its <pre>, no more than JQ_SHOWN characters and JQ_LINES lines -- 90,000 short lines laid out took 0.6 s --,
// hidden characters as escapes; how much of it is shown)
function jqFill(pre, text, raw) {
  let shown = text.length > JQ_SHOWN ? cutText(text, JQ_SHOWN) : text;
  for (let i = 0, n = 0; (i = shown.indexOf('\n', i) + 1) > 0;) if (++n === JQ_LINES) { shown = shown.slice(0, i - 1); break; }
  jqText(pre, jsonShown(shown.length < text.length ? shown + '\n…' : text), raw);
  return shown.length;
}
// (JSON with right-to-left strings: each isolated, as JSONPath's results -- a Hebrew value was drawn left of its key. Raw text
// is no JSON: its lines as they are)
function jqText(pre, s, raw = false) { pre.dir = 'ltr'; if (!raw && RTL.test(s)) isoTokens(pre, s); else pre.textContent = s; }
// (is a pattern given to match() or search() written with ^ first or $ last -- the query's strings taken out first: one may hold "match(x, '^a')")
function anchored(q) {
  const strs = [], bare = q.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, (m) => `\u0001${strs.push(m.slice(1, -1)) - 1}\u0001`);
  return /\b(?:match|search)\s*\(/.test(bare) && [...bare.matchAll(/,\s*\u0001(\d+)\u0001\s*\)/g)].some((m) => /^\^|(?:^|[^\\])(?:\\\\)*\$$/.test(strs[m[1]]));
}
// (does a filter reckon -- + - * / %, add, floor… outside its strings and comments; not //, the alternative, nor a key's name, .log, nor -1)
const jqReckons = (f) => /[+*/%]|[\w.\])}]\s*-|-\s*[.$(]|\b(?:add|floor|ceil|round|sqrt|pow|log|exp|fabs|abs)\b/.test(f.replace(/"(?:[^"\\]|\\.)*"|#[^\n]*/g, ' ').replace(/\/\//g, ' ').replace(/\.\s*[A-Za-z_]\w*|\b[A-Za-z_]\w*\s*:/g, '.x '));
function jqPre() { const li = document.createElement('li'); li.className = 'jqout'; const pre = document.createElement('pre'); pre.className = 'insight-schema'; pre.tabIndex = 0; pre.setAttribute('aria-label', 'jq output'); pre.setAttribute('role', 'group'); li.append(pre); return pre; } // (named: a plain pre may carry none)
const LOOK_SPACE = /[\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]/g;
const looksPath = (p) => p.normalize('NFC').replace(LOOK_SPACE, ' ');
function toggleDiff() { const p = $('diffpanel'); p.hidden = !p.hidden; if (!p.hidden) { focusPanel('diffpanel'); if (!matchMedia('(pointer: coarse)').matches) $('difftext').focus(); } syncPressed(); } // (in the box to paste into, not on ×)
// the second document: what the box holds -- or, kept out of it, a picked
// file or a paste too large for a textarea (a 60 MB value took the browser
// 28 s to set and read back)
const BIG_PASTE = 1 << 20;
let diffOther = null; // { file } | { text, size }
function setDiffOther(o, label, now = false) {
  diffOther = o;
  if (o && !now) markDiffStale(); // (now: diffed at once -- "changed since" was said before the fresh count) // (a large paste is no input event: its list was left unmarked)
  $('diffsource').hidden = !o;
  $('diffsource').textContent = o ? `Comparing against ${label} (not shown here). Type or paste in the box to compare against that instead.` : '';
  if (o) $('difftext').value = '';
  noDiffRepair(true);
}
// The second document refused for its problems: "Repair it and diff", beside Diff, compares with it as Repair puts it right.
// The text in the box, or the file, stays as it is; what Repair did is said with the changes.
let diffBroken = null, diffMended = null; // (diffBroken: the text refused, while the button shows; diffMended: { from, text, said })
let diffLines = null; // (diffBroken's, read as JSON Lines: the array of its lines)
let secondSaid = ''; // (why it could not be repaired: taken down with the next comparison, it stood over a good one)
let secondStop = null; // (this Repair's own stop, repairStop while it runs: the document's Repair is not this button's to stop)
function noDiffRepair(forget = false) {
  diffBroken = null; if (forget) diffMended = null; if (secondSaid) { hideTell(secondSaid); secondSaid = ''; }
  if (forget && repairStop && repairStop === secondStop) repairStop(); // (its text is gone: it ran on for nobody, up to 2 minutes, and the next text's press only stopped it)
  if (document.activeElement === $('diffrepair')) $('diffgo').focus(); // (hidden with the focus on it, it fell to the page)
  $('diffrepair').hidden = true;
}
async function repairSecond() {
  if (repairStop && repairStop !== secondStop) { tell('wait for Repair of the document to finish (Esc stops it), then press “Repair it and diff” again'); return; }
  if (repairStop) { if (performance.now() - repairFrom > 600) repairStop(); return; } // (pressed again: stopped, as Repair's)
  const text = diffBroken, gen = loadGen; if (text === null) return;
  const mend = (...a) => { const run = repairText(...a); secondStop = repairStop; return run; };
  let rep; try {
    // (JSON Lines: each line on its own, as Repair of the document does -- as one text, a line cut off took in the lines after it, and they were gone from the diff)
    // ('texts': a line of plain words among them is its text, at its place. The whole repaired again for it, a "/* cut" among the lines took every good line after it, unsaid)
    if (diffLines) try { rep = await mend(spareCommas(diffLines), gen, 'texts'); } catch (err) { if (/^(?:stopped|timeout|the repairer .*)$/.test(err.message)) throw err; }
    if (!rep || rep.notLines) rep = await mend(text, gen);
  } catch (err) {
    if (gen === loadGen && diffBroken === text) tell(secondSaid = err.message === 'stopped' ? 'repair stopped — the second document is as it was' : err.message === 'timeout' ? 'repair of the second document did not finish in 2 minutes' : /^the repairer/.test(err.message) ? err.message : 'could not repair the second document: ' + err.message);
    return;
  }
  if (gen !== loadGen || diffBroken !== text || typeof rep.text !== 'string') return; // (another text, or another run, since)
  const note = { ...(rep.note || repairNote(text, rep.text)) }; if (rep.cutOff) note.cut = true; if (rep.hashes) note.comments = true;
  const did = rep.lines ? [linesSaid(rep.lines).replace(/^repaired(?:, | — )/, '') + (rep.lines.leftN ? '; what was left is compared as a text' : '')] : [rep.guard && "the )]}' before it left out", note.cut && 'the text ended early: what was open is closed — check the end', ...Object.keys(REPAIR_SAID).map((k) => note[k] && REPAIR_SAID[k]), rep.docs > 1 && `${rep.docs.toLocaleString('en-US')} documents side by side became one array`, rep.escapes && 'backslashes before characters JSON does not escape kept as text', rep.hex && 'hex numbers (0x…) written in decimal', rep.tuples && 'Python tuples (…) became arrays', ...(rep.did || []), rep.emptyAt != null && 'an empty element (,,) may be read as a new array — check it'].filter(Boolean);
  if (!rep.lines) did.push(...[gapsSaid(note, rep.did), note.jsonp && 'the function call around it (JSONP) taken off', rep.fence && 'the Markdown code fence (```) taken off', rep.bom && 'a byte order mark (U+FEFF) inside the text taken out'].filter(Boolean)); // (as doRepair says them)
  diffMended = { from: text, text: rep.text, said: did.join('; ') };
  runDiff();
}
$('diffrepair').addEventListener('click', repairSecond);
$('difftext').addEventListener('input', () => noDiffRepair(true));
// (a run another load overtook: said by that load as it empties the list -- or, the load failed (a bad share link), here once it is over)
async function diffDropped(my) {
  while (loading) await new Promise((r) => setTimeout(r, 100));
  if (diffBusy !== my) return;
  diffBusy = 0;
  if (my === diffSeq) $('diffresults').replaceChildren(fineLi('the diff was dropped: a document was opened while it ran — Diff again')); // (the panel closed too: seen when it opens)
}
// (Validate's and JSONPath's, the same: the other file was refused, the document is shown still, its list empty and nothing said)
async function runDropped(box, doc, mine, words) {
  while (loading) await new Promise((r) => setTimeout(r, 100));
  if (mine() && doc === shownDoc() && !box.children.length) box.append(fineLi(words));
}
let diffSeq = 0, diffBusy = 0; // (diffBusy: the run going, its list emptied by another document's load said so)
// JSON (a map or list, or a value alone): all blanks at its ends off, a no-break space and a byte order mark copied with it too.
// Anything else as it opens, but for the blanks before its first line's indent (YAML indented throughout, trimmed, was "a problem"),
// byte order marks, and lines of spaces only at its ends -- a CSV's row of nothing. Those kept where they mean something:
// under YAML's | and >, and lines of tabs among tabs, a TSV's empty row
function endsTidied(t) {
  const s = t.trim(); if (!s) return '';
  if (/^[{[]/.test(s) || (s.length < 65536 && /^(?:"[^"\n]*"|-?\d[\d.eE+-]*|true|false|null)$/.test(s))) return s;
  const n = t.length - t.trimStart().length, tabs = s.includes('\t'), block = /[|>][-+\d]{0,2}[ \t]*(?:#|$)/m.test(s), line = /(\r\n|\r|\n)/;
  const head = t.slice(0, n).split(line), tail = t.slice(n + s.length).split(line);
  let out = '';
  for (let i = 0; i + 1 < head.length; i += 2) if (tabs && head[i].includes('\t')) out += head[i].replace(/[^ \t]/g, '') + head[i + 1];
  out += head[head.length - 1].replace(/[^ \t]/g, '') + s + tail[0].replace(/\uFEFF/g, '');
  for (let i = 1; i + 1 < tail.length; i += 2) out += tail[i] + (block || (tabs && tail[i + 1].includes('\t')) ? tail[i + 1].replace(/\uFEFF/g, '') : '');
  return out;
}
async function runDiff() {
  const box = $('diffresults'); box.replaceChildren();
  const my = ++diffSeq; // (the last run's list only: two clicks appended both)
  // (a link typed in the box: not read from here -- "unexpected character h" said nothing of why)
  if (!diffOther && /^https?:\/\/\S+$/i.test($('difftext').value.trim())) { box.append(errLi('a link is not read here — open the second document as a file, or paste its text')); return; }
  const req = diffOther ? (diffOther.file ? { otherFile: diffOther.file } : { otherText: diffOther.text }) : { otherText: $('difftext').value };
  // (a code fence or call around it left out, as on a paste on the page; its ends' blanks off but for what a text can mean by them)
  let unwrapped = null;
  if (req.otherText) { req.otherText = endsTidied(req.otherText); unwrapped = unwrapPasted(req.otherText); if (unwrapped) req.otherText = unwrapped.text; }
  const askedOther = diffOther, askedText = $('difftext').value; // (typed during the run: its list marked once shown)
  if (loading) { tell('wait for the document to load, then diff'); return; } // (it said "paste a second document")
  // (no first document: "paste a second" was said with the second in the box)
  if (!state.rootDesc) { if (haveDoc()) tell('nothing to compare — the document open holds no value: see the problems listed'); return; }
  if (!req.otherFile && !req.otherText.trim()) { tell('paste a second document to diff against'); return; }
  hideTell('paste a second document to diff against'); hideTell('wait for the document to load, then diff'); // (a toast of an earlier try -- "paste a second document" -- stood 10 s over the result)
  await flushEdits(); // (the worker compares its copy)
  // (this document with syntax errors: its tree is a guess -- "~ $.b[2]: null → 3" was of it, unsaid)
  if (my !== diffSeq) return; // (a later run since: its list, not this one's too)
  if (state.hasError && !yamlValuesOnly()) { box.replaceChildren(errLi('fix the problems listed before diffing — the tree is a guess at what was meant')); return; } // (the alert says it: announced too, twice) // (not "syntax": a YAML .inf, which JSON cannot hold, is one)
  const gen = loadGen;
  const compared = async () => {
    let r; diffBusy = my; try { r = await work('comparing…', 'diff', req); } catch (err) { if (diffBusy === my && gen !== loadGen) { await diffDropped(my); return null; } if (diffBusy === my) diffBusy = 0; if (gen === loadGen && my === diffSeq) box.replaceChildren(errLi(err.message)); return null; }
    if (diffBusy === my && gen !== loadGen) { await diffDropped(my); return null; }
    if (diffBusy === my) diffBusy = 0;
    return gen !== loadGen || my !== diffSeq ? null : r; // (another document, or another run, since: not its diff -- the first said where the list is emptied)
  };
  // (the same file's text again, changed: how its bytes were read is still to be said)
  const again = async (text) => { const enc = r.otherEnc; delete req.otherFile; req.otherText = text; r = await compared(); if (r && enc) r.otherEnc = enc; return r; };
  let r = await compared(); if (!r) return;
  // (a file with a code fence, a )]}' or a command around its JSON: read as a paste of it is -- "unexpected character "`"" was all it said)
  if (!r.otherOk && r.otherText) { unwrapped = unwrapPasted(r.otherText); if (unwrapped) { if (!(await again(unwrapped.text))) return; } else req.otherText = r.otherText; }
  // (repaired by its button: the same text again, as Repair left it)
  const broken = r.otherOk ? null : req.otherText, mended = broken && diffMended && diffMended.from === broken ? diffMended : null;
  if (mended && !(await again(mended.text))) return;
  noDiffRepair(); // (its button and its refusal were of the comparison before: "Repair it and diff" stood beside the repaired one's changes)
  box.replaceChildren();
  // (its tree a guess, as this document's is refused: "~ $.b: 2 → null" was in neither)
  if (!r.otherOk) {
    // (YAML has no Repair; words with no { or [ in them, nor a "key": first, a nesting too deep: nothing for it to mend)
    if (broken && WEB_PAGE.test(broken.slice(0, 1024))) { box.append(errLi('the second document is a web page (HTML), not JSON — an error or sign-in page saved in its place?')); return; }
    const can = !mended && broken && broken.length < BIG_PASTE && !/^YAML/.test(r.otherAs || '') && /[[{]|^\s*"[^"\n]*"\s*:/.test(broken) && !/^nesting deeper/.test(r.otherWhy || '');
    if (can) { diffBroken = broken; diffLines = r.otherLines || null; $('diffrepair').hidden = false; }
    box.append(errLi(`the second document has a problem${mended ? ' still, after Repair' : ''}${r.otherWhy ? ' — ' + cutText(r.otherWhy, 200) : ''}; ${can ? 'fix it, or press “Repair it and diff”' : 'fix it before diffing'} (its tree is a guess at what was meant)`)); return;
  }
  box.append(fineLi(r.more ? `more than ${r.changes.length.toLocaleString('en-US')} changes (the first ${r.changes.length.toLocaleString('en-US')} found)` : `${r.changes.length ? r.changes.length.toLocaleString('en-US') : 'no'} change${r.changes.length === 1 ? '' : 's'}`));
  if (mended) box.append(fineLi(`compared with the second document as Repair puts it right${mended.said ? ` (${mended.said})` : ''} — its own text is as it was`));
  // (its caveats with it: "0 changes" was heard for null against .inf, the note that made it so only shown)
  // (no brackets read out; and the second document's caveat as general as its cause -- an alias or a map key was heard as ".inf … compared as null")
  // (the count and every note said once they are in -- the first 300 listed, a repeated key, arrays by position were shown only)
  // (said always, as the rest of the page keeps a number as written: {"n":1} against {"n":1.0}, or keys reordered, "0 changes" unsaid)
  { const how = 'keys in any order, numbers by value (1.0 as 1, 1e2 as 100, -0 as 0)';
    box.append(fineLi(r.otherAs ? `the second document was read as ${r.otherAs} and compared as JSON, ${how}` : `compared as JSON: ${how}`)); }
  // (how the second file's bytes were read, as opening it says: decoded as Windows-1252 or UTF-16 with no word)
  if (r.otherEnc) { const { encoding, badBytes: n, maybe } = r.otherEnc, many = n.toLocaleString('en-US');
    box.append(fineLi(encoding === 'utf-8' ? `the second document is not valid UTF-8: ${many} bad byte${n === 1 ? '' : 's'} read as �`
      : `the second document is not UTF-8: read as ${encoding}${maybe ? ` (if its letters look wrong: it reads as ${maybe.join(' or ')} too)` : ''}${n ? `, ${many} place${n === 1 ? '' : 's'} no character in it, read as �` : ''}`)); }
  if (unwrapped) box.append(fineLi(`compared with what was inside — ${unwrapped.what} left out`));
  if (state.hasError) box.append(fineLi(YAML_GUESS));
  if (r.otherGuess) box.append(fineLi('the second document holds what JSON cannot (a .inf, -.inf or .nan, a merge, a recursive alias): compared as the converter reads it — .inf, -.inf and .nan each as null, so they compare equal to one another')); // ("the problems listed": the second document's are listed nowhere) // (a YAML .inf compared as its null, as jq reads it -- either document's)
  // (a repeated key: its last value compared -- {"a":1,"a":2} against {"a":2} was "0 changes", unsaid)
  { const mine = (state.errors || []).find((e) => /^duplicate key "/.test(e.message)), dup = (w, k) => box.append(fineLi(`${w} repeats a key (${shownText(JSON.stringify(k))}): its last value is the one compared`));
    if (mine) dup('this document', mine.message.slice(15, -1)); if (r.otherDup != null) dup('the second document', r.otherDup); else if (r.otherDupUnnamed) box.append(fineLi('the second document repeats a key: its last value is the one compared')); }
  // (300 listed: say so -- 1,200 changes read as all of them listed)
  if (r.changes.length > 300) box.append(fineLi(`the first 300 listed`));
  // (arrays by position, as diff.js compares them: one item put in read as every one after it changed)
  if (r.changes.some((c) => c.parts.some((p) => p.index !== undefined))) box.append( // (an item's key too: $[0].a)
    fineLi(r.positional ? 'arrays too long or too unalike to align here are compared item by item, by position' : /* ("too unalike" was said of 300,000 items 99% alike: the alignment's work ran out) */ 'arrays are aligned by their items: one put in or taken out is one change (an added item\'s own number counted in the second document, the path to it in this one)'));
  // (a value that looks the same on both sides -- é composed and not, a
  // no-break space -- shown by its escapes: "café" → "café" said nothing)
  // (the preview's own cut mark, …, kept: "…xxx" read as in the value; a
  // value's own … is the same on both sides, so says nothing of the difference)
  const esc = (v) => String(v).replace(/[^\x20-\x7e…]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  // (two paths that look the same -- a key é composed and not, a no-break space -- shown by their escapes, as values are)
  const shownPaths = new Map();
  for (const c of r.changes.slice(0, 300)) { const k = looksPath(c.path); if (!shownPaths.has(k)) shownPaths.set(k, new Set()); shownPaths.get(k).add(c.path); }
  for (const c of r.changes.slice(0, 300)) {
    const li = document.createElement('li');
    li.className = 'diff-' + c.kind;
    let o = c.old, n = c.new;
    // (alike but for a character that draws nothing where it is -- a joiner, a selector, a tag, a braille blank: "pay\u200dpal"
    // → "paypal" read as no change -- that one shown by its escape, the letters round it as they are)
    { const NONE = /[\u034f\u17b4\u17b5\u180b-\u180d\u180f\u200c\u200d\u2065\u206a-\u206f\u2800\ufe00-\ufe0f\ufff9-\ufffb]|[\u{e0000}-\u{e0fff}]/gu, bare = (v) => String(v).replace(NONE, ''), plain = (v) => String(v).replace(/\u2800/g, ' ').replace(NONE, '');
      if (c.kind === 'changed' && o !== n && (bare(o) === bare(n) || plain(o) === plain(n))) { const show = (v) => String(v).replace(NONE, (m) => m.split('').map((u) => '\\u' + u.charCodeAt(0).toString(16).padStart(4, '0')).join('')); o = show(o); n = show(n); } }
    const looks = (v) => String(v).normalize('NFC').replace(LOOK_SPACE, ' ');
    // (and alike as shown: a "<U+200B>" typed and a real U+200B both read <U+200B>)
    // (both cut: alike as far as the shorter goes -- an 8-character mark and the 1 character it marks are cut at different places)
    const so = shownText(String(o)), sn = shownText(String(n)), m = Math.min(so.length, sn.length) - 1;
    if (c.kind === 'changed' && (looks(o) === looks(n) || so === sn || (so.endsWith('…') && sn.endsWith('…') && so.slice(0, m) === sn.slice(0, m) && (so.includes('<U+') || sn.includes('<U+'))) || (so.endsWith('…') && sn.endsWith('…') && (looks(so.slice(0, -1)).startsWith(looks(sn.slice(0, -1))) || looks(sn.slice(0, -1)).startsWith(looks(so.slice(0, -1))))))) { o = esc(o); n = esc(n); } // (a mark in it only: Arabic cut alike read as \u0645\u0631…)
    const value = c.kind === 'changed' ? `${shownText(String(o))} → ${shownText(String(n))}` : shownText(String(c.kind === 'added' ? n : o));
    // (the path's hidden characters shown -- a zero-width key read as "" -- and cut, as its values are)
    // (escaped as the path's own JSON string escapes, \u200b, as the worker writes \u202e: as <U+200B> it read as a key of that text)
    const alike = shownPaths.get(looksPath(c.path)).size > 1;
    // (a space not U+0020 alone escaped where none look alike: one no-break space escaped every letter of "日本 語")
    const path = ((s, k) => (s.length > k ? '…' + tail(s, k - 1) : s))((alike ? c.path.replace(/[^\x20-\x7e]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')) : c.path.replace(LOOK_SPACE, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'))).replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0')), alike ? 4000 : 300); /* (cut from the start, as Search's: at 300 from the end the changed key was the part cut) */ // (escaped: cut far later -- at 300 the difference, at the end, was cut off)
    // (path and values each isolated: an Arabic or Hebrew value drew "2 → 1" for 1 → 2, the arrow's sides swapped by the bidi algorithm)
    const bdi = (s, dir) => { const b = document.createElement('bdi'); b.textContent = s; if (dir) b.dir = dir; return b; }; // (the path left to right: $["مرحبا"] drew as ["مرحبا"]$)
    li.append(`${c.kind === 'added' ? '+' : c.kind === 'removed' ? '−' : '~'}\u00a0`, bdi(path, 'ltr'), ': ', ...(c.kind === 'changed' ? [bdi(shownText(String(o))), ' → ', bdi(shownText(String(n)))] : [bdi(value)])); // (no break after the glyph: a long path wrapped, leaving it alone)
    li.setAttribute('aria-label', `${c.kind} ${path}: ${value}`); // (the kind in words, not a glyph)
    // to the node (an added one is not in this document: to its parent)
    const at = c.kind === 'added' ? c.parts.slice(0, -1) : c.parts;
    li.title = c.kind === 'added' ? 'Show where it would be added' : 'Show in the document';
    actionable(li, () => { if (box.querySelector('.stale')) { tell('the document changed since — compare it again'); return; } showFrom('diffpanel', at); }, 'option'); // (as Validate's: its path another value since -- an item put in before it, $[1] was the one before)
    box.append(li);
  }
  // (one Tab stop for the list, the arrows within it: 300 rows were 300 Tabs to the next control)
  rovingRows([...box.querySelectorAll('li[role="option"]')]); listRole(box);
  // (no brackets read out; and the second document's caveat as general as its cause -- an alias or a map key was heard as ".inf … compared as null")
  announce([...box.querySelectorAll('li.sr-none')].map((li) => li === box.firstChild || !li.textContent.startsWith('(') ? li.textContent : li.textContent.slice(1, -1)).map((t) => (/^the second document holds what JSON cannot/.test(t) ? 'the second document holds what JSON cannot, compared as the converter reads it' : t)).join(' — '));
  if (box.firstElementChild) box.firstElementChild.scrollIntoView({ block: 'nearest' }); // (seen, as Validate's: under the panel's edge on a phone on its side)
  if (diffOther !== askedOther || $('difftext').value !== askedText) markDiffStale();
}
function toggleGraph() {
  // (the focus with it: from the tree into the graph, and back -- it fell to the page both ways)
  const a = document.activeElement, fromTree = a && ($('tree').contains(a) || $('tablepane').contains(a) || fromMenu()), inGraph = a && $('graphpane').contains(a);
  state.graphView = !state.graphView;
  if (state.graphView) state.tableView = false;
  $('graphpane').hidden = !state.graphView;
  $('tablepane').hidden = true;
  $('tree').hidden = state.graphView || state.tableView;
  if (state.graphView) { const p = refreshGraph(); if (fromTree) Promise.resolve(p).then(() => { if (state.graphView && !graph.focus()) $('graphpane').focus(); }); }
  else if (inGraph || fromTree) $('tree').focus();
  syncPressed(); saveView();
}
let graphSeq = 0;
// (deep, the graph starts 40 levels above the selection: a 990-deep chain
// drew 991 nodes, 188,338 px wide)
const GRAPH_SPAN = 40;
const graphGuess = () => (state.hasError && !yamlValuesOnly() ? deepOnly() || true : false); // (the limit's depth, or a guess)
async function refreshGraph(sel0) {
  if (!state.rootDesc) return;
  const sel = sel0 || state.selectedParts || [], seq = ++graphSeq, from = sel.slice(0, Math.max(0, sel.length - GRAPH_SPAN));
  let r; try { r = await ask('graph', { parts: from, maxNodes: 200, sel }); } catch { if (seq === graphSeq) graph.clear(); return; }
  if (seq !== graphSeq) return; // (a later one's drawn)
  // (an edit took the selection's path away: from the top -- 0 nodes were drawn, "starts 21 levels down")
  if (!r.nodes.length && sel.length) { try { r = await ask('graph', { parts: [], maxNodes: 200, sel: [] }); } catch { return; } if (seq !== graphSeq) return; graph.setModel({ ...r, sel: [], from: 0, guess: graphGuess() }); return; }
  graph.setModel({ ...r, sel, from: from.length, guess: graphGuess() });
}
// (deleted since, here or in another tab: kept nowhere, leaving asks again -- a reload lost it without a word; put back: kept)
function shelfHas(items) {
  shelfIds = new Set(items.map((it) => it.id));
}
const shelfSeen = () => { if ([keptIn, ...[...entryDocs.values()].map((e) => e.keptIn)].some((k) => k.ids().length)) shelfList().then(shelfHas, () => {}); };
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') shelfSeen(); }); // (the site's data cleared meanwhile: no message comes of it, and a document saved there only was left unasked)
const shelfAnew = () => { if (!$('shelfpanel').hidden) refreshShelf(); else shelfSeen(); };
onShelfChange(shelfAnew); // (a save or delete in another tab: this list shown again)
addEventListener('pageshow', (e) => { if (e.persisted) shelfAnew(); }); // (Back, the page kept as it was: another tab's word is not given to it, nor the answer to a list asked for as it was left -- "no saved documents" stood over the one just saved)
function toggleShelf() { const p = $('shelfpanel'); if (isCovered(p)) { focusPanel(p.id, true); return; } p.hidden = !p.hidden; if (!p.hidden) { if (matchMedia('(max-width: 700px)').matches && !$('search').hidden) closePanel('search'); /* (a phone: one panel -- the shelf stacked on the search's results) */ refreshShelf(); focusPanel('shelfpanel'); } syncPressed(); }
// (one list at a time, built after it is read: three saves in another tab
// at once listed 18 rows for 6; the row focused kept focused)
let shelfGen = 0;
// (the deleted, last first, each put back by Undo: one kept, a second delete lost the first)
const shelfUndos = [];
const UNDO_CHARS = 32 << 20; // (the deleted held for Undo, by size too: six 20 MB deletes held 115 MB; the latest always kept)
let shelfFocusId = null; // (put back: its row focused, not the list)
async function refreshShelf() {
  const box = $('shelflist'), g = ++shelfGen;
  box.dataset.next = box.dataset.prev = ''; // (a delete's neighbours: of that list only -- an Undo, another tab's delete, left them)
  // (by the document and the button, not the place in the list: a save in
  // another tab put the focus from "Delete b" on "Delete c", and Enter
  // deleted c)
  const f = box.contains(document.activeElement) ? document.activeElement : null;
  const had = f ? { id: f.dataset.id, x: f.classList.contains('x') } : null;
  let items, fail = null; try { items = await shelfList(); shelfHas(items); } catch (err) { fail = err; }
  if (g !== shelfGen) return;
  box.replaceChildren();
  const want = shelfFocusId; shelfFocusId = null;
  if (want) queueMicrotask(() => { const b = [...box.querySelectorAll('button')].find((x) => x.dataset.id === want && !x.classList.contains('x')); if (b) b.focus(); });
  else if (had) queueMicrotask(() => { const b = [...box.querySelectorAll('button')].find((x) => x.dataset.id === had.id && x.classList.contains('x') === had.x); if (b) b.focus(); else { box.tabIndex = -1; box.focus(); } }); // (gone: the list itself -- Enter on another's button opened or deleted it)
  if (fail) { box.append(fineLi('shelf: ' + fail.message)); return; }
  // (named, with its count: focused after a delete, a reader heard all its rows as its name)
  box.setAttribute('aria-label', `Saved documents: ${items.length}`);
  // (the last one deleted, put back by Undo: a slip of × lost a document)
  // (and each that could not be put back, its own: told to delete another for room, that one's Undo hid it -- out of reach)
  const last = shelfUndos[shelfUndos.length - 1];
  for (const rec of shelfUndos.filter((r) => r === last || r.stuck).reverse()) {
    const li = document.createElement('li'), u = document.createElement('button');
    u.textContent = `Undo delete of ${plainName(rec.name) || 'document'}`; u.title = u.textContent.length > 220 ? cutText(u.textContent, 220) + '…' : u.textContent; /* (a long name cut: the rows have theirs) */ u.dataset.id = rec === last ? 'undo' : 'undo ' + rec.id;
    u.addEventListener('click', async () => {
      const at = shelfUndos.indexOf(rec); if (at < 0) return; // (a second click while the first is under way)
      shelfUndos.splice(at, 1);
      // (under its own id: another tab's Undo of the same delete writes the same record, not a second)
      // (saved again since, the same bytes under its name: not a second row)
      try { const dup = await shelfSame(rec.name, rec.text, rec.kind || 'json', rec.bom, rec.id); if (dup.length) { shelfFocusId = dup[0]; tell(`${plainName(rec.name) ? saidName(rec.name) : 'document'} is on the shelf already`); } else { shelfFocusId = await shelfSave(rec.name, rec.text, rec.kind || 'json', { bom: !!rec.bom, savedAt: rec.savedAt, id: rec.id }); tell(`put back ${plainName(rec.name) ? saidName(rec.name) : 'document'}`); } } catch (err) { rec.stuck = true; shelfUndos.splice(at, 0, rec); const nm = plainName(rec.name) || 'document'; tell(err && err.name === 'QuotaExceededError' ? `${nm} not put back: the browser’s storage for this site is full — free some room (delete another document), then Undo its delete again` : `${nm} not put back: ${(err && err.message) || 'the browser refused it'} — Undo again to retry`); } // (not put back: kept to try again -- taken first, a full storage lost it, said as "shelf: ")
      await refreshShelf();
    });
    li.append(u); box.append(li);
  }
  if (!items.length) { box.append(fineLi('no saved documents')); return; }
  for (const it of items) {
    const li = document.createElement('li');
    // (its size and date seen, not in a tooltip a touch never shows; the whole name its tooltip -- a long one was cut)
    const load = document.createElement('button'); load.dataset.id = it.id; load.className = 'shelf-open';
    const nm = document.createElement('span'); nm.className = 'shelf-name'; nm.textContent = plainName(it.name) || 'document';
    const meta = document.createElement('span'); meta.className = 'shelf-meta'; meta.textContent = [typeof it.size === 'number' ? fmtBytes(it.size) : '', it.savedAt ? new Date(it.savedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' }) : ''].filter(Boolean).join(' · '); /* (no date kept: none said, not 1970) */ // (seconds: two saves in a minute were two rows alike)
    load.append(nm, ' ', meta); load.title = ((n) => (n.length > 200 ? cutText(n, 200) + '…' : n))(plainName(it.name) || 'document'); // (200: what Save keeps; an older entry's 20,000 were all in the tooltip)
    load.addEventListener('click', async () => {
      // (the one shown, unedited: no second entry -- Back showed it again)
      // (as it opened -- not "saved": after a Download, a Save as or a Format it said so over another text)
      // (not while another loads: "open already" was said, and that one then took its place)
      if (!loading && history.state && history.state.shelf === it.id && state.rootDesc && shelfOrigSeq === origSeq && state.orig != null && !(code && code.isEditor && code.hasChanges()) && (currentText() === state.orig || sameButCR(currentText(), state.orig))) { tell('that document is open already'); $('shelfpanel').hidden = true; syncPressed(); focusShownView(); return; }
      if (await openShelfEntry(it.id)) { $('shelfpanel').hidden = true; syncPressed(); focusShownView(); }
    });
    const del = document.createElement('button'); del.dataset.id = it.id; del.textContent = '×'; del.className = 'x'; del.setAttribute('aria-label', 'Delete ' + (plainName(it.name) || 'document'));
    del.addEventListener('click', async () => { const pressed = performance.now(), sib = (el) => el && el.querySelector('button.shelf-open') && el.querySelector('button.shelf-open').dataset.id, nextId = sib(li.nextElementSibling) || '', prevId = sib(li.previousElementSibling) || ''; const said = plainName(it.name) ? saidName(it.name) : 'document'; try { let rec = null; try { rec = await shelfLoad(it.id); } catch { /* (not read, so no Undo to offer: deleted all the same, unsaid) */ /* (and "again" once the words could be read: Enter held, or pressed twice at once, deleted it for good. By the press, not by when its read failed: a slow disk's second failure came 800 ms after the first) */ const was = Number(del.dataset.sure || -1); del.dataset.sure = String(performance.now()); if (was < 0 || pressed - was > 30000) /* (long after: the words are gone, a first press again) */ { tell(`not deleted: ${said} could not be read just now, so the delete could not be undone — press × again to delete it for good`); return; } if (pressed - was < 700) return; } await shelfDelete(it.id); const ok = rec && typeof rec.text === 'string'; let dropped = 0, big = false; if (ok) { shelfUndos.push(rec); let held = 0; for (const r of shelfUndos) held += r.text.length; while (shelfUndos.length > 1 && (shelfUndos.length > 20 || held > UNDO_CHARS)) { big = big || shelfUndos.length <= 20; held -= shelfUndos.splice(Math.max(0, shelfUndos.findIndex((r, i) => !r.stuck && i < shelfUndos.length - 1)), 1)[0].text.length; dropped++; } } tell(`deleted ${said} from the shelf${ok ? ' — Undo at the top of the list' : ''}${dropped ? ` (the oldest ${dropped === 1 ? 'delete' : dropped + ' deletes'} can no longer be undone: ${big ? 'too much to hold' : 'the last 20 are kept'})` : ''}`); /* (an Undo dropped was not said: a large document lost with no word) */ } catch (err) { tell('shelf: not deleted: ' + ((err && err.message) || 'the browser refused it')); } await refreshShelf(); const box = $('shelflist'); box.dataset.next = nextId; box.dataset.prev = prevId; /* (set after the list is redrawn: any other redraw clears them) */ if (box.querySelector('button')) { box.tabIndex = -1; box.focus(); } else $('shelfname').focus(); }); // (none left: the name field, not an empty list; the list itself: on the next row's button, a second Enter opened another document over the shown one) // (the focus was on the row deleted)
    li.append(load, del); box.append(li);
  }
}
// a shelf entry opened; its id kept in this entry's state, so a reload or a
// Back to it after one opens it again from the shelf -- an empty page said
// "opened before the page was reloaded", the document a click away
let shelfAsk = 0; // (two rows clicked at once: the last one's opens -- the first did, the second dropped unsaid)
async function openShelfEntry(id, quiet = false, nav = false) {
  const gen = loadGen, mine = ++shelfAsk; // (New while it is read: not wanted)
  let rec; try { rec = await shelfLoad(id); } catch (err) { if (quiet) return gen === loadGen ? { unread: err } : false; tell('shelf: ' + err.message); return false; }
  if (gen !== loadGen || mine !== shelfAsk) return false;
  // (its row too, if one is left with no document -- a click said "no longer on the shelf" and the row stayed)
  if (!rec) { try { await shelfDropOrphan(id); } catch { /* (gone too) */ } if (!quiet) { tell('that document is no longer on the shelf'); refreshShelf(); } return null; } // (null: gone -- a reload of it said "open it again", nowhere to)
  if (typeof rec.text !== 'string') { if (!quiet) tell('that shelf entry holds no document — it may be from an older version; delete it'); return false; }
  if (nav) navLoad = true; // (this entry's own: no new one)
  const ok = await loadText(rec.kind === 'jsonl' && rec.bom ? '\ufeff' + rec.text : rec.text, { name: rec.name ?? undefined, yaml: rec.kind === 'yaml', jsonl: rec.kind === 'jsonl', jsonlNamed: rec.kind === 'jsonl', bom: !!rec.bom });
  if (ok) { keptIn = new Kept(); keepOnShelf(keptIn, currentText(), id); history.replaceState({ ...history.state, shelf: id }, ''); shelfOrigSeq = origSeq; }
  // (reopened by a reload or a Back: said -- its edits since it opened are not kept, and it was shown as if they were)
  if (ok && quiet) tell(`reopened ${plainName(rec.name) || 'document'} from the shelf, as saved there`);
  return ok;
}
// (an entry not kept: from the shelf when it was opened from there, else said)
// (its node and view back too, as a reload of a link has them: $ and the tree were shown)
function notKeptOrShelf(id, hs = history.state, then = null) {
  const s = hs && hs.shelf;
  if (!s) { notKept(id); return; }
  openShelfEntry(s, true, true).then((ok) => {
    if (ok === null) { $('urlwarn').hidden = false; $('urlwarn').textContent = 'that document was opened from the shelf and is no longer there — deleted since'; return; }
    // (the shelf not read this time -- refused, not answering, another version's: "documents are kept only until then" was said of one still on it)
    if (ok && ok.unread) { $('urlwarn').hidden = false; $('urlwarn').textContent = `that document was opened from the shelf, which could not be read now: ${shelfError(ok.unread).replace(/^not saved: /, '')}`; return; }
    if (!ok) { notKept(id); return; }
    if (then) { then(true); return; }
    if (Array.isArray(hs.sel) && hs.sel.length) tree.select(hs.sel).catch(() => {});
    if (hs.view === 'table' && !state.tableView) toggleTable(); else if (hs.view === 'graph' && !state.graphView) toggleGraph();
  }, () => notKept(id));
}
// (a converted table: named as its JSON, as Download names it -- "d.csv" held JSON)
const shelfDefaultName = () => { const n = plainName(docName()).replace(/\.gz$/i, ''); return (state.kind !== 'yaml' ? n.replace(/\.(csv|tsv|tab|psv)$/i, '.json') : n) || 'document'; }; // (a pasted YAML's empty name: "/$^/" matched it -- ".json") // (the shelf holds it unzipped: d.json.gz was kept as "d.json.gz", as Download names it d.json)
let shelfNamed = null; // (the name the page put in the box, not one typed)
function doSaveShelf() {
  if (!state.len && !$('viewer').hidden) { tell('the document is empty — nothing in it to save'); return; }
  if (!state.len && loading) { tell(WAIT_LOAD); return; }
  if (!state.len) { tell('no document open — open one to save it to the shelf'); return; }
  $('shelfpanel').hidden = false;
  // (a converted table: named as its JSON, as Download names it -- "d.csv" held JSON)
  $('shelfname').value = shelfDefaultName(); // (its own name: Download's file-safe one had "Report_ Q1")
  shelfNamed = $('shelfname').value;
  refreshShelf();
  syncPressed();
  $('shelfname').focus();
  $('shelfname').select();
}
// (the browser's own words, where it has some: a quota error's message is
// empty -- "shelf: " was all that was said)
function shelfError(err) {
  if (err && err.name === 'QuotaExceededError') return 'not saved: the browser’s storage for this site is full — Download saves it as a file instead (a deleted document may not free its room until the browser compacts its storage)';
  return (err && err.message) || 'the browser refused it';
}
// the shelf's documents with this name and these bytes
async function shelfSame(name, text, kind, bom, but = null) {
  const out = [], size = textBytes(text);
  for (const it of await shelfList()) if (it.id !== but && plainName(it.name) === plainName(name) && (it.size === size || it.size === text.length) && (it.kind || 'json') === kind) { const r = await shelfLoad(it.id).catch(() => null); if (r && r.text === text && !!r.bom === !!bom) out.push(it.id); }
  return out;
}
async function doShelfSave() {
  if (!state.len) { tell('no document open — open, paste or drop one first'); return; }
  // (as it is shown, and at most 200 characters: hidden characters kept made two names look one; a 200,000-character name was its id and its row's title)
  const name = cutText(plainName($('shelfname').value), 200).trim() || shelfDefaultName(); // (the box left empty -- the Shelf button opened it, not Save to shelf: "document" for rt05.csv)
  // (a JSON Lines file unedited: its lines, as Download writes them -- reopened it was a .json array)
  // (an edited one's too: it came back a .json array)
  try {
    const doc = keptIn, kept = currentText(), lines = jsonlText(), asJsonl = lines != null, text = asJsonl ? lines : asLoaded(kept), kind = asJsonl ? 'jsonl' : state.kind, bom = asJsonl ? !!state.jsonlFrom.bom : !!state.bom;
    // (saved again unchanged, under its name: the row dated now, not a second
    // one -- two identical rows; another text under the name is another row)
    const { id, replaced } = await shelfSaveReplacing(name, text, kind, { bom, same: (a, b) => plainName(a) === plainName(b) });
    // (a pasted document has no name but this one: Download still wrote document.json, and a reload, which opens the
    // shelf's entry, shop.json. One with a name of its own keeps it)
    if ((!state.name ? !docName() : keptIn.named === state.name) && doc === keptIn && currentText() === kept) { keptIn.named = name; state.name = name; document.title = `json.place — ${docTitle()}`; }
    // (one opened from a link and edited: the link's address goes -- a reload opened the link again, the document
    // without the edits just saved, unsaid and unasked. Unedited, the address stays: it is the document's still)
    // (Back pressed as it saved: the entry is another document's by now, its text still to come -- a reload there opened this one)
    if (currentText() === kept && history.state && history.state.jp === shownEntry) putState(false, { ...history.state, shelf: id }, (location.hash || location.search) && state.orig != null && (origSeq !== cameSeq || (kept !== state.orig && !sameButCR(kept, state.orig))) ? location.pathname : undefined); // (the entry is on the shelf now: a reload reopens it -- it said "kept only until the page was reloaded")
    keepOnShelf(doc, kept, id); tell(replaced ? 'saved to shelf (in place of the same document)' : `saved to shelf as “${plainName(name).length > 60 ? cutText(plainName(name), 59) + '…' : plainName(name)}”`); /* (a new name: a new entry, said by its name -- read as a rename) */ refreshShelf();
  } catch (err) { tell('shelf: ' + shelfError(err)); }
}

// -- theme / help / tell ---------------------------------------------------
// (the page theme is the family's shared component, theme.js: Theme.mount below)
let tellTimer = null;
// (ms 0: it stays until hideTell(msg) or another message)
// (a message stays 4 s, one that says what went wrong or what to do 10 s;
// a pointer over it holds it; it cannot take the focus, and each is announced -- WCAG 2.2.1)
let tellMs = 0, tellHeld = false;
let tellCount = 0;
function tell(msg, ms0 = /^(could not|fix |bad |no |the |not |wait |repair failed|worker|paste |editing needs|that |too |clipboard)|^\w+: |\b(refused|failed|too large|could not)\b/i.test(msg) ? 10000 : 4000, heard = msg) { // (heard: the part not yet said to a screen reader)
  // (the worker failed: that stays said -- a later message, timed, gave way to
  // nothing, the page then silent)
  tellCount++;
  const ms = workerDead && msg === WORKER_DEAD ? 0 : ms0 && msg.length > 90 ? Math.max(ms0, 12000, msg.length * 60) : ms0; // (a long one -- all a Repair changed, 200 characters -- was gone in 4 s, half read; an export's 340, given 8 s, in less than a short one's 12)
  const el = $('tell'); el.textContent = msg; el.hidden = false; clearTimeout(tellTimer); tellMs = ms; tellAt = Date.now(); announce(heard);
  if (ms && !tellHeld) tellTimer = setTimeout(() => { if (workerDead && msg !== WORKER_DEAD) tell(WORKER_DEAD, 0); else el.hidden = true; }, ms); // (one coming while the pointer is over it: held too)
}
$('tell').addEventListener('pointerenter', (e) => { if (e.pointerType === 'touch') return; /* (a tap: no hover to hold for) */ tellHeld = true; clearTimeout(tellTimer); });
$('tell').addEventListener('pointerleave', () => { tellHeld = false; if (tellMs && !$('tell').hidden) tellTimer = setTimeout(() => { if (workerDead && $('tell').textContent !== WORKER_DEAD) tell(WORKER_DEAD, 0); else $('tell').hidden = true; }, 2000); }); // (the worker failed: that comes back)
function hideTell(msg) { const el = $('tell'), t = el.textContent; if (t === msg) el.hidden = true; else if (t.startsWith(msg + '; ')) el.textContent = t.slice(msg.length + 2); else if (t.endsWith(' — ' + msg)) el.textContent = t.slice(0, -(msg.length + 3)); } // (another said with it: that stays -- "converted from CSV … — … opens read-only" stood over the editor after Edit)
// (in the digits of the counts beside it -- en-US, the page's -- as one: once "67.0 KB · ١٢٬٥٢٠
// nodes" mixed two digit systems in one line under ar-EG)
const ONE_PLACE = { minimumFractionDigits: 1, maximumFractionDigits: 1 };
function fmtBytes(n) { return n < 1024 ? n.toLocaleString('en-US') + ' B' : n < 1048525 ? /* (not "1,024.0 KB": that is 1.0 MB) */ (Math.round(n / 102.4) / 10).toLocaleString('en-US', ONE_PLACE) + ' KB' : (Math.round(n / 104857.6) / 10).toLocaleString('en-US', ONE_PLACE) + ' MB'; }

// -- wiring ----------------------------------------------------------------
// (a modal dialog open: a press beside it keeps the focus in it -- the page behind takes no pointer, the focus went to the page, and Tab to the toolbar behind)
document.addEventListener('mousedown', (e) => { const dlg = [...document.querySelectorAll('body > .dialog')].find((d) => !d.hidden); if (dlg && !dlg.contains(e.target) && !(e.target.closest && e.target.closest('.dialog'))) e.preventDefault(); }, true);
$('open').addEventListener('click', () => $('file').click());
$('file').addEventListener('change', (e) => { picked = true; openFile(e.target.files[0]); e.target.value = ''; });
$('new').addEventListener('click', () => {
  const had = docOpen(), entry = shownEntry, edited = had && docUnsaved();
  newDoc(true);
  if ($('empty').hidden) return;
  $('emptyopen').focus(); // (focus on the start page, not the body -- its Open button: in the paste box, a Ctrl+V went into the box, not opened)
  // (said, and shown: pressed by mistake, the edits looked gone -- they are one Back away)
  if (had && entryDocs.has(entry)) tell(`new document — Back brings back the one before${edited ? ', with its edits' : ''}`, 8000); else announce('new document — open, paste or drop one');
});
$('format').addEventListener('click', () => { if (loading || haveDoc()) doFormat(false); }); // (loading: doFormat says to wait) // (no document: said, as Download says it -- it did nothing)
function doMinify() {
  if (state.kind === 'yaml' && !loading) tell('Minify is for JSON documents — export this one as JSON first'); // (a YAML document: nothing happened, unsaid)
  else if (loading || haveDoc()) doFormat(true);
}
$('minify').addEventListener('click', doMinify);
$('copy').addEventListener('click', doCopy);
$('download').addEventListener('click', doDownload);
$('sharebtn').addEventListener('click', doShare);
$('shareclose').addEventListener('click', () => closePanel('share'));
$('csv').addEventListener('click', doCSV);
$('yamlout').addEventListener('click', doExportYaml);
const waitLoad = () => { if (state.rootDesc) return false; if (loading) { tell(WAIT_LOAD); return true; } if (state.len && state.hasError && !$('viewer').hidden) { tell('nothing to show — the document holds no value: see the problems listed'); return true; } return false; }; // (comments or white space only: an empty pane opened, unsaid) // (a load running, nothing shown yet: not "no document open")
$('table').addEventListener('click', () => { if (state.tableView || (!waitLoad() && haveDoc())) toggleTable(); });
$('insight').addEventListener('click', toggleInsight);
$('insightclose').addEventListener('click', () => closePanel('insightpanel'));
$('schema').addEventListener('click', toggleSchema);
$('schemaclose').addEventListener('click', () => closePanel('schemapanel'));
$('schemadl').addEventListener('click', downloadSchema);
$('validatebtn').addEventListener('click', doValidate);
$('undo').addEventListener('click', doUndo);
// (a press on Undo or Redo leaves the focus in the editor: taken by the button,
// a phone's keyboard dropped at each undo; keys still reach them by Tab)
for (const id of ['undo', 'redo']) $(id).addEventListener('mousedown', (e) => e.preventDefault());
$('edit').addEventListener('click', onEditClick);
$('redo').addEventListener('click', doRedo);
$('repair').addEventListener('click', doRepair);
$('copyvalue').addEventListener('click', () => { if (!copyNode()) tell(state.rootDesc || loading ? 'nothing is selected — select a value first' : emptyOpen() ? 'the document is empty — nothing in it to copy' : 'nothing to copy — the document holds no value: see the problems listed'); }); // (no value there to select)
$('transform').addEventListener('click', toggleTransform);
$('transformclose').addEventListener('click', () => closePanel('transformpanel'));
$('jpathgo').addEventListener('click', runJsonPath);
$('jqgo').addEventListener('click', () => { if (jqStop) { jqStop(); return; } if (performance.now() - jqEnded < 300) return; /* (Stop, pressed as the answer came: it ran the filter again) */ runJq(); });
$('diff').addEventListener('click', toggleDiff);
$('diffclose').addEventListener('click', () => closePanel('diffpanel'));
$('diffgo').addEventListener('click', runDiff);
// (a schema file: dropped on the box, or picked with its button -- a keyboard could not load one)
function schemaFromFile(f, more = 0) {
  const sb = $('validatetext');
  if (f.type && !/^text\/|json|yaml/i.test(f.type)) { tell(`not a schema: ${saidName(f.name)} is ${f.type}`); return; }
  if (f.size > 5 * 1048576) { tell(`not a schema: ${saidName(f.name)} is ${(f.size / 1048576).toFixed(1)} MB`); return; }
  // (said at the drop: Validate then said "not JSON" of what the drop had taken)
  if (isYamlName(f.name)) { tell(`${saidName(f.name)} is YAML: the validator reads a JSON schema — open it as the document and use File → Export JSON first`); return; }
  // (by its text too: a .json or a .txt of YAML, a type of application/yaml)
  // (read as a document's bytes are, and what they were read as said: by f.text() a Windows-1252 schema's "Orléans" was
  // "Orl\ufffdans", and a valid document had errors; a UTF-16 one, as PowerShell writes, was "not JSON" in Firefox)
  Promise.all([f.arrayBuffer(), import('./wasm-parse.js').catch(() => null)]).then(([b, m]) => { const r = m ? m.utf8Text(new Uint8Array(b)) : { text: new TextDecoder().decode(b) }, t = r.text, enc = r.encoding === 'utf-8' ? ` — not valid UTF-8: ${r.badBytes.toLocaleString('en-US')} bad byte${r.badBytes === 1 ? '' : 's'} read as �` : r.encoding ? ` — not UTF-8: read as ${r.encoding}` : ''; if (/yaml/i.test(f.type) || (!/^[{[]/.test(t.charAt(afterComments(t))) && looksLikeYaml(t))) { tell(`${saidName(f.name)} is YAML: the validator reads a JSON schema — open it as the document and use File → Export JSON first`); return; } sb.value = t; sb.dispatchEvent(new Event('input')); sb.focus(); tell('schema from ' + saidName(f.name) + (more ? ` (the first of ${more + 1} files dropped)` : '') + enc, enc ? 8000 : undefined); }, () => tell('could not read ' + saidName(f.name)));
}
$('schemafile').addEventListener('click', () => $('schemafilein').click());
// (the schema edited since its result: marked as a document edit marks it -- "$.a must be string" stood under another schema, unmarked)
// (its own mark beside the document's: one hid the other, and taking it away left the document's change unmarked)
function schemaStale() {
  const vb = $('validateerrors'), old = vb.querySelector('.schemastale'), changed = validatedSchema != null && $('validatetext').value.trim() !== validatedSchema;
  if (!changed) { if (old) old.remove(); return; }
  if (!vb.children.length || old) return;
  const words = 'the schema changed since — validate it again', li = fineLi(words); li.classList.add('stale', 'schemastale'); vb.prepend(li); announce(words);
}
$('validatetext').addEventListener('input', schemaStale);
for (const id of ['validatetext', 'difftext']) $(id).addEventListener('input', noteTyped);
$('schemafilein').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) schemaFromFile(f); });
$('difffile').addEventListener('click', () => $('difffilein').click());
$('difffilein').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { setDiffOther({ file: f }, `${plainName(f.name)} · ${fmtBytes(f.size)}`, true); runDiff(); } });
$('difftext').addEventListener('paste', (e) => {
  const t = e.clipboardData.getData('text');
  if (t.length <= BIG_PASTE) return;
  e.preventDefault(); e.stopPropagation(); // (not into the box, nor the page's paste-to-open)
  setDiffOther({ text: t }, `the pasted ${fmtBytes(new Blob([t]).size)}`); // (bytes, as the status line counts)
});
$('difftext').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) { e.preventDefault(); $('diffgo').click(); } }); // (as the paste box's: nothing ran)
$('difftext').addEventListener('input', () => {
  if (diffOther) setDiffOther(null);
  // (a list of the text before: marked, as a document's edit marks it)
  markDiffStale();
});
function markDiffStale() {
  const box = $('diffresults');
  if (box.firstChild && !box.querySelector('.diff-stale')) { const li = fineLi('the second document changed since — Diff again'); li.classList.add('diff-stale'); box.prepend(li); announce(li.textContent); } // (announced, as the document's own edit is)
}
$('graph').addEventListener('click', () => { if (state.graphView || (!waitLoad() && haveDoc())) toggleGraph(); });
$('shelf').addEventListener('click', toggleShelf);
$('shelfclose').addEventListener('click', () => closePanel('shelfpanel'));
$('saveshelf').addEventListener('click', doSaveShelf);
$('shelfsave').addEventListener('click', doShelfSave);
// (a double click on a ×: the list is drawn again between its two presses, the Undo row put in at the top, and the second one
// was on the × of the document above -- deleted too, and its Undo alone shown. On Undo: the delete before put back as well)
// (300 ms at most: several deleted one after another at one spot, a press each 0.4 s, are one long multiple click to the browser --
// all but the first did nothing, unsaid)
let shelfClick = -Infinity;
$('shelflist').addEventListener('click', (e) => { const was = shelfClick; shelfClick = performance.now(); if (e.detail > 1 && shelfClick - was < 300 && e.target.closest('button:not(.shelf-open)')) { e.preventDefault(); e.stopPropagation(); } }, true);
// (the list by keys: Up/Down, Home/End between its documents, Delete deletes one -- Tab through every × was the only way)
$('shelflist').addEventListener('keydown', (e) => {
  const opens = [...$('shelflist').querySelectorAll('button:not(.x)')], a = document.activeElement, row = a && a.closest && a.closest('li'), i = row ? opens.findIndex((b) => row.contains(b)) : -1; // (from a row's x: that row -- it went to the first)
  if (e.key === 'Delete' && i >= 0 && document.activeElement.dataset.id !== 'undo') { e.preventDefault(); const x = document.activeElement.parentElement.querySelector('button.x'); if (x) x.click(); return; }
  // (the list focused after a delete: Down to the document after it, Up to the one before -- Down went to the Undo at the top)
  if (i < 0 && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { const box = $('shelflist'), id = e.key === 'ArrowDown' ? box.dataset.next : box.dataset.prev, b = id && opens.find((x) => x.dataset.id === id); box.dataset.next = box.dataset.prev = ''; if (b) { e.preventDefault(); b.focus(); return; } }
  const to = e.key === 'ArrowDown' ? i + 1 : e.key === 'ArrowUp' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? opens.length - 1 : null;
  if (to === null || !opens.length) return;
  e.preventDefault(); opens[Math.max(0, Math.min(opens.length - 1, i < 0 ? 0 : to))].focus();
});
$('shelfname').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doShelfSave(); } });
$('help').addEventListener('click', () => { if ($('helpbox').hidden) { $('helpbox').hidden = false; focusPanel('helpbox'); } else closePanel('helpbox'); }); // (closed by ? from inside: focus back to its opener, as Esc -- it fell to <body>)
$('helpclose').addEventListener('click', () => closePanel('helpbox'));
// (open again over the list it had: expanded again -- closing said it collapsed, nothing said it was back)
const searchShown = () => $('searchinput').setAttribute('aria-expanded', String($('searchresults').dataset.q === $('searchinput').value.trim() && [...$('searchresults').children].some((li) => li.tagName === 'LI' && !li.classList.contains('sr-none'))));
$('searchtoggle').addEventListener('click', () => { const p = $('search'); if (isCovered(p)) { focusPanel(p.id, true); return; } if (p.hidden && !state.rootDesc && !state.len && !loading) { tell(emptyOpen() ? 'the document is empty — nothing in it to search' : 'open a document first — Search looks through it'); return; } /* (an empty panel opened, as Ctrl+F does not) */ p.hidden = !p.hidden; if (!p.hidden) { if (matchMedia('(max-width: 700px)').matches && !$('shelfpanel').hidden) closePanel('shelfpanel'); /* (a phone: one panel, either way) */ searchShown(); $('searchinput').focus(); const q = $('searchinput').value.trim(); if (q && $('searchresults').dataset.q !== q) runSearch(q); } syncPressed(); });
$('searchclose').addEventListener('click', () => closePanel('search'));
$('searchreplace').addEventListener('click', () => { closePanel('search'); if (state.editMode && code && code.isEditor) code.find(); });
// (a repeated key's path reads its last member -- as JSON readers keep it --
// said when the key is one the document repeats: the earlier one selected,
// the copy named the other, unsaid)
// (by the worker: the path read as a path is -- each key its last member --
// another node than the one selected; a key repeated elsewhere is not this one's)
$('selpath').addEventListener('click', async () => {
  // (a key, then the path at once: the path before the edit was copied -- another value's, in the text now. The edits read
  // first, as Copy value does; a node whose path went is asked for after them, so two questions more: its answer is in)
  if (!loading && code && code.isEditor && !code.isFilling() && (flushing || formatRun || followP || descAsked || caretStep !== null || caretBusy || code.hasChanges())) {
    const gen = loadGen, seq = ++copySeq;
    try {
      for (let i = 0; i < 5; i++) { await flushEdits(); if (followP) await followP; if (!code.isEditor || !code.hasChanges()) break; }
      for (let i = 0; i < 2; i++) await ask('locate', { parts: [] });
      for (let i = 0; i < 3 && caretStep !== null; i++) { caretNow(); await caretBusy; if (caretStep !== null) await ask('locate', { parts: [] }); } // (the node just typed: the bar goes there a moment later)
      await caretBusy;
    } catch { /* (the worker gone: the path as shown) */ }
    if (gen !== loadGen || seq !== copySeq) return; // (another document, or another copy, since)
  }
  const sel = state.selectedParts || [], text = $('selpath').dataset.path || $('selpath').textContent;
  const norm = (p) => (p.index !== undefined ? { index: p.index } : { key: typeof p === 'object' ? p.key : p, ...(p.nth ? { nth: p.nth } : {}) });
  let rep = false;
  if (sel.some((p) => p.index === undefined)) {
    const r = await ask('lastParts', { parts: sel.map((p) => (p.index !== undefined ? { index: p.index } : { key: typeof p === 'object' ? p.key : p })) }).catch(() => null);
    rep = !!(r && r.parts) && JSON.stringify(r.parts.map(norm)) !== JSON.stringify(sel.map(norm));
  }
  copyText(text, rep ? 'path — the document repeats this key; a path to it reads its last one' : 'path'); // (the whole, not the shown end)
});
// (the graph's node is the tree's selection: Ctrl+C copies it as the tree's does -- it did nothing)
// (a selection elsewhere -- the editor's, left as it was -- is not the graph's: its copy went unsaid)
const graphSel = () => { const s = getSelection(); return !!s && !s.isCollapsed && !!String(s) && ($('graphpane').contains(s.anchorNode) || s.containsNode($('graphpane'), true)); };
// (the node in focus: the arrows move focus, and a reader heard that node -- the selection's was copied. Selected first, as Enter does)
$('graphpane').addEventListener('keydown', (e) => {
  if (!(modKey(e) && !e.shiftKey && keyLetter(e) === 'c' && !graphSel() && e.target.closest && !e.target.closest('.graph-head'))) return;
  const g = e.target.closest('[role="treeitem"]');
  if (g && g.jpParts && !g.classList.contains('selected')) { e.preventDefault(); Promise.resolve(tree.select(g.jpParts)).then((d) => { if (d) copyNode(); }, () => {}); return; }
  if (copyNode()) e.preventDefault();
});
$('tree').addEventListener('keydown', (e) => {
  // (a selection that is the selected node's own text -- the code view selects
  // it -- copies as the node: under a YAML alias that is its value, not "*b")
  if (modKey(e) && !e.shiftKey && keyLetter(e) === 'c' && isNodeSelection(String(getSelection())) && copyNode()) e.preventDefault();
});
// (a result of Search or JSONPath, marked by the arrows or clicked: Ctrl+C copies its value, selected first, as the
// graph's node -- it copied nothing, unsaid. Text selected, in the box or the list, stays the browser's own copy)
for (const [panel, inp, list, old] of [['search', 'searchinput', 'searchresults', 'the document changed — searching again'], ['transformpanel', 'jpathinput', 'transformresults', 'the document changed since — run it again']]) {
  $(panel).addEventListener('keydown', (e) => {
    if (!(modKey(e) && !e.shiftKey && keyLetter(e) === 'c')) return;
    const box = $(list), s = getSelection();
    if (e.target === $(inp) ? e.target.selectionStart !== e.target.selectionEnd : !box.contains(e.target)) return;
    if (s && !s.isCollapsed && box.contains(s.anchorNode)) return;
    const li = e.target === $(inp) ? box.querySelector('li.active') : e.target.closest('li');
    if (!li || !li.jpParts) return;
    e.preventDefault();
    if (box.dataset.stale || box.querySelector('.stale')) { tell(old); return; }
    Promise.resolve(tree.select(li.jpParts)).then((d) => { if (d) copyNode(); else tell('not in the document now — it was edited since this list was made'); }, () => {});
  });
}
// ('search' too: Esc in a type=search box empties it with no input event -- its old rows stood under the empty box)
// (Escape closes the panel, the query kept, as × does: the box's own Escape emptied it first, and its list with it)
$('searchinput').addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing) e.preventDefault(); });
for (const ev of ['input', 'search']) $('searchinput').addEventListener(ev, (e) => { clearTimeout(searchTimer); searchTimer = setTimeout(() => runSearch(e.target.value.trim()), 120); });
listKeys($('searchinput'), $('searchresults'), {
  // Enter before the debounced search ran: search the box's text now, then pick
  stale: () => $('searchinput').value.trim() !== ($('searchresults').dataset.q ?? ''),
  refresh: () => { clearTimeout(searchTimer); return runSearch($('searchinput').value.trim()); },
});
// Enter runs a transform's input, as its button does
// (Enter runs the query -- or, a match picked by Up/Down, goes to it; listKeys
// moves through the matches, as the search box's)
$('jpathinput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !$('transformresults').querySelector('li.active')) { e.preventDefault(); e.stopImmediatePropagation(); $('jpathgo').click(); } });
listKeys($('jpathinput'), $('transformresults'));
// (a match picked, then the query typed over: Enter runs the new query)
$('jpathinput').addEventListener('input', () => { for (const r of $('transformresults').querySelectorAll('li.active')) { r.classList.remove('active'); r.setAttribute('aria-selected', 'false'); } $('jpathinput').removeAttribute('aria-activedescendant'); });
// (Enter runs it, Shift+Enter a new line; the box grows with its lines)
$('jqinput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); runJq(); } });
// (one line, the button its own height, with it -- grown, the button stretched to 144 px; a value set from a script grows it too, on focus)
{ const grow = () => { const b = $('jqinput'); b.style.height = 'auto'; const h = b.scrollHeight + b.offsetHeight - b.clientHeight, max = parseFloat(getComputedStyle(b).maxHeight) || Infinity; b.style.height = h + 'px'; b.style.overflowY = h > max ? 'auto' : 'hidden'; $('jqgo').style.alignSelf = b.value.includes('\n') ? 'flex-start' : ''; }; $('jqinput').addEventListener('input', grow); $('jqinput').addEventListener('focus', grow); }
// (the problems list: Up/Down/Home/End move among its items, one Tab stop)
$('linttoggle').setAttribute('aria-controls', 'lintlist');
$('lintlist').addEventListener('keydown', (e) => {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const l = [...$('lintlist').children].filter((li) => li.getAttribute('role') === 'button'), i = l.indexOf(document.activeElement);
  if (!l.length) return;
  e.preventDefault();
  const n = e.key === 'Home' ? 0 : e.key === 'End' ? l.length - 1 : Math.max(0, Math.min(l.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
  for (const li of l) li.tabIndex = li === l[n] ? 0 : -1;
  l[n].focus();
});
$('linttoggle').addEventListener('click', () => { if ($('lint').hidden) { if (loading) tell(WAIT_LOAD); else if (haveDoc()) tell('no problems in this document', 4000); return; } /* (an all-clear: not an error's 10 s) */ /* (none: nothing to fold -- a press then hid the list the next problem made) */ $('lintlist').hidden = !$('lintlist').hidden; $('linttoggle').setAttribute('aria-expanded', String(!$('lintlist').hidden)); $('lint').classList.toggle('editing', !!state.editMode && !$('lintlist').hidden); if (!$('lintlist').children.length) renderLint(); /* (opened after a fix: its "no problems" row, empty until the next edit; rows already there kept, and the one Tab stop with them) */ }); // (as shown: no problems, nothing expanded)
$('emptyopen').addEventListener('click', () => $('file').click());
$('emptyurl').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('emptyurlgo').click(); } }); // (Enter in the box: it did nothing)
$('emptysample').addEventListener('click', () => loadText(SAMPLE, { name: 'sample.json' }));
// ("example.com/data.json": https:// before it -- read as a path on this page's site, "HTTP 404")
// (a local server -- localhost:8080/x.json, 127.0.0.1:5000 -- by http://: read
// as a scheme "localhost:", it failed as no address)
// (an address as typed -- a bare host, an IP address, a domain with no scheme -- its scheme added; a bare file name stays this site's)
function withScheme(v0, domains = true) { const v = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(v0) ? 'http://' + v0 : /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}(?::\d+)?(?:[/?#]|$)/.test(v0) ? 'https://' + v0 : v0; /* (a bare IP address: a host, not a path on this site) */ return (!domains && (!/^[^/\s:?#]+\.[a-z]{2,}:\d+(?:[/?#]|$)/i.test(v) || /^[^/\s:?#]+\.(?:json[c5l]?|geojson|ndjson|ya?ml|csv|tsv|txt|xml|html?|m?js|toml|gz):/i.test(v))) /* (a link's example.com:8080/x: a host and port, as before -- "example.com:" was read as a scheme) */ || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(v) || /^[./]/.test(v) || !/^[^/\s:?#]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(v) || /^[^/\s:?#]+\.(?:json[c5l]?|geojson|ndjson|ya?ml|csv|tsv|txt|webmanifest|xml|html?|m?js|toml|png|gz)(?:[?#]|$)/i.test(v) ? v : 'https://' + v; }
// (a document pasted into the box by mistake -- a token, a curl command -- was asked of this site's server as a path. With
// no scheme and no host, only a path or a file's name is one: "/x/y", "./x", "data.json")
function isAddress(v0) {
  const v = withScheme(v0);
  if (/^eyJ[\w-]*\./.test(v0)) return false; // (a JWT)
  if (/^https?:\/\//i.test(v0)) { try { return !!new URL(v0).hostname; } catch { return false; } } // (with its scheme: what the browser reads as one)
  // (its host a host: letters, digits, dots and dashes -- "token=x.abc" was looked up as one)
  const m = /^https?:\/\/(?:[^\s/?#@]*@)?([^/?#]*)/i.exec(v);
  if (m) return /^(?:\[[0-9a-f:.]+\]|[\p{L}\p{N}\p{M}._%-]+)(?::\d+)?$/iu.test(m[1]);
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) return !/\s/.test(v);
  // (on this site: a file's name by its known ending, or a path -- not base64's /9j/…==)
  return !/[\s"'{}<>\\]/.test(v) && (/^[^?#=]*\.(?:json[c5l]?|geojson|ndjson|ya?ml|csv|tsv|txt|webmanifest|gz)(?:[?#]|$)/i.test(v) || (/^\.{0,2}\//.test(v) && !/^\/9j\/|=$/.test(v.split('?')[0])));
}
// (an address as copied: in quotes or <…>, an unseen character before it, a slash or the colon of its scheme lost -- "https:/host/x?token=…"
// went to this site's server as a path, token and all)
function typedAddress(s) {
  const v = trimLink(s), m = /^(?:<([^<>]+)>|"([^"]+)"|'([^']+)'|“([^“”]+)”)$/.exec(v), w = m ? trimLink(m[1] ?? m[2] ?? m[3] ?? m[4]) : v;
  return (m && !isAddress(w) ? v : w).replace(/^(https?)(?::\/(?!\/)|:(?![/\d])|\/\/)/i, '$1://');
}
$('emptyurlgo').addEventListener('click', () => { const v0 = typedAddress($('emptyurl').value); if (!v0) { tell('type the address of a JSON or YAML file first'); $('emptyurl').focus(); return; } if (openOwnShare(v0)) return; if (!isAddress(v0)) { tell('not a web address, so nothing was sent — a document goes in the box above'); return; } /* ("hello world" was fetched as this site's /hello%20world: HTTP 404) */ loadUrl(withScheme(v0)); }); // (a bare file name -- robots.txt, data.json -- stays this site's file; example.com is a site)
$('paste').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); loadPasted($('paste').value); } });
$('pastego').addEventListener('click', () => loadPasted($('paste').value));
$('paste').addEventListener('input', (e) => { if (!$('paste').value) pasteTyped = false; else if (e.inputType && !/^insertFrom(?:Paste|Drop)/.test(e.inputType)) pasteTyped = true; });
// (a large paste: opened, not put in the box -- 60 MB set in it and read back
// took 22 s, the page frozen 16 s; the Diff box does the same)
$('paste').addEventListener('paste', (e) => { const t = e.clipboardData.getData('text'); if (t.length <= ($('paste').value ? BIG_PASTE : 1 << 16)) return; e.preventDefault(); e.stopPropagation(); const p = loadPasted(t), gen = loadGen; Promise.resolve(p).then((ok) => { if (!ok && gen === loadGen && t.length <= BIG_PASTE && t.trim() && !$('paste').value && $('paste').getClientRects().length) $('paste').value = t; }, () => {}); /* (it did not load: in the box, as it was before -- the box stood empty. Not one given up for New, a file or another paste: it came back into the box New had emptied) */ }); // (into the empty box: the browser lays a text box out whole -- 900 KB stood a slow computer's page still 9 s, 100 KB 1 s; opened at once instead, as a paste on the page is)

// (a drag that started in this page -- text moved within the editor, a
// tree label -- is the editor's or nothing: the overlay took it, and the
// dragged piece replaced the whole document)
let dragInside = false, dragText = false; // (dragText: a piece of the document's own text)
window.addEventListener('dragstart', (e) => { dragInside = true; const s = getSelection(), n = s && s.anchorNode; dragText = !!n && $('code').contains(n) && $('code').contains(e.target) && !(e.target instanceof Element && e.target.closest('input, textarea')); }); // (not a word of the editor's Find box)
window.addEventListener('dragend', () => { dragInside = false; });
// (the on-screen keyboard opening, the page shortened: a focused box in a
// panel was left under it -- the jq box on a landscape phone -- the panel
// scrolled to it)
// (and the keyboard's height kept as --kb: a toast at the bottom was drawn under it)
const kbHeight = () => { const v = window.visualViewport; document.documentElement.style.setProperty('--kb', Math.max(0, Math.round(innerHeight - v.height - v.offsetTop)) + 'px'); };
if (window.visualViewport) window.visualViewport.addEventListener('scroll', kbHeight);
if (window.visualViewport) window.visualViewport.addEventListener('resize', () => {
  kbHeight();
  const el = document.activeElement;
  if (el && el.closest && el.closest('.panel') && /^(INPUT|TEXTAREA)$/.test(el.tagName)) el.scrollIntoView({ block: 'nearest' });
});
// (a drag whose dragend never came: the next press in the page ends it)
window.addEventListener('pointerdown', (e) => { if (e.isTrusted) dragInside = false; }, true);
// (a drag with files in it is from outside, whatever was left set: a drag
// whose source left the page -- the tree rebuilt its rows mid-drag -- sent
// no dragend, and every file dropped after was ignored)
const fromPage = (e) => dragInside && !(e.dataTransfer && [...e.dataTransfer.types].includes('Files'));
// (a drag cancelled sent no dragleave, and the overlay stayed over the page,
// taking every click: hidden by the next pointer move or key -- none come
// during a drag. A timer after the last drag-over hid it while the pointer
// held still, and the drop after was lost)
window.addEventListener('dragover', (e) => { if (fromPage(e)) return; dragInside = false; e.preventDefault(); $('drop').hidden = false; });
for (const t of ['pointermove', 'pointerdown', 'keydown']) window.addEventListener(t, () => { if (!$('drop').hidden) $('drop').hidden = true; }, true);
window.addEventListener('dragleave', (e) => { if (e.relatedTarget === null) $('drop').hidden = true; });
// the first dropped item that is a file (null: folders only), as a drop on the page reads it
// (the items that are files, matched to files by order -- a text item beside them made the counts differ, the folder taken)
function fileEntries(dt) { const fl = dt.files, its = dt.items ? [...dt.items].filter((it) => it.kind === 'file') : []; if (its.length !== fl.length) return [...fl].map((f) => ({ f, file: true })); return its.map((it, i) => { const en = it.webkitGetAsEntry && it.webkitGetAsEntry(); return { f: fl[i], file: !en || en.isFile }; }); }
function firstFile(dt) { const es = fileEntries(dt); if (!es.length) return undefined; const e = es.find((x) => x.file); return e ? e.f : null; }
// (files dropped beside the one used: folders not counted -- "the first of 2 files" for a folder and a.json)
const otherFiles = (dt) => fileEntries(dt).filter((x) => x.file).length - 1;
// (the document's text dropped in a box of the page: the browser puts there what is drawn -- `"c": {…}` for a folded value, the
// lines on the screen for a long one -- and takes all of it out of the document. The box gets the text itself then, the document keeps it)
function textIntoBox(e) {
  const box = e.target; if (e.defaultPrevented || !(box instanceof Element) || !/^(?:INPUT|TEXTAREA)$/.test(box.tagName) || box.readOnly || box.disabled) return;
  const s = e.dataTransfer.getData('text/plain'), flat = (x) => x.replace(/\s+/g, ''); if (!s || (s.length < BIG_PASTE && flat(s) === flat(String(getSelection())))) return;
  e.preventDefault();
  const max = box.tagName === 'INPUT' ? INPUT_MAX : box.id === 'validatetext' ? 5 * 1048576 : BIG_PASTE;
  if (box.value.length + s.length > max) { tell(`not put in: ${fmtBytes(s.length)} is too much for this box (${max === INPUT_MAX ? '512 KB' : max > BIG_PASTE ? '5 MB' : '1 MB'} at most)`, 8000); return; }
  // (where it is let go, as the browser's own drop, and in place of nothing: a half-written filter marked in the box was gone)
  const cp = document.caretPositionFromPoint ? document.caretPositionFromPoint(e.clientX, e.clientY) : null, at = cp && cp.offsetNode === box ? Math.min(cp.offset, box.value.length) : box.selectionEnd;
  box.focus(); box.setSelectionRange(at, at);
  if (s.length > 1 << 14 || !document.execCommand('insertText', false, s)) { // (a long one line by line by the browser's command: 590 KB held Chromium for a minute)
     box.setRangeText(box.tagName === 'INPUT' ? s.replace(/\r\n?|\n/g, ' ') : s, at, at, 'end'); box.dispatchEvent(new Event('input', { bubbles: true })); }
}
window.addEventListener('drop', (e) => {
  if (fromPage(e)) { dragInside = false; if (dragText) textIntoBox(e); return; }
  // (onto the editor itself, the cover not up: the editor put it in -- in twice, this too)
  // (a file is opened, as a drop on the cover opens it)
  if (e.defaultPrevented && !e.dataTransfer.files.length && e.target && e.target.closest && e.target.closest('#code .cm-editor')) { $('drop').hidden = true; return; }
  $('drop').hidden = true;
  // (text onto a box other than the schema's -- jq's, JSONPath's, search: the
  // box's, as the browser puts it; it opened as the document, over the one shown)
  // (looked for under the "Drop to open" cover, which a real drag drops on;
  // put in as typed -- an Undo takes it out -- at the box's caret)
  e.preventDefault();
  // (a modal dialog open, dropped beside it: nothing -- the page behind takes no pointer, and text dropped there replaced the document, the dialog still open)
  { const dlg = [...document.querySelectorAll('body > .dialog')].find((d) => !d.hidden); if (dlg && !document.elementsFromPoint(e.clientX, e.clientY).some((el) => dlg.contains(el))) { tell('a dialog is open — drop onto it, or close it first'); return; } }
  if (!e.dataTransfer.files.length) {
    // (the top element only, the cover passed over: a box behind a panel -- the editor under Schema, the paste box under Help -- took it; and one that can be typed in: a read-only box -- the share link -- was written)
    const top = document.elementsFromPoint(e.clientX, e.clientY).find((el) => !el.closest('#drop'));
    const box0 = top && top.closest('input, textarea, [contenteditable]:not([contenteditable="false"])');
    if (box0 && (box0.readOnly || box0.disabled)) { tell('that box cannot be typed in — nothing was put in it'); return; } // (not opened over the document either)
    const box = box0;
    const dropped = e.dataTransfer.getData('text/plain');
    // (the editor: at the point dropped on, as a drop into text goes -- it went in at the caret)
    if (box && box.id !== 'validatetext' && box.id !== 'difftext' && dropped && box.isContentEditable) {
      box.focus();
      if (code.caretAt && box.closest('#code')) code.caretAt(e.clientX, e.clientY);
    }
    // (the diff box's own below: the drop replaces what it holds -- it was put after it, "{...}{...}")
    if (box && box.id !== 'validatetext' && box.id !== 'difftext' && dropped) { box.focus(); if (!document.execCommand('insertText', false, dropped) && 'setRangeText' in box) { box.setRangeText(dropped, box.selectionStart, box.selectionEnd, 'end'); box.dispatchEvent(new Event('input', { bubbles: true })); } return; }
  }
  // (onto the diff box: the second document -- it opened as the document, over the one shown)
  const db = $('difftext');
  if (db && !db.closest('[hidden]') && document.elementsFromPoint(e.clientX, e.clientY).includes(db)) {
    const f = firstFile(e.dataTransfer), dropped = e.dataTransfer.getData('text/plain');
    if (f === null) { tell('a folder cannot be read — drop a file'); return; } // ("Comparing against folder", then the browser's raw error)
    if (f) { const more = otherFiles(e.dataTransfer); setDiffOther({ file: f }, `${plainName(f.name)} · ${fmtBytes(f.size)}`, true); if (more) tell(`compared with ${saidName(f.name)} — the first of ${more + 1} files dropped`); runDiff(); return; }
    if (dropped) { db.value = dropped; db.dispatchEvent(new Event('input', { bubbles: true })); db.focus(); return; }
    tell('drop a file or text on the box to compare against it'); return;
  }
  // (onto the schema box: into it -- it opened as the document, over the one shown)
  const sb = $('validatetext');
  if (sb && !sb.closest('[hidden]') && document.elementsFromPoint(e.clientX, e.clientY).includes(sb)) {
    const f = firstFile(e.dataTransfer), dropped = e.dataTransfer.getData('text/plain');
    if (f === null) { tell('a folder cannot be read — drop a file'); return; } // ("Comparing against folder", then the browser's raw error)
    // (a schema is text: an image's bytes went into the box; a link alone emptied it; a 30 MB file took 12 s)
    if (f) {
      schemaFromFile(f, otherFiles(e.dataTransfer));
      return;
    }
    if (dropped) { sb.value = dropped; sb.dispatchEvent(new Event('input')); sb.focus(); return; }
    tell('drop JSON text or a .json file on the schema box'); return; // (a link alone opened as the document, over the one shown)
  }
  const files = e.dataTransfer.files;
  // (text or a link dragged in: no file -- said, it did nothing; several
  // files: the first opened, and said)
  // (a link dragged in: opened as Load URL does -- its address was read as a
  // document, "0 nodes · 2 problems", over the one shown)
  if (!files.length) {
    const t = e.dataTransfer.getData('text/plain'), u = (e.dataTransfer.getData('text/uri-list') || '').split(/\r?\n/).find((l) => /^https?:/i.test(l));
    const link = u || (t && /^https?:\/\/\S+$/i.test(t.trim()) ? t.trim() : '');
    if (link && openOwnShare(link)) return; // (this page's own link: opened, as a pasted one is)
    // (one on this device or its local network: not fetched -- a page's drag
    // carries any address, as a link does, and Load URL is the asking)
    const local = link && localTarget(link, location.href);
    if (local) tell(`the dropped link is an address on this device or its local network (${local}) — nothing was fetched; to open it, ${docOpen() ? 'press New and use Load URL there' : 'type it in the Load URL box'}`, 8000);
    else if (link) loadUrl(link);
    else if (t && t.trim()) loadPasted(t); else tell('nothing to open — drop a file');
    return;
  }
  // (a folder is no file to read: the first file is -- a folder first gave
  // "could not read the file", and nothing opened)
  const items = e.dataTransfer.items ? [...e.dataTransfer.items] : [];
  const isFile = [...files].map((f, i) => { const it = items.length === files.length && items[i], en = it && it.webkitGetAsEntry && it.webkitGetAsEntry(); return !en || en.isFile; });
  const real = [...files].filter((f, i) => isFile[i]);
  if (!real.length) { tell('a folder cannot be opened — drop a file'); return; }
  openFirst(real, files.length > 1 ? (n) => `${files.length} items dropped: ${n} opened (one at a time)` : null);
});
// (a paste its box cannot take: 20 MB in the Search box stood the page still for 10 s; a file or an image in a text box
// or the editor did nothing, unsaid. The paste box and Diff's take a large one their own way)
// (WebKit -- Safari -- keeps 524,288 characters of an <input>, the rest cut with no event and no word: a share link of 600,000
// pasted into Load URL was "damaged: cut short", a query ran as another. This page's own link is opened from the paste, whole)
const INPUT_MAX = 524288;
window.addEventListener('paste', (e) => {
  const el = e.target instanceof Element ? e.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])') : null;
  if (!el || !e.clipboardData) return;
  const t = e.clipboardData.getData('text'), n = t.length, no = (m) => { e.preventDefault(); e.stopPropagation(); tell(m, 8000); };
  if (!n) { if (e.clipboardData.files && e.clipboardData.files.length) no('not pasted: a file cannot go in here — drop it on the page, or press Open'); return; }
  if (!/^(INPUT|TEXTAREA)$/.test(el.tagName) || el.id === 'paste' || el.id === 'difftext') return;
  if (el.tagName === 'INPUT' && el.value.length - ((el.selectionEnd || 0) - (el.selectionStart || 0)) + n > INPUT_MAX) {
    // (stopped first: its own words, if it has any, are the ones to stand)
    if (el.id === 'emptyurl' && n <= URL_MAX + 1024 && !/\s/.test(t.trim())) { const own = typedAddress(t); if (own.startsWith(location.origin) && openOwnShare(own)) { e.preventDefault(); e.stopPropagation(); return; } }
    no(`not pasted: ${fmtBytes(n)} is too much for this box (512 KB at most)${$('empty').hidden ? '' : ' — a document goes in the box above'}`);
    return;
  }
  if (el.id === 'validatetext') { if (n > 5 * 1048576) no(`not pasted: ${fmtBytes(n)} is too much for a schema here (5 MB at most)`); } else if (n > BIG_PASTE) no(`not pasted: ${fmtBytes(n)} is too much for this box (1 MB at most)${$('empty').hidden ? '' : ' — a document goes in the box above'}`);
}, true);
window.addEventListener('paste', (e) => {
  // (a paste into any text control is its own -- the editor's is a
  // contenteditable, and its paste replaced the whole document)
  if (e.defaultPrevented) return;
  const el = document.activeElement, tag = el && el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || (el && el.isContentEditable)) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]:not([contenteditable="false"])')) return;
  // (Linux: a middle click pastes what is marked, anywhere on the desk -- on a row, a cell or a line it took the place of the
  // document open. Not asked for: a Ctrl+V is. On the start page it opens, as before)
  if (midPress && docOpen()) { e.preventDefault(); return; }
  // (a file copied, its name beside it as the text: the file -- its name opened as the document)
  const file0 = e.clipboardData.files && e.clipboardData.files[0], text0 = e.clipboardData.getData('text'), text = file0 && text0.trim().split(/[\\/]/).pop() === file0.name ? '' : text0;
  // (a link alone: fetched, as a dropped one is -- its address opened as a document)
  if (text && /^https?:\/\/\S+$/i.test(text.trim())) {
    e.preventDefault();
    const link = text.trim(), local = localTarget(link, location.href);
    if (openOwnShare(link)) return;
    if (local) tell(`the pasted link is an address on this device or its local network (${local}) — nothing was fetched; to open it, ${docOpen() ? 'press New and use Load URL there' : 'type it in the Load URL box'}`, 8000); else loadUrl(link);
    return;
  }
  // (a path pasted over an open document -- "$.hex" copied from somewhere: it
  // replaced the document with one of 5 B and "2 problems", unsaid. Gone to;
  // a query, or a place it has not, said and the document kept)
  const one = text ? text.trim() : '';
  // (not a YAML line -- "$.a: 1", "$[1]: x" are documents: ": " or a ":" at the end, outside a
  // bracketed key; "$.a:b", "$.time:12:30" are paths still)
  if (state.rootDesc && !one.includes('\n') && /^\$(?:[.[]|$)/.test(one) && !one.replace(/\[(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]*)\]/g, '').match(/:(?:[ \t]|$)/)) {
    e.preventDefault();
    let p = null;
    try { p = parsePath(one); } catch { /* a query, or not a path */ }
    if (!p) { tell('the pasted text is a JSONPath query, not a path to one place — to run it, use Transform; the document is kept', 8000); return; }
    const gen = loadGen;
    // (read as a link's path is: a repeated key its last member, a dotted number a key where an object is)
    heroParts(p).then((s) => ask('lastParts', { parts: s }).then((r) => (r && r.parts) || s, () => s)).then((s) => (gen === loadGen ? tree.select(s) : null)).then((d) => { if (d == null && gen === loadGen) tell('the pasted path is not one this document has — the document is kept', 6000); }, () => {});
    return;
  }
  // (a row or a button in focus, not the code: the paste is a document, in place of the one open -- meant for the value
  // selected, the whole went, unsaid. Said, with the way back, unless the load says something of its own)
  if (text && text.trim()) {
    e.preventDefault();
    const had = docOpen(), entry = shownEntry, n = tellCount;
    // (after the load's own note, which waits a turn: "opens read-only" of a large one went unsaid -- said with it)
    Promise.resolve(loadPasted(text)).then((r) => { const g = loadGen; if (r && had) setTimeout(() => {
      if (g !== loadGen) return;
      const own = $('tell').hidden || tellCount === n ? '' : $('tell').textContent, back = entryDocs.has(entry) ? 'Back brings back the one before' : '';
      if (!own) tell('opened the pasted text as a new document' + (back ? ` — ${back}` : ', in place of the one before') + (code.isEditor ? ' (to paste into the text, click in it first)' : ''), 8000);
      else if (back && (own.startsWith('opened what was inside') || own === roNote() || own === yamlSlowText())) tell(`${own}; the pasted text is a new document: ${back}`, 10000, `the pasted text is a new document: ${back}`);
    }, 30); }, () => {});
    return;
  }
  // (nothing as text -- an image, a file, a page's HTML alone: said; nothing happened)
  if (e.clipboardData.files && e.clipboardData.files.length) {
    e.preventDefault(); const f = e.clipboardData.files[0];
    // (an image copied: no document -- read as windows-1252 it was "2 problems")
    if (f.type && !/^text\/|json|yaml|csv|ndjson|gzip/i.test(f.type) && !/\.(json|jsonc|json5|geojson|jsonl|ndjson|ya?ml|csv|tsv|txt)(\.gz)?$/i.test(f.name || '')) tell(`nothing to open in what was pasted — it is ${f.type}, not text`); else openFile(f);
    return;
  }
  if (e.clipboardData.types && e.clipboardData.types.length) tell('nothing to open in what was pasted — copy the text itself');
});
let midPress = false; // (the last thing pressed was the middle button: its paste comes at the release)
for (const t of ['pointerdown', 'mousedown', 'keydown']) window.addEventListener(t, (e) => { midPress = e.button === 1; }, true);
// (an IME's Enter or Escape -- committing or cancelling a composition -- is
// the IME's: it saved the shelf entry, ran jq, closed the panel mid-word.
// Caught first, for every box; the editor's own handling left to it)
// (a menu open when Escape came -- ours or the site switcher's -- takes it:
// one Escape closed the menu and the panel under it)
let escMenu = false;
// (Enter or Space held on a control that moves the focus -- Edit to the editor, a menu's button to its first item: the key's
// own repeats went on where the focus had gone -- 21 line breaks typed at the document's start, unsaid; Format's menu opened
// and Pretty-print run)
let keyAt = null;
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  if (!e.repeat) keyAt = e.target; else if (keyAt && keyAt !== e.target) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
window.addEventListener('keydown', (e) => {
  // (a menu's own Escape only when the focus is in it or on its button: the
  // site switcher's, left open with the focus gone, held Escape everywhere)
  if (e.key === 'Escape') { const m = document.querySelector('[role="menu"]:not([hidden])'); escMenu = !!m && !!e.target && (m.contains(e.target) || (!!m.parentElement && m.parentElement.contains(e.target)) || (!!m.id && !!e.target.getAttribute && e.target.getAttribute('aria-controls') === m.id)); }
  if ((e.key === 'Enter' || e.key === 'Escape' || e.keyCode === 229) && (e.isComposing || e.keyCode === 229) && !(e.target && e.target.closest && e.target.closest('.cm-content'))) { if (e.key === 'Escape' && e.target.type === 'search') e.preventDefault(); /* (the box's own Escape emptied it: the words before the composition gone) */ e.stopImmediatePropagation(); } // (.cm-content: the editor's find box is a box as any other)
}, true);
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && (e.isComposing || e.keyCode === 229)) return; // (an IME's, in the editor -- a Mac names the key: the open panels closed as a word was cancelled)
  // a shortcut the editor (or any control) already took is its own: Ctrl+F in
  // the editor is the editor's find, not this page's search. (Escape below
  // still closes the page's panels whoever saw it first.)
  if (e.defaultPrevented && e.key !== 'Escape') return;
  // (an Escape the editor used -- its find box closed, its cursors made one: its
  // own; the Transform panel closed with it)
  // (its find box: Escape there is not marked taken, and the box is gone from
  // the page by now -- the target no longer inside #code)
  if (e.key === 'Escape' && e.target instanceof Element && (e.target.closest('.cm-panel') || ($('code').contains(e.target) && e.defaultPrevented))) return;
  const mod = modKey(e), k = keyLetter(e); // (keys.js: Cmd on a Mac, Ctrl elsewhere, not AltGr; the letter by its place on a non-Latin layout)
  const inDialog = () => !!document.querySelector('body > .panel.dialog:not([hidden])'); // (Ctrl+O and Ctrl+S under Diff's dialog: the document behind it opened over, downloaded)
  if (mod && e.shiftKey && (k === 'o' || k === 's')) return; // (the browser's own: Chrome's bookmarks, Firefox's screenshot and Edge's -- the file picker opened, the document was downloaded)
  if (mod && e.repeat && (k === 'o' || k === 's')) { e.preventDefault(); return; } // (held: one download, one picker -- 6 of each)
  if (mod && (k === 'o' || k === 's') && inDialog()) { e.preventDefault(); tell('a dialog is open — close it first'); return; } // (nothing, unsaid)
  if (mod && k === 'o') { e.preventDefault(); $('file').click(); }
  // (no document open: the browser's own find -- the page's words, the
  // questions; ours searched an empty document and said nothing)
  // (in a modal dialog -- Diff's -- the browser's own find: ours opened outside it, both open)
  // (a dialog open, wherever the focus -- a click on its text left it on the page: the search opened behind it, inert)
  else if (mod && k === 'f' && (state.rootDesc || state.len) && !document.querySelector('body > .panel.dialog:not([hidden])')) {
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body && !$('search').contains(document.activeElement)) opener.set('search', document.activeElement);
    $('search').hidden = false; searchShown(); syncPressed(); $('searchinput').focus();
    // (results left out while it was closed: this document's, now)
    const q = $('searchinput').value.trim(); if (q && $('searchresults').dataset.q !== q) runSearch(q);
  }
  else if (mod && k === 's') { e.preventDefault(); doDownload(); }
  else if (mod && !e.shiftKey && k === 'z' && code && preRepair && (code.isEditor ? $('code').contains(document.activeElement) || (!isTextControl(document.activeElement) && currentText() === preRepair.after) : !isTextControl(document.activeElement))) { e.preventDefault(); undoRepair(); } // (a box's own Ctrl+Z is its typing's; the editor's, past its own history -- it undid nothing, and let the key by)
  // (the editor's own Undo/Redo from the tree or a panel -- as the buttons: a Repair's Ctrl+Z did nothing unless the editor had the focus)
  else if (mod && k === 'z' && code && code.isEditor && !$('code').contains(document.activeElement) && !isTextControl(document.activeElement)) { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
  else if (mod && !e.shiftKey && k === 'y' && code && code.isEditor && !$('code').contains(document.activeElement) && !isTextControl(document.activeElement)) { e.preventDefault(); doRedo(); }
  else if (mod && e.shiftKey && k === 'm') { e.preventDefault(); doMinify(); }
  else if (mod && e.shiftKey && k === 'c') { e.preventDefault(); doCopy(); }
  else if (e.key === 'Escape') {
    if (escMenu) return;
    // (the innermost first: Help over a panel closes alone, the focus back to
    // what opened it -- one Escape closed both, the focus to the tree)
    if (!$('helpbox').hidden) { closePanel('helpbox'); { const p = lastPanelFocus && lastPanelFocus.isConnected && lastPanelFocus.closest('.panel'); if (p && !p.hidden && !p.contains(document.activeElement)) lastPanelFocus.focus(); } return; } /* (a panel under Help: the focus back where it was in it -- Share's link box, Schema's text, Shelf, Insight -- not on the toolbar outside it) */ // (a dialog under Help: the focus back in it, not on the toolbar outside it)
    const inPanel = Object.keys(PANEL_BUTTON).find((id) => $(id).contains(document.activeElement));
    if (loadStoppable && loadDone && !inPanel && !Object.keys(PANEL_BUTTON).some((id) => !$(id).hidden)) { /* (panels open: closed first, as before; the next Escape stops) */ worker.postMessage({ cmd: 'abortFetch', why: 'stopped' }); loadStoppable = false; return; } // (a link fetching over an open document: stopped, as the start page's Stop does)
    // (a repair stops from outside the panels -- after a menu, Help, the
    // editor's find bar: those close first, as before it ran)
    // (a jq run stops with its panel: its Stop was in it)
    if (jqStop && (!inPanel || inPanel === 'transformpanel')) jqStop();
    const back = inPanel && (opener.get(inPanel) || openerOf($(PANEL_BUTTON[inPanel])));
    if (inPanel) $(inPanel).hidden = true, syncPressed(); else closePanels(); // (the panel the focus is in; from outside them, all)
    if (inPanel === 'search') { $('searchinput').setAttribute('aria-expanded', 'false'); $('searchinput').removeAttribute('aria-activedescendant'); } // (collapsed with its panel, as closePanel does)
    if (back && back.isConnected && back.getClientRects().length > 0) back.focus(); // (shown: offsetParent is null for a fixed one too)
    else if (inPanel) focusShownView(); // (the view on screen: the tree is hidden under Table and Graph -- focus fell to the page)
  }
  // (? presses the ? button: the family's theme.js owns that key on every site)
});
// a panel closed by its ×: the focus back to who opened it (it fell to the page)
function closePanel(id) {
  const p = $(id), inside = p.contains(document.activeElement);
  p.hidden = true; syncPressed();
  if (id === 'transformpanel' && jqStop) jqStop(); // (× too: as Escape)
  // (its combobox collapsed with it: Escape left aria-expanded true over a hidden list)
  if (id === 'search') { $('searchinput').setAttribute('aria-expanded', 'false'); $('searchinput').removeAttribute('aria-activedescendant'); }
  if (!inside) return;
  const back = opener.get(id) || openerOf($(PANEL_BUTTON[id]));
  if (back && back.isConnected && back.getClientRects().length > 0) back.focus(); else focusShownView();
}
// (the view shown, focusable: the tree hidden under the table, its focus()
// did nothing -- and the focus fell to <body>)
// (the graph's pane takes the focus too: with nothing to scroll it took none; the start page's is its Open button, as New's)
$('graphpane').tabIndex = -1;
function focusShownView() {
  if (!$('empty').hidden) { $('emptyopen').focus(); return; }
  if (state.graphView && graph.focus()) return;
  for (const id of ['tree', 'tablepane', 'graphpane', 'code', 'sharebtn']) {
    const el = $(id); if (!el || el.getClientRects().length === 0) continue;
    el.focus(); if (document.activeElement === el || el.contains(document.activeElement)) return;
  }
}
function closePanels() { $('search').hidden = true; $('searchinput').setAttribute('aria-expanded', 'false'); $('searchinput').removeAttribute('aria-activedescendant'); $('helpbox').hidden = true; $('share').hidden = true; $('insightpanel').hidden = true; $('schemapanel').hidden = true; $('transformpanel').hidden = true; $('diffpanel').hidden = true; $('shelfpanel').hidden = true; syncPressed(); } // (the toggles told: Escape left Search, Transform, Insight "pressed")

const SAMPLE = JSON.stringify({
  name: 'json.place', kind: 'viewer', private: true,
  limits: { upload: false, maxDocumentMB: MAX_TEXT / 1048576 },
  views: ['code', 'tree'],
  sample: { id: 9001111111140993, note: 'a big integer kept exactly', tags: ['json', 'viewer'], nested: { ok: true, when: null } },
}, null, 2);

Theme.mount($('theme')); // the family's shared theme toggle (theme.js boots the page theme before paint)
Switcher.mount($('siteswitch'), 'json.place'); // the family site switcher (switcher.js)
// after the switcher, whose width the row's room depends on
createMenus(document.querySelector('#tb .tools'));
createFold({ row: document.querySelector('#tb .tools'), more: $('more'), btn: $('morebtn'), panel: $('morepanel') });
initA11y();
if ('serviceWorker' in navigator) {
  // (a copy that could not be kept -- no room, the install refused -- said
  // where the page promised one: "works offline" stood, and offline it was not)
  const noOffline = (why) => { const o = $('offlineword'); if (o) o.textContent = `not kept for offline use here (${why})`; };
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const w = reg.installing;
    if (w && !reg.active) w.addEventListener('statechange', () => { if (w.state === 'redundant' && !reg.active && !reg.installing && !reg.waiting) noOffline('no room, the files did not load, or an update arrived meanwhile — tried again next visit'); });
  }).catch((err) => noOffline(err && err.name === 'SecurityError' ? 'this browser blocks site storage here — allow it for json.place to keep a copy' : 'it could not be set up — tried again next visit')); // (storage blocked: "tried again" could not help)
  // (another version's worker took this tab over -- a tab opened since, the
  // device offline: the files this page loads later come from that version's
  // copy -- jq's from v2 under a v1 page, nothing said. Said now)
  // (a file did not load and the worker gave the copy it keeps, of another version than this page: said)
  navigator.serviceWorker.addEventListener('message', (e) => { const v = e.data && e.data.keptVersion; if (v && myVersion !== 'dev' && v !== myVersion && versionDismissed !== myVersion) (e.data.unsure ? fetch('./version.txt', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((t) => t.trim() === myVersion, () => false) : Promise.resolve(true)).then((mine) => { /* (unsure: whose file is not known -- a page older than the live version has its own note) */ if (mine) updateNote(myVersion, 'A file of json.place did not load, and one of another version kept on this device runs in its place: some things may not work. Reload this tab'); }); });
  let hadController = !!navigator.serviceWorker.controller;
  // (the version it serves read from its page -- the cached one offline, the live one online: a v1 worker that served this
  // v2 page, then v2's took over, said "updated" over the version shown; noted by that version, so × keeps it dismissed)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const had = hadController; hadController = true;
    if (!had || myVersion === 'dev') return;
    const say = (v) => { if (v !== myVersion && v !== versionDismissed) updateNote(v); }; /* (its page not read -- refused, unstamped: another version took over all the same, said) */
    fetch('./index.html', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).then((h) => say((/<meta name="jp-version" content="([0-9a-f]{16})">/.exec(h) || [])[1] || 'another'), () => say('another'));
  });
  // (online: the offline copy brought to this version, once the page is up)
  // (a page the worker did not serve -- a first visit: the install fetching every file now -- not asked: each fetched a third time)
  if (navigator.onLine && navigator.serviceWorker.controller) setTimeout(() => navigator.serviceWorker.ready.then((r) => r.active && r.active.postMessage('refresh')).catch(() => {}), 1000);
}
// (a tab left open, a newer json.place live: said when the tab is shown again
// and each half hour, at most once in 10 minutes -- its later files, a
// worker or a library loaded on first use, come from the newer one. By the
// build's name (stamp-version.sh), not by the service worker's taking over:
// that was said to a tab already on the new version, and not at all when
// sw.js was the same. The offline copy brought up to date with it)
const myVersion = document.querySelector('meta[name="jp-version"]')?.content || 'dev';
let versionAsked = 0;
// (soon: before a command whose worker or library may load a later file -- once a minute)
async function checkVersion(soon = false) {
  if (myVersion === 'dev' || !navigator.onLine || document.visibilityState !== 'visible' || $('updatenote')) return;
  if (Date.now() - versionAsked < (soon === true ? 60 * 1000 : 10 * 60 * 1000)) return;
  versionAsked = Date.now();
  let live; try { const r = await fetch('./version.txt', { cache: 'no-store' }); if (!r.ok) return; live = (await r.text()).trim(); } catch { return; }
  if (!/^[0-9a-f]{16}$/.test(live) || live === myVersion || live === versionDismissed) return;
  updateNote(live);
  if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then((reg) => reg && reg.update()).catch(() => {});
}
document.addEventListener('visibilitychange', checkVersion);
setInterval(checkVersion, 30 * 60 * 1000);
boot();
window.__jpStarted = true; // (js/boot-check.js: the modules linked and ran)
// print: the document's text, whole (css/style.css @media print), up to 2 MB
// -- the views drew only the rows in sight, one page of them, under the
// toolbar. No document: the page as it is
const PRINT_MAX = 2 * 1048576;
// (characters, not UTF-16 units: an emoji is one -- 1M of them said "2,097,151 of 2,097,174")
function chars(t, end) { let n = end; for (let k = 0; k < end; k++) { const c = t.charCodeAt(k); if (c >= 0xd800 && c < 0xdc00 && k + 1 < end) { const d = t.charCodeAt(k + 1); if (d >= 0xdc00 && d < 0xe000) { n--; k++; } } } return n; }
addEventListener('beforeprint', () => {
  const t = state.rootDesc || state.len ? currentText() : '';
  document.documentElement.classList.remove('printing-doc'); $('printdoc').textContent = ''; // (an afterprint a browser skipped: the closed document printed)
  if (!t) return;
  // (direction controls shown by code point, as the tree shows them: U+202E printed
  // the rest of the line backwards, "USD 0001" as 1000 -- the paper said another thing)
  const cut = PRINT_MAX - (t.length > PRINT_MAX && /[\ud800-\udbff]/.test(t[PRINT_MAX - 1]) ? 1 : 0); // (not half an emoji)
  // (its line ends \n: a CR alone breaks no line there -- an old Mac file printed as one paragraph)
  const p = toLF(t.length > PRINT_MAX ? t.slice(0, cut) : t).replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, (c) => '<U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '>');
  $('printdoc').textContent = t.length > PRINT_MAX ? p + `\n\n… (the first ${chars(t, cut).toLocaleString('en-US')} of ${chars(t, t.length).toLocaleString('en-US')} characters printed — Download for the whole document)` : p;
  document.documentElement.classList.add('printing-doc');
});
addEventListener('afterprint', () => { document.documentElement.classList.remove('printing-doc'); $('printdoc').textContent = ''; });
// (dismissed: not said again for that version -- the next command a minute on brought it back)
let versionDismissed = null;
function updateNote(live, why = 'json.place was updated. Reload this tab to use the new version') {
  if ($('updatenote') || $('endednote')) return; // (not over what was lost: said at the next look)
  const p = document.createElement('p');
  p.id = 'updatenote'; p.className = 'updatenote'; p.setAttribute('role', 'status');
  p.textContent = why + (unsaved() ? ' — save or download your edits first. ' : '. ');
  const b = document.createElement('button'); b.type = 'button'; b.textContent = 'Reload';
  // (sw.js: this reload waits for the network -- told first, and answered: the page load could reach it before the word. Still
  // here -- refused, to save first -- the next one does not wait so: said once the question is closed)
  b.addEventListener('click', () => {
    // (Firefox: once "leave the page?" was answered with stay, location.reload() does nothing more in that tab -- the edits saved, as the note asks, and Reload pressed again: nothing, unsaid. The browser's own reload works)
    const load = () => { location.reload(); if (p.dataset.stayed) tell('if this tab does not load again now, reload it with the browser: F5, or Ctrl/Cmd+R', 12000); };
    const w = navigator.serviceWorker && navigator.serviceWorker.controller; addEventListener('beforeunload', () => setTimeout(() => setTimeout(() => { p.dataset.stayed = '1'; if (w) w.postMessage('stay'); }, 300), 0), { once: true });
    if (!w) { load(); return; }
    let went = false; const go = () => { if (!went) { went = true; load(); } }, ch = new MessageChannel();
    ch.port1.onmessage = go; setTimeout(go, 1000); w.postMessage('reload', [ch.port2]);
  });
  const x = document.createElement('button'); x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Dismiss');
  x.addEventListener('click', () => { versionDismissed = live; const had = p.contains(document.activeElement); p.remove(); if (had) focusShownView(); }); // (the button in focus goes with it)
  p.append(b, x);
  document.body.append(p);
}
