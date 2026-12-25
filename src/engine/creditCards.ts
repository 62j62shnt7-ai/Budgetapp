// ==========================================================================
// Credit Card Settlement & Cycle Calculation Engine
// ==========================================================================
import { DateUtils } from './dateUtils';
import type { CashEntry, CreditSettlementOverride, EntryDraw } from '../types';

export function calculateCreditSettlementDate(dateStr: string, creditType?: string, today?: string): string {
  const safeDate = dateStr || today || DateUtils.todayString();
  const [y, m, d] = DateUtils.parseDate(safeDate);
  const type = (creditType || '').toLowerCase();

  if (type.includes('hsbc')) {
    // HSBC Rule: Spend in month M settles on the last day of following month (M+1)
    let targetYear = y;
    let targetMonth = m + 1;
    if (targetMonth > 12) {
      targetMonth = 1;
      targetYear += 1;
    }
    const lastDay = DateUtils.getLastDayOfMonth(targetYear, targetMonth);
    return DateUtils.formatDate(targetYear, targetMonth, lastDay);
  }

  // CIB Rule: Cycle cutoff is the 15th.
  // Spent <= 15th -> settles 15th of next month (M+1).
  // Spent > 15th -> settles 15th of 2 months later (M+2).
  let targetYear = y;
  let targetMonth = d <= 15 ? m + 1 : m + 2;
  while (targetMonth > 12) {
    targetMonth -= 12;
    targetYear += 1;
  }
  return DateUtils.formatDate(targetYear, targetMonth, 15);
}

export function getCreditCycleHint(dateStr: string, creditType?: string): string {
  if (!dateStr) return '';
  const [y, m, d] = DateUtils.parseDate(dateStr);
  const type = (creditType || '').toLowerCase();
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', {
    month: 'short',
    timeZone: 'UTC',
  });

  if (type.includes('hsbc')) {
    const dueStr = calculateCreditSettlementDate(dateStr, creditType);
    return `HSBC cycle: ${monthName} spending settles end of following month (${DateUtils.formatDisplayDate(dueStr)})`;
  }
  
  const dueStr = calculateCreditSettlementDate(dateStr, creditType);
  if (d <= 15) {
    return `CIB cycle: ${monthName} 1-15 settles on ${DateUtils.formatDisplayDate(dueStr)}`;
  }
  return `CIB cycle: Spent after 15th (${monthName} 16-end) settles on ${DateUtils.formatDisplayDate(dueStr)}`;
}

export function isCreditCardExpense(entry: CashEntry): boolean {
  if (!entry || entry.type !== 'expense') return false;
  const id = entry.id || '';
  if (id.startsWith('credit-settlement-') || id.startsWith('installment-')) return false;
  if (entry.source === 'recurring credit' || entry.source === 'installment' || entry.isCreditSettlement) return false;
  const cat = (entry.category || '').toLowerCase();
  if (
    cat.includes('credit due') ||
    cat.includes('settlement') ||
    cat.includes('card payment') ||
    cat.includes('credit payment') ||
    cat.includes('bill payment') ||
    cat.includes('card bill')
  ) {
    return false;
  }
  const t = (entry.creditType || '').toLowerCase();
  const acc = (entry.account || '').toLowerCase();
  const src = (entry.source || '').toLowerCase();
  const tag = (entry.tag || '').toLowerCase();

  if (src === 'credit card' || src === 'credit-card' || src === 'credit_card' || src === 'card') return true;
  if (t === 'cib_card' || t === 'hsbc_card' || t === 'cib-card' || t === 'hsbc-card' || t === 'cib_credit' || t === 'hsbc_credit') return true;
  if (acc.includes('cib') && (acc.includes('credit') || acc.includes('card'))) return true;
  if (acc.includes('hsbc') && (acc.includes('credit') || acc.includes('card'))) return true;
  if (acc === 'cib credit' || acc === 'cib_credit' || acc === 'cib-credit' || acc === 'hsbc credit' || acc === 'hsbc_credit' || acc === 'hsbc-credit') return true;
  if (tag.includes('credit card') || tag.includes('card spend') || tag.includes('credit swipe') || tag.includes('credit swipes')) return true;
  return false;
}

