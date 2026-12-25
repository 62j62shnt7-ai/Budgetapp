import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import type { CashEntry, EntryDraw } from '../../types';
import { linkedCardKey } from '../../engine/creditCards';
import { DateUtils } from '../../engine/dateUtils';
import { getEntryActualDate } from '../../engine/forecast';
import { paymentCents, paymentFunding } from '../../engine/paymentCorrection';
import { useBudgetStore } from '../../store/useBudgetStore';
import { confirmStorageWrites, retryFailedStorageWrites } from '../../utils/storageAdapter';
import { Modal } from '../Common/Modal';
import { displayAccountName } from './CalendarPrimitives';

export type HistoryPaymentTarget = { entry: CashEntry; draw: EntryDraw; index: number };

export function EditHistoryPayment({ target: { entry, draw, index }, onClose }: {
  target: HistoryPaymentTarget; onClose: () => void;
}) {
  const [amount, setAmount] = useState(String(draw.amount));
  const [date, setDate] = useState(() => draw.date || getEntryActualDate(entry, useBudgetStore.getState().entryActualDates));
  const [originalFunding, setOriginalFunding] = useState<'' | 'debited' | 'record-only'>('');
  const [status, setStatus] = useState<'idle' | 'saving' | 'retry'>('idle');
  const [error, setError] = useState('');
  const busy = useRef(false);
  const funding = paymentFunding(draw);
  const amountChanged = paymentCents(Number(amount)) !== paymentCents(draw.amount);
  const close = () => { if (!busy.current && status === 'idle') onClose(); };

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy.current || status !== 'idle') return;
    setError('');
    busy.current = true;
    try {
      useBudgetStore.getState().correctHistoryPayment(entry.id, index, draw, Number(amount), date, originalFunding || undefined);
    } catch (failure) {
      busy.current = false;
      setError(failure instanceof Error ? failure.message : 'Unable to edit this payment.');
      return;
    }
    await confirm(false);
  }

  async function confirm(retry: boolean) {
    setStatus('saving');
    try {
      await (retry ? retryFailedStorageWrites() : confirmStorageWrites());
      onClose();
    } catch {
      setStatus('retry');
      setError('The edit is on screen but has not been saved. Retry without applying it again.');
    } finally {
      busy.current = false;
    }
  }

  return <Modal isOpen onClose={close} title="Edit partial payment" subtitle={entry.category} showCloseButton={status === 'idle'}>
    <form className="cal-form" data-refresh-draft="" onSubmit={save}>
      <fieldset disabled={status !== 'idle'}>
        <label>Payment amount (EGP)<input type="number" inputMode="decimal" min=".01" step=".01" required value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <label>Payment date<input type="date" required max={DateUtils.todayString()} value={date} onChange={e => setDate(e.target.value)} /></label>
        {amountChanged && funding === 'unknown' && <label>Original funding
          <select required value={originalFunding} onChange={e => {
            const choice = e.target.value;
            setOriginalFunding(choice === 'debited' || choice === 'record-only' ? choice : '');
          }}>
            <option value="">Select what actually happened</option>
            {draw.account && <option value="debited">Budget deducted it from {displayAccountName(draw.account)}</option>}
            <option value="record-only">Budget did not deduct it (record only)</option>
          </select>
        </label>}
      </fieldset>
      <p className="cal-note">{funding === 'debited'
        ? 'Changing the amount adjusts the original bank account by only the difference, including the original fee rule where applicable.'
        : funding === 'record-only' ? linkedCardKey(draw) ? 'Card payment: the purchase and statement forecast will update; no bank balance changes.' : 'Record-only payment. Your bank balances will not change.'
          : 'Budget did not track the original debit for this payment. A date correction won’t change any bank balance.'}</p>
      {error && <p role="alert" className="cal-out">{error}</p>}
      <div className="cal-actions">
        {status === 'idle' && <><button type="button" className="cal-button" onClick={close}>Cancel</button><button type="submit" className="cal-button cal-primary">Save changes</button></>}
        {status === 'saving' && <span role="status">Saving changes…</span>}
        {status === 'retry' && <button type="button" className="cal-button cal-primary" onClick={() => { if (!busy.current) { busy.current = true; void confirm(true); } }}>Retry saving</button>}
      </div>
    </form>
  </Modal>;
}
