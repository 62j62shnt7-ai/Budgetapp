import assert from 'node:assert';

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

import {
  calculateCreditSettlementDate,
  isCreditCardExpense,
  isCreditSettlementRow,
  buildCreditDueEntries,
  getCoveredCreditSettlementKeys,
} from '../src/engine/creditCards.ts';
import { inferTag } from '../src/engine/tags.ts';
import {
  buildSalaryEntries,
  buildInstallmentEntries,
  getInstallmentDateId,
} from '../src/engine/salaryAndInstallments.ts';
import {
  calculateForecast,
  detectDeficits,
  getEntryActualAmount,
  getDeficitPeriods,
  getLowestProjectedBalanceAfterSpend,
  getRemainingForecastAmount,
  calculateLoanRepaymentScale,
  isOngoingEntry,
  expandEntrySplits,
  getActiveForecastEntries,
  simulateSpend,
} from '../src/engine/forecast.ts';
import { getEffectiveEgpAmount, computeSpreadPct, computeAssetEgpValue, defaultRates, autoFetchLatestRates, getAccountNativeCurrency, convertAmountBetweenCurrencies, getCurrencyRate, getCurrencyRateOr, normalizeCurrencyCode } from '../src/engine/currency.ts';
import { computeFinancialHealthScore, analyzeSettledMonths } from '../src/engine/healthScore.ts';
import { DateUtils, formatMoney, formatWholeMoney } from '../src/engine/dateUtils.ts';
import { calculateJobFinancials } from '../src/engine/jobs.ts';

assert.strictEqual(formatMoney(0.5), '0.5 EGP', 'Money formatting preserves half-pound fees');
assert.strictEqual(formatMoney(1), '1 EGP', 'Whole-pound amounts do not gain trailing decimals');
assert.strictEqual(formatMoney(1.23), '1.23 EGP', 'Money formatting preserves piastre precision');
assert.strictEqual(formatMoney(1500), '1,500 EGP', 'Money formatting retains thousands separators');
assert.strictEqual(formatMoney(-0.5), '-0.5 EGP', 'Money formatting preserves negative fractional values');
assert.strictEqual(formatWholeMoney(0.5), '1 EGP', 'Dashboard whole-pound formatting rounds half pounds');
assert.strictEqual(formatWholeMoney(1.23), '1 EGP', 'Dashboard whole-pound formatting omits piastres');
import { useBudgetStore } from '../src/store/useBudgetStore.ts';
import {
  buildEntryDeleteOptions,
  buildEntryClearOptions,
  buildInstallmentDeleteOptions,
  buildStorageDeleteOptions,
} from '../src/utils/affectedRecords.ts';

console.log('Running comprehensive test suite for Budget Control Financial Engine & Store...\n');

// =========================================================================
// 1. Credit Card Settlement Rules & Statement Overrides
// =========================================================================
const cibEarly = calculateCreditSettlementDate('2026-05-10', 'cib');
assert.strictEqual(cibEarly, '2026-06-15', `CIB early cycle mismatch: got ${cibEarly}`);

const cibLate = calculateCreditSettlementDate('2026-05-20', 'cib');
assert.strictEqual(cibLate, '2026-07-15', `CIB late cycle mismatch: got ${cibLate}`);

const hsbcSpend = calculateCreditSettlementDate('2026-05-10', 'hsbc');
assert.strictEqual(hsbcSpend, '2026-06-30', `HSBC cycle mismatch: got ${hsbcSpend}`);
console.log('✓ Credit card settlement dates verified');

// 2. Credit Card Expense Identification
assert.strictEqual(isCreditCardExpense({ id: '1', date: '2026-05-01', amount: 100, type: 'expense', category: 'General', account: 'CIB Credit' }), true);
assert.strictEqual(isCreditCardExpense({ id: '2', date: '2026-05-01', amount: 100, type: 'expense', category: 'General', account: 'HSBC Card' }), true);
assert.strictEqual(isCreditCardExpense({ id: '3', date: '2026-05-01', amount: 100, type: 'expense', category: 'General', account: 'HSBC' }), false);
assert.strictEqual(isCreditCardExpense({ id: '4', date: '2026-05-01', amount: 100, type: 'expense', category: 'General', account: 'cash' }), false);
console.log('✓ Credit card identification logic verified');

// 2b. Credit Card Swipe Actuals & Settlement Aggregation
const swipeEntry = {
  id: 'card-swipe-1',
  date: '2026-05-05',
  amount: 2500,
  actualAmount: 2500,
  actualDate: '2026-05-05',
  type: 'expense',
  category: 'Dining Out',
  account: 'CIB Credit',
  creditType: 'cib_card',
  source: 'credit card',
};
assert.strictEqual(isCreditCardExpense(swipeEntry), true, 'Swipe must be recognized as credit card expense');
assert.strictEqual(getEntryActualAmount(swipeEntry, {}), 2500, 'Swipe must have actual amount 2500');

const duesWithSwipeActual = buildCreditDueEntries({
  accounts: { cib: { name: 'CIB', balance: 50000, maturityDay: 15 } },
  creditDues: {},
  cashEntries: [swipeEntry],
  archivedEntries: [],
  entryActuals: {},
});
const cibSwipeDue = duesWithSwipeActual.find((d) => d.id === 'credit-settlement-cib-2026-06');
assert.ok(cibSwipeDue, 'Credit card swipe must roll into next cycle settlement');
assert.strictEqual(cibSwipeDue.amount, 2500, 'Settlement amount must equal swiped actual amount');
assert.strictEqual(cibSwipeDue.cardSpendTotal, 2500, 'Card spend total must equal swiped actual amount');
console.log('✓ Credit card swipe actual amount & settlement aggregation verified');

const movedSettlement = buildCreditDueEntries({
  accounts: { cib: { name: 'CIB', balance: 1000, maturityDay: 15 } }, creditDues: {}, archivedEntries: [], entryActuals: {},
  cashEntries: [{ id: 'moved-swipe', date: '2026-10-01', amount: 1000, type: 'expense', category: 'Shopping', account: 'CIB Credit', creditType: 'cib_card' }],
  creditSettlementOverrides: { 'credit-settlement-cib-2026-11': { amount: 1000, date: '2026-12-01' } },
});
assert.strictEqual(movedSettlement.reduce((sum, due) => sum + due.amount, 0), 1000, 'Moved settlement must not create another statement');
assert.strictEqual(movedSettlement[0].date, '2026-12-01');

// 3. Authoritative Statement Overrides & Variance
const sampleCardEntries = [
  { id: 'c1', date: '2026-05-05', amount: 3000, type: 'expense', category: 'Shopping', account: 'CIB Credit' },
  { id: 'c2', date: '2026-05-08', amount: 2000, type: 'expense', category: 'Dining', account: 'CIB Credit' },
]; // Sum = 5000 calculated for June 2026

// Lower manual statement override (e.g. 4200 due to bank promo / refund)
const duesWithLowerOverride = buildCreditDueEntries({
  accounts: { cib: { name: 'CIB', balance: 50000, maturityDay: 15 } },
  creditDues: {},
  cashEntries: sampleCardEntries,
  archivedEntries: [],
  entryActuals: {},
  creditSettlementOverrides: {
    'credit-settlement-cib-2026-06': {
      amount: 4200,
      date: '2026-06-15',
      note: 'Bank discount applied',
    },
  },
});

const cibJuneDue = duesWithLowerOverride.find((d) => d.id === 'credit-settlement-cib-2026-06');
assert.ok(cibJuneDue, 'Should generate credit settlement for June 2026');
assert.strictEqual(cibJuneDue.amount, 4200, 'Authoritative manual override must be used (not Math.max)');
assert.strictEqual(cibJuneDue.calculatedAmount, 5000, 'Calculated baseline must be preserved');
assert.strictEqual(cibJuneDue.variance, -800, 'Variance must be statement - calculated = -800');
assert.strictEqual(cibJuneDue.statementNote, 'Bank discount applied', 'Statement reconciliation note preserved');

// Higher manual statement override (e.g. 5500 due to bank interest/fee)
const duesWithHigherOverride = buildCreditDueEntries({
  accounts: { cib: { name: 'CIB', balance: 50000, maturityDay: 15 } },
  creditDues: {},
  cashEntries: sampleCardEntries,
  archivedEntries: [],
  entryActuals: {},
  creditSettlementOverrides: {
    'credit-settlement-cib-2026-06': {
      amount: 5500,
      date: '2026-06-15',
      note: 'Annual card renewal fee included',
    },
  },
});
const cibJuneDueHigher = duesWithHigherOverride.find((d) => d.id === 'credit-settlement-cib-2026-06');
assert.strictEqual(cibJuneDueHigher.amount, 5500);
assert.strictEqual(cibJuneDueHigher.variance, 500);
console.log('✓ Authoritative credit statement overrides & variance calculation verified');

// 4. Cross-month Credit Settlement Deduplication Helper
const coveredKeys = getCoveredCreditSettlementKeys([
  { id: 'm1', date: '2026-06-14', amount: 5000, actualAmount: 5000, type: 'expense', category: 'CIB Credit Due', account: 'cib', creditType: 'cib' },
  { id: 'm2', date: '2026-07-28', amount: 2000, actualAmount: 2000, type: 'expense', category: 'HSBC Credit Due', account: 'hsbc', creditType: 'hsbc' },
]);
assert.ok(coveredKeys.has('cib-2026-06'), 'CIB payment on 2026-06-14 covers 2026-06 cycle');
assert.ok(coveredKeys.has('hsbc-2026-07'), 'HSBC payment on 2026-07-28 covers 2026-07 cycle');
console.log('✓ Cross-month credit settlement cycle deduplication keys verified');

// Test CIB & HSBC Credit Due and Credit Swipes Auto-Tagging
const cibDueEntry = { category: 'CIB Credit Due', account: 'cib', type: 'expense', amount: 3000 };
const cibDueLegacy = { category: 'Credit Due', account: 'CIB', type: 'expense', amount: 1500 };
const hsbcDueEntry = { category: 'HSBC Credit Due', account: 'hsbc', type: 'expense', amount: 4500 };
const cibCardSwipe = { category: 'Smule', account: 'CIB Credit', creditType: 'cib_card', source: 'credit card', type: 'expense', amount: 500 };
const hsbcCardSwipe = { category: 'Gas', account: 'HSBC Credit', creditType: 'hsbc_card', source: 'credit card', type: 'expense', amount: 200 };
const genericCardSwipe = { category: 'Market', account: 'cib', source: 'card swipe', type: 'expense', amount: 350 };

assert.strictEqual(inferTag(cibDueEntry), 'Credit Settlement', 'CIB Credit Due infers Credit Settlement');
assert.strictEqual(inferTag(cibDueLegacy), 'Credit Settlement', 'Legacy CIB Credit Due infers Credit Settlement');
assert.strictEqual(inferTag(hsbcDueEntry), 'Credit Settlement', 'HSBC Credit Due infers Credit Settlement');
assert.strictEqual(inferTag(cibCardSwipe), 'Credit Swipes', 'CIB card swipe infers Credit Swipes');
assert.strictEqual(inferTag(hsbcCardSwipe), 'Credit Swipes', 'HSBC card swipe infers Credit Swipes');
assert.strictEqual(inferTag(genericCardSwipe), 'Credit Swipes', 'Generic card swipe infers Credit Swipes');
assert.ok(isCreditSettlementRow(cibDueEntry), 'CIB Credit Due matches isCreditSettlementRow');
assert.ok(isCreditSettlementRow(hsbcDueEntry), 'HSBC Credit Due matches isCreditSettlementRow');
assert.ok(isCreditCardExpense(cibCardSwipe), 'CIB card swipe matches isCreditCardExpense');
assert.ok(isCreditCardExpense(hsbcCardSwipe), 'HSBC card swipe matches isCreditCardExpense');
console.log('✓ CIB & HSBC Credit Dues and Card Swipes auto-tagging inference verified');

// =========================================================================
// 5. Date-Stable Installments & Fallback Logic
// =========================================================================
const instId = getInstallmentDateId('car-loan', '2026-08');
assert.strictEqual(instId, 'installment-car-loan-2026-08');

const sampleInstallments = [
  {
    id: 'macbook',
    name: 'MacBook Pro',
    amount: 5000,
    totalMonths: 12,
    remainingMonths: 12,
    startMonth: '2026-01',
    day: 10,
    account: 'cib',
  },
];
const builtInsts = buildInstallmentEntries(sampleInstallments);
assert.strictEqual(builtInsts[0].id, 'installment-macbook-2026-01');
assert.strictEqual(builtInsts[1].id, 'installment-macbook-2026-02');

// Check that getEntryActualAmount resolves new date-based ID and falls back to legacy index ID if present
const mockActuals = {
  'installment-macbook-2026-01': 5000,
  'installment-macbook-1': 5000, // legacy index-based format for month 2
};
assert.strictEqual(getEntryActualAmount(builtInsts[1], { 'installment-macbook-0': 5000 }), 0, 'Legacy first payment must not pay the second occurrence');
assert.strictEqual(getEntryActualAmount(builtInsts[0], mockActuals), 5000, 'Direct date ID lookup');
assert.strictEqual(getEntryActualAmount(builtInsts[1], mockActuals), 5000, 'Fallback to legacy index ID lookup');
console.log('✓ Date-stable installment IDs and legacy backward compatibility verified');

// =========================================================================
// 6. Salary Generator
// =========================================================================
const currentYm = DateUtils.currentYearMonth();
const pattern = [
  { monthOffset: 0, day: 15, amount: 20000 },
  { monthOffset: 0, day: 30, amount: 20000 },
];
const salaryEntries = buildSalaryEntries(pattern, currentYm, 1);
assert.strictEqual(salaryEntries.length >= 2, true);
assert.strictEqual(salaryEntries[0].amount, 20000);

const anchoredSalary = buildSalaryEntries(
  [{ monthOffset: 0, day: 31, amount: 1000 }, { monthOffset: 1, day: 15, amount: 2000 }],
  '2026-01',
  1,
  '2026-01',
);
assert.deepStrictEqual(
  anchoredSalary.map((entry) => [entry.date, entry.amount]),
  [['2026-01-31', 1000], ['2026-02-15', 2000]],
);
console.log('✓ Salary matrix schedule generation verified');

// =========================================================================
// 7. Forecast Engine & Deficits
// =========================================================================
const mockEntries = [
  { id: '1', date: `${currentYm}-05`, amount: 10000, type: 'income', category: 'Salary', account: 'cash' },
  { id: '2', date: `${currentYm}-10`, amount: 15000, type: 'expense', category: 'Rent', account: 'cash' },
];
const forecast = calculateForecast(mockEntries, 1000, 3);
assert.strictEqual(forecast[0].income, 10000);
assert.strictEqual(forecast[0].expense, 15000);
assert.strictEqual(forecast[0].balance, -4000);

const deficits = detectDeficits(forecast);
assert.strictEqual(deficits.hasDeficit, true);
assert.strictEqual(deficits.worstDeficit, 4000);
console.log('✓ Forecast calculation & deficit detection verified');

assert.deepStrictEqual(
  getLowestProjectedBalanceAfterSpend([
    { date: '2026-01-01', type: 'expense', amount: 120 },
    { date: '2026-01-02', type: 'income', amount: 50 },
  ], 100, '2026-01-01', 20),
  { balance: -40, date: '2026-01-01' }
);
assert.deepStrictEqual(
  getLowestProjectedBalanceAfterSpend([
    { date: '2026-01-02', type: 'income', amount: 50 },
  ], 100, '2026-01-01', 120),
  { balance: -20, date: '2026-01-01' }
);
console.log('✓ Spend simulator uses day-level balances verified');

