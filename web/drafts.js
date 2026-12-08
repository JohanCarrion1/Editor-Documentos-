import { changeEntry, libraryEntry } from './library.js';

const limit = 64 * 1024 * 1024;

export function draftSession(entry, status) {
  let timer;
  let snapshot;
  let tail = Promise.resolve();
  let failed = false;
  let queued = 0;
  let cached = entry;

  function report() {
    status(!entry ? 'Sin autoguardado' : failed ? 'Falta guardar'
      : queued || snapshot ? 'Guardando…' : cached.draft || cached.pending ? 'Guardado localmente' : 'Autoguardado activo');
  }

  function enqueue(change) {
    if (!entry) return Promise.resolve(false);
    queued++;
    report();
    const write = tail.then(async () => {
      cached = await changeEntry(entry.id, change);
      failed = false;
      return true;
    }).catch(error => {
      console.warn(error);
      failed = true;
      return false;
    }).finally(() => {
      queued--;
      report();
    });
    tail = write;
    return write;
  }

  function save(bytes, page) {
    if (!entry) {
      failed = true;
      report();
      return Promise.resolve(false);
    }
    if (bytes.byteLength > limit) {
      failed = true;
      report();
      return Promise.resolve(false);
    }
    const blob = new Blob([bytes], { type: entry.blob.type });
    return enqueue(record => {
      record.draft = blob;
      record.pending = null;
      record.page = page;
      record.opened = Date.now();
    });
  }

  async function flush() {
    clearTimeout(timer);
    if (snapshot) {
      const write = snapshot;
      snapshot = null;
      try {
        await save(write());
      } catch (error) {
        console.warn(error);
        failed = true;
        report();
      }
    }
    await tail;
    return !failed;
  }

  report();
  return {
    get entry() { return cached; },
    save,
    journal(pending) {
      return enqueue(record => { record.pending = pending; });
    },
    schedule(write) {
      snapshot = write;
      clearTimeout(timer);
      report();
      timer = setTimeout(flush, 240);
    },
    flush,
    async checkpoint() {
      if (!entry || !(await flush())) throw new Error('Guarda el documento antes de crear una versión.');
      return enqueue(record => {
        if (record.pending) return;
        record.checkpoint = { blob: record.draft || record.blob, page: record.page || 0, date: Date.now() };
      });
    },
  };
}

export async function restoreVersion(id, source) {
  const entry = await libraryEntry(id);
  if (!entry) throw new Error('El archivo ya no está en la biblioteca.');
  return changeEntry(id, record => {
    const checkpoint = record.checkpoint;
    record.checkpoint = { blob: record.draft || record.blob, page: record.page || 0,
      pending: record.pending || null, date: Date.now() };
    record.draft = source === 'checkpoint' && checkpoint ? checkpoint.blob : null;
    record.page = source === 'checkpoint' ? checkpoint?.page : 0;
    record.pending = source === 'checkpoint' ? checkpoint?.pending || null : null;
    record.opened = Date.now();
  });
}
