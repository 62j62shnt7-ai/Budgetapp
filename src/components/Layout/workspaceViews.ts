import { Activity, AlertTriangle, Briefcase, CreditCard, History, Landmark, LayoutDashboard, Settings, Vault, ArrowLeftRight } from 'lucide-react';
import type { ViewTab } from '../../types';

export const workspaceViews = {
  dashboard: { title: 'Overview', description: 'See where your money stands, what’s due, and what comes next.', icon: LayoutDashboard },
  cashflow: { title: 'Cash Flow', description: 'Plan income, expenses, and installments, and settle items as they happen.', icon: Activity },
  history: { title: 'History', description: 'Find posted activity, review actuals, and see where your money went.', icon: History },
  accounts: { title: 'Accounts', description: 'Review bank balances, move money, and manage transfer fees.', icon: Landmark },
  cards: { title: 'Cards', description: 'Check what’s due on each card and follow payments back to Cash Flow.', icon: CreditCard },
  storage: { title: 'Assets', description: 'Track gold, foreign currency, and other holdings separately from spending cash.', icon: Vault },
  deficits: { title: 'Deficits', description: 'See when balances fall short and review ways to cover the gap.', icon: AlertTriangle },
  jobs: { title: 'Jobs', description: 'Track work, expenses, invoices, and payments in one place.', icon: Briefcase },
  rates: { title: 'Rates', description: 'Manage the exchange and gold rates used to value your holdings.', icon: ArrowLeftRight },
  tools: { title: 'Tools', description: 'Back up your data, customize your workspace, and manage sync.', icon: Settings },
} satisfies Record<ViewTab, { title: string; description: string; icon: typeof Activity }>;

export const viewGroups: { label: string; tabs: ViewTab[] }[] = [
  { label: 'Activity', tabs: ['dashboard', 'cashflow', 'history'] },
  { label: 'Money', tabs: ['accounts', 'cards', 'storage'] },
  { label: 'Planning', tabs: ['deficits', 'jobs'] },
  { label: 'Workspace', tabs: ['rates', 'tools'] },
];
