const limit = 15;
const byteLimit = 64 * 1024 * 1024;
let connection;

function database() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open('documentos-locales', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('documents', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return connection;
}

async function transaction(mode, operation) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('documents', mode);
    const result = operation(tx.objectStore('documents'));
    tx.oncomplete = () => resolve(result.result);
    tx.onabort = () => reject(tx.error);
  });
}

export async function documents() {
  const entries = await transaction('readonly', store => store.getAll());
  return entries.sort((a, b) => b.opened - a.opened);
}

export async function rememberDocument(bytes, name, type = 'application/pdf') {
  if (bytes.byteLength > byteLimit / 2) return;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hash = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  const namedId = hash + ':' + name;
  let saved;
  await transaction('readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      const previous = request.result.find(entry => entry.id === namedId ||
        (entry.id === hash && entry.name === name && entry.blob.type === type));
      const id = previous?.id || namedId;
      const entry = { ...previous, id, name, opened: Date.now(), starred: previous?.starred || false,
        blob: new Blob([bytes], { type }) };
      const others = request.result.filter(item => item.id !== id)
        .sort((a, b) => Number(retained(b)) - Number(retained(a)) || b.opened - a.opened);
      const pinned = others.filter(retained);
      let size = entry.blob.size + pinned.reduce((total, item) =>
        total + item.blob.size + (item.draft?.size || 0) + (item.checkpoint?.blob?.size || 0), 0);
      let count = 1 + pinned.length;
      const expired = [];
      for (const item of others) {
        if (retained(item)) continue;
        if (count >= limit || size + item.blob.size > byteLimit) {
          expired.push(item.id);
        } else {
          count++;
          size += item.blob.size;
        }
      }
      for (const id of expired) store.delete(id);
      store.put(entry);
      saved = entry;
    };
    return request;
  });
  return saved;
}

function retained(entry) {
  return Boolean(entry.starred || entry.draft || entry.pending || entry.checkpoint);
}

export function updateDocument(entry, remove = false) {
  return remove ? transaction('readwrite', store => store.delete(entry.id)) :
    changeEntry(entry.id, saved => { saved.starred = entry.starred; });
}


export function libraryEntry(id) {
  return transaction('readonly', store => store.get(id));
}

export function changeEntry(id, change) {
  let result;
  return transaction('readwrite', store => {
    const request = store.get(id);
    request.onsuccess = () => {
      if (!request.result) return;
      result = request.result;
      change(result);
      store.put(result);
    };
    return request;
  }).then(() => {
    if (!result) throw new Error('El documento ya no está en la biblioteca.');
    return result;
  });
}
