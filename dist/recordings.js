'use strict';

const RecordingStorage = (() => {
  let database;
  function open() {
    if (!database) {
      database = new Promise((resolve, reject) => {
        const request = indexedDB.open('walking-recordings', 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          db.createObjectStore('sessions', { keyPath: 'id' });
          db.createObjectStore('chunks', { keyPath: ['id', 'offset'] });
        };
        request.onsuccess = () => {
          const db = request.result;
          db.onversionchange = () => { db.close(); database = null; };
          resolve(db);
        };
        request.onerror = () => reject(request.error);
      }).catch(error => { database = null; throw error; });
    }
    return database;
  }

  async function save(recording, offset) {
    const db = await open();
    const { events, ...metadata } = recording;
    const chunk = events.slice(offset);
    const total = offset + chunk.length;
    if (!chunk.length) return total;
    const transaction = db.transaction(['sessions', 'chunks'], 'readwrite');
    const done = new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error);
    });
    transaction.objectStore('chunks').put({ id: metadata.id, offset, events: chunk });
    transaction.objectStore('sessions').put({ ...metadata, eventCount: total, finished: chunk.at(-1).type === 'finish' });
    await done;
    return total;
  }

  function result(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function list() {
    const db = await open();
    const sessions = await result(db.transaction('sessions').objectStore('sessions').getAll());
    return sessions.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async function read(id) {
    const db = await open();
    const transaction = db.transaction(['sessions', 'chunks']);
    const [session, chunks] = await Promise.all([
      result(transaction.objectStore('sessions').get(id)),
      result(transaction.objectStore('chunks').getAll(IDBKeyRange.bound([id, 0], [id, Infinity])))
    ]);
    if (!session) throw new Error('Recording is unavailable.');
    const { eventCount, finished, ...metadata } = session;
    const events = [];
    for (const chunk of chunks) {
      if (chunk.offset !== events.length) throw new Error('Recording has a missing chunk.');
      for (const event of chunk.events) events.push(event);
    }
    if (events.length !== eventCount) throw new Error('Recording has a missing chunk.');
    return { ...metadata, events };
  }

  return { save, list, read };
})();
