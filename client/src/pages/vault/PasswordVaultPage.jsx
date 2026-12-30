import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Copy, Eye, EyeOff, History, KeyRound, Pencil, Plus, Trash2, UserPlus, UserX } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Modal from '../../components/ui/Modal.jsx';
import MultiSelectDropdown from '../../components/ui/MultiSelectDropdown.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';

// Password Logger: the logins of each company and of clients' platforms. Everyone sees the ones given to them; admins of a company add
// logins, give and take back access and see who opened a password.

const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const select = 'rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const message = (err) => err.response?.data?.error?.message || err.response?.data?.message || 'Something went wrong. Please try again.';
const day = (v) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (v) => new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const KIND = { company: 'Company login', client: "Client's platform" };
const STATUS = { active: ['green', 'Has access'], revoked: ['gray', 'Removed'], expired: ['gray', 'Ended'], left: ['amber', 'No longer working'] };
const ACTION = { created: 'Added the login', updated: 'Changed the details', password_set: 'Saved a password', revealed: 'Opened the password', access_given: 'Gave access', access_removed: 'Removed access', removed: 'Removed the login' };

function EntryForm({ entry, companies, onClose, onSaved }) {
  const [form, setForm] = useState({
    org_id: entry?.org_id || companies[0]?.id || '', kind: entry?.kind || 'company', account_id: entry?.account_id || '', client_name: entry?.account_id ? '' : entry?.client || '',
    title: entry?.title || '', url: entry?.url || '', username: entry?.username || '', password: '', notes: entry?.notes || '',
  });
  const [clients, setClients] = useState([]);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  useEffect(() => {
    if (!form.org_id) return;
    apiClient.get('/vault/people', { params: { org_id: form.org_id } }).then(({ data }) => setClients(data.data.clients)).catch(() => setClients([]));
  }, [form.org_id]);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const isClient = form.kind === 'client';
    const body = { ...form, account_id: isClient && form.account_id ? form.account_id : null, client_name: isClient && !form.account_id ? form.client_name : null };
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
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label className="block text-xs font-medium text-tertiary-600">
            Type
            <select value={form.kind} onChange={set('kind')} className={input}>
              {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          {form.kind === 'client' && (
            <>
              <label className="block text-xs font-medium text-tertiary-600">
                Client
                <select value={form.account_id} onChange={set('account_id')} className={input}>
                  <option value="">Not in the list</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              {!form.account_id && (
                <label className="block text-xs font-medium text-tertiary-600">Client name<input maxLength={120} value={form.client_name} onChange={set('client_name')} className={input} /></label>
              )}
            </>
          )}
          <label className="block text-xs font-medium text-tertiary-600">Platform or system<input required maxLength={150} value={form.title} onChange={set('title')} placeholder="e.g. GST portal, Jira, client VPN" className={input} /></label>
          <label className="block text-xs font-medium text-tertiary-600">Web address (optional)<input maxLength={500} value={form.url} onChange={set('url')} placeholder="https://" className={input} /></label>
          <label className="block text-xs font-medium text-tertiary-600">Username or login email<input maxLength={200} value={form.username} onChange={set('username')} autoComplete="off" className={input} /></label>
          <label className="block text-xs font-medium text-tertiary-600">
            {entry?.has_password ? 'New password (leave empty to keep the current one)' : 'Password'}
            <span className="flex items-center gap-1">
              <input type={show ? 'text' : 'password'} maxLength={500} value={form.password} onChange={set('password')} autoComplete="new-password" className={input} />
              <button type="button" className="btn-ghost !px-2 !py-1" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow((v) => !v)}>{show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
            </span>
          </label>
        </div>
        <label className="block text-xs font-medium text-tertiary-600">Notes (optional; never put a password or code here)<textarea rows={2} maxLength={2000} value={form.notes} onChange={set('notes')} className={input} /></label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Modal>
  );
}