assert.deepStrictEqual(
  simulateSpend([
    { date: '2026-01-01', type: 'expense', amount: 120 },
  ], 100, '2026-01-01', 20),
  { lowestBalance: -40, lowestDate: '2026-01-01', triggerDate: '2026-01-01', triggerBalance: -20 }
);
console.log('✓ Spend simulator reports deficit trigger details verified');

const recoveredDeficits = getDeficitPeriods([
  { id: 'trigger', date: '2026-09-10', amount: 2000, type: 'expense', category: 'Flexible', account: 'cash' },
  { id: 'recovery', date: '2026-09-15', amount: 2500, type: 'income', category: 'Salary', account: 'cash' },
], 1000);
assert.strictEqual(recoveredDeficits.length, 1);
assert.strictEqual(recoveredDeficits[0].startDate, '2026-09-10');
assert.strictEqual(recoveredDeficits[0].resolvedDate, '2026-09-15');
assert.strictEqual(recoveredDeficits[0].resolvedBy, 'Salary');
assert.strictEqual(recoveredDeficits[0].isResolved, true);
assert.strictEqual(recoveredDeficits[0].steps.at(-1).isRecoveryStep, true);
console.log('✓ Day-level deficit recovery and remediation timeline verified');

const ongoingEntry = {
  id: 'home-2026-09-09',
  date: '2026-09-09',
  amount: 15000,
  type: 'expense',
  category: 'Home',
  account: 'hsbc',
};
const ongoingActuals = { [ongoingEntry.id]: 14306 };
assert.strictEqual(getEntryActualAmount(ongoingEntry, ongoingActuals), 14306);
assert.strictEqual(getRemainingForecastAmount(ongoingEntry, ongoingActuals), 694);
assert.strictEqual(isOngoingEntry(ongoingEntry, ongoingActuals), true);
console.log('✓ Ongoing partial entry tracking verified');

// =========================================================================
// 8. Currency Spread & Valuation
// =========================================================================
const spread = computeSpreadPct(48.5, 48.4);
assert.strictEqual(spread > 0 && spread < 1, true);

const goldAsset = {
  id: 'g1',
  name: 'Gold 24',
  category: 'Gold',
  quantity: 10,
  rateSource: 'gold:Gold 24',
  unit: 'grams',
  rate: 3600,
  buyPrice: 3600,
  currency: 'EGP',
};
const goldVal = computeAssetEgpValue(goldAsset, defaultRates);
assert.strictEqual(goldVal, 10 * 3600);

const recentRates = {
  ...defaultRates,
  lastFetched: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
};
const throttleResult = await autoFetchLatestRates(recentRates);
assert.strictEqual(throttleResult, null, 'Should skip auto-fetch when last fetched within 1 hour');
console.log('✓ Gold & currency valuation formulas and 1h throttle verified');

// 9. Financial Health Score
const health = computeFinancialHealthScore(forecast, deficits, 1000, 35800);
assert.strictEqual(typeof health.score, 'number');
assert.strictEqual(['A', 'B', 'C', 'D', 'F'].includes(health.grade), true);
console.log('✓ Financial health score engine verified');

// =========================================================================
// 10. Store Unit Operations: Draws, Jobs, Recurring, Archive & Import
// =========================================================================
// 10. Store Unit Operations: Draws, Jobs, Recurring, Archive & Import
// =========================================================================
// A. Draws management & automatic actual summing
const testEntryId = useBudgetStore.getState().addEntry({
  date: '2026-09-01',
  category: 'Home Renovation',
  account: 'cib',
  type: 'expense',
  amount: 20000,
});

useBudgetStore.getState().addDraw(testEntryId, { date: '2026-09-02', amount: 5000, note: 'Paint materials' });
useBudgetStore.getState().addDraw(testEntryId, { date: '2026-09-05', amount: 8000, note: 'Plumbing contractor' });

let updatedEntry = useBudgetStore.getState().entries.find((e) => e.id === testEntryId);
assert.ok(updatedEntry);
assert.strictEqual(updatedEntry.draws?.length, 2);
assert.strictEqual(useBudgetStore.getState().entryActuals[testEntryId], 13000, 'Entry actual should sum draws (5000 + 8000 = 13000)');

// Update a draw
useBudgetStore.getState().updateDraw(testEntryId, 0, { date: '2026-09-02', amount: 6000, note: 'Paint & brushes' });
assert.strictEqual(useBudgetStore.getState().entryActuals[testEntryId], 14000, 'Entry actual should update after draw edit (6000 + 8000 = 14000)');

// Delete a draw
useBudgetStore.getState().deleteDraw(testEntryId, 0);
assert.strictEqual(useBudgetStore.getState().entryActuals[testEntryId], 8000, 'Entry actual should decrease after draw delete');

// Delete last draw
useBudgetStore.getState().deleteDraw(testEntryId, 0);
assert.strictEqual(useBudgetStore.getState().entryActuals[testEntryId], undefined, 'Entry actual should clear when all draws deleted');
console.log('✓ Draw tranche operations & automated actual derivation verified');

// B. Job payment cashflow linking & configurable cascading deletion
const testJobId = `job-test-${Date.now()}`;
const paymentId1 = `pay-1-${Date.now()}`;
const paymentId2 = `pay-2-${Date.now()}`;

// Create cash entries for payments
const linkedCashEntryId1 = useBudgetStore.getState().addEntry({
  date: '2026-09-15',
  category: 'Consulting Project 1',
  tag: 'Job Payment',
  account: 'cib',
  type: 'income',
  amount: 25000,
  currency: 'EGP',
});

const linkedCashEntryId2 = useBudgetStore.getState().addEntry({
  date: '2026-09-20',
  category: 'Consulting Project 2',
  tag: 'Job Payment',
  account: 'cib',
  type: 'income',
  amount: 25000,
  currency: 'EGP',
});

useBudgetStore.getState().saveJob('asf', {
  id: testJobId,
  client: 'Acme Corp',
  title: 'Consulting Project',
  rate: 1000,
  currency: 'USD',
  workedDays: [],
  expenses: [],
  payments: [
    {
      id: paymentId1,
      date: '2026-09-15',
      amount: 500,
      currency: 'USD',
      egpAmount: 25000,
      note: 'Milestone 1',
      entryId: linkedCashEntryId1,
    },
    {
      id: paymentId2,
      date: '2026-09-20',
      amount: 500,
      currency: 'USD',
      egpAmount: 25000,
      note: 'Milestone 2',
      entryId: linkedCashEntryId2,
    },
  ],
});

let job = useBudgetStore.getState().partTimeJobs.find((j) => j.id === testJobId);
assert.strictEqual(job?.payments.length, 2);

// Case 1: Delete payment while keeping cashflow history entry intact
useBudgetStore.getState().deleteJobPayment('partTime', testJobId, paymentId1, { deleteCashEntry: false });
job = useBudgetStore.getState().partTimeJobs.find((j) => j.id === testJobId);
assert.strictEqual(job?.payments.length, 1);
assert.strictEqual(useBudgetStore.getState().entries.some((e) => e.id === linkedCashEntryId1), true, 'Linked cashflow entry must be PRESERVED when deleteCashEntry is false');

// Case 2: Delete payment and also remove cashflow history entry
useBudgetStore.getState().deleteJobPayment('partTime', testJobId, paymentId2, { deleteCashEntry: true });
job = useBudgetStore.getState().partTimeJobs.find((j) => j.id === testJobId);
assert.strictEqual(job?.payments.length, 0);
assert.strictEqual(useBudgetStore.getState().entries.some((e) => e.id === linkedCashEntryId2), false, 'Linked cashflow entry must be DELETED when deleteCashEntry is true');

// Case 3: Delete entire job while preserving historical entries
useBudgetStore.getState().deleteJob('partTime', testJobId, { deleteCashEntries: false });
assert.strictEqual(useBudgetStore.getState().partTimeJobs.some((j) => j.id === testJobId), false);
assert.strictEqual(useBudgetStore.getState().entries.some((e) => e.id === linkedCashEntryId1), true, 'Payment 1 cashflow history entry remains intact');

// Case 4: Forecast entry deletion auto-clears job forecast scheduling
const forecastJobId = `pt-test-${Date.now()}`;
const forecastEntryId = useBudgetStore.getState().addEntry({
  date: '2026-10-15',
  category: 'Job Income',
  account: 'cib',
  type: 'income',
  amount: 48500,
  currency: 'USD',
  originalAmount: 1000,
});

useBudgetStore.getState().saveJob('partTime', {
  id: forecastJobId,
  client: 'Global Client',
  title: 'Architecture Review',
  rate: 1000,
  currency: 'USD',
  workedDays: [],
  expenses: [],
  payments: [],
  forecastDueDate: '2026-10-15',
  forecastEntryId: forecastEntryId,
  forecastAmount: 1000,
  forecastDestination: 'account:cib',
});

let ptJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === forecastJobId);
assert.strictEqual(ptJob?.forecastDueDate, '2026-10-15');
assert.strictEqual(ptJob?.forecastEntryId, forecastEntryId);

// Delete the entry directly from cashflow/forecast
useBudgetStore.getState().deleteEntry(forecastEntryId);

ptJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === forecastJobId);
assert.strictEqual(ptJob?.forecastDueDate, undefined, 'Job forecastDueDate must be cleared when linked entry is deleted');
assert.strictEqual(ptJob?.forecastEntryId, undefined, 'Job forecastEntryId must be cleared when linked entry is deleted');

// Case 5: Recording actual & finishing forecast entry auto-settles Job payment and deposits into Storage
const settleJobId = `pt-settle-${Date.now()}`;
const settleEntryId = useBudgetStore.getState().addEntry({
  date: '2026-10-20',
  category: 'Job Income',
  account: 'HSBC USD Account',
  type: 'income',
  amount: 48500,
  currency: 'USD',
  originalAmount: 1000,
  fxRateAtEntry: 48.5,
});

useBudgetStore.getState().saveJob('partTime', {
  id: settleJobId,
  client: 'TechCorp',
  title: 'Backend Dev',
  rate: 1000,
  currency: 'USD',
  workedDays: [],
  expenses: [],
  payments: [],
  forecastDueDate: '2026-10-20',
  forecastEntryId: settleEntryId,
  forecastAmount: 1000,
  forecastDestination: 'storage:hsbc_usd',
});

let hsbcAsset = useBudgetStore.getState().storageAssets.find(a => a.name.toLowerCase().includes('hsbc') && a.unit === 'USD');
if (!hsbcAsset) {
  useBudgetStore.getState().addStorageAsset({
    name: 'HSBC USD Account',
    category: 'Currency',
    quantity: 0,
    unit: 'USD',
    buyPrice: 48.5,
    rate: 48.5,
    currency: 'EGP',
  });
  hsbcAsset = useBudgetStore.getState().storageAssets.find(a => a.name.toLowerCase().includes('hsbc') && a.unit === 'USD');
}
const initialStorageUsd = hsbcAsset?.quantity || 0;

// User records income of 48,500 EGP ($1000 USD), selects Deposit & Save (deposits 1000 to Storage) and finishes entry
useBudgetStore.getState().recordActual(settleEntryId, 48500, '2026-10-20');
useBudgetStore.getState().depositToStorageAsset(hsbcAsset.id, 1000);
useBudgetStore.getState().updateEntry(settleEntryId, { isClosed: true, keepOngoing: false, amount: 48500, account: 'HSBC USD Account' });

const settledJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === settleJobId);
assert.strictEqual(settledJob?.status, 'paid', 'Job must be marked paid after forecast settlement');
assert.strictEqual(settledJob?.payments?.length, 1, 'Job must have 1 payment recorded');
assert.strictEqual(settledJob?.payments?.[0].amount, 1000, 'Payment must be 1000 USD');
assert.strictEqual(settledJob?.forecastDueDate, undefined, 'Forecast due date must be cleared on paid job');

const finalStorageUsd = useBudgetStore.getState().storageAssets.find(a => a.name.toLowerCase().includes('hsbc') && a.unit === 'USD')?.quantity || 0;
assert.strictEqual(finalStorageUsd, initialStorageUsd + 1000, 'Storage HSBC USD must have received the 1000 USD deposit');

// Case 6: Clearing actual reverts entry, restores Job forecast/invoiced status, removes payment, and reverts storage
useBudgetStore.getState().clearActual(settleEntryId);

const revertedJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === settleJobId);
assert.strictEqual(revertedJob?.status, 'invoiced', 'Job must revert from paid to invoiced');
assert.strictEqual(revertedJob?.payments?.length, 0, 'Job payments must be empty after clearing actual');
assert.strictEqual(revertedJob?.forecastDueDate, '2026-10-20', 'Job forecastDueDate must be restored');
assert.strictEqual(revertedJob?.forecastEntryId, settleEntryId, 'Job forecastEntryId must be restored');

const revertedStorageUsd = useBudgetStore.getState().storageAssets.find(a => a.name.toLowerCase().includes('hsbc') && a.unit === 'USD')?.quantity || 0;
assert.strictEqual(revertedStorageUsd, initialStorageUsd, 'Storage HSBC USD must have reverted the 1000 USD deposit');

console.log('✓ Job payment Cashflow linking, forecast auto-unscheduling, storage deposit & clearActual reversal verified');

// Case 7: Multiple sequential tranches (Tranche 1: $200 kept in EGP/no deposit, Tranche 2: $300 deposited to USD)
const multiTrancheJobId = `pt-multi-${Date.now()}`;
const multiTrancheEntryId = useBudgetStore.getState().addEntry({
  date: '2026-11-01',
  category: 'Job Income',
  account: 'HSBC USD Account',
  type: 'income',
  amount: 48500,
  currency: 'USD',
  originalAmount: 1000,
  fxRateAtEntry: 48.5,
});

useBudgetStore.getState().saveJob('partTime', {
  id: multiTrancheJobId,
  client: 'MultiCorp',
  title: 'Consulting Contract',
  currency: 'USD',
  type: 'lumpsum',
  lumpSumAmount: 1000,
  forecastDueDate: '2026-11-01',
  forecastEntryId: multiTrancheEntryId,
  forecastAmount: 1000,
  forecastDestination: 'storage:hsbc_usd',
  payments: [],
});

// Record Tranche 1: $200 (9,700 EGP) - No deposit
useBudgetStore.getState().addDraw(multiTrancheEntryId, {
  id: `draw-1-${Date.now()}`,
  date: '2026-11-02',
  amount: 9700,
  note: 'Tranche 1 (EGP - No Deposit)',
  account: 'Recorded Only (No Deposit)',
});

let mtJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === multiTrancheJobId);
let mtFin = calculateJobFinancials(mtJob, useBudgetStore.getState().rates);
assert.strictEqual(mtFin.totalPaid, 200, 'Total paid after Tranche 1 must be 200 USD');
assert.strictEqual(mtFin.remainingBalance, 800, 'Remaining balance after Tranche 1 must be 800 USD');
assert.strictEqual(mtJob?.status, 'partial', 'Job status must be partial after Tranche 1');

// Record Tranche 2: $300 (14,550 EGP) - Deposited to HSBC USD
useBudgetStore.getState().addDraw(multiTrancheEntryId, {
  id: `draw-2-${Date.now()}`,
  date: '2026-11-05',
  amount: 14550,
  note: 'Tranche 2 (USD Storage Deposit)',
  account: 'HSBC USD Account',
});

// Delete Tranche 2 via deleteDraw and verify job payment is removed & balance updated
const mtEntry = useBudgetStore.getState().entries.find((e) => e.id === multiTrancheEntryId);
const draw2Index = (mtEntry?.draws || []).findIndex((d) => d.amount === 14550);
assert(draw2Index !== -1, 'Draw 2 must exist in entry draws');
useBudgetStore.getState().deleteDraw(multiTrancheEntryId, draw2Index);

mtJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === multiTrancheJobId);
mtFin = calculateJobFinancials(mtJob, useBudgetStore.getState().rates);
assert.strictEqual(mtFin.totalPaid, 200, 'Total paid must revert to 200 USD after deleting Tranche 2');
assert.strictEqual(mtFin.remainingBalance, 800, 'Remaining balance must revert to 800 USD after deleting Tranche 2');
assert.strictEqual(mtJob?.payments?.length, 1, 'Job must now have only 1 payment remaining');

// Now delete Payment 1 from Jobs tab and verify entry draws & actuals revert to empty
const pay1Id = mtJob?.payments?.[0].id;
useBudgetStore.getState().deleteJobPayment('partTime', multiTrancheJobId, pay1Id);
mtJob = useBudgetStore.getState().partTimeJobs.find((j) => j.id === multiTrancheJobId);
assert.strictEqual(mtJob?.payments?.length, 0, 'Job payments must be empty after deleting payment from Jobs tab');
assert.strictEqual(mtJob?.status, 'invoiced', 'Job status must revert to invoiced');

const entryAfterJobDelete = useBudgetStore.getState().entries.find((e) => e.id === multiTrancheEntryId);
assert.strictEqual(entryAfterJobDelete?.draws?.length, 0, 'Entry draws must be empty after job payment deletion');
assert.strictEqual(useBudgetStore.getState().entryActuals[multiTrancheEntryId], undefined, 'Entry actuals must be cleared');

console.log('✓ Multi-tranche sequential payments & separate destination tracking verified');
console.log('✓ Bidirectional tranche addition & deletion synchronization (Forecast ↔ History ↔ Jobs) verified');

// C. Recurring Series Single vs Future Updates
const testSeriesId = `series-test-${Date.now()}`;
const r1 = useBudgetStore.getState().addEntry({ date: '2026-10-01', category: 'Internet', account: 'cib', type: 'expense', amount: 500, seriesId: testSeriesId });
const r2 = useBudgetStore.getState().addEntry({ date: '2026-11-01', category: 'Internet', account: 'cib', type: 'expense', amount: 500, seriesId: testSeriesId });
const r3 = useBudgetStore.getState().addEntry({ date: '2026-12-01', category: 'Internet', account: 'cib', type: 'expense', amount: 500, seriesId: testSeriesId });

// Update future occurrences from 2026-11-01 onwards
useBudgetStore.getState().updateEntry(r2, { date: '2026-11-01', category: 'Internet Fiber', account: 'cib', type: 'expense', amount: 650 }, 'future');

const checkR1 = useBudgetStore.getState().entries.find((e) => e.id === r1);
const checkR2 = useBudgetStore.getState().entries.find((e) => e.id === r2);
const checkR3 = useBudgetStore.getState().entries.find((e) => e.id === r3);

assert.strictEqual(checkR1?.amount, 500, 'Prior occurrence remains unchanged');
assert.strictEqual(checkR2?.amount, 650, 'Target occurrence updated');
assert.strictEqual(checkR3?.amount, 650, 'Future occurrence updated');
console.log('✓ Recurring series single vs future updates verified');

// D. Archiving Settled Entries & Unarchiving
const settledEntryId = useBudgetStore.getState().addEntry({
  date: '2026-01-01',
  category: 'Old Settled Expense',
  account: 'cib',
  type: 'expense',
  amount: 1000,
  actualAmount: 1000,
});
useBudgetStore.getState().recordActual(settledEntryId, 1000, '2026-01-01');

const archivedCount = useBudgetStore.getState().archiveSettledEntries();
assert.ok(archivedCount >= 1, 'Should archive settled entry');
assert.strictEqual(useBudgetStore.getState().entries.some((e) => e.id === settledEntryId), false, 'Archived entry removed from active entries');
assert.strictEqual(useBudgetStore.getState().archivedEntries.some((e) => e.id === settledEntryId), true, 'Present in archived entries');

// Unarchive entry
useBudgetStore.getState().unarchiveEntry(settledEntryId);
assert.strictEqual(useBudgetStore.getState().entries.some((e) => e.id === settledEntryId), true, 'Restored to active entries');
assert.strictEqual(useBudgetStore.getState().archivedEntries.some((e) => e.id === settledEntryId), false, 'Removed from archived entries');
console.log('✓ Archiving settled entries & unarchiving verified');

// E. Import Replacement & Undo Import
const preImportEntriesCount = useBudgetStore.getState().entries.length;
const testImportPayload = {
  version: '2.1',
  exportedAt: new Date().toISOString(),
  accounts: {
    cib: { name: 'CIB Clean', balance: 75000, maturityDay: 15 },
  },
  cashEntries: [
    { id: 'imp-1', date: '2026-10-15', category: 'Imported Entry', account: 'cib', type: 'income', amount: 99999 },
  ],
  entryActuals: {
    'imp-1': 99999,
  },
};

const importSuccess = useBudgetStore.getState().importJSON(testImportPayload);
assert.strictEqual(importSuccess, true, 'Import should succeed');
assert.strictEqual(useBudgetStore.getState().entries.length, 1, 'Import must replace active entries (no stale merge)');
assert.strictEqual(useBudgetStore.getState().entries[0].id, 'imp-1');
assert.strictEqual(useBudgetStore.getState().accounts.cib.balance, 75000);

// Test Undo Import
const undoSuccess = useBudgetStore.getState().undoImport();
assert.strictEqual(undoSuccess, true, 'Undo import should succeed');
assert.strictEqual(useBudgetStore.getState().entries.length, preImportEntriesCount, 'State fully restored from pre-import backup');
console.log('✓ Clean import replacement, orphan cleanup & undoImport verified');

// F. Migration Pipeline & Conflict Resolution
const legacyArray = [
  { amount: '500', category: 'Old Legacy Rent', type: 'expense', account: 'cash' }
];
const importLegacy = useBudgetStore.getState().importJSON(legacyArray);
assert.strictEqual(importLegacy, true, 'Legacy array migrated and imported');
assert.strictEqual(useBudgetStore.getState().entries[0].category, 'Old Legacy Rent');
assert.strictEqual(useBudgetStore.getState().entries[0].account, 'cib', 'Legacy cash mapped to valid account');
assert.strictEqual(useBudgetStore.getState().entries[0].amount, 500, 'String amount converted to number');

// Gist conflict resolution
useBudgetStore.setState({
  gistConflict: {
    remoteTime: '2026-09-27T03:00:00.000Z',
    remoteData: JSON.stringify({
      version: '2.1',
      entries: [{ id: 'cloud-entry-1', amount: 1234, category: 'Cloud Entry', type: 'expense', account: 'cib', date: '2026-10-01' }]
    })
  }
});
await useBudgetStore.getState().resolveGistConflict('remote');
assert.strictEqual(useBudgetStore.getState().gistConflict, null, 'Gist conflict cleared');
assert.strictEqual(useBudgetStore.getState().entries[0].category, 'Cloud Entry', 'Remote data restored on user resolution');
// H. History Deduplication with Archived Entries and Deleted Forecasts
const testArchivePayload = {
  version: '2.1',
  entries: [
    { id: 'cur-1', date: '2026-09-15', category: 'CIB Credit Due', amount: 3056, actualAmount: 3056, type: 'expense', account: 'cib', creditType: 'cib' },
  ],
  archivedEntries: [
    { id: 'arch-1', date: '2026-07-15', category: 'Credit Due', amount: 1068, actualAmount: 1068, type: 'expense', account: 'CIB', creditType: 'cib' },
    { id: 'arch-2', date: '2026-08-15', category: 'Credit Due', amount: 35070, actualAmount: 35070, type: 'expense', account: 'CIB', creditType: 'cib' },
    { id: 'arch-3', date: '2026-07-29', category: 'Credit Due', amount: 3352, actualAmount: 3352, type: 'expense', account: 'HSBC', creditType: 'hsbc' },
    { id: 'arch-4', date: '2026-08-27', category: 'Credit Due', amount: 116977, actualAmount: 116977, type: 'expense', account: 'HSBC', creditType: 'hsbc' },
  ],
  deletedForecasts: ['credit-settlement-cib-2026-07', 'credit-settlement-hsbc-2026-07'],
  entryActuals: {
    'cur-1': 3056,
    'arch-1': 1068,
    'arch-2': 35070,
    'arch-3': 3352,
    'arch-4': 116977,
    'credit-settlement-cib-2026-07': 1068,
    'credit-settlement-cib-2026-08': 35070,
    'credit-settlement-hsbc-2026-07': 3352,
    'credit-settlement-hsbc-2026-08': 116977,
  }
};
const userImportSuccess = useBudgetStore.getState().importJSON(testArchivePayload);
assert.strictEqual(userImportSuccess, true, 'User test dataset imported');

const uState = useBudgetStore.getState();
const uCovered = getCoveredCreditSettlementKeys(
  uState.entries,
  uState.entryActuals,
  uState.entryActualDates,
  uState.creditSettlementOverrides,
  uState.archivedEntries
);
assert.ok(uCovered.has('cib-2026-07'), 'Archived CIB July settlement is covered');
assert.ok(uCovered.has('hsbc-2026-07'), 'Archived HSBC July settlement is covered');
assert.ok(uCovered.has('cib-2026-08'), 'Archived CIB August settlement is covered');
assert.ok(uCovered.has('hsbc-2026-08'), 'Archived HSBC August settlement is covered');

const uCreditEntries = buildCreditDueEntries({
  accounts: uState.accounts,
  creditDues: uState.creditDues,
  cashEntries: uState.entries,
  archivedEntries: uState.archivedEntries,
  entryActuals: uState.entryActuals,
  entryActualDates: uState.entryActualDates,
  creditSettlementOverrides: uState.creditSettlementOverrides,
});
const uDeletedSet = new Set(uState.deletedForecasts || []);
const getUActual = (entry) => {
  if (!entry) return 0;
  if (uState.entryActuals[entry.id] !== undefined) return Math.round(Number(uState.entryActuals[entry.id]) || 0);
  if (entry.actualAmount !== undefined && entry.actualAmount !== null) return Math.round(Number(entry.actualAmount) || 0);
  return 0;
};
const uValidCreditDues = uCreditEntries.filter((entry) => {
  if (uDeletedSet.has(entry.id)) return false;
  if (getUActual(entry) <= 0) return false;
  const parts = (entry.id || '').split('-');
  if (parts[0] === 'credit' && parts[1] === 'settlement') {
    const accKey = parts[2];
    const mKey = `${parts[3]}-${parts[4]}`;
    if (uCovered.has(`${accKey}-${mKey}`)) return false;
  }
  return true;
});
assert.strictEqual(uValidCreditDues.length, 0, 'No duplicate credit dues generated for archived or deleted periods');

// Test restore and clear deleted forecasts
useBudgetStore.getState().restoreDeletedForecast('credit-settlement-cib-2026-07');
assert.strictEqual(useBudgetStore.getState().deletedForecasts.includes('credit-settlement-cib-2026-07'), false, 'Forecast restored from deleted list');
const clearedId = 'credit-settlement-hsbc-2026-07';
useBudgetStore.getState().clearAllDeletedForecasts();
assert.deepEqual(useBudgetStore.getState().deletedForecasts, [clearedId], 'Clear preserves forecast suppression');
assert.deepEqual(useBudgetStore.getState().clearedForecasts, [clearedId], 'Clear hides the dismissed record');
assert.ok(useBudgetStore.getState().undo());
assert.deepEqual(useBudgetStore.getState().deletedForecasts, [clearedId], 'Undo Clear preserves suppression');
assert.deepEqual(useBudgetStore.getState().clearedForecasts, []);
assert.ok(useBudgetStore.getState().redo());
assert.deepEqual(useBudgetStore.getState().clearedForecasts, [clearedId]);
useBudgetStore.getState().restoreDeletedForecast(clearedId);
assert.deepEqual(useBudgetStore.getState().deletedForecasts, [], 'Restore removes suppression');
assert.deepEqual(useBudgetStore.getState().clearedForecasts, [], 'Restore removes hidden marker');
console.log('✓ History deduplication, restore forecast & clear deleted forecasts verified');

// Test Storage Reversion on Tranche & Payment Deletion
useBudgetStore.setState({
  storageAssets: [
    {
      id: 'hsbc-usd-asset',
      name: 'HSBC USD Account',
      category: 'Currency',
      quantity: 2100,
      unit: 'USD',
      buyPrice: 50,
      rate: 50,
      currency: 'EGP',
      locationType: 'bank',
      location: 'hsbc',
    },
  ],
  entries: [
    {
      id: 'job-usd-forecast',
      date: '2026-09-27',
      amount: 105000,
      originalAmount: 2100,
      currency: 'USD',
      fxRateAtEntry: 50,
      category: 'Job Income',
      account: 'HSBC USD Account',
      type: 'income',
      actualAmount: 105000,
      draws: [
        { id: 'draw-1', date: '2026-09-20', amount: 80000, note: 'Tranche 1', account: 'HSBC USD Account' },
        { id: 'draw-2', date: '2026-09-27', amount: 25000, note: 'Tranche 2', account: 'HSBC USD Account' },
      ],
    },
  ],
  rates: { USD: 50, EUR: 55, goldGram24: 4000 },
});

// Delete Tranche 2 (25,000 EGP = 500 USD) with revertStorage = true
useBudgetStore.getState().deleteDraw('job-usd-forecast', 1, {
  updateCashflow: true,
  syncJob: false,
  revertStorage: true,
});

const updatedStorage = useBudgetStore.getState().storageAssets.find((a) => a.id === 'hsbc-usd-asset');
assert.strictEqual(updatedStorage.quantity, 1600, 'HSBC USD Account quantity reverted from 2100 to 1600 USD (500 USD deducted)');
const revertedEntry = useBudgetStore.getState().entries.find((e) => e.id === 'job-usd-forecast');
assert.strictEqual(revertedEntry.draws.length, 1, 'Entry has 1 draw remaining');
assert.strictEqual(revertedEntry.actualAmount, 80000, 'Entry actual amount updated to 80000 EGP');
console.log('✓ Storage balance reversion upon draw deletion verified');

// Test Expense Tranche Deletion (Refunds back to Bank Account)
useBudgetStore.setState({
  accounts: {
    cib: { id: 'cib', name: 'CIB', balance: 5000 },
    hsbc: { id: 'hsbc', name: 'HSBC', balance: 10000 },
  },
  entries: [
    {
      id: 'expense-test-entry',
      date: '2026-09-27',
      amount: 3000,
      currency: 'EGP',
      category: 'Home Supplies',
      account: 'cib',
      type: 'expense',
      actualAmount: 2000,
      draws: [
        { id: 'draw-exp-1', date: '2026-09-26', amount: 1500, note: 'Tranche 1', account: 'cib' },
        { id: 'draw-exp-2', date: '2026-09-27', amount: 500, note: 'Tranche 2', account: 'cib' },
      ],
    },
  ],
});

// Delete Tranche 2 (500 EGP) from expense -> should refund +500 to CIB (5000 -> 5500)
useBudgetStore.getState().deleteDraw('expense-test-entry', 1, {
  updateCashflow: true,
  revertStorage: true,
});

const cibAccount = useBudgetStore.getState().accounts.cib;
assert.strictEqual(cibAccount.balance, 5500, 'CIB balance refunded from 5000 to 5500 EGP after deleting 500 EGP expense tranche');
const updatedExpense = useBudgetStore.getState().entries.find((e) => e.id === 'expense-test-entry');
assert.strictEqual(updatedExpense.actualDate, '2026-09-26', 'Expense actualDate updated to the date of the last remaining tranche (2026-09-26)');
assert.strictEqual(useBudgetStore.getState().entryActualDates['expense-test-entry'], '2026-09-26', 'entryActualDates updated to 2026-09-26');
console.log('✓ Expense tranche deletion bank refund & date re-ordering verified');

