import type { CashEntry, EntryDraw, InstaPayFeeConfig } from '../types';
import { calculateCreditSettlementDate, isCreditCardExpense, isCreditSettlementRow, linkedCardKey } from './creditCards';
import { DateUtils } from './dateUtils';
import { normalizeCurrencyCode } from './currency';
import { getEntryActualAmount, getLowestProjectedBalance } from './forecast';
import { buildForecastInputs, type ForecastInputs } from './forecastInputs';
import { calculateInstaPayFee } from './instapayFees';

export type LinkedCard = 'cib' | 'hsbc';
export type EntryPaymentFunding = {kind:'bank'; account:string; fee?:boolean} | {kind:'record-only'} | {kind:'card'; card:LinkedCard};
const round = (value:number) => Math.round(value * 100) / 100;
export function supportsCardFunding(entry:CashEntry) {
  return entry.type === 'expense' && (!entry.currency || normalizeCurrencyCode(entry.currency) === 'EGP')
    && !entry.locked && !entry.isClosed && !entry.conversionType && !entry.jobId && !entry.loanId
    && !entry.linkedInflowId && !entry.storageAssetId && !entry.account?.startsWith('storage:')
    && !isCreditCardExpense(entry) && !isCreditSettlementRow(entry)
    && !entry.draws?.some(d => d.storageAssetId);
}

export function cardPaymentAccount(card:LinkedCard) { return card === 'cib' ? 'CIB Credit' : 'HSBC Credit'; }
export function linkedCardCycle(card:LinkedCard, date:string) {
  return 'credit-settlement-' + card + '-' + DateUtils.getMonthKey(calculateCreditSettlementDate(date, card));
}

// Authoritative statement overrides are not silently changed by posting a charge.
export function cardPaymentConflict(inputs:ForecastInputs, card:LinkedCard, date:string) {
  const id = linkedCardCycle(card,date);
  const override = inputs.creditSettlementOverrides[id];
  if (override?.amount !== undefined || override?.isClosed || inputs.deletedForecasts.includes(id)) {
    return 'The destination statement is fixed, closed, or dismissed. Review it in Cards before recording this charge.';
  }
  return '';
}
export function buildEntryPayment(
  inputs:ForecastInputs, source:CashEntry, amount:number, date:string, funding:EntryPaymentFunding,
  today:string, flexibleHome:boolean, fees:InstaPayFeeConfig, drawId:string
) {
  const current = inputs.entries.find(e=>e.id===source.id) ?? source;
  if (current.isClosed || inputs.deletedForecasts.includes(current.id)) throw new Error('This entry is no longer open.');
  const previous = getEntryActualAmount(current,inputs.entryActuals);
  const parsed = new Date(date+'T00:00:00Z');
  if (!Number.isFinite(amount)||amount<=0||round(amount)!==amount||!Number.isSafeInteger(Math.round(amount*100))
    || (!flexibleHome && amount>round(current.amount-previous)) || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || !Number.isFinite(+parsed) || parsed.toISOString().slice(0,10)!==date || date>today)
    throw new Error('Enter a valid payment amount and date no later than today.');
  if (funding.kind==='card') {
    if (!supportsCardFunding(current)) throw new Error('This entry cannot be paid by credit card.');
    const conflict = cardPaymentConflict(inputs,funding.card,date);
    if (conflict) throw new Error(conflict);
  }
  const draws:EntryDraw[] = [...(current.draws??[])];
  if (draws.length && round(draws.reduce((sum,d)=>sum+d.amount,0))!==round(previous))
    throw new Error('The earlier payment breakdown does not match the recorded amount. Review it first.');
  if (!draws.length && previous>0) draws.push({
    id: drawId+'-prior', date:inputs.entryActualDates[current.id]||current.actualDate||current.date,
    amount:previous, tag:current.tag, account:current.account, paidFromHome:current.paidFromHome
  });
  const account = funding.kind==='card'?cardPaymentAccount(funding.card):funding.kind==='bank'?funding.account:'none';
  const fee = funding.kind==='bank'&&funding.fee?calculateInstaPayFee(amount,fees):0;
  const debit= funding.kind==='bank'?round(amount+fee):0;
  const bank= funding.kind==='bank'?inputs.accounts[funding.account]:undefined;
  if(funding.kind==='bank'&&(!bank||bank.balance<debit))throw new Error('The selected account does not have enough cash.');
  draws.push({
    id:drawId,date,amount,account,tag:current.tag,bankDebitRecorded:funding.kind==='bank',
    ...(funding.kind==='card'?{creditCard:funding.card}:{}),
    ...(funding.kind==='bank'&&funding.fee?{paymentMethod:'instapay' as const,instapayFeeAmount:fee,instapayFeeBaseAmount:amount,instapayFeeRule:{...fees}}:{})
  });
  const total=round(previous+amount), closed=!flexibleHome&&total>=current.amount;
  // Keep the planned cash account for the remaining obligation when a card is selected.
  const updated:CashEntry={...current,draws,actualAmount:total,actualDate:date,
    paidFromHome:undefined,isClosed:closed,keepOngoing:!closed,
    account:funding.kind==='card'?current.account:account};
  const entries=inputs.entries.some(e=>e.id===current.id)
    ? inputs.entries.map(e=>e.id===current.id?updated:e):[...inputs.entries,updated];
  const accounts=bank&&funding.kind==='bank'?{...inputs.accounts,[funding.account]:{...bank,balance:round(bank.balance-debit)}}:inputs.accounts;
  const next:ForecastInputs={...inputs,entries,accounts,
    entryActuals:{...inputs.entryActuals,[current.id]:total},
    entryActualDates:{...inputs.entryActualDates,[current.id]:date}};
  return {updated,next,debit,cycle:funding.kind==='card'?linkedCardCycle(funding.card,date):undefined};
}
export function previewEntryPayment(inputs:ForecastInputs, source:CashEntry, amount:number,date:string,
  funding:EntryPaymentFunding,today:string,flexibleHome:boolean,fees:InstaPayFeeConfig,months:number) {
  const payment=buildEntryPayment(inputs,source,amount,date,funding,today,flexibleHome,fees,'preview-payment');
  const forecast=buildForecastInputs(payment.next,months,today);
  const low=getLowestProjectedBalance(forecast.allCandidateEntries,forecast.totalCash);
  const statement=payment.cycle ? forecast.creditDueEntries.find(e=>e.id===payment.cycle):undefined;
  return {...payment,low,statement};
}
export function hasLinkedCardPayments(entry:CashEntry|null|undefined) { return Boolean(entry?.draws?.some(linkedCardKey)); }
