import type { ReactNode } from 'react';
import { ArrowRight, type LucideIcon } from 'lucide-react';
import type { CashEntry, EntryDraw } from '../../types';
import { linkedCardKey } from '../../engine/creditCards';
import { cardPaymentAccount } from '../../engine/entryPayments';
import { DateUtils, formatMoney, formatWholeMoney } from '../../engine/dateUtils';

export const displayAccountName = (value?: string) => value?.trim().toUpperCase() ?? '';
// The parent account is the planned funding source, not necessarily the posted one.
export function postedFundingName(entry: CashEntry, draws: EntryDraw[] = entry.draws ?? []): string {
  if (!entry.draws?.some(linkedCardKey) || !draws.length) return displayAccountName(entry.account);
  const names = draws.filter(draw => draw.amount > 0).map(draw => {
    const card = linkedCardKey(draw);
    return card ? displayAccountName(cardPaymentAccount(card)) : displayAccountName(draw.account || entry.account);
  });
  return [...new Set(names.filter(Boolean))].join(' + ') || displayAccountName(entry.account);
}
export const money = (value: number) => formatMoney(value);
export const whole = (value: number) => formatWholeMoney(value);
export const shortDate = (value: string) => value ? DateUtils.formatDisplayDate(value) : 'Not scheduled';
export const monthName = (month: string) => new Intl.DateTimeFormat('en', {month:'long', year:'numeric', timeZone:'UTC'}).format(new Date(month+'-01T00:00:00Z'));
export function Action({ children, onClick, icon: Icon, primary = false, disabled = false }: {
  children: ReactNode; onClick: () => void; icon?: LucideIcon; primary?: boolean; disabled?: boolean;
}) {
  return <button type="button" className={`cal-button ${primary?'cal-primary':''}`} onClick={onClick} disabled={disabled}>{Icon && <Icon size={15} aria-hidden="true" />}{children}</button>;
}
export function Sheet({ title, kicker, children, actions, className = '' }: {
 title: string; kicker: string; children: ReactNode; actions?: ReactNode; className?: string;
}) {
 return <section className={`cal-sheet ${className}`}>
   <header className="cal-sheet-title"><div><p className="cal-kicker">{kicker}</p><h2>{title}</h2></div>{actions && <div className="cal-actions">{actions}</div>}</header>
   {children}
 </section>;
}
export function Empty({ children }: { children: ReactNode }) { return <p className="cal-empty">{children}</p>; }
type FinanceTone = 'in'|'out'|'warn'|'info'|'neutral';
export const amountTone = (value: number, direction?: 'in'|'out'): FinanceTone =>
  value === 0 ? 'neutral' : direction ?? (value < 0 ? 'out' : 'in');

export function Fact({ label, children, id, tone }: { label: string; children: ReactNode; id?: string; tone?: FinanceTone }) {
 return <div className="cal-fact"><span>{label}</span><strong id={id} data-finance-tone={tone}>{children}</strong></div>;
}
export function Item({ label, sub, amount, tone, onClick, forecastRisk }: {
 label: ReactNode; sub?: ReactNode; amount?: ReactNode; tone?: FinanceTone; onClick?: () => void; forecastRisk?: 'shortfall'|'recovery';
}) {
 const parts=<><span className="cal-item-copy"><b>{label}</b>{sub && <small>{sub}</small>}</span><strong className={tone?`cal-${tone}`:undefined} data-finance-tone={tone}>{amount}</strong>{onClick&&<ArrowRight size={14} aria-hidden="true"/>}</>;
 return onClick?<button type="button" className="cal-item" data-forecast-risk={forecastRisk} onClick={onClick}>{parts}</button>:<div className="cal-item cal-static" data-forecast-risk={forecastRisk}>{parts}</div>;
}
