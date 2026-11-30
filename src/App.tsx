import { DRIVE_AVAILABLE, IS_BUDGET_PREVIEW } from './utils/buildMode';
import React, { useState, useEffect } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { STORAGE_KEYS, useBudgetStore } from './store/useBudgetStore';
import { useHashRouting } from './hooks/useHashRouting';
import { CalendarWorkspace } from './components/Calendar/CalendarWorkspace';
import { AccountSetupModal } from './components/Layout/WorkspaceSettings';
import { readWorkspacePreferences, saveWorkspacePreferences } from './components/Layout/workspacePreferences';

// Modals
import { EntryModal, type PendingFullPayment } from './components/Modals/EntryModal';
import { LoanBridgeModal } from './components/Modals/LoanBridgeModal';
import { StorageModal } from './components/Modals/StorageModal';
import { InstallmentModal } from './components/Modals/InstallmentModal';
import {
  JobFormModal,
  JobLogDayModal,
  JobExpenseModal,
  JobPaymentModal,
  JobForecastModal,
} from './components/Modals/JobModals';
import { RateModal } from './components/Modals/RateModal';
import { DriveSyncModal } from './components/Modals/DriveSyncModal';
import { SyncConflictModal } from './components/Modals/SyncConflictModal';
import { DataToolsModal } from './components/Modals/DataToolsModal';
import { DeductAccountModal } from './components/Modals/DeductAccountModal';
import { AccountTransferModal } from './components/Modals/AccountTransferModal';
import { QuickAddModal, CommandPaletteModal } from './components/Modals/QuickAddModal';
import { UndoToast, showAppNotice } from './components/Common/UndoToast';
import { DriveReconnectBanner } from './components/Common/DriveReconnectBanner';
import { autoFetchLatestRates } from './engine/currency';
import {
  getStoredDriveUser,
  getStoredDriveToken,
  getStoredDriveAutoSync,
  refreshDriveTokenSilently,
  preWarmGisTokenClient,
  requestSilentTokenOnUserGesture,
} from './services/googleDriveClient';
import { getSyncEngine } from './services/syncEngine';
import { flushPendingDriveSyncNow } from './store/slices/common';
import { downloadRecoveryBackup, getPersistenceError, onPersistenceChange, retryFailedStorageWrites, onStorageChange } from './utils/storageAdapter';
import type { CashEntry, InstaPayRefund, JobItem, Installment } from './types';

