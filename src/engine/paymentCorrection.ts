import type { CashEntry, EntryDraw } from '../types';
import { isCreditCardExpense, isCreditSettlementRow, linkedCardKey } from './creditCards';
import { normalizeCurrencyCode } from './currency';
import { calculateInstaPayFee, isValidInstaPayFeeConfig } from './instapayFees';
import { isHomeExpense } from './homeAllocations';

export const paymentCents = (value: number) => Math.round(value * 100);

export function canCorrectPartialPayment(entry: CashEntry, draw: EntryDraw): boolean {
  return entry.type === 'expense' && (!entry.currency || normalizeCurrencyCode(entry.currency) === 'EGP')
    && !entry.locked && !entry.conversionType && !entry.jobId && !entry.loanId && !entry.linkedInflowId
    && !entry.storageAssetId && !entry.account?.startsWith('storage:') && !entry.paidFromHome
    && !entry.id.startsWith('credit-settlement-') && !entry.isCreditSettlement && !isCreditSettlementRow(entry) && !isCreditCardExpense(entry)
    && !draw.storageAssetId && !draw.account?.startsWith('storage:') && !draw.paidFromHome;
}

export function paymentFunding(draw: EntryDraw) {
  if (linkedCardKey(draw)) return 'record-only';
  if (draw.paymentMethod === 'instapay' || draw.instapayFeeAmount !== undefined || draw.bankDebitRecorded === true)
    return 'debited';
  if (draw.bankDebitRecorded === false || draw.account === 'none') return 'record-only';
  return 'unknown';
}

export function correctPartialPayment(
  entry: CashEntry, index: number, recordedTotal: number, amount: number, date: string, today: string,
  originalFunding?: 'debited' | 'record-only',
) {
  const draws = [...(entry.draws ?? [])];
  const before = draws[index];
  if (!before || !canCorrectPartialPayment(entry, before)) throw new Error('This payment needs its original workflow.');
  const cents = paymentCents(amount);
  if (!Number.isSafeInteger(cents) || cents <= 0 || cents / 100 !== amount)
    throw new Error('Enter a positive amount with up to two decimal places.');
  const parsed = new Date(date + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(+parsed) || parsed.toISOString().slice(0, 10) !== date || date > today)
    throw new Error('Enter a valid payment date no later than today.');
  if (draws.some(d => !Number.isSafeInteger(paymentCents(d.amount)) || d.amount <= 0))
    throw new Error('The original payment breakdown has an invalid amount.');
  const prior = draws.reduce((sum, draw) => sum + paymentCents(draw.amount), 0);
  if (prior !== paymentCents(recordedTotal)) throw new Error('The payments do not match the recorded total. Review the original entry first.');
  const changedAmount = cents !== paymentCents(before.amount);
  const total = prior - paymentCents(before.amount) + cents;
  const planned = paymentCents(entry.amount);
  const flexibleHome = isHomeExpense(entry);
  if (!Number.isSafeInteger(total) || (!flexibleHome &&
      (!Number.isSafeInteger(planned) || planned <= 0 || (total > planned && total > prior))))
    throw new Error('The corrected payments would exceed the planned amount.');
  const funding = paymentFunding(before);
  const effective = funding === 'unknown' ? originalFunding : funding;
  if (changedAmount && !effective) throw new Error('Confirm whether this payment originally reduced the bank balance.');
  const updated: EntryDraw = { ...before, amount, date };
  let debitDelta = 0;
  if (changedAmount && effective === 'debited') {
    if (!before.account || before.account === 'none') throw new Error('The original bank account is not recorded. You can still correct the date.');
    const oldFee = paymentCents(before.instapayFeeAmount ?? 0);
    if (before.paymentMethod === 'instapay' || before.instapayFeeAmount !== undefined) {
      if (!isValidInstaPayFeeConfig(before.instapayFeeRule) || !Number.isSafeInteger(oldFee) || oldFee < 0)
        throw new Error('The original InstaPay fee rule is missing. You can still correct the date.');
      updated.instapayFeeAmount = calculateInstaPayFee(amount, before.instapayFeeRule);
      updated.instapayFeeBaseAmount = amount;
    }
    debitDelta = (cents + paymentCents(updated.instapayFeeAmount ?? 0) - paymentCents(before.amount) - oldFee) / 100;
  }
  if (changedAmount && funding === 'unknown') updated.bankDebitRecorded = effective === 'debited';
  draws[index] = updated;
  const actualDate = draws.map(draw => draw.date).filter(Boolean).sort().at(-1) ?? date;
  const updateClosure = changedAmount && !flexibleHome;
  const isClosed = total >= planned;
  return {
    updated: {
      ...entry, draws, actualAmount: total / 100, actualDate,
      ...(updateClosure ? { isClosed, keepOngoing: !isClosed } : {}),
    },
    accountKey: before.account,
    debitDelta,
    changed: changedAmount || before.date !== date,
  };
}
