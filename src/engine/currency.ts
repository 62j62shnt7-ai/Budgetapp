// ==========================================================================
// Currency, Gold & Valuation Engine
// ==========================================================================
import type { RatesData, StorageAsset } from '../types';

export const defaultRates: RatesData = {
  currencies: [
    { name: 'USD', sell: 48.5, buy: 48.4 },
    { name: 'EUR', sell: 52.1, buy: 52.0 },
    { name: 'SAR', sell: 12.9, buy: 12.8 },
    { name: 'AED', sell: 13.2, buy: 13.1 },
    { name: 'GBP', sell: 61.5, buy: 61.3 },
  ],
  gold: [
    { name: 'Gold 24', sell: 3600, buy: 3580 },
    { name: 'Gold 22', sell: 3300, buy: 3280 },
    { name: 'Gold 21', sell: 3150, buy: 3130 },
    { name: 'Gold 18', sell: 2700, buy: 2680 },
    { name: 'Gold coin', sell: 25200, buy: 25000 },
  ],
};

/**
 * Canonical form of a currency/unit code: trimmed and upper-cased.
 * Callers must use this rather than a bare `toUpperCase()`, because stored
 * codes routinely carry padding (`"USD "`) which would otherwise miss the
 * rate table and silently fall back to 1:1 conversion.
 */
export function normalizeCurrencyCode(code?: string | null): string {
  return (code || '').trim().toUpperCase();
}

/**
 * Resolve the EGP value of one unit of `code`.
 *
 * Returns `null` — never a silent `1.0` — when a non-EGP code has no known
 * rate. Converting an unpriced currency at 1:1 understates EGP figures by the
 * full exchange rate (a $5,000 job would read as 5,000 EGP), so callers must
 * decide explicitly what to do via {@link getCurrencyRateOr}.
 */
export function getCurrencyRate(rates: RatesData | null | undefined, code?: string): number | null {
  const wanted = normalizeCurrencyCode(code);
  if (!wanted || wanted === 'EGP') return 1.0;
  if (!rates) return null;

  if (Array.isArray(rates.currencies)) {
    const c = rates.currencies.find((item) => normalizeCurrencyCode(item?.name) === wanted);
    if (c) {
      const value = Number(c.sell ?? c.buy);
      if (Number.isFinite(value) && value > 0) return value;
    }
  }

  // Legacy flat payloads stored the rate directly on the rates object (e.g. `{ USD: 50 }`).
  const legacy = (rates as unknown as Record<string, unknown>)[wanted];
  const legacyValue = Number(legacy);
  if (legacy !== undefined && Number.isFinite(legacyValue) && legacyValue > 0) {
    return legacyValue;
  }

  return null;
}

/**
 * Like {@link getCurrencyRate}, but substitutes `fallback` when no rate is known.
 * Use this only where a missing rate is non-fatal (display helpers, best-effort
 * conversions). Prefer calling `getCurrencyRate` and surfacing the gap to the
 * user when the figure is money the user relies on.
 */
export function getCurrencyRateOr(
  rates: RatesData | null | undefined,
  code: string | undefined,
  fallback: number
): number {
  const normalized = normalizeCurrencyCode(code);
  if (!normalized || normalized === 'EGP') return 1.0;
  const rate = getCurrencyRate(rates, normalized);
  return rate === null ? fallback : rate;
}

export function resolveCurrencyRate(rates: RatesData | null | undefined, code?: string, fallback?: number): number {
  const norm = normalizeCurrencyCode(code);
  const foundDefault = defaultRates.currencies.find((c) => normalizeCurrencyCode(c.name) === norm);
  const defaultFallback = (foundDefault && (foundDefault.sell ?? foundDefault.buy)) || 48.5;
  return getCurrencyRateOr(rates, code, fallback ?? defaultFallback);
}

/**
 * Calculates the authoritative EGP equivalent of a cash entry, accounting for foreign currencies and fxRate.
 */
