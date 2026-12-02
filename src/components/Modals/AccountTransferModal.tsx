import { Modal } from '../Common/Modal';
import React, { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { formatMoney } from '../../engine/dateUtils';
import { AlertCircle } from 'lucide-react';
import { confirmStorageWrites } from '../../utils/storageAdapter';
import { requestAppConfirm, showAppNotice } from '../Common/UndoToast';

export interface AccountTransferModalProps {
  isOpen: boolean;
  initialFromAccount?: string;
  initialToAccount?: string;
  initialAmount?: number;
  reason?: string;
  onClose: () => void;
}

export const AccountTransferModal: React.FC<AccountTransferModalProps> = ({
  isOpen,
  initialFromAccount,
  initialToAccount,
  initialAmount,
  reason,
  onClose,
}) => {
  const { accounts, transferAccountFunds } = useBudgetStore(
    useShallow((state) => ({
      accounts: state.accounts,
      transferAccountFunds: state.transferAccountFunds,
    }))
  );

  const accountKeys = Object.keys(accounts);

  const [fromAccount, setFromAccount] = useState<string>('');
  const [toAccount, setToAccount] = useState<string>('');
  const [amount, setAmount] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [prevModalKey, setPrevModalKey] = useState<string>('');
  const currentModalKey = `${isOpen}-${initialFromAccount || ''}-${initialToAccount || ''}-${initialAmount || 0}`;

  if (currentModalKey !== prevModalKey) {
    setPrevModalKey(currentModalKey);
    if (isOpen) {
      const requestedFrom = initialFromAccount && accounts[initialFromAccount] ? initialFromAccount : '';
      const requestedTo = initialToAccount && accounts[initialToAccount] ? initialToAccount : '';
      const destinations = accountKeys.filter((key) => key !== requestedFrom);
      const resolvedTo = requestedTo
        || (destinations.includes('hsbc') ? 'hsbc' : destinations[0] || '');

      const resolvedFrom = requestedFrom && requestedFrom !== resolvedTo
        ? requestedFrom
        : accountKeys
          .filter((key) => key !== resolvedTo)
          .sort((a, b) => Number(accounts[b]?.balance || 0) - Number(accounts[a]?.balance || 0))[0] || '';

      setFromAccount(resolvedFrom);
      setToAccount(resolvedTo);
      setAmount(initialAmount && initialAmount > 0 ? String(Math.round(initialAmount * 100) / 100) : '');
      setErrorMsg(null);
    }
  }

  if (!isOpen) return null;

  const fromAccObj = accounts[fromAccount];
  const toAccObj = accounts[toAccount];

  const handleFromChange = (newFrom: string) => {
    if (newFrom === toAccount) setToAccount(fromAccObj ? fromAccount : '');
    setFromAccount(newFrom);
    setErrorMsg(null);
  };

  const handleToChange = (newTo: string) => {
    if (newTo === fromAccount) setFromAccount(toAccObj ? toAccount : '');
    setToAccount(newTo);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg(null);
    const numAmt = Math.round(Number(amount) * 100) / 100;

    if (!Number.isFinite(numAmt) || numAmt <= 0) {
      setErrorMsg('Please enter a valid transfer amount.');
      return;
    }
    if (!fromAccount || !toAccount || fromAccount === toAccount) {
      setErrorMsg('Please select different origin and destination bank accounts.');
      return;
    }
    if (!fromAccObj || !toAccObj) {
      setErrorMsg('Selected accounts could not be found.');
      return;
    }

    const fromBalance = Number(fromAccObj.balance || 0);
    if (fromBalance < numAmt) {
      const proceed = await requestAppConfirm({
        title: 'Insufficient Source Balance',
        message: `Source account ${fromAccObj.name} has ${formatMoney(fromBalance)}, which is less than the transfer amount of ${formatMoney(numAmt)}. Do you still want to proceed?`,
        confirmLabel: 'Transfer Anyway',
        tone: 'warning',
      });
      if (!proceed) return;
    }

    const note = reason
      ? `Transfer ${formatMoney(numAmt)}: ${fromAccObj.name} → ${toAccObj.name} (${reason})`
      : `Transfer ${formatMoney(numAmt)} from ${fromAccObj.name} to ${toAccObj.name}`;

    const success = transferAccountFunds(fromAccount, toAccount, numAmt, note);
    if (!success) {
      setErrorMsg('Transfer failed. Please check inputs and try again.');
      return;
    }
    setSaving(true);
    setAmount('');
    try {
      await confirmStorageWrites();
      showAppNotice(`Transferred ${formatMoney(numAmt)}: ${fromAccObj.name} → ${toAccObj.name}`, 'success');
      onClose();
    } catch {
      showAppNotice('The transfer has not been saved. Use Retry saving rather than submitting it again.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Transfer Funds Between Accounts">
      <form onSubmit={handleSubmit} className="entry-form" style={{ maxWidth: '100%' }}>
        {reason && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              background: 'var(--amber-soft, rgba(245, 158, 11, 0.12))',
              border: '1px solid var(--amber, #f59e0b)',
              color: 'var(--text-main)',
              padding: '10px 12px',
              borderRadius: '8px',
              fontSize: '13px',
              margin: '0 0 14px',
            }}
          >
            <AlertCircle size={16} color="var(--amber, #f59e0b)" style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Funding Requirement:</strong>
              <div style={{ marginTop: '2px', color: 'var(--muted)' }}>{reason}</div>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            style={{
              background: 'var(--danger-soft, #fee2e2)',
              color: 'var(--danger, #dc2626)',
              padding: '8px 12px',
              borderRadius: '6px',
              fontSize: '13px',
              marginBottom: '12px',
            }}
          >
            {errorMsg}
          </div>
        )}

        {accountKeys.length < 2 && <p className="cal-note">Add a second bank account before making a transfer.</p>}

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '12px' }}>
          <span>From Account (Source):</span>
          <select
            className="form-input"
            value={fromAccount}
            onChange={(e) => handleFromChange(e.target.value)}
            required
          >
            <option value="" disabled>Select an account</option>
            {accountKeys.map((key) => {
              const acc = accounts[key];
              return (
                <option key={key} value={key}>
                  {acc.name || key.toUpperCase()} (Available: {formatMoney(Number(acc.balance || 0))})
                </option>
              );
            })}
          </select>
        </label>

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '12px' }}>
          <span>To Account (Destination):</span>
          <select
            className="form-input"
            value={toAccount}
            onChange={(e) => handleToChange(e.target.value)}
            required
          >
            <option value="" disabled>Select an account</option>
            {accountKeys.map((key) => {
              const acc = accounts[key];
              return (
                <option key={key} value={key}>
                  {acc.name || key.toUpperCase()} (Current: {formatMoney(Number(acc.balance || 0))})
                </option>
              );
            })}
          </select>
        </label>

        {accountKeys.length >= 2 && <p className="cal-note">Choose the account in the other field to swap the direction.</p>}

        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span>Transfer Amount (EGP):</span>
            {initialAmount && initialAmount > 0 && (
              <button
                type="button"
                className="ghost-button"
                style={{ fontSize: '11px', padding: '2px 6px', height: 'auto' }}
                onClick={() => setAmount(String(Math.round(initialAmount * 100) / 100))}
              >
                Set Shortfall ({formatMoney(Math.round(initialAmount * 100) / 100)})
              </button>
            )}
          </div>
          <input
            type="number"
            className="form-input"
            placeholder="0"
            min="0.01"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </label>

        {fromAccObj && toAccObj && amount && Number(amount) > 0 && (
          <div
            style={{
              background: 'var(--surface-soft, rgba(255, 255, 255, 0.04))',
              border: '1px solid var(--border-color, rgba(255, 255, 255, 0.08))',
              borderRadius: '8px',
              padding: '10px 12px',
              fontSize: '12px',
              marginBottom: '16px',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
              <span>{fromAccObj.name} new balance:</span>
              <strong
                style={{
                  color:
                    Number(fromAccObj.balance || 0) - Number(amount) < 0
                      ? 'var(--danger, #dc2626)'
                      : 'var(--text-main)',
                }}
              >
                {formatMoney(Number(fromAccObj.balance || 0) - Number(amount))}
              </strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>{toAccObj.name} new balance:</span>
              <strong style={{ color: 'var(--green, #10b981)' }}>
                {formatMoney(Number(toAccObj.balance || 0) + Number(amount))}
              </strong>
            </div>
          </div>
        )}

        <div className="form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
          <button type="button" className="ghost-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={saving || !fromAccObj || !toAccObj || fromAccount === toAccount}>
            {saving ? 'Saving…' : 'Transfer Funds'}
          </button>
        </div>
      </form>
    </Modal>
  );
};
