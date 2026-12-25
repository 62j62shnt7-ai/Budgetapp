import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { tsImport } from 'tsx/esm/api';
const { DailyToday } = await tsImport('../src/components/Calendar/DailyToday.tsx', {parentURL:import.meta.url,tsconfig:'tsconfig.app.json'});

const noop=()=>{};
const props={onEntry:noop,onExpense:noop,onPlan:noop,onAccounts:noop,onCards:noop,onData:noop};
const show=(balance,date)=>renderToStaticMarkup(createElement(DailyToday,{...props,model:{
 low:{balance,date}, totalCash:500,storageTotal:0,rows:[],paymentForecastEntries:[],funding:[],today:'2026-12-26'
}}));
const negative=show(-4000.25,'2027-01-05');
assert.match(negative,/daily-balance-shortfall/);
assert.match(negative,/id="fLineSafeToSpend">-4,000\.25</);
assert.match(negative,/Projected shortfall on/);
assert.match(show(-0.01,null),/id="fLineSafeToSpend">-0\.01</);
assert.match(show(-0.01,null),/Projected shortfall on today/);
const zero=show(0,null);
assert.match(zero,/id="fLineSafeToSpend">0</);
assert.doesNotMatch(zero,/daily-balance-shortfall/);
const positive=show(8000.4,null);
assert.match(positive,/id="fLineSafeToSpend">8,000</);
assert.doesNotMatch(positive,/daily-balance-shortfall/);
console.log('Signed Safe to Spend: negative (including piastres), zero and positive rendering passed.');