export function isCreditDueLumpSum(entry: CashEntry): boolean {
  if (!entry || entry.type !== 'expense') return false;
  const id = entry.id || '';
  if (id.startsWith('installment-') || entry.source === 'installment') return false;
  if (isCreditCardExpense(entry)) return false;
  if (id.startsWith('credit-settlement-')) return true;
  const t = (entry.creditType || '').toLowerCase();
  const cat = (entry.category || '').toLowerCase();
  const acc = (entry.account || '').toLowerCase();
  if (t === 'cib' || t === 'hsbc') return true;
  if (cat.includes('credit due')) return true;
  if ((acc.includes('cib') || acc.includes('hsbc')) && cat.includes('credit')) return true;
  return false;
}

export function isLumpCreditDueForAccount(entry: CashEntry, accountKey: string): boolean {
  if (!entry || entry.type !== 'expense') return false;
  if (isCreditCardExpense(entry)) return false;
  const id = entry.id || '';
  const target = (accountKey || '').toLowerCase();
  if (id.startsWith('credit-settlement-')) {
    const parts = id.split('-');
    return parts[2] === target;
  }
  const t = (entry.creditType || '').toLowerCase();
  const cat = (entry.category || '').toLowerCase();
  const acc = (entry.account || '').toLowerCase();
  if (t === target) return true;
  if (cat.includes('credit due') && (acc === target || acc.includes(target) || cat.includes(target))) return true;
  if (acc.includes(target) && cat.includes('credit')) return true;
  return false;
}

export function isCardExpenseForAccount(entry: CashEntry, accountKey: string): boolean {
  if (!isCreditCardExpense(entry)) return false;
  const t = (entry.creditType || '').toLowerCase();
  const acc = (entry.account || '').toLowerCase();
  const cat = (entry.category || '').toLowerCase();
  const tag = (entry.tag || '').toLowerCase();
  const target = (accountKey || '').toLowerCase();
  if (target === 'cib') {
    return t.includes('cib') || acc.includes('cib') || cat.includes('cib') || tag.includes('cib');
  }
  if (target === 'hsbc') {
    return t.includes('hsbc') || acc.includes('hsbc') || cat.includes('hsbc') || tag.includes('hsbc') ||
      (!t.includes('cib') && !acc.includes('cib') && !cat.includes('cib') && !tag.includes('cib'));
  }
  return false;
}

/** A linked draw is an individual swipe, not an independent expense row. */
export function linkedCardKey(draw: Pick<EntryDraw, 'creditCard'>): 'cib' | 'hsbc' | undefined {
  return draw.creditCard === 'cib' || draw.creditCard === 'hsbc' ? draw.creditCard : undefined;
}

export function getLinkedCardPurchases(entry: CashEntry) {
  if (entry.type !== 'expense' || isCreditCardExpense(entry) || isCreditSettlementRow(entry)) return [];
  return (entry.draws ?? []).flatMap(draw => {
    const card = linkedCardKey(draw);
    if (!card || !(draw.amount > 0) || !draw.date) return [];
    return [{ card, amount: draw.amount, date: draw.date,
      month: DateUtils.getMonthKey(calculateCreditSettlementDate(draw.date, card)) }];
  });
}

export function getCreditSettlementDate(
  entry: CashEntry,
  creditSettlementOverrides?: Record<string, { amount?: number; date?: string; note?: string }>,
  entryActualDates?: Record<string, string>
): string {
  if (!entry) return '';
  if (isCreditCardExpense(entry)) {
    const type = (entry.creditType || '').toLowerCase();
    const account = (entry.account || '').toLowerCase();
    const accKey = type.includes('cib') || account.includes('cib') ? 'cib' : 'hsbc';
    const actualDate = (entryActualDates && entry.id && entryActualDates[entry.id]) || entry.actualDate || entry.date;
    const defaultDate = entry.creditSettlementDate || calculateCreditSettlementDate(actualDate, `${accKey}_card`);
    const sMonth = defaultDate ? DateUtils.getMonthKey(defaultDate) : '';
    if (sMonth && creditSettlementOverrides) {
      const override = creditSettlementOverrides[`credit-settlement-${accKey}-${sMonth}`];
      if (override && override.date) {
        return override.date;
      }
    }
    return defaultDate;
  }
  if (entry.settlementDate) return entry.settlementDate;
  return entry.date || '';
}