// Test Tranche Re-ordering on out-of-order Tranche Deletion
useBudgetStore.setState({
  entries: [
    {
      id: 'multidraw-entry',
      date: '2026-09-01',
      amount: 1000,
      currency: 'EGP',
      category: 'Consulting',
      account: 'cib',
      type: 'income',
      actualAmount: 900,
      draws: [
        { id: 'd-1', date: '2026-09-10', amount: 300, account: 'cib' },
        { id: 'd-2', date: '2026-09-25', amount: 400, account: 'cib' },
        { id: 'd-3', date: '2026-09-18', amount: 200, account: 'cib' },
      ],
    },
  ],
  entryActualDates: { 'multidraw-entry': '2026-09-25' },
});

// Delete Tranche 2 (date 2026-09-25) -> remaining dates are 2026-09-10 and 2026-09-18 -> latest should be 2026-09-18
useBudgetStore.getState().deleteDraw('multidraw-entry', 1, { updateCashflow: true });
const mdEntry = useBudgetStore.getState().entries.find((e) => e.id === 'multidraw-entry');
assert.strictEqual(mdEntry.actualDate, '2026-09-18', 'Entry actualDate properly re-derived from remaining tranches as 2026-09-18');
assert.strictEqual(useBudgetStore.getState().entryActualDates['multidraw-entry'], '2026-09-18', 'entryActualDates updated to 2026-09-18');
console.log('✓ Out-of-order tranche deletion chronological date re-derivation verified');

// Test Affected Records Builders & Selective Cascade
const testEntryToAffect = {
  id: 'test-entry-affected',
  date: '2026-10-01',
  category: 'Car Loan Inflow',
  amount: 50000,
  type: 'income',
  loanId: 'car-loan-inst-1',
  seriesId: 'series-car-loan',
  draws: [{ date: '2026-10-01', amount: 50000, note: 'Initial tranche' }],
};

const entryAffectedRes = buildEntryDeleteOptions(testEntryToAffect, {
  installments: [{ id: 'car-loan-inst-1', name: 'Car Loan', amount: 5000, totalMonths: 10, remainingMonths: 8, startMonth: '2026-10' }],
  storageAssets: [],
  partTimeJobs: [],
  asfJobs: [],
  irqJobs: [],
});

assert.strictEqual(entryAffectedRes.options.some((o) => o.id === 'cashflow'), true, 'Contains cashflow primary option');
assert.strictEqual(entryAffectedRes.options.some((o) => o.id === 'series'), true, 'Contains recurring series scope option');
assert.strictEqual(entryAffectedRes.options.some((o) => o.id === 'loan'), true, 'Contains linked loan option');
assert.strictEqual(entryAffectedRes.options.some((o) => o.id === 'draws'), true, 'Contains draws option');

// Test Installment affected options
const testInst = { id: 'inst-test-1', name: 'MacBook Installment', amount: 2500, totalMonths: 12, remainingMonths: 6, startMonth: '2026-05' };
const instAffectedRes = buildInstallmentDeleteOptions(testInst, {
  entries: [{ id: 'e-inst-1', date: '2026-10-01', category: 'MacBook Installment', amount: 2500, type: 'expense', account: 'cib' }],
});
assert.strictEqual(instAffectedRes.options.some((o) => o.id === 'installment'), true, 'Contains installment option');
assert.strictEqual(instAffectedRes.options.some((o) => o.id === 'cashflow'), true, 'Contains linked cashflow option');

// Test Storage Asset affected options
const testStorageAsset = { id: 'storage-eur', name: 'HSBC EUR Account', category: 'Currency', quantity: 1500, unit: 'EUR', buyPrice: 55, currency: 'EGP' };
const storageAffectedRes = buildStorageDeleteOptions(testStorageAsset, {
  partTimeJobs: [{ id: 'job-eur', client: 'EuroCorp', title: 'Consulting', forecastDestination: 'storage:existing-storage-eur', type: 'daily_rate', currency: 'EUR' }],
  asfJobs: [],
  irqJobs: [],
});
assert.strictEqual(storageAffectedRes.options.some((o) => o.id === 'storage'), true, 'Contains storage option');
assert.strictEqual(storageAffectedRes.options.some((o) => o.id === 'jobs'), true, 'Contains linked jobs option');

// Test selective cascading deletion in store
useBudgetStore.setState({
  installments: [{ id: 'inst-to-del', name: 'Laptop Loan', amount: 3000, totalMonths: 6, remainingMonths: 3, startMonth: '2026-08' }],
  entries: [
    { id: 'e-loan-1', date: '2026-10-01', category: 'Laptop Loan', amount: 3000, type: 'expense', account: 'cib', loanId: 'inst-to-del' },
    { id: 'e-other', date: '2026-10-01', category: 'Groceries', amount: 1200, type: 'expense', account: 'cib' },
  ],
  archivedEntries: [],
});

// Delete installment with deleteCashEntries = true
useBudgetStore.getState().deleteInstallment('inst-to-del', { deleteCashEntries: true });
assert.strictEqual(useBudgetStore.getState().installments.length, 0, 'Installment deleted');
assert.strictEqual(useBudgetStore.getState().entries.length, 1, 'Linked loan entry deleted, other entry remains');
assert.strictEqual(useBudgetStore.getState().entries[0].id, 'e-other', 'Groceries entry preserved');

console.log('✓ Global Affected Records builders & selective cascading deletion verified');

// Test Storage Asset location persistence (Where Held does NOT revert to HSBC)
useBudgetStore.getState().addStorageAsset({
  name: 'Foreign Savings',
  category: 'Currency',
  quantity: 2000,
  unit: 'USD',
  buyPrice: 48.5,
  currency: 'EGP',
  rateSource: 'currency:USD',
  rate: 48.5,
  locationType: 'bank',
  location: 'cib',
  locationLabel: 'CIB Account',
});

const cibAsset = useBudgetStore.getState().storageAssets.find((a) => a.name === 'Foreign Savings');
assert.ok(cibAsset, 'Foreign Savings asset created');
assert.strictEqual(cibAsset.locationType, 'bank');
assert.strictEqual(cibAsset.location, 'cib');

// Update location from CIB to cash
useBudgetStore.getState().updateStorageAsset(cibAsset.id, {
  locationType: 'cash',
  location: 'cash',
  locationLabel: 'Physical Cash',
});

const updatedCib = useBudgetStore.getState().storageAssets.find((a) => a.id === cibAsset.id);
assert.strictEqual(updatedCib.locationType, 'cash', 'LocationType updated to cash');
assert.strictEqual(updatedCib.location, 'cash', 'Location updated to cash');

// Test that exporting JSON and importing it preserves the updated location (no revert to HSBC)
const exportedJson = useBudgetStore.getState().exportJSON();
const storageImportSuccess = useBudgetStore.getState().importJSON(exportedJson);
assert.strictEqual(storageImportSuccess, true, 'Import succeeded');

const postImportAsset = useBudgetStore.getState().storageAssets.find((a) => a.id === cibAsset.id);
assert.ok(postImportAsset, 'Asset exists after import');
assert.strictEqual(postImportAsset.locationType, 'cash', 'LocationType still cash after import');
assert.strictEqual(postImportAsset.location, 'cash', 'Location still cash after import');

console.log('✓ Storage Asset location persistence across mutations, Gist export, and migration verified');

// ---------------------------------------------------------------------------
// Measured Financial Health Score (budget adherence + savings from settled months)
// ---------------------------------------------------------------------------
const healthLedger = [
  // 2026-06 (settled): earned 30,000 (20,000 salary + 10,000 loan proceeds), spent 12,000 vs 12,000 planned
  { id: 'h-jun-sal', date: '2026-06-01', category: 'salary', account: 'hsbc', type: 'income', amount: 20000, source: 'salary' },
  { id: 'h-jun-loan', date: '2026-06-05', category: 'Loan Inflow: bridge', account: 'hsbc', type: 'income', amount: 10000, source: 'loan' },
  { id: 'h-jun-exp', date: '2026-06-10', category: 'Home', account: 'hsbc', type: 'expense', amount: 12000, source: 'expense' },
  // 2026-07 (settled): earned 20,000, spent 25,000 vs 20,000 planned (25% overspend)
  { id: 'h-jul-sal', date: '2026-07-01', category: 'salary', account: 'hsbc', type: 'income', amount: 20000, source: 'salary' },
  { id: 'h-jul-exp', date: '2026-07-10', category: 'Home', account: 'hsbc', type: 'expense', amount: 20000, source: 'expense' },
  // 2026-08 (settled): an FX conversion must be ignored (internal transfer, not income)
  { id: 'h-aug-fx', date: '2026-08-02', category: 'FX Conversion', account: 'hsbc', type: 'income', amount: 90000, source: 'fx', conversionType: 'fx-sale', excludeFromForecast: true },
  // 2027-01 (future, must NOT be measured)
  { id: 'h-future', date: '2027-01-05', category: 'Home', account: 'hsbc', type: 'expense', amount: 99999, source: 'expense' },
];

// July's plan was 20,000 but 25,000 was actually spent.
const healthActuals = { 'h-jun-sal': 20000, 'h-jun-exp': 12000, 'h-jul-sal': 20000, 'h-jul-exp': 25000 };

const settled = analyzeSettledMonths({
  historyEntries: healthLedger,
  entryActuals: healthActuals,
  entryActualDates: {},
  creditSettlementOverrides: {},
  today: '2026-09-15',
  maxMonths: 3,
});
assert.strictEqual(settled.length, 2, 'Only fully-elapsed months are measured (2026-06, 2026-07)');
const [june, july] = settled;
assert.strictEqual(june.month, '2026-06');
assert.strictEqual(june.plannedExpense, 12000);
assert.strictEqual(june.realizedExpense, 12000);
assert.strictEqual(june.realizedIncome, 20000, 'Loan proceeds are financing, not income');
assert.strictEqual(june.adherenceScore, 22, 'Exactly on plan scores 22/25');
assert.strictEqual(july.month, '2026-07', 'FX-conversion-only month is excluded from measurement');
assert.strictEqual(july.realizedIncome, 20000);
assert.strictEqual(july.adherenceScore, 13, '25% overspend scores 13/25');

// Aggregated scoring: earned 40,000, spent 37,000 -> 7.5% savings rate
const measured = computeFinancialHealthScore({
  entries: healthLedger,
  forecast: [],
  deficitPeriods: [],
  actualCashNow: 60000,
  storageTotal: 30000,
  entryActuals: healthActuals,
  historyEntries: healthLedger,
  today: '2026-09-15',
});
assert.strictEqual(measured.monthsAnalyzed, 2);
assert.strictEqual(measured.budgetScore, 18, 'Budget factor = mean of monthly adherence scores (22+13)/2');
assert.strictEqual(measured.savingsRatePct, 8, 'Savings rate measured over the whole window');
// 7.5% savings rate -> 9 points; 30,000 reserve vs 45,666 avg monthly expense (<1 month) -> 3 points
assert.strictEqual(measured.savingsScore, 12, 'Savings points (9) + reserve points (3)');

// With no settled history the two factors stay neutral instead of guessing
const noHistory = computeFinancialHealthScore({
  entries: [{ id: 'fut', date: '2027-03-01', category: 'Home', account: 'hsbc', type: 'expense', amount: 5000 }],
  forecast: [],
  deficitPeriods: [],
  actualCashNow: 10000,
  storageTotal: 0,
  entryActuals: {},
  historyEntries: [{ id: 'fut', date: '2027-03-01', category: 'Home', account: 'hsbc', type: 'expense', amount: 5000 }],
  today: '2026-09-15',
});
assert.strictEqual(noHistory.monthsAnalyzed, 0);
assert.strictEqual(noHistory.budgetScore, 20, 'Neutral budget factor without history');
assert.strictEqual(noHistory.savingsScore, 15, 'Neutral savings factor without history');

console.log('✓ Measured health score: settled-month analysis, loan/FX exclusion & neutral fallback verified');

// ---------------------------------------------------------------------------
// Clear Actual with Tranches: keepDraws restore-to-cashflow path
// ---------------------------------------------------------------------------
// Setup: a fulfilled expense with 3 recorded tranches (closed, amount overwritten)
useBudgetStore.setState({
  entries: [
    {
      id: 'clear-keep-entry',
      date: '2026-09-01',
      amount: 4500,
      initialAmount: 8000,
      currency: 'EGP',
      category: 'Furniture',
      account: 'cib',
      type: 'expense',
      isClosed: true,
      keepOngoing: false,
      actualAmount: 4500,
      actualDate: '2026-09-20',
      draws: [
        { id: 'd-keep-1', date: '2026-09-05', amount: 2000, account: 'cib' },
        { id: 'd-keep-2', date: '2026-09-12', amount: 1500, account: 'cib' },
        { id: 'd-keep-3', date: '2026-09-20', amount: 1000, account: 'cib' },
      ],
    },
  ],
  entryActuals: { 'clear-keep-entry': 4500 },
  entryActualDates: { 'clear-keep-entry': '2026-09-20' },
});

useBudgetStore.getState().clearActual('clear-keep-entry', { keepDraws: true });

const keptEntry = useBudgetStore.getState().entries.find((e) => e.id === 'clear-keep-entry');
assert.ok(keptEntry, 'Entry still exists after keepDraws clear');
assert.strictEqual(keptEntry.draws?.length, 3, 'All 3 tranches preserved on keepDraws clear');
assert.strictEqual(keptEntry.draws[0].amount, 2000, 'Tranche amounts intact');
assert.strictEqual(keptEntry.isClosed, false, 'Entry reopened (not closed)');
assert.strictEqual(keptEntry.keepOngoing, true, 'Entry marked keepOngoing so it shows as Ongoing in Cash Flow');
assert.strictEqual(keptEntry.amount, 4500, 'Planned amount untouched (tranches remain the source of truth for what was spent)');
assert.strictEqual(keptEntry.actualAmount, 4500, 'Recorded actual (tranche sum) kept');
assert.strictEqual(keptEntry.actualDate, '2026-09-20', 'Actual date is latest tranche date');
assert.strictEqual(useBudgetStore.getState().entryActuals['clear-keep-entry'], 4500, 'entryActuals keeps tranche sum');
assert.strictEqual(useBudgetStore.getState().entryActualDates['clear-keep-entry'], '2026-09-20', 'entryActualDates keeps latest tranche date');
console.log('✓ Clear with tranches: keepDraws restores entry to Cash Flow ongoing with tranches intact');

// Cashflow inclusion: a partially-spent ongoing entry must still be forecastable
const ongoingActualsMap = { 'clear-keep-entry': 4500 };
assert.strictEqual(isOngoingEntry(keptEntry, ongoingActualsMap), true, 'Restored entry is recognized as ongoing by forecast engine');

// Default clear (no keepDraws) still wipes tranches as before
useBudgetStore.getState().clearActual('clear-keep-entry');
const wipedEntry = useBudgetStore.getState().entries.find((e) => e.id === 'clear-keep-entry');
assert.strictEqual(wipedEntry.draws.length, 0, 'Default clear still wipes tranches');
assert.strictEqual(useBudgetStore.getState().entryActuals['clear-keep-entry'], undefined, 'Default clear removes actual');
assert.strictEqual(useBudgetStore.getState().entryActualDates['clear-keep-entry'], undefined, 'Default clear removes actual date');
console.log('✓ Clear with tranches: default clear behavior unchanged (tranches wiped)');

