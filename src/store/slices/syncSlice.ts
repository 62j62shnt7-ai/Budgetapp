import { normalizePaySetup } from '../../engine/payPredictor';
import type {
  AccountBalance,
  CashEntry,
  Installment,
  JobItem,
  RatesData,
  SalaryPayment,
  StorageAsset,
  BudgetFinancialSnapshot,
  CreditSettlementOverride,
  SyncConflictPayload,
} from '../../types';
import { showAppNotice } from '../../components/Common/UndoToast';
import { migrateInstallmentOccurrenceKeys } from '../../engine/salaryAndInstallments';
import { DateUtils } from '../../engine/dateUtils';
import { defaultRates, inferAssetLocation } from '../../engine/currency';
import { migrateBackupPayload, CURRENT_SCHEMA_VERSION } from '../../engine/migration';
import { validateBudgetRestore } from '../../engine/backupValidation';
import { DEFAULT_INSTAPAY_FEE_CONFIG, normalizeInstaPayFeeConfig } from '../../engine/instapayFees';
import {
  batchStorageAction,
  migrateFromLocalStorageIfNeeded,
  loadAllFromIndexedDB,
  restoreUndoHistoryFromStorage,
  removeStorage,
} from '../../utils/storageAdapter';
import {
  getStoredDriveUser,
  saveStoredDriveUser,
  getStoredDriveAutoSync,
  saveStoredDriveAutoSync,
  type GoogleDriveUser,
} from '../../services/googleDriveClient';
import {
  getOrCreateDeviceId,
  getLocalSyncRevision,
  getSyncBaseRevision,
  computeContentHash,
} from '../../services/syncEngine';
import {
  STORAGE_KEYS,
  loadStorage,
  saveStorage,
  scheduleAutoDriveSync,
  upgradeLoadedEntries,
  withoutCashAccount,
  defaultAccounts,
  defaultSalaryPattern,
  captureFinancialSnapshot,
  persistFinancialSnapshot,
  recordUndoableStep,
  lastLocalMutationTimestamp,
  setLastLocalMutationTimestamp,
  initStoragePromise,
  setInitStoragePromise,
  suppressAutoSync,
  setSuppressAutoSync,
} from './common';
import type { SliceCreator, SyncSlice, BudgetStoreState } from './types';