function AccessModal({ entry, onClose, onChanged }) {
  const [people, setPeople] = useState([]);
  const [chosen, setChosen] = useState([]);
  const [until, setUntil] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    apiClient.get('/vault/people', { params: { org_id: entry.org_id } }).then(({ data }) => setPeople(data.data.people)).catch((err) => setError(message(err)));
  }, [entry.org_id]);

  const run = async (call) => {
    setError('');
    try {
      await call();
      await onChanged();
    } catch (err) {
      setError(message(err));
    }
  };
  const give = () => run(async () => { await apiClient.post(`/vault/${entry.id}/grants`, { user_ids: chosen, expires_at: until || null }); setChosen([]); });
  const remove = async (g) => {
    if (await confirmAction(`Remove ${g.name}'s access to "${entry.title}"?`)) await run(() => apiClient.post(`/vault/grants/${g.id}/revoke`, {}));
  };
  const removeAll = async (g) => {
    if (await confirmAction(`Remove ${g.name}'s access to every login you manage?`)) await run(() => apiClient.post(`/vault/people/${g.user_id}/revoke`, { reason: 'All access removed' }));
  };

  return (
    <Modal open wide title={`Access: ${entry.title}`} onClose={onClose}>
      <div className="space-y-4">
        <div className="space-y-2">
          <MultiSelectDropdown value={chosen} onChange={setChosen} options={people.map((p) => ({ id: p.id, label: p.name, hint: p.companies.join(', ') }))} placeholder="Choose people" searchPlaceholder="Search by name" />
          <div className="flex flex-wrap items-end gap-2">
            <label className="block text-xs font-medium text-tertiary-600">Last day of access (empty = until removed)<input type="date" min={new Date().toLocaleDateString('en-CA')} value={until} onChange={(e) => setUntil(e.target.value)} className={input} /></label>
            <button type="button" className="btn-primary" disabled={!chosen.length} onClick={give}><UserPlus className="mr-1 inline h-4 w-4" aria-hidden="true" />Give access</button>
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <ul className="divide-y divide-tertiary-100">
          {entry.grants.length === 0 && <li className="py-2 text-sm text-tertiary-500">No one has been given this login. Admins of the company can always open it.</li>}
          {entry.grants.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-tertiary-900">{g.name}</span>
                <span className="block text-xs text-tertiary-500">Given {day(g.granted_at)}{g.expires_at && ` · till ${day(g.expires_at)}`}{g.revoked_at && ` · removed ${day(g.revoked_at)}`}{g.revoke_reason && ` (${g.revoke_reason})`}</span>
              </span>
              <Pill tone={STATUS[g.status][0]}>{STATUS[g.status][1]}</Pill>
              {!g.revoked_at && (
                <>
                  <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => remove(g)}>Remove</button>
                  <button type="button" className="btn-ghost !px-2 !py-1 text-red-600" title="Remove from every login" aria-label={`Remove ${g.name} from every login`} onClick={() => removeAll(g)}><UserX className="h-4 w-4" /></button>
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

function HistoryModal({ entry, onClose }) {
  const [events, setEvents] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    apiClient.get(`/vault/${entry.id}/history`).then(({ data }) => setEvents(data.data.events)).catch((err) => setError(message(err)));
  }, [entry.id]);
  return (
    <Modal open wide title={`History: ${entry.title}`} onClose={onClose}>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {!events && !error && <Skeleton className="h-32" rounded="xl" />}
      {events && (
        <ul className="max-h-96 divide-y divide-tertiary-100 overflow-y-auto">
          {events.map((e) => (
            <li key={e.id} className="flex justify-between gap-3 py-2 text-sm">
              <span><span className="font-medium text-tertiary-900">{e.by}</span> · {ACTION[e.action] || e.action}{e.detail && <span className="text-tertiary-500"> ({e.detail})</span>}</span>
              <span className="shrink-0 text-xs text-tertiary-500">{when(e.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

function Password({ entry, onError }) {
  const [value, setValue] = useState(null);
  const [copied, setCopied] = useState(false);
  // shown for half a minute, then hidden again
  useEffect(() => {
    if (value === null) return undefined;
    const t = setTimeout(() => setValue(null), 30000);
    return () => clearTimeout(t);
  }, [value]);
  const read = async () => (await apiClient.post(`/vault/${entry.id}/reveal`)).data.data.password;
  const toggle = async () => {
    if (value !== null) return setValue(null);
    try { setValue(await read()); } catch (err) { onError(message(err)); }
    return undefined;
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value ?? (await read()));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      onError(err.response ? message(err) : 'Could not copy. Show the password and copy it by hand.');
    }
  };
  if (!entry.has_password) return <span className="text-tertiary-400">Not saved</span>;
  return (
    <span className="flex items-center gap-1">
      <code className="max-w-[12rem] break-all text-sm">{value ?? '••••••••'}</code>
      <button type="button" className="btn-ghost !px-1.5 !py-1" title={value === null ? 'Show password' : 'Hide password'} aria-label={`${value === null ? 'Show' : 'Hide'} password of ${entry.title}`} onClick={toggle}>{value === null ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}</button>
      <button type="button" className="btn-ghost !px-1.5 !py-1" title="Copy password" aria-label={`Copy password of ${entry.title}`} onClick={copy}><Copy className="h-4 w-4" /></button>
      {copied && <span role="status" className="text-xs text-emerald-600">Copied</span>}
    </span>
  );
}

export default function PasswordVaultPage() {
  const [data, setData] = useState(null);
  const [company, setCompany] = useState('all');
  const [kind, setKind] = useState('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [access, setAccess] = useState(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get('/vault');
      setData(res.data.data);
    } catch (err) {
      setError(message(err));
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  if (!data) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <Skeleton className="h-64" rounded="xl" />;

  const manages = data.companies.length > 0;
  const companies = [...new Map([...data.companies, ...data.entries.map((e) => ({ id: e.org_id, name: e.company }))].map((c) => [c.id, c])).values()];
  const q = search.trim().toLowerCase();
  const rows = data.entries.filter((e) => (company === 'all' || e.org_id === company) && (kind === 'all' || e.kind === kind)
    && [e.title, e.client, e.username, e.company, e.url].some((v) => String(v || '').toLowerCase().includes(q)));
  const toChange = data.entries.filter((e) => e.change_password_because?.length);
  const open = access && data.entries.find((e) => e.id === access);

  const remove = async (e) => {
    if (!(await confirmAction(`Remove the login "${e.title}"? Its history is kept.`))) return;
    try {
      await apiClient.delete(`/vault/${e.id}`);
      await load();
    } catch (err) {
      setError(message(err));
    }
  };

  return (
    <div className="space-y-3" data-testid="password-vault">
      {!data.configured && manages && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Passwords cannot be saved or shown yet: VAULT_KEY is not set on the server.</p>}
      {toChange.length > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {toChange.length} login(s) need a new password: someone who saw it no longer has access.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Company" value={company} onChange={(e) => setCompany(e.target.value)} className={select}>
          <option value="all">All companies</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)} className={select}>
          <option value="all">All logins</option>
          {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <input aria-label="Search logins" placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className={select} />
        {manages && <button type="button" className="btn-primary ml-auto" onClick={() => setEditing({})}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Add login</button>}
      </div>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {rows.length === 0 ? (
        <div className="rounded-2xl border border-tertiary-100 bg-white px-4 py-10 text-center text-sm text-tertiary-500">
          <KeyRound className="mx-auto mb-2 h-6 w-6 text-tertiary-300" aria-hidden="true" />
          {data.entries.length ? 'No login matches these filters.' : manages ? 'No logins added yet.' : 'You have not been given any login.'}
        </div>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((e) => (
            <li key={e.id} className="space-y-2 rounded-2xl border border-tertiary-100 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0">
                  <span className="block break-words font-semibold text-tertiary-900">{e.title}</span>
                  <span className="block text-xs text-tertiary-500">{e.company} · {KIND[e.kind]}{e.client ? `: ${e.client}` : ''}</span>
                </span>
                {e.can_manage && (
                  <span className="flex shrink-0">
                    <button type="button" className="btn-ghost !px-2 !py-1" title="Who has access" aria-label={`Access of ${e.title}`} onClick={() => setAccess(e.id)}><UserPlus className="h-4 w-4" /></button>
                    <button type="button" className="btn-ghost !px-2 !py-1" title="History" aria-label={`History of ${e.title}`} onClick={() => setHistory(e)}><History className="h-4 w-4" /></button>
                    <button type="button" className="btn-ghost !px-2 !py-1" title="Edit" aria-label={`Edit ${e.title}`} onClick={() => setEditing(e)}><Pencil className="h-4 w-4" /></button>
                    <button type="button" className="btn-ghost !px-2 !py-1 text-red-600" title="Remove" aria-label={`Remove ${e.title}`} onClick={() => remove(e)}><Trash2 className="h-4 w-4" /></button>
                  </span>
                )}
              </div>
              <dl className="grid grid-cols-[6rem_1fr] items-center gap-x-2 gap-y-1 text-sm">
                {e.url && (<><dt className="text-xs text-tertiary-500">Address</dt><dd className="truncate">{/^https?:\/\//i.test(e.url) ? <a href={e.url} target="_blank" rel="noopener noreferrer" className="text-primary-700 hover:underline">{e.url}</a> : e.url}</dd></>)}
                <dt className="text-xs text-tertiary-500">Username</dt><dd className="break-all">{e.username || <span className="text-tertiary-400">Not saved</span>}</dd>
                <dt className="text-xs text-tertiary-500">Password</dt><dd><Password entry={e} onError={setError} /></dd>
              </dl>
              {e.notes && <p className="whitespace-pre-line break-words text-xs text-tertiary-500">{e.notes}</p>}
              <p className="text-xs text-tertiary-400">
                {e.password_changed_at && `Password saved ${day(e.password_changed_at)}`}
                {e.can_manage && ` · ${e.grants.filter((g) => g.status === 'active').length} with access`}
                {e.access_until && ` · your access ends ${day(e.access_until)}`}
              </p>
              {e.change_password_because?.length > 0 && <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-800">Change this password: {e.change_password_because.join(', ')} saw it and no longer {e.change_password_because.length > 1 ? 'have' : 'has'} access.</p>}
            </li>
          ))}
        </ul>
      )}
      {editing && <EntryForm entry={editing.id ? editing : null} companies={data.companies} onClose={() => setEditing(null)} onSaved={load} />}
      {open && <AccessModal entry={open} onClose={() => setAccess(null)} onChanged={load} />}
      {history && <HistoryModal entry={history} onClose={() => setHistory(null)} />}
    </div>
  );
}
