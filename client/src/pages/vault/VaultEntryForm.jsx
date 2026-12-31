import { useEffect, useState } from 'react';
import { Eye, EyeOff, RefreshCw } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import Modal from '../../components/ui/Modal.jsx';
import { KIND, generatePassword, input, message } from './vaultShared.js';

// Add or edit one login. The company's client list is for its admins and password managers; others type the client's name.
export default function VaultEntryForm({ entry, companies, onClose, onSaved }) {
  const [form, setForm] = useState({
    org_id: entry?.org_id || companies[0]?.id || '', kind: entry?.kind || 'company', account_id: entry?.account_id || '', client_name: entry?.account_id ? '' : entry?.client || '',
    title: entry?.title || '', url: entry?.url || '', username: entry?.username || '', password: '', notes: entry?.notes || '',
  });
  const [clients, setClients] = useState([]);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const manager = entry ? entry.can_manage : Boolean(companies.find((c) => c.id === form.org_id)?.can_manage);
  // a client picked from the list by an admin stays as it is when someone else edits the login
  const lockedClient = !manager && Boolean(entry?.account_id);

  useEffect(() => {
    setClients([]);
    if (form.org_id && manager) apiClient.get('/vault/people', { params: { org_id: form.org_id } }).then(({ data }) => setClients(data.data.clients)).catch(() => {});
  }, [form.org_id, manager]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const isClient = form.kind === 'client';
    const body = { ...form, account_id: isClient && manager && form.account_id ? form.account_id : null, client_name: isClient && !(manager && form.account_id) ? form.client_name : null };
    if (lockedClient && isClient) { delete body.account_id; delete body.client_name; }
    if (!body.password) delete body.password;
    try {
      if (entry) { delete body.org_id; await apiClient.patch(`/vault/${entry.id}`, body); }
      else await apiClient.post('/vault', body);
      await onSaved();
      onClose();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <Modal open wide title={entry ? `Edit: ${entry.title}` : 'Add a login'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3" autoComplete="off">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-tertiary-600">
            Company
            <select value={form.org_id} onChange={set('org_id')} disabled={Boolean(entry)} className={input}>
              {entry && <option value={entry.org_id}>{entry.company}</option>}
              {!entry && companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-tertiary-600">
            Type
            <select value={form.kind} onChange={set('kind')} className={input}>
              {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {form.kind === 'client' && manager && (
            <label className="block text-xs font-medium text-tertiary-600">
              Client
              <select value={form.account_id} onChange={set('account_id')} className={input}>
                <option value="">Not in the list</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
          )}
          {form.kind === 'client' && !(manager && form.account_id) && (
            <label className="block text-xs font-medium text-tertiary-600">
              Client name
              <input maxLength={120} value={lockedClient ? entry.client || '' : form.client_name} onChange={set('client_name')} disabled={lockedClient} className={input} />
            </label>
          )}
          <label className="block text-xs font-medium text-tertiary-600">Platform or system<input required maxLength={150} value={form.title} onChange={set('title')} placeholder="e.g. GST portal, Jira, client VPN" className={input} /></label>
          <label className="block text-xs font-medium text-tertiary-600">Web address (optional)<input maxLength={500} value={form.url} onChange={set('url')} placeholder="https://" className={input} /></label>
          <label className="block text-xs font-medium text-tertiary-600">Username or login email<input maxLength={200} value={form.username} onChange={set('username')} autoComplete="off" className={input} /></label>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-tertiary-600" htmlFor="vault-password">{entry?.has_password ? 'New password (leave empty to keep the current one)' : 'Password'}</label>
            <span className="flex items-center gap-1">
              <input id="vault-password" type={show ? 'text' : 'password'} maxLength={500} value={form.password} onChange={set('password')} autoComplete="new-password" className={input} />
              <button type="button" className="btn-ghost !px-2 !py-1" title={show ? 'Hide password' : 'Show password'} aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}>{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
              <button type="button" className="btn-secondary mt-1 shrink-0 text-xs" onClick={() => { setForm((f) => ({ ...f, password: generatePassword() })); setShow(true); }}><RefreshCw className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Generate</button>
            </span>
          </div>
        </div>
        <label className="block text-xs font-medium text-tertiary-600">Notes (optional; never put a password or code here)<textarea rows={2} maxLength={2000} value={form.notes} onChange={set('notes')} className={input} /></label>
        {!entry && !manager && <p className="text-xs text-tertiary-500">You can edit and remove logins you add. Admins and password managers of the company can also see them, and decide who else gets access.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}
