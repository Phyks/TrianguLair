/**
 * Web (test build): SQLite through sql.js, the database file persisted to
 * IndexedDB after each write (debounced), memory only when unavailable.
 */
import initSqlJs from 'sql.js/dist/sql-wasm-inline.js';
import { databaseOwner, DataStore, reassignOwner } from '@triangulair/data';

import { deviceActor, LOCAL_ME_ID, newId } from './identity';
import type { AppStore } from './openStore.types';
import { SqlJsDriver } from './sqljsDriver';
import { openWebFileStore } from './webPersistence';

const SAVE_DELAY_MS = 400;

/** The saved database belongs to another identity than the one on this device. */
export class ForeignDatabaseError extends Error {
  constructor() {
    super('the saved places belong to another identity');
  }
}

/** `movedFrom`: identities this device left (theft of the primary device): their database moves to `meId`. */
export async function openAppStore(meId: string, movedFrom: readonly string[] = [], _secrets?: unknown): Promise<AppStore> {
  const [SQL, files] = await Promise.all([initSqlJs(), openWebFileStore()]);
  // A failed read is not an empty install: never let recovery boot overwrite
  // bytes that may still be recoverable.
  const bytes = await files.load();

  let timer: ReturnType<typeof setTimeout> | null = null;
  let driver: SqlJsDriver | null = null;
  let persistent = files.persistent;
  let erased = false;
  let revision = 0;
  let committedRevision = 0;
  let commits = Promise.resolve();

  const save = () => {
    timer = null;
    if (!driver || !persistent || erased || committedRevision === revision) return commits;
    const snapshot = driver.export();
    const savingRevision = revision;
    commits = commits.catch(() => {}).then(async () => {
      if (erased) return;
      const ok = await files.save(snapshot);
      if (!ok) throw new Error('IndexedDB did not commit the database transaction');
      committedRevision = Math.max(committedRevision, savingRevision);
    });
    return commits;
  };
  const schedule = () => {
    revision++;
    if (!persistent || erased || timer) return;
    timer = setTimeout(save, SAVE_DELAY_MS);
  };

  const open = (data: Uint8Array | null) => {
    driver = new SqlJsDriver(data ? new SQL.Database(data) : new SQL.Database(), schedule);
    const owner = databaseOwner(driver);
    if (owner !== null && owner !== meId && owner !== LOCAL_ME_ID && !movedFrom.includes(owner)) {
      // Another identity's places (keys cleared but not the data): never overwrite them.
      persistent = false;
      throw new ForeignDatabaseError();
    }
    // Data created before the identity existed (placeholder owner) moves to it once.
    if (reassignOwner(driver, LOCAL_ME_ID, meId).migrated) schedule();
    for (const old of movedFrom) if (databaseOwner(driver) === old && reassignOwner(driver, old, meId).migrated) schedule();
    return DataStore.open({ driver, meId, actor: deviceActor(), newId });
  };

  let store: DataStore;
  try {
    store = open(bytes);
  } catch (e) {
    // Foreign, corrupt and incompatible snapshots all require an explicit
    // recovery path; silently opening empty can replace the only good copy.
    throw e;
  }

  const flush = async () => {
    if (timer) clearTimeout(timer);
    await save();
  };
  const onPageHide = () => { void flush().catch((e) => console.error('Could not persist browser data', e)); };
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onPageHide);
  }

  const dispose = () => {
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', onPageHide);
    if (timer) clearTimeout(timer);
    timer = null;
    driver?.close();
    driver = null;
  };
  return {
    store,
    async erase() {
      erased = true;
      if (timer) clearTimeout(timer);
      timer = null;
      persistent = false;
      await commits.catch(() => {});
      await files.remove();
      dispose();
    },
    // The web test build is not encrypted (sql.js has no SQLCipher); the settings say so.
    encryption: 'web-test' as const,
    get persistence() {
      if (erased) return 'memory' as const;
      return persistent ? ('indexeddb' as const) : ('memory' as const);
    },
    flush,
    dispose,
  };
}
