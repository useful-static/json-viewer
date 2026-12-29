// json.place local shelf (M3): documents saved in IndexedDB, on-device only.
// Nothing is uploaded; the shelf is a private local library to reopen later.
const DB = 'jsonplace', STORE = 'docs', META = 'meta';

// (version 2: a "meta" store -- each document's name, kind, size and date --
// so a list reads no text; version 1's records get theirs on the upgrade)
// (one request at a time: a second open queued behind one blocked by another
// tab got no blocked event of its own -- Save waited, saying nothing, then
// saved after; now it is refused with the first, until that one opens)
let blocked = null;
function open() {
  if (blocked) return Promise.reject(blocked);
  let settled = false;
  return new Promise((res, rej) => {
    // (none: a private window, or storage turned off -- said, not "reading 'open'")
    // (blocked, its getter throws -- cookies off for the site: the browser's
    // "Access is denied for this document" said nothing of the shelf)
    let idb = null; try { idb = globalThis.indexedDB; } catch { /* (blocked) */ }
    if (!idb) { rej(new Error(OFF)); return; }
    let r; try { r = idb.open(DB, 2); } catch (err) { rej(said(err)); return; }
    // (no answer at all: said -- Save and the list both stood silent. An upgrade, which reads every document, may take longer)
    const t = setTimeout(() => { settled = true; rej(new Error('the browser’s storage for this site has not answered — try again, or reload the page')); }, 10000);
    r.onupgradeneeded = () => {
      clearTimeout(t);
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META, { keyPath: 'id' });
        const tr = r.transaction, meta = tr.objectStore(META);
        tr.objectStore(STORE).openCursor().onsuccess = (e) => {
          const cur = e.target.result;
          if (!cur) return;
          meta.put(metaOf(cur.value));
          cur.continue();
        };
      }
    };
    r.onsuccess = () => {
      clearTimeout(t);
      if (settled) { blocked = null; r.result.close(); return; } // (refused already: blocked)
      r.result.onversionchange = () => r.result.close(); // (a newer version in another tab: this one's let go)
      res(r.result);
    };
    r.onerror = () => { clearTimeout(t); if (settled) blocked = null; rej(said(r.error)); };
    // (another tab holds an older version open: it waited, saying nothing)
    r.onblocked = () => { clearTimeout(t); settled = true; rej(blocked = new Error('the shelf is open in another tab of an older json.place — reload that tab')); };
  });
}
const OFF = 'the shelf needs the browser’s storage for this site, which is off or blocked here (a private window, or cookies blocked for this site) — viewing, editing and sharing still work';
// (the browser's words for a database it will not open, said as what to do)
function said(err) {
  if (err && err.name === 'VersionError') return new Error('a newer json.place changed the saved documents — reload this tab');
  if (err && (err.name === 'SecurityError' || /denied/i.test(err.message || ''))) return new Error(OFF);
  if (err && err.name === 'UnknownError') return new Error('the browser could not open its storage for this site — viewing, editing and sharing still work'); // ("Internal error opening backing store")
  return err || new Error('the shelf could not be opened');
}
// (the other tabs' shelf lists told of a save or a delete here: an open list
// in another tab said "no saved documents" after one was saved)
// (Firefox, cookies blocked for the site: a SecurityError here -- the module failed, and the whole page with it)
let chan = null;
try { if (typeof BroadcastChannel === 'function') chan = new BroadcastChannel('jp-shelf'); } catch { /* (storage refused: this tab alone) */ }
export function onShelfChange(fn) { if (chan) chan.onmessage = () => fn(); }
const changed = () => { try { if (chan) chan.postMessage('changed'); } catch { /* (closed) */ } };
// (size in UTF-8 bytes, as a file's: its characters were said as bytes -- 14 B for 26)
export const textBytes = (s) => { let n = 0; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); n += c < 0x80 ? 1 : c < 0x800 ? 2 : c >= 0xd800 && c < 0xdc00 && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00 ? (i++, 4) : 3; /* (a pair 4; a lone half U+FFFD's 3, as TextEncoder) */ } return n; };
const metaOf = (d) => ({ id: d.id, name: d.name, kind: d.kind || 'json', savedAt: d.savedAt, size: textBytes(d.text || '') });
// one transaction: its request's result once it commits. A transaction that
// aborts -- the disk full (QuotaExceededError aborts it, firing no error
// event on it) -- rejects with its error too; the database closes either way.
async function tx(mode, fn, stores = STORE) {
  const db = await open();
  try {
    return await new Promise((res, rej) => {
      // (its database there, a store of it not: the browser's "Failed to execute 'transaction' …" said nothing to do)
      let t; try { t = db.transaction(stores, mode); } catch (err) { rej(err && err.name === 'NotFoundError' ? new Error('the shelf’s storage on this device is damaged and cannot be read — viewing, editing and sharing still work') : err); return; }
      const out = fn(typeof stores === 'string' ? t.objectStore(stores) : stores.map((n) => t.objectStore(n)));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
      // (a failed request: its error -- the transaction's is still null then,
      // set as it aborts next)
      t.onerror = (e) => rej((e.target && e.target.error) || t.error || new Error('the shelf could not be read'));
      t.onabort = () => rej(t.error || new Error('not saved: the browser refused it'));
    });
  } finally { db.close(); }
}

