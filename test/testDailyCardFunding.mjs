import assert from 'node:assert/strict';
import { getCreditDueFundingAlerts } from '../src/engine/creditDueAlerts.ts';
import { cardFundingPresentation } from '../src/components/Calendar/cardFundingPresentation.ts';

function statement(date, cib=20, hsbc=0, candidateEntries=[]) {
 return getCreditDueFundingAlerts({
  today:'2026-11-15',
  creditDueEntries:[{id:'credit-settlement-cib-2026-11',date,account:'cib',category:'CIB Credit Card',type:'expense',amount:100,isCreditSettlement:true}],
  accounts:{cib:{name:'CIB',balance:cib},hsbc:{name:'HSBC',balance:hsbc}},
  candidateEntries,
 })[0];
}
const rows = [
 ['2026-11-23','upcoming_shortfall','warn','Upcoming shortfall','info','Transfer can cover','Due in 8d'],
 ['2026-11-22','approaching_shortfall','out','Approaching shortfall','warn','Approaching: transfer needed','Due in 7d'],
 ['2026-11-18','approaching_shortfall','out','Approaching shortfall','warn','Approaching: transfer needed','Due in 3d'],
 ['2026-11-17','critical_shortfall','out','Critical shortfall','warn','Due soon: transfer needed','Due in 2d'],
 ['2026-11-15','critical_shortfall','out','Critical shortfall','warn','Due soon: transfer needed','Due today'],
 ['2026-11-14','overdue_unfunded','out','Overdue: underfunded','warn','Overdue: transfer needed','1d overdue'],
];
for (const [date,status,underfundedTone,underfundedLabel,transferTone,transferLabel,due] of rows) {
 for (const hsbc of [0,40,80]) {
  const alert=statement(date,20,hsbc);
  assert.equal(alert.status,status);
  assert.equal(alert.shortfall,80);
  assert.equal(alert.canBeCoveredByTransfer,hsbc===80);
  const expected=hsbc===80?{tone:transferTone,label:transferLabel,due}:{tone:underfundedTone,label:underfundedLabel,due};
  assert.deepEqual(cardFundingPresentation(Object.freeze(alert)),expected);
 }
}
assert.equal(cardFundingPresentation(statement('2026-11-15',100)).tone,'in');
const scheduled=statement('2026-11-16',20,0,[{id:'income',date:'2026-11-15',account:'cib',category:'Salary',type:'income',amount:80}]);
assert.equal(scheduled.shortfall,0);
assert.deepEqual(cardFundingPresentation(scheduled),{tone:'in',label:'Funded by scheduled income',due:'Due in 1d'});
assert.equal(cardFundingPresentation({...scheduled,status:'settled',remainingDue:0}).tone,'neutral');
console.log('Daily card funding: legacy day boundaries, partial and full transfer, and funded labels verified.');

const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
const { DailyToday } = await import('../src/components/Calendar/DailyToday.tsx');
const { CalendarCards } = await import('../src/components/Calendar/CalendarRunway.tsx');
const near = statement('2026-11-22',20,0);
const later = {...statement('2026-11-23',20,80),entryId:'credit-settlement-hsbc-2026-11',cardName:'HSBC'};
const entries=[near,later].map(a=>({id:a.entryId,category:a.cardName,date:a.settlementDate,amount:a.remainingDue,account:a.accountKey}));
const model={today:'2026-11-15',low:{balance:300},totalCash:300,storageTotal:0,rows:[],creditDueEntries:entries,
 funding:[near,later],cardGroups:[{key:'cib',label:'CIB',cycles:[entries[0]],active:entries[0]},{key:'hsbc',label:'HSBC',cycles:[entries[1]],active:entries[1]}]};
const noop=()=>{};
for(const page of [
 createElement(DailyToday,{model,due:model.funding,onEntry:noop,onExpense:noop,onAccounts:noop,onCards:noop,onData:noop}),
 createElement(CalendarCards,{model,onEntry:noop,onTransfer:noop}),
]) {
 const html=renderToStaticMarkup(page);
 assert.match(html,/data-finance-tone="out">Approaching shortfall/);
 assert.match(html,/data-finance-tone="info">Transfer can cover/);
 assert.match(html,/Due in 7d/);
 assert.match(html,/Due in 8d/);
}
console.log('Today and Cards render the same deadline labels and colors.');

const cleanAlert=statement('2026-11-16',100);
const clearModel={...model,funding:[cleanAlert],cardGroups:[
 {key:'cib',label:'CIB',cycles:[{...entries[0],date:cleanAlert.settlementDate,amount:100}]},
 {key:'hsbc',label:'HSBC',cycles:[]},
]};
const clearPage=renderToStaticMarkup(createElement(CalendarCards,{model:clearModel,onEntry:noop,onTransfer:noop}));
assert.match(clearPage,/No payment due/);
assert.match(clearPage,/data-finance-tone="in">Funded/);
assert.equal((clearPage.match(/aria-label="View [A-Z]* payment details"/g)||[]).length,1);
assert.ok(clearPage.indexOf('Funding queue')>clearPage.indexOf('HSBC Credit Card'));
console.log('A fully funded card shows Funded, and an empty card has no payment action.');
