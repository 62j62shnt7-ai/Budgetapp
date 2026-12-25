import { DateUtils } from './dateUtils';
import { mergeSalaryForecast, buildSalaryEntries, buildInstallmentEntries } from './salaryAndInstallments';
import { buildCreditDueEntries } from './creditCards';
import { getActiveForecastEntries, calculateForecast, getDeficitPeriods, type DailyDeficitPeriod } from './forecast';
import { buildHomeAllocations, projectHomeActuals } from './homeAllocations';
import type { CashEntry, MonthlyForecast } from '../types';

import type { AccountBalance, CreditSettlementOverride, Installment, SalaryPayment } from '../types';

export interface ForecastInputsResult {
  totalCash: number;
  salaryEntries: CashEntry[];
  installmentEntries: CashEntry[];
  creditDueEntries: CashEntry[];
  allCandidateEntries: CashEntry[];
  paymentForecastEntries: CashEntry[];
  forecast: MonthlyForecast[];
  deficitPeriods: DailyDeficitPeriod[];
  hasDeficit: boolean;
}

export interface ForecastInputs {
 accounts: Record<string, AccountBalance>;
 entries: CashEntry[];
 archivedEntries: CashEntry[];
 salaryPattern: SalaryPayment[];
 salaryAnchorMonth: string;
 installments: Installment[];
 creditDues: Record<string, Record<string, number>>;
 creditSettlementOverrides: Record<string, CreditSettlementOverride>;
 entryActuals: Record<string, number>;
 entryActualDates: Record<string, string>;
 deletedForecasts: string[];
}

export function buildForecastInputs({
 accounts,entries,archivedEntries,salaryPattern,salaryAnchorMonth,installments,creditDues,
 creditSettlementOverrides,entryActuals,entryActualDates,deletedForecasts
}: ForecastInputs, forecastRangeMonths:number, today:string): ForecastInputsResult {
    const totalCash = Object.values(accounts || {}).reduce(
      (sum, acc) => sum + (acc.balance || 0),
      0
    );
    const currentYm = today.slice(0, 7);
    const cutoffDateStr = DateUtils.formatDate(
      ...DateUtils.parseYearMonth(DateUtils.addMonths(currentYm, Math.max(0, forecastRangeMonths - 1))),
      DateUtils.getLastDayOfMonth(...DateUtils.parseYearMonth(DateUtils.addMonths(currentYm, Math.max(0, forecastRangeMonths - 1))))
    );
    const salaryEntries = mergeSalaryForecast(
      buildSalaryEntries(salaryPattern || [], currentYm, Math.ceil(forecastRangeMonths / 3), salaryAnchorMonth),
      entries || [], archivedEntries || [], today);

    const installmentEntries = buildInstallmentEntries(installments || []);
    const creditDueEntries = buildCreditDueEntries({
      accounts: accounts || {},
      creditDues: creditDues || {},
      cashEntries: entries || [],
      archivedEntries: archivedEntries || [],
      entryActuals: entryActuals || {},
      entryActualDates: entryActualDates || {},
      creditSettlementOverrides: creditSettlementOverrides || {},
    });

    const ledger = [...entries, ...archivedEntries].filter((entry) => !deletedForecasts.includes(entry.id));
    const forecastActuals = projectHomeActuals(
      entryActuals, ledger, buildHomeAllocations(ledger, entryActuals, entryActualDates)
    );
    const candidateEntries = getActiveForecastEntries(
      [...(entries || []), ...salaryEntries],
      installmentEntries,
      creditDueEntries,
      deletedForecasts || [],
      forecastActuals, today
    );

    // Today’s payment window is independent of the longer runway selector.
    // Keep the original due date on unsplit expenses that the forecast rolls forward.
    const plannedDates = new Map(entries.map(entry => [entry.id, entry.date]));
    const paymentForecastEntries = candidateEntries.filter(entry => entry.type === 'expense').map(entry => {
      const date = plannedDates.get(entry.id);
      return date && date !== entry.date && !entry.parentEntryId && !entry.keepOngoing
        ? { ...entry, date }
        : entry;
    });

    // Clamp candidate entries to the active forecast horizon so salary and installment horizons match
    const allCandidateEntries = candidateEntries.filter(
      (entry) => !entry.date || entry.date <= cutoffDateStr
    );

    const forecast = calculateForecast(allCandidateEntries, totalCash, forecastRangeMonths, currentYm);
    const deficitPeriods = getDeficitPeriods(allCandidateEntries, totalCash);
    const hasDeficit = deficitPeriods.length > 0 || forecast.some((item) => item.balance < 0);

    return {
      totalCash,
      salaryEntries,
      installmentEntries,
      creditDueEntries,
      allCandidateEntries,
      paymentForecastEntries,
      forecast,
      deficitPeriods,
      hasDeficit,
    };
}
