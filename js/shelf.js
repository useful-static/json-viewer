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
    if (!globalThis.indexedDB) { rej(new Error('the shelf needs the browser’s storage for this site, which is off here (a private window?)')); return; }
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(META)) {
        db.createObjectStore(META, { keyPath: 'id' });
        const t = r.transaction, meta = t.objectStore(META);
        t.objectStore(STORE).openCursor().onsuccess = (e) => {
          const cur = e.target.result;
          if (!cur) return;
          meta.put(metaOf(cur.value));
          cur.continue();
        };
      }
    };
    r.onsuccess = () => {
      if (settled) { blocked = null; r.result.close(); return; } // (refused already: blocked)
      r.result.onversionchange = () => r.result.close(); // (a newer version in another tab: this one's let go)
      res(r.result);
    };
    r.onerror = () => { if (settled) blocked = null; rej(r.error); };
    // (another tab holds an older version open: it waited, saying nothing)
    r.onblocked = () => { settled = true; rej(blocked = new Error('the shelf is open in another tab of an older json.place — reload that tab')); };
  });
}
const metaOf = (d) => ({ id: d.id, name: d.name, kind: d.kind || 'json', savedAt: d.savedAt, size: (d.text || '').length });
// one transaction: its request's result once it commits. A transaction that
// aborts -- the disk full (QuotaExceededError aborts it, firing no error
// event on it) -- rejects with its error too; the database closes either way.
async function tx(mode, fn, stores = STORE) {
  const db = await open();
  try {
    return await new Promise((res, rej) => {
      const t = db.transaction(stores, mode);
      const out = fn(typeof stores === 'string' ? t.objectStore(stores) : stores.map((n) => t.objectStore(n)));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
      // (a failed request: its error -- the transaction's is still null then,
      // set as it aborts next)
      t.onerror = (e) => rej((e.target && e.target.error) || t.error || new Error('the shelf could not be read'));
      t.onabort = () => rej(t.error || new Error('not saved: the browser refused it'));
    });
  } finally { db.close(); }
}

// kind: 'yaml' | 'json' (a record saved before kinds is JSON). (The id: two
// saves of one name in one millisecond are two documents, not one.)
export async function shelfSave(name, text, kind = 'json', { bom = false } = {}) {
  const id = (name || 'document') + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  const doc = { id, name: name || 'document', text, kind, savedAt: Date.now(), ...(bom ? { bom: true } : {}) }; // (a BOM file's mark kept: reopened, Download wrote it without)
  await tx('readwrite', ([d, m]) => { m.put(metaOf(doc)); return d.put(doc); }, [STORE, META]);
  return id;
}
// (names, kinds, dates: no text read)
export async function shelfList() {
  const all = await tx('readonly', (m) => m.getAll(), META);
  return (all || []).sort((a, b) => b.savedAt - a.savedAt);
}
// (undefined: no such document -- deleted, in another tab perhaps)
export function shelfLoad(id) { return tx('readonly', (s) => s.get(id)); }
export function shelfDelete(id) { return tx('readwrite', ([d, m]) => { m.delete(id); return d.delete(id); }, [STORE, META]); }