export function getCreditSettlementMonth(
  entry: CashEntry,
  creditSettlementOverrides?: Record<string, CreditSettlementOverride>,
  entryActualDates?: Record<string, string>
): string {
  if (!entry) return '';
  if (isCreditCardExpense(entry)) {
    const sDate = getCreditSettlementDate(entry, creditSettlementOverrides, entryActualDates);
    return sDate ? DateUtils.getMonthKey(sDate) : '';
  }
  if (entry.id && entry.id.startsWith('credit-settlement-')) {
    const parts = entry.id.split('-');
    if (parts.length >= 4) {
      return `${parts[parts.length - 2]}-${parts[parts.length - 1]}`;
    }
  }
  return entry.settlementDate ? DateUtils.getMonthKey(entry.settlementDate) : DateUtils.getMonthKey(entry.date);
}

export function buildCreditDueEntries(params: {
  accounts: Record<string, { name: string; balance?: number; maturityDay?: number }>;
  creditDues: Record<string, Record<string, number>>;
  cashEntries: CashEntry[];
  archivedEntries?: CashEntry[];
  entryActuals: Record<string, number>;
  entryActualDates?: Record<string, string>;
  creditSettlementOverrides?: Record<string, CreditSettlementOverride>;
}): CashEntry[] {
  const {
    accounts = {},
    creditDues = {},
    cashEntries = [],
    archivedEntries = [],
    entryActuals = {},
    entryActualDates = {},
    creditSettlementOverrides = {},
  } = params;

  const entries: CashEntry[] = [];
  const targetAccounts = ['cib', 'hsbc'];

  const seenExpenseIds = new Set<string>();
  const allExpenses = [...cashEntries, ...(archivedEntries || [])].filter((entry) => {
    if (!entry || entry.type !== 'expense') return false;
    if (entry.id) {
      if (seenExpenseIds.has(entry.id)) return false;
      seenExpenseIds.add(entry.id);
    }
    return true;
  });

  const getActual = (entry: CashEntry): number => {
    if (entryActuals[entry.id] !== undefined) return Number(entryActuals[entry.id]) || 0;
    return Number(entry.actualAmount) || 0;
  };

  targetAccounts.forEach((accountKey) => {
    const matchingBalanceKey =
      Object.keys(accounts || {}).find((k) => k.toLowerCase() === accountKey) || accountKey;
    const acc = accounts[matchingBalanceKey] || {
      name: accountKey === 'cib' ? 'CIB' : 'HSBC',
      maturityDay: accountKey === 'cib' ? 15 : 30,
    };
    const monthData = creditDues[accountKey] || creditDues[matchingBalanceKey] || {};

    const settlementMonths = new Set(Object.keys(monthData));

    Object.keys(entryActuals || {}).forEach((k) => {
      const prefix = `credit-settlement-${accountKey}-`;
      if (k.startsWith(prefix) && Number(entryActuals[k]) > 0) {
        settlementMonths.add(k.slice(prefix.length));
      }
    });

    const linkedPurchases = allExpenses.flatMap(getLinkedCardPurchases).filter(p => p.card === accountKey);
    linkedPurchases.forEach(p => settlementMonths.add(p.month));
    allExpenses.forEach((entry) => {
      if (isCardExpenseForAccount(entry, accountKey)) {
        const sMonth = getCreditSettlementMonth(entry, undefined, entryActualDates);
        if (sMonth) settlementMonths.add(sMonth);
      } else if (isLumpCreditDueForAccount(entry, accountKey)) {
        const sMonth = DateUtils.getMonthKey(entry.date);
        if (sMonth) settlementMonths.add(sMonth);
      }
    });

    Object.keys(creditSettlementOverrides || {}).forEach((k) => {
      const prefix = `credit-settlement-${accountKey}-`;
      if (k.startsWith(prefix)) {
        settlementMonths.add(k.slice(prefix.length));
      }
    });

    const orderedSettlementMonths = [...settlementMonths].sort();

    orderedSettlementMonths.forEach((monthKey) => {
      const baseDue = Number(monthData[monthKey] || 0);

      const manualLumpEntries = allExpenses.filter(
        (entry) =>
          isLumpCreditDueForAccount(entry, accountKey) &&
          DateUtils.getMonthKey(entry.date) === monthKey &&
          !entry.id.startsWith('credit-settlement-')
      );
      const lumpAmount = manualLumpEntries.reduce((sum, e) => {
        const act = getActual(e);
        return sum + (act > 0 ? act : Number(e.amount || 0));
      }, 0);

      const cardExpenses = allExpenses.filter(
        (entry) =>
          isCardExpenseForAccount(entry, accountKey) &&
          getCreditSettlementMonth(entry, undefined, entryActualDates) === monthKey
      );
      const linkedForMonth = linkedPurchases.filter(p => p.month === monthKey);
      const cardSpendTotal = cardExpenses.reduce((sum, e) => {
        const act = getActual(e);
        return sum + (act > 0 ? act : Number(e.amount || 0));
      }, linkedForMonth.reduce((sum, p) => Math.round((sum + p.amount) * 100) / 100, 0));

      const settlementId = `credit-settlement-${accountKey}-${monthKey}`;
      const lumpActual = manualLumpEntries.reduce((sum, e) => sum + getActual(e), 0);
      const override = creditSettlementOverrides[settlementId];
      const overrideDrawsTotal = Array.isArray(override?.draws)
        ? override.draws.reduce((sum, d) => sum + (Number(d.amount) || 0), 0)
        : 0;
      const actualPaid = Math.round(Math.max(Number(entryActuals[settlementId] || 0), lumpActual, overrideDrawsTotal) * 100) / 100;
      const calculatedPlannedDue = Math.round((baseDue + lumpAmount + cardSpendTotal) * 100) / 100;

      const hasPlannedOverride =
        override &&
        override.amount !== undefined &&
        override.amount !== null &&
        !isNaN(Number(override.amount));
      
      const statementAmount = hasPlannedOverride ? Math.round(Number(override.amount) * 100) / 100 : undefined;
      const totalPlannedDue = hasPlannedOverride ? Math.round(Number(override.amount) * 100) / 100 : calculatedPlannedDue;
      const variance = hasPlannedOverride ? Math.round((Number(override.amount) - calculatedPlannedDue) * 100) / 100 : 0;

      if (totalPlannedDue <= 0 && actualPaid <= 0 && calculatedPlannedDue <= 0) return;

      const [year, month] = DateUtils.parseYearMonth(monthKey);
      const lastDay = DateUtils.getLastDayOfMonth(year, month);
      const maturityDay = Number(acc.maturityDay) || (accountKey === 'cib' ? 15 : lastDay);
      const day = Math.min(maturityDay, lastDay);
      const defaultSettlementDate = DateUtils.formatDate(year, month, day);

      let settlementDate = defaultSettlementDate;
      if (override && override.date) {
        settlementDate = override.date;
      }

      const isSettlementClosed = override?.isClosed !== undefined
        ? override.isClosed
        : actualPaid >= totalPlannedDue;

      entries.push({
        id: settlementId,
        date: settlementDate,
        category: `${acc.name} Credit Due`,
        account: override?.account || matchingBalanceKey,
        type: 'expense',
        amount: hasPlannedOverride
            ? totalPlannedDue
            : calculatedPlannedDue > 0
            ? calculatedPlannedDue
            : actualPaid,
        calculatedAmount: calculatedPlannedDue,
        statementAmount: statementAmount,
        variance: variance,
        statementNote: override?.note,
        actualAmount: actualPaid,
        cardSpendTotal,
        cardExpenseCount: cardExpenses.length + linkedForMonth.length,
        source: 'recurring credit',
        tag: (override?.tag && !['credit', 'credit card'].includes(override.tag.trim().toLowerCase()))
          ? override.tag
          : 'Credit Settlement',
        draws: override?.draws || [],
        isClosed: isSettlementClosed,
      });
    });
  });

  return entries;
}

