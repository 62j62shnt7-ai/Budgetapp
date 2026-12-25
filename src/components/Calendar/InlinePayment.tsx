import { useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { DateUtils } from '../../engine/dateUtils';
import { getEntryActualAmount, getLowestProjectedBalance } from '../../engine/forecast';
import { isHomeExpense } from '../../engine/homeAllocations';
import { calculateInstaPayFee } from '../../engine/instapayFees';
import { isCreditCardExpense } from '../../engine/creditCards';
import { normalizeCurrencyCode } from '../../engine/currency';
import { confirmStorageWrites, retryFailedStorageWrites } from '../../utils/storageAdapter';
import type { CashEntry } from '../../types';
import { amountTone, money, shortDate } from './CalendarPrimitives';
import { supportsCardFunding, previewEntryPayment, type EntryPaymentFunding } from '../../engine/entryPayments';
import { buildForecastInputs } from '../../engine/forecastInputs';

const round = (amount:number) => Math.round(amount*100)/100;
const isStatement = (e:CashEntry) => e.id.startsWith('credit-settlement-');
export function supportsInlinePayment(e:CashEntry) {
 return e.type==='expense' && (!e.currency || normalizeCurrencyCode(e.currency)==='EGP')
  && !e.isClosed && !e.locked && !e.conversionType && !e.jobId && !e.storageAssetId
  && !e.account?.startsWith('storage:') && !isCreditCardExpense(e);
}
export function InlinePayment({entry,onClose,initialAmount,forecastMonths=12}:{entry:CashEntry;onClose:()=>void;initialAmount?:number;forecastMonths?:number}) {
 const inputs = useBudgetStore(useShallow(s=>({accounts:s.accounts,entries:s.entries,archivedEntries:s.archivedEntries,
  salaryPattern:s.salaryPattern,salaryAnchorMonth:s.salaryAnchorMonth,installments:s.installments,creditDues:s.creditDues,
  creditSettlementOverrides:s.creditSettlementOverrides,entryActuals:s.entryActuals,entryActualDates:s.entryActualDates,
  deletedForecasts:s.deletedForecasts,fees:s.instapayFeeConfig})));
 const {accounts,fees,entryActuals:actuals}=inputs;
 const [amount,setAmount]=useState(initialAmount===undefined?'':String(initialAmount)),[account,setAccount]=useState('none'),[date,setDate]=useState(DateUtils.todayString);
 const [fee,setFee]=useState(false),[error,setError]=useState('');
 const [status,setStatus]=useState<'idle'|'saving'|'retry'>('idle');
 const lock=useRef(false);
 const flexibleHome=initialAmount===undefined&&isHomeExpense(entry);
 const paid=getEntryActualAmount(entry,actuals);
 const remaining=Math.max(0,round(entry.amount-paid));
 const proposed=Number(amount);
 const overBudget=flexibleHome?Math.max(0,round(paid+(Number.isFinite(proposed)&&proposed>0?proposed:0)-entry.amount)):0;
 const canUseCards=supportsCardFunding(entry);
 const isCard=account==='card:cib'||account==='card:hsbc';
 const fundingFor=(key:string, includeFee=false):EntryPaymentFunding=>key==='card:cib'?{kind:'card',card:'cib'}:
  key==='card:hsbc'?{kind:'card',card:'hsbc'}:key==='none'?{kind:'record-only'}:{kind:'bank',account:key,fee:includeFee};
 const useFee=account!=='none'&&!isCard&&!isStatement(entry)&&fee;
 const feeAmount=useFee?calculateInstaPayFee(Number(amount),fees):0;
 const [comparisonBank,setComparisonBank]=useState(()=>accounts[entry.account]?entry.account:Object.keys(accounts)[0]??'');
 const preview=useMemo(()=>{
  if(!canUseCards||!(proposed>0)||!Number.isFinite(proposed)||!date)return null;
  const today=DateUtils.todayString();
  const current=buildForecastInputs(inputs,forecastMonths,today);
  const before=getLowestProjectedBalance(current.allCandidateEntries,current.totalCash);
  const options=[...(comparisonBank?[{key:comparisonBank,label:accounts[comparisonBank]?.name+' cash'}]:[]),
   {key:'card:cib',label:'CIB Credit'},{key:'card:hsbc',label:'HSBC Credit'},
   ...(account==='none'?[{key:'none',label:'Record only'}]:[])];
  return {before,rows:options.map(({key,label})=>{
   try{return {key,label,result:previewEntryPayment(inputs,entry,proposed,date,fundingFor(key,key===comparisonBank&&fee),today,flexibleHome,fees,forecastMonths),error:''};}
   catch(e){return {key,label,result:null,error:e instanceof Error?e.message:'Cannot calculate preview.'};}
  })};
 },[canUseCards,proposed,date,inputs,forecastMonths,comparisonBank,account,fee,entry,flexibleHome,fees,accounts]);

 async function commit(event:React.FormEvent) {
  event.preventDefault();
  if(lock.current||status!=='idle')return;
  setError('');
  const state=useBudgetStore.getState();
  const saved=state.entries.find(e=>e.id===entry.id);
  const oldStatement=state.creditSettlementOverrides[entry.id];
  if (state.deletedForecasts.includes(entry.id) || saved?.isClosed || oldStatement?.isClosed
      || (saved && saved!==entry)) {
   setError('This entry changed. Close this form and open it again.');return;
  }
  const previous=getEntryActualAmount(saved??entry,state.entryActuals);
  const left=round(entry.amount-previous);
  const principal=Number(amount);
  const today=DateUtils.todayString();
  if(!Number.isFinite(principal)||!(principal>0)||round(principal)!==principal||(!flexibleHome&&principal>left)||!date||date>today){
   setError(flexibleHome?'Enter a positive EGP amount and a date no later than today.':
    'Enter a payment up to '+money(Math.max(0,left))+' and a date no later than today.');return;
  }
  if(canUseCards) {
   lock.current=true;setStatus('saving');
   try {
    state.recordFundedEntryPayment(entry,principal,date,fundingFor(account,useFee),flexibleHome);
   } catch(e) {
    setError(e instanceof Error?e.message:'Unable to record this payment.');setStatus('idle');lock.current=false;return;
   }
   try {await confirmStorageWrites();onClose();}
   catch {setStatus('retry');setError('Payment is on screen but not saved. Retry saving without recording it again.');}
   finally {lock.current=false;}
   return;
  }
  const funding=state.accounts[account];
  const transferFee=useFee?calculateInstaPayFee(principal,state.instapayFeeConfig):0;
  const debit=round(principal+transferFee);
  if(account!=='none'&&(!funding||funding.balance<debit)){
   setError('The selected account does not have enough cash.');return;
  }
  lock.current=true;
  setStatus('saving');
  try {
   state.runTransaction('Record payment: '+entry.category,()=>{
    // A Home spending target is not a bill to close when the target is reached.
    const total=round(previous+principal), closed=!flexibleHome&&total>=entry.amount;
    if(!isStatement(entry)) {
     // A virtual installment needs a stable stored row for each posted draw and its funding.
     state.updateEntry(entry.id,saved?{keepOngoing:true}:{...entry,keepOngoing:true});
    }
    state.recordActual(entry.id,total,date,{account,tag:entry.tag,bankDebitRecorded:Boolean(funding)});
    if(useFee)state.recordInstaPayDeduction({entryId:entry.id,principalAmount:principal,accountKey:account,date,tag:entry.tag});
    else if(funding)state.updateAccountBalance(account,round(funding.balance-debit));
    state.updateEntry(entry.id,{account,isClosed:closed,...(!isStatement(entry)?{keepOngoing:!closed}:{})});
   });
  } catch (e) {
   setError(e instanceof Error?e.message:'Unable to record this payment.');setStatus('idle');lock.current=false;return;
  }
  try {await confirmStorageWrites();onClose();}
  catch {setStatus('retry');setError('Payment is on screen but not saved. Retry saving without recording it again.');}
  finally {lock.current=false;}
 }
 async function retry() {
  if(lock.current)return;
  lock.current=true;
  try {await retryFailedStorageWrites();onClose();}
  catch {setError('Still unable to save. Keep the page open and retry or use the recovery export.');}
  finally {lock.current=false;}
 }
 return <form data-refresh-draft="" className="cal-inline-payment" aria-label={'Payment for '+entry.category} onSubmit={commit}>
  <p className="cal-note"><strong>{initialAmount===undefined?'Partial payment':'Record payment'}</strong> · {money(remaining)} {flexibleHome?'left in the Home budget':'remaining'}</p>
  {overBudget>0&&<p className="cal-note">{money(overBudget)} over the Home budget after this payment. The budget is not a payment limit.</p>}
  <fieldset disabled={status!=='idle'}>
   <label>Payment amount (EGP)<input required type="number" inputMode="decimal" min=".01" step=".01" max={flexibleHome?undefined:remaining} value={amount} onChange={e=>setAmount(e.target.value)}/></label>
   <label>Payment date<input required type="date" value={date} max={DateUtils.todayString()} onChange={e=>setDate(e.target.value)}/></label>
   <label className="cal-inline-payment-funding">Funding<select value={account} onChange={e=>{setAccount(e.target.value);if(accounts[e.target.value])setComparisonBank(e.target.value);setFee(false);}}>
    <option value="none">Record only</option>
    {Object.entries(accounts).map(([key,bank])=><option value={key} key={key}>{bank.name}</option>)}
    {canUseCards&&<><option value="card:cib">CIB Credit</option><option value="card:hsbc">HSBC Credit</option></>}
   </select></label>
   {account!=='none'&&!isCard&&!isStatement(entry)&&<label className="cal-inline-label"><input type="checkbox" checked={fee} onChange={e=>setFee(e.target.checked)}/>Include InstaPay fee</label>}
  </fieldset>
  {account!=='none'&&!isCard&&<p className="cal-note">Total bank debit: {money(round((Number(amount)||0)+feeAmount))}{useFee?' · fee '+money(feeAmount):''}</p>}
  {isCard&&<p className="cal-note">No bank debit now. The purchase will appear on the selected card's statement.</p>}
  {preview&&<section className="cal-payment-preview" aria-label="Compare payment options">
   <p><strong>Compare cash impact</strong> · {forecastMonths}-month forecast</p>
   <p className="cal-note">Current Safe to Spend: <strong data-finance-tone={amountTone(preview.before.balance)}>{money(preview.before.balance)}</strong>{preview.before.balance<0?' · starts '+shortDate(preview.before.shortfallDate??DateUtils.todayString()):''}</p>
   {preview.rows.map(row=><button key={row.key} type="button" className="cal-payment-option" aria-pressed={account===row.key} disabled={!row.result||status!=='idle'} onClick={()=>{setAccount(row.key);if(row.key!==comparisonBank)setFee(false);}}>
    <span><b>{row.label}</b><small>{row.result?(row.result.statement?'Due '+shortDate(row.result.statement.date)+' · statement '+money(row.result.statement.amount):row.key==='none'?'No bank debit':'Bank debit '+money(row.result.debit)):row.error}</small></span>
    {row.result&&<span className="cal-payment-preview-value"><strong data-finance-tone={amountTone(row.result.low.balance)}>{money(row.result.low.balance)}</strong><small>{row.result.low.balance<0?'Starts '+shortDate(row.result.low.shortfallDate??DateUtils.todayString()):'Safe to Spend'}</small></span>}
   </button>)}
   <p className="cal-note">Preview only. No balances or entries change until Save payment.</p>
  </section>}
  {error&&<p role="alert"  className="cal-out">{error}</p>}
  <div className="cal-actions">
   {status==='idle'&&<><button type="button" className="cal-button" onClick={onClose}>Cancel</button><button className="cal-button cal-primary" type="submit">Save payment</button></>}
   {status==='saving'&&<span role="status">Saving payment…</span>}
   {status==='retry'&&<button className="cal-button cal-primary" type="button" onClick={()=>void retry()}>Retry saving</button>}
  </div>
 </form>;
}
