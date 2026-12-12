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
function tx(db, mode, fn) {
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out && out.result !== undefined ? out.result : undefined);
    t.onerror = () => rej(t.error);
  });
}

// kind: 'yaml' | 'json' (a record saved before kinds is JSON)
export async function shelfSave(name, text, kind = 'json') {
  const db = await open();
  const id = (name || 'document') + '-' + Date.now();
  await tx(db, 'readwrite', (s) => s.put({ id, name: name || 'document', text, kind, savedAt: Date.now() }));
  db.close();
  return id;
}
export async function shelfList() {
  const db = await open();
  const all = await new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).getAll(); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  db.close();
  return all.sort((a, b) => b.savedAt - a.savedAt);
}
export async function shelfLoad(id) {
  const db = await open();
  const rec = await new Promise((res, rej) => { const q = db.transaction(STORE).objectStore(STORE).get(id); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
  db.close();
  return rec;
}
export async function shelfDelete(id) {
  const db = await open();
  await tx(db, 'readwrite', (s) => s.delete(id));
  db.close();
}