export const App: React.FC = () => {
  const { 
    activeTab, 
    theme,
    accent,
    closeMobileSidebar, 
    updateRates,
  } = useBudgetStore(
    useShallow((state) => ({
      activeTab: state.activeTab,
      theme: state.theme,
      accent: state.accent,
      closeMobileSidebar: state.closeMobileSidebar,
      updateRates: state.updateRates,
    }))
  );

  useHashRouting();

  // Modals state
  const [setupOpen, setSetupOpen] = useState(false);
  const [preferences, setPreferences] = useState(readWorkspacePreferences);
  const [entryModalOpen, setEntryModalOpen] = useState(false);
  const [entryModalType, setEntryModalType] = useState<'expense' | 'income'>('expense');
  const [entryToEdit, setEntryToEdit] = useState<CashEntry | null>(null);
  const [presetActual,setPresetActual]=useState<number>();

  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [storageModalOpen, setStorageModalOpen] = useState(false);
  const [installmentModalOpen, setInstallmentModalOpen] = useState(false);
  const [installmentToEdit, setInstallmentToEdit] = useState<Installment | null>(null);

  // Job Modals
  const [jobModalOpen, setJobModalOpen] = useState(false);
  const [jobToEdit, setJobToEdit] = useState<JobItem | null>(null);
  const [logDayModalOpen, setLogDayModalOpen] = useState(false);
  const [selectedJobIdForDay, setSelectedJobIdForDay] = useState<string | null>(null);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [selectedJobIdForExpense, setSelectedJobIdForExpense] = useState<string | null>(null);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [selectedJobIdForPayment, setSelectedJobIdForPayment] = useState<string | null>(null);
  const [forecastModalOpen, setForecastModalOpen] = useState(false);
  const [selectedJobIdForForecast, setSelectedJobIdForForecast] = useState<string | null>(null);

  // Rate Modal
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [rateModalType, setRateModalType] = useState<'currency' | 'gold'>('currency');

  // Sync & Tools
  const [driveSyncOpen, setDriveSyncOpen] = useState(false);
  const [dataToolsOpen, setDataToolsOpen] = useState(false);
  const requiresRecovery = useBudgetStore(state => state.storageRecoveryRequired);
  const storageReady = useBudgetStore(state => state.isStorageReady);
  const [recoveryExportError, setRecoveryExportError] = useState(false);
  const [unsaved, setUnsaved] = useState(getPersistenceError);
  useEffect(() => onPersistenceChange(() => {
    const failed = getPersistenceError();
    setUnsaved(failed);
    if (failed && !useBudgetStore.getState().hasUnsyncedChanges) useBudgetStore.getState().setHasUnsyncedChanges(true);
  }), []);

  // Deduct prompt modal
  const [deductModalOpen, setDeductModalOpen] = useState(false);
  const [deductEntry, setDeductEntry] = useState<CashEntry | null>(null);
  const [deductActualAmount, setDeductActualAmount] = useState<number>(0);
  const [deductRefunds, setDeductRefunds] = useState<InstaPayRefund[] | undefined>();

  const [pendingFullPayment, setPendingFullPayment] = useState<PendingFullPayment>();

  // Account Transfer modal
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferFromAccount, setTransferFromAccount] = useState<string | undefined>(undefined);
  const [transferToAccount, setTransferToAccount] = useState<string | undefined>(undefined);
  const [transferAmount, setTransferAmount] = useState<number | undefined>(undefined);
  const [transferReason, setTransferReason] = useState<string | undefined>(undefined);

  const handleOpenTransferModal = (from?: string, to?: string, amount?: number, reason?: string) => {
    setTransferFromAccount(from);
    setTransferToAccount(to);
    setTransferAmount(amount);
    setTransferReason(reason);
    setTransferModalOpen(true);
  };

  // Apply theme to document and update mobile status bar / browser chrome
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme === 'light' ? 'light' : 'dark');
    document.documentElement.setAttribute('data-oled', String(theme === 'oled'));
    try {
      localStorage.setItem('budget-control-theme', JSON.stringify(theme));
    } catch {}
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#f6f9fe' : '#0d1829');
    }
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-accent', accent);
  }, [accent]);

  // Initialize high-capacity IndexedDB storage and persistent undo history
  useEffect(() => {
    void useBudgetStore.getState().initStorage();
  }, []);

  // Multi-tab sync coordination using BroadcastChannel via storageAdapter.
  // When another tab modifies data, hot-hydrate the updated state cleanly without bounce-back upload
  useEffect(() => {
    const dataKeys = new Set<string>([
      STORAGE_KEYS.entries,
      STORAGE_KEYS.archivedEntries,
      STORAGE_KEYS.installments,
      STORAGE_KEYS.storage,
      STORAGE_KEYS.accounts,
      STORAGE_KEYS.partTimeJobs,
      STORAGE_KEYS.rates,
      STORAGE_KEYS.creditDues,
      STORAGE_KEYS.creditDueMonths,
      STORAGE_KEYS.creditSettlementOverrides,
      STORAGE_KEYS.instapayFeeConfig,
      STORAGE_KEYS.entryActuals,
      STORAGE_KEYS.entryActualDates,
      STORAGE_KEYS.deletedForecasts,
      STORAGE_KEYS.salary,
      STORAGE_KEYS.salaryAnchor,
    ]);
    const unsubscribe = onStorageChange((key: string) => {
      const isBatch = key === '__batch__';
      const isDataKey = key && dataKeys.has(key);
      if (isBatch || isDataKey) {
        // Silently hot-hydrate from storage in secondary tab via syncEngine
        void getSyncEngine().handleIncomingStorageChange();
      }
    });
    return unsubscribe;
  }, []);



  useEffect(() => {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) return;
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    void navigator.serviceWorker.register(swUrl).catch((error) => {
      console.error('Failed to register service worker:', error);
    });
  }, []);



  // Auto-fetch live currency & gold rates and continuous multi-device sync
  useEffect(() => {
    let isMounted = true;
    const SYNC_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
    const RATES_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
    let lastBackgroundCheckTime = 0;
    let lastRatesFetchTime = 0;
    let hasPendingInteractionListener = false;
    let cleanupPendingInteraction: (() => void) | null = null;

    const fetchRates = async (force = false) => {
      if (IS_BUDGET_PREVIEW || !navigator.onLine) return;
      if (!force && Date.now() - lastRatesFetchTime < RATES_INTERVAL_MS) return;
      try {
        const state = useBudgetStore.getState();
        if (!state.isStorageReady || state.storageRecoveryRequired) return;
        const currentRates = state.rates;
        const updated = await autoFetchLatestRates(currentRates);
        if (updated && isMounted && !useBudgetStore.getState().storageRecoveryRequired) {
          lastRatesFetchTime = Date.now();
          updateRates(updated);
        }
      } catch (err) {
        console.warn('Auto fetch rates skipped:', err);
      }
    };

    const runSyncAsLeader = async (trigger: 'poll' | 'tab_reactivated' | 'online' | 'token_refreshed') => {
      const budget = useBudgetStore.getState();
      if (!DRIVE_AVAILABLE || !budget.isStorageReady || budget.storageRecoveryRequired) return;
      if (!navigator.onLine || document.visibilityState !== 'visible') return;
      lastBackgroundCheckTime = Date.now();

      const driveUser = getStoredDriveUser();
      let driveToken = getStoredDriveToken();
      const driveAutoSync = getStoredDriveAutoSync();

      // Silent token refresh check
      if (driveUser && !driveToken) {
        driveToken = await refreshDriveTokenSilently();
      }

      if (driveUser && !driveToken) {
        // Pre-warm GIS client for immediate synchronous activation on user gesture
        void preWarmGisTokenClient();
        if (!hasPendingInteractionListener) {
          hasPendingInteractionListener = true;
          const onFirstInteraction = () => {
            hasPendingInteractionListener = false;
            cleanupPendingInteraction = null;
            window.removeEventListener('click', onFirstInteraction, true);
            window.removeEventListener('keydown', onFirstInteraction, true);
            if (!getStoredDriveToken()) {
              requestSilentTokenOnUserGesture();
            }
          };
          cleanupPendingInteraction = () => {
            window.removeEventListener('click', onFirstInteraction, true);
            window.removeEventListener('keydown', onFirstInteraction, true);
          };
          window.addEventListener('click', onFirstInteraction, { capture: true, once: true });
          window.addEventListener('keydown', onFirstInteraction, { capture: true, once: true });
        }

        const state = useBudgetStore.getState();
        if (state.driveSyncStatus !== 'expired') {
          state.setDriveSyncStatus('idle');
        }
        return;
      }

      if (!driveToken || !driveAutoSync) return;

      // Coordinate background sync via Web Locks API (Leader Tab Election)
      if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks?.request) {
        try {
          await navigator.locks.request('budget-control-sync-leader', { ifAvailable: true }, async (lock) => {
            if (!lock) {
              // Another tab is actively acting as sync leader
              return;
            }
            await getSyncEngine().sync(trigger);
          });
        } catch {
          await getSyncEngine().sync(trigger);
        }
      } else {
        await getSyncEngine().sync(trigger);
      }
    };

    const handleSyncAndRates = async (options?: { isBackgroundPoll?: boolean; forceRates?: boolean; trigger?: 'poll' | 'tab_reactivated' | 'online' | 'token_refreshed' }) => {
      const trigger = options?.trigger || (options?.isBackgroundPoll ? 'poll' : 'tab_reactivated');
      await runSyncAsLeader(trigger);
      await fetchRates(options?.forceRates);
    };

    void handleSyncAndRates({ isBackgroundPoll: false, forceRates: true, trigger: 'poll' });

    const pollInterval = setInterval(() => {
      void handleSyncAndRates({ isBackgroundPoll: true, trigger: 'poll' });
    }, SYNC_INTERVAL_MS);

    const onTabReactivated = () => {
      const state = useBudgetStore.getState();
      if (state.hasUnsyncedChanges || Date.now() - lastBackgroundCheckTime >= SYNC_INTERVAL_MS) {
        void handleSyncAndRates({ isBackgroundPoll: true, trigger: 'tab_reactivated' });
      }
    };

    const onOnline = () => {
      void handleSyncAndRates({ isBackgroundPoll: true, trigger: 'online' });
    };

    const onTokenRefreshed = () => {
      void handleSyncAndRates({ isBackgroundPoll: true, trigger: 'token_refreshed' });
    };

    const onTokenFailed = () => {
      useBudgetStore.getState().setDriveSyncStatus('expired');
    };

    // Mobile background flush: flush pending debounced sync immediately when switching apps or locking phone
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingDriveSyncNow(() => useBudgetStore.getState());
      } else {
        onTabReactivated();
      }
    };

    const onPageUnload = () => {
      flushPendingDriveSyncNow(() => useBudgetStore.getState());
    };

    window.addEventListener('budget-drive-token-refreshed', onTokenRefreshed);
    window.addEventListener('budget-drive-token-failed', onTokenFailed);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onPageUnload);
    window.addEventListener('beforeunload', onPageUnload);
    window.addEventListener('focus', onTabReactivated);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      isMounted = false;
      clearInterval(pollInterval);
      if (cleanupPendingInteraction) {
        cleanupPendingInteraction();
        cleanupPendingInteraction = null;
      }
      window.removeEventListener('budget-drive-token-refreshed', onTokenRefreshed);
      window.removeEventListener('budget-drive-token-failed', onTokenFailed);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onPageUnload);
      window.removeEventListener('beforeunload', onPageUnload);
      window.removeEventListener('focus', onTabReactivated);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [updateRates, storageReady, requiresRecovery]);

  // Global Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!storageReady || requiresRecovery) return;
      if (e.key === 'Escape') {
        const openDialogs = Array.from(document.querySelectorAll<HTMLDialogElement>('dialog.native-dialog[open]'));
        const dialog = openDialogs.at(-1);
        if (dialog) {
          e.preventDefault();
          const closeBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Close"], button[aria-label="Close dialog"], button.close-dialog-btn');
          if (closeBtn) {
            closeBtn.click();
            return;
          }
        }
        closeMobileSidebar();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }

      // Don't trigger if user is typing in an input/textarea
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      // Ignore auto-repeat and never fire app shortcuts while a modal is open.
      if (e.repeat) return;
      if (document.querySelector('dialog[open]') || quickAddOpen || commandPaletteOpen) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        setCommandPaletteOpen(open => !open);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'e') {
        e.preventDefault();
        setEntryModalType('expense');
        setEntryToEdit(null);
        setEntryModalOpen(true);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        setEntryModalType('income');
        setEntryToEdit(null);
        setEntryModalOpen(true);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        setLoanModalOpen(true);
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 't') {
        e.preventDefault();
        handleOpenTransferModal();
      } else if (e.key === '/') {
        const search = document.querySelector<HTMLInputElement>(`#${activeTab} input[type="search"]`);
        if (search) {
          e.preventDefault();
          search.focus();
          search.select();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeMobileSidebar, activeTab, quickAddOpen, commandPaletteOpen, storageReady, requiresRecovery]);

  const handleOpenEntryModal = (type: 'expense' | 'income') => {
    setEntryModalType(type);
    setEntryToEdit(null);
    setEntryModalOpen(true);
  };

  const handleOpenJobModal = (job?: JobItem) => {
    setJobToEdit(job || null);
    setJobModalOpen(true);
  };

  const handleOpenLogDay = (jobId: string) => {
    setSelectedJobIdForDay(jobId);
    setLogDayModalOpen(true);
  };

  const handleOpenJobExpense = (jobId: string) => {
    setSelectedJobIdForExpense(jobId);
    setExpenseModalOpen(true);
  };

  const handleOpenJobPayment = (jobId: string) => {
    setSelectedJobIdForPayment(jobId);
    setPaymentModalOpen(true);
  };

  const handleOpenJobForecast = (jobId: string) => {
    setSelectedJobIdForForecast(jobId);
    setForecastModalOpen(true);
  };

  const handleOpenRateModal = (type: 'currency' | 'gold') => {
    setRateModalType(type);
    setRateModalOpen(true);
  };

  const handleDeductPrompt = (entry: CashEntry, actualAmount: number, refunds?: InstaPayRefund[], pending?: PendingFullPayment) => {
    setPendingFullPayment(pending);
    setDeductEntry(entry);
    setDeductActualAmount(actualAmount);
    setDeductRefunds(refunds);
    setDeductModalOpen(true);
  };

  const openDrivePanel = () => {
    if (!DRIVE_AVAILABLE) {
      showAppNotice('Google Drive is disabled in this preview.', 'warning');
      return;
    }
    setDriveSyncOpen(true);
  };
  const exportRecovery = () => {
    setRecoveryExportError(false);
    void downloadRecoveryBackup().catch(() => setRecoveryExportError(true));
  };
  const inlineEntry=false;
  const entryEditor=(
  <EntryModal inline={inlineEntry}
        isOpen={entryModalOpen}
        defaultExpenseAccount={preferences.primaryBank}
        allowHomePayment={activeTab !== 'history'}
        allowFundingCorrection={activeTab === 'history'}
        initialType={entryModalType}
        entryToEdit={entryToEdit}
        presetActual={presetActual}
        onClose={() => {setEntryModalOpen(false);setPresetActual(undefined);}}
        onDeductPrompt={handleDeductPrompt}
      />
  );
  if (!storageReady) return <main className="app-shell"><p role="status">Loading your budget…</p></main>;
  if (requiresRecovery) return (
    <main className="app-shell">
      <section className="panel" role="alert">
        <h1>Budget recovery needed</h1>
        <p>Your saved data could not be loaded. Editing and sync are paused.</p>
        <button type="button" onClick={exportRecovery}>Export recovery backup</button>
        <button type="button" onClick={() => { void useBudgetStore.getState().initStorage(true); }}>Retry loading</button>
        {recoveryExportError && <p>Could not export recovery data. Keep this page open and try again.</p>}
      </section>
    </main>
  );
  return (
    <>
      {unsaved && <div role="alert">Changes are not saved to this device. Keep this page open.
        <button type="button" onClick={() => { void retryFailedStorageWrites().catch(() => {}); }}>Retry saving</button>
        <button type="button" onClick={exportRecovery}>Export recovery backup</button>
        {recoveryExportError && <p>Could not export recovery data. Keep this page open and try again.</p>}
      </div>}
      <a className="workspace-skip" href="#workspace-heading" onClick={event => {
        event.preventDefault();
        document.getElementById('workspace-heading')?.focus();
      }}>Skip to content</a>
      <main>
        {DRIVE_AVAILABLE && <DriveReconnectBanner onOpenDriveSync={openDrivePanel} />}
        <CalendarWorkspace preferences={preferences} editor={inlineEntry ? entryEditor : undefined} onDiscardEditor={()=>setEntryModalOpen(false)}
          onEntry={(entry,actual)=>{setPresetActual(actual);setEntryToEdit(entry);setEntryModalType(entry.type);setEntryModalOpen(true);}}
          onNew={handleOpenEntryModal} onTransfer={handleOpenTransferModal}
          onInstallment={inst=>{setInstallmentToEdit(inst??null);setInstallmentModalOpen(true);}}
          onLoan={()=>setLoanModalOpen(true)} onAsset={()=>setStorageModalOpen(true)} onRate={handleOpenRateModal}
          onData={()=>setDataToolsOpen(true)} onSetup={()=>setSetupOpen(true)} onDrive={openDrivePanel} onSearch={()=>setCommandPaletteOpen(true)}
          jobs={{edit:handleOpenJobModal,log:handleOpenLogDay,expense:handleOpenJobExpense,payment:handleOpenJobPayment,forecast:handleOpenJobForecast}} />
      </main>

      {/* Global Command Palette (⌘K / Ctrl+K) */}
      <CommandPaletteModal
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        onOpenExpense={() => handleOpenEntryModal('expense')}
        onOpenIncome={() => handleOpenEntryModal('income')}
        onOpenTransfer={() => handleOpenTransferModal()}
        onOpenLoan={() => setLoanModalOpen(true)}
        onOpenDataTools={() => setDataToolsOpen(true)}
        onOpenDriveSync={openDrivePanel}
      />

      {/* Quick Add Bottom Sheet */}
      <QuickAddModal
        isOpen={quickAddOpen}
        onClose={() => setQuickAddOpen(false)}
        onOpenExpense={() => handleOpenEntryModal('expense')}
        onOpenIncome={() => handleOpenEntryModal('income')}
        onOpenTransfer={() => handleOpenTransferModal()}
        onOpenLoan={() => setLoanModalOpen(true)}
      />

      {!inlineEntry && entryEditor}

      <LoanBridgeModal
        isOpen={loanModalOpen}
        onClose={() => setLoanModalOpen(false)}
      />

      <StorageModal
        isOpen={storageModalOpen}
        onClose={() => setStorageModalOpen(false)}
      />

      <InstallmentModal
        isOpen={installmentModalOpen}
        installmentToEdit={installmentToEdit}
        onClose={() => {
          setInstallmentModalOpen(false);
          setInstallmentToEdit(null);
        }}
      />

      <JobFormModal
        isOpen={jobModalOpen}
        jobToEdit={jobToEdit}
        onClose={() => setJobModalOpen(false)}
      />

      <JobLogDayModal
        isOpen={logDayModalOpen}
        jobId={selectedJobIdForDay}
        onClose={() => setLogDayModalOpen(false)}
      />

      <JobExpenseModal
        isOpen={expenseModalOpen}
        jobId={selectedJobIdForExpense}
        onClose={() => setExpenseModalOpen(false)}
      />

      <JobPaymentModal
        isOpen={paymentModalOpen}
        jobId={selectedJobIdForPayment}
        onClose={() => setPaymentModalOpen(false)}
      />

      <JobForecastModal
        isOpen={forecastModalOpen}
        jobId={selectedJobIdForForecast}
        onClose={() => setForecastModalOpen(false)}
      />

      <RateModal
        isOpen={rateModalOpen}
        rateType={rateModalType}
        onClose={() => setRateModalOpen(false)}
      />

      {DRIVE_AVAILABLE && <DriveSyncModal
        isOpen={driveSyncOpen}
        onClose={() => setDriveSyncOpen(false)}
      />}

      {DRIVE_AVAILABLE && <SyncConflictModal />}

      <DataToolsModal
        isOpen={dataToolsOpen}
        onClose={() => setDataToolsOpen(false)}
      />

      <DeductAccountModal
        isOpen={deductModalOpen}
        entry={deductEntry}
        actualAmount={deductActualAmount}
        refunds={deductRefunds}
        pending={pendingFullPayment}
        onClose={() => { setDeductModalOpen(false); setDeductRefunds(undefined); setPendingFullPayment(undefined); }}
      />

      <AccountTransferModal
        isOpen={transferModalOpen}
        initialFromAccount={transferFromAccount}
        initialToAccount={transferToAccount}
        initialAmount={transferAmount}
        reason={transferReason}
        onClose={() => setTransferModalOpen(false)}
      />

      {setupOpen && <AccountSetupModal open onClose={() => setSetupOpen(false)} initial={preferences}
        onSave={value => {
          saveWorkspacePreferences(value);
          setPreferences(value);
          setSetupOpen(false);
          showAppNotice('Account preferences saved.', 'success');
        }} />}
      <UndoToast />
    </>
  );
};

export default App;
