import { SalaryPredictor } from './SalaryPredictor';
import { useState } from 'react';
import { Archive, Briefcase, ChevronDown, Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { DateUtils } from '../../engine/dateUtils';
import { formatNativeCurrency } from '../../engine/currency';
import { calculateJobFinancials } from '../../engine/jobs';
import { resolveProjectPaymentDestination } from '../../engine/projectPaymentDestination';
import { calculateInstallmentProgress, formatInstallmentRate, summarizeActiveInstallments } from '../../engine/salaryAndInstallments';
import { getDeficitSummary, getForecastCandidateEntries } from '../../engine/forecast';
import { buildInstallmentDeleteOptions } from '../../utils/affectedRecords';
import { AffectedRecordsModal, type AffectedRecordOption } from '../Modals/AffectedRecordsModal';
import { InlinePayment, supportsInlinePayment } from './InlinePayment';
import { requestAppConfirm } from '../Common/UndoToast';
import type { CashEntry, Installment, JobItem, SalaryPayment } from '../../types';
import { Action, Empty, Fact, Item, Sheet, amountTone, money, shortDate } from './CalendarPrimitives';
import type { CalendarMoney } from './CalendarRunway';

export function CalendarPlan({onInstallment}: {onInstallment:(v?:Installment)=>void}) {
 const {installments,pattern,anchor,actuals,deleted}=useBudgetStore(useShallow(s=>({installments:s.installments,pattern:s.salaryPattern,anchor:s.salaryAnchorMonth,actuals:s.entryActuals,deleted:s.deletedForecasts})));
 const [predicting,setPredicting]=useState(false);
 const [editing,setEditing]=useState<SalaryPayment[]|null>(null),[start,setStart]=useState(DateUtils.currentYearMonth()),[quarters,setQuarters]=useState(4),[status,setStatus]=useState(''),[remove,setRemove]=useState<Installment|null>(null);
 const update=(i:number,value:Partial<SalaryPayment>)=>setEditing(rows=>rows?.map((r,n)=>n===i?{...r,...value}:r)??null);
 const active=installments.map(i=>({i,p:calculateInstallmentProgress(i,actuals,deleted)}));
 const progressById=new Map(active.map(({i,p})=>[i.id,p]));
 const commitment=summarizeActiveInstallments(installments,i=>progressById.get(i.id)!);
 const outstanding=active.reduce((sum,{p})=>sum+p.outstandingAmount,0);
 const progress=active.reduce((sum,{p})=>({paid:sum.paid+p.paid,dismissed:sum.dismissed+p.dismissed,remaining:sum.remaining+p.remaining}),{paid:0,dismissed:0,remaining:0});
 async function clear(all:boolean){
  const yes=await requestAppConfirm({title:all?'Clear salary forecasts?':'Clear this salary forecast period?',message:'Unposted salary forecasts are removed. Recorded actuals are kept.',confirmLabel:'Clear forecasts',tone:'warning'});
  if(yes){const n=all?useBudgetStore.getState().clearSalaryForecast():useBudgetStore.getState().clearSalaryForecast(start,quarters);setStatus(`${n} forecast entries cleared.`);}
 }
 const impacted=remove?buildInstallmentDeleteOptions(remove,useBudgetStore.getState()):null;
 return <>
  <details className="cal-sheet daily-disclosure daily-salary-disclosure">
   <summary className="cal-sheet-title">
    <div><p className="cal-kicker">RECURRING INCOME</p><h2>Salary schedule</h2></div>
    <ChevronDown size={18} aria-hidden="true"/>
   </summary>
   {predicting && <SalaryPredictor onClose={()=>setPredicting(false)}/>}
   <div className="cal-actions"><Action disabled={!!editing} onClick={()=>setPredicting(true)}>Predict salary</Action><Action onClick={()=>setEditing(editing?null:pattern.map(r=>({...r})))}>{editing?'Cancel edits':'Edit salary schedule'}</Action></div>
  {editing?<form data-refresh-draft="" className="cal-form" onSubmit={e=>{e.preventDefault();if(editing.every(r=>Number.isInteger(r.day)&&r.day>=1&&r.day<=31&&Number.isFinite(r.amount)&&r.amount>=0)){useBudgetStore.getState().updateSalaryPattern(editing);setEditing(null);setStatus('Salary schedule saved.');}}}>
   {editing.map((r,i)=><div className="cal-salary-line" key={i}><label>Quarter month<select value={r.monthOffset} onChange={e=>update(i,{monthOffset:Number(e.target.value)})}>{[0,1,2].map(n=><option key={n} value={n}>{n+1}</option>)}</select></label>
   <label>Pay day<input type="number" min="1" max="31" required value={r.day} onChange={e=>update(i,{day:Number(e.target.value)})}/></label>
   <label>Amount (EGP)<input type="number" min="0" step=".01" required value={r.amount} onChange={e=>update(i,{amount:Number(e.target.value)})}/></label>
   <Action onClick={()=>setEditing(editing.filter((_,n)=>n!==i))}>Remove</Action></div>)}
   <div className="cal-actions"><Action icon={Plus} onClick={()=>setEditing([...editing,{monthOffset:0,day:1,amount:0}])}>Add payroll date</Action><button type="submit" className="cal-button cal-primary">Save salary schedule</button></div>
  </form>:pattern.length?pattern.map((r,i)=><Item key={i} label={`Quarter month ${r.monthOffset+1} · day ${r.day}`} amount={money(r.amount)}/>):<Empty>No recurring salary configured.</Empty>}
  <form className="cal-form cal-action-footer" onSubmit={e=>{e.preventDefault();const n=useBudgetStore.getState().populateSalaryForecast(start,quarters,anchor||start);setStatus(`${n} new salary forecasts created.`);}}>
   <label>Salary anchor<input type="month" value={anchor||start} onChange={e=>{if(e.target.value)useBudgetStore.getState().setSalaryAnchorMonth(e.target.value);}} /></label>
   <label>Forecast start<input type="month" required value={start} onChange={e=>setStart(e.target.value)}/></label>
   <label>Quarters<input required type="number" min="1" max="24" value={quarters} onChange={e=>setQuarters(Number(e.target.value))}/></label>
   <div className="cal-actions"><button className="cal-button cal-primary" type="submit">Populate salary forecast</button><Action onClick={()=>void clear(false)}>Clear period</Action><Action onClick={()=>void clear(true)}>Clear all salary forecasts</Action></div>
  </form>
  {status&&<p role="status">{status}</p>}
  </details>
  <Sheet kicker="COMMITMENTS" title="Installment plans" actions={<Action icon={Plus} primary onClick={()=>onInstallment()}>New installment</Action>}>
   {!active.length&&<Empty>No installment plans.</Empty>}
   {active.length>0&&<div className="cal-ledger-totals" aria-label="Installment commitments">
    <span>Outstanding <strong>{money(outstanding)}</strong></span>
    <span>Active plans <strong>{commitment.activeCount}</strong></span>
    {commitment.monthlyTotal>0&&<span>Monthly <strong>{money(commitment.monthlyTotal)}</strong></span>}
    {commitment.quarterlyTotal>0&&<span>Quarterly <strong>{money(commitment.quarterlyTotal)}</strong></span>}
    <span><strong>{progress.paid}</strong> paid · <strong>{progress.remaining}</strong> remaining{progress.dismissed>0&&<> · <strong>{progress.dismissed}</strong> dismissed</>}</span>
   </div>}
   {active.map(({i,p})=><div key={i.id} className="cal-transfer-line"><Item label={i.name} sub={`${p.paid} paid · ${p.remaining} remaining${p.dismissed?' · '+p.dismissed+' dismissed':''} · ${formatInstallmentRate(i.amount,i.frequency)}`} amount={money(p.outstandingAmount)} onClick={()=>onInstallment(i)}/><Action onClick={()=>setRemove(i)}>Remove</Action></div>)}
  </Sheet>
  {impacted&&remove&&<AffectedRecordsModal isOpen mode="delete" title="Remove installment plan" {...impacted} onClose={()=>setRemove(null)} onConfirm={ids=>{useBudgetStore.getState().deleteInstallment(remove.id,{deleteCashEntries:ids.includes('cashflow')});setRemove(null);}}/>}
 </>;
}

export type JobCommands={edit:(job?:JobItem)=>void;log:(id:string)=>void;expense:(id:string)=>void;payment:(id:string)=>void;forecast:(id:string)=>void};
export function CalendarJobs({actions}: {actions:JobCommands}) {
 const {jobs,rates}=useBudgetStore(useShallow(s=>({jobs:s.partTimeJobs,rates:s.rates})));
 const [key,setKey]=useState(''),[status,setStatus]=useState(''),[currency,setCurrency]=useState(''),[sort,setSort]=useState('newest'),[remove,setRemove]=useState<string|null>(null);
 const projects=jobs.map(j=>({j,f:calculateJobFinancials(j,rates)}));
 const currencies=new Map<string,number>();
 let pendingEgp=0,activeCount=0,settledCount=0,reimbursable=0,missingFx=false;
 for(const {f} of projects){
  if(f.computedStatus==='active')activeCount++;
  if(f.computedStatus==='paid')settledCount++;else reimbursable+=f.billableExpensesEgp;
  if(f.remainingBalance>0&&(f.computedStatus==='invoiced'||f.computedStatus==='partial')){
   currencies.set(f.currency,(currencies.get(f.currency)??0)+f.remainingBalance);
   pendingEgp+=f.remainingBalanceEgp;
  }
  if(f.fxRateMissing)missingFx=true;
 }
 const list=projects.filter(x=>(!status||x.f.computedStatus===status)&&(!currency||x.f.currency===currency)).sort((a,b)=>((a.j.startDate??'').localeCompare(b.j.startDate??''))*(sort==='newest'?-1:1));
 const selected=list.find(x=>x.j.id===key)??list[0];
 const j=selected?.j;
 const f=selected?.f;
 const cash=(amount:number)=>formatNativeCurrency(amount,f?.currency);
 async function deleteLine(kind:'day'|'expense',id:number|string){
  if(!j||!await requestAppConfirm({title:kind==='day'?'Remove work log?':'Remove job expense?',message:'This record will be removed from the project.',confirmLabel:'Remove',tone:'warning'}))return;
  const live=useBudgetStore.getState().partTimeJobs.find(x=>x.id===j.id);if(!live)return;
  const update=kind==='day'?{daysWorked:(live.daysWorked??live.logs??[]).filter((_,i)=>i!==id)}:{expenses:(live.expenses??[]).filter(e=>e.id!==id)};
  useBudgetStore.getState().saveJob('partTime',{...live,...update});
 }
 const payment=j?.payments?.find(payment=>payment.id===remove);
 const { accounts, storageAssets } = useBudgetStore(useShallow(s=>({accounts:s.accounts,storageAssets:s.storageAssets})));
 const destination = resolveProjectPaymentDestination(payment?.settlementAccount||payment?.account,payment?.currency||j?.currency||'USD',accounts,storageAssets);
 const canReverse = destination.kind === 'asset' || destination.kind === 'bank';
 const affected: AffectedRecordOption[] = remove==='job'?
  [{id:'project',label:'Project record',required:true,defaultChecked:true},...((j?.payments?.length||j?.forecastEntryId)?[{id:'linked',label:'Remove linked Cash Flow entries',defaultChecked:false}]:[])]:
  [{id:'payment',label:'Project payment',required:true,defaultChecked:true},...(payment?.entryId?[{id:'linked',label:'Adjust the actuals on the linked Cash Flow entry',defaultChecked:true}]:[]),
   ...(canReverse?[{id:'storage',label:'Reverse the movement in '+destination.label,defaultChecked:true}]:[])];

 return <div className="cal-spread"><div className="cal-stack">
  <Sheet kicker="WORK AND RECEIVABLES" title="Project schedule" actions={<Action icon={Briefcase} primary onClick={()=>actions.edit()}>New project</Action>}>
   <div className="cal-filter-grid"><label>Status<select value={status} onChange={e=>setStatus(e.target.value)}><option value="">All statuses</option>{['active','invoiced','partial','paid'].map(s=><option key={s}>{s}</option>)}</select></label>
   <label>Currency<select value={currency} onChange={e=>setCurrency(e.target.value)}><option value="">All currencies</option>{Array.from(new Set(jobs.map(j=>calculateJobFinancials(j,rates).currency))).map(c=><option key={c}>{c}</option>)}</select></label>
   <label>Sort<select value={sort} onChange={e=>setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option></select></label></div>
   <div className="cal-ledger-totals" aria-label="Project totals">
    <span>Received <strong data-finance-tone={projects.some(({f})=>f.totalPaidEgp>0)?'in':undefined}>{money(projects.reduce((sum,{f})=>sum+f.totalPaidEgp,0))}</strong></span>
    <span>Invoiced and unpaid <strong data-finance-tone={pendingEgp>0||currencies.size>0?'warn':undefined}>{money(pendingEgp)}</strong>{currencies.size>0&&<> ({Array.from(currencies,([c,n])=>formatNativeCurrency(n,c)).join(' · ')})</>}</span>
    <span>Active <strong>{activeCount}</strong></span><span>Settled <strong>{settledCount}</strong></span>
    <span>Reimbursable expenses <strong>{money(reimbursable)}</strong></span>
   </div>
   {missingFx&&<p className="cal-note">Some currencies have no reliable EGP valuation. Native amounts remain visible.</p>}
   {!list.length&&<Empty>No projects in this view.</Empty>}
   {list.map(({j,f})=><Item key={j.id} label={j.title} sub={`${j.client||'Project'} · ${f.computedStatus}${j.forecastDueDate?' · '+shortDate(j.forecastDueDate):''}`} amount={formatNativeCurrency(f.remainingBalance,f.currency)} onClick={()=>setKey(j.id)}/>)}
  </Sheet>
 </div><aside className="cal-stack cal-inspector">
  <Sheet kicker="PROJECT DETAILS" title={j?.title??'Select a project'}>{j&&f?<>
   <Item label="Invoiced amount" amount={cash(f.totalInvoice)}/><Item label="Received" amount={cash(f.totalPaid)} tone={amountTone(f.totalPaid,'in')}/><Item label="Receivable" amount={cash(f.remainingBalance)} tone={f.remainingBalance>0?'warn':undefined}/>
   <Item label="Forecast date" amount={j.forecastDueDate?shortDate(j.forecastDueDate):'Not scheduled'}/>
   {f.fxRateMissing&&<p className="cal-note">No reliable EGP conversion for {f.currency}.</p>}
   <div className="cal-actions cal-action-footer"><Action onClick={()=>actions.edit(j)}>Edit project</Action><Action onClick={()=>actions.log(j.id)}>Log work</Action><Action onClick={()=>actions.expense(j.id)}>Log expense</Action><Action primary onClick={()=>actions.payment(j.id)}>Record payment</Action><Action onClick={()=>actions.forecast(j.id)}>Schedule income</Action></div>
   <details className="cal-details"><summary>Work, expenses and payments</summary>
   {(j.daysWorked??j.logs??[]).map((d,i)=><div className="cal-transfer-line" key={d.id??i}><Item label={'Work · '+shortDate(d.date)} sub={d.note} amount={d.hours?d.hours+' h':(d.units??1)+' days'}/><Action onClick={()=>void deleteLine('day',i)}>Remove</Action></div>)}
   {j.expenses?.map(d=><div className="cal-transfer-line" key={d.id}><Item label={d.title??d.description??'Expense'} sub={shortDate(d.date)+(d.isReimbursable?' · reimbursable':'')} amount={formatNativeCurrency(d.amount,d.currency??f.currency)}/><Action onClick={()=>void deleteLine('expense',d.id)}>Remove</Action></div>)}
   {j.payments?.map(d=><div className="cal-transfer-line" key={d.id}><Item label={'Payment · '+shortDate(d.date)} sub={d.paymentNote??d.note} amount={formatNativeCurrency(d.amount,d.currency??f.currency)}/><Action onClick={()=>setRemove(d.id)}>Remove</Action></div>)}
   </details><Action icon={Archive} onClick={()=>setRemove('job')}>Remove project</Action>
  </>:<Empty>Work logs, expenses, payments and planned income appear here.</Empty>}</Sheet>
 </aside>
 {remove&&j&&<AffectedRecordsModal isOpen mode="delete" title={remove==='job'?'Remove project':'Remove project payment'} itemDescription={j.title} subtitle={payment && destination.kind==='unresolved' ? 'The original destination can’t be identified. Removing this payment won’t change a bank balance or holding.' : undefined} options={affected} onClose={()=>setRemove(null)} onConfirm={ids=>{const store=useBudgetStore.getState();if(remove==='job')store.deleteJob('partTime',j.id,{deleteCashEntries:ids.includes('linked')});else store.deleteJobPayment('partTime',j.id,remove,{syncCashflow:ids.includes('linked'),deleteCashEntry:false,revertStorage:ids.includes('storage')});setRemove(null);}}/>}
 </div>;
}

export function CalendarShortfalls({model,onEntry,onLoan,forecastMonths=12}: {model:CalendarMoney;forecastMonths?:number;onEntry:(entry:CashEntry,presetActual?:number)=>void;onLoan:()=>void}) {
 const [selected,setSelected]=useState(0);
 const {actuals,entries,deleted}=useBudgetStore(useShallow(s=>({actuals:s.entryActuals,entries:s.entries,deleted:s.deletedForecasts})));
 const [payment,setPayment]=useState<{entry:CashEntry;remaining:number}|null>(null);
 const raw=getForecastCandidateEntries([...entries,...model.salaryEntries],model.installmentEntries,model.creditDueEntries,deleted);
 const summary=getDeficitSummary(model.allCandidateEntries,raw,model.totalCash,actuals);
 const overdue=payment&&!summary.overdueItems.some(item=>item.entry.id===payment.entry.id)
  ?[...summary.overdueItems,{...payment,daysOverdue:DateUtils.daysBetween(payment.entry.date,model.today)}]:summary.overdueItems;
 const period=summary.deficitPeriods[selected];
 return <div className="cal-spread"><div className="cal-stack"><Sheet kicker="FORECAST RISK" title="Balance shortfalls" actions={<Action onClick={onLoan}>Bridge with loan</Action>}>
   {!summary.deficitPeriods.length&&<Empty>No projected cash shortfalls in this horizon.</Empty>}
   {summary.deficitPeriods.map((p,i)=><Item key={p.startDate+i} label={shortDate(p.startDate)} sub={'Starts at '+money(p.startAmount)+' · '+(p.isResolved?'Recovers '+shortDate(p.resolvedDate??''):'No recovery in forecast')+' · Lowest'} amount={money(p.lowestBalance)} tone="out" onClick={()=>setSelected(i)}/>)}
 </Sheet><Sheet kicker="CARRIED INTO FORECAST" title="Overdue entries">
   {!overdue.length&&<Empty>No overdue items in this horizon.</Empty>}
   {overdue.map(({entry,remaining,daysOverdue})=><div key={entry.id} className="cal-overdue-entry">
    <div className="cal-transfer-line"><Item label={entry.category} sub={`${shortDate(entry.date)} · ${daysOverdue} days overdue`} amount={money(remaining)} tone="warn" onClick={()=>onEntry(entry)}/>
    {supportsInlinePayment(entry)&&<Action onClick={()=>setPayment({entry,remaining})}>Mark paid</Action>}
    {entry.type==='income'&&(!entry.currency||entry.currency==='EGP')&&!entry.conversionType&&!entry.locked&&
     <Action onClick={()=>onEntry(entry,entry.amount)}>Mark received</Action>}</div>
    {payment?.entry.id===entry.id&&<InlinePayment key={entry.id} entry={payment.entry} initialAmount={payment.remaining} forecastMonths={forecastMonths} onClose={()=>setPayment(null)}/>}
   </div>)}
 </Sheet></div><aside className="cal-inspector"><Sheet kicker="RECOVERY DETAILS" title={period?shortDate(period.startDate):'No shortfall selected'}>
   {!period?<Empty>The forecast steps behind a shortfall will appear here.</Empty>:<><Fact label="First negative balance" tone="out">{money(period.startAmount)}<small>{shortDate(period.startDate)} · {period.initialTrigger}</small></Fact><Fact label="Lowest balance" tone="out">{money(period.lowestBalance)}<small>{shortDate(period.lowestDate)}</small></Fact>{period.steps.map((s,i)=><Item key={i} label={s.category} sub={<>{shortDate(s.date)}<span className="cal-forecast-risk-note"> · {s.isRecoveryStep?'Recovery':'Shortfall'}</span></>} forecastRisk={s.isRecoveryStep?'recovery':'shortfall'} amount={money(s.balance)} tone={amountTone(s.balance)} onClick={s.entry?()=>onEntry(s.entry!):undefined}/>)}</>}
 </Sheet></aside></div>;
}
