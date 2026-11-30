/**
 * High-Capacity Storage Adapter (IndexedDB-First Architecture)
 *
 * Provides persistent, non-blocking, asynchronous persistence backed directly
 * by IndexedDB (idb-keyval) with an internal in-memory cache for synchronous reads.
 * Completely replaces localStorage across the application.
 */
import { get, set, del, getMany, setMany, clear, createStore, entries as idbEntries } from 'idb-keyval';
import type { UndoableAction } from '../types';

export const isIndexedDBAvailable =
  typeof window !== 'undefined' &&
  typeof window.indexedDB !== 'undefined' &&
  window.indexedDB !== null;

const MIGRATED_FLAG_KEY = 'budget-control-migrated-to-idb';
const UNDO_HISTORY_KEY = 'budget-control-undo-history-v2';
const FALLBACK_BATCH_KEY = 'budget-control-atomic-local-storage-v1';
let budgetIdb: ReturnType<typeof createStore> | undefined;

function readFallbackBatch(): Record<string, unknown> {
  const raw = localStorage.getItem(FALLBACK_BATCH_KEY);
  if (raw === null) return {};
  const data: unknown = JSON.parse(raw);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid local budget storage.');
  return data as Record<string, unknown>;
}

async function writeIndexedBatch(values: Array<[string, unknown]>): Promise<void> {
  budgetIdb ??= createStore('keyval-store', 'keyval');
  await budgetIdb('readwrite', (store) => {
    const transaction = store.transaction;
    return new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error ?? new Error('Budget transaction aborted.'));
      try {
        for (const [key, value] of values) store.put(value, key);
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  });
}

// In-memory synchronous cache populated on startup & updated on every write
const memoryStore = new Map<string, unknown>();

/**
 * BroadcastChannel for cross-tab conflict detection & synchronization
 */
export const SYNC_CHANNEL_NAME = 'budget-control-sync-channel';

let syncChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && typeof window.BroadcastChannel !== 'undefined') {
  try {
    syncChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
  } catch {
    syncChannel = null;
  }
}

export function notifyStorageChange(key: string, data?: unknown): void {
  if (syncChannel) {
    try {
      syncChannel.postMessage({ type: 'storage_change', key, data, timestamp: Date.now() });
    } catch {
      // Ignore broadcast errors
    }
  }
}

export function onStorageChange(callback: (key: string, data?: unknown) => void): () => void {
  if (!syncChannel) {
    return () => {};
  }
  const handler = (event: MessageEvent) => {
    if (event.data && typeof event.data === 'object' && event.data.type === 'storage_change') {
      callback(String(event.data.key || ''), event.data.data);
    }
  };
  syncChannel.addEventListener('message', handler);
  return () => {
    syncChannel?.removeEventListener('message', handler);
  };
}

/**
 * Synchronous read from the in-memory cache with fallback.
 */
export function loadStorageSync<T>(key: string, fallback: T): T {
  if (stagedWrites?.has(key) || memoryStore.has(key)) {
    const val = stagedWrites?.has(key) ? stagedWrites.get(key) : memoryStore.get(key);
    if (val !== undefined && val !== null) {
      if (Array.isArray(fallback) && !Array.isArray(val)) return fallback;
      if (typeof fallback === 'string' && typeof val !== 'string') return fallback;
      if (typeof fallback === 'number') {
        if (typeof val === 'number' && !isNaN(val)) return val as T;
        if (typeof val === 'string' && val.trim() !== '') {
          const parsed = Number(val);
          if (!isNaN(parsed)) return parsed as T;
        }
        return fallback;
      }
      if (typeof fallback === 'boolean' && typeof val !== 'boolean') return fallback;
      return val as T;
    }
  }
  return fallback;
}

/**
 * Asynchronous read prioritizing IndexedDB, falling back to memoryStore.
 */
export async function loadStorageAsync<T>(key: string, fallback: T): Promise<T> {
  if (isIndexedDBAvailable) {
    try {
      const val = await get<T>(key);
      if (val !== undefined && val !== null) {
        memoryStore.set(key, val);
        return val;
      }
    } catch (err) {
      console.warn(`[storageAdapter] IndexedDB get error for ${key}:`, err);
    }
  }
  return loadStorageSync(key, fallback);
}

/**
 * Asynchronous, non-blocking write to IndexedDB & memoryStore.
 */
