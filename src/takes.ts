import type { Recording } from './core/scoring.ts';

/**
 * The stroke recordings, one entry per lesson keyed by when it was played. They are by far the largest
 * part of a save, and a browser gives localStorage only about 5 MB, so they live in IndexedDB instead.
 */
const DB = 'touch-drummer-recordings';
const STORE = 'takes';
/** A browser that doesn't answer in this long is treated as having no IndexedDB, so the app still starts. */
const OPEN_TIMEOUT_MS = 4000;

let db: IDBDatabase | null = null;

const request = <T,>(r: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });

const finished = (tx: IDBTransaction) =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });

/** Run something against the store, or warn and carry on: a recording is never worth stopping for. */
async function use<T>(mode: IDBTransactionMode, fallback: T, work: (store: IDBObjectStore) => Promise<T> | T): Promise<T> {
  if (!db) return fallback;
  try {
    const tx = db.transaction(STORE, mode);
    const result = await work(tx.objectStore(STORE));
    await finished(tx);
    return result;
  } catch (error) {
    console.warn('Could not use the stroke recordings.', error);
    return fallback;
  }
}

export const takes = {
  /** Whether recordings can be kept apart from the rest of the save. Known once `open` is done. */
  available: () => db !== null,

  async open(): Promise<void> {
    if (db || !globalThis.indexedDB) return;
    let gaveUp = false;
    try {
      db = await new Promise<IDBDatabase>((resolve, reject) => {
        const timer = setTimeout(() => {
          gaveUp = true;
          reject(new Error('IndexedDB did not answer'));
        }, OPEN_TIMEOUT_MS);
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => {
          clearTimeout(timer);
          // Too late: the app has gone on without it, so don't start using it halfway.
          if (gaveUp) r.result.close();
          else resolve(r.result);
        };
        r.onerror = () => {
          clearTimeout(timer);
          reject(r.error);
        };
        r.onblocked = () => {
          clearTimeout(timer);
          reject(new Error('blocked'));
        };
      });
    } catch (error) {
      console.warn('Stroke recordings will stay with the rest of the save.', error);
    }
  },

  /** Keep these recordings, replacing any with the same lesson. Whether it worked. */
  put: (entries: Map<number, Recording>): Promise<boolean> =>
    use('readwrite', false, (store) => {
      for (const [at, take] of entries) store.put(take, at);
      return true;
    }),

  /** Every recording, or null if they couldn't be read (which isn't the same as there being none). */
  async all(): Promise<Map<number, Recording> | null> {
    return use<Map<number, Recording> | null>('readonly', null, async (store) => {
      const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
      // The first recordings were only the bars; later ones carry the raw hits too.
      return new Map(keys.map((key, i) => [Number(key), (Array.isArray(values[i]) ? { take: values[i] } : values[i]) as Recording]));
    });
  },

  /** Throw away every recording except those of the given lessons. */
  keepOnly: (lessons: Set<number>): Promise<void> =>
    use('readwrite', undefined, async (store) => {
      for (const key of await request(store.getAllKeys())) if (!lessons.has(Number(key))) store.delete(key);
    }),

  /** Swap all the recordings for these in one step, so that if it fails the old ones are still there. Whether it worked. */
  replaceAll: (entries: Map<number, Recording>): Promise<boolean> =>
    use('readwrite', false, (store) => {
      store.clear();
      for (const [at, take] of entries) store.put(take, at);
      return true;
    }),

  /** Whether they were all thrown away. */
  clear: (): Promise<boolean> => use('readwrite', false, (store) => (store.clear(), true)),
};
