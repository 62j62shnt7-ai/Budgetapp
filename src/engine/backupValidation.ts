// Check backup identity before migration fills missing fields with defaults.
const arraySections = [
  'cashEntries', 'entries', 'items', 'archivedEntries', 'salaryPattern', 'installments',
  'storageAssets', 'storage', 'partTimeJobs', 'deletedForecasts', 'clearedForecasts',
] as const;
const objectSections = [
  'accountBalances', 'accounts', 'ratesData', 'rates', 'entryActuals', 'entryActualDates',
  'creditDues', 'creditDueMonths', 'creditSettlementOverrides', 'instapayFeeConfig',
] as const;
const currentLedgerKeys = ['cashEntries', 'entries', 'items'] as const;
const ledgerKeys = [...currentLedgerKeys, 'archivedEntries'] as const;
const accountKeys = ['accountBalances', 'accounts'] as const;

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function money(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  return typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value.replace(/,/g, '')));
}

function ledgerLike(value: unknown): value is Record<string, unknown> {
  return record(value) && (money(value.amount) || money(value.actualAmount) || money(value.originalAmount)) &&
    (typeof value.date === 'string' || value.type === 'income' || value.type === 'expense');
}

function fail(reason: string): never {
  throw new Error(reason + ' Nothing was imported.');
}

export function readBackupLedger(payload: Record<string, unknown>, data: Record<string, unknown>) {
  const sources = payload === data ? [data] : [data, payload];
  const read = (keys: readonly string[]) => {
    const [selected = [], ...others] = sources.flatMap(source =>
      keys.map(key => source[key]).filter(Array.isArray),
    );
    if (others.some(rows => rows.length > 0 && JSON.stringify(rows) !== JSON.stringify(selected)))
      fail('The backup contains conflicting copies of the ledger.');
    return selected as unknown[];
  };
  return { current: read(currentLedgerKeys), archived: read(['archivedEntries']) };
}

export function validateBudgetRestore(payload: unknown): void {
  if (Array.isArray(payload)) {
    if (!payload.length || !payload.every(ledgerLike)) fail('This is not a recognized legacy entry backup.');
    return;
  }
  if (!record(payload)) fail('This is not a Budget Control backup.');
  if (Object.hasOwn(payload, 'app') && payload.app !== 'budget-control') fail('This file belongs to a different app.');
  const data = Object.hasOwn(payload, 'data') ? payload.data : payload;
  if (!record(data)) fail('The backup data block is malformed.');
  const sources = new Set([payload, data]);
  for (const source of sources) {
    for (const key of arraySections)
      if (Object.hasOwn(source, key) && !Array.isArray(source[key])) fail('Backup field ' + key + ' must be an array.');
    for (const key of objectSections)
      if (Object.hasOwn(source, key) && !record(source[key])) fail('Backup field ' + key + ' must be an object.');
    for (const key of accountKeys) {
      const accounts = source[key];
      if (record(accounts) && !Object.values(accounts).every(account => (typeof account === 'number' && Number.isFinite(account)) || (record(account) && money(account.balance))))
        fail('A bank balance in the backup is malformed.');
    }
    for (const key of ledgerKeys) {
      const entries = source[key];
      if (!Array.isArray(entries)) continue;
      for (const entry of entries) {
        if (!ledgerLike(entry)) fail('Backup field ' + key + ' contains an unrecognized entry.');
        if (Object.hasOwn(entry, 'draws') && !Array.isArray(entry.draws)) fail('An entry has a malformed payment breakdown.');
      }
    }
    for (const key of ['salaryPattern', 'installments', 'storageAssets', 'storage', 'partTimeJobs']) {
      const rows = source[key];
      if (Array.isArray(rows) && !rows.every(record)) fail('Backup field ' + key + ' contains a malformed record.');
    }
    for (const key of ['deletedForecasts', 'clearedForecasts']) {
      const ids = source[key];
      if (Array.isArray(ids) && !ids.every(id => typeof id === 'string')) fail('The dismissed forecast list is malformed.');
    }
  }
  const { current, archived } = readBackupLedger(payload, data);
  const marked = payload.app === 'budget-control' && ledgerKeys.some(key => Object.hasOwn(data, key));
  const legacy = current.length > 0 || archived.length > 0 || [...sources].some(source =>
    accountKeys.some(key => record(source[key]) && Object.keys(source[key]).length > 0));
  if (!marked && !legacy) fail('No recognized budget entries or accounts were found in this file.');
}