export function getCoveredCreditSettlementKeys(
  entries: CashEntry[],
  entryActuals: Record<string, number> = {},
  entryActualDates: Record<string, string> = {},
  creditSettlementOverrides?: Record<string, CreditSettlementOverride>,
  archivedEntries: CashEntry[] = []
): Set<string> {
  const coveredKeys = new Set<string>();
  const seenIds = new Set<string>();
  const all = [...(entries || []), ...(archivedEntries || [])].filter((entry) => {
    if (!entry) return false;
    if (entry.id) {
      if (seenIds.has(entry.id)) return false;
      seenIds.add(entry.id);
    }
    return true;
  });
  all.forEach((entry) => {
    const act = (entryActuals && entryActuals[entry.id] !== undefined)
      ? Number(entryActuals[entry.id]) || 0
      : Number(entry.actualAmount) || 0;
    if (act > 0) {
      ['cib', 'hsbc'].forEach((accKey) => {
        if (isLumpCreditDueForAccount(entry, accKey)) {
          const sMonth = getCreditSettlementMonth(entry, creditSettlementOverrides, entryActualDates) ||
            DateUtils.getMonthKey(entryActualDates?.[entry.id] || entry.actualDate || entry.date);
          if (sMonth) coveredKeys.add(`${accKey}-${sMonth}`);
        }
      });
    }
  });
  return coveredKeys;
}

