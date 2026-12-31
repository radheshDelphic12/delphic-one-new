import { useState } from 'react';
import apiClient from '../../../lib/apiClient.js';
import { apiErrorMessage } from '../../../lib/alerts/apiErrorMessage.js';
import Modal from '../../../components/ui/Modal.jsx';
import { FIELD_INPUT } from '../../../components/ui/formLayout.jsx';
import { today } from './format.js';

const FIELDS = [
  ['payee_name', 'Pay to', { required: true }], ['amount', 'Amount (₹)', { required: true, inputMode: 'decimal' }],
  ['narration', 'What is it for', { required: true, placeholder: 'e.g. Office electricity, October' }], ['due_date', 'Due date', { type: 'date' }],
  ['payee_account_number', 'Bank account number', {}], ['payee_ifsc', 'IFSC', {}], ['payee_bank_name', 'Bank', {}], ['payee_email', 'Payee email (for the paid notice)', { type: 'email' }],
];

/** An office expense or any payment with no record elsewhere. It is approved like every other payment. */
export default function ManualPayment({ onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ ...Object.fromEntries(FIELDS.map(([k]) => [k, ''])), due_date: today() }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v !== ''));
    try {
      await apiClient.post('/payment-queue/requests/manual', { ...body, amount: Number(form.amount) });
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err, 'Could not add the payment'));
      setBusy(false);
    }
  }
  return (
    <Modal open wide title="Add an expense or other payment" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map(([k, label, props]) => (
            <label key={k} className="text-xs font-medium text-tertiary-600">{label}
              <input className={FIELD_INPUT} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: k === 'amount' ? e.target.value.replace(/[^\d.]/g, '') : e.target.value }))} {...props} />
            </label>
          ))}
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy || !(Number(form.amount) > 0)}>{busy ? 'Adding…' : 'Add to the queue'}</button>
        </div>
      </form>
    </Modal>
  );
}
