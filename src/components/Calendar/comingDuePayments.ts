import { isCreditCardExpense } from '../../engine/creditCards';
import { DateUtils } from '../../engine/dateUtils';
import type { CashEntry, CreditDueFundingAlert } from '../../types';

type ComingDuePayment =
  | { kind: 'expense'; date: string; entry: CashEntry }
  | { kind: 'card'; date: string; alert: CreditDueFundingAlert };

export function getComingDuePayments(
  expenses: CashEntry[],
  funding: CreditDueFundingAlert[],
  today: string,
): ComingDuePayment[] {
  const cutoff = DateUtils.addDays(today, 7);
  const payments: ComingDuePayment[] = [];
  const cardIds = new Set(funding.map(alert => alert.entryId));
  for (const entry of expenses) {
    if (entry.type !== 'expense' || entry.isClosed || !(entry.amount > 0) || !entry.date || entry.date > cutoff) continue;
    if (cardIds.has(entry.id) || entry.isCreditSettlement || entry.id.startsWith('credit-settlement-') || isCreditCardExpense(entry)) continue;
    payments.push({ kind: 'expense', date: entry.date, entry });
  }
  for (const alert of funding) {
    if (alert.remainingDue > 0 && alert.settlementDate && alert.settlementDate <= cutoff) {
      payments.push({ kind: 'card', date: alert.settlementDate, alert });
    }
  }
  return payments.sort((a, b) => a.date.localeCompare(b.date));
}
