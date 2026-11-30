import type { AccountBalance, StorageAsset } from '../types';

export type ProjectPaymentDestination =
  | { kind: 'asset'; id: string; label: string }
  | { kind: 'bank'; key: string; label: string }
  | { kind: 'unresolved' }
  | { kind: 'none' };

/** Resolve the original destination before considering a legacy currency match. */
export function resolveProjectPaymentDestination(
  destination: string | undefined,
  currency: string,
  accounts: Record<string, AccountBalance>,
  holdings: StorageAsset[],
): ProjectPaymentDestination {
  const raw = (destination ?? '').trim().toLowerCase();
  if (!raw || raw === 'none' || raw === 'unassigned' || /^(?:cib|hsbc)[ -](?:credit|card)(?: card)?$/.test(raw)) return { kind: 'none' };
  const key = raw.replace(/^(account:|storage:(?:existing-)?)/, '').trim();
  const byId = holdings.find(holding => holding.id.toLowerCase() === key);
  const matchingBanks = Object.entries(accounts).filter(([id, account]) =>
    !/credit|card/.test(id.toLowerCase()) && (id.toLowerCase() === key || account.name.trim().toLowerCase() === key)
  );
  const matchingNames = holdings.filter(holding => holding.name.trim().toLowerCase() === key);
  if (!raw.startsWith('account:') && byId) return { kind:'asset', id:byId.id, label:byId.name };
  if (raw.startsWith('storage:')) {
    // A missing explicit ID must not fall back to another holding.
    if (raw.startsWith('storage:existing-') || matchingNames.length !== 1) return { kind:'unresolved' };
    return { kind:'asset', id:matchingNames[0].id, label:matchingNames[0].name };
  }
  if (matchingBanks.length === 1 && (raw.startsWith('account:') || !matchingNames.length)) {
    const [id,account]=matchingBanks[0];
    return { kind:'bank', key:id, label:account.name };
  }
  if (raw.startsWith('account:') || matchingBanks.length) return { kind:'unresolved' };
  if (matchingNames.length === 1) return { kind:'asset', id:matchingNames[0].id, label:matchingNames[0].name };
  if (matchingNames.length > 1) return { kind:'unresolved' };
  const code=currency.toUpperCase();
  const legacy=code==='EGP'?[]:holdings.filter(a=>a.unit?.toUpperCase()===code || a.currency?.toUpperCase()===code);
  return legacy.length===1 ? { kind:'asset', id:legacy[0].id, label:legacy[0].name } : { kind:'unresolved' };
}