export const createSyncSlice: SliceCreator<SyncSlice> = (set, get) => {
  const initialUser = getStoredDriveUser();
  const initialHasUnsynced = Boolean(loadStorage<boolean>(STORAGE_KEYS.hasUnsyncedChanges, false));

  return {
    payPredictor: loadStorage(STORAGE_KEYS.payPredictor, ''),
    savePayPredictor: value => {
      const payPredictor = normalizePaySetup(value);
      if (get().payPredictor === payPredictor) return;
      get().runTransaction('Change salary predictor', () => {
        saveStorage(STORAGE_KEYS.payPredictor, payPredictor);
        set({payPredictor});
      });
    },
    driveUser: initialUser,
    driveAutoSync: getStoredDriveAutoSync(),
    driveSyncStatus: 'idle',
    lastDriveSyncTime: loadStorage<string | null>(STORAGE_KEYS.lastDriveSync, null),
    lastLocalModified: lastLocalMutationTimestamp,
    hasUnsyncedChanges: initialHasUnsynced,
    syncConflict: null,

    setSyncConflict: (conflict: SyncConflictPayload | null) => set({ syncConflict: conflict }),

    setHasUnsyncedChanges: (hasChanges: boolean) => {
      set({ hasUnsyncedChanges: hasChanges });
      saveStorage(STORAGE_KEYS.hasUnsyncedChanges, hasChanges);
    },

    setDriveUser: (user: GoogleDriveUser | null) => {
      saveStoredDriveUser(user);
      set({
        driveUser: user,
        driveSyncStatus: user ? 'synced' : 'idle',
        gistSyncStatus: user ? 'synced' : 'idle',
      });
    },

  setDriveAutoSync: (enabled: boolean) => {
    saveStoredDriveAutoSync(enabled);
    set({ driveAutoSync: enabled, gistAutoSync: enabled });
  },

  setDriveSyncStatus: (status: 'idle' | 'scheduled' | 'syncing' | 'synced' | 'conflict' | 'error' | 'expired') =>
    set({
      driveSyncStatus: status,
      gistSyncStatus: status === 'expired' || status === 'conflict' ? 'error' : status,
    }),

  setDriveSyncTime: (time: string | null) =>
    set({ lastDriveSyncTime: time }),

  setLastLocalModified: (timestamp: number) =>
    set({ lastLocalModified: timestamp }),

  // Deprecated Gist compatibility fields (maintained for test harness / zero-breakage)
  gistToken: '',
  gistId: '',
  gistAutoSync: false,
  gistSyncStatus: 'idle',
  gistConflict: null,

  setGistConfig: (_token: string, _gistId: string, _autoSync: boolean) => {
    // Deprecated: Google Drive is now the exclusive cloud sync engine
  },

  syncFromGist: async (_tokenOverride?: string, _gistIdOverride?: string) => {
    return true;
  },

  resolveGistConflict: async (resolution: 'local' | 'remote') => {
    const conflict = get().gistConflict;
    if (resolution === 'remote' && conflict?.remoteData) {
      get().importJSON(conflict.remoteData, { isRemoteSync: true });
    }
    set({ gistConflict: null });
  },

  exportJSON: () => {
    const state = get();
    const dataObj = {
      ...(state.payPredictor ? {payPredictor: state.payPredictor} : {}),
      salaryPattern: state.salaryPattern,
      cashEntries: state.entries,
      installments: state.installments,
      storageAssets: state.storageAssets,
      accountBalances: state.accounts,
      partTimeJobs: state.partTimeJobs,
      ratesData: state.rates,
      entryActuals: state.entryActuals,
      entryActualDates: state.entryActualDates,
      deletedForecasts: state.deletedForecasts,
      ...(state.clearedForecasts.length ? { clearedForecasts: state.clearedForecasts } : {}),
      creditDues: state.creditDues,
      creditDueMonths: state.creditDueMonths,
      creditSettlementOverrides: state.creditSettlementOverrides,
      salaryAnchorMonth: state.salaryAnchorMonth,
      archivedEntries: state.archivedEntries,
      instapayFeeConfig: state.instapayFeeConfig,
    };
    const contentHash = computeContentHash(dataObj);
    const payload = {
      app: 'budget-control',
      version: CURRENT_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      seedVersion: 'blank-template-v2',
      sync: {
        deviceId: getOrCreateDeviceId(),
        revision: getLocalSyncRevision(),
        baseRevision: getSyncBaseRevision(),
        contentHash,
      },
      data: dataObj,
    };
    return JSON.stringify(payload, null, 2);
  },

  importJSON: (jsonString: string, options?: { isRemoteSync?: boolean }) => batchStorageAction(() => {
    try {
      const parsed = typeof jsonString === 'string' ? JSON.parse(jsonString) : jsonString;
      if (!parsed || typeof parsed !== 'object') {
        console.error('Invalid JSON payload');
        return false;
      }

      const isRemoteSync = Boolean(options?.isRemoteSync);
      validateBudgetRestore(parsed);
      const migrated = migrateBackupPayload(parsed);
      const payPredictor = normalizePaySetup((parsed.data ?? parsed).payPredictor);
      const currentSnapshot = captureFinancialSnapshot(get());

      if (!isRemoteSync) {
        saveStorage(STORAGE_KEYS.importUndoBackup, currentSnapshot);
        recordUndoableStep(set, get, 'Data Import');
      }

      const atomicPayload: BudgetFinancialSnapshot = {
        entries: migrated.entries,
        archivedEntries: migrated.archivedEntries,
        accounts: migrated.accounts,
        payPredictor, salaryPattern: migrated.salaryPattern,
        creditDues: migrated.creditDues,
        creditDueMonths: migrated.creditDueMonths,
        creditSettlementOverrides: migrated.creditSettlementOverrides,
        salaryAnchorMonth: migrated.salaryAnchorMonth,
        installments: migrated.installments,
        rates: migrated.rates,
        storageAssets: migrated.storageAssets,
        partTimeJobs: migrated.partTimeJobs,
        entryActuals: migrated.entryActuals,
        entryActualDates: migrated.entryActualDates,
        deletedForecasts: migrated.deletedForecasts,
        clearedForecasts: migrated.clearedForecasts,
        instapayFeeConfig: migrated.instapayFeeConfig,
      };
      persistFinancialSnapshot(atomicPayload);

      const prevSuppress = suppressAutoSync;
      if (isRemoteSync) {
        setSuppressAutoSync(true);
      }
      try {
        set({
          entries: migrated.entries,
          archivedEntries: migrated.archivedEntries,
          accounts: migrated.accounts,
          payPredictor, salaryPattern: migrated.salaryPattern,
          installments: migrated.installments,
          rates: migrated.rates,
          creditDues: migrated.creditDues,
          creditDueMonths: migrated.creditDueMonths,
          creditSettlementOverrides: migrated.creditSettlementOverrides,
          salaryAnchorMonth: migrated.salaryAnchorMonth,
          storageAssets: migrated.storageAssets,
          partTimeJobs: migrated.partTimeJobs,
          entryActuals: migrated.entryActuals,
          entryActualDates: migrated.entryActualDates,
          deletedForecasts: migrated.deletedForecasts,
          clearedForecasts: migrated.clearedForecasts,
          instapayFeeConfig: migrated.instapayFeeConfig,
          redoStack: [],
          undoToast: null,
          ...(isRemoteSync ? { hasUnsyncedChanges: false } : {}),
        });
      } finally {
        if (isRemoteSync) {
          setSuppressAutoSync(prevSuppress);
        }
      }

      if (!options?.isRemoteSync) {
        saveStorage(STORAGE_KEYS.hasUnsyncedChanges, true);
        set({ hasUnsyncedChanges: true });
        scheduleAutoDriveSync(get);
      }
      return true;
    } catch (e) {
      console.error('Failed to import JSON data:', e);
      return false;
    }
  }),

  resetData: () => {
    return get().runTransaction('Reset Data', () => {
      const state = get();
      const backupPayload = {
        ...(state.payPredictor ? {payPredictor: state.payPredictor} : {}),
      salaryPattern: state.salaryPattern,
        salaryAnchorMonth: state.salaryAnchorMonth,
        cashEntries: state.entries,
        installments: state.installments,
        storageAssets: state.storageAssets,
        accountBalances: state.accounts,
        partTimeJobs: state.partTimeJobs,
        ratesData: state.rates,
        creditDues: state.creditDues,
        creditDueMonths: state.creditDueMonths,
        entryActuals: state.entryActuals,
        entryActualDates: state.entryActualDates,
        deletedForecasts: state.deletedForecasts,
        ...(state.clearedForecasts.length ? { clearedForecasts: state.clearedForecasts } : {}),
        creditSettlementOverrides: state.creditSettlementOverrides,
        archivedEntries: state.archivedEntries,
        instapayFeeConfig: state.instapayFeeConfig,
      };
      saveStorage(STORAGE_KEYS.resetBackup, backupPayload);
      const emptyEntries: CashEntry[] = [];
      const emptyInstallments: Installment[] = [];
      const emptyStorage: StorageAsset[] = [];
      const emptyJobs: JobItem[] = [];
      const resetAccounts = structuredClone(defaultAccounts);
      const resetSalary = structuredClone(defaultSalaryPattern);
      const resetRates = structuredClone(defaultRates);
      const resetSnapshot: BudgetFinancialSnapshot = {
        entries: emptyEntries,
        archivedEntries: emptyEntries,
        accounts: resetAccounts,
        payPredictor: '', salaryPattern: resetSalary,
        rates: resetRates,
        creditDues: {},
        creditDueMonths: {},
        creditSettlementOverrides: {},
        salaryAnchorMonth: DateUtils.currentYearMonth(),
        installments: emptyInstallments,
        storageAssets: emptyStorage,
        partTimeJobs: emptyJobs,
        entryActuals: {},
        entryActualDates: {},
        deletedForecasts: [],
        clearedForecasts: [],
        instapayFeeConfig: { ...DEFAULT_INSTAPAY_FEE_CONFIG },
      };
      persistFinancialSnapshot(resetSnapshot);
      set(resetSnapshot);
      scheduleAutoDriveSync(get);
    });
  },

  restoreResetBackup: () => {
    // Check in-memory store / localStorage migration
    let backup = loadStorage<Record<string, unknown> | null>(STORAGE_KEYS.resetBackup, null);
    if (!backup && typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEYS.resetBackup);
      if (raw) {
        try {
          backup = JSON.parse(raw) as Record<string, unknown>;
        } catch {}
      }
    }
    if (!backup) return false;
    try {
      return get().runTransaction('Restore Reset Backup', () => {
        const restored: BudgetFinancialSnapshot = {
          payPredictor: normalizePaySetup(backup.payPredictor),
          salaryPattern: (backup.salaryPattern as SalaryPayment[]) || defaultSalaryPattern,
          salaryAnchorMonth: (backup.salaryAnchorMonth as string) || DateUtils.currentYearMonth(),
          entries: upgradeLoadedEntries((backup.cashEntries as CashEntry[]) || []),
          installments: (backup.installments as Installment[]) || [],
          storageAssets: (backup.storageAssets as StorageAsset[]) || [],
          accounts: withoutCashAccount((backup.accountBalances as Record<string, AccountBalance>) || defaultAccounts),
          partTimeJobs: (backup.partTimeJobs as JobItem[]) || [],
          rates: (backup.ratesData as RatesData) || defaultRates,
          creditDues: (backup.creditDues as Record<string, Record<string, number>>) || {},
          creditDueMonths: (backup.creditDueMonths as Record<string, string[]>) || {},
          entryActuals: (backup.entryActuals as Record<string, number>) || {},
          entryActualDates: (backup.entryActualDates as Record<string, string>) || {},
          deletedForecasts: (backup.deletedForecasts as string[]) || [],
          clearedForecasts: (backup.clearedForecasts as string[]) || [],
          creditSettlementOverrides: (backup.creditSettlementOverrides as Record<string, CreditSettlementOverride>) || {},
          archivedEntries: upgradeLoadedEntries((backup.archivedEntries as CashEntry[]) || []),
          instapayFeeConfig: normalizeInstaPayFeeConfig(backup.instapayFeeConfig),
        };
        persistFinancialSnapshot(restored);
        void removeStorage(STORAGE_KEYS.resetBackup);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.removeItem(STORAGE_KEYS.resetBackup);
          } catch {}
        }
        set(restored);
        scheduleAutoDriveSync(get);
        return true;
      });
    } catch (error) {
      console.error('Failed to restore reset backup:', error);
      return false;
    }
  },

  undoImport: () => {
    let backup = loadStorage<Record<string, unknown> | null>(STORAGE_KEYS.importUndoBackup, null);
    if (!backup && typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(STORAGE_KEYS.importUndoBackup);
      if (raw) {
        try {
          backup = JSON.parse(raw) as Record<string, unknown>;
        } catch {}
      }
    }
    if (!backup) return false;
    try {
      return get().runTransaction('Undo Data Import', () => {
        const restored: BudgetFinancialSnapshot = {
          payPredictor: normalizePaySetup(backup.payPredictor),
          salaryPattern: (backup.salaryPattern as SalaryPayment[]) || defaultSalaryPattern,
          salaryAnchorMonth: (backup.salaryAnchorMonth as string) || DateUtils.currentYearMonth(),
          entries: upgradeLoadedEntries((backup.entries as CashEntry[]) || []),
          installments: (backup.installments as Installment[]) || [],
          storageAssets: (backup.storageAssets as StorageAsset[]) || [],
          accounts: withoutCashAccount((backup.accounts as Record<string, AccountBalance>) || defaultAccounts),
          partTimeJobs: (backup.partTimeJobs as JobItem[]) || [],
          rates: (backup.rates as RatesData) || defaultRates,
          creditDues: (backup.creditDues as Record<string, Record<string, number>>) || {},
          creditDueMonths: (backup.creditDueMonths as Record<string, string[]>) || {},
          entryActuals: (backup.entryActuals as Record<string, number>) || {},
          entryActualDates: (backup.entryActualDates as Record<string, string>) || {},
          deletedForecasts: (backup.deletedForecasts as string[]) || [],
          clearedForecasts: (backup.clearedForecasts as string[]) || [],
          creditSettlementOverrides: (backup.creditSettlementOverrides as Record<string, CreditSettlementOverride>) || {},
          archivedEntries: upgradeLoadedEntries((backup.archivedEntries as CashEntry[]) || []),
          instapayFeeConfig: normalizeInstaPayFeeConfig(backup.instapayFeeConfig),
        };
        persistFinancialSnapshot(restored);
        void removeStorage(STORAGE_KEYS.importUndoBackup);
        if (typeof localStorage !== 'undefined') {
          try {
            localStorage.removeItem(STORAGE_KEYS.importUndoBackup);
          } catch {}
        }
        set(restored);
        scheduleAutoDriveSync(get);
        return true;
      });
    } catch (err) {
      console.error('Failed to undo import:', err);
      return false;
    }
  },

  isStorageReady: false,
  storageRecoveryRequired: false,
  initStorage: async (force = false) => {
    if (get().isStorageReady && !force) return;
    if (initStoragePromise && !force) return initStoragePromise;

    const promise = (async () => {
      try {
        if (!get().isStorageReady) {
          await migrateFromLocalStorageIfNeeded(STORAGE_KEYS);
        }
        const keysToLoad = Object.values(STORAGE_KEYS);
        const [storedData, undoData] = await Promise.all([
          loadAllFromIndexedDB(keysToLoad, true),
          restoreUndoHistoryFromStorage(),
        ]);

        const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
        const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
        const checks: Array<[string, (value: unknown) => boolean]> = [
          ...[STORAGE_KEYS.entries, STORAGE_KEYS.archivedEntries].map(key => [key, (value: unknown) => Array.isArray(value) && value.every(item => record(item) && typeof item.id === 'string' && typeof item.date === 'string' && finite(item.amount) && (item.type === 'income' || item.type === 'expense'))] as [string, (value: unknown) => boolean]),
          [STORAGE_KEYS.accounts, value => record(value) && Object.values(value).every(item => record(item) && typeof item.name === 'string' && finite(item.balance))],
          [STORAGE_KEYS.rates, value => record(value) && ['currencies', 'gold'].every(key => Array.isArray(value[key]) && value[key].every((item: unknown) => record(item) && typeof item.name === 'string' && finite(item.buy) && finite(item.sell)))],
          [STORAGE_KEYS.installments, value => Array.isArray(value) && value.every(item => record(item) && typeof item.id === 'string' && typeof item.startMonth === 'string' && finite(item.amount))],
          [STORAGE_KEYS.partTimeJobs, value => Array.isArray(value) && value.every(item => record(item) && typeof item.id === 'string' && typeof item.title === 'string' && (!item.payments || (Array.isArray(item.payments) && item.payments.every(payment => record(payment) && finite(payment.amount)))))],
        ];
        for (const [key, validate] of checks) {
          if (storedData[key] !== undefined && !validate(storedData[key])) {
            showAppNotice(`Stored budget data is invalid (${key}). The source has been retained for recovery. Export a recovery backup before making edits.`, 'danger');
            throw new Error(`Invalid stored budget data: ${key}`);
          }
        }

        const updates: Partial<BudgetStoreState> = { isStorageReady: true, storageRecoveryRequired: false };
        // Respect the immediately stored preference, or recover the older IndexedDB-only setting.
        const accents = ['blue', 'teal', 'amber', 'rose', 'purple'] as const;
        const isAccent = (value:unknown):value is BudgetStoreState['accent'] => accents.some(a=>a===value);
        let savedAccent:unknown;
        try {
          if(typeof localStorage!=='undefined') savedAccent=JSON.parse(localStorage.getItem(STORAGE_KEYS.accent) || 'null');
        } catch { /* Ignore a damaged or unavailable preference copy. */ }
        const indexedAccent=storedData[STORAGE_KEYS.accent];
        const accent=isAccent(savedAccent)?savedAccent:isAccent(indexedAccent)?indexedAccent:undefined;
        if(accent){
          updates.accent=accent;
          try { if(typeof localStorage!=='undefined') localStorage.setItem(STORAGE_KEYS.accent,JSON.stringify(accent)); }
          catch { /* Storage permission does not affect the loaded preference. */ }
        }


        if (storedData && Object.keys(storedData).length > 0) {
          if (storedData[STORAGE_KEYS.entries]) {
            updates.entries = upgradeLoadedEntries(storedData[STORAGE_KEYS.entries] as CashEntry[]);
          }
          if (storedData[STORAGE_KEYS.archivedEntries]) {
            updates.archivedEntries = upgradeLoadedEntries(storedData[STORAGE_KEYS.archivedEntries] as CashEntry[]);
          }
          if (storedData[STORAGE_KEYS.accounts]) {
            updates.accounts = withoutCashAccount(storedData[STORAGE_KEYS.accounts] as Record<string, AccountBalance>);
          }
          if (storedData[STORAGE_KEYS.payPredictor] !== undefined) {
            updates.payPredictor = normalizePaySetup(storedData[STORAGE_KEYS.payPredictor]);
          }
          if (storedData[STORAGE_KEYS.salary]) {
            updates.salaryPattern = storedData[STORAGE_KEYS.salary] as SalaryPayment[];
          }
          if (storedData[STORAGE_KEYS.installments]) {
            updates.installments = storedData[STORAGE_KEYS.installments] as Installment[];
          }
          if (storedData[STORAGE_KEYS.rates]) {
            updates.rates = storedData[STORAGE_KEYS.rates] as RatesData;
          }
          if (storedData[STORAGE_KEYS.storage]) {
            updates.storageAssets = ((storedData[STORAGE_KEYS.storage] as StorageAsset[]) || []).map((asset) => {
              const loc = inferAssetLocation(asset);
              return {
                ...asset,
                locationType: asset.locationType || loc.locationType,
                location: asset.location || loc.location,
                locationLabel: asset.locationLabel || loc.locationLabel,
              };
            });
          }
          if (storedData[STORAGE_KEYS.partTimeJobs]) {
            updates.partTimeJobs = storedData[STORAGE_KEYS.partTimeJobs] as JobItem[];
          }
          if (storedData[STORAGE_KEYS.entryActuals]) {
            updates.entryActuals = storedData[STORAGE_KEYS.entryActuals] as Record<string, number>;
          }
          if (storedData[STORAGE_KEYS.entryActualDates]) {
            updates.entryActualDates = storedData[STORAGE_KEYS.entryActualDates] as Record<string, string>;
          }
          if (storedData[STORAGE_KEYS.instapayFeeConfig] !== undefined) {
            updates.instapayFeeConfig = normalizeInstaPayFeeConfig(storedData[STORAGE_KEYS.instapayFeeConfig]);
          }
          if (storedData[STORAGE_KEYS.creditDues]) {
            updates.creditDues = storedData[STORAGE_KEYS.creditDues] as Record<string, Record<string, number>>;
          }
          if (storedData[STORAGE_KEYS.creditDueMonths]) {
            updates.creditDueMonths = storedData[STORAGE_KEYS.creditDueMonths] as Record<string, string[]>;
          }
          if (storedData[STORAGE_KEYS.creditSettlementOverrides]) {
            updates.creditSettlementOverrides = storedData[STORAGE_KEYS.creditSettlementOverrides] as Record<string, CreditSettlementOverride>;
          }
          if (storedData[STORAGE_KEYS.salaryAnchor]) {
            updates.salaryAnchorMonth = storedData[STORAGE_KEYS.salaryAnchor] as string;
          }
          if (storedData[STORAGE_KEYS.deletedForecasts]) {
            updates.deletedForecasts = storedData[STORAGE_KEYS.deletedForecasts] as string[];
          }
          const deletedIds = updates.deletedForecasts ?? get().deletedForecasts;
          const clearedIds = storedData[STORAGE_KEYS.clearedForecasts];
          updates.clearedForecasts = Array.isArray(clearedIds)
            ? clearedIds.filter((id): id is string => typeof id === 'string' && deletedIds.includes(id))
            : [];
          if (storedData[STORAGE_KEYS.theme]) {
            updates.theme = storedData[STORAGE_KEYS.theme] as 'dark' | 'light' | 'oled';
          }
          if (storedData[STORAGE_KEYS.sidebarCollapsed] !== undefined) {
            updates.sidebarCollapsed = Boolean(storedData[STORAGE_KEYS.sidebarCollapsed]);
          }
          if (storedData[STORAGE_KEYS.salaryCollapsed] !== undefined) {
            updates.salaryCollapsed = Boolean(storedData[STORAGE_KEYS.salaryCollapsed]);
          }
          if (storedData[STORAGE_KEYS.installmentsCollapsed] !== undefined) {
            updates.installmentsCollapsed = Boolean(storedData[STORAGE_KEYS.installmentsCollapsed]);
          }
          if (storedData[STORAGE_KEYS.expenseMixCollapsed] !== undefined) {
            updates.expenseMixCollapsed = Boolean(storedData[STORAGE_KEYS.expenseMixCollapsed]);
          }
          if (storedData[STORAGE_KEYS.historyAnalyticsCollapsed] !== undefined) {
            updates.historyAnalyticsCollapsed = Boolean(storedData[STORAGE_KEYS.historyAnalyticsCollapsed]);
          }
          if (storedData[STORAGE_KEYS.historyAdminUnlocked] !== undefined) {
            updates.historyAdminUnlocked = Boolean(storedData[STORAGE_KEYS.historyAdminUnlocked]);
          }
          if (storedData[STORAGE_KEYS.lastDriveSync]) {
            updates.lastDriveSyncTime = storedData[STORAGE_KEYS.lastDriveSync] as string;
          }
          if (storedData[STORAGE_KEYS.lastLocalModified]) {
            const mod = Number(storedData[STORAGE_KEYS.lastLocalModified]);
            if (!isNaN(mod) && mod > 0) {
              updates.lastLocalModified = mod;
              setLastLocalMutationTimestamp(mod);
            }
          }
        }

        const plans = updates.installments || get().installments;
        updates.entryActuals = migrateInstallmentOccurrenceKeys(plans, updates.entryActuals || get().entryActuals);
        updates.entryActualDates = migrateInstallmentOccurrenceKeys(plans, updates.entryActualDates || get().entryActualDates);
        if (JSON.stringify(updates.entryActuals) !== JSON.stringify(storedData[STORAGE_KEYS.entryActuals] || {})) saveStorage(STORAGE_KEYS.entryActuals, updates.entryActuals);
        if (JSON.stringify(updates.entryActualDates) !== JSON.stringify(storedData[STORAGE_KEYS.entryActualDates] || {})) saveStorage(STORAGE_KEYS.entryActualDates, updates.entryActualDates);

        if (undoData) {
          updates.undoStack = undoData.undoStack;
          updates.redoStack = undoData.redoStack;
        }

        // Verify Google Drive connection health on storage load
        // Do not mark 'expired' immediately; App.tsx will attempt silent token refresh first
        const storedUser = getStoredDriveUser();
        if (storedUser) {
          updates.driveUser = storedUser;
        }
        if (storedData[STORAGE_KEYS.gdriveAutoSync] !== undefined) {
          updates.driveAutoSync = Boolean(storedData[STORAGE_KEYS.gdriveAutoSync]);
        }
        if (storedData[STORAGE_KEYS.hasUnsyncedChanges] !== undefined) {
          updates.hasUnsyncedChanges = Boolean(storedData[STORAGE_KEYS.hasUnsyncedChanges]);
        }

        const prevSuppress = suppressAutoSync;
        setSuppressAutoSync(true);
        try {
          set(updates);
        } finally {
          setSuppressAutoSync(prevSuppress);
        }
      } catch (err) {
        console.warn('initStorage failed:', err);
        set({ isStorageReady: true, storageRecoveryRequired: true });
      } finally {
        setInitStoragePromise(null);
      }
    })();

    setInitStoragePromise(promise);
    return promise;
  },
};
};