export function getEffectiveEgpAmount(
  entry: { amount?: number; originalAmount?: number; currency?: string; fxRateAtEntry?: number },
  rates?: RatesData | null
): number {
  if (!entry) return 0;
  const isForeign = Boolean(entry.currency && normalizeCurrencyCode(entry.currency) !== 'EGP');
  if (isForeign && entry.originalAmount !== undefined && entry.originalAmount !== null) {
    const savedRate = entry.fxRateAtEntry;
    if (!(savedRate && Number.isFinite(savedRate) && savedRate > 0) &&
        typeof entry.amount === 'number' && Number.isFinite(entry.amount)) return entry.amount;
    const fxRate = savedRate && Number.isFinite(savedRate) && savedRate > 0
      ? savedRate : getCurrencyRateOr(rates, entry.currency, 48.5);
    return Math.round(Number(entry.originalAmount) * fxRate * 100) / 100;
  }
  return Number(entry.amount || 0);
}

export function getAccountNativeCurrency(accountName: string, storageAssets: StorageAsset[] = []): string {
  const clean = (accountName || '').toLowerCase().trim();
  if (!clean) return 'EGP';
  const matchedStorage = storageAssets.find(
    (a) => a.id.toLowerCase() === clean || a.name.toLowerCase() === clean
  );
  if (matchedStorage) {
    const rawUnit = (matchedStorage.unit || '').toUpperCase();
    const rawCurr = (matchedStorage.currency || '').toUpperCase();
    const unit = rawUnit && rawUnit !== 'UNITS' ? rawUnit : rawCurr;
    if (['USD', 'DOLLARS', '$'].includes(unit)) return 'USD';
    if (['EUR', 'EUROS', '€'].includes(unit)) return 'EUR';
    if (['GBP', 'POUNDS', '£'].includes(unit)) return 'GBP';
    if (['SAR'].includes(unit)) return 'SAR';
    if (['AED'].includes(unit)) return 'AED';
    if (['EGP'].includes(unit)) return 'EGP';
    if (['USD', 'EUR', 'GBP', 'SAR', 'AED', 'EGP'].includes(unit)) return unit;
  }
  if (/\b(usd|\$|dollar|dollars)\b/i.test(clean)) return 'USD';
  if (/\b(eur|€|euro|euros)\b/i.test(clean)) return 'EUR';
  if (/\b(gbp|£|pound|pounds)\b/i.test(clean)) return 'GBP';
  if (/\b(sar|riyal|riyals)\b/i.test(clean)) return 'SAR';
  if (/\b(aed|dirham|dirhams)\b/i.test(clean)) return 'AED';
  return 'EGP';
}

export function convertAmountBetweenCurrencies(
  amountVal: number,
  fromCurr: string,
  toCurr: string,
  rates: RatesData | null | undefined
): number {
  const from = normalizeCurrencyCode(fromCurr) || 'EGP';
  const to = normalizeCurrencyCode(toCurr) || 'EGP';
  if (from === to || !amountVal) return amountVal;
  const fromRate = getCurrencyRate(rates, from);
  const toRate = getCurrencyRate(rates, to);
  // Refuse to invent a rate: an unpriced side returns the amount unchanged
  // rather than pretending the two currencies are at parity.
  if (fromRate === null || toRate === null || fromRate <= 0 || toRate <= 0) return amountVal;
  return Math.round(((amountVal * fromRate) / toRate) * 100) / 100;
}

export function computeSpreadPct(sell: number, buy: number): number {
  const mid = (Number(sell) + Number(buy)) / 2;
  if (!mid) return 0.006;
  return Math.abs(Number(sell) - Number(buy)) / mid;
}

export function applySpread(mid: number, spreadPct: number): { sell: number; buy: number } {
  return {
    sell: Math.round(mid * (1 + spreadPct / 2) * 100) / 100,
    buy: Math.round(mid * (1 - spreadPct / 2) * 100) / 100,
  };
}

export function resolveRateSourceValue(sourceValue: string | undefined, rates: RatesData): number | null {
  if (!sourceValue || sourceValue === 'manual') return null;
  const sep = sourceValue.indexOf(':');
  if (sep === -1) return null;
  const type = sourceValue.slice(0, sep);
  const name = sourceValue.slice(sep + 1);
  const list = type === 'gold' ? rates.gold : rates.currencies;
  const match = (list || []).find((item) => item.name.toLowerCase() === name.toLowerCase());
  return match ? match.sell : null;
}

export function storageValue(item: StorageAsset, rates?: RatesData): number {
  const qty = Number(item.quantity) || 0;
  let rate = Number(item.rate ?? item.buyPrice ?? 0);
  if (rates && item.rateSource && item.rateSource !== 'manual') {
    const resolved = resolveRateSourceValue(item.rateSource, rates);
    if (resolved !== null) rate = resolved;
  }
  // A non-numeric rate (e.g. "48,5" from an edited or imported asset) yields NaN,
  // which would poison every downstream total including the health score.
  if (!Number.isFinite(rate)) return 0;
  return Math.round(qty * rate * 100) / 100;
}

