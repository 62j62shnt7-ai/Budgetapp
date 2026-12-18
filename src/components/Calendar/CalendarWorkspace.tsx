import { DRIVE_AVAILABLE } from '../../utils/buildMode';
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Activity, ArrowDownLeft, ArrowLeftRight, Briefcase, CalendarDays, CircleAlert, Cloud, CloudOff, Coins, CreditCard, Database, History, Landmark, Moon, Plus, RefreshCw, Search, Settings, Undo2, Redo2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import type { CashEntry, CreditDueFundingAlert, Installment, ViewTab } from '../../types';
import type { WorkspacePreferences } from '../Layout/workspacePreferences';
import { requestAppConfirm } from '../Common/UndoToast';
import { confirmStorageWrites, getPersistenceError, onPersistenceChange } from '../../utils/storageAdapter';
import { getSyncStatusPresentation } from '../../utils/syncPresentation';
import { reloadWorkspace } from '../../utils/appRefresh';
import { useAppUpdateStatus } from '../../hooks/useAppUpdateStatus';
import { Action, Item, Sheet, shortDate } from './CalendarPrimitives';
import { CalendarRunway, CalendarCards, useCalendarMoney } from './CalendarRunway';
import { CalendarLedger } from './CalendarLedger';
import { CalendarAccounts, CalendarAssets, CalendarRates } from './CalendarMoneyPages';
import { CalendarJobs, CalendarPlan, CalendarShortfalls, type JobCommands } from './CalendarPlanning';

