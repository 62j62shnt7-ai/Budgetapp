import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowRight, ArrowUpRight, CheckCircle2, CreditCard, FlaskConical, Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { useForecastCandidates } from '../../hooks/useForecastCandidates';
import { DateUtils } from '../../engine/dateUtils';
import { calculateForecastRunningBalances, getEntryActualAmount, getLowestProjectedBalance, simulateSpend } from '../../engine/forecast';
import { computeAssetEgpValue, computeTotalStorageValue } from '../../engine/currency';
import { getCreditDueFundingAlerts } from '../../engine/creditDueAlerts';
import { computeFinancialHealthScore, generateSmartInsights } from '../../engine/healthScore';
import { isCreditCardExpense } from '../../engine/creditCards';
import type { CashEntry, CreditDueFundingAlert } from '../../types';
import { ForecastChart } from '../Forecast/ForecastChart';
import { foreignCurrencyOf } from './CalendarMoneyPages';
import { DailyToday, DailyRecent } from './DailyToday';
import { cardFundingPresentation } from './cardFundingPresentation';
import { Action, Empty, Fact, Item, Sheet, amountTone, money, shortDate, whole } from './CalendarPrimitives';

export function useCalendarMoney(months = 12) {
 const {accounts, rates, storageAssets, entryActuals} = useBudgetStore(useShallow(s=>({accounts:s.accounts,rates:s.rates,storageAssets:s.storageAssets,entryActuals:s.entryActuals})));
 const model = useForecastCandidates(months);
 const today = DateUtils.todayString();
 const rows=useMemo(()=>model.allCandidateEntries.filter(e=>e.date>=today).sort((a,b)=>a.date.localeCompare(b.date)||(a.type===b.type?0:a.type==='income'?-1:1)),[model.allCandidateEntries,today]);
 const cashRows=useMemo(()=>model.allCandidateEntries.filter(e=>e.date&&!isCreditCardExpense(e)).sort((a,b)=>a.date.localeCompare(b.date)||(a.type===b.type?0:a.type==='income'?-1:1)),[model.allCandidateEntries]);
 const low=getLowestProjectedBalance(model.allCandidateEntries,model.totalCash);
 const funding=useMemo(()=>getCreditDueFundingAlerts({today,accounts,entryActuals,creditDueEntries:model.creditDueEntries,candidateEntries:model.allCandidateEntries}),[today,accounts,entryActuals,model.creditDueEntries,model.allCandidateEntries]);
 const current=DateUtils.currentYearMonth();
 const next=DateUtils.addMonths(current,1);
 const cardGroups=['cib','hsbc'].map(key=>{
  const cycles=model.creditDueEntries.filter(e=>e.id.startsWith(`credit-settlement-${key}-`)).sort((a,b)=>a.date.localeCompare(b.date));
  const visible=cycles.filter(e=>[current,next].includes(e.id.slice(-7)));
  const active=visible.find(e=>getEntryActualAmount(e,entryActuals)<e.amount);
  return {key,label:key.toUpperCase(),active,remaining:active?Math.max(0,active.amount-getEntryActualAmount(active,entryActuals)):0,cycles};
 });
 const finalMonth=DateUtils.addMonths(current,months-1);
 const [year,month]=DateUtils.parseYearMonth(finalMonth);
 const horizonEnd=DateUtils.formatDate(year,month,DateUtils.getLastDayOfMonth(year,month));
 const balanceAfter=useMemo(()=>calculateForecastRunningBalances(cashRows,model.totalCash),[cashRows,model.totalCash]);
 const forecastRisk=useMemo(()=>{
  const risk=new Map<string,'shortfall'|'recovery'>();
  let before=Math.round(model.totalCash*100)/100;
  for(const entry of cashRows){
   const after=balanceAfter.get(entry.id)??before;
   if(entry.amount>0){
    if(after<0)risk.set(entry.id,'shortfall');
    else if(before<0)risk.set(entry.id,'recovery');
   }
   before=after;
  }
  return risk;
 },[cashRows,balanceAfter,model.totalCash]);
 return {...model,horizonEnd,rows,cashRows,low,funding,cardGroups,today,storageTotal:computeTotalStorageValue(storageAssets,rates),balanceAfter,forecastRisk};
}
export type CalendarMoney = ReturnType<typeof useCalendarMoney>;

