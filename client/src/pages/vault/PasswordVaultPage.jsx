import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Copy, Eye, EyeOff, History, KeyRound, Pencil, Plus, RotateCcw, Trash2, UserPlus, Users } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Modal from '../../components/ui/Modal.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import VaultEntryForm from './VaultEntryForm.jsx';
import { AccessModal, ManagersModal, PeopleAccess } from './VaultAccessModals.jsx';
import { KIND, day, message, select, when } from './vaultShared.js';

// Password Logger: the logins of each company and of clients' platforms. Everyone adds their own and sees the ones shared with them;
// admins and password managers of a company manage all its logins, share them and see who opened a password.

const ACTION = { created: 'Added the login', updated: 'Changed the details', password_set: 'Saved a password', revealed: 'Opened the password', access_given: 'Gave access', access_changed: 'Changed access', access_removed: 'Removed access', removed: 'Removed the login', restored: 'Restored the login' };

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
  const [removed, setRemoved] = useState(null);
  const [view, setView] = useState('logins');
  const [company, setCompany] = useState('all');
  const [kind, setKind] = useState('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState(null);
  const [selected, setSelected] = useState([]);
  const [access, setAccess] = useState(null);
  const [managers, setManagers] = useState(false);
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
  const loadRemoved = useCallback(async () => {
    try {
      const res = await apiClient.get('/vault', { params: { removed: 1 } });
      setRemoved(res.data.data.entries);
    } catch (err) {
      setError(message(err));
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (view === 'removed') loadRemoved(); }, [view, loadRemoved]);

  if (!data) return error ? <p role="alert" className="text-sm text-red-600">{error}</p> : <Skeleton className="h-64" rounded="xl" />;

  const manages = data.companies.some((c) => c.can_manage);
  const adminCompanies = data.companies.filter((c) => c.is_admin);
  const companies = [...new Map([...data.companies, ...data.entries.map((e) => ({ id: e.org_id, name: e.company }))].map((c) => [c.id, c])).values()];
  const q = search.trim().toLowerCase();
  const matches = (e) => (company === 'all' || e.org_id === company) && (kind === 'all' || e.kind === kind)
    && [e.title, e.client, e.username, e.company, e.url].some((v) => String(v || '').toLowerCase().includes(q));
  const source = view === 'removed' ? removed || [] : data.entries;
  const rows = source.filter(matches);
  const toChange = data.entries.filter((e) => e.change_password_because?.length);
  const sharing = access ? data.entries.filter((e) => access.includes(e.id)) : [];
  // only what is on screen can be shared in one go
  const picked = rows.filter((e) => selected.includes(e.id)).map((e) => e.id);
  const pick = (id) => setSelected((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  const remove = async (e) => {
    if (!(await confirmAction(`Remove the login "${e.title}"? Its history is kept, and an admin can restore it.`))) return;
    try {
      await apiClient.delete(`/vault/${e.id}`);
      await load();
    } catch (err) {
      setError(message(err));
    }
  };
  const restore = async (e) => {
    try {
      await apiClient.post(`/vault/${e.id}/restore`);
      await Promise.all([load(), loadRemoved()]);
    } catch (err) {
      setError(message(err));
    }
  };
  const tabs = [['logins', 'Logins'], ['people', 'Who has access'], ['removed', 'Removed']];

  return (
    <div className="space-y-3" data-testid="password-vault">
      {!data.configured && manages && <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">Passwords cannot be saved or shown yet: VAULT_KEY is not set on the server.</p>}
      {toChange.length > 0 && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {toChange.length} login(s) need a new password: someone who saw it no longer has access.
        </p>
      )}
      {manages && (
        <div className="flex flex-wrap items-center gap-2">
          {tabs.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={view === key} className={`${view === key ? 'btn-primary' : 'btn-secondary'} !py-1.5 text-sm`} onClick={() => { setView(key); setError(''); }}>{label}</button>
          ))}
          {adminCompanies.length > 0 && <button type="button" className="btn-secondary ml-auto !py-1.5 text-sm" onClick={() => setManagers(true)}><Users className="mr-1 inline h-4 w-4" aria-hidden="true" />Password managers</button>}
        </div>
      )}
      {view !== 'people' && (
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
          <span className="ml-auto flex flex-wrap gap-2">
            {view === 'logins' && picked.length > 0 && <button type="button" className="btn-secondary" onClick={() => setAccess(picked)}><UserPlus className="mr-1 inline h-4 w-4" aria-hidden="true" />Share {picked.length} selected</button>}
            {view === 'logins' && data.companies.length > 0 && <button type="button" className="btn-primary" onClick={() => setEditing({})}><Plus className="mr-1 inline h-4 w-4" aria-hidden="true" />Add login</button>}
          </span>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {view === 'people' ? <PeopleAccess entries={data.entries} onChanged={load} onError={setError} /> : view === 'removed' && !removed ? <Skeleton className="h-32" rounded="xl" /> : rows.length === 0 ? (
        <div className="rounded-2xl border border-tertiary-100 bg-white px-4 py-10 text-center text-sm text-tertiary-500">
          <KeyRound className="mx-auto mb-2 h-6 w-6 text-tertiary-300" aria-hidden="true" />
          {source.length ? 'No login matches these filters.' : view === 'removed' ? 'No removed logins.' : data.companies.length ? 'No logins yet. Use Add login to save your first one.' : 'No login has been shared with you.'}
        </div>
      ) : view === 'removed' ? (
        <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100 bg-white px-4">
          {rows.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block break-words font-medium text-tertiary-900">{e.title}</span>
                <span className="block text-xs text-tertiary-500">{e.company} · removed {day(e.removed_at)}</span>
              </span>
              <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => restore(e)}><RotateCcw className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Restore</button>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {rows.map((e) => (
            <li key={e.id} className="space-y-2 rounded-2xl border border-tertiary-100 bg-white p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="flex min-w-0 items-start gap-2">
                  {e.can_manage && <input type="checkbox" className="mt-1 rounded border-tertiary-300" aria-label={`Select ${e.title} to share`} checked={selected.includes(e.id)} onChange={() => pick(e.id)} />}
                  <span className="min-w-0">
                    <span className="block break-words font-semibold text-tertiary-900">{e.title}</span>
                    <span className="block text-xs text-tertiary-500">{e.company} · {KIND[e.kind]}{e.client ? `: ${e.client}` : ''}</span>
                  </span>
                </span>
                <span className="flex shrink-0 items-center">
                  {!e.can_manage && <Pill tone={e.can_edit ? 'green' : 'gray'}>{e.is_mine ? 'Added by you' : e.can_edit ? 'Can edit' : 'View only'}</Pill>}
                  {e.can_manage && <button type="button" className="btn-ghost !px-2 !py-1" title="Share and see who has access" aria-label={`Access of ${e.title}`} onClick={() => setAccess([e.id])}><UserPlus className="h-4 w-4" /></button>}
                  {e.can_remove && <button type="button" className="btn-ghost !px-2 !py-1" title="History" aria-label={`History of ${e.title}`} onClick={() => setHistory(e)}><History className="h-4 w-4" /></button>}
                  {e.can_edit && <button type="button" className="btn-ghost !px-2 !py-1" title="Edit" aria-label={`Edit ${e.title}`} onClick={() => setEditing(e)}><Pencil className="h-4 w-4" /></button>}
                  {e.can_remove && <button type="button" className="btn-ghost !px-2 !py-1 text-red-600" title="Remove" aria-label={`Remove ${e.title}`} onClick={() => remove(e)}><Trash2 className="h-4 w-4" /></button>}
                </span>
              </div>
              <dl className="grid grid-cols-[6rem_1fr] items-center gap-x-2 gap-y-1 text-sm">
                {e.url && (<><dt className="text-xs text-tertiary-500">Address</dt><dd className="truncate">{/^https?:\/\//i.test(e.url) ? <a href={e.url} target="_blank" rel="noopener noreferrer" className="text-primary-700 hover:underline">{e.url}</a> : e.url}</dd></>)}
                <dt className="text-xs text-tertiary-500">Username</dt><dd className="break-all">{e.username || <span className="text-tertiary-400">Not saved</span>}</dd>
                <dt className="text-xs text-tertiary-500">Password</dt><dd><Password entry={e} onError={setError} /></dd>
              </dl>
              {e.notes && <p className="whitespace-pre-line break-words text-xs text-tertiary-500">{e.notes}</p>}
              <p className="text-xs text-tertiary-400">
                {e.password_changed_at && `Password saved ${day(e.password_changed_at)}`}
                {e.can_manage && ` · shared with ${e.grants.filter((g) => g.status === 'active').length}`}
                {e.can_manage && ` · added by ${e.added_by}`}
                {e.access_until && ` · your access ends ${day(e.access_until)}`}
              </p>
              {e.change_password_because?.length > 0 && <p className="rounded-lg bg-amber-50 px-2 py-1.5 text-xs text-amber-800">Change this password: {e.change_password_because.join(', ')} saw it and no longer {e.change_password_because.length > 1 ? 'have' : 'has'} access.</p>}
            </li>
          ))}
        </ul>
      )}
      {editing && <VaultEntryForm entry={editing.id ? editing : null} companies={data.companies} onClose={() => setEditing(null)} onSaved={load} />}
      {sharing.length > 0 && <AccessModal entries={sharing} onClose={() => { setAccess(null); setSelected([]); }} onChanged={load} />}
      {managers && <ManagersModal companies={adminCompanies} managers={data.managers} onClose={() => setManagers(false)} onChanged={load} />}
      {history && <HistoryModal entry={history} onClose={() => setHistory(null)} />}
    </div>
  );
}