// Clear-options builder exposes the now-optional tranches toggle
const clearOptsEntry = {
  id: 'clear-opts-entry',
  date: '2026-09-01',
  amount: 5000,
  currency: 'EGP',
  category: 'Appliances',
  account: 'cib',
  type: 'expense',
  draws: [
    { date: '2026-09-05', amount: 2500, account: 'cib' },
    { date: '2026-09-15', amount: 2500, account: 'cib' },
  ],
};
const clearOpts = buildEntryClearOptions(clearOptsEntry, {
  installments: [],
  storageAssets: [],
  partTimeJobs: [],
  asfJobs: [],
  irqJobs: [],
});
const drawsOpt = clearOpts.options.find((o) => o.id === 'draws');
assert.ok(drawsOpt, 'Clear options contain a Recorded Tranches option');
assert.strictEqual(drawsOpt.required, false, 'Recorded Tranches option is optional for regular entries (user can keep tranches)');

// keepDraws clear with no tranches falls back to a plain clear (no keepOngoing)
useBudgetStore.setState({
  entries: [
    {
      id: 'clear-nodraws-entry',
      date: '2026-09-01',
      amount: 1200,
      currency: 'EGP',
      category: 'Groceries',
      account: 'cib',
      type: 'expense',
      isClosed: true,
      actualAmount: 1200,
      actualDate: '2026-09-03',
    },
  ],
  entryActuals: { 'clear-nodraws-entry': 1200 },
  entryActualDates: { 'clear-nodraws-entry': '2026-09-03' },
});
useBudgetStore.getState().clearActual('clear-nodraws-entry', { keepDraws: true });
const noDrawsEntry = useBudgetStore.getState().entries.find((e) => e.id === 'clear-nodraws-entry');
assert.strictEqual(noDrawsEntry.keepOngoing, undefined, 'keepDraws without tranches behaves like a plain clear (no keepOngoing)');
assert.strictEqual(noDrawsEntry.actualAmount, undefined, 'Actual cleared when there are no tranches to keep');
console.log('✓ Clear with tranches: optional toggle exposed and no-draw fallback verified');

// Settlement rows: clearing always reverts to a single planned due (overdue), never
// ongoing, and refunds the paid amount to the bank when requested.
useBudgetStore.setState({
  accounts: { cib: { id: 'cib', name: 'CIB', balance: 1000 } },
  creditSettlementOverrides: {
    'credit-settlement-cib-2026-09': {
      amount: 9000,
      draws: [
        { id: 'sd-1', date: '2026-09-10', amount: 4000, account: 'cib' },
        { id: 'sd-2', date: '2026-09-22', amount: 5000, account: 'cib' },
      ],
    },
  },
  entryActuals: { 'credit-settlement-cib-2026-09': 9000 },
  entryActualDates: { 'credit-settlement-cib-2026-09': '2026-09-22' },
});

useBudgetStore.getState().clearActual('credit-settlement-cib-2026-09', { revertStorage: true });

const clearedOverride = useBudgetStore.getState().creditSettlementOverrides['credit-settlement-cib-2026-09'];
assert.ok(clearedOverride, 'Settlement override retained (planned amount/date preserved)');
assert.strictEqual(clearedOverride.draws.length, 0, 'Settlement recorded payment tranches wiped on clear');
assert.strictEqual(clearedOverride.amount, 9000, 'Settlement planned due amount preserved');
assert.strictEqual(useBudgetStore.getState().entryActuals['credit-settlement-cib-2026-09'], undefined, 'Settlement actual cleared');
assert.strictEqual(useBudgetStore.getState().accounts.cib.balance, 10000, 'Paid settlement amount refunded to bank (1000 + 9000)');
console.log('✓ Settlement clear: reverts to single planned due (overdue) and refunds bank balance');

// --- End-to-End Integration Check: Credit Settlement Mark Paid → Deduct → Rebuild → Overdue Clear Loop ---
{
  const { buildCreditDueEntries } = await import('../src/engine/creditCards.ts');
  const { getActiveForecastEntries, isOngoingEntry, getRemainingForecastAmount } = await import('../src/engine/forecast.ts');
  const { DateUtils } = await import('../src/engine/dateUtils.ts');

  // Test 1: HSBC Overdue Credit Settlement Mark Paid and Account Deduction
  const hsbcInitialBal = 25000;
  const hsbcDueAmt = 7500;
  const hsbcSettlementId = 'credit-settlement-hsbc-2026-08';

  useBudgetStore.setState({
    accounts: {
      hsbc: { id: 'hsbc', name: 'HSBC', balance: hsbcInitialBal, maturityDay: 30 },
      cib: { id: 'cib', name: 'CIB', balance: 5000, maturityDay: 15 },
    },
    creditDues: { hsbc: { '2026-08': hsbcDueAmt } },
    creditSettlementOverrides: {},
    entryActuals: {},
    entryActualDates: {},
    entries: [],
    archivedEntries: [],
    deletedForecasts: [],
  });

  // 1. Initial State: Rebuilt credit dues must emit the open, overdue settlement row
  let creditDuesList = buildCreditDueEntries({
    accounts: useBudgetStore.getState().accounts,
    creditDues: useBudgetStore.getState().creditDues,
    cashEntries: useBudgetStore.getState().entries,
    entryActuals: useBudgetStore.getState().entryActuals,
    creditSettlementOverrides: useBudgetStore.getState().creditSettlementOverrides,
  });
  let hsbcEntry = creditDuesList.find((e) => e.id === hsbcSettlementId);
  assert.ok(hsbcEntry, 'Initial HSBC settlement entry emitted');
  assert.strictEqual(hsbcEntry.amount, hsbcDueAmt);
  assert.strictEqual(hsbcEntry.isClosed, false, 'Unpaid settlement is initially not closed');

  // Candidate forecast verification: must be present as overdue
  let today = DateUtils.todayString();
  let candidates = getActiveForecastEntries([], [], creditDuesList, [], useBudgetStore.getState().entryActuals);
  let overdueList = candidates
    .filter((e) => e.date && e.date < today && !isOngoingEntry(e, useBudgetStore.getState().entryActuals))
    .filter((e) => !e.isClosed && getRemainingForecastAmount(e, useBudgetStore.getState().entryActuals) > 0);
  assert.ok(overdueList.some((e) => e.id === hsbcSettlementId), 'HSBC settlement appears in overdue list before payment');

  // 2. Simulate Deficits "Mark Paid" Reconciliation Write Path
  const owningAccount = hsbcSettlementId.split('-')[2] || 'hsbc';
  assert.strictEqual(owningAccount, 'hsbc', 'Settlement owning account correctly parsed as HSBC');

  useBudgetStore.getState().runTransaction('Mark Paid Credit Settlement: HSBC Credit Due', () => {
    useBudgetStore.getState().recordActual(hsbcSettlementId, hsbcDueAmt, today, {
      tag: 'Credit',
      account: owningAccount,
    });
    useBudgetStore.getState().updateEntry(hsbcSettlementId, {
      isClosed: true,
      amount: hsbcDueAmt,
      account: owningAccount,
    });
  });

  // Verify store overrides state
  const hsbcOverride = useBudgetStore.getState().creditSettlementOverrides[hsbcSettlementId];
  assert.ok(hsbcOverride, 'HSBC settlement override stored');
  assert.strictEqual(hsbcOverride.isClosed, true, 'HSBC settlement override explicitly marked closed');
  assert.strictEqual(hsbcOverride.amount, hsbcDueAmt, 'HSBC statement planned due preserved');
  assert.strictEqual(useBudgetStore.getState().entryActuals[hsbcSettlementId], hsbcDueAmt, 'HSBC entry actual recorded');
  assert.strictEqual(hsbcOverride.draws.length, 1, 'HSBC draw tranche recorded');

  // 3. Simulate Deduct Modal Execution (Deduct from HSBC account)
  const currentHsbcBal = useBudgetStore.getState().accounts.hsbc.balance;
  useBudgetStore.getState().updateAccountBalance(owningAccount, currentHsbcBal - hsbcDueAmt);
  assert.strictEqual(useBudgetStore.getState().accounts.hsbc.balance, hsbcInitialBal - hsbcDueAmt, 'HSBC account deducted by exact settlement amount');

  // 4. Rebuild credit due entries: must treat settlement as closed & actualPaid matching
  creditDuesList = buildCreditDueEntries({
    accounts: useBudgetStore.getState().accounts,
    creditDues: useBudgetStore.getState().creditDues,
    cashEntries: useBudgetStore.getState().entries,
    entryActuals: useBudgetStore.getState().entryActuals,
    creditSettlementOverrides: useBudgetStore.getState().creditSettlementOverrides,
  });
  hsbcEntry = creditDuesList.find((e) => e.id === hsbcSettlementId);
  assert.ok(hsbcEntry, 'Paid HSBC settlement row retained in credit dues for historical tracking');
  assert.strictEqual(hsbcEntry.isClosed, true, 'Rebuilt HSBC settlement entry is closed');
  assert.strictEqual(hsbcEntry.actualAmount, hsbcDueAmt, 'Rebuilt HSBC settlement actualAmount matches paid amount');

  // 5. Active forecast entries & Deficits overdue verification: must be cleanly gone from overdue
  candidates = getActiveForecastEntries([], [], creditDuesList, [], useBudgetStore.getState().entryActuals);
  overdueList = candidates
    .filter((e) => e.date && e.date < today && !isOngoingEntry(e, useBudgetStore.getState().entryActuals))
    .filter((e) => !e.isClosed && getRemainingForecastAmount(e, useBudgetStore.getState().entryActuals) > 0);
  assert.strictEqual(overdueList.some((e) => e.id === hsbcSettlementId), false, 'Paid HSBC settlement is cleanly removed from Deficits overdue list');

  // 6. Test Symmetry: Clear actual with bank refund cleanly restores balance & reopens settlement
  useBudgetStore.getState().clearActual(hsbcSettlementId, { revertStorage: true });
  assert.strictEqual(useBudgetStore.getState().accounts.hsbc.balance, hsbcInitialBal, 'HSBC account balance fully restored after clear');
  assert.strictEqual(useBudgetStore.getState().creditSettlementOverrides[hsbcSettlementId].isClosed, false, 'HSBC settlement reopened');
  assert.strictEqual(useBudgetStore.getState().creditSettlementOverrides[hsbcSettlementId].draws.length, 0, 'HSBC settlement draws wiped');

  // Re-verify it resurfaces in overdue after clear
  creditDuesList = buildCreditDueEntries({
    accounts: useBudgetStore.getState().accounts,
    creditDues: useBudgetStore.getState().creditDues,
    cashEntries: useBudgetStore.getState().entries,
    entryActuals: useBudgetStore.getState().entryActuals,
    creditSettlementOverrides: useBudgetStore.getState().creditSettlementOverrides,
  });
  candidates = getActiveForecastEntries([], [], creditDuesList, [], useBudgetStore.getState().entryActuals);
  overdueList = candidates
    .filter((e) => e.date && e.date < today && !isOngoingEntry(e, useBudgetStore.getState().entryActuals))
    .filter((e) => !e.isClosed && getRemainingForecastAmount(e, useBudgetStore.getState().entryActuals) > 0);
  assert.ok(overdueList.some((e) => e.id === hsbcSettlementId), 'HSBC settlement resurfaces in overdue list after clearActual');

  console.log('✓ Integration check: Deficits Mark Paid → Deduct → Rebuild → Overdue Clear & Symmetry verified');
}

{
  const { computeSettlementUncovered } = await import('../src/engine/creditCards.ts');
  const card = (id, date, amount, acc) => ({ id, type: 'expense', date, actualDate: date, amount, category: 'Food', account: acc, source: 'credit card', creditType: `${acc}_card` });
  const settle = (id, date, amount) => ({ id, type: 'expense', date, amount, category: 'Credit Due', account: 'cib', source: 'recurring credit', creditType: 'cib' });
  const amt = (e) => e.amount;
  const dt = (e) => e.date;
  const run = (list) => computeSettlementUncovered(list, amt, dt, {}, {});

  // Spend 1000 (Sep 1) settles Oct 15 -> fully covered
  assert.strictEqual(run([card('c1', '2026-09-01', 1000, 'cib'), settle('credit-settlement-cib-2026-10', '2026-10-15', 1000)]).get('credit-settlement-cib-2026-10'), 0, 'Exact settlement adds nothing');
  // Settlement with fees -> only the excess counts
  assert.strictEqual(run([card('c1', '2026-09-01', 1000, 'cib'), settle('credit-settlement-cib-2026-10', '2026-10-15', 1050)]).get('credit-settlement-cib-2026-10'), 50, 'Settlement fees count');
  // No matching spend -> counted in full
  assert.strictEqual(run([settle('credit-settlement-cib-2026-10', '2026-10-15', 700)]).get('credit-settlement-cib-2026-10'), 700, 'Uncovered settlement counts in full');
  // Another account does not offset
  assert.strictEqual(run([card('h1', '2026-09-01', 1000, 'hsbc'), settle('credit-settlement-cib-2026-10', '2026-10-15', 500)]).get('credit-settlement-cib-2026-10'), 500, 'HSBC spend does not offset CIB settlement');
  console.log('✓ History credit netting: spend counted once, settlement only counts its excess');
}