type Scenario={date:string;amount:number};
type EntryAction=(entry:CashEntry)=>void;
export function CalendarRunway({model,months,setMonths,onEntry,onAdd,onCards,onTransfer,onImport,onAccounts,onAssets,onRisk,onPlan,onCategory,onActivity,onActivityList,editor}: {
 model:CalendarMoney;months:number;setMonths:(m:number)=>void;onEntry:EntryAction;onAdd:()=>void;onCards:()=>void;onTransfer:(alert:CreditDueFundingAlert)=>void;onImport:()=>void;onAccounts:()=>void;onAssets:(id?:string)=>void;onRisk:()=>void;onPlan:()=>void;onCategory:(label:string)=>void;onActivity:EntryAction;onActivityList:()=>void;editor?:ReactNode;
}) {
 const [date,setDate]=useState(model.today),[amount,setAmount]=useState(''),[limit,setLimit]=useState(12);
 const [card,setCard]=useState('');
 const statement=model.creditDueEntries.find(e=>e.id===card);
 const inspect=(e:CashEntry)=>{
  if(!e.id.startsWith('credit-settlement-')){onEntry(e);return;}
  setCard(e.id);
  if(window.innerWidth<=850)requestAnimationFrame(()=>document.getElementById('runway-payment-details')?.scrollIntoView({block:'start'}));
 };
 const [scenario,setScenario]=useState<Scenario>();
 const sim=scenario?simulateSpend(model.allCandidateEntries,model.totalCash,scenario.date,scenario.amount):null;
 const [mode,setMode]=useState<'entries'|'monthly'>('entries');
 const changeHorizon=(m:number)=>{setMonths(m);setScenario(undefined);setDate(model.today);};
 const end=model.forecast.at(-1)?.balance??model.totalCash;
 const {assets,rates}=useBudgetStore(useShallow(s=>({assets:s.storageAssets,rates:s.rates})));
 const shortfall=model.deficitPeriods[0];
 const gap=shortfall?Math.max(0,-shortfall.lowestBalance):0;
 const timing=shortfall&&model.rows.find(e=>e.date>=shortfall.startDate&&e.date<=shortfall.lowestDate&&e.type==='expense'&&e.amount>0&&
  !e.loanId&&!e.isCreditSettlement&&!e.locked&&!isCreditCardExpense(e)&&!e.id.startsWith('installment-')&&
  !/installment|credit due|loan repayment|bill/i.test(e.category)&&(!('priority' in e)||e.priority!=='high'));
 const reserves=gap>0?(['fx','gold'] as const).flatMap(kind=>{
  const rows=assets.flatMap(asset=>{
   const unit=kind==='fx'?foreignCurrencyOf(asset):/^(g|gram|grams)$/i.test(asset.unit??'')&&/gold/i.test(asset.category??'')?'g':null;
   const value=computeAssetEgpValue(asset,rates);
   return unit&&asset.quantity>0&&value>0?[{asset,unit,value,rate:value/asset.quantity}]:[];
  }).sort((a,b)=>b.value-a.value);
  const record=rows[0];
  if(!record)return [];
  const amount=Math.ceil(gap/record.rate*100)/100;
  return [{...record,kind,amount,available:Math.min(amount,record.asset.quantity)}];
 }):[];

 return <>
 <DailyToday model={model} onEntry={onEntry} onExpense={onAdd} onPlan={onPlan} onAccounts={onAccounts} onCards={onCards} onData={onImport}/>
 {shortfall&&gap>0&&<Sheet className="cal-shortfall-action-center" kicker="FORECAST SHORTFALL" title={'Shortfall starts '+shortDate(shortfall.startDate)}>
  <p className="cal-note">First negative balance {money(shortfall.startAmount)}. Lowest in this period {money(shortfall.lowestBalance)} on {shortDate(shortfall.lowestDate)}. {shortfall.resolvedDate?'Projected recovery '+shortDate(shortfall.resolvedDate)+'.':'No recovery within this horizon.'} Reviewing an option makes no changes.</p>
  <div className="cal-stack" aria-label="Options for this cash shortfall" role="group">
   {reserves.map(r=><Item key={r.kind} label={(r.kind==='gold'?'Review gold reserve':'Review foreign currency')+' · '+r.asset.name}
    sub={`About ${r.amount.toLocaleString('en') } ${r.unit} at ${money(r.rate)} per ${r.unit}`+(r.available<r.amount?`; holding covers about ${money(r.available*r.rate)}`:'')}
    amount={money(Math.min(r.value,gap))} onClick={()=>onAssets(r.asset.id)}/>)}
   {timing&&<Item label={'Review timing: '+timing.category} sub={'Due '+shortDate(timing.date)+' · check before postponing'} amount={money(timing.amount)} onClick={()=>onEntry(timing)}/>}
   <Item label="Review shortfall and bridge options" sub={shortfall.resolvedDate?'Projected recovery '+shortDate(shortfall.resolvedDate):'No forecast recovery'} amount={money(gap)} tone="out" onClick={onRisk}/>
  </div>
 </Sheet>}
 <div id="daily-cash-outlook" className="daily-outlook">
  <div className="daily-outlook-heading"><p className="cal-kicker daily-chart-kicker">CASH OUTLOOK</p></div>
   <Sheet className="daily-cash-forecast" kicker="PROJECTED CASH" title="Cash forecast">
    <div className="daily-forecast-controls">
      <div className="cal-segments" role="group" aria-label="Forecast view">
        <button type="button" aria-pressed={mode==='entries'} onClick={()=>setMode('entries')}>Entry points</button>
        <button type="button" aria-pressed={mode==='monthly'} onClick={()=>setMode('monthly')}>Monthly</button>
      </div>
      <label className="cal-range">Horizon <select value={months} onChange={e=>changeHorizon(Number(e.target.value))}>
        {Array.from({length:36},(_,i)=>i+1).map(m=><option key={m} value={m}>{m} {m===1?'month':'months'}</option>)}
      </select></label>
    </div>
    <div className="daily-forecast-kpis" aria-label="Cash forecast summary">
      <Fact label="Starting cash"><span id="fLineStartCash" data-finance-tone={model.totalCash<0?'out':undefined}>{money(model.totalCash)}</span><small>Today</small></Fact>
      <Fact label="Ending cash"><span id="fLineEndCash" className={end<0?'daily-forecast-negative':''}>{money(end)}</span><small>{shortDate(model.horizonEnd)}</small></Fact>
      <Fact label="Lowest balance"><span id="fLineLowestPoint" className={model.low.balance<0?'daily-forecast-negative':''}>{money(model.low.balance)}</span><small>{model.low.date?shortDate(model.low.date):'Today'}</small></Fact>
      <Fact label="Room to spend"><span data-finance-tone={amountTone(model.low.balance)}>{money(model.low.balance)}</span><small>{model.low.balance<0?'Starts '+(model.low.shortfallDate?shortDate(model.low.shortfallDate):'today'):'Based on the lowest balance'}</small></Fact>
      <Fact label="Upcoming entries"><span id="fLineEntryCount">{model.rows.length} Entries</span><small data-finance-tone={amountTone(end-model.totalCash)}>{end>=model.totalCash?'+':''}{money(end-model.totalCash)} net change</small></Fact>
    </div>
    <ForecastChart key={mode+'-'+months} variant="daily" entries={model.cashRows} totalCash={model.totalCash} rangeMonths={months}
      mode={mode} simDate={scenario?.date} simAmount={scenario?.amount} onSelectDate={d=>{if(!scenario)setDate(d<model.today?model.today:d);}}/>
    <p className="cal-note daily-forecast-explainer">{mode==='entries'?'Points are spaced by entry, not by day.':'Each point shows the month-end balance.'}{model.cashRows.some(e=>e.date<model.today)&&' Includes overdue cash movements.'}</p>
    <details className="cal-details daily-forecast-simulation">
      <summary>Test a purchase</summary>
      <form className="cal-form" onSubmit={e=>{e.preventDefault();if(Number(amount)>0&&date>=model.today&&date<=model.horizonEnd)setScenario({date,amount:Number(amount)});}}>
        <label>Amount (EGP)<input id="forecastSimAmount" required min=".01" step=".01" type="number" value={amount} onChange={e=>{setAmount(e.target.value);setScenario(undefined);}}/></label>
        <label>Date<input type="date" value={date} min={model.today} max={model.horizonEnd} required onChange={e=>{setDate(e.target.value);setScenario(undefined);}} /></label>
        <button type="submit" className="cal-button"><FlaskConical size={15}/>Run simulation</button>
      </form>
      {sim&&<p role="status" id="forecastSimVerdict" className={sim.lowestBalance<0?'daily-forecast-negative':'cal-in'}>{sim.lowestBalance<0?'Shortfall starts '+(model.totalCash<0?'today':sim.triggerDate?shortDate(sim.triggerDate):'today')+'. ':'Forecast does not turn negative. '}Lowest balance {money(sim.lowestBalance)} on {sim.lowestDate?shortDate(sim.lowestDate):'the starting day'}.</p>}
      {scenario&&<Action onClick={()=>setScenario(undefined)}>Clear simulation</Action>}
      <p className="cal-note">The test does not add an entry or change your balance.</p>
    </details>
   </Sheet>
 </div>
 <DailyRecent model={model} onActivity={onActivity} onActivityList={onActivityList}/>
 <div className="cal-spread">
  <div className="cal-stack">
   <Sheet kicker="UPCOMING" title="Upcoming schedule" actions={<Action icon={Plus} onClick={onAdd}>New entry</Action>}>
     {!model.rows.length&&<><Empty>No active entries in this horizon. Add an income, expense or installment to get a projection.</Empty>
     {model.totalCash===0&&<Action onClick={onImport}>Import a backup</Action>}</>}
     <ol className="cal-timeline">{model.rows.slice(0,limit).map(e=><li key={e.id} data-forecast-risk={model.forecastRisk.get(e.id)}><time dateTime={e.date}>{shortDate(e.date)}</time><i className={e.type==='income'?'credit':e.isCreditSettlement?'statement':''}/><Item label={e.category} sub={<>{isCreditCardExpense(e)?'Card swipe · excluded from cash until settlement':e.account}{model.forecastRisk.has(e.id)&&<span className="cal-forecast-risk-note"> · {model.forecastRisk.get(e.id)==='recovery'?'Recovery':'Shortfall'}</span>}</>} amount={`${e.type==='income'?'+':'−'}${money(e.amount)}`} tone={e.type==='income'?'in':'out'} onClick={()=>inspect(e)}/></li>)}</ol>
     {model.rows.length>limit&&<Action onClick={()=>setLimit(v=>v+24)}>Show more dates</Action>}
   </Sheet>
   <CalendarHealth model={model} onCategory={onCategory} onAccounts={onAccounts} onAssets={onAssets}/>
  </div>
  <aside className="cal-stack cal-inspector" aria-label="Runway inspector">
   {editor}
   {statement&&<div id="runway-payment-details"><StatementDetail entry={statement} alert={model.funding.find(f=>f.entryId===statement.id)} onEntry={onEntry} onTransfer={onTransfer}/></div>}
   <Sheet kicker="NEXT DECISION" title="Check card funding" actions={<Action icon={CreditCard} onClick={onCards}>All cards</Action>}>
    {model.cardGroups.map(c=><Item key={c.key} label={c.label+' card'} sub={c.active?`Due ${shortDate(c.active.date)}`:'No due in the current or next cycle'} amount={<span id={c.key+'CreditDue'}>{whole(c.remaining)}</span>} onClick={c.active?()=>inspect(c.active!):onCards}/>)}
    <p className="cal-note">Card bills use the paying account, not your total cash.</p>
   </Sheet>

  </aside>
 </div>
 </>;
}
function CalendarHealth({model,onCategory,onAccounts,onAssets}:{model:CalendarMoney;onCategory:(label:string)=>void;onAccounts:()=>void;onAssets:()=>void}) {
 const history=useBudgetStore(useShallow(s=>({entries:s.entries,archivedEntries:s.archivedEntries,entryActuals:s.entryActuals,entryActualDates:s.entryActualDates,creditSettlementOverrides:s.creditSettlementOverrides})));
 const overview={entries:model.allCandidateEntries,forecast:model.forecast,deficitPeriods:model.deficitPeriods,actualCashNow:model.totalCash,storageTotal:model.storageTotal};
 const health=computeFinancialHealthScore({...overview,historyEntries:[...history.entries,...model.installmentEntries,...model.creditDueEntries],archivedEntries:history.archivedEntries,entryActuals:history.entryActuals,entryActualDates:history.entryActualDates,creditSettlementOverrides:history.creditSettlementOverrides});
 const insights=generateSmartInsights(overview);
 const {assets,rates}=useBudgetStore(useShallow(s=>({assets:s.storageAssets,rates:s.rates})));
 const allocations={gold:0,foreign:0,other:0};
 for(const a of assets){
  const key=/gold|metal/i.test(a.category??'')||a.rateSource?.startsWith('gold:')?'gold':foreignCurrencyOf(a)?'foreign':'other';
  allocations[key]+=computeAssetEgpValue(a,rates);
 }
 const categories=new Map<string,number>();
 for(const e of model.cashRows)if(e.type==='expense'&&e.conversionType!=='fx-sale'&&e.date>=model.today)
  categories.set(e.category,(categories.get(e.category)??0)+e.amount);

 return <Sheet kicker="BUDGET HEALTH" title="What the forecast is telling you">
   <Item label="Financial health score" sub={health.summaryNote} amount={health.score+' / 100'}/>
   <details className="cal-details"><summary>Score breakdown and insights</summary>
    {[['Shortfall safety',health.deficitScore],['Cash runway',health.runwayScore],['Budget adherence',health.budgetScore],['Savings',health.savingsScore]].map(([label,value])=><Item key={label} label={label} amount={value+' / 25'}/>)}
    {insights.map(insight=><Item key={insight.id} label={insight.title} sub={insight.message} />)}
   </details>
   <details className="cal-details"><summary>Asset allocation</summary>
    <Item label="Cash and bank" amount={money(model.totalCash)} onClick={onAccounts}/>
    {([['Foreign currency',allocations.foreign],['Gold and metals',allocations.gold],['Other holdings',allocations.other]] as const).map(([label,value])=>
     value!==0&&<Item key={label} label={label} amount={money(value)} onClick={onAssets}/>)}
   </details>
   {categories.size>0&&<details className="cal-details"><summary>Category expense breakdown</summary>
    {[...categories].sort((a,b)=>b[1]-a[1]).map(([label,value])=><Item key={label} label={label} amount={money(value)} onClick={()=>onCategory(label)}/>)}
   </details>}
 </Sheet>;
}
function StatementDetail({entry,alert,onEntry,onTransfer}: {entry?:CashEntry;alert?:CreditDueFundingAlert;onEntry:EntryAction;onTransfer:(alert:CreditDueFundingAlert)=>void}) {
 const actuals=useBudgetStore(s=>s.entryActuals);
 const funding=alert?cardFundingPresentation(alert):undefined;
 return <Sheet kicker="PAYMENT DETAILS" title={entry?.category??'No statement selected'}>
    {!entry?<Empty>Details appear when a card has a due cycle.</Empty>:<>
    <Item label="Statement due" amount={money(entry.amount)} />
    <Item label="Paid so far" amount={money(getEntryActualAmount(entry,actuals))} tone={amountTone(getEntryActualAmount(entry,actuals),'in')} />
    <Item label="Remaining" sub={funding?.label} tone={funding?.tone} amount={money(Math.max(0,entry.amount-getEntryActualAmount(entry,actuals)))} />
    <Item label="Pay from" amount={alert?.accountName??entry.account}/>
    {alert&&<><Item label="Cash in paying account" amount={money(alert.accountBalance)}/>
    <Item label="Projected balance at due date" amount={money(alert.projectedAccountBalance??alert.accountBalance)}/>
    {alert.shortfall>0&&<Item label="Funding shortfall" sub={funding?.due} amount={money(alert.shortfall)} tone={funding?.tone}/>}</>}
    <div className="cal-actions cal-action-footer">
      <Action primary icon={ArrowDownLeft} onClick={()=>onEntry(entry)}>Open settlement</Action>
      {alert?.suggestedSourceAccount&&alert.shortfall>0&&(alert.canBeCoveredByTransfer||(alert.maxTransferableAmount??0)>0)&&<Action icon={ArrowUpRight} onClick={()=>onTransfer(alert)}>Review transfer</Action>}
    </div></>}
  </Sheet>;
}
export function CalendarCards({model,onEntry,onTransfer,primaryCard}: {model:CalendarMoney;onEntry:EntryAction;onTransfer:(alert:CreditDueFundingAlert)=>void;primaryCard?:string}) {
 const [selected,setSelected]=useState('');
 const pending=useBudgetStore(s=>s.pendingNavigation);
 const clear=useBudgetStore(s=>s.clearPendingNavigation);
 useEffect(()=>{
  if(pending?.tab!=='cards')return;
  const handle=requestAnimationFrame(()=>{setSelected(pending.filters?.highlightId??'');clear();});
  return ()=>cancelAnimationFrame(handle);
 },[pending,clear]);
 const listed=model.cardGroups.flatMap(c=>c.cycles);
 const entry=listed.find(e=>e.id===selected)??model.cardGroups.find(c=>c.active)?.active??listed.at(-1);
 const alertsByEntry=new Map(model.funding.map(a=>[a.entryId,a]));
 const alert=entry?alertsByEntry.get(entry.id):undefined;
 const describe=(e:CashEntry)=>{const a=alertsByEntry.get(e.id);return a?cardFundingPresentation(a):undefined;};
 const actuals=useBudgetStore(s=>s.entryActuals);
 const remaining=(e:CashEntry)=>Math.max(0,e.amount-getEntryActualAmount(e,actuals));
 const currentMonth=DateUtils.currentYearMonth(),nextMonth=DateUtils.addMonths(currentMonth,1);
 function select(id:string){
  setSelected(id);
  if(window.innerWidth<=850)requestAnimationFrame(()=>document.getElementById('card-payment-details')?.scrollIntoView({block:'start'}));
 }
 function row(e:CashEntry){
  const due=remaining(e);
  const funding=describe(e);
  return <Item key={e.id} label={shortDate(e.date)} sub={due>0&&funding?<>{funding.due} · <span data-finance-tone={funding.tone}>{funding.label}</span></>:due>0?'Statement remaining':'Settled'} amount={money(due)} tone={due>0?funding?.tone:undefined} onClick={()=>select(e.id)}/>;
 }
 const gaps=model.funding.filter(a=>a.remainingDue>0&&a.shortfall>0);
 const queue=<Sheet className={gaps.length?'':'daily-card-queue-clear'} kicker="PAYING ACCOUNTS" title="Funding queue">
   {gaps.length>0?<p className="cal-note">Open a bill to review its paying account and any available transfer.</p>
    :<p className="daily-card-clear"><CheckCircle2 size={16} aria-hidden="true"/>No card funding gaps detected.</p>}
   {gaps.map(a=>{const funding=cardFundingPresentation(a);return <Item key={a.entryId} label={a.cardName+' · '+shortDate(a.settlementDate)} sub={<>{a.accountName} · {funding.due} · <span data-finance-tone={funding.tone}>{funding.label}</span></>} amount={money(a.shortfall)+' short'} tone={funding.tone} onClick={()=>select(a.entryId)}/>;})}
 </Sheet>;
 return <div className="cal-spread">
  <div className="cal-stack">{gaps.length>0&&queue}{model.cardGroups.map(card=>{
    const now=card.cycles.filter(e=>remaining(e)>0), settled=card.cycles.filter(e=>remaining(e)<=0).reverse();
    const nextDue=now[0];
    const funding=nextDue?describe(nextDue):undefined;
    const account=nextDue?alertsByEntry.get(nextDue.id)?.accountName:undefined;
    return <section className="cal-sheet daily-credit-panel" key={card.key} data-card={card.key} aria-label={card.label+' statement cycles'}>
     <header className="daily-credit-face">
      <div className="daily-credit-id">
       <span className="daily-credit-icon"><CreditCard size={19} aria-hidden="true"/></span>
       <div><p className="cal-kicker">{primaryCard===card.key?'PRIMARY CARD':'CREDIT CARD'}</p><h2>{card.label} Credit Card</h2></div>
      </div>
      <div className="daily-credit-main">
       <span>{nextDue?'Next unpaid statement':'No payment due'}</span>
       <strong>{money(nextDue?remaining(nextDue):0)}</strong>
      </div>
      {nextDue&&<div className="daily-credit-status">
       <span>{shortDate(nextDue.date)}{funding&&<> · {funding.due}</>}</span>
       {funding&&<span className="daily-credit-pill" data-finance-tone={funding.tone}>{funding.label}</span>}
      </div>}
      {account&&<span className="daily-credit-account">Paying account: {account}</span>}
      {nextDue&&<button type="button" className="cal-button daily-credit-link" aria-label={'View '+card.label+' payment details'} onClick={()=>select(nextDue.id)}>View payment <ArrowRight size={15} aria-hidden="true"/></button>}
     </header>
     <div className="daily-credit-cycles" aria-label={card.label+' current and next statement'}>
      {([['Current cycle',currentMonth],['Next cycle',nextMonth]] as const).map(([label,month])=>{
       const cycle=card.cycles.find(e=>e.id.endsWith(month));
       return <div key={month}><span>{label}</span><strong data-finance-tone={cycle&&remaining(cycle)>0?describe(cycle)?.tone:undefined}>{money(cycle?remaining(cycle):0)}</strong></div>;
      })}
     </div>
     {now.length>1&&<div className="daily-credit-statements">{now.slice(1).map(row)}</div>}
     {settled.length>0&&<details className="cal-details"><summary>Settled statements ({settled.length})</summary>{settled.map(row)}</details>}
    </section>;
  })}{!gaps.length&&queue}</div>
  <aside className="cal-stack cal-inspector" id="card-payment-details"><StatementDetail entry={entry} alert={alert} onEntry={onEntry} onTransfer={onTransfer}/></aside>
 </div>;
}
