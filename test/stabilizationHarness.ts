import { useBudgetStore, STORAGE_KEYS } from '../src/store/useBudgetStore';
import { saveStorageAsync, flushStorageWrites, exportAllFromStorage, retryFailedStorageWrites } from '../src/utils/storageAdapter';
Object.assign(globalThis, { budgetTest: {
  useBudgetStore, STORAGE_KEYS, saveStorageAsync, flushStorageWrites, exportAllFromStorage, retryFailedStorageWrites,
} });
