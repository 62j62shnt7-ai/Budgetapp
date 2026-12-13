import assert from 'node:assert/strict';
import { useBudgetStore } from '../src/store/useBudgetStore';
import { DEFAULT_INSTAPAY_FEE_CONFIG, calculateInstaPayFee } from '../src/engine/instapayFees';
import { migrateBackupPayload } from '../src/engine/migration';
import { canCorrectPartialPayment } from '../src/engine/paymentCorrection';

const bank = { name:'Bank', balance:500, maturityDay:15 };
const draw = { id:'first', date:'2025-01-20', amount:80, account:'bank', bankDebitRecorded:true, note:'First of two' };
const second = { id:'second', date:'2025-02-20', amount:20, account:'none', bankDebitRecorded:false };
const base = { id:'scheduled', date:'2025-01-01', amount:100, actualAmount:100, actualDate:second.date,
  account:'bank', type:'expense', category:'Repairs', isClosed:true, keepOngoing:false, draws:[draw,second] };
const get=useBudgetStore.getState;
const reset = (entry=base, archived=false, other={}) => useBudgetStore.setState({
  accounts:{bank}, entries:archived?[]:[entry], archivedEntries:archived?[entry]:[],
  entryActuals:{[entry.id]:entry.actualAmount}, entryActualDates:{[entry.id]:entry.actualDate}, deletedForecasts:[],
  undoStack:[], redoStack:[], historyAdminUnlocked:true, ...other,
});
reset();
get().correctHistoryPayment(base.id,0,draw,70.15,'2025-03-01');
assert.equal(get().accounts.bank.balance,509.85);
assert.equal(get().entries[0].draws[1],second);
assert.equal(get().entries[0].draws[0].note,draw.note);
assert.equal(get().entryActuals[base.id],90.15);
assert.equal(get().entryActualDates[base.id],'2025-03-01');
assert.equal(get().entries[0].isClosed,false);
assert.equal(get().entries[0].keepOngoing,true);
assert.equal(get().undoStack.length,1);
assert.equal(get().undo(),true);
assert.equal(get().accounts.bank.balance,500);
assert.equal(get().entryActuals[base.id],100);
assert.equal(get().entries[0].isClosed,true);
assert.equal(get().redo(),true);
assert.equal(get().accounts.bank.balance,509.85);
assert.equal(get().entryActuals[base.id],90.15);
assert.throws(()=>get().correctHistoryPayment(base.id,0,draw,70.15,'2025-03-01'),/changed/);
assert.throws(()=>get().correctHistoryPayment(base.id,0,get().entries[0].draws[0],81,'2025-03-01'),/exceed/);

reset(base,true);
get().correctHistoryPayment(base.id,1,second,10.01,'2025-01-15');
assert.equal(get().accounts.bank.balance,500);
assert.equal(get().archivedEntries[0].actualDate,draw.date);
assert.equal(get().archivedEntries[0].actualAmount,90.01);
assert.equal(get().entries.length,0);
assert.equal(migrateBackupPayload(JSON.parse(get().exportJSON())).archivedEntries[0].draws[0].bankDebitRecorded,true);

const legacy={...draw,bankDebitRecorded:undefined};
reset({...base,draws:[legacy,second]});
assert.throws(()=>get().correctHistoryPayment(base.id,0,legacy,70,legacy.date),/Confirm whether/);
get().correctHistoryPayment(base.id,0,legacy,80,'2025-01-15');
assert.equal(get().accounts.bank.balance,500);
const corrected=get().entries[0].draws[0];
get().correctHistoryPayment(base.id,0,corrected,70,corrected.date,'record-only');
assert.equal(get().accounts.bank.balance,500);
assert.equal(get().entries[0].draws[0].bankDebitRecorded,false);
get().deleteDraw(base.id,0,{revertStorage:true});
assert.equal(get().accounts.bank.balance,500);
reset({...base,draws:[legacy,second]});
get().correctHistoryPayment(base.id,0,legacy,70,legacy.date,'debited');
assert.equal(get().accounts.bank.balance,510);
assert.equal(get().entries[0].draws[0].bankDebitRecorded,true);

const rule=DEFAULT_INSTAPAY_FEE_CONFIG;
const feeDraw={...draw,amount:1000,paymentMethod:'instapay',instapayFeeAmount:calculateInstaPayFee(1000,rule),instapayFeeRule:rule};
reset({...base,amount:2000,actualAmount:1020,draws:[feeDraw,second]});
get().correctHistoryPayment(base.id,0,feeDraw,1500,feeDraw.date);
const fee=calculateInstaPayFee(1500,rule);
assert.equal(get().entries[0].draws[0].instapayFeeAmount,fee);
assert.equal(get().accounts.bank.balance,Math.round((500-500-fee+feeDraw.instapayFeeAmount)*100)/100);
const missingRule={...feeDraw,instapayFeeRule:undefined};
reset({...base,amount:2000,actualAmount:1020,draws:[missingRule,second]});
assert.throws(()=>get().correctHistoryPayment(base.id,0,missingRule,950,feeDraw.date),/fee rule/);
assert.equal(get().undoStack.length,0);
reset(base,false,{historyAdminUnlocked:false});
assert.throws(()=>get().correctHistoryPayment(base.id,0,draw,50,draw.date),/admin/);
reset(base,false,{accounts:{}});
assert.throws(()=>get().correctHistoryPayment(base.id,0,draw,65,draw.date),/unavailable/);
assert.throws(()=>get().correctHistoryPayment(base.id,0,draw,80,'2025-02-30'),/valid payment date/);
reset({...base,actualAmount:99});
assert.throws(()=>get().correctHistoryPayment(base.id,0,draw,70,draw.date),/recorded total/);
assert.equal(canCorrectPartialPayment({...base,id:'credit-settlement-bank-2025-01'},draw),false);
assert.equal(canCorrectPartialPayment(base,{...draw,paidFromHome:10}),false);

reset({...base,draws:undefined,amount:200,keepOngoing:true,actualAmount:70,isClosed:false});
get().recordActual(base.id,110,'2025-03-10',{account:'bank',bankDebitRecorded:true});
assert.equal(get().entries[0].draws[0].bankDebitRecorded,undefined);
assert.equal(get().entries[0].draws[1].bankDebitRecorded,true);

reset({...base,category:'Home',amount:110,isClosed:false,keepOngoing:true});
get().correctHistoryPayment(base.id,0,draw,90,draw.date);
assert.equal(get().entryActuals[base.id],110);
assert.equal(get().entries[0].isClosed,false);
assert.equal(get().entries[0].keepOngoing,true);
get().correctHistoryPayment(base.id,0,get().entries[0].draws[0],100,draw.date);
assert.equal(get().entryActuals[base.id],120);
assert.equal(get().entries[0].isClosed,false);

console.log('History payment corrections passed: totals, funding, original fee, undo/redo, stale edits, and backup.');