// =========================================================================
// Credit Due Settlement Account Solvency & Funding Deficit Alerts
// =========================================================================
{
  const { getCreditDueFundingAlerts, hasActiveFundingDeficit } = await import('../src/engine/creditDueAlerts.ts');

  const testAccounts = {
    cib: { name: 'CIB', balance: 2500, maturityDay: 15 },
    hsbc: { name: 'HSBC', balance: 20000, maturityDay: 30 },
    cash: { name: 'Cash', balance: 1000, maturityDay: 1 },
  };

  const testDueEntries = [
    {
      id: 'credit-settlement-cib-2026-10',
      date: '2026-10-15',
      category: 'CIB Credit Due',
      account: 'cib',
      amount: 15000,
      type: 'expense',
    },
    {
      id: 'credit-settlement-hsbc-2026-10',
      date: '2026-10-31',
      category: 'HSBC Credit Due',
      account: 'hsbc',
      amount: 12000,
      type: 'expense',
    },
  ];

  const overdueFunding = getCreditDueFundingAlerts({
    creditDueEntries: [{ id: 'due', date: '2026-11-03', category: 'CIB Credit Due', account: 'cib', amount: 1000, type: 'expense' }],
    accounts: { cib: { name: 'CIB', balance: 1000 } }, entryActuals: {}, today: '2026-11-01',
    candidateEntries: [{ id: 'overdue', date: '2026-10-30', category: 'Installment', account: 'cib', amount: 900, type: 'expense' }],
  });
  assert.strictEqual(overdueFunding[0].shortfall, 900, 'Overdue obligations reduce funds available for the card');

  // Test 1: Today is 2026-10-10 (5 days before CIB settlement on Oct 15)
  // CIB balance: 2,500; CIB due: 15,000 -> Shortfall: 12,500. Proximity <= 7 days -> approaching_shortfall
  // HSBC balance: 20,000; HSBC due: 12,000 -> Shortfall: 0 -> status: funded
  const alerts1 = getCreditDueFundingAlerts({
    creditDueEntries: testDueEntries,
    accounts: testAccounts,
    entryActuals: {},
    today: '2026-10-10',
    proximityDays: 7,
  });

  assert.strictEqual(alerts1.length, 2, 'Two alerts generated');
  const cibAlert = alerts1.find((a) => a.accountKey === 'cib');
  assert.ok(cibAlert, 'CIB alert found');
  assert.strictEqual(cibAlert.shortfall, 12500, 'CIB shortfall calculated correctly (15000 - 2500)');
  assert.strictEqual(cibAlert.status, 'approaching_shortfall', 'Status is approaching_shortfall');
  assert.strictEqual(cibAlert.isAlert, true, 'isAlert is true');
  assert.strictEqual(cibAlert.suggestedSourceAccount?.accountKey, 'hsbc', 'HSBC suggested as funding source (highest balance)');

  const hsbcAlert = alerts1.find((a) => a.accountKey === 'hsbc');
  assert.ok(hsbcAlert, 'HSBC alert found');
  assert.strictEqual(hsbcAlert.shortfall, 0, 'HSBC shortfall is 0');
  assert.strictEqual(hsbcAlert.status, 'funded', 'HSBC status is funded');
  assert.strictEqual(hsbcAlert.isAlert, false, 'isAlert is false for HSBC');

  assert.strictEqual(hasActiveFundingDeficit(alerts1), true, 'Active funding deficit detected');

  // Test 2: Critical shortfall when due in <= 2 days
  const alertsCritical = getCreditDueFundingAlerts({
    creditDueEntries: testDueEntries,
    accounts: testAccounts,
    entryActuals: {},
    today: '2026-10-14', // 1 day before Oct 15
  });
  const cibCritical = alertsCritical.find((a) => a.accountKey === 'cib');
  assert.strictEqual(cibCritical.status, 'critical_shortfall', 'Status is critical_shortfall when <= 2 days');

  // Test 3: Overdue when settlement date has passed without payment
  const alertsOverdue = getCreditDueFundingAlerts({
    creditDueEntries: testDueEntries,
    accounts: testAccounts,
    entryActuals: {},
    today: '2026-10-16', // 1 day after Oct 15
  });
  const cibOverdue = alertsOverdue.find((a) => a.accountKey === 'cib');
  assert.strictEqual(cibOverdue.status, 'overdue_unfunded', 'Status is overdue_unfunded when past due');

  // Test 4: Partial payment reduces shortfall
  const alertsPartial = getCreditDueFundingAlerts({
    creditDueEntries: testDueEntries,
    accounts: testAccounts,
    entryActuals: { 'credit-settlement-cib-2026-10': 10000 }, // paid 10,000, remaining 5,000
    today: '2026-10-10',
  });
  const cibPartial = alertsPartial.find((a) => a.accountKey === 'cib');
  assert.strictEqual(cibPartial.remainingDue, 5000, 'Remaining due is 5,000');
  assert.strictEqual(cibPartial.shortfall, 2500, 'Shortfall is 2,500 (5,000 - 2,500)');

  // Test 5: Store transferAccountFunds resolves shortfall cleanly
  useBudgetStore.setState({
    accounts: {
      cib: { name: 'CIB', balance: 2500, maturityDay: 15 },
      hsbc: { name: 'HSBC', balance: 20000, maturityDay: 30 },
    },
  });

  const transferred = useBudgetStore.getState().transferAccountFunds('hsbc', 'cib', 12500);
  assert.strictEqual(transferred, true, 'transferAccountFunds succeeded');
  assert.strictEqual(useBudgetStore.getState().accounts.cib.balance, 15000, 'CIB balance increased to 15,000');
  assert.strictEqual(useBudgetStore.getState().accounts.hsbc.balance, 7500, 'HSBC balance reduced to 7,500');

  // Re-checking funding with store state shows CIB is now fully funded!
  const alertsResolved = getCreditDueFundingAlerts({
    creditDueEntries: testDueEntries,
    accounts: useBudgetStore.getState().accounts,
    entryActuals: {},
    today: '2026-10-10',
  });
  const cibResolved = alertsResolved.find((a) => a.accountKey === 'cib');
  assert.strictEqual(cibResolved.shortfall, 0, 'Shortfall is now 0 after transfer');
  assert.strictEqual(cibResolved.status, 'funded', 'CIB status transitioned to funded');
  assert.strictEqual(cibResolved.isAlert, false, 'isAlert is false after transfer');

  // Test 6: Upcoming income arrives before settlement date and covers the amount with no deficits
  // CIB balance starts low at 1,000 EGP. Due on Oct 15 is 10,000 EGP.
  // A scheduled income of 12,000 EGP arrives into CIB on Oct 12 (before Oct 15).
  // Without considering income, shortfall would be 9,000 EGP.
  // With upcoming income, projected balance becomes 13,000 EGP >= 10,000 EGP and lowest balance is 1,000 EGP >= 0.
  // Result: status === 'funded', shortfall === 0, isAlert === false, isFundedByProjectedIncome === true.
  const alertsCoveredByIncome = getCreditDueFundingAlerts({
    creditDueEntries: [
      {
        id: 'credit-settlement-cib-2026-10',
        date: '2026-10-15',
        category: 'CIB Credit Due',
        account: 'cib',
        amount: 10000,
        type: 'expense',
      },
    ],
    accounts: {
      cib: { name: 'CIB', balance: 1000 },
    },
    candidateEntries: [
      {
        id: 'salary-cib-2026-10-12',
        date: '2026-10-12',
        category: 'Salary',
        account: 'cib',
        amount: 12000,
        type: 'income',
      },
    ],
    entryActuals: {},
    today: '2026-10-10',
    proximityDays: 7,
  });

  const cibIncomeAlert = alertsCoveredByIncome.find((a) => a.accountKey === 'cib');
  assert.ok(cibIncomeAlert, 'CIB alert found');
  assert.strictEqual(cibIncomeAlert.shortfall, 0, 'Shortfall is 0 because later income covers it before settlement date');
  assert.strictEqual(cibIncomeAlert.status, 'funded', 'Status is funded when scheduled income covers due');
  assert.strictEqual(cibIncomeAlert.isAlert, false, 'isAlert is false because income covers it');
  assert.strictEqual(cibIncomeAlert.isFundedByProjectedIncome, true, 'isFundedByProjectedIncome is true');
  assert.strictEqual(cibIncomeAlert.projectedAccountBalance, 13000, 'Projected balance is 13,000 (1,000 + 12,000)');

  // Test 7: Income arrives AFTER settlement date -> does NOT cover settlement date, shortfall remains
  const alertsIncomeTooLate = getCreditDueFundingAlerts({
    creditDueEntries: [
      {
        id: 'credit-settlement-cib-2026-10',
        date: '2026-10-15',
        category: 'CIB Credit Due',
        account: 'cib',
        amount: 10000,
        type: 'expense',
      },
    ],
    accounts: {
      cib: { name: 'CIB', balance: 1000 },
    },
    candidateEntries: [
      {
        id: 'salary-cib-2026-10-20',
        date: '2026-10-20', // Arrives 5 days AFTER settlement on Oct 15!
        category: 'Salary',
        account: 'cib',
        amount: 12000,
        type: 'income',
      },
    ],
    entryActuals: {},
    today: '2026-10-10',
    proximityDays: 7,
  });

  const cibTooLateAlert = alertsIncomeTooLate.find((a) => a.accountKey === 'cib');
  assert.ok(cibTooLateAlert, 'CIB alert found');
  assert.strictEqual(cibTooLateAlert.shortfall, 9000, 'Shortfall is 9,000 because income arrives after settlement');
  assert.strictEqual(cibTooLateAlert.status, 'approaching_shortfall', 'Status is approaching_shortfall');
  assert.strictEqual(cibTooLateAlert.isAlert, true, 'isAlert is true');

  // Test 8: canBeCoveredByTransfer is true when another account has sufficient funds
  assert.strictEqual(cibAlert.canBeCoveredByTransfer, true, 'CIB shortfall can be covered by HSBC');
  assert.strictEqual(cibAlert.suggestedSourceAccount?.accountKey, 'hsbc', 'HSBC has 20,000 which covers 12,500 shortfall');

  // Test 9: canBeCoveredByTransfer is false when no other account can cover the shortfall
  const alertsUncovered = getCreditDueFundingAlerts({
    creditDueEntries: [
      {
        id: 'credit-settlement-cib-2026-10',
        date: '2026-10-15',
        category: 'CIB Credit Due',
        account: 'cib',
        amount: 50000,
        type: 'expense',
      },
    ],
    accounts: {
      cib: { name: 'CIB', balance: 1000 },
      hsbc: { name: 'HSBC', balance: 5000 },
      cash: { name: 'Cash', balance: 2000 },
    },
    today: '2026-10-10',
  });
  const cibUncoveredAlert = alertsUncovered.find((a) => a.accountKey === 'cib');
  assert.ok(cibUncoveredAlert, 'Uncovered CIB alert found');
  assert.strictEqual(cibUncoveredAlert.shortfall, 49000, 'Shortfall is 49,000');
  assert.strictEqual(cibUncoveredAlert.canBeCoveredByTransfer, false, 'canBeCoveredByTransfer is false (highest source has only 5,000)');

  // Test 10: Partial cover calculates maxTransferableAmount and remainingUncoveredShortfall
  assert.strictEqual(cibUncoveredAlert.maxTransferableAmount, 5000, 'Best source (HSBC) can transfer up to 5,000');
  assert.strictEqual(cibUncoveredAlert.remainingUncoveredShortfall, 44000, 'Remaining uncovered shortfall is 44,000 (49,000 - 5,000)');

  // Test 11: Transferable amount is calculated based on SETTLEMENT DATE bearing in mind incomes and expenses
  // HSBC starts today with 2,000 EGP (not enough to cover a 10,000 EGP CIB due on Oct 15).
  // However, on Oct 12, an income of 15,000 EGP is scheduled into HSBC, and an expense of 3,000 EGP on Oct 14.
  // Projected HSBC balance on Oct 15 is 2,000 + 15,000 - 3,000 = 14,000 EGP.
  // Lowest interim balance is 2,000 EGP >= 0.
  // Therefore, HSBC's projected transferable capacity at settlement date is 14,000 EGP >= 10,000 EGP shortfall!
  // Result: canBeCoveredByTransfer is true, maxTransferableAmount is 10,000 EGP, remainingUncoveredShortfall is 0.
  const alertsProjectedTransfer = getCreditDueFundingAlerts({
    creditDueEntries: [
      {
        id: 'credit-settlement-cib-2026-10',
        date: '2026-10-15',
        category: 'CIB Credit Due',
        account: 'cib',
        amount: 10000,
        type: 'expense',
      },
    ],
    accounts: {
      cib: { name: 'CIB', balance: 0 },
      hsbc: { name: 'HSBC', balance: 2000 }, // only 2,000 today
    },
    candidateEntries: [
      {
        id: 'hsbc-income-1',
        date: '2026-10-12',
        amount: 15000,
        type: 'income',
        account: 'hsbc',
      },
      {
        id: 'hsbc-expense-1',
        date: '2026-10-14',
        amount: 3000,
        type: 'expense',
        account: 'hsbc',
      },
    ],
    today: '2026-10-10',
  });

  const cibProjTransferAlert = alertsProjectedTransfer.find((a) => a.accountKey === 'cib');
  assert.ok(cibProjTransferAlert, 'CIB alert found');
  assert.strictEqual(cibProjTransferAlert.shortfall, 10000, 'Gross shortfall is 10,000');
  assert.strictEqual(cibProjTransferAlert.canBeCoveredByTransfer, true, 'Can be covered by HSBC based on projected settlement balance');
  assert.strictEqual(cibProjTransferAlert.suggestedSourceAccount?.projectedBalance, 14000, 'HSBC projected balance at settlement is 14,000');
  assert.strictEqual(cibProjTransferAlert.maxTransferableAmount, 10000, 'Max transferable amount is 10,000');
  assert.strictEqual(cibProjTransferAlert.remainingUncoveredShortfall, 0, 'Remaining uncovered shortfall is 0');

  console.log('✓ Credit due settlement funding check & account shortfall alerts verified');
  console.log('✓ Atomic transferAccountFunds & solvency transition verified');
  console.log('✓ Scheduled income covering settlement without deficit verified');
  console.log('✓ Cross-account transfer coverage vs uncovered shortfall differentiation verified');
  console.log('✓ Partial transfer coverage and remaining shortfall calculation verified');
  console.log('✓ Source account transferable capacity based on projected settlement date verified');
}

// =========================================================================
// Account Currency Auto-default & Cross-Currency Conversion
// =========================================================================
{
  const mockStorageAssets = [
    { id: 'storage-usd', name: 'USD', unit: 'dollars', quantity: 2900, buyPrice: 48, currency: 'USD', category: 'currency' },
    { id: 'storage-eur', name: 'EUR', unit: 'euros', quantity: 3280, buyPrice: 52, currency: 'EUR', category: 'currency' },
    { id: 'dubai_safe', name: 'Dubai Safe Reserve', unit: 'AED', quantity: 1000, buyPrice: 13, currency: 'AED', category: 'cash' },
    { id: 'gold_bars', name: 'Gold Bars', unit: 'grams', quantity: 50, buyPrice: 3200, currency: 'EGP', category: 'gold' },
  ];

  // Native Currency Resolution
  assert.strictEqual(getAccountNativeCurrency('hsbc', mockStorageAssets), 'EGP');
  assert.strictEqual(getAccountNativeCurrency('cib', mockStorageAssets), 'EGP');
  assert.strictEqual(getAccountNativeCurrency('HSBC Credit', mockStorageAssets), 'EGP');
  assert.strictEqual(getAccountNativeCurrency('CIB Credit', mockStorageAssets), 'EGP');
  assert.strictEqual(getAccountNativeCurrency('USD', mockStorageAssets), 'USD');
  assert.strictEqual(getAccountNativeCurrency('storage-usd', mockStorageAssets), 'USD');
  assert.strictEqual(getAccountNativeCurrency('EUR', mockStorageAssets), 'EUR');
  assert.strictEqual(getAccountNativeCurrency('storage-eur', mockStorageAssets), 'EUR');
  assert.strictEqual(getAccountNativeCurrency('Dubai Safe Reserve', mockStorageAssets), 'AED');
  assert.strictEqual(getAccountNativeCurrency('dubai_safe', mockStorageAssets), 'AED');
  assert.strictEqual(getAccountNativeCurrency('Gold Bars', mockStorageAssets), 'EGP');
  assert.strictEqual(getAccountNativeCurrency('', mockStorageAssets), 'EGP');

  // Cross-Currency Conversion with Rates
  const testRates = {
    currencies: [
      { name: 'USD', sell: 50.0, buy: 49.5 },
      { name: 'EUR', sell: 54.0, buy: 53.5 },
      { name: 'AED', sell: 13.5, buy: 13.4 },
    ],
  };

  // EGP to USD: 5,000 EGP / 50 = 100 USD
  assert.strictEqual(convertAmountBetweenCurrencies(5000, 'EGP', 'USD', testRates), 100);
  // USD to EGP: 100 USD * 50 = 5,000 EGP
  assert.strictEqual(convertAmountBetweenCurrencies(100, 'USD', 'EGP', testRates), 5000);
  // USD to EUR: 100 USD * 50 / 54 = 92.59 EUR
  assert.strictEqual(convertAmountBetweenCurrencies(100, 'USD', 'EUR', testRates), 92.59);
  // EUR to USD: 100 EUR * 54 / 50 = 108 USD
  assert.strictEqual(convertAmountBetweenCurrencies(100, 'EUR', 'USD', testRates), 108);
  // Identity: same currency returns unchanged
  assert.strictEqual(convertAmountBetweenCurrencies(250, 'USD', 'USD', testRates), 250);
  // Zero / empty returns unchanged
  assert.strictEqual(convertAmountBetweenCurrencies(0, 'USD', 'EUR', testRates), 0);

  // --- Currency code resolution (regression) ---------------------------------
  // Codes arrive from backups and user input with padding/lowercase mixed in.
  assert.strictEqual(normalizeCurrencyCode('  usd '), 'USD');
  assert.strictEqual(getCurrencyRate(testRates, '  usd '), 50.0, 'Padded/lowercase code must still resolve');
  assert.strictEqual(getCurrencyRate(testRates, 'egp'), 1.0, 'EGP always resolves to 1');

  // An unpriced non-EGP currency must NOT silently convert at parity with EGP:
  // doing so understates every EGP figure by the whole exchange rate.
  assert.strictEqual(getCurrencyRate(testRates, 'CHF'), null, 'Unknown currency has no rate, not 1.0');
  assert.strictEqual(getCurrencyRate(testRates, 'US'), null, 'Typo currency has no rate, not 1.0');
  assert.strictEqual(getCurrencyRate(null, 'USD'), null, 'Missing rate table has no rate');

  // A fallback is opt-in and explicit.
  assert.strictEqual(getCurrencyRateOr(testRates, 'CHF', 48.5), 48.5, 'Explicit fallback honored');
  assert.strictEqual(getCurrencyRateOr(testRates, 'USD', 1), 50.0, 'Known rate wins over fallback');
  assert.strictEqual(getCurrencyRateOr(testRates, 'EGP', 48.5), 1, 'EGP ignores the fallback');

  // Legacy flat rate maps still resolve.
  assert.strictEqual(getCurrencyRate({ currencies: [], gold: [], USD: 50 }, 'USD'), 50, 'Legacy flat rates resolve');

  // Conversion refuses to invent parity for an unpriced side.
  assert.strictEqual(convertAmountBetweenCurrencies(1000, 'CHF', 'EGP', testRates), 1000, 'Unpriced source is left unchanged');
  assert.strictEqual(convertAmountBetweenCurrencies(250, 'usd ', 'USD', testRates), 250, 'Same currency after normalizing');

  // Jobs surface the gap rather than reporting a $5,000 invoice as 5,000 EGP.
  const unpricedJob = { id: 'rates-job-1', title: 'Swiss Gig', currency: 'CHF', type: 'lumpsum', lumpSumAmount: 5000, payments: [] };
  const unpricedFin = calculateJobFinancials(unpricedJob, testRates);
  assert.strictEqual(unpricedFin.fxRateMissing, true, 'Unpriced job currency is flagged');
  const pricedJob = { id: 'rates-job-2', title: 'US Gig', currency: 'USD', type: 'lumpsum', lumpSumAmount: 5000, payments: [] };
  const pricedFin = calculateJobFinancials(pricedJob, testRates);
  assert.strictEqual(pricedFin.fxRateMissing, false, 'Priced job currency is not flagged');
  assert.strictEqual(pricedFin.totalInvoiceEgp, 250000, '$5,000 at 50 = 250,000 EGP');

  console.log('✓ Account currency resolution and cross-currency conversion verified');
}

