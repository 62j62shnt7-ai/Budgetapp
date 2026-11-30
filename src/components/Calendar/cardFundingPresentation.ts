import type { CreditDueFundingAlert } from '../../types';

export function cardFundingPresentation(alert: CreditDueFundingAlert) {
 const days = alert.daysUntilSettlement;
 const due = days < 0
  ? `${Math.abs(days)}d overdue`
  : days === 0 ? 'Due today' : `Due in ${days}d`;

 if (alert.status === 'settled') return { tone: 'neutral', label: 'Settled', due } as const;
 if (alert.status === 'funded') {
  return { tone: 'in', label: alert.isFundedByProjectedIncome && alert.accountBalance < alert.remainingDue
   ? 'Funded by scheduled income' : 'Funded', due } as const;
 }

 const canCover = Boolean(alert.canBeCoveredByTransfer && alert.suggestedSourceAccount);
 if (canCover) {
  const label = days < 0 ? 'Overdue: transfer needed'
   : alert.status === 'critical_shortfall' ? 'Due soon: transfer needed'
   : alert.isAlert ? 'Approaching: transfer needed'
   : 'Transfer can cover';
  return { tone: alert.isAlert ? 'warn' : 'info', label, due } as const;
 }
 const label = days < 0 ? 'Overdue: underfunded'
  : alert.status === 'critical_shortfall' ? 'Critical shortfall'
  : alert.isAlert ? 'Approaching shortfall' : 'Upcoming shortfall';
 return { tone: alert.isAlert ? 'out' : 'warn', label, due } as const;
}
