import { NativeDialog } from '../Common/NativeDialog';
import React, { useState, useRef, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore, STORAGE_KEYS } from '../../store/useBudgetStore';
import { executeAppRefresh } from '../../utils/appRefresh';
import { detectRecurringCandidateGroups } from '../../utils/recurringDetector';
import { migrateBackupPayload } from '../../engine/migration';
import { validateBudgetRestore } from '../../engine/backupValidation';
import { DateUtils } from '../../engine/dateUtils';
import { flushStorageWrites, loadStorageSync, loadStorageAsync } from '../../utils/storageAdapter';
import { showAppNotice, requestAppConfirm } from '../Common/UndoToast';
import {
  Settings,
  X,
  FileSpreadsheet,
  RotateCcw,
  Archive,
  Tag,
  RefreshCw,
  Search,
  Zap,
  Trash2,
  Eye,
  Keyboard,
  CreditCard,
  Calendar,
  Briefcase,
  FileText,
  Info,
  Check,
  AlertTriangle,
  Link,
  Banknote,
} from 'lucide-react';

interface DataToolsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAutoTagPrompt?: () => void;
  onResetPrompt?: () => void;
}

export const DataToolsModal: React.FC<DataToolsModalProps> = ({
  isOpen,
  onClose,
  onAutoTagPrompt,
  onResetPrompt,
}) => {
  const {
    exportJSON,
    importJSON,
    entries,
    archivedEntries,
    deletedForecasts,
    clearedForecasts,
    restoreDeletedForecast,
    clearAllDeletedForecasts,
    linkRecurringSeries,
    unlinkRecurringSeries,
    autoLinkAllRecurringCandidates,
    entryActuals,
    entryActualDates,
    autoTagEntries,
    resetData,
    restoreResetBackup,
    undoImport,
    archiveSettledEntries,
    undoStack,
    clearUndoHistory,
  } = useBudgetStore(
    useShallow((state) => ({
      exportJSON: state.exportJSON,
      importJSON: state.importJSON,
      entries: state.entries,
      archivedEntries: state.archivedEntries,
      deletedForecasts: state.deletedForecasts,
      clearedForecasts: state.clearedForecasts,
      restoreDeletedForecast: state.restoreDeletedForecast,
      clearAllDeletedForecasts: state.clearAllDeletedForecasts,
      linkRecurringSeries: state.linkRecurringSeries,
      unlinkRecurringSeries: state.unlinkRecurringSeries,
      autoLinkAllRecurringCandidates: state.autoLinkAllRecurringCandidates,
      entryActuals: state.entryActuals,
      entryActualDates: state.entryActualDates,
      autoTagEntries: state.autoTagEntries,
      resetData: state.resetData,
      restoreResetBackup: state.restoreResetBackup,
      undoImport: state.undoImport,
      archiveSettledEntries: state.archiveSettledEntries,
      undoStack: state.undoStack,
      clearUndoHistory: state.clearUndoHistory,
    }))
  );
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<string>('');
  const [showDeletedModal, setShowDeletedModal] = useState<boolean>(false);
  const [deletedFilterTerm, setDeletedFilterTerm] = useState<string>('');
  const [showClearedForecasts, setShowClearedForecasts] = useState(false);
  const [showRecurringModal, setShowRecurringModal] = useState<boolean>(false);
  const [recurringFilterTerm, setRecurringFilterTerm] = useState<string>('');

  const recurringGroups = useMemo(() => detectRecurringCandidateGroups(entries, entryActuals), [entries, entryActuals]);
  const unlinkedRecurringCount = useMemo(() => recurringGroups.filter((g) => !g.isFullyLinked).length, [recurringGroups]);

  const filteredRecurringGroups = useMemo(() => {
    if (!recurringFilterTerm.trim()) return recurringGroups;
    const term = recurringFilterTerm.toLowerCase();
    return recurringGroups.filter((g) =>
      g.name.toLowerCase().includes(term) ||
      g.category.toLowerCase().includes(term) ||
      (g.subcategory && g.subcategory.toLowerCase().includes(term)) ||
      String(g.amount).includes(term) ||
      (g.account && g.account.toLowerCase().includes(term))
    );
  }, [recurringGroups, recurringFilterTerm]);

  const [hasResetBackup, setHasResetBackup] = useState(() =>
    Boolean(loadStorageSync(STORAGE_KEYS.resetBackup, null))
  );
  const [hasImportUndoBackup, setHasImportUndoBackup] = useState(() =>
    Boolean(loadStorageSync(STORAGE_KEYS.importUndoBackup, null))
  );

  React.useEffect(() => {
    if (!isOpen) return;
    void loadStorageAsync(STORAGE_KEYS.resetBackup, null).then((val) => {
      setHasResetBackup(Boolean(val));
    });
    void loadStorageAsync(STORAGE_KEYS.importUndoBackup, null).then((val) => {
      setHasImportUndoBackup(Boolean(val));
    });
  }, [isOpen]);

  if (!isOpen) return null;

  const formatDeletedForecast = (id: string) => {
    if (id.startsWith('credit-settlement-')) {
      const parts = id.split('-');
      const account = (parts[2] || '').toUpperCase();
      const month = parts.length >= 5 ? `${parts[3]}-${parts[4]}` : '';
      return {
        icon: <CreditCard size={18} style={{ color: 'var(--kpi-indigo, #818cf8)' }} />,
        title: `${account} Credit Settlement`,
        subtitle: month ? `Cycle month: ${month}` : 'Credit card settlement forecast',
        badge: 'Credit Due',
      };
    }
    if (id.startsWith('installment-')) {
      const parts = id.split('-');
      const month = parts.length >= 4 ? `${parts[parts.length - 2]}-${parts[parts.length - 1]}` : '';
      return {
        icon: <Calendar size={18} style={{ color: 'var(--kpi-cyan, #38bdf8)' }} />,
        title: 'Installment Payment',
        subtitle: month ? `Scheduled for ${month}` : 'Recurring installment forecast',
        badge: 'Installment',
      };
    }
    if (id.startsWith('salary-')) {
      return {
        icon: <Briefcase size={18} style={{ color: 'var(--kpi-emerald, #34d399)' }} />,
        title: 'Salary Forecast Schedule',
        subtitle: 'Calculated salary schedule matrix projection',
        badge: 'Salary',
      };
    }
    return {
      icon: <FileText size={18} style={{ color: 'var(--muted)' }} />,
      title: 'Dismissed Forecast Record',
      subtitle: `ID: ${id}`,
      badge: 'Forecast',
    };
  };

  const clearedSet = new Set(clearedForecasts);
  const dismissedForecasts = deletedForecasts.filter(id => !clearedSet.has(id));
  const clearedCount = deletedForecasts.length - dismissedForecasts.length;
  const visibleForecasts = showClearedForecasts ? deletedForecasts : dismissedForecasts;
  const filteredDeletedForecasts = visibleForecasts.filter((id) => {
    if (!deletedFilterTerm.trim()) return true;
    const term = deletedFilterTerm.toLowerCase();
    const formatted = formatDeletedForecast(id);
    return (
      id.toLowerCase().includes(term) ||
      formatted.title.toLowerCase().includes(term) ||
      formatted.subtitle.toLowerCase().includes(term)
    );
  });

  // Export JSON file download
  const handleExportJSON = () => {
    const dataStr = exportJSON();
    const blob = new Blob([dataStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `budget-control-backup-${DateUtils.todayString()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Export CSV for Excel
  const handleExportCSV = () => {
    const escapeCsv = (value: unknown) => {
      let str = String(value ?? '');
      // Neutralize CSV formula injection (=, +, -, @, \t, \r)
      if (/^[=+\-@\t\r]/.test(str)) {
        str = `'${str}`;
      }
      return `"${str.replace(/"/g, '""')}"`;
    };
    const headers = ['Date', 'Actual Date', 'Category', 'Subcategory / Tags', 'Account', 'Type', 'Source', 'Planned Amount (EGP)', 'Actual Amount (EGP)'];
    const rows = [...entries, ...archivedEntries].map((e) => [
      escapeCsv(e.date),
      escapeCsv(entryActualDates[e.id] || e.actualDate || e.date),
      escapeCsv(e.category),
      escapeCsv([e.subcategory, e.tag].filter(Boolean).join(', ')),
      escapeCsv(e.account || 'cib'),
      escapeCsv(e.type),
      escapeCsv(e.source),
      Number(e.amount || 0),
      escapeCsv(entryActuals[e.id] ?? e.actualAmount ?? ''),
    ]);
    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `budget-control-entries-${DateUtils.todayString()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // File import
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = event.target?.result as string;
      if (content) {
        try {
          const payload: unknown = JSON.parse(content);
          validateBudgetRestore(payload);
          const backup = migrateBackupPayload(payload);
          const missingRates = [...backup.entries, ...backup.archivedEntries].filter(row =>
            row.currency && row.currency !== 'EGP' && row.originalAmount !== undefined && !row.fxRateAtEntry
          ).length;
          if (!await requestAppConfirm({
            title: 'Restore this budget backup?',
            message: `Replace this device’s budget with ${backup.entries.length} active entries, ${backup.archivedEntries.length} archived entries, ${Object.keys(backup.accounts).length} accounts and ${backup.storageAssets.length} assets.` +
              (!backup.entries.length && !backup.archivedEntries.length ? ' This backup has no ledger entries.' : '') +
              (missingRates ? ` ${missingRates} foreign-currency entries have no recorded rate; their saved EGP amounts will be kept.` : ''),
            confirmLabel: 'Restore backup',
            tone: 'warning',
          })) {
            if (e.target.files?.[0] === file) e.target.value = '';
            return;
          }
        } catch (error) {
          showAppNotice(error instanceof Error ? error.message : 'Invalid backup. Nothing was imported.', 'danger');
          if (e.target.files?.[0] === file) e.target.value = '';
          return;
        }
        if (e.target.files?.[0] !== file) return;
        const ok = importJSON(content);
        if (ok) {
          try { await flushStorageWrites(); }
          catch {
            showAppNotice('The restore has not been saved. Keep this page open and use Retry saving or Export recovery backup.', 'danger');
            if (e.target.files?.[0] === file) e.target.value = '';
            return;
          }
          const state = useBudgetStore.getState();
          showAppNotice(
            `Restored ${state.entries.length} entries, ${Object.keys(state.accounts).length} accounts, ${state.storageAssets.length} assets.`,
            'success'
          );
          onClose();
        } else {
          showAppNotice('Failed to parse backup JSON file. Ensure it is a valid Budget Control export.', 'danger');
        }
      }
      if (e.target.files?.[0] === file) e.target.value = '';
    };
    reader.readAsText(file);
  };

  return (
    <>
      <NativeDialog aria-label="Data Backup & System Tools"
        id="dataToolsDialog"
        onDismiss={onClose}
        style={{ maxWidth: '720px', width: 'min(720px, 94vw)' }}
      >
        <div className="dialog-heading">
          <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', margin: 0 }}>
            <Settings size={17} style={{ color: 'var(--brand-primary, #6366f1)' }} />
            <span>Data Backup &amp; System Tools</span>
          </h3>
          <button className="icon-button" type="button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: '16px', padding: '12px 0' }}>
          <div className="data-tools-card" style={{ background: 'var(--surface-soft)', padding: '14px', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '0 0 4px', fontSize: '14px' }}>
              <FileSpreadsheet size={15} style={{ color: 'var(--kpi-cyan, #38bdf8)' }} />
              <span>Data Portability &amp; Spreadsheets</span>
            </h4>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '0 0 10px' }}>
              Export clean records for Microsoft Excel / Sheets, or create complete device backups.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <button className="ghost-button" type="button" onClick={handleExportCSV}>
                Export CSV (Excel)
              </button>
              <button className="ghost-button" type="button" onClick={handleExportJSON}>
                Export Backup (JSON)
              </button>
              <button className="ghost-button" type="button" onClick={() => fileInputRef.current?.click()}>
                Import Backup (JSON)
              </button>
              {hasImportUndoBackup && (
                <button
                  className="ghost-button"
                  type="button"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderColor: 'var(--amber)', color: 'var(--amber)' }}
                  onClick={async () => {
                    const ok = await requestAppConfirm({
                      title: 'Undo Last Import',
                      message: 'Revert the last imported backup and restore previous data?',
                      confirmLabel: 'Revert Import',
                      tone: 'warning',
                    });
                    if (ok && undoImport()) {
                      showAppNotice('Previous data restored from rollback snapshot.', 'success');
                      onClose();
                    }
                  }}
                >
                  <RotateCcw size={13} /> Undo last import
                </button>
              )}
              <input
                type="file"
                ref={fileInputRef}
                accept="application/json"
                hidden
                onChange={handleFileChange}
              />
            </div>
          </div>

          <div className="data-tools-card" style={{ background: 'var(--surface-soft)', padding: '14px', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '0 0 4px', fontSize: '14px' }}>
              <Archive size={15} style={{ color: 'var(--kpi-gold, #fbbf24)' }} />
              <span>Storage Maintenance &amp; Archival</span>
            </h4>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '0 0 10px' }}>
              Archive fully settled past entries to keep active calculations and memory fast.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
              <button
                className="ghost-button"
                type="button"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                onClick={() => {
                  const count = archiveSettledEntries();
                  setFeedbackMsg(count > 0 ? `Archived ${count} settled entries to cold storage.` : 'No past settled entries need archiving.');
                  setTimeout(() => setFeedbackMsg(''), 4500);
                }}
              >
                <Archive size={13} /> Archive Settled Entries ({archivedEntries.length} currently archived)
              </button>
              <button
                className="ghost-button"
                type="button"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderColor: 'var(--blue)', color: 'var(--blue)' }}
                onClick={onAutoTagPrompt ? onAutoTagPrompt : () => {
                  const count = autoTagEntries();
                  setFeedbackMsg(count > 0 ? `Tagged ${count} untagged item(s).` : 'All entries and installments already tagged.');
                  setTimeout(() => setFeedbackMsg(''), 4500);
                }}
              >
                <Tag size={13} /> Auto-Tag Untagged Items
              </button>
            </div>
            {feedbackMsg && (
              <div style={{ marginTop: '10px', fontSize: '12px', color: 'var(--green, #22c55e)', fontWeight: 500, background: 'rgba(34, 197, 94, 0.1)', padding: '6px 10px', borderRadius: '6px' }}>
                {feedbackMsg}
              </div>
            )}
          </div>

          {/* Recurring Series Scanner & Detector */}
          <div className="data-tools-card" style={{ background: 'var(--surface-soft)', padding: '14px', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h4 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: 0, fontSize: '14px' }}>
                <RefreshCw size={14} style={{ color: 'var(--brand-primary, #6366f1)' }} />
                <span>Recurring Series Scanner &amp; Detector</span>
              </h4>
              <span style={{ fontSize: '12px', color: unlinkedRecurringCount > 0 ? 'var(--amber)' : 'var(--muted)', background: 'rgba(0,0,0,0.15)', padding: '2px 8px', borderRadius: '12px' }}>
                {recurringGroups.length} pattern{recurringGroups.length === 1 ? '' : 's'}{unlinkedRecurringCount > 0 ? ` (${unlinkedRecurringCount} unlinked)` : ''}
              </span>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '0 0 10px' }}>
              Scan entries for repeating names and amounts (e.g. subscriptions, bills, salaries) to link them into unified recurring series.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <button
                className="ghost-button"
                type="button"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderColor: unlinkedRecurringCount > 0 ? 'var(--blue)' : undefined, color: unlinkedRecurringCount > 0 ? 'var(--blue)' : undefined }}
                onClick={() => setShowRecurringModal(true)}
              >
                <Search size={13} /> Scan Recurring Patterns ({recurringGroups.length})
              </button>
              {unlinkedRecurringCount > 0 && (
                <button
                  className="ghost-button"
                  type="button"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderColor: 'var(--green)', color: 'var(--green)' }}
                  onClick={() => {
                    const res = autoLinkAllRecurringCandidates();
                    setFeedbackMsg(`Linked ${res.linkedGroupsCount} pattern(s) across ${res.modifiedEntriesCount} entries as recurring series.`);
                    setTimeout(() => setFeedbackMsg(''), 5000);
                  }}
                >
                  <Zap size={13} /> Link All Detected ({unlinkedRecurringCount})
                </button>
              )}
            </div>
          </div>

          {/* Dismissed / Deleted Forecasts Inspector */}
          <div className="data-tools-card" style={{ background: 'var(--surface-soft)', padding: '14px', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
              <h4 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: 0, fontSize: '14px' }}>
                <Trash2 size={14} style={{ color: 'var(--red)' }} />
                <span>Dismissed Forecasts &amp; Deleted Projections</span>
              </h4>
              <span style={{ fontSize: '12px', color: 'var(--muted)', background: 'rgba(0,0,0,0.15)', padding: '2px 8px', borderRadius: '12px' }}>
                {dismissedForecasts.length} dismissed
              </span>
            </div>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '0 0 10px' }}>
              Review auto-calculated forecasts (credit settlements, installments, salary projections) that were dismissed or deleted, with 1-click restore.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <button
                className="ghost-button"
                type="button"
                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', borderColor: dismissedForecasts.length > 0 ? 'var(--amber)' : undefined, color: dismissedForecasts.length > 0 ? 'var(--amber)' : undefined }}
                onClick={() => setShowDeletedModal(true)}
              >
                <Eye size={13} /> View Dismissed Forecasts ({dismissedForecasts.length})
              </button>
            </div>
          </div>

          <div className="data-tools-card" style={{ background: 'var(--surface-soft)', padding: '14px', borderRadius: '8px', border: '1px solid var(--line)' }}>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: '6px', margin: '0 0 4px', fontSize: '14px' }}>
              <RefreshCw size={14} style={{ color: 'var(--kpi-emerald, #34d399)' }} />
              <span>App Lifecycle &amp; Reset</span>
            </h4>
            <p style={{ fontSize: '13px', color: 'var(--muted)', margin: '0 0 10px' }}>
              Reload the application or reset template records.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <button className="ghost-button" type="button" style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }} onClick={() => executeAppRefresh()}>
                <RefreshCw size={13} /> Refresh App
              </button>
              <button
                className="ghost-button"
                type="button"
                style={{ color: 'var(--red)' }}
                onClick={onResetPrompt || (async () => {
                  const ok = await requestAppConfirm({
                    title: 'Reset All Budget Data',
                    message: 'Reset all budget data? A rollback backup will be saved first.',
                    confirmLabel: 'Reset Data',
                    tone: 'danger',
                  });
                  if (ok) {
                    resetData();
                    showAppNotice('Budget data reset. You can undo from Manage Data if needed.', 'info');
                    onClose();
                  }
                })}
              >
                Reset sample data
              </button>
              {hasResetBackup && (
                <button
                  className="ghost-button"
                  type="button"
                  onClick={async () => {
                    const ok = await requestAppConfirm({
                      title: 'Undo Last Reset',
                      message: 'Undo the last reset and restore the previous data?',
                      confirmLabel: 'Restore Data',
                      tone: 'warning',
                    });
                    if (ok && restoreResetBackup()) {
                      showAppNotice('Restored previous data from pre-reset backup.', 'success');
                      onClose();
                    }
                  }}
                >
                  Undo last reset
                </button>
              )}
              {undoStack.length > 0 && (
                <button
                  className="ghost-button"
                  type="button"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--amber, #f59e0b)' }}
                  onClick={async () => {
                    const ok = await requestAppConfirm({
                      title: 'Clear Undo History',
                      message: `Clear all ${undoStack.length} undo history steps? (Current budget remains saved)`,
                      confirmLabel: 'Clear History',
                      tone: 'warning',
                    });
                    if (ok) {
                      const count = undoStack.length;
                      clearUndoHistory();
                      setFeedbackMsg(`Cleared ${count} undo history step(s).`);
                      setTimeout(() => setFeedbackMsg(''), 4000);
                    }
                  }}
                >
                  <Trash2 size={13} /> Clear Undo History ({undoStack.length})
                </button>
              )}
            </div>
          </div>

          <div className="data-tools-shortcuts-box" style={{ padding: '10px 14px', borderRadius: '8px', background: 'var(--surface-soft)', border: '1px solid var(--line)' }}>
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '12px' }}>
              <Keyboard size={13} /> Quick Shortcuts:
            </strong>
            <br />
            <span style={{ fontFamily: 'monospace', fontSize: '11px', color: 'var(--muted)' }}>
              [⌘K / Ctrl+K] Command Palette &nbsp;|&nbsp; [E] Add Expense &nbsp;|&nbsp; [I] Add Income &nbsp;|&nbsp; [L] Take Loan &nbsp;|&nbsp; [Ctrl+B] Toggle Sidebar
            </span>
          </div>
        </div>

        <div className="dialog-actions" style={{ marginTop: '14px' }}>
          <button className="ghost-button" type="button" onClick={onClose}>
            Close
          </button>
        </div>
      </NativeDialog>

      {/* Sub-modal: Dismissed & Deleted Forecasts Inspector */}
      {showDeletedModal && (
        <NativeDialog aria-label="Dismissed Forecasts"
          onDismiss={() => setShowDeletedModal(false)}
          style={{ maxWidth: '640px' }}
        >
          <div className="dialog-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Trash2 size={16} style={{ color: 'var(--red)' }} /> Dismissed Forecasts ({dismissedForecasts.length})
            </h3>
            <button className="icon-button" type="button" aria-label="Close" onClick={() => setShowDeletedModal(false)}>
              <X size={16} />
            </button>
          </div>

          <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '12px 0' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '6px', padding: '10px 12px', fontSize: '12.5px', color: 'var(--ink)' }}>
              <Info size={15} style={{ color: 'var(--kpi-cyan, #38bdf8)', flexShrink: 0, marginTop: '2px' }} />
              <span>When you delete an auto-calculated forecast (like a monthly credit card settlement due or an unmaterialized salary forecast date), it is recorded here so the projection engine knows not to regenerate it. <strong>Clear All</strong> hides the dismissed records without bringing them back. Only <strong>Restore</strong> allows a forecast to be recalculated and displayed again.</span>
            </div>

            {visibleForecasts.length > 0 && (
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <input
                  type="search"
                  placeholder="Filter dismissed forecasts..."
                  value={deletedFilterTerm}
                  onChange={(e) => setDeletedFilterTerm(e.target.value)}
                  className="form-input"
                  style={{ flex: 1, padding: '6px 10px', fontSize: '13px' }}
                />
                <button
                  type="button"
                  className="ghost-button"
                  style={{ color: 'var(--red)', fontSize: '12px', padding: '6px 12px' }}
                  disabled={dismissedForecasts.length === 0}
                  onClick={async () => {
                    const ok = await requestAppConfirm({
                      title: 'Clear Dismissed Forecasts',
                      message: 'Clear all dismissed records from this list? They will stay excluded from the forecast. You can review them later using Show cleared.',
                      confirmLabel: 'Clear All',
                      tone: 'danger',
                    });
                    if (ok) {
                      clearAllDeletedForecasts();
                      setShowClearedForecasts(false);
                    }
                  }}
                >
                  Clear All ({dismissedForecasts.length})
                </button>
              </div>
            )}

            {clearedCount > 0 && (
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' }}>
                <input type="checkbox" checked={showClearedForecasts} onChange={e => setShowClearedForecasts(e.target.checked)} />
                Show cleared ({clearedCount})
              </label>
            )}
            <div style={{ maxHeight: '340px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingRight: '4px' }}>
              {visibleForecasts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--muted)', fontSize: '13.5px' }}>
                  No dismissed forecasts to review.{clearedCount > 0 ? " Cleared forecasts remain excluded." : ""}
                </div>
              ) : filteredDeletedForecasts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '24px 16px', color: 'var(--muted)', fontSize: '13px' }}>
                  No dismissed forecasts match "{deletedFilterTerm}".
                </div>
              ) : (
                filteredDeletedForecasts.map((id) => {
                  const meta = formatDeletedForecast(id);
                  return (
                    <div
                      key={id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        background: 'var(--surface-soft)',
                        border: '1px solid var(--line)',
                        borderRadius: '8px',
                        gap: '12px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                        <span className="inline-icon-wrap">{meta.icon}</span>
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <strong style={{ fontSize: '13px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {meta.title}
                            </strong>
                            <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', background: 'var(--surface-sunken)', color: 'var(--muted)' }}>
                              {meta.badge}{clearedSet.has(id) ? " · Cleared" : ""}
                            </span>
                          </div>
                          <div style={{ fontSize: '11.5px', color: 'var(--muted)', wordBreak: 'break-all' }}>
                            {meta.subtitle}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        className="ghost-button"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 10px', fontSize: '12px', color: 'var(--green)', borderColor: 'var(--green)', flexShrink: 0 }}
                        onClick={() => restoreDeletedForecast(id)}
                        title="Restore this forecast so it can be recalculated and displayed"
                      >
                        <RotateCcw size={12} /> Restore
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="dialog-actions" style={{ marginTop: '12px' }}>
            <button className="ghost-button" type="button" onClick={() => setShowDeletedModal(false)}>
              Back to Tools
            </button>
          </div>
        </NativeDialog>
      )}

      {/* Sub-modal: Recurring Series Scanner */}
      {showRecurringModal && (
        <NativeDialog aria-label="Recurring Series Scanner"
          onDismiss={() => setShowRecurringModal(false)}
          style={{ maxWidth: '680px' }}
        >
          <div className="dialog-heading" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 style={{ margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
              <RefreshCw size={16} style={{ color: 'var(--brand-primary, #6366f1)' }} /> Recurring Series Scanner ({recurringGroups.length})
            </h3>
            <button className="icon-button" type="button" aria-label="Close" onClick={() => setShowRecurringModal(false)}>
              <X size={16} />
            </button>
          </div>

          <div className="dialog-body" style={{ display: 'flex', flexDirection: 'column', gap: '14px', padding: '12px 0' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.25)', borderRadius: '6px', padding: '10px 12px', fontSize: '12.5px', color: 'var(--ink)' }}>
              <Info size={15} style={{ color: 'var(--kpi-cyan, #38bdf8)', flexShrink: 0, marginTop: '2px' }} />
              <span>Groups of 2 or more cash entries with the same name and amount are detected below. Flagging a group as a <strong>Recurring Series</strong> links them so future edits and deletions can apply across the entire series with accurate occurrence counts.</span>
            </div>

            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <input
                type="search"
                placeholder="Filter recurring patterns by name or amount..."
                value={recurringFilterTerm}
                onChange={(e) => setRecurringFilterTerm(e.target.value)}
                className="form-input"
                style={{ flex: 1, padding: '6px 10px', fontSize: '13px' }}
              />
              {unlinkedRecurringCount > 0 && (
                <button
                  type="button"
                  className="ghost-button"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: 'var(--green)', borderColor: 'var(--green)', fontSize: '12px', padding: '6px 12px', whiteSpace: 'nowrap' }}
                  onClick={() => {
                    const res = autoLinkAllRecurringCandidates();
                    setFeedbackMsg(`Linked ${res.linkedGroupsCount} pattern(s) across ${res.modifiedEntriesCount} entries.`);
                    setTimeout(() => setFeedbackMsg(''), 5000);
                  }}
                >
                  <Zap size={13} /> Link All ({unlinkedRecurringCount})
                </button>
              )}
            </div>

            <div style={{ maxHeight: '380px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '10px', paddingRight: '4px' }}>
              {recurringGroups.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '36px 16px', color: 'var(--muted)', fontSize: '13.5px' }}>
                  No repeating name + amount patterns found across your entries.
                </div>
              ) : filteredRecurringGroups.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '24px 16px', color: 'var(--muted)', fontSize: '13px' }}>
                  No recurring patterns match "{recurringFilterTerm}".
                </div>
              ) : (
                filteredRecurringGroups.map((group) => {
                  return (
                    <div
                      key={group.key}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '8px',
                        padding: '12px',
                        background: 'var(--surface-soft)',
                        border: `1px solid ${group.isFullyLinked ? 'var(--line)' : 'rgba(245, 158, 11, 0.4)'}`,
                        borderRadius: '8px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                          <span className="inline-icon-wrap">
                            {group.type === 'income' ? (
                              <Banknote size={18} style={{ color: 'var(--green)' }} />
                            ) : (
                              <RefreshCw size={18} style={{ color: 'var(--brand-primary, #6366f1)' }} />
                            )}
                          </span>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: '13.5px' }}>{group.name}</strong>
                              <span style={{ fontSize: '12.5px', fontWeight: 600, color: group.type === 'income' ? 'var(--green)' : 'var(--ink)' }}>
                                {group.amountFormatted}
                              </span>
                              <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '4px', background: 'var(--surface-sunken)', color: 'var(--muted)' }}>
                                {group.estimatedFrequency}
                              </span>
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  fontSize: '10px',
                                  padding: '1px 6px',
                                  borderRadius: '4px',
                                  background: group.isFullyLinked ? 'rgba(34, 197, 94, 0.15)' : 'rgba(245, 158, 11, 0.15)',
                                  color: group.isFullyLinked ? 'var(--green)' : 'var(--amber)',
                                  fontWeight: 500,
                                }}
                              >
                                {group.isFullyLinked ? (
                                  <><Check size={10} /> Linked Series</>
                                ) : (
                                  <><AlertTriangle size={10} /> Unlinked Candidate</>
                                )}
                              </span>
                            </div>
                            <div style={{ fontSize: '11.5px', color: 'var(--muted)', marginTop: '2px' }}>
                              {group.entries.length} occurrences ({group.earliestDate} to {group.latestDate}) · Account: {group.account?.toUpperCase() || 'Direct'}
                            </div>
                          </div>
                        </div>

                        {group.isFullyLinked ? (
                          <button
                            type="button"
                            className="ghost-button"
                            style={{ padding: '4px 10px', fontSize: '12px', color: 'var(--muted)', flexShrink: 0 }}
                            onClick={() => {
                              if (group.existingSeriesId) {
                                unlinkRecurringSeries(group.existingSeriesId);
                              }
                            }}
                            title="Unlink this series into standalone independent entries"
                          >
                            Unlink
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="ghost-button"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '4px 10px', fontSize: '12px', color: 'var(--blue)', borderColor: 'var(--blue)', flexShrink: 0 }}
                            onClick={() => {
                              linkRecurringSeries(group.entryIds);
                            }}
                            title="Flag and link these entries as a recurring series"
                          >
                            <Link size={12} /> Flag as Recurring
                          </button>
                        )}
                      </div>

                      {/* Micro list of occurrences */}
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '2px' }}>
                        {group.entries.map((e) => (
                          <span
                            key={e.id}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontSize: '11px',
                              fontFamily: 'monospace',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              background: 'var(--surface-sunken)',
                              color: 'var(--muted)',
                              border: '1px solid var(--line)',
                            }}
                          >
                            <Calendar size={11} /> {e.date}
                          </span>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="dialog-actions" style={{ marginTop: '12px' }}>
            <button className="ghost-button" type="button" onClick={() => setShowRecurringModal(false)}>
              Back to Tools
            </button>
          </div>
        </NativeDialog>
      )}
    </>
  );
};