export function getCreditAccountKey(entry: CashEntry): 'hsbc' | 'cib' {
  const acc = `${entry.account || ''} ${entry.creditType || ''} ${entry.category || ''}`.toLowerCase();
  return acc.includes('cib') ? 'cib' : 'hsbc';
}

export function isCreditSettlementRow(entry: CashEntry): boolean {
  if (!entry || entry.type !== 'expense') return false;
  if (isCreditCardExpense(entry)) return false;
  const tag = (entry.tag || '').toLowerCase();
  if (tag.includes('credit settlement') || tag === 'settlement') return true;
  if (entry.source === 'recurring credit') return true;
  if (isLumpCreditDueForAccount(entry, 'hsbc') || isLumpCreditDueForAccount(entry, 'cib')) return true;
  const cat = (entry.category || '').toLowerCase();
  const acc = (entry.account || '').toLowerCase();
  if (cat.includes('credit due') || cat.includes('settlement')) return true;
  if ((acc.includes('cib') || acc.includes('hsbc')) && cat.includes('credit')) return true;
  return false;
}

/**
 * Returns, for every credit settlement row, the amount that is NOT already covered
 * by card spends (card spends are counted in the month they were spent, so the
 * settlement only contributes its excess, e.g. fees/interest/older balance).
 * Covered amount per account+settlement-month is allocated once, in date/id order.
 */
export function computeSettlementUncovered(
  entries: CashEntry[],
  getAmount: (entry: CashEntry) => number,
  getDate: (entry: CashEntry) => string,
  creditSettlementOverrides?: Record<string, CreditSettlementOverride>,
  entryActualDates?: Record<string, string>
): Map<string, number> {
  const pool = new Map<string, number>();
  entries.forEach((e) => {
    for (const p of getLinkedCardPurchases(e)) {
      const key = `${p.card}|${p.month}`;
      pool.set(key, Math.round(((pool.get(key) || 0) + p.amount) * 100) / 100);
    }
    if (!isCreditCardExpense(e)) return;
    const month = getCreditSettlementMonth(e, creditSettlementOverrides, entryActualDates);
    const key = `${getCreditAccountKey(e)}|${month}`;
    pool.set(key, Math.round(((pool.get(key) || 0) + getAmount(e)) * 100) / 100);
  });

  const result = new Map<string, number>();
  entries
    .filter(isCreditSettlementRow)
    .sort((a, b) => (getDate(a) || '').localeCompare(getDate(b) || '') || (a.id || '').localeCompare(b.id || ''))
    .forEach((s) => {
      const amt = getAmount(s);
      const sMonth = getCreditSettlementMonth(s, creditSettlementOverrides, entryActualDates) ||
        DateUtils.getMonthKey(getDate(s));
      const key = `${getCreditAccountKey(s)}|${sMonth}`;
      const covered = Math.min(amt, pool.get(key) || 0);
      pool.set(key, Math.round(((pool.get(key) || 0) - covered) * 100) / 100);
      result.set(s.id, Math.round((amt - covered) * 100) / 100);
    });
  return result;
}
