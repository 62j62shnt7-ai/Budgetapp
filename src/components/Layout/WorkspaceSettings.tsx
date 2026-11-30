import { ArrowRight, Cloud, Database, Landmark, Palette, Search } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '../Common/Modal';
import { useBudgetStore } from '../../store/useBudgetStore';
import type { WorkspacePreferences } from './workspacePreferences';

export function AccountSetupModal({ open, onClose, onSave, initial }: {
  open: boolean;
  onClose: () => void;
  onSave: (value: WorkspacePreferences) => void;
  initial: WorkspacePreferences;
}) {
  const accounts = useBudgetStore(state => state.accounts);
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const options = Object.entries(accounts).map(([id, account]) => <option key={id} value={id}>{account.name}</option>);
  return (
    <Modal isOpen={open} onClose={onClose} title="Account setup" subtitle="Optional · saved on this device only">
      <form className="workspace-setup" onSubmit={event => {
        event.preventDefault();
        if (draft.primaryBank && draft.primaryBank === draft.secondaryBank) {
          setError('Choose a different secondary bank account.');
          return;
        }
        try { onSave(draft); } catch { setError('Could not save these preferences on this device.'); }
      }}>
        <p>Choose a default for new direct expenses. Choosing a primary card or secondary bank only adds a label. Nothing changes an existing transaction, card payment account, or forecast.</p>
        <label><span id="setup-primaryBank-label">Primary bank account</span>
          <select aria-labelledby="setup-primaryBank-label" value={accounts[draft.primaryBank] ? draft.primaryBank : ''} onChange={event => setDraft({ ...draft, primaryBank: event.target.value })}>
            <option value="">Keep current default</option>{options}
          </select>
        </label>
        <label><span id="setup-secondaryBank-label">Secondary bank account</span>
          <select aria-labelledby="setup-secondaryBank-label" value={accounts[draft.secondaryBank] ? draft.secondaryBank : ''} onChange={event => setDraft({ ...draft, secondaryBank: event.target.value })}>
            <option value="">None</option>{options}
          </select>
        </label>
        <label><span id="setup-primaryCard-label">Primary card</span>
          <select aria-labelledby="setup-primaryCard-label" value={draft.primaryCard} onChange={event => setDraft({ ...draft, primaryCard: event.target.value as WorkspacePreferences['primaryCard'] })}>
            <option value="">None</option><option value="cib">CIB</option><option value="hsbc">HSBC</option>
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="workspace-setup-actions">
          <button type="button" className="ghost-button" onClick={onClose}>Cancel</button>
          <button className="primary-button" type="submit">Save preferences</button>
        </div>
      </form>
    </Modal>
  );
}

export function WorkspaceTools({ onData, onDrive, onSetup, onAppearance, onSearch }: {
  onData: () => void;
  onDrive: () => void;
  onSetup: () => void;
  onAppearance: () => void;
  onSearch: () => void;
}) {
  const preview = import.meta.env.VITE_BUDGET_PREVIEW === 'true';
  const items = [
    { title: 'Manage data', summary: 'Import a backup, export JSON or CSV, or manage your local budget data.', icon: Database, action: onData },
    { title: 'Account setup', summary: 'Choose optional primary and secondary accounts and mark your primary card.', icon: Landmark, action: onSetup },
    { title: 'Appearance', summary: 'Switch between light, dark and OLED themes and choose an accent.', icon: Palette, action: onAppearance },
    { title: 'Command palette', summary: 'Search entries, jump to a view, or launch a quick action.', icon: Search, action: onSearch },
    { title: 'Google Drive', summary: preview ? 'Disabled in this private preview. Your data stays in this browser.' : 'Configure, review, or reconnect your Drive sync.', icon: Cloud, action: onDrive, disabled: preview },
  ];
  return (
    <section className="view workspace-tools" id="tools">
      <div className="workspace-tools-grid">
        {items.map(({ title, summary, icon: Icon, action, disabled }) => (
          <button key={title} className="panel workspace-tool" type="button" onClick={action} disabled={disabled}>
            <Icon aria-hidden="true" size={21} />
            <span><strong>{title}</strong><small>{summary}</small></span>
            {!disabled && <ArrowRight size={16} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </section>
  );
}