const pendingWrites = new Set<Promise<void>>();
let writeQueue = Promise.resolve();
let stagedWrites: Map<string, unknown> | null = null;

// Financial store actions are synchronous. Nested actions share the outer
// batch; IndexedDB commits the entire batch or none of it.
export function batchStorageAction<T>(action: () => T): T {
  if (stagedWrites) return action();
  const staged = new Map<string, unknown>();
  stagedWrites = staged;
  let result: T;
  try {
    result = action();
  } finally {
    stagedWrites = null;
  }
  saveStorageBatch([...staged]);
  return result;
}
const failedWrites = new Map<string, unknown>();
let lastReportedPersistenceFailure = false;
const persistenceListeners = new Set<() => void>();
export function getPersistenceError(): boolean { return failedWrites.size > 0; }
export function onPersistenceChange(listener: () => void): () => void {
  persistenceListeners.add(listener);
  return () => { persistenceListeners.delete(listener); };
}
async function durableWrite(values: Array<[string, unknown]>): Promise<void> {
  try {
    if (isIndexedDBAvailable) await writeIndexedBatch(values);
    else if (typeof localStorage !== 'undefined') {
      // One storage key keeps a multi-record commit indivisible even when
      // IndexedDB is unavailable. Existing per-key data remains readable.
      const next = { ...readFallbackBatch(), ...Object.fromEntries(values) };
      localStorage.setItem(FALLBACK_BATCH_KEY, JSON.stringify(next));
    } else throw new Error('Persistent storage is unavailable');
    for (const [key] of values) failedWrites.delete(key);
  } catch (error) {
    for (const [key, value] of values) failedWrites.set(key, value);
    throw error;
  } finally {
    // Notify only on status transitions, outside the write stack. A listener may
    // itself persist dirty state; repeated failures must not re-enter it.
    const failed = failedWrites.size > 0;
    if (failed !== lastReportedPersistenceFailure) {
      lastReportedPersistenceFailure = failed;
      queueMicrotask(() => persistenceListeners.forEach(listener => listener()));
    }
  }
}
export async function flushStorageWrites(): Promise<void> {
  while (pendingWrites.size) await Promise.allSettled(pendingWrites);
  if (failedWrites.size) throw new Error('Budget changes have not been saved to this device');
}
/** Confirm a user-initiated change only after it has been written to this device. */
export async function confirmStorageWrites(): Promise<void> {
  const warnWhileSaving = (event: BeforeUnloadEvent) => {
    if (!pendingWrites.size) return;
    event.preventDefault();
    event.returnValue = true;
  };
  window.addEventListener('beforeunload', warnWhileSaving);
  try { await flushStorageWrites(); }
  finally { window.removeEventListener('beforeunload', warnWhileSaving); }
}
export async function retryFailedStorageWrites(): Promise<void> {
  await saveStorageBatchAsync([...failedWrites.keys()].map(key => [key, memoryStore.get(key)]));
}
export async function saveStorageAsync<T>(key: string, value: T): Promise<void> {
  return saveStorageBatchAsync([[key, value]]);
}
export function saveStorage<T>(key: string, value: T): void {
  saveStorageBatch([[key, value]]);
}
export function saveStorageBatch(values: Array<[string, unknown]>): void {
  if (stagedWrites) {
    for (const [key, value] of values) stagedWrites.set(key, value);
    return;
  }
  void saveStorageBatchAsync(values).catch(() => { /* Exposed through persistence status and recovery. */ });
}
export async function saveStorageBatchAsync(values: Array<[string, unknown]>): Promise<void> {
  if (!values.length) return;
  for (const [key, value] of values) memoryStore.set(key, value);
  // Serialize writes. A later write may contain values based on an optimistic
  // failed write, so retry the failed batch and the new values together.
  let committedKeys = values.map(([key]) => key);
  const write = writeQueue.then(async () => {
    const combined = new Map([...failedWrites, ...values]);
    committedKeys = [...combined.keys()];
    await durableWrite([...combined]);
  });
  writeQueue = write.catch(() => {});
  pendingWrites.add(write);
  try {
    await write;
    notifyStorageChange('__batch__', committedKeys);
  } finally { pendingWrites.delete(write); }
}

/**
 * Delete a key from storage.
 */
