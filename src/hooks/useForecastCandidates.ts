import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../store/useBudgetStore';
import { DateUtils } from '../engine/dateUtils';
import { buildForecastInputs, type ForecastInputsResult } from '../engine/forecastInputs';

export function useForecastCandidates(forecastRangeMonths: number = 12): ForecastInputsResult {
  const {
    accounts,
    entries,
    archivedEntries,
    salaryPattern,
    salaryAnchorMonth,
    installments,
    creditDues,
    creditSettlementOverrides,
    entryActuals,
    entryActualDates,
    deletedForecasts,
  } = useBudgetStore(
    useShallow((state) => ({
      accounts: state.accounts,
      entries: state.entries,
      archivedEntries: state.archivedEntries,
      salaryPattern: state.salaryPattern,
      salaryAnchorMonth: state.salaryAnchorMonth,
      installments: state.installments,
      creditDues: state.creditDues,
      creditSettlementOverrides: state.creditSettlementOverrides,
      entryActuals: state.entryActuals,
      entryActualDates: state.entryActualDates,
      deletedForecasts: state.deletedForecasts,
    }))
  );

  return useMemo(() => {
    return buildForecastInputs({accounts,entries,archivedEntries,salaryPattern,salaryAnchorMonth,installments,creditDues,
      creditSettlementOverrides,entryActuals,entryActualDates,deletedForecasts}, forecastRangeMonths, DateUtils.todayString());
  }, [
    accounts,
    entries,
    archivedEntries,
    salaryPattern,
    salaryAnchorMonth,
    installments,
    creditDues,
    creditSettlementOverrides,
    entryActuals,
    entryActualDates,
    deletedForecasts,
    forecastRangeMonths,
  ]);
}
