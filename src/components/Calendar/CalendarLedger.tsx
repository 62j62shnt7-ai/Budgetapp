import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ChevronDown, Filter, Plus, Search } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { confirmStorageWrites, saveStorage } from '../../utils/storageAdapter';
import { useBudgetStore } from '../../store/useBudgetStore';
import { getEntryActualAmount, getEntryActualDate, getForecastCandidateEntries, isLoanInflow, isPartialTracked, getRemainingForecastAmount } from '../../engine/forecast';
import { getCoveredCreditSettlementKeys, isCreditCardExpense, isCreditSettlementRow, linkedCardKey } from '../../engine/creditCards';
import { getEntryTags } from '../../engine/tags';
import { buildHomeAllocations, getHomePaymentParts, homePaymentKey, indexHomeFunding, isHomeExpense, projectHomeActuals, summarizeHomeAllocations } from '../../engine/homeAllocations';
import { activityNet, buildActivityReport } from '../../engine/activityReport';
import { resolveProjectPaymentDestination } from '../../engine/projectPaymentDestination';
import { showAppNotice } from '../Common/UndoToast';
import { buildEntryClearOptions, buildEntryDeleteOptions } from '../../utils/affectedRecords';
import { AffectedRecordsModal } from '../Modals/AffectedRecordsModal';
import type { CashEntry, EntryDraw } from '../../types';
import { Action, Empty, Item, Sheet, amountTone, displayAccountName, postedFundingName, money, monthName, shortDate } from './CalendarPrimitives';
import { InlinePayment, supportsInlinePayment } from './InlinePayment';
import { canCorrectPartialPayment } from '../../engine/paymentCorrection';
import { EditHistoryPayment, type HistoryPaymentTarget } from './EditHistoryPayment';
import type { CalendarMoney } from './CalendarRunway';

const reportNumber = new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
type ReportTotals = ReturnType<typeof buildActivityReport>['lifetime'];
const filterKey=(value:string)=>value.trim().toLowerCase();
const filterChoices=(values:string[],selected:string)=>{
 const choices=new Map<string,string>();
 for(const value of [...values,selected]){
  const key=filterKey(value);
  if(key&&!choices.has(key))choices.set(key,value.trim());
 }
 return new Map([...choices].sort(([,a],[,b])=>a.localeCompare(b)));
};



function ReviewMetrics({totals}:{totals:ReportTotals}) {
 const net=activityNet(totals);
 const savings=totals.income>0?Math.round(net/totals.income*100):0;
 return <span className="daily-review-metrics">
  <span className="daily-review-metric"><span>Income</span><strong data-finance-tone={amountTone(totals.income,'in')}>{reportNumber.format(totals.income)}</strong></span>
  <span className="daily-review-metric"><span>Direct spending</span><strong data-finance-tone={amountTone(totals.expense,'out')}>{reportNumber.format(totals.expense)}</strong></span>
  <span className="daily-review-metric"><span>Card repayments</span><strong data-finance-tone={amountTone(totals.repayment,'out')}>{reportNumber.format(totals.repayment)}</strong></span>
  <span className="daily-review-metric"><span>Card purchases</span><strong>{reportNumber.format(totals.card)}</strong></span>
  <span className="daily-review-metric"><span>InstaPay fees</span><strong data-finance-tone={amountTone(totals.fee,'out')}>{reportNumber.format(totals.fee)}</strong></span>
  <span className="daily-review-metric"><span>Savings rate</span><strong data-finance-tone={amountTone(savings)}>{savings}%</strong></span>
 </span>;
}

function ReviewHeading({label,totals,link=false}:{label:string;totals:ReportTotals;link?:boolean}) {
 const net=activityNet(totals);
 return <span className="daily-review-heading">
  <span className="daily-review-period">{label}{link&&<ArrowRight size={14} aria-hidden="true"/>}</span>
  <span className="daily-review-net"><span>Net</span><strong data-finance-tone={amountTone(net)}>{reportNumber.format(net)}</strong></span>
 </span>;
}

function JournalCashSummary({period,count,totals}:{period?:string;count:number;totals:Omit<ReportTotals,'month'>}) {
 const net=activityNet(totals);
 const cashOut=totals.expense+totals.repayment+totals.fee;
 const metric=(label:string,amount:number,direction:'in'|'out')=><div>
  <span>{label}</span><strong data-finance-tone={amountTone(amount,direction)}>{reportNumber.format(amount)}</strong>
 </div>;
 return <section className="daily-journal-summary" aria-label="Filtered cash summary in EGP">
  <div className="daily-journal-context"><span>{period||'Matching transactions'} · {count} {count===1?'entry':'entries'}</span><span>EGP</span></div>
  <div className="daily-journal-net"><span>Net cash movement</span><strong data-finance-tone={amountTone(net)}>{reportNumber.format(net)}</strong></div>
  <div className="daily-journal-pair">
   {metric('Income',totals.income,'in')}{metric('Cash out',cashOut,'out')}
  </div>
  <details className="daily-journal-breakdown">
   <summary><span className="daily-journal-show">Show breakdown</span><span className="daily-journal-hide">Hide breakdown</span><ChevronDown size={15} aria-hidden="true"/></summary>
   <dl>
    <div><dt>Direct spending</dt><dd data-finance-tone={amountTone(totals.expense,'out')}>{reportNumber.format(totals.expense)}</dd></div>
    <div><dt>Card repayments</dt><dd data-finance-tone={amountTone(totals.repayment,'out')}>{reportNumber.format(totals.repayment)}</dd></div>
    <div><dt>InstaPay fees</dt><dd data-finance-tone={amountTone(totals.fee,'out')}>{reportNumber.format(totals.fee)}</dd></div>
    <div className="daily-journal-swipes"><dt>Card purchases <small>Not included in cash out</small></dt><dd>{reportNumber.format(totals.card)}</dd></div>
   </dl>
  </details>
 </section>;
}