// kind: 'yaml' | 'json' | 'jsonl' (a record saved before kinds is JSON; 'jsonl', a JSON Lines file's own lines). (The id: two
// saves of one name in one millisecond are two documents, not one.)
// (id: an Undo puts a document back under its own -- two tabs' Undo of one
// delete wrote two copies; the same key twice is one)
// (saved to the shelf: asked to be kept from the browser's eviction under
// storage pressure -- not asked, the shelf and the offline copy could go
// unsaid. Once a page; the browser may say no or ask)
let persistAsked = false;
function askPersist() {
  if (persistAsked) return; persistAsked = true;
  try { const s = globalThis.navigator && navigator.storage; if (s && s.persisted && s.persist) s.persisted().then((p) => p || s.persist()).catch(() => {}); } catch { /* (none here) */ }
}
export async function shelfSave(name, text, kind = 'json', { bom = false, savedAt = Date.now(), id: keep = null } = {}) { // (savedAt: an Undo of a delete puts back its own date)
  const id = keep || (name || 'document') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const doc = { id, name: name || 'document', text, kind, savedAt, ...(bom ? { bom: true } : {}) }; // (a BOM file's mark kept: reopened, Download wrote it without)
  await tx('readwrite', ([d, m]) => { m.put(metaOf(doc)); return d.put(doc); }, [STORE, META]);
  changed(); askPersist();
  return id;
}
// Saved in place of the same document -- its name (by same()), kind, BOM and
// text -- in one transaction: checked, written and the copies deleted apart,
// two tabs saving it at once wrote two rows (7 of 8 times).
export async function shelfSaveReplacing(name, text, kind = 'json', { bom = false, same = (a, b) => a === b } = {}) {
  const id = (name || 'document') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const doc = { id, name: name || 'document', text, kind, savedAt: Date.now(), ...(bom ? { bom: true } : {}) };
  const size = textBytes(text);
  let replaced = 0;
  // (a copy that cannot be read -- its file gone from the disk, "Data lost due to missing file": the browser gives the whole
  // transaction up, and the document could never be saved under its name again. Left as it is, the save made beside it)
  const unread = new Set();
  const save = () => tx('readwrite', ([d, m]) => {
    const all = m.getAll();
    all.onsuccess = () => {
      // (the copy it replaces keeps its id -- a page entry, a reload, another tab holding it: a new id
      // said "deleted since" of a document still there); written once every candidate is read
      const cands = (all.result || []).filter((it) => !unread.has(String(it.id)) && same(rowName(it.name), doc.name) && (it.kind || 'json') === kind && (it.size === size || it.size === text.length));
      let left = cands.length;
      const done = () => { m.put(metaOf(doc)); d.put(doc); };
      if (!left) { done(); return; }
      for (const it of cands) {
        const g = d.get(it.id);
        g.onsuccess = () => {
          const r = g.result;
          if (r && r.text === text && !!r.bom === !!bom) { if (!replaced) doc.id = it.id; else { d.delete(it.id); m.delete(it.id); } replaced++; }
          if (--left === 0) done();
        };
        g.onerror = () => { if (g.error && g.error.name !== 'AbortError') unread.add(String(it.id)); }; // (the transaction ends with it, the other reads as aborted: tried again without this one)
      }
    };
  }, [STORE, META]);
  for (let n = -1; ;) { try { await save(); break; } catch (err) { if (unread.size <= Math.max(n, 0)) throw err; n = unread.size; replaced = 0; doc.id = id; } }
  changed(); askPersist();
  return { id: doc.id, replaced };
}
// (names, kinds, dates: no text read)
// (a stored name as text: one that would not be stopped the list, and its delete and open, at it)
function rowName(n) { try { if (typeof n === 'string') return n; if (n != null) return String(n); } catch { /* (an object that will not be text) */ } return 'document'; }
export async function shelfList() {
  const all = await tx('readonly', (m) => m.getAll(), META);
  // (each row as the page wrote it, whatever is stored: a name that would not
  // turn into text stopped the list at its row, the rest unsaid; a size of
  // 1e300 ran off the row; a date "yesterday" read "Invalid Date", its order NaN)
  const rows = [];
  for (const r of all || []) {
    if (!r || typeof r !== 'object' || r.id == null) continue;
    const name = rowName(r.name);
    const savedAt = typeof r.savedAt === 'number' && Math.abs(r.savedAt) <= 8.64e15 ? r.savedAt : 0; // (past what a Date holds, 9e99: "Invalid Date" too)
    const size = typeof r.size === 'number' && Number.isFinite(r.size) && r.size >= 0 && r.size < 2 ** 53 ? r.size : undefined;
    rows.push({ ...r, name, savedAt, size });
  }
  return rows.sort((a, b) => b.savedAt - a.savedAt);
}
// (undefined: no such document -- deleted, in another tab perhaps)
export async function shelfLoad(id) { const r = await tx('readonly', (s) => s.get(id)); return r && typeof r === 'object' ? { ...r, name: rowName(r.name) } : r; }
// a row whose document is gone, dropped -- read and deleted in one
// transaction: an Undo in another tab between a read and a delete put the
// document back, and the delete took it again
export async function shelfDropOrphan(id) { await tx('readwrite', ([d, m]) => { const g = d.getKey(id); g.onsuccess = () => { if (g.result === undefined) m.delete(id); }; return g; }, [STORE, META]); changed(); }
export async function shelfDelete(id) { await tx('readwrite', ([d, m]) => { m.delete(id); return d.delete(id); }, [STORE, META]); changed(); }
