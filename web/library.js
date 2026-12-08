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
  await transaction('readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      const previous = request.result.find(entry => entry.id === namedId ||
        (entry.id === hash && entry.name === name && entry.blob.type === type));
      const id = previous?.id || namedId;
      const entry = { id, name, opened: Date.now(), starred: previous?.starred || false,
        blob: new Blob([bytes], { type }) };
      const others = request.result.filter(item => item.id !== id)
        .sort((a, b) => Number(b.starred) - Number(a.starred) || b.opened - a.opened);
      let size = entry.blob.size;
      let count = 1;
      const expired = [];
      for (const item of others) {
        if (count >= limit || size + item.blob.size > byteLimit) {
          if (item.starred) return; // Keep favorites if the library is full.
          expired.push(item.id);
        } else {
          count++;
          size += item.blob.size;
        }
      }
      for (const id of expired) store.delete(id);
      store.put(entry);
    };
    return request;
  });
}

export function updateDocument(entry, remove = false) {
  return transaction('readwrite', store => remove ? store.delete(entry.id) : store.put(entry));
}
