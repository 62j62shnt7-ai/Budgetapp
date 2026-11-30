import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowLeftRight, Coins, Landmark, Plus } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { autoFetchLatestRates, computeAssetEgpValue, formatNativeCurrency, inferAssetLocation, normalizeCurrencyCode, resolveRateSourceValue } from '../../engine/currency';
import { buildStorageDeleteOptions } from '../../utils/affectedRecords';
import { flushStorageWrites } from '../../utils/storageAdapter';
import { AffectedRecordsModal } from '../Modals/AffectedRecordsModal';
import { StorageTransferModal } from '../Modals/StorageTransferModal';
import { StorageFxModal } from '../Modals/StorageFxModal';
import { requestAppConfirm } from '../Common/UndoToast';
import type { StorageAsset, StorageLocationType } from '../../types';
import type { WorkspacePreferences } from '../Layout/workspacePreferences';
import { Action, Empty, Fact, Item, Sheet, money, shortDate } from './CalendarPrimitives';

const foreignAliases:Record<string,string>={
 DOLLARS:'USD','US DOLLARS':'USD','$':'USD',EUROS:'EUR','€':'EUR',POUNDS:'GBP','£':'GBP',
};
const preciousUnits=new Set(['XAU','XAG','XPT','XPD']);
const standardCurrencies=new Set(typeof Intl.supportedValuesOf==='function'?Intl.supportedValuesOf('currency'):
 ['USD','EUR','GBP','SAR','AED','KWD','QAR','OMR','BHD','JPY','CAD','AUD','CHF','CNY','EGP']);
export function foreignCurrencyOf(asset:StorageAsset):string|null{
 const code=(input?:string)=>{
  const value=normalizeCurrencyCode(input);
  return foreignAliases[value]??value;
 };
 const unit=code(asset.unit);
 const category=(asset.category??'').toLowerCase();
 if(unit==='EGP'||preciousUnits.has(unit)||/gold|silver|metal|coin/.test(category)||asset.rateSource?.startsWith('gold:'))return null;
 const rateCode=asset.rateSource?.startsWith('currency:')?code(asset.rateSource.slice('currency:'.length)):'';
 const currencyHolding=/currency|foreign/.test(category);
 const candidate=(standardCurrencies.has(unit)||(currencyHolding&&/^[A-Z]{3}$/.test(unit)))?unit:rateCode||(currencyHolding?code(asset.currency):'');
 return /^[A-Z]{3}$/.test(candidate)&&candidate!=='EGP'&&!preciousUnits.has(candidate)?candidate:null;
}

