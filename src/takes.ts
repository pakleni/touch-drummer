import type { BarTake } from './core/scoring.ts';

/**
 * The stroke recordings, one entry per lesson keyed by when it was played. They are by far the largest
 * part of a save, and a browser gives localStorage only about 5 MB, so they live in IndexedDB instead.
 */
const DB = 'touch-drummer-recordings';
const STORE = 'takes';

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
    try {
      db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.onblocked = () => reject(new Error('blocked'));
      });
    } catch (error) {
      console.warn('Stroke recordings will stay with the rest of the save.', error);
    }
  },

  /** Keep these recordings, replacing any with the same lesson. Whether it worked. */
  put: (entries: Map<number, BarTake[]>): Promise<boolean> =>
    use('readwrite', false, (store) => {
      for (const [at, take] of entries) store.put(take, at);
      return true;
    }),

  async all(): Promise<Map<number, BarTake[]>> {
    return use('readonly', new Map<number, BarTake[]>(), async (store) => {
      const [keys, values] = await Promise.all([request(store.getAllKeys()), request(store.getAll())]);
      return new Map(keys.map((key, i) => [Number(key), values[i] as BarTake[]]));
    });
  },

  /** Throw away every recording except those of the given lessons. */
  keepOnly: (lessons: Set<number>): Promise<void> =>
    use('readwrite', undefined, async (store) => {
      for (const key of await request(store.getAllKeys())) if (!lessons.has(Number(key))) store.delete(key);
    }),

  clear: (): Promise<void> => use('readwrite', undefined, (store) => void store.clear()),
};
