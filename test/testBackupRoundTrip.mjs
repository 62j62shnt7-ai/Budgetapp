import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Lightweight in-memory storage for test harness
if (typeof globalThis.localStorage === 'undefined') {
  const storeMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => storeMap.set(k, String(v)),
    removeItem: (k) => storeMap.delete(k),
    clear: () => storeMap.clear(),
    get length() { return storeMap.size; },
    key: (i) => Array.from(storeMap.keys())[i] || null,
  };
}

import { calculateForecast, simulateSpend } from '../src/engine/forecast.ts';
import { useBudgetStore } from '../src/store/useBudgetStore.ts';

const fixture = JSON.parse(readFileSync(new URL('./sample-data.json', import.meta.url), 'utf8'));
const store = () => useBudgetStore.getState();
assert.ok(store().importJSON(JSON.stringify(fixture)));
const state = store();
assert.deepEqual(Object.keys(state.accounts).sort(), ['cib', 'hsbc']);
assert.equal(state.entries.find(e => e.id === 'sample-grocery')?.draws?.[0]?.amount, 40);
const before = JSON.parse(state.exportJSON()).data;
assert.ok(store().importJSON(JSON.stringify({app:'budget-control', version:'2.1', data:before})));
const after = JSON.parse(store().exportJSON()).data;
assert.deepEqual(after.accountBalances, before.accountBalances);
assert.deepEqual(after.cashEntries, before.cashEntries);
const opening = Object.values(state.accounts).reduce((sum, account) => sum + account.balance, 0);
assert.equal(opening, 1050);
const forecast = calculateForecast(state.entries, opening, 12);
assert.ok(forecast.length >= 12 && forecast.every(month => Number.isFinite(month.balance)));
const scenario = simulateSpend(state.entries, opening, '2026-10-15', 150);
assert.ok(Number.isFinite(scenario.lowestBalance));
assert.deepEqual(JSON.parse(store().exportJSON()).data, after);
console.log('Synthetic backup: restore, exact entries and balances, forecast and read-only simulation passed.');