export function CalendarAccounts({onTransfer,onSetup,preferences}: {
 onTransfer:(from?:string,to?:string,amount?:number,reason?:string)=>void;onSetup:()=>void;preferences:WorkspacePreferences;
}) {
 const {accounts,assets,rates,config,navigate}=useBudgetStore(useShallow(s=>({accounts:s.accounts,assets:s.storageAssets,rates:s.rates,config:s.instapayFeeConfig,navigate:s.navigateTo})));
 const foreignGroups=useMemo(()=>{
  const banks=new Map(Object.entries(accounts).map(([key,a])=>[key,{key,name:a.name}]));
  const bankGroups=new Map<string,{asset:StorageAsset;currency:string;location:string}[]>();
  const cash: {asset:StorageAsset;currency:string;location:string}[]=[];
  const other: typeof cash=[];
  for(const asset of assets){
   const currency=foreignCurrencyOf(asset);
   if(!currency)continue;
   const loc=inferAssetLocation(asset);
   const locKey=loc.location.trim().toLowerCase();
   const bank=loc.locationType==='bank'?[...banks.values()].find(b=>[b.key,b.name].some(v=>v.trim().toLowerCase()===locKey)):undefined;
   const reserve={asset,currency,location:loc.locationLabel};
   if(bank)bankGroups.set(bank.key,[...(bankGroups.get(bank.key)??[]),reserve]);
   else (loc.locationType==='cash'?cash:other).push(reserve);
  }
  return {bankGroups,cash,other};
 },[accounts,assets]);
 const keys=Object.keys(accounts),[key,setKey]=useState(keys[0]??'');
 const selected=accounts[key];
 const [status,setStatus]=useState(''), [busy,setBusy]=useState(false);
 const [feeOpen,setFeeOpen]=useState(false),[feeStatus,setFeeStatus]=useState('');
 const [edited,setEdited]=useState<{key:string,value:string,base:number}|null>(null);
 const transfers=Object.values(accounts).flatMap(a=>a.transfers??[]).sort((a,b)=>b.recordedAt.localeCompare(a.recordedAt));
 const reversed=new Set(transfers.map(t=>t.reversalOf).filter(Boolean));
 async function saveBalance(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  if(!edited||edited.key!==key||!Number.isFinite(Number(edited.value)))return;
  const store=useBudgetStore.getState();
  if(store.accounts[key]?.balance!==edited.base){setStatus('The balance changed in another action. Reopen the editor before saving.');setEdited(null);return;}
  try{store.updateAccountBalance(key,Number(edited.value));await flushStorageWrites();setEdited(null);setStatus('Balance saved.');}
  catch{setStatus('Balance is not saved to disk. Keep this page open and retry saving.');}
 }
 async function reverse(id:string){
  if(busy||!await requestAppConfirm({title:'Reverse transfer?',message:'Record an opposite transfer in Budget Control. This does not move money at the bank.',confirmLabel:'Record reversal',tone:'warning'}))return;
  setBusy(true);setStatus('');
  try{if(useBudgetStore.getState().reverseAccountTransfer(id)){await flushStorageWrites();setStatus('Transfer reversal saved.');}else setStatus('This transfer cannot be reversed. Check the source balance or whether it was already reversed.');}
  catch{setStatus('Reversal is not yet saved to disk. Keep this page open and retry saving.');}finally{setBusy(false);}
 }
 function reserveGroup(title:string,rows:typeof foreignGroups.cash,showLocation=false){
  if(!rows.length)return null;
  return <section className="cal-account-reserves" aria-label={title}>
   <h3>{title}</h3>
   {rows.map(({asset,currency,location})=>{
    const value=computeAssetEgpValue(asset,rates);
    const estimate=asset.quantity!==0&&value===0?'EGP estimate unavailable':'≈ '+money(value);
    return <Item key={asset.id} label={asset.name} sub={currency+' · '+(showLocation?location+' · ':'')+estimate}
      amount={formatNativeCurrency(asset.quantity,currency)} onClick={()=>navigate('storage',{highlightId:asset.id})}/>;
   })}
  </section>;
 }
 return <div className="cal-spread"><div className="cal-stack">
  <Sheet kicker="LIQUID ACCOUNTS" title="Bank balances" actions={<Action icon={ArrowLeftRight} primary onClick={()=>onTransfer(key||undefined)}>Transfer</Action>}>
   <Fact label="Total cash" id="totalOpeningBalance">{money(Object.values(accounts).reduce((sum,a)=>sum+a.balance,0))}</Fact>
   {keys.map(k=><div className="cal-bank-group" key={k}>
    <div className="cal-transfer-line"><Item label={accounts[k].name} sub={preferences.primaryBank===k?'Primary bank':preferences.secondaryBank===k?'Secondary bank':'Operating account'} amount={money(accounts[k].balance)} tone={accounts[k].balance<0?'out':undefined} onClick={()=>{setKey(k);setEdited(null);}}/>
     <Action onClick={()=>navigate('cashflow',{account:k})}>View entries</Action>
    </div>
    {reserveGroup(accounts[k].name+' foreign currency',foreignGroups.bankGroups.get(k)??[])}
   </div>)}
   {reserveGroup('Physical cash · foreign currency',foreignGroups.cash)}
   {reserveGroup('Other foreign reserves',foreignGroups.other,true)}
   {(foreignGroups.bankGroups.size>0||foreignGroups.cash.length>0||foreignGroups.other.length>0)&&<p className="cal-note">Foreign holdings are not included in total EGP cash. Open a holding to manage it in Assets.</p>}
  </Sheet>
  <Sheet kicker="MOVEMENTS" title="Transfer history">
   {!transfers.length&&<Empty>No transfers recorded.</Empty>}
   {transfers.map(t=><div key={t.id} className="cal-transfer-line"><Item label={(accounts[t.from]?.name??t.from)+' → '+(accounts[t.to]?.name??t.to)} sub={shortDate(t.recordedAt.slice(0,10))+(t.reversalOf?' · reversal':reversed.has(t.id)?' · reversed':'')+(t.note?' · '+t.note:'')} amount={money(t.amount)}/>
    {!t.reversalOf&&!reversed.has(t.id)&&<Action onClick={()=>void reverse(t.id)} disabled={busy}>Reverse</Action>}</div>)}
  </Sheet>
 </div><aside className="cal-stack cal-inspector">
  <Sheet kicker="ACCOUNT DETAILS" title={selected?.name??'Account setup'}>
   {selected&&<><Item label="Cash now" amount={money(selected.balance)} tone={selected.balance<0?'out':undefined}/>
    {edited?.key===key?<form data-refresh-draft="" className="cal-form" onSubmit={saveBalance}><label>Balance (EGP)<input type="number" step=".01" required value={edited.value} onChange={e=>setEdited({...edited,value:e.target.value})}/></label><button type="submit" className="cal-button cal-primary">Save balance</button><Action onClick={()=>setEdited(null)}>Cancel</Action></form>:
     <div className="cal-actions cal-action-footer"><Action onClick={()=>setEdited({key,base:selected.balance,value:String(selected.balance)})}>Edit balance</Action><Action onClick={()=>navigate('cashflow',{account:key})}>View entries</Action></div>}
   </>}
   <div className="cal-actions cal-action-footer"><Action icon={Landmark} onClick={onSetup}>Account setup</Action></div>
   {status&&<p role="status" className="cal-note">{status}</p>}
  </Sheet>
  <Sheet kicker="PAYMENT SETTINGS" title="InstaPay fee rule">
   <p className="cal-note">Changes apply to new payments only. Saved fees stay as recorded.</p><Item label="Rate" amount={(config.rate*100).toFixed(2)+'%'}/><Item label="Minimum / maximum" amount={money(config.minimum)+' / '+money(config.maximum)}/>
   {!feeOpen?<Action onClick={()=>{setFeeStatus('');setFeeOpen(true);}}>Unlock fee admin</Action>:<form data-refresh-draft="" className="cal-form" onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);const rate=Number(f.get('rate'))/100,min=Number(f.get('min')),max=Number(f.get('max'));
    if(!feeOpen)return;
    if(![rate,min,max].every(Number.isFinite)||rate<0||min<0||max<min){setFeeStatus('Enter a non-negative rate and a maximum at least as large as the minimum.');return;}
    useBudgetStore.getState().updateInstaPayFeeConfig({...config,rate,minimum:min,maximum:max});setFeeOpen(false);setFeeStatus('Fee rule saved and locked.');
   }}><label>Rate (%)<input name="rate" type="number" min="0" max="100" step=".01" required defaultValue={(config.rate*100).toFixed(2)}/></label>
   <label>Minimum (EGP)<input name="min" type="number" min="0" step=".01" required defaultValue={config.minimum}/></label>
   <label>Maximum (EGP)<input name="max" type="number" min="0" step=".01" required defaultValue={config.maximum}/></label>
   <button className="cal-button cal-primary" type="submit">Save fee rule</button><Action onClick={()=>setFeeOpen(false)}>Lock without saving</Action></form>}
   {feeStatus&&<p role="status" className="cal-note">{feeStatus}</p>}
  </Sheet>
 </aside></div>;
}