export async function removeStorage(key: string): Promise<void> {
  memoryStore.delete(key);
  const removal = writeQueue.then(async () => {
    failedWrites.delete(key);
    if (isIndexedDBAvailable) await del(key);
    else if (typeof localStorage !== 'undefined') {
      const saved = readFallbackBatch();
      delete saved[key];
      localStorage.setItem(FALLBACK_BATCH_KEY, JSON.stringify(saved));
      localStorage.removeItem(key);
    }
    notifyStorageChange(key);
  });
  writeQueue = removal.catch(() => {});
  await removal;
}

/**
 * Automatic one-time migration: copies existing localStorage keys into IndexedDB,
 * caches them into memoryStore, then cleans up localStorage.
 */
export async function migrateFromLocalStorageIfNeeded(
  allStorageKeys: Record<string, string>
): Promise<{ migrated: boolean; count: number }> {
  try {
    let isMigrated = false;
    if (isIndexedDBAvailable) {
      isMigrated = Boolean(await get<boolean>(MIGRATED_FLAG_KEY));
    } else {
      isMigrated = Boolean(memoryStore.get(MIGRATED_FLAG_KEY));
    }

    if (isMigrated) {
      return { migrated: false, count: 0 };
    }

    const entriesToMigrate: [IDBValidKey, unknown][] = [];
    if (typeof localStorage !== 'undefined') {
      const fallback = readFallbackBatch();
      for (const key of Object.values(allStorageKeys)) {
        if (Object.hasOwn(fallback, key)) {
          entriesToMigrate.push([key, fallback[key]]);
          memoryStore.set(key, fallback[key]);
          continue;
        }
        const raw = localStorage.getItem(key);
        if (raw !== null) {
          try {
            const parsed = JSON.parse(raw);
            entriesToMigrate.push([key, parsed]);
            memoryStore.set(key, parsed);
          } catch {
            entriesToMigrate.push([key, raw]);
            memoryStore.set(key, raw);
          }
        }
      }
    }

    if (isIndexedDBAvailable && entriesToMigrate.length > 0) {
      await setMany(entriesToMigrate);
    }

    if (isIndexedDBAvailable) {
      await set(MIGRATED_FLAG_KEY, true);
    }
    memoryStore.set(MIGRATED_FLAG_KEY, true);

    // Clean up localStorage to free up legacy space and enforce IndexedDB single source of truth
    if (isIndexedDBAvailable && typeof localStorage !== 'undefined') {
      try {
        for (const key of Object.values(allStorageKeys)) {
          localStorage.removeItem(key);
        }
        localStorage.removeItem(FALLBACK_BATCH_KEY);
      } catch {
        // Ignore localStorage cleanup errors in restricted environments
      }
    }

    return { migrated: entriesToMigrate.length > 0, count: entriesToMigrate.length };
  } catch (err) {
    console.error('[storageAdapter] Migration from localStorage failed:', err);
    return { migrated: false, count: 0 };
  }
}

/**
 * Load all stored keys at once from IndexedDB into memoryStore and return them.
 */
export async function loadAllFromIndexedDB(
  keys: string[], requireDurable = false
): Promise<Record<string, unknown>> {
  const result: Record<string, unknown> = {};

  if (isIndexedDBAvailable) {
    try {
      const values = await getMany(keys);
      keys.forEach((key, idx) => {
        if (values[idx] !== undefined && values[idx] !== null) {
          result[key] = values[idx];
          memoryStore.set(key, values[idx]);
        }
      });
      return result;
    } catch (err) {
      if (requireDurable) throw err;
      console.warn('[storageAdapter] loadAllFromIndexedDB failed:', err);
    }
  }

  if (!isIndexedDBAvailable && typeof localStorage !== 'undefined') {
    const fallback = readFallbackBatch();
    for (const key of keys) {
      if (Object.hasOwn(fallback, key)) {
        result[key] = fallback[key];
        memoryStore.set(key, fallback[key]);
      }
    }
  }

  // Fall back to migrated legacy values for keys without an atomic value.
  for (const k of keys) {
    if (memoryStore.has(k)) {
      result[k] = memoryStore.get(k);
    }
  }
  return result;
}

const SENSITIVE_STORAGE_KEYS = new Set([
  'budget-control-gdrive-token',
  'budget-control-gdrive-token-expiry',
  'budget-control-gdrive-refresh-token',
  'budget-control-gdrive-client-secret',
  'budget-control-gist-token',
  'gist_token',
]);

