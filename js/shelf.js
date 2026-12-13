// json.place local shelf (M3): documents saved in IndexedDB, on-device only.
// Nothing is uploaded; the shelf is a private local library to reopen later.
const DB = 'jsonplace', STORE = 'docs';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
// one transaction: its request's result once it commits. A transaction that
// aborts -- the disk full (QuotaExceededError aborts it, firing no error
// event on it) -- rejects with its error too; the database closes either way.
async function tx(mode, fn) {
  const db = await open();
  try {
    return await new Promise((res, rej) => {
      const t = db.transaction(STORE, mode);
      const out = fn(t.objectStore(STORE));
      t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
      // (a failed request: its error -- the transaction's is still null then,
      // set as it aborts next)
      t.onerror = (e) => rej((e.target && e.target.error) || t.error || new Error('the shelf could not be read'));
      t.onabort = () => rej(t.error || new Error('not saved: the browser refused it'));
    });
  } finally { db.close(); }
}

// kind: 'yaml' | 'json' (a record saved before kinds is JSON)
export async function shelfSave(name, text, kind = 'json') {
  const id = (name || 'document') + '-' + Date.now();
  await tx('readwrite', (s) => s.put({ id, name: name || 'document', text, kind, savedAt: Date.now() }));
  return id;
}
export async function shelfList() {
  const all = await tx('readonly', (s) => s.getAll());
  return (all || []).sort((a, b) => b.savedAt - a.savedAt);
}
// (undefined: no such document -- deleted, in another tab perhaps)
export function shelfLoad(id) { return tx('readonly', (s) => s.get(id)); }
export function shelfDelete(id) { return tx('readwrite', (s) => s.delete(id)); }