import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';
const { DailyToday } = await tsImport('../src/components/Calendar/DailyToday.tsx', {parentURL:import.meta.url,tsconfig:'tsconfig.app.json'});

const { getLowestProjectedBalance } = await tsImport('../src/engine/forecast.ts', {parentURL:import.meta.url,tsconfig:'tsconfig.app.json'});
const expense=(date,amount)=>({date,amount,type:'expense'});
const income=(date,amount)=>({date,amount,type:'income'});
const forecast=getLowestProjectedBalance([
 expense('2027-01-08',2000),income('2027-01-10',5000),expense('2027-01-03',1200),
 expense('2027-01-15',7000)
],1000);
assert.deepEqual(forecast,{balance:-4200,date:'2027-01-15',shortfallDate:'2027-01-03',shortfallBalance:-200});
assert.deepEqual(getLowestProjectedBalance([income('2027-01-01',100)],-0.01),{balance:-0.01,date:null,shortfallDate:null,shortfallBalance:-0.01});
assert.equal(getLowestProjectedBalance([expense('2027-01-01',100)],100).shortfallBalance,null);
assert.equal(getLowestProjectedBalance([expense('2027-01-01',1000),income('2027-01-01',1000)],0).shortfallBalance,null);
const noop=()=>{};
const props={onEntry:noop,onExpense:noop,onPlan:noop,onAccounts:noop,onCards:noop,onData:noop};
const show=(balance,date,shortfallDate=date,shortfallBalance=balance)=>renderToStaticMarkup(createElement(DailyToday,{...props,model:{
 low:{balance,date,shortfallDate,shortfallBalance}, totalCash:500,storageTotal:0,rows:[],paymentForecastEntries:[],funding:[],today:'2026-12-26'
}}));
const negative=show(-4000.25,'2027-01-05','2027-01-03',-200);
assert.match(negative,/daily-balance-shortfall/);
assert.match(negative,/id="fLineSafeToSpend">-4,000\.25</);
assert.match(negative,/Shortfall starts Jan 3.*-200 EGP.*Lowest projected balance on Jan 5/);
assert.match(show(-0.01,null),/id="fLineSafeToSpend">-0\.01</);
assert.match(show(-0.01,null),/Shortfall starts today/);
const zero=show(0,null);
assert.match(zero,/id="fLineSafeToSpend">0</);
assert.doesNotMatch(zero,/daily-balance-shortfall/);
const positive=show(8000.4,null);
assert.match(positive,/id="fLineSafeToSpend">8,000</);
assert.doesNotMatch(positive,/daily-balance-shortfall/);
console.log('Signed Safe to Spend: negative (including piastres), zero and positive rendering passed.');
