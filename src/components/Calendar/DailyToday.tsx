import { useMemo } from 'react';
import { CreditCard, Activity, History, Landmark, Plus, Database, CalendarDays } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { getCoveredCreditSettlementKeys, isCreditCardExpense, linkedCardKey } from '../../engine/creditCards';
import { getEntryActualAmount, getEntryActualDate } from '../../engine/forecast';
import type { CashEntry } from '../../types';
import { DateUtils } from '../../engine/dateUtils';
import { getComingDuePayments } from './comingDuePayments';
import { cardFundingPresentation } from './cardFundingPresentation';
import type { CalendarMoney } from './CalendarRunway';
import { Action, Empty, Sheet, amountTone, displayAccountName, postedFundingName, money, shortDate, whole } from './CalendarPrimitives';

type TodayProps = {
 model:CalendarMoney;
 onEntry:(entry:CashEntry)=>void; onExpense:()=>void; onPlan:()=>void; onAccounts:()=>void; onCards:()=>void; onData:()=>void;
};
export function DailyToday({model,onEntry,onExpense,onPlan,onAccounts,onCards,onData}:TodayProps) {
 const payments=getComingDuePayments(model.paymentForecastEntries,model.funding,model.today);
 return <div className="daily-today-grid">
  <section className="daily-cash" aria-label="Today’s money">
   <div className={model.low.balance<0?'daily-balance-card daily-balance-shortfall':'daily-balance-card'}>
    <p>Room to spend</p><div className="daily-balance-number"><span id="fLineSafeToSpend">{(model.low.balance<0?money(model.low.balance):whole(model.low.balance)).replace(/ EGP$/,'')}</span> <small>EGP</small></div>
    <p className="daily-balance-note">{model.low.balance<0?'Shortfall starts '+(model.low.shortfallDate?shortDate(model.low.shortfallDate):'today')+' at '+money(model.low.shortfallBalance??model.low.balance)+'. Lowest projected balance on '+(model.low.date?shortDate(model.low.date):'today')+'.':'After planned spending and bills in the current forecast.'}</p>
   </div>
   <div className="daily-position">
    <div><span>In your accounts</span><strong id="actualCashToday" data-finance-tone={model.totalCash<0?'out':undefined}>{money(model.totalCash)}</strong></div>
    <div><span>Net worth · incl. assets</span><strong id="totalNetWorth" data-finance-tone={amountTone(model.totalCash+model.storageTotal)}>{money(model.totalCash+model.storageTotal)}</strong></div>
   </div>
   <div className="cal-actions daily-actions"><button type="button" className="cal-button cal-primary daily-add-expense-desktop" onClick={onExpense}><Plus size={16} aria-hidden="true"/>Add expense</button>
    <button type="button" className="cal-button cal-primary daily-open-plan-mobile" onClick={onPlan}><CalendarDays size={16} aria-hidden="true"/>Open plan</button><Action icon={Landmark} onClick={onAccounts}>See accounts</Action>
    {!model.totalCash&&!model.rows.length&&!model.storageTotal&&<Action icon={Database} onClick={onData}>Restore my backup</Action>}
   </div>
  </section>
  <Sheet className="daily-inbox" kicker="PAYMENTS" title="Coming due">
   {payments.map(payment=>{
    if(payment.kind==='card'){
     const item=payment.alert;
     const funding=cardFundingPresentation(item);
     return <button type="button" className="daily-row daily-due-row" key={'card:'+item.entryId} onClick={()=>{
      const row=model.creditDueEntries.find(e=>e.id===item.entryId);if(row)onEntry(row);else onCards();
     }}><span className="daily-glyph daily-card-glyph" aria-hidden="true"><CreditCard size={17}/></span>
      <span className="daily-row-copy"><b>{item.cardName}</b><small><time dateTime={payment.date}>{shortDate(payment.date)}</time> · {funding.due} · {item.accountName}</small>
      <small data-finance-tone={funding.tone}>{funding.label}{item.shortfall>0?' · '+money(item.shortfall)+' short':''}</small></span><strong data-finance-tone={funding.tone}>{money(item.remainingDue)}</strong></button>;
    }
    const {entry,date}=payment;
    const days=DateUtils.daysBetween(model.today,date);
    const timing=days<0?`${-days}d overdue`:days===0?'Due today':`Due in ${days}d`;
    return <button type="button" className="daily-row daily-due-row" key={'expense:'+entry.id} onClick={()=>onEntry(entry)}><span className="daily-glyph" aria-hidden="true"><Activity size={17}/></span>
     <span className="daily-row-copy"><b>{entry.category}</b><small><time dateTime={date}>{shortDate(date)}</time> · {timing}</small></span><strong data-finance-tone={amountTone(entry.amount,'out')}>{money(entry.amount)}</strong></button>;
   })}
   {!payments.length&&<Empty>No unpaid expenses are overdue or due in the next 7 days.</Empty>}
   <div className="cal-actions daily-actions"><Action onClick={onCards}>View cards and funding</Action></div>
  </Sheet>
 </div>;
}
export function DailyRecent({model,onActivity,onActivityList}:{model:CalendarMoney;onActivity:(row:CashEntry)=>void;onActivityList:()=>void}) {
 const {entries,archived,actuals,dates,deleted,overrides}=useBudgetStore(useShallow(s=>({entries:s.entries,archived:s.archivedEntries,actuals:s.entryActuals,dates:s.entryActualDates,deleted:s.deletedForecasts,overrides:s.creditSettlementOverrides})));
 const records=useMemo(()=>{
  const covered=getCoveredCreditSettlementKeys(entries,actuals,dates,overrides,archived), seen=new Set<string>();
  return [...entries,...model.installmentEntries,...model.creditDueEntries.filter(row=>!covered.has(row.id.replace('credit-settlement-',''))),...archived].filter(row=>{
   if(seen.has(row.id)||deleted.includes(row.id))return false;seen.add(row.id);return getEntryActualAmount(row,actuals)>0;
  }).sort((a,b)=>getEntryActualDate(b,dates).localeCompare(getEntryActualDate(a,dates))).slice(0,4);
 },[entries,archived,actuals,dates,deleted,overrides,model.installmentEntries,model.creditDueEntries]);
 return <Sheet className="daily-recent" kicker="ACTIVITY" title="Recent entries" actions={<Action onClick={onActivityList}>View all activity</Action>}>
  {!records.length&&<Empty>Recorded expenses and income will appear here.</Empty>}
  <ul className="daily-activity-list">{records.map(row=><li key={row.id}><button type="button" className="daily-row" onClick={()=>onActivity(row)}>
   <span className={'daily-glyph '+(row.type==='income'?'daily-inflow':'')} aria-hidden="true">{(isCreditCardExpense(row)||row.draws?.some(linkedCardKey))?<CreditCard size={16}/>:<History size={16}/>}</span>
   <span className="daily-row-copy"><b>{row.category}</b><small>{shortDate(getEntryActualDate(row,dates))} · {isCreditCardExpense(row)?displayAccountName(row.account)+' · Credit card purchase':row.draws?.some(linkedCardKey)?postedFundingName(row):row.account==='none'?'No bank movement':displayAccountName(row.account)}</small></span>
   <strong data-finance-tone={row.type==='income'?'in':'out'}>{row.type==='income'?'+':'−'}{money(getEntryActualAmount(row,actuals))}</strong>
  </button></li>)}</ul>
  {records.length>0&&<p className="cal-note daily-recent-note">Shows recorded principal. Open an entry to see its funding and fee details.</p>}
 </Sheet>;
}