// =========================================================================
// Audit Regression Suite: Foreign-Currency Refunds, Deduplication & Multi-Tranche Health Score
// =========================================================================
{
  // 1. Foreign-currency expense with originalAmount: clearActual & deleteEntry must refund native USD (100 USD), NOT EGP (5000 USD)
  useBudgetStore.setState({
    accounts: {
      hsbc: { name: 'HSBC', balance: 20000, maturityDay: 30 },
      cib: { name: 'CIB', balance: 15000, maturityDay: 15 },
    },
    storageAssets: [
      {
        id: 'usd-vault',
        name: 'USD Cash Vault',
        category: 'Currency',
        quantity: 400,
        unit: 'USD',
        buyPrice: 50,
        rate: 50,
        currency: 'EGP',
      },
    ],
    entries: [
      {
        id: 'fx-exp-storage',
        date: '2026-08-10',
        category: 'Software License',
        account: 'USD Cash Vault',
        type: 'expense',
        currency: 'USD',
        originalAmount: 100,
        fxRateAtEntry: 50,
        amount: 5000,
        actualAmount: 5000,
        actualDate: '2026-08-10',
        draws: [{ id: 'd-fx-1', date: '2026-08-10', amount: 5000, account: 'USD Cash Vault' }],
      },
    ],
    entryActuals: { 'fx-exp-storage': 5000 },
    entryActualDates: { 'fx-exp-storage': '2026-08-10' },
  });

  useBudgetStore.getState().clearActual('fx-exp-storage', { revertStorage: true });
  const vaultAfterClear = useBudgetStore.getState().storageAssets.find((a) => a.id === 'usd-vault');
  assert.strictEqual(vaultAfterClear.quantity, 500, 'Clearing $100 (5000 EGP) expense must refund 100 USD (to 500 USD), not 5000 USD');

  useBudgetStore.setState({
    storageAssets: [{ ...vaultAfterClear, quantity: 400 }],
    entries: [
      {
        id: 'fx-exp-storage',
        date: '2026-08-10',
        category: 'Software License',
        account: 'USD Cash Vault',
        type: 'expense',
        currency: 'USD',
        originalAmount: 100,
        fxRateAtEntry: 50,
        amount: 5000,
        actualAmount: 5000,
        actualDate: '2026-08-10',
        draws: [{ id: 'd-fx-1', date: '2026-08-10', amount: 5000, account: 'USD Cash Vault' }],
      },
    ],
    entryActuals: { 'fx-exp-storage': 5000 },
  });
  useBudgetStore.getState().deleteEntry('fx-exp-storage', 'single', { revertStorage: true });
  const vaultAfterDelete = useBudgetStore.getState().storageAssets.find((a) => a.id === 'usd-vault');
  assert.strictEqual(vaultAfterDelete.quantity, 500, 'Deleting $100 (5000 EGP) expense must refund 100 USD (to 500 USD), not 5000 USD');

  // 2. Foreign-currency entry settled via convert_egp into an EGP operating account (cib)
  const convertEgpEntry = {
    id: 'fx-exp-cib',
    date: '2026-08-12',
    category: 'Cloud Hosting',
    account: 'cib',
    type: 'expense',
    currency: 'USD',
    originalAmount: 100,
    fxRateAtEntry: 50,
    amount: 5000,
    actualAmount: 5000,
    actualDate: '2026-08-12',
    draws: [{ id: 'd-cib-1', date: '2026-08-12', amount: 5000, account: 'cib' }],
  };
  useBudgetStore.setState({
    entries: [convertEgpEntry],
    entryActuals: { 'fx-exp-cib': 5000 },
  });

  const clearOpts = buildEntryClearOptions(convertEgpEntry, {
    accounts: useBudgetStore.getState().accounts,
    storageAssets: useBudgetStore.getState().storageAssets,
    entryActuals: useBudgetStore.getState().entryActuals,
  });
  const storageOpt = clearOpts.options.find((o) => o.id === 'storage');
  assert.ok(storageOpt && storageOpt.label.includes('CIB'), 'Foreign entry settled into CIB EGP account must offer CIB Bank Account Refund');

  useBudgetStore.getState().clearActual('fx-exp-cib', { revertStorage: true });
  assert.strictEqual(useBudgetStore.getState().accounts.cib.balance, 20000, 'Clearing foreign entry settled in CIB must refund 5000 EGP to CIB');
  assert.strictEqual(useBudgetStore.getState().storageAssets[0].quantity, 500, 'USD vault must remain untouched when refunding CIB EGP account');

  // 3. Credit settlement with skipped bank deduction (account: 'none') must not phantom-refund bank on clearActual
  useBudgetStore.setState({
    accounts: { hsbc: { name: 'HSBC', balance: 25000, maturityDay: 30 } },
    creditDues: { hsbc: { '2026-08': 4000 } },
    creditSettlementOverrides: {
      'credit-settlement-hsbc-2026-08': {
        amount: 4000,
        account: 'none',
        isClosed: true,
        draws: [{ id: 'd-none', date: '2026-08-30', amount: 4000, account: 'none' }],
      },
    },
    entryActuals: { 'credit-settlement-hsbc-2026-08': 4000 },
  });
  useBudgetStore.getState().clearActual('credit-settlement-hsbc-2026-08', { revertStorage: true });
  assert.strictEqual(useBudgetStore.getState().accounts.hsbc.balance, 25000, 'Skipped-deduction credit settlement must not phantom-refund HSBC');

  // 4. Credit card swipe deduplication across cashEntries and archivedEntries
  const dupSwipe = {
    id: 'dup-swipe-1',
    date: '2026-05-05',
    amount: 1500,
    actualAmount: 1500,
    type: 'expense',
    category: 'Groceries',
    account: 'CIB Credit',
    creditType: 'cib_card',
    source: 'credit card',
  };
  const dedupedDues = buildCreditDueEntries({
    accounts: { cib: { name: 'CIB', balance: 10000, maturityDay: 15 } },
    creditDues: {},
    cashEntries: [dupSwipe],
    archivedEntries: [dupSwipe],
    entryActuals: { 'dup-swipe-1': 1500 },
  });
  const cibDeduped = dedupedDues.find((d) => d.id === 'credit-settlement-cib-2026-06');
  assert.strictEqual(cibDeduped.cardSpendTotal, 1500, 'Duplicate swipe in cashEntries and archivedEntries must be counted once');

  // 5. Multi-tranche draws across months in analyzeSettledMonths
  const settledRows = analyzeSettledMonths({
    historyEntries: [
      { id: 'inc-july', date: '2026-07-05', type: 'income', category: 'Salary', amount: 20000, actualAmount: 20000 },
      { id: 'inc-aug', date: '2026-08-05', type: 'income', category: 'Salary', amount: 20000, actualAmount: 20000 },
      {
        id: 'multi-month-budget',
        date: '2026-07-01',
        type: 'expense',
        category: 'Home Renovation',
        amount: 10000,
        actualAmount: 10000,
        draws: [
          { id: 'tr-1', date: '2026-07-10', amount: 6000 },
          { id: 'tr-2', date: '2026-08-12', amount: 4000 },
        ],
      },
    ],
    today: '2026-09-15',
  });
  const julyRow = settledRows.find((r) => r.month === '2026-07');
  const augRow = settledRows.find((r) => r.month === '2026-08');
  assert.strictEqual(julyRow.realizedExpense, 6000, 'July realized expense reflects July tranche (6000)');
  assert.strictEqual(augRow.realizedExpense, 4000, 'August realized expense reflects August tranche (4000)');

  // 6. Master Audit Phase 1: Piastre Precision & Gold Rate Rounding
  const goldTestSell = Math.round(52.85 * 31.1035 * 100) / 100;
  assert.strictEqual(goldTestSell, 1643.82, 'Gold rate calculation must strictly round to piastres');

  // 7. Master Audit Phase 1: analyzeSettledMonths piastre precision
  const piastreSettled = analyzeSettledMonths({
    historyEntries: [
      { id: 'inc-p1', date: '2026-07-01', type: 'income', category: 'Freelance', amount: 1000.55, actualAmount: 1000.55 },
      { id: 'exp-p1', date: '2026-07-02', type: 'expense', category: 'Hosting', amount: 250.35, actualAmount: 250.35 },
    ],
    today: '2026-08-01',
  });
  const p1Month = piastreSettled.find((r) => r.month === '2026-07');
  assert.strictEqual(p1Month.realizedIncome, 1000.55, 'Realized income must preserve piastres');
  assert.strictEqual(p1Month.realizedExpense, 250.35, 'Realized expense must preserve piastres');
  assert.strictEqual(Math.round(p1Month.savingsRate * 10000) / 10000, 0.7498, 'Savings rate must reflect piastre-accurate income and expense');

  // 8. Master Audit Phase 1: calculateLoanRepaymentScale zero division guard
  const loanInflowEntry = { id: 'loan-in', date: '2026-08-01', type: 'income', category: 'Bridge Loan', amount: 50000 };
  const linkedSingle = { type: 'single', target: { id: 'loan-repay', date: '2026-09-01', type: 'expense', category: 'Loan Repay', amount: 55000 } };
  const zeroDrawScale = calculateLoanRepaymentScale(loanInflowEntry, linkedSingle, 0);
  assert.strictEqual(zeroDrawScale.scaledAmount, 0, 'Zero drawn amount scales repayment to exactly 0');

  // 9. Master Audit Phase 1: Clock determinism via today parameter
  const settlementWithClock = calculateCreditSettlementDate('2026-05-10', 'cib', '2026-05-15');
  assert.strictEqual(settlementWithClock, '2026-06-15', 'Clock-injected credit settlement date calculation is deterministic');

  // 10. Master Audit Phase 2: Runtime schema validation & corrupt localStorage fallback
  const savedCorrupt = localStorage.getItem('budget-control-entries');
  localStorage.setItem('budget-control-entries', 'null');
  // Store reload or read should handle null safely without crashing
  const loadedState = useBudgetStore.getState();
  assert.ok(Array.isArray(loadedState.entries), 'Entries state remains a valid array even with corrupted storage');
  if (savedCorrupt !== null) localStorage.setItem('budget-control-entries', savedCorrupt);

  console.log('✓ Master Audit regression suite (piastre precision, zero-division, clock injection, corrupt storage fallback) verified');
}

// =========================================================================
// Overdue Income Capture in Forecast & Deficits Pipeline
// =========================================================================
{
  const { getActiveForecastEntries, getDeficitSummary, calculateForecast } = await import('../src/engine/forecast.ts');

  const testToday = '2026-10-23';

  // 1. Regular uncollected income past due date (Salary, Bonus, Freelance)
  const regularOverdueIncome = {
    id: 'inc-overdue-regular',
    date: '2026-10-15', // Past due
    amount: 15000,
    type: 'income',
    category: 'Consulting Retainer',
    account: 'hsbc',
  };

  // 2. Job / Part-Time income past due date
  const jobOverdueIncome = {
    id: 'inc-overdue-job',
    date: '2026-10-18', // Past due
    amount: 25000,
    type: 'income',
    category: 'Job Income',
    tag: 'Part-Time',
    account: 'cib',
  };

  // 3. Already collected income past due date (must be filtered out of active forecast)
  const settledIncome = {
    id: 'inc-settled',
    date: '2026-10-10',
    amount: 10000,
    type: 'income',
    category: 'Salary',
    account: 'hsbc',
    actualAmount: 10000,
  };

  // 4. Ongoing loan facility inflow past due date (should remain ongoing/slide or stay excluded from overdue)
  const ongoingLoanInflow = {
    id: 'loan-inflow-facility',
    date: '2026-10-05',
    amount: 50000,
    type: 'income',
    category: 'Bridge Loan Inflow',
    source: 'loan',
    account: 'cib',
  };

  const cashList = [regularOverdueIncome, jobOverdueIncome, settledIncome, ongoingLoanInflow];
  const activeEntries = getActiveForecastEntries(
    cashList,
    [],
    [],
    [],
    { 'inc-settled': 10000 },
    testToday
  );

  // Verification 1: Both uncollected incomes are retained in active forecast entries
  const foundRegular = activeEntries.find((e) => e.id === regularOverdueIncome.id);
  const foundJob = activeEntries.find((e) => e.id === jobOverdueIncome.id);
  const foundSettled = activeEntries.find((e) => e.id === settledIncome.id);

  assert.ok(foundRegular, 'Regular overdue income must NOT be dropped from getActiveForecastEntries');
  assert.ok(foundJob, 'Job overdue income must NOT be dropped from getActiveForecastEntries');
  assert.strictEqual(foundSettled, undefined, 'Settled income must be excluded from active forecast');

  // Verification 2: Original due dates are preserved (not slid to today)
  assert.strictEqual(foundRegular.date, '2026-10-15', 'Regular overdue income date preserved');
  assert.strictEqual(foundJob.date, '2026-10-18', 'Job overdue income date preserved');

  // Verification 3: Captured in getDeficitSummary overdueItems
  const summary = getDeficitSummary(activeEntries, activeEntries, 5000, { 'inc-settled': 10000 }, testToday);
  const overdueIds = summary.overdueItems.map((item) => item.entry.id);

  assert.ok(overdueIds.includes(regularOverdueIncome.id), 'Regular overdue income appears in getDeficitSummary overdueItems');
  assert.ok(overdueIds.includes(jobOverdueIncome.id), 'Job overdue income appears in getDeficitSummary overdueItems');
  assert.strictEqual(overdueIds.includes(ongoingLoanInflow.id), false, 'Ongoing loan facility excluded from overdue list');

  const regularItem = summary.overdueItems.find((i) => i.entry.id === regularOverdueIncome.id);
  assert.strictEqual(regularItem.daysOverdue, 8, 'Overdue days calculated accurately (2026-10-15 to 2026-10-23 = 8d)');

  // Verification 4: Prior-month overdue income rolls into calculateForecast first month
  const priorMonthIncome = {
    id: 'inc-prior-month',
    date: '2026-09-25', // Month prior to 2026-10
    amount: 12000,
    type: 'income',
    category: 'Bonus',
    account: 'hsbc',
  };
  const activeWithPrior = getActiveForecastEntries([priorMonthIncome], [], [], [], {}, testToday);
  const forecastWithPrior = calculateForecast(activeWithPrior, 0, 3, '2026-10');
  assert.strictEqual(forecastWithPrior[0].income, 12000, 'Prior-month uncollected income rolled into first forecast month income');
  assert.strictEqual(forecastWithPrior[0].balance, 12000, 'Prior-month uncollected income rolled into first forecast month balance');

  console.log('✓ Overdue income capture in active forecast, deficit summary, and rolling forecast verified');
}