export function CalendarLedger({model, posted, onEdit, onAdd, onPlan, forecastMonths=12}:{
 model:CalendarMoney;posted:boolean;forecastMonths?:number;onEdit:(e:CashEntry)=>void;onAdd:()=>void;onPlan:()=>void;
}) {
 const {entries,archivedEntries,actuals,actualDates,deletedForecasts,pending,clearPending,admin,overrides} = useBudgetStore(useShallow(s=>({entries:s.entries,archivedEntries:s.archivedEntries,actuals:s.entryActuals,actualDates:s.entryActualDates,deletedForecasts:s.deletedForecasts,pending:s.pendingNavigation,clearPending:s.clearPendingNavigation,admin:s.historyAdminUnlocked,overrides:s.creditSettlementOverrides})));
 const [q,setQ]=useState(''),[month,setMonth]=useState(''),[category,setCategory]=useState(''),[account,setAccount]=useState(''),[tag,setTag]=useState(''),[type,setType]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[open,setOpen]=useState(false),[limit,setLimit]=useState(60),[highlight,setHighlight]=useState(''),[selected,setSelected]=useState(''),[localAdmin,setLocalAdmin]=useState(false),[groupBy,setGroupBy]=useState<'category'|'tag'>('category'),[analytics,setAnalytics]=useState(false);
 const [home,setHome]=useState<{entry:CashEntry;drawIndex?:number;amount:string}|null>(null);
 const [payment,setPayment]=useState<{entry:CashEntry;row:CashEntry}|null>(null);
 const [historyPayment,setHistoryPayment]=useState<HistoryPaymentTarget|null>(null);
 const [tagNotice,setTagNotice]=useState('');
 const [homeError,setHomeError]=useState('');
 const [remove,setRemove]=useState<{entry:CashEntry;kind:'delete'|'clear'}|null>(null);
 useEffect(()=>{
  if(pending?.tab!==(posted?'history':'cashflow'))return;
  const handle=requestAnimationFrame(()=>{
  const f=pending.filters;
  if(f){
    setQ(f.search??'');setMonth(/^\d{4}-(0[1-9]|1[0-2])$/.test(f.month??'')?f.month!:'');setCategory(filterKey(f.category??''));setAccount(filterKey(f.account??''));setTag(filterKey(f.tag??''));setType(f.type==='all'?'':f.type??'');setHighlight(f.highlightId??'');setSelected(f.highlightId??'');setFrom('');setTo('');
  }
  clearPending();
  });
  return ()=>cancelAnimationFrame(handle);
 },[pending,posted,clearPending]);
 const postedRows=useMemo(()=>{
  const covered=getCoveredCreditSettlementKeys(entries,actuals,actualDates,overrides,archivedEntries);
  const ledger=[...entries,...model.installmentEntries,...model.creditDueEntries.filter(e=>!covered.has(e.id.replace('credit-settlement-',''))),...archivedEntries];
  const seen=new Set<string>();
  return ledger.filter(e=>{if(seen.has(e.id)||deletedForecasts.includes(e.id))return false;seen.add(e.id);return getEntryActualAmount(e,actuals)>0;})
    .sort((a,b)=>getEntryActualDate(b,actualDates).localeCompare(getEntryActualDate(a,actualDates)));
 },[entries,archivedEntries,model.creditDueEntries,model.installmentEntries,actuals,actualDates,deletedForecasts,overrides]);
 const forecastActuals=useMemo(()=>{
  const ledger=[...entries,...archivedEntries].filter(e=>!deletedForecasts.includes(e.id));
  return projectHomeActuals(actuals,ledger,buildHomeAllocations(ledger,actuals,actualDates));
 },[entries,archivedEntries,actuals,actualDates,deletedForecasts]);
 const forecastAmount=(e:CashEntry)=>!e.parentEntryId&&!(e.splitTotalCount&&e.splitTotalCount>1)&&isPartialTracked(e)
  ?getRemainingForecastAmount(e,forecastActuals):Number(e.amount)||0;
 const forecastRows=useMemo(()=>{
  const candidates=getForecastCandidateEntries([...entries,...model.salaryEntries],model.installmentEntries,model.creditDueEntries,deletedForecasts);
  return candidates.filter(e=>!e.isClosed).flatMap(e=>{
   const amount=getEntryActualAmount(e,forecastActuals),split=Boolean((e.splitCount??0)>1||(e.plannedSplits?.length??0)>1);
   if(split&&!isCreditCardExpense(e)){
    const slices=model.allCandidateEntries.filter(r=>r.parentEntryId===e.id||r.id===e.id);
    if(slices.length)return slices;
   }
   return amount<=0||e.keepOngoing||(isPartialTracked(e)&&getRemainingForecastAmount(e,forecastActuals)>0)?[e]:[];
  });
 },[entries,forecastActuals,deletedForecasts,model.salaryEntries,model.installmentEntries,model.creditDueEntries,model.allCandidateEntries]);
 // Keep the editor mounted until the posted write finishes, even if payment removes the row.
 const data=posted?postedRows:payment&&!forecastRows.some(row=>row.id===payment.row.id)?[...forecastRows,payment.row]:forecastRows;
 const date=(e:CashEntry)=>posted?getEntryActualDate(e,actualDates):e.date;
 const sourceById=new Map([...model.salaryEntries,...model.installmentEntries,...model.creditDueEntries,...archivedEntries,...entries].map(e=>[e.id,e]));
 const getOriginal=(e:CashEntry)=>sourceById.get(e.parentEntryId??e.id)??e;
 const journalHome:ReturnType<typeof buildHomeAllocations>=posted?buildHomeAllocations(postedRows,actuals,actualDates):new Map();
 const inDates=(d:string)=>(!month||d.startsWith(month))&&(!from||d>=from)&&(!to||d<=to);
 const inAccount=(a:string)=>!account||filterKey(a)===account;
 const inTag=(tags:string[])=>!tag||(tag==='__untagged__'?!tags.length:tags.some(t=>filterKey(t)===tag));
 const tagsFor=(e:CashEntry,draw?:EntryDraw)=>[...getEntryTags(draw?{...e,draws:undefined}:e),...(draw?.tag??'').split(',').map(t=>t.trim()).filter(Boolean),...(isCreditCardExpense(e)||(draw&&linkedCardKey(draw))?['Credit swipes']:e.isCreditSettlement||e.id.startsWith('credit-settlement-')?['Credit settlement']:[])];
 const drawDate=(e:CashEntry,d:EntryDraw)=>d.date||getEntryActualDate(e,actualDates);
 const drawMatch=(e:CashEntry,d:EntryDraw)=>inDates(drawDate(e,d))&&inAccount(d.account||e.account)&&inTag(tagsFor(e,d));
 const fundingName=(e:CashEntry)=>posted
  ?postedFundingName(e,e.draws?.filter(d=>drawMatch(e,d)))
  :displayAccountName(e.account);
 const visibleCardPayment=(e:CashEntry)=>posted&&e.draws?.some(d=>drawMatch(e,d)&&linkedCardKey(d));
 const paidVia=(e:CashEntry)=>!posted&&e.draws?.some(linkedCardKey)?' · Paid via '+postedFundingName(e):'';
 const actualFor=(e:CashEntry)=>{
  const matched=e.draws?.filter(d=>drawMatch(e,d))??[];
  const gross=matched.length?matched.reduce((a,d)=>a+d.amount,0):getEntryActualAmount(e,actuals);
  const reduction=account||tag?0:(journalHome.get(e.id)??[]).flatMap(row=>row.payments).filter(payment=>inDates(payment.date)).reduce((sum,payment)=>sum+payment.amount,0);
  return Math.round((gross-reduction)*100)/100;
 };
 const matches=(e:CashEntry)=>{
  const text=[e.category,e.subcategory,e.account,e.tag,e.note,...(e.draws??[]).flatMap(d=>[d.account,d.tag,d.note])].filter(Boolean).join(' ').toLowerCase();
  const period=posted&&e.draws?.length&&(month||from||to||account||tag)?e.draws.some(d=>drawMatch(e,d)):inDates(date(e))&&inAccount(e.account)&&inTag(tagsFor(e));
  return (!q||text.includes(q.toLowerCase().trim()))&&period&&(!category||filterKey(e.category)===category)&&(!type||e.type===type);
 };
 const results=data.filter(matches).sort((a,b)=>posted?date(b).localeCompare(date(a)):date(a).localeCompare(date(b))||(a.type===b.type?0:a.type==='income'?-1:1));
 const chosen=results.find(e=>e.id===selected)??(selected===highlight?data.find(e=>e.id===highlight):undefined);
 const original=chosen?getOriginal(chosen):undefined;
 const editFilter=(label:string)=>{setAnalytics(false);setOpen(true);setLimit(60);if(groupBy==='category')setCategory(filterKey(label));else setTag(label==='Untagged'?'__untagged__':filterKey(label));};
 const editTags=async(entry:CashEntry,values:string[],remove?:string)=>{
  const store=useBudgetStore.getState();
  const saved=[...store.entries,...store.archivedEntries].find(row=>row.id===entry.id);
  if(!saved)return;
  const split=(v?:string)=>v?.split(',').map(t=>t.trim()).filter(Boolean)??[];
  const entryTags=split(saved.tag),subTags=split(saved.subcategory);
  const known=new Set([...entryTags,...subTags].map(v=>v.toLowerCase()));
  for(const t of values)if(!known.has(t.toLowerCase())){entryTags.push(t);known.add(t.toLowerCase());}
  const keep=(t:string)=>!remove||t.toLowerCase()!==remove.toLowerCase();
  store.runTransaction(remove?'Remove tag: '+saved.category:'Add tags: '+saved.category,()=>store.updateEntry(saved.id,{
   tag:entryTags.filter(keep).join(', ')||undefined, ...(remove?{subcategory:subTags.filter(keep).join(', ')||undefined}:{})
  }));
  try{await confirmStorageWrites();setTagNotice(remove?'Entry tag removed. Payment tags unchanged.':'Tags added.');}
  catch{setTagNotice('Tags are on screen but not saved. Use Retry saving.');}
 };
 const homeIndex=indexHomeFunding(journalHome);
 const homeParts=posted&&original?getHomePaymentParts(original,actuals,actualDates):[];
 function saveHome(){
  if(!home)return;
  const store=useBudgetStore.getState(),ledger=[...store.entries,...store.archivedEntries];
  const e=ledger.find(row=>row.id===home.entry.id);
  const part=e&&getHomePaymentParts(e,store.entryActuals,store.entryActualDates).find(r=>r.drawIndex===home.drawIndex);
  if(!e||e!==home.entry||!part){setHomeError('This payment changed. Reopen it before saving.');return;}
  const allocations=buildHomeAllocations(ledger.filter(row=>!store.deletedForecasts.includes(row.id)),store.entryActuals,store.entryActualDates);
  const summary=summarizeHomeAllocations(allocations).get(part.date.slice(0,7));
  const already=indexHomeFunding(allocations).payments.get(homePaymentKey(e.id,part.drawIndex))?.amount??0;
  const available=Math.max(0,Math.round(((summary?.capacity??0)-(summary?.total??0)+already)*100)/100);
  const amount=Number(home.amount);
  if(!Number.isFinite(amount)||amount<0||amount>part.amount||amount>available){setHomeError('Enter an amount up to '+money(Math.min(part.amount,available))+'.');return;}
  const paidFromHome=amount?Math.round(amount*100)/100:undefined;
  store.updateEntry(e.id,part.drawIndex===undefined?{paidFromHome}:{draws:e.draws?.map((d,i)=>i===part.drawIndex?{...d,paidFromHome}:d)});
  setHome(null);setHomeError('');
 }
 const unique=(values:string[])=>Array.from(new Set(values.filter(Boolean))).sort();
 const accountChoices=new Map<string,string>();
 for(const value of [account,...data.flatMap(e=>[e.account,...(e.draws??[]).map(d=>d.account??'')])]){
  const key=filterKey(value);
  if(!key)continue;
  // Only display/filter keys are normalized; posted records retain their original account IDs.
  if(!accountChoices.has(key)) accountChoices.set(key,displayAccountName(value));
 }
 const accountOptions=[...accountChoices].sort(([,a],[,b])=>a.localeCompare(b));
 const categoryOptions=filterChoices(data.map(e=>e.category),category);
 const tagOptions=filterChoices(data.flatMap(e=>[...tagsFor(e),...(e.draws??[]).flatMap(d=>tagsFor(e,d))]),tag);
 tagOptions.delete('__untagged__');


 const reset=()=>{setPayment(null);setHome(null);setHomeError('');setQ('');setMonth('');setCategory('');setAccount('');setTag('');setType('');setFrom('');setTo('');setHighlight('');setSelected('');};
 function deletion(){
  if(!remove)return null;
  const store=useBudgetStore.getState(), e=remove.entry;
  const details=remove.kind==='delete'?buildEntryDeleteOptions(e,store):buildEntryClearOptions(e,store);
  const foreignClear=e.conversionType!=='fx-sale'&&getEntryActualAmount(e,actuals)>0&&(e.currency??'EGP').trim().toUpperCase()!=='EGP'&&!isCreditCardExpense(e);
  const linked=foreignClear?store.partTimeJobs.flatMap(job=>job.payments??[]).filter(payment=>payment.entryId===e.id):[];
  const entryDestination=e.storageAssetId?'storage:existing-'+e.storageAssetId:e.account;
  const candidates=foreignClear?(linked.length?linked.map(p=>p.settlementAccount||p.account||entryDestination):
   e.draws?.length?e.draws.map(d=>d.storageAssetId?'storage:existing-'+d.storageAssetId:d.account||entryDestination):[entryDestination]):[];
  const resolved=candidates.map(destination=>resolveProjectPaymentDestination(destination,e.currency??'EGP',store.accounts,store.storageAssets));
  const target=resolved[0];
  const safeTarget=target&&resolved.every(d=>JSON.stringify(d)===JSON.stringify(target))&&linked.length<=1?target:undefined;
  const unsafeForeign=foreignClear&&(!safeTarget||safeTarget.kind==='unresolved'||(safeTarget.kind==='asset'&&
   !(Number(e.fxRateAtEntry)>0)&&!(remove.kind==='clear'&&linked.length===1)));
  const exactOptions=foreignClear?details.options.filter(o=>o.id!=='storage'):details.options;
  if(!unsafeForeign&&foreignClear&&(safeTarget?.kind==='asset'||safeTarget?.kind==='bank'))exactOptions.push({
   id:'storage',label:(safeTarget.kind==='asset'?'Storage Holding: ':'Bank Account: ')+safeTarget.label,
   sublabel:'Reverse the movement in its recorded destination.',icon:'🏦',defaultChecked:true,
  });
  return <AffectedRecordsModal isOpen mode={remove.kind==='delete'?'delete':'update'} title={remove.kind==='delete'?'Delete budget entry':'Clear recorded actual'}
   itemDescription={details.itemDescription} amountFormatted={details.amountFormatted} options={exactOptions}
   subtitle={unsafeForeign?'The original destination cannot be verified with its recorded amount. Use the specific payment in Projects or review the original holding. No change will be made here.':undefined}
   onClose={()=>setRemove(null)} onConfirm={ids=>{
    if(unsafeForeign){
      showAppNotice('No change made. The original foreign payment destination and amount could not be verified.','warning');setRemove(null);return;
    }
    if(remove.kind==='delete')store.deleteEntry(e.id,ids.includes('series')?'future':'single',{deleteLinkedLoan:ids.includes('loan'),deleteInstallmentPlan:ids.includes('installment_plan'),syncJob:ids.includes('job'),revertStorage:ids.includes('storage'),restoreForeignAsset:ids.includes('restore_fx_asset'),adjustCreditOverride:ids.includes('credit_statement'),
     storageAssetId:safeTarget?.kind==='asset'?safeTarget.id:undefined,operatingAccountKey:safeTarget?.kind==='bank'?safeTarget.key:undefined});
    else if(e.conversionType!=='fx-sale'){
     const keepDraws=!e.id.startsWith('credit-settlement-')&&(e.draws?.length??0)>1&&details.options.some(o=>o.id==='draws')&&!ids.includes('draws');
     store.clearActual(e.id,{keepDraws,revertStorage:!keepDraws&&ids.includes('storage'),syncJob:!keepDraws&&ids.includes('job'),
      storageAssetId:safeTarget?.kind==='asset'?safeTarget.id:undefined,
      operatingAccountKey:safeTarget?.kind==='bank'?safeTarget.key:undefined});

    }
    setRemove(null);setSelected('');
   }}/>;
 }
 const report=useMemo(()=>posted?buildActivityReport(postedRows,actuals,actualDates):null,[posted,postedRows,actuals,actualDates]);
 const isSettlement=isCreditSettlementRow;
 const forecastMix=new Map<string,number>();
 if(!posted)for(const entry of results)if(entry.type==='expense'&&!isCreditCardExpense(entry)&&entry.conversionType!=='fx-sale')forecastMix.set(entry.category,(forecastMix.get(entry.category)??0)+forecastAmount(entry));
 const largestForecast=[...forecastMix].sort((a,b)=>b[1]-a[1]).slice(0,12);
 const totals=results.reduce((t,e)=>{
  if(e.conversionType==='fx-sale'||(posted&&isLoanInflow(e)))return t;
  const value=posted?actualFor(e):forecastAmount(e);
  if(posted)t.fee+=e.draws?.filter(d=>drawMatch(e,d)).reduce((sum,d)=>sum+(Number(d.instapayFeeAmount)||0),0)??0;
  if(isCreditCardExpense(e))t.card+=value;
  else if(isSettlement(e))t.repayment+=value;
  else if(posted&&e.type==='expense'&&e.draws?.length){
   const card=e.draws.filter(d=>drawMatch(e,d)&&linkedCardKey(d)).reduce((sum,d)=>sum+d.amount,0);
   t.card+=card;t.expense+=value-card;
  }else t[e.type]+=value;
  return t;
 },{income:0,expense:0,card:0,repayment:0,fee:0});
 const groups=new Map<string,number>();
 const addGroup=(label:string,value:number)=>{const name=label.trim()||'Untagged';groups.set(name,Math.round(((groups.get(name)??0)+value)*100)/100);};
 if(posted)for(const entry of results){
  if(entry.type!=='expense'||entry.conversionType==='fx-sale'||(totals.expense+totals.repayment>0&&isCreditCardExpense(entry)))continue;
  const cashGroups=totals.expense+totals.repayment>0;
  const filteredDraws=entry.draws?.filter(d=>drawMatch(entry,d))??[];
  const cardPrincipal=cashGroups?filteredDraws.filter(d=>linkedCardKey(d)).reduce((sum,d)=>sum+d.amount,0):0;
  const amount=actualFor(entry)-cardPrincipal;
  if(groupBy==='category'||!entry.draws?.length){addGroup(groupBy==='category'?entry.category:entry.tag||entry.subcategory||'',amount);continue;}
  const draws=filteredDraws.filter(d=>!cashGroups||!linkedCardKey(d));
  const gross=draws.reduce((sum,d)=>sum+d.amount,0);
  let allocated=0;
  for(const [i,d] of draws.entries()){
   const value=i===draws.length-1?Math.round((amount-allocated)*100)/100:gross?Math.round((d.amount/gross)*amount*100)/100:0;
   allocated+=value;addGroup(d.tag||entry.tag||entry.subcategory||'',value);
  }
 }
 const ranked=[...groups].filter(([,v])=>v>0).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
 const analyticsTotal=ranked.reduce((sum,[,v])=>sum+v,0);
 const editAllowed=!posted||admin;
 return <>
 <div className="cal-spread">
  <div className="cal-stack">
  {posted&&<div className="cal-segments" role="group" aria-label="Journal view">
    <button type="button" aria-pressed={!analytics} onClick={()=>setAnalytics(false)}>Transactions</button><button type="button" aria-pressed={analytics} onClick={()=>setAnalytics(true)}>Spending &amp; monthly review</button>
  </div>}
  <Sheet className={posted?'':'daily-plan-ledger'} kicker={posted?'POSTED ENTRIES':'FORECAST ENTRIES'} title={posted?'Journal':'Scheduled ledger'} actions={<>
    {!posted&&<Action onClick={onPlan}>Salary &amp; installments</Action>}
    {!posted&&<Action primary icon={Plus} onClick={onAdd}>Add expense</Action>}
  </>}>
    <div className="cal-ledger-controls"><label className="cal-search"><Search size={16}/><input type="search" aria-label="Search ledger" placeholder="Search ledger" title="Search by category, account or tag" value={q} onChange={e=>{setQ(e.target.value);setLimit(60);}} /></label>
      <button className="cal-button" type="button" aria-expanded={open} onClick={()=>setOpen(!open)}><Filter size={14}/>Filters</button>
      <Action onClick={reset}>Reset</Action></div>
    {open&&<div className="cal-filter-grid">
      <label>Month<select aria-label="Month" value={month} onChange={e=>setMonth(e.target.value)}><option value="">All months</option>{unique(data.flatMap(e=>posted&&e.draws?.length?e.draws.map(d=>drawDate(e,d).slice(0,7)):[date(e).slice(0,7)])).reverse().map(m=><option value={m} key={m}>{monthName(m)}</option>)}</select></label>
      <label>Type<select aria-label="Type" value={type} onChange={e=>setType(e.target.value)}><option value="">All types</option><option value="expense">Expense</option><option value="income">Income</option></select></label>
      <label>Category<select aria-label="Category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">All</option>{[...categoryOptions].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>Account<select aria-label="Account" value={account} onChange={e=>setAccount(e.target.value)}><option value="">All</option>{accountOptions.map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>Tag<select aria-label="Tag" value={tag} onChange={e=>setTag(e.target.value)}><option value="">All</option><option value="__untagged__">Untagged</option>{[...tagOptions].map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
      <label>From<input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label><label>To<input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label>
    </div>}
    {posted?<JournalCashSummary totals={totals} count={results.length} period={[month&&monthName(month),categoryOptions.get(category),accountChoices.get(account),tag==='__untagged__'?'Untagged':tagOptions.get(tag),type==='income'?'Income':type==='expense'?'Expenses':''].filter(Boolean).join(' · ')}/>:<>
     <p className="cal-note">{results.length} {results.length===1?'entry':'entries'}{[month,category,account,tag,type].filter(Boolean).length>0?' · '+[month,category,account,tag,type].filter(Boolean).join(' · '):''}</p>
     <div className="cal-ledger-totals"><span>In <strong data-finance-tone={amountTone(totals.income,'in')}>{money(totals.income)}</strong></span><span>Direct spending <strong data-finance-tone={amountTone(totals.expense,'out')}>{money(totals.expense)}</strong></span><span>Card repayments <strong data-finance-tone={amountTone(totals.repayment,'out')}>{money(totals.repayment)}</strong></span><span>Card purchases (not cash out) <strong>{money(totals.card)}</strong></span><span>Net forecast <strong data-finance-tone={amountTone(activityNet(totals))}>{money(activityNet(totals))}</strong></span></div>
    </>}
    {!analytics&&<>{!results.length&&<Empty>No matching entries.</Empty>}
    <ol className="cal-timeline cal-ledger">{results.slice(0,limit).map(e=>{const source=getOriginal(e);return <li key={e.id} className={highlight===e.id||selected===e.id?'selected':''} data-payment-open={payment?.row.id===e.id?true:undefined} data-forecast-risk={!posted?model.forecastRisk.get(e.id):undefined}>
      <time dateTime={date(e)}>{shortDate(date(e))}</time><i className={e.type==='income'?'credit':e.isCreditSettlement?'statement':''}/>
      <Item label={e.category} sub={<>{fundingName(e)}{paidVia(source)}{e.tag?' · '+e.tag:''}{visibleCardPayment(e)&&!e.tag?.toLowerCase().includes('credit swipe')?' · Credit swipes':''}{!posted&&e.date<model.today?' · carried forward':''}{!posted&&model.forecastRisk.has(e.id)&&<span className="cal-forecast-risk-note"> · {model.forecastRisk.get(e.id)==='recovery'?'Recovery':'Shortfall'}</span>}</>} amount={`${e.type==='income'?'+':'−'}${money(posted?actualFor(e):forecastAmount(e))}`} tone={e.type==='income'?'in':'out'} onClick={()=>{setSelected(e.id);setHome(null);setHomeError('');if(window.innerWidth<=850)requestAnimationFrame(()=>document.getElementById('ledger-inspector')?.scrollIntoView({block:'start'}));}}/>
      {!posted&&(entries.some(row=>row.id===source.id)||/^(credit-settlement|installment)-/.test(source.id))&&supportsInlinePayment(source)&&(isHomeExpense(source)||source.amount>getEntryActualAmount(source,actuals))&&
       <button className="cal-button cal-inline-pay-button" type="button" aria-label={'Add partial payment for '+source.category}
        aria-expanded={payment?.row.id===e.id} onClick={()=>setPayment({entry:source,row:e})}>+ Payment</button>}
      {payment?.row.id===e.id&&<InlinePayment key={source.id} entry={payment.entry} forecastMonths={forecastMonths} onClose={()=>setPayment(null)}/>}
    </li>;})}</ol>
    {limit<results.length&&<Action onClick={()=>setLimit(l=>l+60)}>Show more entries</Action>}</>}
  </Sheet>
  {!posted&&largestForecast.length>0&&<Sheet kicker="FILTERED FORECAST" title="Expense mix">
     {largestForecast.map(([name,value])=><Item key={name} label={name} amount={money(value)} onClick={()=>{setCategory(filterKey(name));setOpen(true);}}/>)}
  </Sheet>}
  {posted&&analytics&&report&&<Sheet className="daily-monthly-review" kicker="ACTUAL CASH FLOW · EGP" title="Monthly review">
    <p className="cal-note">Amounts in EGP. Card purchases are shown separately and do not count as cash out.</p>
    <div className="daily-review-card daily-review-lifetime" aria-label="Lifetime totals">
     <ReviewHeading label="Lifetime totals" totals={report.lifetime}/>
     <ReviewMetrics totals={report.lifetime}/>
    </div>
    {report.months.length===0&&<Empty>No recorded activity yet.</Empty>}
    {report.months.map(m=><button key={m.month} type="button" className="daily-review-card daily-review-month"
      onClick={()=>{reset();setMonth(m.month);setOpen(true);setAnalytics(false);}}>
      <ReviewHeading label={monthName(m.month)} totals={m} link/>
      <ReviewMetrics totals={m}/>
    </button>)}
  </Sheet>}
  {posted&&analytics&&<details className="cal-sheet daily-disclosure daily-spending-breakdown">
   <summary className="cal-sheet-title">
    <div><p className="cal-kicker">FILTERED ACTUALS</p><h2>Spending breakdown</h2></div>
    <ChevronDown size={18} aria-hidden="true"/>
   </summary>
   <label className="cal-inline-label">Group by <select aria-label="Spending group" value={groupBy} onChange={e=>setGroupBy(e.target.value as 'category'|'tag')}><option value="category">Category</option><option value="tag">Tag</option></select></label>
    <p className="cal-note">{totals.expense+totals.repayment>0?'Cash basis: direct spending and card repayments. Swipes are not counted twice.':'If only card purchases match, this breakdown shows those purchases.'}</p>
    {!ranked.length&&<Empty>No recorded spending in this selection.</Empty>}
    {ranked.map(([label,value])=><button type="button" className="cal-analysis-row" key={label} onClick={()=>editFilter(label)}><span><b>{label}</b><strong>{money(value)}</strong></span><i aria-hidden="true" style={{width:(value/analyticsTotal*100)+'%'}}/></button>)}
  </details>}
 </div>
 <aside className="cal-stack cal-inspector" id="ledger-inspector">
  <Sheet title={chosen?.category??'Select an entry'} kicker={posted?'POSTED DETAILS':'SCHEDULE DETAILS'}>
    {!chosen?<Empty>Choose a row to inspect the amount, date and linked actions.</Empty>:<>
      <Item label={posted?'Actual date':'Scheduled date'} amount={shortDate(date(chosen))}/>
      <Item label={posted?'Account':'Planned account'} amount={fundingName(chosen)}/>
      {!posted&&original?.draws?.some(linkedCardKey)&&<Item label="Paid via" amount={postedFundingName(original)}/>}
      <Item label="Planned" amount={money(getOriginal(chosen).amount)}/>
      <Item label="Recorded actual" amount={money(getEntryActualAmount(getOriginal(chosen),actuals))}/>
      {!posted&&<Item label="Projected cash after entry" amount={model.balanceAfter.has(chosen.id)?money(model.balanceAfter.get(chosen.id)!):'—'}/>}
      {chosen.note&&<p className="cal-note">{chosen.note}</p>}
      {original && Boolean(original.draws?.length) && <details className="cal-details">
        <summary>Payment breakdown</summary>
        {posted && !admin && original.draws?.some(draw=>canCorrectPartialPayment(original,draw)) && <p className="cal-note">Enable Admin actions below to edit a partial payment.</p>}
        {original.draws?.map((d,i)=><div key={d.id??i} className="cal-transfer-line">
          <Item label={shortDate(drawDate(original,d))} sub={[displayAccountName(d.account),d.tag,d.note,d.instapayFeeAmount?`Fee ${money(d.instapayFeeAmount)}`:'',linkedCardKey(d)?'Card purchase · no bank debit':''].filter(Boolean).join(' · ')} amount={money(d.amount)}/>
          {posted&&admin&&canCorrectPartialPayment(original,d)&&<button type="button" className="cal-button"
            aria-label={'Edit payment '+(i+1)+' on '+shortDate(drawDate(original,d))} onClick={()=>setHistoryPayment({entry:original,draw:d,index:i})}>Edit</button>}
        </div>)}
      </details>}
      {posted&&homeParts.length>0&&<details className="cal-details"><summary>Home expense funding</summary>
        {homeParts.map((part,i)=>{const funded=homeIndex.payments.get(homePaymentKey(original!.id,part.drawIndex))?.amount??0;return <div key={i} className="cal-transfer-line"><Item label={shortDate(part.date)} sub="Allocated from Home" amount={money(funded)}/>{admin&&<Action onClick={()=>{setHome({entry:original!,drawIndex:part.drawIndex,amount:String(funded)});setHomeError('');}}>Edit allocation</Action>}</div>;})}
        {home&&<form className="cal-form" onSubmit={e=>{e.preventDefault();saveHome();}}><label>Amount from Home (EGP)<input type="number" min="0" step=".01" required value={home.amount} onChange={e=>setHome({...home,amount:e.target.value})}/></label><button type="submit" className="cal-button cal-primary">Save allocation</button><Action onClick={()=>setHome(null)}>Cancel</Action></form>}
        {homeError&&<p role="alert">{homeError}</p>}
      </details>}
      {posted&&original?.category.trim().toLowerCase()==='home'&&(journalHome.get(original.id)?.length??0)>0&&<details className="cal-details"><summary>Home allocations</summary>
        {journalHome.get(original.id)?.map(a=><div key={a.month} className="cal-stack">
          <Item label={monthName(a.month)} sub={'Capacity '+money(a.capacity)} amount={money(a.total)}/>
          {a.payments.map(payment=><Item key={payment.key} label={payment.category} sub={shortDate(payment.date)} amount={money(payment.amount)}
           onClick={()=>{reset();setSelected(payment.entryId);setHighlight(payment.entryId);}}/>)}
        </div>)}
      </details>}
      {posted&&admin&&original?.conversionType==='fx-sale'&&<p className="cal-note">Completed exchange. To undo it, use Delete entry and restore the foreign holding.</p>}
      <div className="cal-actions cal-action-footer">
        {editAllowed&&!chosen.locked&&<Action primary onClick={()=>onEdit(getOriginal(chosen))}>{posted?'Edit posted entry':isSettlement(chosen)?'Open settlement':'Edit or record actual'}</Action>}
        {(posted?admin:localAdmin)&&!chosen.locked&&<Action onClick={()=>setRemove({entry:getOriginal(chosen),kind:'delete'})}>Delete entry</Action>}
        {(posted?admin:localAdmin)&&getOriginal(chosen).conversionType!=='fx-sale'&&getEntryActualAmount(getOriginal(chosen),actuals)>0&&<Action onClick={()=>setRemove({entry:getOriginal(chosen),kind:'clear'})}>Clear actual</Action>}
      </div>
    </>}
    {posted&&admin&&original&&[...entries,...archivedEntries].some(e=>e.id===original.id)&&<form key={original.id} className="cal-form" onSubmit={e=>{
      e.preventDefault();const next=String(new FormData(e.currentTarget).get('tag')??'').split(',').map(t=>t.trim()).filter(Boolean);
      if(!next.length)return;e.currentTarget.reset();void editTags(original,next);
   }}><div className="cal-actions">{[...new Map([original.tag,original.subcategory].flatMap(x=>x?.split(',')??[]).map(x=>x.trim()).filter(Boolean).map(t=>[t.toLowerCase(),t])).values()].map(t=>
    <button key={t} type="button" className="cal-button" aria-label={'Remove entry tag '+t} onClick={()=>void editTags(original,[],t)}>{t} ×</button>)}</div>
   <label>Add entry tags<input name="tag" placeholder="Separate tags with commas"/></label><button className="cal-button" type="submit">Add tags</button>
   {tagNotice&&<p role="status">{tagNotice}</p>}</form>}
   <label className="cal-check"><input type="checkbox" checked={posted?admin:localAdmin} onChange={e=>{if(posted){useBudgetStore.setState({historyAdminUnlocked:e.target.checked});saveStorage('budget-control-history-admin-unlocked',e.target.checked);}else setLocalAdmin(e.target.checked);}}/> Admin actions</label>
  </Sheet>
 </aside>
 </div>{deletion()}{historyPayment&&<EditHistoryPayment target={historyPayment} onClose={()=>setHistoryPayment(null)}/>}</>;
}
