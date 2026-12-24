import type { BudgetFinancialSnapshot, CashEntry, SalaryPayment } from '../types';
import { buildSalaryEntries, salaryForecastOrigin, groupPhaseForMonthIndex, monthIndexFromYearMonth } from './salaryAndInstallments';

// A separate 25th and 30th in the same group may be intentional. Never merge two payments.
export function standardPaydays(rows: SalaryPayment[]) {
  return rows.map(row => {
    if (Number(row.day)!==30) return row;
    const matches=rows.filter(r=>Number(r.monthOffset)===Number(row.monthOffset) && [25,30].includes(Number(r.day)));
    return matches.length===1 ? {...row, day:25} : row;
  });
}

// Map existing occurrences, not bank movements. The old generated ID includes the
// actual month length (Feb 28/29) and position amongst non-zero payments.
export function updatePayroll(state: BudgetFinancialSnapshot, target: SalaryPayment[], today: string) {
  const salaryPattern = target;
  const ledger = [...state.entries,...state.archivedEntries];
  const deleted = new Set(state.deletedForecasts);
  const isPay = (r: CashEntry) => r.type==='income' && (r.source==='salary'||r.category?.toLowerCase()==='salary');
  const originMonth = (id: string) => {
    const m=/^salary-(\d{4})-(\d{1,2})-\d{1,2}-\d+$/.exec(id);
    return m ? m[1]+'-'+m[2].padStart(2,'0') : '';
  };
  const months = new Set([...ledger.filter(isPay).flatMap(row=>[row.date.slice(0,7),originMonth(salaryForecastOrigin(row) ?? '')]),
    ...state.deletedForecasts.map(originMonth),...Object.keys(state.entryActuals).map(originMonth),...Object.keys(state.entryActualDates).map(originMonth)]);
  const edits=new Map<string,CashEntry>();
  const recorded = (id:string) => state.entryActuals[id]!==undefined || !!state.entryActualDates[id];
  const active = new Set(state.entries.map(row=>row.id));
  for(const month of months) {
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month<today.slice(0,7)) continue;
    const group = groupPhaseForMonthIndex(monthIndexFromYearMonth(month),state.salaryAnchorMonth);
    const hasOld30 = state.salaryPattern.some(row=>Number(row.monthOffset)===group && Number(row.day)===30);
    const rows = (pattern:SalaryPayment[]) => buildSalaryEntries(pattern,month,1,state.salaryAnchorMonth)
      .filter(e=>e.date.startsWith(month));
    const before=rows(state.salaryPattern), after=rows(salaryPattern);
    for(const old of before) {
      const day=Number(old.date.slice(-2));
      if(day!==15 && day!==25 && day!==30 && !(month.endsWith('-02') && (day===28||day===29))) continue;
      if(day>25 && !hasOld30) continue;
      const dest=after.filter(e=>e.date===month+(day===15?'-15':'-25'));
      if(dest.length!==1 || before.filter(e=>e.date===old.date).length!==1) continue;
      const next=dest[0];
      if(next.date!==old.date && (after.some(e=>e.date===old.date) || before.some(e=>e.date===next.date))) continue;
      if(next.id===old.id && next.amount===old.amount) continue;
      const linked = ledger.filter(r=>salaryForecastOrigin(r)===old.id ||
        (!salaryForecastOrigin(r) && isPay(r) && r.date===old.date && (r.account||'hsbc').toLowerCase()==='hsbc'));
      const blocked = next.id!==old.id && (deleted.has(next.id) || recorded(next.id) || ledger.some(r=>
        salaryForecastOrigin(r)===next.id || (isPay(r) && r.date===next.date && !linked.includes(r))));
      if(blocked || deleted.has(old.id) || recorded(old.id) || linked.length>1) {
        if(!blocked && next.id!==old.id) deleted.add(next.id);
        continue;
      }
      const row=linked[0];
      if(!row) continue;
      // Preserve posted, moved, customized and archived exceptions, including their original IDs.
      if(!active.has(row.id) || !isPay(row) || row.date!==old.date || row.date<today || next.date<today ||
         row.locked || row.isClosed || row.isCustomized || row.draws?.length || row.actualDate ||
         row.actualAmount!==undefined || recorded(row.id) || deleted.has(row.id) ||
         row.id===old.id || row.source!=='salary') {
        if(old.id!==next.id) deleted.add(next.id);
        continue;
      }
      edits.set(row.id,{...row,date:next.date,salaryForecastOriginId:next.id,
        amount:row.amount===old.amount ? next.amount : row.amount});
    }
  }
  return {salaryPattern,entries:state.entries.map(e=>edits.get(e.id)??e),deletedForecasts:[...deleted]};
}