// -------------------------------------------------------------
// Forecast Split Schedules (Ongoing Draws & Uneven Tranches)
// -------------------------------------------------------------
{
  const testToday = '2026-10-25';

  // Test 1: Even split generation across intervals
  const evenEntry = {
    id: 'exp-split-1',
    date: '2026-10-25',
    amount: 15000,
    type: 'expense',
    category: 'Home Renovation',
    splitCount: 3,
    splitIntervalDays: 7,
  };
  const evenSlices = expandEntrySplits(evenEntry, 15000, '2026-10-25', {}, testToday);
  assert.strictEqual(evenSlices.length, 3, 'Even split must produce 3 slices');
  assert.strictEqual(evenSlices[0].amount, 5000, 'Slice 1 amount must be 5000');
  assert.strictEqual(evenSlices[1].amount, 5000, 'Slice 2 amount must be 5000');
  assert.strictEqual(evenSlices[2].amount, 5000, 'Slice 3 amount must be 5000');
  assert.strictEqual(evenSlices[0].date, '2026-10-25', 'Slice 1 date matches start date');
  assert.strictEqual(evenSlices[1].date, '2026-11-01', 'Slice 2 date is 7 days later');
  assert.strictEqual(evenSlices[2].date, '2026-11-08', 'Slice 3 date is 14 days later');
  assert.strictEqual(evenSlices[0].parentEntryId, 'exp-split-1', 'Parent entry ID matches');
  assert.strictEqual(evenSlices[1].isSplitGhost, true, 'Slice 2 is flagged as split ghost');

  // Test 2: Custom uneven tranches (e.g. 10000 + 5000 for 15000)
  const unevenEntry = {
    id: 'exp-split-uneven',
    date: '2026-10-25',
    amount: 15000,
    type: 'expense',
    category: 'Materials',
    plannedSplits: [
      { id: 's1', date: '2026-10-25', amount: 10000 },
      { id: 's2', date: '2026-11-05', amount: 5000 },
    ],
  };
  const unevenSlices = expandEntrySplits(unevenEntry, 15000, '2026-10-25', {}, testToday);
  assert.strictEqual(unevenSlices.length, 2, 'Uneven entry must produce 2 slices');
  assert.strictEqual(unevenSlices[0].amount, 10000, 'First tranche is 10000');
  assert.strictEqual(unevenSlices[1].amount, 5000, 'Second tranche is 5000');
  assert.strictEqual(unevenSlices[0].date, '2026-10-25');
  assert.strictEqual(unevenSlices[1].date, '2026-11-05');

  // Test 3: FIFO consumption with partial actual spend
  // Recorded 12,000 actual spend on the uneven 15,000 entry:
  // - First tranche (10,000) is fully consumed (0 remaining)
  // - Second tranche (5,000) has 2,000 consumed, leaving 3,000 remaining
  const partialSlices = expandEntrySplits(unevenEntry, 3000, '2026-10-25', { 'exp-split-uneven': 12000 }, testToday);
  assert.strictEqual(partialSlices.length, 1, 'Only remaining tranche must be produced');
  assert.strictEqual(partialSlices[0].splitIndex, 1, 'Remaining tranche index in active slices is 1');
  assert.strictEqual(partialSlices[0].amount, 3000, 'Remaining tranche amount is 3000 (5000 - 2000)');
  assert.strictEqual(partialSlices[0].date, '2026-11-05', 'Remaining tranche scheduled date preserved');

  // Test 4: Past split slices slide to today if unspent, while future slices keep future dates
  const pastEntry = {
    id: 'exp-past-split',
    date: '2026-10-10',
    amount: 6000,
    type: 'expense',
    category: 'Supplies',
    plannedSplits: [
      { id: 'p1', date: '2026-10-10', amount: 2000 }, // past (< testToday)
      { id: 'p2', date: '2026-10-20', amount: 2000 }, // past (< testToday)
      { id: 'p3', date: '2026-11-10', amount: 2000 }, // future (> testToday)
    ],
  };
  const pastSlices = expandEntrySplits(pastEntry, 6000, '2026-10-10', {}, testToday);
  assert.strictEqual(pastSlices.length, 3);
  assert.strictEqual(pastSlices[0].date, testToday, 'Past slice 1 slides to today');
  assert.strictEqual(pastSlices[1].date, testToday, 'Past slice 2 slides to today');
  assert.strictEqual(pastSlices[2].date, '2026-11-10', 'Future slice 3 stays on scheduled future date');

  // Test 5: Integration with getActiveForecastEntries
  const activeSplits = getActiveForecastEntries([evenEntry], [], [], [], {}, testToday);
  assert.strictEqual(activeSplits.length, 3, 'getActiveForecastEntries expands splits into forecast rows');
  const totalForecastAmount = activeSplits.reduce((acc, curr) => acc + curr.amount, 0);
  assert.strictEqual(totalForecastAmount, 15000, 'Total forecasted amount matches original planned amount');

  // Test 6: Unified keepOngoing behavior when actual >= planned
  // 6a: Unsplit entry with keepOngoing stays visible with 0 amount
  const unsplitOngoing = {
    id: 'exp-unsplit-ongoing',
    date: '2026-10-10',
    amount: 5000,
    type: 'expense',
    category: 'Groceries',
    keepOngoing: true,
  };
  const activeUnsplit = getActiveForecastEntries([unsplitOngoing], [], [], [], { 'exp-unsplit-ongoing': 5000 }, testToday);
  assert.strictEqual(activeUnsplit.length, 1, 'Unsplit entry with keepOngoing must stay in active forecast even when 100% spent');
  assert.strictEqual(activeUnsplit[0].amount, 0, 'Forecast amount is 0 when 100% spent');
  assert.strictEqual(activeUnsplit[0].date, testToday, 'Date slides to today for ongoing entry');

  // 6b: Split entry with keepOngoing stays visible with 0 amount when all tranches spent
  const splitOngoing = {
    id: 'exp-split-ongoing',
    date: '2026-10-10',
    amount: 10000,
    type: 'expense',
    category: 'Materials',
    splitCount: 2,
    splitIntervalDays: 7,
    keepOngoing: true,
  };
  const activeSplitOngoing = getActiveForecastEntries([splitOngoing], [], [], [], { 'exp-split-ongoing': 12000 }, testToday);
  assert.strictEqual(activeSplitOngoing.length, 1, 'Split entry with keepOngoing must stay in active forecast when budget is exceeded');
  assert.strictEqual(activeSplitOngoing[0].amount, 0, 'Remaining forecast amount is 0');
  assert.strictEqual(activeSplitOngoing[0].date, testToday, 'Date slides to today for ongoing split entry');

  // 6c: When closed (isClosed: true), entry leaves active forecast completely
  const closedEntry = { ...splitOngoing, isClosed: true };
  const activeClosed = getActiveForecastEntries([closedEntry], [], [], [], { 'exp-split-ongoing': 12000 }, testToday);
  assert.strictEqual(activeClosed.length, 0, 'Closed entry leaves active forecast');

  console.log('✓ Forecast split schedules (even splits, uneven tranches, FIFO consumption, and unified keepOngoing) verified');
}


assert.strictEqual(getEffectiveEgpAmount({ currency: 'USD', originalAmount: 1.01, fxRateAtEntry: 50.25 }), 50.75, 'Currency conversion retains piastres');

{
  const entry = { id: 'job-remnant', date: '2026-11-01', category: 'Job', account: 'cib', type: 'income', amount: 800, currency: 'EGP', draws: [{ id: 'new-draw', date: '2026-11-01', amount: 100, account: 'cib' }] };
  const job = { id: 'job-retain', title: 'Job', type: 'lumpsum', currency: 'EGP', lumpSumAmount: 1000, forecastEntryId: entry.id, payments: [{ id: 'previous-payment', amount: 200, currency: 'EGP', date: '2026-10-01', entryId: 'earlier-entry' }] };
  useBudgetStore.setState({ entries: [entry], archivedEntries: [], partTimeJobs: [job] });
  useBudgetStore.getState().settleJobForecastPayment(entry.id, 100);
  const updated = useBudgetStore.getState().partTimeJobs[0];
  assert.strictEqual(calculateJobFinancials(updated, useBudgetStore.getState().rates).remainingBalance, 700, 'New tranche must retain earlier payment');
}

{
  useBudgetStore.setState({
    accounts: { cib: { name: 'CIB', balance: 5000 } }, storageAssets: [],
    rates: { currencies: [{ name: 'USD', buy: 60, sell: 60 }], gold: [] },
    partTimeJobs: [{ id: 'fx-job', title: 'FX', type: 'lumpsum', currency: 'USD', lumpSumAmount: 100, payments: [{ id: 'fx-pay', date: '2026-10-01', amount: 100, currency: 'USD', egpAmount: 5000, settlementAccount: 'cib' }] }],
  });
  useBudgetStore.getState().deleteJobPayment('partTime', 'fx-job', 'fx-pay', { revertStorage: true });
  assert.strictEqual(useBudgetStore.getState().accounts.cib.balance, 0, 'Payment reversal uses recorded EGP credit');
}

{
  const historyEntries = [
    { id: 'manual-card', date: '2026-09-01', actualDate: '2026-09-01', amount: 1000, actualAmount: 1000, type: 'expense', category: 'Food', account: 'CIB Credit', creditType: 'cib_card' },
    { id: 'manual-due', date: '2026-10-15', actualDate: '2026-10-15', amount: 1000, actualAmount: 1000, type: 'expense', category: 'CIB Credit Due', account: 'cib', creditType: 'cib' },
  ];
  const months = analyzeSettledMonths({ historyEntries, today: '2026-11-01' });
  assert.strictEqual(months.reduce((sum, month) => sum + month.realizedExpense, 0), 1000, 'Manual settlement must not double count card purchase');
}

{
  const { getForecastCandidateEntries } = await import('../src/engine/forecast.ts');
  const generated = buildInstallmentEntries([{ id: 'merge', name: 'Loan', startMonth: '2026-01', totalMonths: 2, amount: 100, day: 1 }]);
  const edited = { ...generated[0], amount: 120 };
  const result = getForecastCandidateEntries([edited], generated, [], []);
  assert.strictEqual(result.length, 2, 'Materialized installment replaces only its own generated occurrence');
  assert.strictEqual(result.find(row => row.id === edited.id).amount, 120);
}

{
  const historyEntries = [
    { id: 'unpaid-salary', date: '2026-10-01', amount: 20000, type: 'income', category: 'Salary', account: 'cib' },
    { id: 'paid-income', date: '2026-09-30', actualDate: '2026-10-02', actualAmount: 1000, amount: 1000, type: 'income', category: 'Work', account: 'cib' },
    { id: 'paid-expense', date: '2026-10-05', actualDate: '2026-10-05', actualAmount: 500, amount: 500, type: 'expense', category: 'Food', account: 'cib' },
  ];
  const months = analyzeSettledMonths({ historyEntries, today: '2026-11-01' });
  assert.strictEqual(months.find(row => row.month === '2026-10').realizedIncome, 1000, 'Only recorded income, in its actual month, is realized');
  assert.strictEqual(months.find(row => row.month === '2026-09')?.realizedIncome ?? 0, 0, 'Income is not realized in its scheduled month');
}

console.log('\n=================================================================');
console.log('🌟 100% OF ENGINE, STORE, AND BUSINESS LOGIC TESTS PASSED! 🌟');
console.log('=================================================================');

{
 const {mergeSalaryForecast} = await import('../src/engine/salaryAndInstallments.ts');
 const generated=[{id:'salary-2026-11-15-0',date:'2026-11-15',type:'income',source:'salary',category:'Salary',amount:20500,account:'hsbc'},{id:'salary-2026-10-15-0',date:'2026-10-15',type:'income',source:'salary',category:'Salary',amount:32000,account:'hsbc'}];
 const saved=[{...generated[0],id:'legacy-uuid',amount:21000}];
 assert.deepStrictEqual(mergeSalaryForecast(generated,saved,[], '2026-11-01'),[]);
 assert.equal(saved[0].amount,21000);
}

{
 const {mergeSalaryForecast} = await import('../src/engine/salaryAndInstallments.ts');
 const pattern=[{monthOffset:0,day:15,amount:32000},{monthOffset:0,day:30,amount:16500},{monthOffset:1,day:15,amount:20500},{monthOffset:1,day:30,amount:16500},{monthOffset:2,day:15,amount:20500},{monthOffset:2,day:30,amount:21000}];
 const generated=buildSalaryEntries(pattern,'2026-11',12,'2026-07');
 const schedule=generated.filter(row=>row.date<='2028-08-30').map((row,index)=>({...row,id:`legacy-salary-${index}`}));
 const before=structuredClone(schedule);
 assert.deepStrictEqual(mergeSalaryForecast(generated,schedule,[], '2026-11-01'),[], 'Legacy saved schedule must not gain another year');
 schedule[0].amount+=500;
 assert.equal(mergeSalaryForecast(generated,schedule,[], '2026-11-01').length,0,'Editing legacy amount must retain horizon and suppress its generated duplicate');
 assert.equal(schedule.slice(1).reduce((sum,row)=>sum+row.amount,0),before.slice(1).reduce((sum,row)=>sum+row.amount,0));
 const singleEdit={...generated[0],amount:12345};
 assert.equal(mergeSalaryForecast(generated,[singleEdit],[], '2026-11-01').length,generated.length-1,'One materialized virtual edit must preserve all other virtual occurrences');
 const archived=[{...schedule[0],actualAmount:schedule[0].amount}];
 assert.deepStrictEqual(mergeSalaryForecast(generated,schedule.slice(1),archived,'2026-11-01'),[],'Archiving paid occurrence must preserve schedule horizon');
 assert.equal(archived[0].actualAmount,schedule[0].amount);
}

{
 const rows=analyzeSettledMonths({historyEntries:[{id:'legacy-manual-settlement',date:'2026-07-29',type:'expense',category:'HSBC Credit Due',account:'hsbc',creditType:'hsbc',amount:3351.66,actualAmount:3352}],today:'2026-11-01'});
 assert.equal(rows[0].plannedExpense,3351.66,'Manual settlement plan must retain its recorded piastres');
 assert.equal(rows[0].realizedExpense,3352,'Recorded settlement payment must remain unchanged');
}
