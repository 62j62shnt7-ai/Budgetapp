import { NativeDialog } from '../Common/NativeDialog';
import React, { useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useBudgetStore } from '../../store/useBudgetStore';
import { changesRecordedInstallment } from '../../engine/salaryAndInstallments';
import { confirmStorageWrites, retryFailedStorageWrites } from '../../utils/storageAdapter';
import { DateUtils } from '../../engine/dateUtils';
import type { Installment } from '../../types';
import { X } from 'lucide-react';

interface InstallmentModalProps {
  isOpen: boolean;
  installmentToEdit?: Installment | null;
  onClose: () => void;
}

export const InstallmentModal: React.FC<InstallmentModalProps> = ({ isOpen, installmentToEdit, onClose }) => {
  const { addInstallment, updateInstallment, accounts } = useBudgetStore(
    useShallow((state) => ({
      addInstallment: state.addInstallment,
      updateInstallment: state.updateInstallment,
      accounts: state.accounts,
    }))
  );

  const [name, setName] = useState<string>('');
  const [tag, setTag] = useState<string>('Installment');
  const [account, setAccount] = useState<string>('hsbc');
  const [amount, setAmount] = useState<string>('');
  const [frequency, setFrequency] = useState<number>(1);
  const [day, setDay] = useState<number>(30);
  const [startMonth, setStartMonth] = useState<string>(DateUtils.currentYearMonth());
  const [months, setMonths] = useState<number>(12);
  const [error, setError] = useState('');
  const [status,setStatus]=useState<'idle'|'saving'|'retry'>('idle');
  const locked=useRef(false);
  const close=()=>{if(!locked.current&&status==='idle')onClose();};
  const persist=async(retry=false)=>{
    if(locked.current)return;
    locked.current=true;setStatus('saving');
    try {await (retry?retryFailedStorageWrites():confirmStorageWrites());setStatus('idle');onClose();}
    catch {setStatus('retry');setError('Changes are on screen but not saved. Retry saving without creating another installment.');}
    finally {locked.current=false;}
  };

  const [prevEditKey, setPrevEditKey] = useState<string>('');
  const currentEditKey = `${isOpen}-${installmentToEdit?.id || 'new'}`;
  if (currentEditKey !== prevEditKey) {
    setPrevEditKey(currentEditKey);
    setError('');
    if (installmentToEdit) {
      setName(installmentToEdit.name || '');
      setTag(installmentToEdit.tag || 'Installment');
      setAccount(installmentToEdit.account || 'hsbc');
      setAmount(String(installmentToEdit.amount || ''));
      setFrequency(Number(installmentToEdit.frequency) || 1);
      setDay(Number(installmentToEdit.day) || 30);
      setStartMonth(installmentToEdit.startMonth || DateUtils.currentYearMonth());
      setMonths(Number(installmentToEdit.totalMonths ?? installmentToEdit.remainingMonths) || 12);
    } else {
      setName('');
      setTag('Installment');
      setAccount('hsbc');
      setAmount('');
      setFrequency(1);
      setDay(30);
      setStartMonth(DateUtils.currentYearMonth());
      setMonths(12);
    }
  }

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if(locked.current||status!=='idle')return;
    setError('');
    const amt = Number(amount);
    if (!name.trim() || !amt || amt <= 0) return;

    if (installmentToEdit) {
      const state = useBudgetStore.getState();
      const current = state.installments.find(i=>i.id===installmentToEdit.id);
      if(!current||current!==installmentToEdit){setError('This installment changed. Close and reopen it before saving.');return;}
      const proposed = { ...current, account: account.trim().toLowerCase() || 'hsbc', amount: amt, frequency, day: Number(day) || 30,
        startMonth, totalMonths: months, remainingMonths: months };
      if (changesRecordedInstallment(current, proposed, state.entryActuals,
        [...state.entries, ...state.archivedEntries], state.deletedForecasts)) {
        setError('This would change an installment with recorded activity. Keep its date, amount and account, or create a separate plan for future payments.');
        return;
      }
      updateInstallment(installmentToEdit.id, {
        name: name.trim(),
        tag: tag.trim() || 'Installment',
        account: account.trim().toLowerCase() || 'hsbc',
        amount: amt,
        frequency,
        day: Number(day) || 30,
        totalMonths: months,
        remainingMonths: months,
        startMonth,
      });
    } else {
      addInstallment({
        name: name.trim(),
        tag: tag.trim() || 'Installment',
        account: account.trim().toLowerCase() || 'hsbc',
        amount: amt,
        frequency,
        day: Number(day) || 30,
        totalMonths: months,
        remainingMonths: months,
        startMonth,
      });
    }

    void persist();
  };

  const accountKeys = Object.keys(accounts || {}).sort((a, b) => (a === 'hsbc' ? -1 : b === 'hsbc' ? 1 : 0));

  return (
    <NativeDialog aria-label={installmentToEdit ? "Edit installment" : "Add installment"}
      onDismiss={close}
      style={{ maxWidth: '580px', width: 'min(580px, 94vw)' }}
    >
      <form onSubmit={handleSubmit} className="entry-form" id="installmentForm">
        <div className="dialog-heading">
          <h3>{installmentToEdit ? 'Edit installment' : 'Add installment'}</h3>
          <button className="icon-button close-dialog-btn" type="button" aria-label="Close" onClick={close}>
            <X size={16} />
          </button>
        </div>
        <label>
          Name
          <input
            name="name"
            type="text"
            required
            placeholder="Car, School, Phone, Gym, Loan..."
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <label>
            Subcategory / Tag
            <input
              name="tag"
              type="text"
              list="subcatSuggestions"
              placeholder="e.g. Installment, Loan, Kids (optional)"
              value={tag}
              onChange={(e) => setTag(e.target.value)}
            />
          </label>
          <label>
            Account
            <select
              name="account"
              value={account}
              onChange={(e) => setAccount(e.target.value)}
              required
            >
              {accountKeys.map((key) => (
                <option key={key} value={key}>
                  {accounts[key]?.name || key.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
        </div>
        <label>
          Amount per payment (EGP)
          <input
            name="amount"
            type="number"
            step="0.01"
            min="0.01"
            required
            placeholder="0.00"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <label>
            Frequency
            <select value={frequency} onChange={(e) => setFrequency(Number(e.target.value))}>
              <option value="1">Monthly</option>
              <option value="2">Every 2 months</option>
              <option value="3">Quarterly (every 3 months)</option>
              <option value="6">Semi-annually (every 6 months)</option>
              <option value="12">Annually</option>
            </select>
          </label>
          <label>
            Payment day
            <input
              name="day"
              type="number"
              min="1"
              max="31"
              required
              value={day}
              onChange={(e) => setDay(Number(e.target.value) || 30)}
            />
          </label>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <label>
            Start month
            <input
              name="startMonth"
              type="month"
              required
              value={startMonth}
              onChange={(e) => setStartMonth(e.target.value)}
            />
          </label>
          <label>
            Number of payments
            <input
              name="months"
              type="number"
              min="1"
              max="120"
              required
              value={months}
              onChange={(e) => setMonths(Number(e.target.value) || 12)}
            />
          </label>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions" style={{ marginTop: '16px' }}>
          <button className="ghost-button" type="button" onClick={close}>
            Cancel
          </button>
          {status==='retry'?<button type="button" className="primary-button" onClick={()=>void persist(true)}>Retry saving</button>
            :status==='saving'?<span role="status">Saving installment…</span>
            :<button className="primary-button" type="submit">{installmentToEdit ? 'Save changes' : 'Save installment'}</button>}
        </div>
      </form>
    </NativeDialog>
  );
};