export function getCurrencySymbol(code: string): string {
  const upper = (code || '').toUpperCase();
  switch (upper) {
    case 'USD':
      return '$';
    case 'EUR':
      return '€';
    case 'GBP':
      return '£';
    case 'SAR':
      return 'SAR ';
    case 'AED':
      return 'AED ';
    case 'EGP':
      return 'EGP ';
    default:
      return `${code} `;
  }
}

export function formatNativeCurrency(quantity: number, unitOrCode?: string): string {
  const qty = Number(quantity) || 0;
  const upper = (unitOrCode || '').toUpperCase().trim();

  if (upper === 'USD' || upper === 'DOLLARS' || upper === '$') {
    return `$${qty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (upper === 'EUR' || upper === 'EUROS' || upper === '€') {
    return `€${qty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (upper === 'GBP' || upper === 'POUNDS' || upper === '£') {
    return `£${qty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (upper === 'SAR' || upper === 'AED' || upper === 'EGP') {
    return `${upper} ${qty.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  return `${qty.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} ${unitOrCode || 'units'}`;
}

export function inferAssetLocation(asset: Partial<StorageAsset>): {
  locationType: 'bank' | 'cash' | 'vault' | 'other';
  location: string;
  locationLabel: string;
} {
  if (asset.locationType) {
    const locType = asset.locationType;
    const loc = asset.location || (locType === 'bank' ? 'hsbc' : locType === 'cash' ? 'cash' : locType === 'vault' ? 'vault' : 'other');
    const locLabel = asset.locationLabel || (
      locType === 'bank'
        ? (loc.toLowerCase().includes('cib') ? 'CIB Foreign Account' : loc.toLowerCase().includes('hsbc') ? 'HSBC Foreign Account' : `${loc.toUpperCase()} Foreign Account`)
        : locType === 'cash'
        ? 'Physical Cash'
        : locType === 'vault'
        ? 'Physical Vault'
        : 'Storage'
    );
    return {
      locationType: locType,
      location: loc,
      locationLabel: locLabel,
    };
  }

  if (asset.location) {
    const loc = asset.location.toLowerCase();
    const locType: 'bank' | 'cash' | 'vault' | 'other' =
      loc === 'cash' ? 'cash' : loc === 'vault' ? 'vault' : (loc === 'hsbc' || loc === 'cib') ? 'bank' : 'other';
    return inferAssetLocation({ ...asset, locationType: locType, location: loc });
  }

  const name = (asset.name || '').toLowerCase();
  const category = (asset.category || '').toLowerCase();
  const rateSource = (asset.rateSource || '').toLowerCase();

  if (name.includes('cash') || name.includes('wallet') || name.includes('hand')) {
    return { locationType: 'cash', location: 'cash', locationLabel: 'Physical Cash' };
  }
  if (name.includes('hsbc')) {
    return { locationType: 'bank', location: 'hsbc', locationLabel: 'HSBC Foreign Account' };
  }
  if (name.includes('cib')) {
    return { locationType: 'bank', location: 'cib', locationLabel: 'CIB Foreign Account' };
  }
  if (category.includes('gold') || rateSource.startsWith('gold:') || name.includes('gold') || name.includes('silver') || name.includes('coin')) {
    return { locationType: 'vault', location: 'vault', locationLabel: 'Physical Vault' };
  }
  if (category.includes('currency') || rateSource.startsWith('currency:')) {
    return { locationType: 'bank', location: 'hsbc', locationLabel: 'HSBC Foreign Account' };
  }
  return { locationType: 'other', location: 'other', locationLabel: 'Storage' };
}

export function computeAssetEgpValue(asset: StorageAsset, rates: RatesData): number {
  return storageValue(asset, rates);
}

export function computeTotalStorageValue(assets: StorageAsset[], rates: RatesData): number {
  const total = (assets || []).reduce((sum, asset) => sum + storageValue(asset, rates), 0);
  return Math.round(total * 100) / 100;
}


// ==========================================================================
// Live Market Rates API
// ==========================================================================
export const CURRENCY_RATES_ENDPOINT = 'https://open.er-api.com/v6/latest/USD';
export const GOLD_PRICE_ENDPOINT = 'https://api.gold-api.com/price/XAU';
export const TROY_OUNCE_GRAMS = 31.1035;

export function egpPerUnit(liveRates: Record<string, number>, code: string): number | null {
  const egp = liveRates.EGP;
  if (!Number.isFinite(egp) || egp <= 0) return null;
  if (code === 'USD') return egp;
  const perUsd = liveRates[code];
  if (!Number.isFinite(perUsd) || perUsd <= 0) return null;
  return egp / perUsd;
}

export async function fetchLiveCurrencyRates(): Promise<Record<string, number>> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(CURRENCY_RATES_ENDPOINT, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!response.ok) throw new Error(`Currency rate request failed (${response.status})`);
    const data = await response.json();
    if (data.result !== 'success' || !data.rates || !Number.isFinite(data.rates.EGP) || data.rates.EGP <= 0) {
      throw new Error('Unexpected currency rate response');
    }
    return data.rates;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

export async function fetchLiveGoldSpotUsd(): Promise<number> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(GOLD_PRICE_ENDPOINT, { signal: controller.signal });
    clearTimeout(timeoutId);
    if (!response.ok) throw new Error(`Gold price request failed (${response.status})`);
    const data = await response.json();
    const price = Number(data.price ?? data.price_usd ?? data.rate ?? data.spotPrice);
    if (!Number.isFinite(price) || price <= 0) throw new Error('Unexpected gold price response');
    return price;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

export const RATE_AUTO_FETCH_INTERVAL_MS = 60 * 60 * 1000; // 1 hour

export async function autoFetchLatestRates(
  currentRates: RatesData,
  minIntervalMs: number = RATE_AUTO_FETCH_INTERVAL_MS
): Promise<RatesData | null> {
  // Do not pull automatically unless an hour has passed since the last fetch
  if (currentRates.lastFetched) {
    const lastTime = new Date(currentRates.lastFetched).getTime();
    if (!isNaN(lastTime) && Date.now() - lastTime < minIntervalMs) {
      return null;
    }
  }

  try {
    const [liveRates, xauUsd] = await Promise.all([
      fetchLiveCurrencyRates(),
      fetchLiveGoldSpotUsd().catch(() => null),
    ]);

    const updatedCurrencies = (currentRates.currencies || []).map((currency) => {
      const mid = egpPerUnit(liveRates, currency.name.toUpperCase());
      if (mid === null) return currency;
      const spreadPct = computeSpreadPct(currency.sell, currency.buy);
      const next = applySpread(mid, spreadPct);
      return { ...currency, ...next };
    });

    let updatedGold = currentRates.gold || [];
    const egpRate = liveRates.EGP || (currentRates.currencies || []).find((c) => c.name.toUpperCase() === 'USD')?.sell;
    if (xauUsd && egpRate) {
      const egpPerOz = xauUsd * egpRate;
      const egpPerGram24k = egpPerOz / TROY_OUNCE_GRAMS;
      updatedGold = (currentRates.gold || []).map((item) => {
        let mid: number | null = null;
        const lowerName = item.name.toLowerCase();
        if (lowerName.includes('coin') || lowerName.includes('pound')) {
          mid = egpPerGram24k * (21 / 24) * 8;
        } else {
          const match = item.name.match(/(\d+)\s*k/i) || item.name.match(/(\d+)/);
          if (match) {
            const karat = Math.min(24, Math.max(1, Number(match[1])));
            mid = egpPerGram24k * (karat / 24);
          }
        }
        if (mid === null) return item;
        const spreadPct = computeSpreadPct(item.sell, item.buy);
        const next = applySpread(mid, spreadPct);
        next.sell = Math.round(next.sell * 100) / 100;
        next.buy = Math.round(next.buy * 100) / 100;
        return { ...item, ...next };
      });
    }

    const nowIso = new Date().toISOString();
    return {
      currencies: updatedCurrencies,
      gold: updatedGold,
      previousStorageTotal: currentRates.previousStorageTotal,
      lastFetched: nowIso,
      currenciesLastFetched: nowIso,
      goldLastFetched: xauUsd && egpRate ? nowIso : (currentRates.goldLastFetched || currentRates.lastFetched),
    };
  } catch (err) {
    console.warn('Silent live rate auto-fetch skipped (network offline or unreachable):', err);
    return null;
  }
}

