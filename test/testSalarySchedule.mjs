import assert from 'node:assert/strict';
import { useBudgetStore } from '../src/store/useBudgetStore.ts';
import { emptyPay, readProfile, adjustments, predictSalary, previewStructure } from '../src/engine/payPredictor.ts';
import { standardPaydays, updatePayroll } from '../src/engine/payrollSchedule.ts';
import { buildSalaryEntries, mergeSalaryForecast } from '../src/engine/salaryAndInstallments.ts';

const before = [0,1,2].flatMap(monthOffset=>[15,30].map(day=>({monthOffset,day,amount:day===15?100:200})));
const after = standardPaydays(before).map(row=>({...row,amount:row.amount+10}));
const setup=JSON.stringify({...emptyPay,basic:1200,days:12,plans:[{name:'Test',start:'2096-01',day:'25',balance:75,rate:50}]});
const entries=buildSalaryEntries(before,'2096-01',1,'2096-01').map((row,i)=>({...row,id:'legacy'+i}));
assert.equal(entries[3].date,'2096-02-29');
const state=useBudgetStore.getState;
useBudgetStore.setState({entries,archivedEntries:[],entryActuals:{legacy1:200},entryActualDates:{},deletedForecasts:[],
  salaryAnchorMonth:'2096-01',salaryPattern:before,payPredictor:'',undoStack:[],redoStack:[]});
const frozen=JSON.stringify(state().accounts);
// Editing only the payday through the existing schedule form preserves the amounts.
state().updateSalaryPattern(standardPaydays(before));
assert.equal(state().entries[3].date,'2096-02-25');
assert.deepEqual(state().entries.map(e=>e.amount),entries.map(e=>e.amount));
assert.equal(state().payPredictor,'');
state().undo();
assert.deepEqual(state().entries,entries);
assert.deepEqual(state().salaryPattern,before);
state().updateSalaryPattern(after,setup);
assert.equal(state().undoStack.length,1);
assert.equal(state().entries[3].date,'2096-02-25');
assert.equal(state().entries[3].amount,210);
assert.deepEqual(state().entries[1],entries[1]);
assert.equal(JSON.stringify(state().accounts),frozen);
const generated=buildSalaryEntries(after,'2096-01',1,'2096-01');
const remaining=mergeSalaryForecast(generated,state().entries,[],'2096-01-01').filter(e=>!state().deletedForecasts.includes(e.id));
assert.equal(remaining.length,0);
assert.deepEqual(readProfile(JSON.parse(state().exportJSON()).data.payPredictor),JSON.parse(setup));
state().undo();
assert.deepEqual(state().entries,entries);
assert.deepEqual(state().salaryPattern,before);
assert.equal(state().payPredictor,'');
state().redo();
assert.equal(state().entries[3].date,'2096-02-25');
assert.deepEqual(state().salaryPattern,after);
assert.deepEqual(JSON.parse(state().payPredictor),JSON.parse(setup));
const stable=updatePayroll(state(),after,'2096-01-01');
assert.deepEqual(stable.entries,state().entries);
assert.deepEqual(stable.deletedForecasts,state().deletedForecasts);
const exported=state().exportJSON();
state().savePayPredictor('');
assert.equal(state().importJSON(exported,{isRemoteSync:true}),true);
assert.deepEqual(JSON.parse(state().payPredictor),JSON.parse(setup));
assert.deepEqual(state().salaryPattern,after);
assert.equal(state().entries[3].date,'2096-02-25');

const linked = {...emptyPay,basic:1200,days:10,minutes:2,funds:54,fundRate:1,pension:50,
  referenceBasic:1000,scalePension:true,exemptPay:100,travel:30,plans:[]};
const pay = predictSalary(readProfile(JSON.stringify(linked)),'2096-02',2,adjustments);
assert.equal(pay.minutesPay,24);
assert.equal(pay.pension,60);
assert.equal(pay.funds,64.6);
assert.equal(pay.martyrs,1.16);
const revised = predictSalary({...linked,scalePension:false},'2096-02',2,
  {...adjustments,midBasic:1000,firstDeduction:5,restUnits:1,award:100});
assert.equal(revised.first,1025);
assert.equal(revised.fieldPay,161.42);
assert.equal(revised.pension,50);
assert.equal(previewStructure(linked,'2096-02',2,'2096-01',[],true).next[3].amount,pay.last);
assert.throws(()=>readProfile(JSON.stringify({...linked,referenceBasic:0})));
assert.deepEqual(JSON.parse(setup),readProfile(setup));