/**
 * Dump all keys from IndexedDB (or memoryStore) for emergency backup export.
 * Excludes sensitive credentials (tokens, secrets).
 */
export async function exportAllFromStorage(): Promise<Record<string, unknown>> {
  await writeQueue;
  const dump: Record<string, unknown> = {};

  if (isIndexedDBAvailable) {
    try {
      const allEntries = await idbEntries();
      for (const [k, v] of allEntries) {
        const keyStr = String(k);
        if (!SENSITIVE_STORAGE_KEYS.has(keyStr)) {
          dump[keyStr] = v;
        }
      }
      return dump;
    } catch (err) {
      console.warn('[storageAdapter] exportAllFromStorage IDB entries error:', err);
    }
  }

  if (!isIndexedDBAvailable && typeof localStorage !== 'undefined') {
    const fallback = readFallbackBatch();
    for (const [key, value] of Object.entries(fallback)) {
      if (!SENSITIVE_STORAGE_KEYS.has(key)) dump[key] = value;
    }
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith('budget-control-') || key === FALLBACK_BATCH_KEY ||
        SENSITIVE_STORAGE_KEYS.has(key) || Object.hasOwn(dump, key)) continue;
      const raw = localStorage.getItem(key);
      try { dump[key] = raw === null ? null : JSON.parse(raw); }
      catch { dump[key] = raw; }
    }
    return dump;
  }

  // If IndexedDB could not be read, export the in-memory recovery copy.
  for (const [k, v] of memoryStore.entries()) {
    if (!SENSITIVE_STORAGE_KEYS.has(k)) {
      dump[k] = v;
    }
  }
  return dump;
}

export async function downloadRecoveryBackup(): Promise<void> {
  const storageDump = await exportAllFromStorage();
  const pendingEdits = Object.fromEntries([...failedWrites].filter(([key]) => !SENSITIVE_STORAGE_KEYS.has(key)));
  const file = new Blob([JSON.stringify({
    app: 'budget-control-recovery', exportedAt: new Date().toISOString(), storageDump, pendingEdits,
  }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'budget-control-recovery.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Emergency wipe: clears IndexedDB, memoryStore, and any legacy localStorage.
 */
export async function clearAllStorage(): Promise<void> {
  await writeQueue;
  failedWrites.clear();
  memoryStore.clear();

  if (isIndexedDBAvailable) {
    try {
      await clear();
    } catch (err) {
      console.error('[storageAdapter] clear error:', err);
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.clear();
    } catch {
      // Ignore
    }
  }
}

export const UNDO_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours


/** Persist history in the same durable batch as its financial action. */
export async function persistUndoHistoryToStorage(
  undoStack: UndoableAction[],
  redoStack: UndoableAction[]
): Promise<void> {
  saveStorage(UNDO_HISTORY_KEY, {
    undoStack: undoStack.slice(0, 30),
    redoStack: redoStack.slice(0, 30),
    savedAt: Date.now(),
  });
}

/** Delete through the same queue, so an older write cannot resurrect history. */
export async function clearStoredUndoHistory(): Promise<void> {
  try { await removeStorage(UNDO_HISTORY_KEY); }
  catch (err) { console.warn('[storageAdapter] Failed to clear stored undo history:', err); }
}
/**
 * Restore Undo / Redo history from IndexedDB on startup (with 24h TTL auto-expiry).
 */
export async function restoreUndoHistoryFromStorage(): Promise<{
  undoStack: UndoableAction[];
  redoStack: UndoableAction[];
} | null> {
  try {
    let data: {
      undoStack?: UndoableAction[];
      redoStack?: UndoableAction[];
      savedAt?: number;
    } | undefined | null = null;

    if (isIndexedDBAvailable) {
      data = await get(UNDO_HISTORY_KEY);
    } else {
      data = loadStorageSync(UNDO_HISTORY_KEY, null) as typeof data;
    }

    if (data && Array.isArray(data.undoStack)) {
      if (data.savedAt && Date.now() - data.savedAt > UNDO_TTL_MS) {
        await clearStoredUndoHistory();
        return null;
      }

      return {
        undoStack: data.undoStack,
        redoStack: Array.isArray(data.redoStack) ? data.redoStack : [],
      };
    }
  } catch (err) {
    console.warn('[storageAdapter] Failed to restore undo history:', err);
  }
  return null;
}
