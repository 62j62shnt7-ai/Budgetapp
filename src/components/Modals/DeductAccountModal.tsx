import React, { useState, useMemo, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { DateUtils, formatMoney } from '../../engine/dateUtils';
import { getCurrencyRateOr, formatNativeCurrency, getAccountNativeCurrency, convertAmountBetweenCurrencies, normalizeCurrencyCode } from '../../engine/currency';
import type { CashEntry, EntryDraw, InstaPayRefund } from '../../types';
import type { PendingFullPayment } from './EntryModal';
import { flushStorageWrites, retryFailedStorageWrites } from '../../utils/storageAdapter';
import { Modal } from '../Common/Modal';
import { resolveSettlementAccountKey } from '../../engine/creditDueAlerts';
import { calculateInstaPayFee } from '../../engine/instapayFees';
import { isCreditCardExpense } from '../../engine/creditCards';
import { buildHomeAllocations, getHomePaymentParts, splitHomePayment, summarizeHomeAllocations } from '../../engine/homeAllocations';
import { getEntryActualAmount } from '../../engine/forecast';
import { Banknote, ArrowLeftRight } from 'lucide-react';

interface DeductAccountModalProps {
  isOpen: boolean;
  entry: CashEntry | null;
  actualAmount: number;
  refunds?: InstaPayRefund[];
  pending?: PendingFullPayment;
  onClose: () => void;
}

export const DeductAccountModal: React.FC<DeductAccountModalProps> = ({
  isOpen,
  entry,
  actualAmount,
  refunds,
  pending,
  onClose,
}) => {
  const {
    accounts,
    entries,
    archivedEntries,
    entryActuals,
    entryActualDates,
    storageAssets,
    rates,
    depositToStorageAsset,
    addStorageAsset,
    updateStorageAsset,
    updateAccountBalance,
    updateEntry,
    runTransaction,
    instapayFeeConfig,
    recordInstaPayDeduction,
    refundInstaPayPayments,
  } = useBudgetStore(
    useShallow((state) => ({
      accounts: state.accounts,
      entries: state.entries,
      archivedEntries: state.archivedEntries,
      entryActuals: state.entryActuals,
      entryActualDates: state.entryActualDates,
      storageAssets: state.storageAssets,
      rates: state.rates,
      depositToStorageAsset: state.depositToStorageAsset,
      addStorageAsset: state.addStorageAsset,
      updateStorageAsset: state.updateStorageAsset,
      updateAccountBalance: state.updateAccountBalance,
      updateEntry: state.updateEntry,
      runTransaction: state.runTransaction,
      instapayFeeConfig: state.instapayFeeConfig,
      recordInstaPayDeduction: state.recordInstaPayDeduction,
      refundInstaPayPayments: state.refundInstaPayPayments,
    }))
  );

  const [selectedAccountId, setSelectedAccountId] = useState<string>('hsbc');
  const [tag, setTag] = useState('');
  const [settlementMode, setSettlementMode] = useState<'foreign' | 'convert_egp'>('foreign');
  const [foreignDestination, setForeignDestination] = useState<string>('');
  const [customFxRate, setCustomFxRate] = useState<string>('');
  const [customEgpAmount, setCustomEgpAmount] = useState<string>('');
  const [includeInstaPayFee, setIncludeInstaPayFee] = useState(false);
  const [homeAmountInput, setHomeAmountInput] = useState<string | null>(null);

  const busy = useRef(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'retry'>('idle');
  const [paymentError, setPaymentError] = useState('');
  const [actualDateInput, setActualDateInput] = useState('');
  const isIncome = entry?.type === 'income';
  const isInstaPayRefund = actualAmount < 0 && Boolean(refunds?.length);
  const currency = normalizeCurrencyCode(entry?.currency) || 'EGP';
  const isForeign = currency !== 'EGP';
  const defaultRate = entry?.fxRateAtEntry || getCurrencyRateOr(rates, currency, 48.5);

  // Calculate foreign native amount added
  const foreignNativeAmount = isForeign
    ? Math.round((actualAmount / defaultRate) * 100) / 100
    : actualAmount;

  const targetStorageAsset = useMemo(() => {
    if (!isForeign || settlementMode !== 'foreign') return null;
    const assetId = foreignDestination.replace('storage:existing-', '').replace('storage:', '');
    return storageAssets.find((ast) => ast.id === assetId || ast.name.toLowerCase() === assetId.toLowerCase()) || null;
  }, [isForeign, settlementMode, foreignDestination, storageAssets]);

  const targetAssetUnit = targetStorageAsset
    ? (targetStorageAsset.unit || targetStorageAsset.currency || currency).toUpperCase()
    : currency;

  const targetAssetDeductAmount = useMemo(() => {
    if (!targetStorageAsset) return foreignNativeAmount;
    const targetCurr = getAccountNativeCurrency(targetStorageAsset.name, storageAssets);
    return convertAmountBetweenCurrencies(foreignNativeAmount, currency, targetCurr, rates);
  }, [targetStorageAsset, foreignNativeAmount, currency, rates, storageAssets]);

  const targetAccountLabel = useMemo(() => {
    if (isForeign && settlementMode === 'foreign') {
      return targetStorageAsset ? targetStorageAsset.name : 'Storage';
    }
    const acc = accounts[selectedAccountId];
    return acc ? acc.name : selectedAccountId.toUpperCase();
  }, [isForeign, settlementMode, targetStorageAsset, accounts, selectedAccountId]);

  const tagSuggestions = useMemo(() => {
    const baseSuggestions = [
      'Food',
      'Groceries',
      'Credit',
      'Loan',
      'Installment',
      'Rent',
      'Salary',
      'Bills',
      'Kids',
      'Part-Time',
      'Maintenance',
      'Electricity',
      'Internet',
      'Water',
      'Fuel',
    ];
    const extractedTags = [
      ...entries.map((e) => e.tag),
      ...entries.flatMap((e) => (e.draws || []).map((d) => d.tag)),
      ...archivedEntries.map((e) => e.tag),
      ...archivedEntries.flatMap((e) => (e.draws || []).map((d) => d.tag)),
    ].filter((t): t is string => Boolean(t && t.trim()));

    return Array.from(new Set([...baseSuggestions, ...extractedTags])).sort((a, b) => a.localeCompare(b));
  }, [entries, archivedEntries]);

  const [prevDeductKey, setPrevDeductKey] = useState<string>('');
  const currentDeductKey = `${isOpen}-${entry?.id || ''}-${actualAmount}`;
  if (currentDeductKey !== prevDeductKey) {
    setPrevDeductKey(currentDeductKey);
    if (entry && isOpen) {
      const isSettlement = entry.id.startsWith('credit-settlement-');
      let defaultAccId = 'hsbc';

      if (isSettlement) {
        defaultAccId = resolveSettlementAccountKey(entry, accounts);
      } else {
        const entryAccClean = (entry.account || '').trim();
        const entryAccLower = entryAccClean.toLowerCase();
        const matchedOperating = Object.keys(accounts).find((k) => k.toLowerCase() === entryAccLower);
        const matchedStorage = storageAssets.find(
          (a) => a.id === entryAccClean || a.name.toLowerCase() === entryAccLower
        );

        const isTargetingStorage = Boolean(
          matchedStorage ||
          entryAccLower.startsWith('storage:') ||
          ((entryAccLower.includes('cash') || entryAccLower.includes('storage')) && isForeign)
        );

        defaultAccId = matchedOperating || (accounts['hsbc'] ? 'hsbc' : accounts['cib'] ? 'cib' : Object.keys(accounts)[0] || 'hsbc');

        let defaultForeignDest = '';
        if (matchedStorage) {
          defaultForeignDest = `storage:${matchedStorage.id}`;
        } else {
          const matchedByCurrency = storageAssets.find((a) => {
            const u = (a.unit || a.currency || '').toUpperCase();
            return u === currency || (currency === 'USD' && u === 'DOLLARS') || (currency === 'EUR' && u === 'EUROS');
          });
          if (matchedByCurrency) {
            defaultForeignDest = `storage:${matchedByCurrency.id}`;
          } else if (storageAssets.length > 0) {
            defaultForeignDest = `storage:${storageAssets[0].id}`;
          }
        }

        setSelectedAccountId(defaultAccId);
        setForeignDestination(defaultForeignDest);

        // If user chose a bank operating account in EntryModal, default to convert_egp.
        // If user chose a storage asset or foreign reserve in EntryModal, default to foreign.
        if (isForeign) {
          setSettlementMode(isTargetingStorage ? 'foreign' : 'convert_egp');
        } else {
          setSettlementMode('convert_egp');
        }
      }

      setSelectedAccountId(defaultAccId);
      setTag(entry.tag || entry.subcategory || '');
      setCustomFxRate(String(defaultRate));
      setCustomEgpAmount(String(actualAmount));
      setIncludeInstaPayFee(false);
      setHomeAmountInput(null);
      setStatus('idle');
      setPaymentError('');
      setActualDateInput(entry.actualDate || DateUtils.todayString());
    }
  }

  if (!isOpen || !entry) return null;

  const isSettlementEntry = entry.id.startsWith('credit-settlement-');
  const canUseInstaPay = !isIncome
    && !isForeign
    && !isSettlementEntry
    && !isCreditCardExpense(entry)
    && actualAmount > 0
    && Boolean(accounts[selectedAccountId]);
  const instapayFeeAmount = canUseInstaPay && includeInstaPayFee
    ? calculateInstaPayFee(actualAmount, instapayFeeConfig)
    : 0;
  const bankDeductionTotal = Math.round(((Number(customEgpAmount) || actualAmount) + instapayFeeAmount) * 100) / 100;

  const currentEntry = entries.find((row) => row.id === entry.id) ??
    archivedEntries.find((row) => row.id === entry.id) ?? entry;
  const latestDraw = pending ? undefined : currentEntry.draws?.at(-1);
  const paymentAmount = Math.round(actualAmount * 100) / 100;
  const paymentDate = (pending ? actualDateInput : latestDraw?.date || entryActualDates[entry.id]) || currentEntry.actualDate || currentEntry.date;
  const homePaymentDraft: EntryDraw = {
    ...latestDraw,
    date: paymentDate,
    amount: paymentAmount,
    account: 'none',
    tag: tag.trim(),
  };
  const priorPaid = pending?.priorPaid ?? Math.round((getEntryActualAmount(currentEntry, entryActuals) - paymentAmount) * 100) / 100;
  const canSplitPayment = !isIncome && !isForeign && paymentAmount > 0 && priorPaid >= 0
    && (!latestDraw || (!latestDraw.paidFromHome && !latestDraw.paymentMethod && latestDraw.amount === paymentAmount))
    && getHomePaymentParts({ ...currentEntry, draws: [homePaymentDraft] }, entryActuals, entryActualDates).length > 0;
  const homeAdjustment = canSplitPayment
    ? summarizeHomeAllocations(buildHomeAllocations([...entries, ...archivedEntries], entryActuals, entryActualDates))
      .get(DateUtils.getMonthKey(paymentDate))
    : undefined;
  const maxHomeAmount = Math.min(paymentAmount,
    Math.round(((homeAdjustment?.capacity ?? 0) - (homeAdjustment?.total ?? 0)) * 100) / 100);
  const homeAmount = Number(homeAmountInput);
  const bankPortion = Math.round((paymentAmount - homeAmount) * 100) / 100;
  const splitFeeRule = bankPortion > 0 && canUseInstaPay && includeInstaPayFee ? instapayFeeConfig : undefined;
  const splitFee = splitFeeRule ? calculateInstaPayFee(bankPortion, splitFeeRule) : 0;
  const validHomeAmount = Number.isFinite(homeAmount) && homeAmount > 0 && homeAmount <= maxHomeAmount &&
    Math.round(homeAmount * 100) / 100 === homeAmount && (bankPortion === 0 || Boolean(accounts[selectedAccountId]));

  const getSavedEntry = () => {
    const state = useBudgetStore.getState();
    return state.entries.find(e => e.id === entry.id) ?? state.archivedEntries.find(e => e.id === entry.id) ?? entry;
  };

  const runPayment = async (label: string, apply: () => void, expectedDebit = 0) => {
    if (!pending) {
      runTransaction(label, apply);
      onClose();
      return;
    }
    if (busy.current || status !== 'idle') return;
    if (!pending.isCurrent()) {
      setPaymentError('This entry changed. Close and reopen the payment before saving.');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(actualDateInput) || actualDateInput > DateUtils.todayString()) {
      setPaymentError('Enter a payment date no later than today.');
      return;
    }
    const bank = useBudgetStore.getState().accounts[selectedAccountId];
    if (expectedDebit > 0 && (!bank || bank.balance < expectedDebit)) {
      setPaymentError('The selected account does not have enough cash. Choose another account or record without deducting.');
      return;
    }
    busy.current = true;
    setStatus('saving');
    setPaymentError('');
    try {
      runTransaction(`Record payment: ${entry.category}`, () => { pending.record(actualDateInput); apply(); });
    } catch (error) {
      setStatus('idle');
      setPaymentError(error instanceof Error ? error.message : 'Could not record this payment.');
      busy.current = false;
      return;
    }
    try {
      await flushStorageWrites();
      onClose();
    } catch {
      setStatus('retry');
      setPaymentError('Payment is recorded on screen, but not saved to this device. Retry saving without recording it again.');
    } finally { busy.current = false; }
  };

  const retryPayment = async () => {
    if (busy.current) return;
    busy.current = true;
    try { await retryFailedStorageWrites(); onClose(); }
    catch { setPaymentError('Still unable to save. Keep the page open and retry or use the recovery export.'); }
    finally { busy.current = false; }
  };

  const handlePayFromHome = () => {
    if (!validHomeAmount) return;
    void runPayment(`Pay from Home: ${entry.category}`, () => {
      const currentEntry = getSavedEntry();
      const latestDraw = currentEntry.draws?.at(-1);
      const previousDraws = (currentEntry.draws ?? []).slice(0, -1)
        .map((draw) => ({ ...draw, account: draw.account || currentEntry.account }));
      if (!latestDraw && priorPaid > 0) {
        previousDraws.push({
          date: entry.actualDate || paymentDate,
          account: currentEntry.account,
          amount: priorPaid,
          tag: currentEntry.tag,
          paidFromHome: currentEntry.paidFromHome,
        });
      }
      const draws = splitHomePayment(
        { ...homePaymentDraft, ...latestDraw, tag: tag.trim(), id: latestDraw?.id || `draw-${crypto.randomUUID()}` },
        homeAmount, selectedAccountId, splitFeeRule
      );
      if (bankPortion > 0) {
        const balance = useBudgetStore.getState().accounts[selectedAccountId].balance;
        updateAccountBalance(selectedAccountId, balance - bankPortion - splitFee);
      }
      updateEntry(entry.id, {
        account: bankPortion > 0 ? selectedAccountId : 'none',
        tag: tag.trim(),
        paidFromHome: undefined,
        draws: [...previousDraws, ...draws],
      });
    }, bankPortion + splitFee);
  };

  const handleForeignAmountChange = (val: string) => {
    setCustomFxRate(val);
    const r = Number(val) || defaultRate;
    setCustomEgpAmount(String(Math.round(foreignNativeAmount * r)));
  };

  const handleSaveWithoutDeposit = () => {
    const trimmedTag = tag.trim();
    if (isInstaPayRefund) {
      onClose();
      return;
    }
    void runPayment(`Record without deducting: ${entry.category}`, () => {
      const isSettlement = entry.id.startsWith('credit-settlement-');
      const override = isSettlement ? useBudgetStore.getState().creditSettlementOverrides[entry.id] : undefined;
      const currentEntry = getSavedEntry();

      const baseDraws = (isSettlement && override?.draws && override.draws.length > 0)
        ? override.draws
        : (currentEntry.draws || []);
      const updatedDraws = [...baseDraws];

      if (updatedDraws.length > 0) {
        const lastIndex = updatedDraws.length - 1;
        updatedDraws[lastIndex] = {
          ...updatedDraws[lastIndex],
          tag: trimmedTag,
          account: 'none',
        };
      }

      updateEntry(entry.id, {
        tag: trimmedTag,
        account: 'none',
        ...((pending ? updatedDraws.length > 0 : updatedDraws.length > 1 || updatedDraws.some((draw) => draw.paidFromHome))
          ? { draws: updatedDraws }
          : { draws: undefined }),
        ...(isSettlement
          ? { isClosed: entry.isClosed ?? true }
          : {}),
      });
    });
  };

  const handleDepositAndSave = () => {
    if (!entry) return;
    if (isInstaPayRefund && refunds) {
      refundInstaPayPayments({ entryId: entry.id, refunds });
      onClose();
      return;
    }
    if (canUseInstaPay && includeInstaPayFee) {
      void runPayment('Record InstaPay deduction', () => recordInstaPayDeduction({
        entryId: entry.id,
        principalAmount: actualAmount,
        accountKey: selectedAccountId,
        date: (pending ? actualDateInput : entry.actualDate) || entry.date,
        tag: tag.trim() || undefined,
      }), bankDeductionTotal);
      return;
    }
    void runPayment(`${isIncome ? 'Deposit' : 'Deduct'} Account: ${entry.category || 'Entry'}`, () => {
      const trimmedTag = tag.trim();
      let accountName = '';

      if (isForeign && settlementMode === 'foreign') {
        // 1. Keep in Foreign Currency -> Deposit or Deduct from Storage
        const assetId = foreignDestination.replace('storage:existing-', '').replace('storage:', '');
        const existing = storageAssets.find((a) => a.id === assetId || a.name.toLowerCase() === assetId.toLowerCase());
        if (existing) {
          const targetCurr = getAccountNativeCurrency(existing.name, storageAssets);
          const targetAmount = convertAmountBetweenCurrencies(foreignNativeAmount, currency, targetCurr, rates);
          if (isIncome) {
            depositToStorageAsset(existing.id, targetAmount);
          } else {
            const nextQty = Math.max(0, (Number(existing.quantity) || 0) - targetAmount);
            updateStorageAsset(existing.id, { quantity: nextQty });
          }
          accountName = existing.name;
        } else if (isIncome) {
          addStorageAsset({
            name: `${currency} Holdings`,
            category: 'Currency',
            quantity: foreignNativeAmount,
            unit: currency,
            buyPrice: Number(customFxRate) || defaultRate,
            rate: Number(customFxRate) || defaultRate,
            rateSource: `currency:${currency}`,
            currency: 'EGP',
            locationType: 'vault',
            location: 'vault',
            locationLabel: 'Reserve Holding',
          });
          accountName = `${currency} Holdings`;
        }
      } else {
        // 2. Deposit or Deduct from Operating EGP Account
        const acc = useBudgetStore.getState().accounts[selectedAccountId];
        if (acc) {
          const effectiveEgp = Number(customEgpAmount) || actualAmount;
          const currentBal = acc.balance || 0;
          const newBal = isIncome ? currentBal + effectiveEgp : currentBal - effectiveEgp;
          updateAccountBalance(selectedAccountId, newBal);
          accountName = selectedAccountId;
        }
      }

      const isSettlement = entry.id.startsWith('credit-settlement-');
      const override = isSettlement ? useBudgetStore.getState().creditSettlementOverrides[entry.id] : undefined;
      const currentEntry = getSavedEntry();

      const baseDraws = (isSettlement && override?.draws && override.draws.length > 0)
        ? override.draws
        : (currentEntry.draws || []);
      const updatedDraws = [...baseDraws];

      if (updatedDraws.length > 0) {
        const lastIndex = updatedDraws.length - 1;
        updatedDraws[lastIndex] = {
          ...updatedDraws[lastIndex],
          tag: trimmedTag,
          ...(accountName ? { account: accountName } : {}),
        };
      }

      updateEntry(entry.id, {
        tag: trimmedTag,
        ...(accountName ? { account: accountName } : {}),
        ...((pending ? updatedDraws.length > 0 : updatedDraws.length > 1 || updatedDraws.some((draw) => draw.paidFromHome))
          ? { draws: updatedDraws }
          : { draws: undefined }),
        ...(isSettlement ? { isClosed: entry.isClosed ?? true } : {}),
      });
    }, isIncome?0:bankDeductionTotal);
  };

  return (
    <Modal isOpen={isOpen} onClose={() => { if (!busy.current && status === 'idle') onClose(); }} maxWidth="580px"
      title={isInstaPayRefund ? 'Refund InstaPay Payment' : isIncome ? `Deposit to ${targetAccountLabel}` : `Deduct from ${targetAccountLabel}`}>
      <p style={{ margin: '12px 0 8px', fontSize: '14px', lineHeight: '1.5' }}>
        {isIncome ? (
          <>
            Deposit{' '}
            <strong>
              {isForeign && settlementMode === 'foreign' ? (
                targetStorageAsset && targetAssetUnit !== currency ? (
                  <>
                    {formatNativeCurrency(targetAssetDeductAmount, targetAssetUnit)}{' '}
                    <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                      (≈ {formatNativeCurrency(foreignNativeAmount, currency)})
                    </span>
                  </>
                ) : (
                  formatNativeCurrency(targetAssetDeductAmount, currency)
                )
              ) : (
                formatMoney(isInstaPayRefund ? Math.abs(actualAmount) : Number(customEgpAmount) || actualAmount)
              )}
            </strong>{' '}
            for <em>{entry.category}</em> into <strong>{targetAccountLabel}</strong>?
          </>
        ) : (
          <>
            {isInstaPayRefund ? 'Refund' : 'Deduct'}{' '}
            <strong>
              {isForeign && settlementMode === 'foreign' ? (
                targetStorageAsset && targetAssetUnit !== currency ? (
                  <>
                    {formatNativeCurrency(targetAssetDeductAmount, targetAssetUnit)}{' '}
                    <span style={{ fontSize: '12px', color: 'var(--muted)', fontWeight: 500 }}>
                      (≈ {formatNativeCurrency(foreignNativeAmount, currency)})
                    </span>
                  </>
                ) : (
                  formatNativeCurrency(targetAssetDeductAmount, currency)
                )
              ) : (
                formatMoney(isInstaPayRefund ? Math.abs(actualAmount) : Number(customEgpAmount) || actualAmount)
              )}
            </strong>{' '}
            for <em>{entry.category}</em> from <strong>{isInstaPayRefund ? 'the original bank account(s)' : targetAccountLabel}</strong>?
          </>
        )}
      </p>

      {isInstaPayRefund && (
        <div role="status" style={{ background: 'var(--surface-soft)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--line)', marginBottom: '12px', fontSize: '13px' }}>
          {refunds?.map((refund) => (
            <div key={refund.accountKey} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
              <span>{accounts[refund.accountKey]?.name || refund.accountKey.toUpperCase()} refund</span>
              <strong>{formatMoney(refund.principalAmount + refund.feeAmount)} (fee {formatMoney(refund.feeAmount)})</strong>
            </div>
          ))}
        </div>
      )}

      {!isInstaPayRefund && canUseInstaPay && (
        <div className="instapay-fee-panel" style={{ background: 'var(--surface-soft)', padding: '10px 12px', borderRadius: '8px', border: '1px solid var(--line)', marginBottom: '12px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: 0, cursor: 'pointer' }}>
            <input
              type="checkbox"
              aria-label="Include InstaPay transfer fee"
              checked={includeInstaPayFee}
              onChange={(event) => setIncludeInstaPayFee(event.target.checked)}
            />
            <span>Include InstaPay transfer fee</span>
          </label>
          {includeInstaPayFee && homeAmountInput === null && (
            <div className="instapay-fee-breakdown" role="status" style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '3px 12px', marginTop: '8px', fontSize: '12px' }}>
              <span>Expense payment</span><strong>{formatMoney(actualAmount)}</strong>
              <span>InstaPay fee</span><strong>{formatMoney(instapayFeeAmount)}</strong>
              <span style={{ fontWeight: 700 }}>Bank deduction</span><strong>{formatMoney(bankDeductionTotal)}</strong>
            </div>
          )}
        </div>
      )}

      {/* Decision: Keep in Foreign Currency vs Convert to EGP */}
      {isForeign && (
        <div style={{ marginBottom: '14px' }}>
          <label style={{ fontWeight: 600, marginBottom: '6px', display: 'block', fontSize: '13px' }}>
            {isIncome ? 'Choose Currency & Destination:' : 'Choose Source Currency & Account:'}
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
            <button
              type="button"
              className={`ghost-button ${settlementMode === 'foreign' ? 'active-filter' : ''}`}
              onClick={() => setSettlementMode('foreign')}
              style={{
                padding: '10px 8px',
                borderRadius: '8px',
                border: settlementMode === 'foreign' ? '2px solid var(--primary, #3b82f6)' : '1px solid var(--line)',
                background: settlementMode === 'foreign' ? 'var(--primary-soft, rgba(59,130,246,0.1))' : 'var(--surface-soft)',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 700, fontSize: '13px' }}>
                <Banknote size={14} style={{ color: 'var(--primary, #3b82f6)' }} />
                <span>{isIncome ? `Keep in ${currency}` : `Deduct from ${currency}`}</span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                Storage Reserves (Bank / Cash)
              </div>
            </button>

            <button
              type="button"
              className={`ghost-button ${settlementMode === 'convert_egp' ? 'active-filter' : ''}`}
              onClick={() => setSettlementMode('convert_egp')}
              style={{
                padding: '10px 8px',
                borderRadius: '8px',
                border: settlementMode === 'convert_egp' ? '2px solid var(--green, #16a34a)' : '1px solid var(--line)',
                background: settlementMode === 'convert_egp' ? 'var(--green-soft, rgba(22,163,74,0.1))' : 'var(--surface-soft)',
                textAlign: 'left',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: 700, fontSize: '13px' }}>
                <ArrowLeftRight size={14} style={{ color: 'var(--green, #16a34a)' }} />
                <span>{isIncome ? 'Convert to EGP' : 'Deduct EGP Equivalent'}</span>
              </div>
              <div style={{ fontSize: '11px', color: 'var(--muted)', marginTop: '2px' }}>
                Operating Bank Account
              </div>
            </button>
          </div>
        </div>
      )}

      {/* 1. Storage Foreign Destination */}
      {isForeign && settlementMode === 'foreign' && (
        <div style={{ background: 'var(--surface-soft)', padding: '12px', borderRadius: '8px', border: '1px solid var(--line)', marginBottom: '12px' }}>
          <label style={{ marginTop: 0 }}>
            <span>{isIncome ? 'Foreign Storage Destination' : 'Foreign Storage Source'}</span>
            <select value={foreignDestination} onChange={(e) => setForeignDestination(e.target.value)}>
              {storageAssets.map((a) => (
                <option key={a.id} value={`storage:${a.id}`}>
                  {a.name} ({formatNativeCurrency(a.quantity, a.unit)})
                </option>
              ))}
            </select>
          </label>
          <small style={{ color: 'var(--muted)', fontSize: '11.5px', display: 'block', marginTop: '4px' }}>
            {targetStorageAsset && targetAssetUnit !== currency
              ? isIncome
                ? `✓ Will add +${formatNativeCurrency(targetAssetDeductAmount, targetAssetUnit)} to ${targetStorageAsset.name} (converted from ${formatNativeCurrency(foreignNativeAmount, currency)}).`
                : `✓ Will deduct -${formatNativeCurrency(targetAssetDeductAmount, targetAssetUnit)} from ${targetStorageAsset.name} (converted from ${formatNativeCurrency(foreignNativeAmount, currency)}).`
              : isIncome
                ? `✓ Will add +${formatNativeCurrency(targetAssetDeductAmount, currency)} to your Storage tab balance.`
                : `✓ Will deduct -${formatNativeCurrency(targetAssetDeductAmount, currency)} from your Storage tab balance.`}
          </small>
        </div>
      )}

      {/* 2. Operating Account Destination */}
      {!isInstaPayRefund && ((!isForeign) || settlementMode === 'convert_egp') && (
        <div style={{ background: 'var(--surface-soft)', padding: '12px', borderRadius: '8px', border: '1px solid var(--line)', marginBottom: '12px' }}>
          {isForeign && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '8px' }}>
              <label style={{ margin: 0 }}>
                <span>FX Rate</span>
                <input
                  type="number"
                  step="0.01"
                  value={customFxRate}
                  onChange={(e) => handleForeignAmountChange(e.target.value)}
                />
              </label>
              <label style={{ margin: 0 }}>
                <span>Total Converted EGP</span>
                <input
                  type="number"
                  step="1"
                  value={customEgpAmount}
                  onChange={(e) => setCustomEgpAmount(e.target.value)}
                />
              </label>
            </div>
          )}
          <label style={{ marginTop: 0 }}>
            <span>{isIncome ? 'Select Operating Account to Deposit' : 'Select Operating Account to Deduct'}</span>
            <select value={selectedAccountId} onChange={(e) => setSelectedAccountId(e.target.value)}>
              {Object.entries(accounts)
                .sort(([idA], [idB]) => (idA === 'hsbc' ? -1 : idB === 'hsbc' ? 1 : 0))
                .map(([id, a]) => (
                <option key={id} value={id}>
                  {a.name} (Current: {formatMoney(a.balance)})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {!isInstaPayRefund && <label style={{ marginTop: '4px' }}>
        <span>Subcategory / Tag <small style={{ color: 'var(--muted)', fontSize: '12px' }}>(Optional)</small></span>
        <input
          type="text"
          list="deductTagSuggestions"
          placeholder="e.g. Job Payout, Client Wire, Salary, Groceries"
          value={tag}
          onChange={(e) => setTag(e.target.value)}
        />
      </label>}
      <datalist id="deductTagSuggestions">
        {tagSuggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      {homeAmountInput !== null && (
        <div className="form-group">
          <label htmlFor="deduct-home-amount">Amount paid from Home (EGP)</label>
          <input
            id="deduct-home-amount"
            type="number"
            className="form-input"
            min="0.01"
            max={maxHomeAmount}
            step="0.01"
            value={homeAmountInput}
            onChange={(event) => setHomeAmountInput(event.target.value)}
          />
          <p>Available from Home for this payment · {formatMoney(maxHomeAmount)}</p>
          {validHomeAmount && (
            <p role="status">
              {bankPortion > 0
                ? `${targetAccountLabel} deduction · ${formatMoney(bankPortion + splitFee)}${splitFee ? ` (includes ${formatMoney(splitFee)} InstaPay fee)` : ''}`
                : 'Bank deduction · 0 EGP'}
            </p>
          )}
        </div>
      )}

      {pending && <>
        <p>{isIncome?'Confirm receipt and deposit together. Closing before confirmation makes no changes.':'Confirm payment and funding together. Closing before confirmation makes no changes.'}</p>
        <label>Payment date<input type="date" max={DateUtils.todayString()} value={actualDateInput}
          disabled={status !== 'idle'} onChange={event => setActualDateInput(event.target.value)} /></label>
      </>}
      {paymentError && <p role="alert">{paymentError}</p>}
      <div className="dialog-actions" style={{ marginTop: '18px', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
        {status === 'retry' ? <button className="primary-button" type="button" onClick={retryPayment}>Retry saving</button>
          : status === 'saving' ? <span role="status">Saving payment…</span>
          : homeAmountInput !== null ? (
          <>
            <button className="ghost-button" type="button" onClick={() => setHomeAmountInput(null)}>Back</button>
            <button className="primary-button" type="button" disabled={!validHomeAmount} onClick={handlePayFromHome}>
              Save payment
            </button>
          </>
        ) : (
          <>
            {maxHomeAmount > 0 && (
              <button className="ghost-button" type="button" onClick={() => setHomeAmountInput(String(maxHomeAmount))}>
                Paid from Home
              </button>
            )}
            <button className="ghost-button" type="button" onClick={handleSaveWithoutDeposit}>
              {isInstaPayRefund ? 'Keep Bank Balance' : `Don't ${isIncome ? 'deposit' : 'deduct'}`}
            </button>
            <button className="primary-button" type="button" onClick={handleDepositAndSave}>
              {isInstaPayRefund ? 'Refund & Save' : isIncome ? `Deposit to ${targetAccountLabel} & Save` : `Deduct from ${targetAccountLabel} & Save`}
            </button>
          </>
        )}
      </div>
    </Modal>
  );
};
