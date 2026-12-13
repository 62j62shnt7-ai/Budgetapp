import assert from 'node:assert/strict';
const cache=new Map();
Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:key=>cache.get(key)??null,setItem:(key,value)=>cache.set(key,String(value)),
  removeItem:key=>cache.delete(key),clear:()=>cache.clear(),get length(){return cache.size;},
  key:index=>[...cache.keys()][index]??null,
}});
const {useBudgetStore}=await import('../src/store/useBudgetStore.ts');
const {restoreUndoHistoryFromStorage,flushStorageWrites}=await import('../src/utils/storageAdapter.ts');
const {upgradeLoadedEntries}=await import('../src/store/slices/common.ts');
const state=()=>useBudgetStore.getState();
const data=()=>JSON.parse(state().exportJSON()).data;
const payload={app:'budget-control',version:'2.3',data:{
  cashEntries:[{id:'prior',type:'expense',category:'Bill',date:'2026-11-24',amount:100,
    actualAmount:60,actualDate:'2026-11-26',account:'cib',draws:[{id:'prior-draw',date:'2026-11-26',amount:60,account:'cib',note:'Original receipt'}]}],
  accountBalances:{cib:{name:'Bank',balance:245,maturityDay:15}},
  entryActualDates:{prior:'2026-11-26'},entryActuals:{prior:60},
}};
assert.equal(state().importJSON(JSON.stringify(payload)),true);
await flushStorageWrites();
const baseline=data();
const checkpoints=(await restoreUndoHistoryFromStorage()).undoStack;
assert.equal(checkpoints[0].label,'Data Import');
for(const bad of [{unrelated:1},{},{data:{cashEntries:[]}},
  {entries:baseline.cashEntries,data:{cashEntries:[]}},
  {cashEntries:[],items:baseline.cashEntries},
  {archivedEntries:baseline.cashEntries,data:{cashEntries:[],archivedEntries:[]}},
  {app:'not-budget',data:{cashEntries:[]}},{app:'budget-control',version:'3.0',data:{cashEntries:[]}},
  {app:'budget-control',data:{cashEntries:[],accountBalances:{cib:{balance:'not-a-number'}}}},
  {app:'budget-control',data:{cashEntries:[{amount:10,type:'expense',draws:{bad:1}}]}}]) {
  assert.equal(state().importJSON(JSON.stringify(bad)),false);
  await flushStorageWrites();
  assert.deepEqual(data(),baseline);
  assert.deepEqual((await restoreUndoHistoryFromStorage()).undoStack,checkpoints);
}
assert.deepEqual(upgradeLoadedEntries(state().entries)[0].draws,baseline.cashEntries[0].draws);
state().runTransaction('Pay remaining EGP',()=>{
  state().recordActual('prior',100,'2026-11-30',{account:'cib'});
  state().updateAccountBalance('cib',205);
});
await flushStorageWrites();
assert.equal(data().accountBalances.cib.balance,205);
assert.equal((await restoreUndoHistoryFromStorage()).undoStack[0].label,'Pay remaining EGP');
const after=data();
assert.equal(state().undo(),true);
await flushStorageWrites();
assert.deepEqual(data(),baseline);
assert.equal((await restoreUndoHistoryFromStorage()).redoStack[0].label,'Pay remaining EGP');
assert.equal(state().redo(),true);
await flushStorageWrites();
assert.deepEqual(data(),after);
assert.equal(state().importJSON(JSON.stringify({app:'budget-control',version:'2.3',data:{cashEntries:[]}})),true);
await flushStorageWrites();
assert.equal(data().cashEntries.length,0);
assert.equal(state().undo(),true);
await flushStorageWrites();
assert.deepEqual(data(),after);
const legacy=payload.data.cashEntries.map(({id,date,amount,type})=>({id,date,amount,type}));
assert.equal(state().importJSON(JSON.stringify(legacy)),true);
await flushStorageWrites();
assert.equal(data().cashEntries[0].id,'prior');
console.log('Release safety: rejected restores leave ledger and history intact; valid empty and legacy restore, recorded draw and durable Undo/Redo passed.');
const {resolveProjectPaymentDestination}=await import('../src/engine/projectPaymentDestination.ts');
const mockHoldings=[
  {id:'first',name:'USD first',unit:'USD',currency:'USD',quantity:100},
  {id:'second',name:'USD second',unit:'USD',currency:'USD',quantity:70},
];
assert.deepEqual(resolveProjectPaymentDestination('storage:existing-SECOND','USD',{},mockHoldings),
  {kind:'asset',id:'second',label:'USD second'});
assert.deepEqual(resolveProjectPaymentDestination('storage:existing-missing','USD',{},mockHoldings),{kind:'unresolved'});
assert.deepEqual(resolveProjectPaymentDestination('Legacy USD wallet','USD',{},mockHoldings),{kind:'unresolved'});
assert.deepEqual(resolveProjectPaymentDestination('Legacy USD wallet','USD',{},[mockHoldings[1]]),
  {kind:'asset',id:'second',label:'USD second'});