export function CalendarAssets({onAdd}: {onAdd:()=>void}) {
 const {assets,rates,pending,clearPending}=useBudgetStore(useShallow(s=>({assets:s.storageAssets,rates:s.rates,pending:s.pendingNavigation,clearPending:s.clearPendingNavigation})));
 const [filter,setFilter]=useState(''),[key,setKey]=useState(''),[mode,setMode]=useState<'edit'|'transfer'|'exchange'|'remove'|null>(null);
 useEffect(()=>{
  if(pending?.tab!=='storage')return;
  const target=pending.filters?.highlightId;
  const frame=requestAnimationFrame(()=>{
   if(target){
    setFilter('');setKey(target);setMode(null);
    if(window.innerWidth<=850)requestAnimationFrame(()=>document.getElementById('asset-holding-details')?.scrollIntoView({block:'start'}));
   }
   clearPending();
  });
  return ()=>cancelAnimationFrame(frame);
 },[pending,clearPending]);
 const selected=assets.find(a=>a.id===key);
 const selectedLocation=selected?inferAssetLocation(selected):null;
 const locationValue=selectedLocation?selectedLocation.locationType+':'+selectedLocation.location:'';
 const locationOptions=new Map([['bank:hsbc','HSBC account'],['bank:cib','CIB account'],['cash:cash','Physical cash'],['vault:vault','Physical vault'],['other:other','Other storage']]);
 if(selectedLocation&&!locationOptions.has(locationValue))locationOptions.set(locationValue,selectedLocation.locationLabel);
 const listed=assets.filter(a=>!filter||inferAssetLocation(a).locationType===filter);
 const valuations=assets.reduce((sum,a)=>sum+computeAssetEgpValue(a,rates),0);
 const locationTotals=assets.reduce((sum,a)=>{const key=inferAssetLocation(a).locationType;sum[key]+=computeAssetEgpValue(a,rates);return sum;},
  {bank:0,cash:0,vault:0,other:0});
 const locations=[['bank','Bank holdings'],['cash','Physical cash'],['vault','Vault holdings'],['other','Other storage']] as const;
 const editAsset=(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();if(!selected)return;
  const f=new FormData(e.currentTarget);
  const name=String(f.get('name')).trim(),quantity=Number(f.get('quantity')),buyPrice=Number(f.get('price')),rate=Number(f.get('rate'));
  if(!name||!Number.isFinite(quantity)||quantity<0||!Number.isFinite(buyPrice)||buyPrice<0||!Number.isFinite(rate)||rate<0)return;
  const rateSource=String(f.get('source')||'manual');
  const resolved=rateSource!==(selected.rateSource??'manual')?resolveRateSourceValue(rateSource,rates):null;
  const locationChoice=String(f.get('location')||locationValue);
  const [locType,...locParts]=locationChoice.split(':');
  const locationChange=locationChoice!==locationValue&&locationOptions.has(locationChoice)?{locationType:locType as StorageLocationType,location:locParts.join(':'),locationLabel:locationOptions.get(locationChoice)}:{};
  useBudgetStore.getState().updateStorageAsset(selected.id,{name,quantity,buyPrice:resolved??buyPrice,rate:resolved??rate,rateSource,notes:String(f.get('notes')||''),...locationChange});setMode(null);
 };
 const affected=selected&&mode==='remove'?buildStorageDeleteOptions(selected,useBudgetStore.getState()):null;
 return <div className="cal-spread">
  <div className="cal-stack"><Sheet kicker="RESERVES" title="Asset holdings" actions={<Action icon={Plus} primary onClick={onAdd}>Add asset</Action>}>
   <Fact label="Combined EGP value">{money(valuations)}</Fact>
   {assets.length>0&&<details className="cal-details"><summary>Reserve summary by location</summary>
    {locations.map(([key,label])=><Item key={key} label={label} amount={money(locationTotals[key])} onClick={()=>setFilter(key)}/>)}
   </details>}
   <label className="cal-inline-label">Location <select value={filter} onChange={e=>setFilter(e.target.value)}><option value="">All locations</option><option value="bank">Bank</option><option value="cash">Physical cash</option><option value="vault">Vault</option><option value="other">Other</option></select></label>
   {!listed.length&&<Empty>No assets in this view. Add an asset to track it here.</Empty>}
   {listed.map(a=><Item key={a.id} label={a.name} sub={inferAssetLocation(a).locationLabel+' · '+formatNativeCurrency(a.quantity,a.unit||a.currency)} amount={money(computeAssetEgpValue(a,rates))} onClick={()=>{setKey(a.id);setMode(null);}}/>)}
  </Sheet></div>
  <aside className="cal-stack cal-inspector" id="asset-holding-details"><Sheet kicker="HOLDING DETAILS" title={selected?.name??'Select a holding'}>
    {!selected?<Empty>Select an asset to see its value, convert it to EGP, or transfer it.</Empty>:<>
     <Item label="Quantity" amount={formatNativeCurrency(selected.quantity,selected.unit||selected.currency)} />
     <Item label="Value today" amount={money(computeAssetEgpValue(selected,rates))}/>
     <Item label="Rate source" amount={selected.rateSource??'manual'} />
     <Item label="Location" amount={selectedLocation?.locationLabel}/>
     {mode==='edit'&&<form data-refresh-draft="" className="cal-form" onSubmit={editAsset}>
      <label>Name<input name="name" required defaultValue={selected.name}/></label>
      <label>Location<select name="location" defaultValue={locationValue}>{Array.from(locationOptions).map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
      <label>Quantity<input name="quantity" type="number" min="0" step="any" required defaultValue={selected.quantity}/></label>
      <label>Buy price<input name="price" type="number" min="0" step="any" required defaultValue={selected.buyPrice}/></label>
      <label>Rate source<select name="source" defaultValue={selected.rateSource??'manual'}>{Array.from(new Set(['manual',selected.rateSource??'manual',...rates.currencies.map(r=>'currency:'+r.name),...rates.gold.map(r=>'gold:'+r.name)])).map(r=><option key={r}>{r}</option>)}</select></label>
      <label>Manual rate<input name="rate" type="number" min="0" step="any" required defaultValue={selected.rate??0}/></label>
      <label>Notes<textarea name="notes" rows={2} defaultValue={selected.notes??''}/></label>
      <button type="submit" className="cal-button cal-primary">Save holding</button>
     </form>}
     <div className="cal-actions cal-action-footer"><Action onClick={()=>setMode(mode==='edit'?null:'edit')}>{mode==='edit'?'Cancel edit':'Edit holding'}</Action><Action icon={ArrowLeftRight} onClick={()=>setMode('transfer')}>Transfer</Action><Action icon={Coins} onClick={()=>setMode('exchange')}>Exchange</Action><Action onClick={()=>setMode('remove')}>Remove</Action></div>
    </>}
  </Sheet></aside>
  <StorageTransferModal isOpen={mode==='transfer'} initialFromAsset={selected} onClose={()=>setMode(null)}/>
  <StorageFxModal isOpen={mode==='exchange'} initialAsset={selected} onClose={()=>setMode(null)}/>
  {affected&&selected&&<AffectedRecordsModal isOpen mode="delete" title="Remove asset" {...affected} onConfirm={ids=>{useBudgetStore.getState().deleteStorageAsset(selected.id,{resetJobDestinations:ids.includes('jobs')});setMode(null);setKey('');}} onClose={()=>setMode(null)}/>}
 </div>;
}

export function CalendarRates({onEdit}: {onEdit:(kind:'currency'|'gold')=>void}) {
 const rates=useBudgetStore(s=>s.rates);
 const [status,setStatus]=useState(''),[busy,setBusy]=useState(false);
 async function fetchRates(){
  setBusy(true);setStatus('');
  try{const updated=await autoFetchLatestRates(useBudgetStore.getState().rates,0);if(updated){useBudgetStore.getState().updateRates(updated);setStatus('Rates updated.');}else setStatus('Live rates were not available. Your saved rates are unchanged.');}
  catch{setStatus('Live rates were not available. Your saved rates are unchanged.');}finally{setBusy(false);}
 }
 return <div className="cal-stack"><div className="cal-split">
  {([{kind:'currency',label:'Currencies',data:rates.currencies,date:rates.currenciesLastFetched},{kind:'gold',label:'Gold',data:rates.gold,date:rates.goldLastFetched}] as const).map(r=><Sheet key={r.kind} kicker="VALUATION" title={r.label} actions={<Action primary onClick={()=>onEdit(r.kind)}>Edit rates</Action>}>
   <p className="cal-note">{r.date?'Updated '+shortDate(r.date.slice(0,10)):'Stored reference rates'}</p>
   {r.data.map(v=><Item key={v.name} label={v.name} sub="Sell / buy" amount={money(v.sell)+' / '+money(v.buy)}/>)}
  </Sheet>)}
 </div><Sheet kicker="RATE SOURCES" title="Live updates" actions={<Action disabled={busy} onClick={()=>void fetchRates()}>{busy?'Checking…':'Update from live sources'}</Action>}>
   <p className="cal-note">Rates affect current valuation. They don’t replace the historical rates recorded on your entries.</p>{status&&<p role="status">{status}</p>}
 </Sheet></div>;
}