const primary = [{id:'dashboard', name:'Today', icon:CalendarDays}, {id:'history',name:'Activity',icon:History}, {id:'cards',name:'Cards',icon:CreditCard},{id:'accounts',name:'Accounts',icon:Landmark}] as const;
const more = [{id:'cashflow',name:'Plan',icon:Activity}, {id:'storage',name:'Assets',icon:Coins}, {id:'jobs',name:'Projects',icon:Briefcase}, {id:'deficits',name:'Shortfalls',icon:CircleAlert}, {id:'rates',name:'Rates',icon:ArrowLeftRight}, {id:'tools',name:'Workspace',icon:Settings}] as const;
const heads: Record<ViewTab,string> = {
 dashboard:'Today', cashflow:'Cash flow plan', history:'Activity', cards:'Card cycles',
 accounts:'Accounts', storage:'Assets', jobs:'Projects', deficits:'Shortfalls', rates:'Rates', tools:'Workspace',
};
type Props={
 preferences:WorkspacePreferences;editor?:ReactNode;onDiscardEditor:()=>void;onEntry:(entry:CashEntry,presetActual?:number)=>void;
 onNew:(type:'expense'|'income')=>void;onTransfer:(from?:string,to?:string,amount?:number,reason?:string)=>void;
 onInstallment:(inst?:Installment)=>void;onLoan:()=>void;onAsset:()=>void;onRate:(kind:'currency'|'gold')=>void;
 onData:()=>void;onSetup:()=>void;onDrive:()=>void;onSearch:()=>void;jobs:JobCommands;
};
export function CalendarWorkspace(props:Props) {
 const {tab,setTab,pending,canUndo,canRedo,undoCount,redoCount,theme,accent,previewError,driveUser,driveAutoSync,
  driveSyncStatus,hasUnsyncedChanges,lastDriveSyncTime}=useBudgetStore(useShallow(s=>({
   tab:s.activeTab,setTab:s.setActiveTab,pending:s.pendingNavigation,canUndo:s.undoStack[0]?.label,canRedo:s.redoStack[0]?.label,
   undoCount:s.undoStack.length,redoCount:s.redoStack.length,theme:s.theme,accent:s.accent,previewError:s.storageRecoveryRequired,
   driveUser:s.driveUser,driveAutoSync:s.driveAutoSync,driveSyncStatus:s.driveSyncStatus,hasUnsyncedChanges:s.hasUnsyncedChanges,lastDriveSyncTime:s.lastDriveSyncTime,
  })));
 const storageFailed=useSyncExternalStore(onPersistenceChange,getPersistenceError);
 const updateStatus=useAppUpdateStatus();

 const [months,setMonths]=useState(12),[plan,setPlan]=useState(false),[menu,setMenu]=useState(false);
 const [historySaving,setHistorySaving]=useState(false);
 const [historyNotice,setHistoryNotice]=useState('');
 const [refreshing,setRefreshing]=useState(false);
 const [refreshError,setRefreshError]=useState('');
 const refreshLock=useRef(false);
 async function refreshApp(){
  if(refreshLock.current)return;
  refreshLock.current=true;
  setRefreshing(true);
  setRefreshError('');
  try{
   if((props.editor || document.querySelector('[data-refresh-draft]')) && !await requestAppConfirm({
    title:'Refresh the app?',message:'An edit form is open. Refreshing will discard its draft, not your saved budget.',
    confirmLabel:'Refresh app',cancelLabel:'Keep editing',
   }))return;
   await confirmStorageWrites();
   await reloadWorkspace();
  }catch{
   setRefreshError('Refresh was stopped because changes could not be saved. Retry saving before refreshing.');
  }finally{
   refreshLock.current=false;
   setRefreshing(false);
  }
 }
 const historyLock=useRef(false);
 async function persistHistory(action:'undo'|'redo'){
  if(historyLock.current)return;
  historyLock.current=true;
  setHistorySaving(true);
  setHistoryNotice('');
  try{
   if(!useBudgetStore.getState()[action]())return;
   await confirmStorageWrites();
   setHistoryNotice(action==='undo'?'Undo saved on this device.':'Redo saved on this device.');
  }catch{setHistoryNotice('This change has not been saved. Keep the page open and use Retry saving.');}
  finally{historyLock.current=false;setHistorySaving(false);}
 }
 const money=useCalendarMoney(tab==='dashboard'?months:36);
 useEffect(()=>{
  if(pending?.tab!=='cashflow')return;
  const handle=requestAnimationFrame(()=>setPlan(false));
  return ()=>cancelAnimationFrame(handle);
 },[pending]);
 const heading=heads[tab];
 const preview=!DRIVE_AVAILABLE;
 const sync=getSyncStatusPresentation({driveUser,driveAutoSync,driveSyncStatus,hasUnsyncedChanges});
 const offline=updateStatus==='Offline';
 const syncLabel=storageFailed?'Not saved on device':preview?'Drive off · local only':offline?'Drive offline':
   !sync.isConnected?'Drive not connected':sync.label==='Synced'&&!lastDriveSyncTime&&driveSyncStatus!=='synced'?'Drive connected':sync.label==='Unsaved'?'Drive changes pending':'Drive '+sync.label.toLowerCase();
 const syncTone=storageFailed?'error':preview||offline||syncLabel==='Drive connected'?'':sync.pillClass;
 const syncHint=preview?'This private preview stores data in this browser.':lastDriveSyncTime&&!Number.isNaN(Date.parse(lastDriveSyncTime))
   ?'Last synced '+new Date(lastDriveSyncTime).toLocaleString():'Open Google Drive settings';
 const syncMark=<><span className="daily-sync-icon" aria-hidden="true">{preview||offline||!sync.isConnected?<CloudOff size={16}/>:<Cloud size={16}/>}</span>{syncLabel}</>;

 async function go(id:ViewTab){
  if(id!==tab&&props.editor){
   const hasAmount=Boolean(document.querySelector<HTMLInputElement>('.cal-inline-entry input[name=amount]')?.value);
   if(hasAmount&&!await requestAppConfirm({title:'Leave this entry?',message:'The expense or income hasn’t been saved.',confirmLabel:'Discard entry',tone:'warning'}))return;
   props.onDiscardEditor();
  }
  setTab(id);setMenu(false);setPlan(false);window.scrollTo(0,0);
 }
 function edit(entry:CashEntry,presetActual?:number){
  const id=entry.parentEntryId??entry.id,s=useBudgetStore.getState();
  const original=[...s.entries,...s.archivedEntries,...money.creditDueEntries,...money.installmentEntries,...money.salaryEntries].find(e=>e.id===id);
  props.onEntry(original??entry,presetActual);
 }
 function transfer(alert:CreditDueFundingAlert){
  props.onTransfer(alert.suggestedSourceAccount?.accountKey,alert.accountKey,alert.maxTransferableAmount||alert.shortfall,`${alert.cardName} due ${alert.settlementDate}`);
 }
 const renderLink=({id,name,icon:Icon}:{id:ViewTab;name:string;icon:typeof Landmark})=><button className="cal-nav-link" type="button" key={id} data-view={id} aria-current={tab===id?'page':undefined} onClick={()=>go(id)}><Icon size={16} aria-hidden="true"/><span className="cal-nav-label">{name}</span></button>;
 function section(){
  switch(tab){
  case 'dashboard':return <CalendarRunway model={money} months={months} setMonths={setMonths} onEntry={edit} onAdd={()=>props.onNew('expense')} onCards={()=>go('cards')} onTransfer={transfer} onImport={props.onData} onAccounts={()=>go('accounts')} onAssets={id=>id?useBudgetStore.getState().navigateTo('storage',{highlightId:id}):void go('storage')} onRisk={()=>go('deficits')} onPlan={()=>go('cashflow')} onCategory={category=>useBudgetStore.getState().navigateTo('cashflow',{category})} onActivityList={()=>go('history')} onActivity={row=>{useBudgetStore.getState().navigateTo('history',{highlightId:row.id});window.scrollTo(0,0);}} editor={props.editor}/>;
  case 'cashflow':return <section className="cal-stack"><div className="cal-segments" role="group" aria-label="Cash flow view"><button type="button" aria-pressed={!plan} onClick={()=>setPlan(false)}>Scheduled ledger</button><button type="button" aria-pressed={plan} onClick={()=>setPlan(true)}>Salary &amp; installments</button></div>
    {plan?<CalendarPlan onInstallment={props.onInstallment}/>:<CalendarLedger model={money} posted={false} onEdit={edit} onAdd={()=>props.onNew('expense')} onPlan={()=>setPlan(true)}/>}</section>;
  case 'history':return <CalendarLedger key="journal" model={money} posted onEdit={edit} onAdd={()=>props.onNew('expense')} onPlan={()=>go('cashflow')}/>;
  case 'cards':return <CalendarCards model={money} onEntry={edit} onTransfer={transfer} primaryCard={props.preferences.primaryCard}/>;
  case 'accounts':return <CalendarAccounts onTransfer={props.onTransfer} onSetup={props.onSetup} preferences={props.preferences}/>;
  case 'storage':return <CalendarAssets onAdd={props.onAsset}/>;
  case 'jobs':return <CalendarJobs actions={props.jobs}/>;
  case 'deficits':return <CalendarShortfalls model={money} onEntry={edit} onLoan={props.onLoan}/>;
  case 'rates':return <CalendarRates onEdit={props.onRate}/>;
  case 'tools':return <div className="cal-split">
    <Sheet kicker="DATA" title="Backup and sync">
     <Item label="Manage data" sub="Import JSON, export JSON or CSV, and access archive and recurring tools." onClick={props.onData}/>
     {preview?<Item label="Google Drive" sub="Off in this isolated preview."/>:<Item label="Google Drive" sub="Configure or reconnect sync." onClick={props.onDrive}/>}
    </Sheet>
    <Sheet kicker="PREFERENCES" title="Make it yours"><Item label="Account setup" sub="Choose optional bank and card defaults." onClick={props.onSetup}/><label className="cal-inline-label">Appearance <select aria-label="Appearance" value={theme} onChange={e=>useBudgetStore.getState().setTheme(e.target.value as typeof theme)}><option value="dark">Dark</option><option value="light">Light</option><option value="oled">OLED</option></select></label>
    <label className="cal-inline-label">Accent <select aria-label="Accent" value={accent} onChange={e=>useBudgetStore.getState().setAccent(e.target.value as ReturnType<typeof useBudgetStore.getState>['accent'])}><option value="blue">Daily blue</option><option value="teal">Mint</option><option value="amber">Amber</option><option value="rose">Rose</option><option value="purple">Violet</option></select></label></Sheet>
  </div>;
  }
 }
 if(previewError)return null;
 return <div className="cal-app daily-app">
  <header className="cal-top">
   <button type="button" className="cal-brand" onClick={()=>go('dashboard')} aria-label="Budget Control home"><span><Activity size={21}/></span>Budget Control</button>
   <nav className="cal-nav" aria-label="Primary navigation">{primary.slice(0,2).map(renderLink)}
    <button className="cal-nav-link cal-mobile-quick" type="button" aria-label="Quick expense" onClick={()=>props.onNew('expense')}><Plus size={18} aria-hidden="true"/><span className="cal-nav-label">Expense</span></button>
    {primary.slice(2).map(renderLink)}<div className="cal-more">
    <button aria-expanded={menu} type="button" className="cal-nav-link" onClick={()=>setMenu(v=>!v)}><Settings size={16} aria-hidden="true"/><span className="cal-nav-label">More</span></button>
    {menu&&<nav className="cal-more-pop" aria-label="More views">{more.map(renderLink)}</nav>}
   </div></nav>
   <div className="cal-header-actions"><button className="cal-icon" type="button" aria-label="Search and commands" onClick={props.onSearch}><Search size={17}/></button>
   <button className="cal-icon daily-refresh" type="button" aria-label="Refresh app" title={updateStatus==='Update ready'?'Refresh to apply update':'Refresh app'} disabled={refreshing} aria-busy={refreshing} onClick={()=>void refreshApp()}><RefreshCw size={17} aria-hidden="true"/></button>
   <Action primary icon={Plus} onClick={()=>props.onNew('expense')}>Add expense</Action></div>
  </header>
  <div className="cal-body">
   <header className="daily-page-heading">
    <div className="daily-page-title"><h1 id="workspace-heading" tabIndex={-1}>{heading}</h1>
     {tab==='dashboard'&&<time dateTime={money.today}>{shortDate(money.today)}</time>}
     {tab==='dashboard'&&<button type="button" className="cal-button daily-open-plan-mobile" onClick={()=>go('cashflow')}>Open plan</button>}
    </div>
    <div className="cal-mini-actions daily-utilities" role="group" aria-label="History and sync">
      {tab==='dashboard'&&<button type="button" className="cal-button daily-income-button" aria-label="Add income" title="Add income" onClick={()=>props.onNew('income')}><ArrowDownLeft size={17} aria-hidden="true"/><span>Add income</span></button>}
      <button type="button" className="cal-button daily-history-button" aria-label={canUndo?`Undo: ${canUndo}`:'Undo'} title={canUndo||'Nothing to undo'} disabled={!canUndo||historySaving} onClick={()=>void persistHistory('undo')}><Undo2 size={17} aria-hidden="true"/><span>Undo</span><b aria-hidden="true" data-history-count="undo">{undoCount}</b></button>
      <button type="button" className="cal-button daily-history-button" aria-label={canRedo?`Redo: ${canRedo}`:'Redo'} title={canRedo||'Nothing to redo'} disabled={!canRedo||historySaving} onClick={()=>void persistHistory('redo')}><Redo2 size={17} aria-hidden="true"/><span>Redo</span><b aria-hidden="true" data-history-count="redo">{redoCount}</b></button>
      <span className="daily-a11y" role="status" aria-live="polite">{undoCount} available to undo, {redoCount} available to redo.</span>
      <div className="daily-sync" role="status" aria-live="polite" data-tone={syncTone} title={syncHint}>
       {preview?<span>{syncMark}</span>:<button type="button" onClick={props.onDrive}>{syncMark}</button>}
       {offline&&preview&&<span className="daily-sync-extra">Offline</span>}
       {updateStatus==='Update ready'&&<span className="daily-sync-extra">Update ready</span>}
      </div>
    </div>
   </header>
   {refreshError&&<p className="cal-note" role="alert">{refreshError}</p>}
   {(historySaving||historyNotice)&&<p className="cal-note" role="status">{historySaving?'Saving history change…':historyNotice}</p>}
   <div id={tab}>{section()}</div>
   <footer className="cal-footer"><span>Budget Control · Daily</span><div className="cal-actions"><Action icon={Database} onClick={props.onData}>Backup</Action><Action icon={Moon} onClick={()=>go('tools')}>Settings</Action></div></footer>
  </div>
 </div>;
}
