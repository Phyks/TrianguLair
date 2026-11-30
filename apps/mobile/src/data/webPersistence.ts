/**
 * Web persistence of the sql.js database file in IndexedDB. Every call is
 * guarded: in a private window, with blocked site data or in a sandboxed
 * preview, IndexedDB may be missing or throw, and the app then keeps its
 * data in memory for the session (and says so). A successful write means the
 * IndexedDB transaction completed, not merely that its request succeeded.
 */
const DB_NAME = 'triangulair';
const STORE = 'files';
const KEY = 'main.sqlite';

function openIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const idb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      if (!idb) return resolve(null);
      const req = idb.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export interface WebFileStore {
  /** false when IndexedDB is unavailable (memory only). */
  persistent: boolean;
  load(): Promise<Uint8Array | null>;
  save(bytes: Uint8Array): Promise<boolean>;
  /** Deletes the saved file (remote wipe). */
  remove(): Promise<void>;
}

export async function openWebFileStore(): Promise<WebFileStore> {
  const db = await openIdb();
  if (!db) {
    return { persistent: false, load: async () => null, save: async () => false, remove: async () => {} };
  }
  const tx = <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      try {
        const transaction = db.transaction(STORE, mode);
        let result: T;
        let requestDone = false;
        const req = fn(transaction.objectStore(STORE));
        req.onsuccess = () => {
          result = req.result;
          requestDone = true;
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
        transaction.oncomplete = () => {
          if (!requestDone) reject(new Error('IndexedDB transaction completed without a result'));
          else resolve(result!);
        };
        transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
        transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
      } catch (error) {
        reject(error);
      }
    });
  return {
    persistent: true,
    async load() {
      const v = await tx<unknown>('readonly', (s) => s.get(KEY));
      return v instanceof Uint8Array ? v : v instanceof ArrayBuffer ? new Uint8Array(v) : null;
    },
    async save(bytes) {
      await tx('readwrite', (s) => s.put(bytes, KEY));
      return true;
    },
    async remove() {
      await tx('readwrite', (s) => s.delete(KEY));
    },
  };
}
