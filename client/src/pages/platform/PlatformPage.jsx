import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { inputCls, labelCls, th, td, useSave } from '../delphicone/ui.jsx';
import CustomerDeleteDrawer from '../delphicone/CustomerDeleteDrawer.jsx';
import PasswordResultDrawer from '../delphicone/PasswordResultDrawer.jsx';
import { confirmAction } from '../../lib/confirmAction.js';
import EmailLink from '../../components/ui/EmailLink.jsx';

// SaaS platform administration (SaaS launch plan, phase 1.4). Only people on the platform-admin list get past the first call; everyone else sees a
// short "not available" message. Everything on the product's catalogue is edited here: modules, what each needs, dated price books, the numbers
// (trial days, trial users, grace days...), who may administer the platform, and the customer list.
const TABS = [['modules', 'Modules'], ['books', 'Price books'], ['settings', 'Settings'], ['routes', 'Screen mapping'], ['switches', 'Switches'], ['customers', 'Customers'], ['orders', 'Orders'], ['admins', 'Platform admins'], ['audit', 'Audit trail']];
const rupee = (n) => (n == null ? '-' : `Rs ${Number(n).toLocaleString('en-IN')}`);
const get = (path) => apiClient.get(`/platform${path}`).then((r) => r.data.data);

function useData(path) {
  const [data, setData] = useState(null);
  const reload = useCallback(() => get(path).then(setData).catch(() => setData(false)), [path]);
  useEffect(() => { reload(); }, [reload]);
  return [data, reload];
}

function Modules() {
  const [data, reload] = useData('/modules');
  const save = useSave();
  const [edit, setEdit] = useState(null); // { code, needs: 'EMPM, ATLV' }
  if (data === null) return <Skeleton className="h-64" />;
  if (data === false) return <p className="text-sm text-tertiary-500">The catalogue could not be loaded.</p>;
  const patch = (code, body, ok) => save(() => apiClient.patch(`/platform/modules/${code}`, body), ok, 'Could not save the module').then((r) => r && reload());
  const saveNeeds = async () => {
    // "EMPM, ATLV" = both needed; "CLHR|INHR" = either one is enough
    const needs = edit.needs.split(',').map((s) => s.trim()).filter(Boolean).flatMap((part, i) => part.split('|').map((c) => ({ code: c.trim().toUpperCase(), group: i + 1 })));
    const r = await save(() => apiClient.put(`/platform/modules/${edit.code}/dependencies`, { needs }), 'Dependencies saved', 'Could not save the dependencies');
    if (r) { setEdit(null); reload(); }
  };
  const needsText = (m) => Object.values(m.needs.reduce((g, n) => ({ ...g, [n.group]: [...(g[n.group] || []), n.code] }), {})).map((c) => c.join('|')).join(', ');
  return (
    <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
      <p className="px-3 pt-3 text-xs text-tertiary-500">Prices from the book in force today ({data.price_book?.name}). A code never changes; a module is retired by switching it off.</p>
      <table className="min-w-full text-sm">
        <thead><tr><th className={th}>Code</th><th className={th}>Module</th><th className={th}>Rs / 30 days</th><th className={th}>Needs</th><th className={th}>Status</th><th className={th} /></tr></thead>
        <tbody>
          {data.modules.map((m) => (
            <tr key={m.code} className="border-t border-tertiary-100" data-testid={`module-${m.code}`}>
              <td className={`${td} font-mono text-xs`}>{m.code}</td>
              <td className={td}>{m.name}{m.is_basic && <span className="ml-2"><Pill tone="blue">Every user</Pill></span>}</td>
              <td className={td}>{rupee(m.price_30d)}</td>
              <td className={td}>
                {edit?.code === m.code ? (
                  <span className="flex items-center gap-2">
                    <input className={inputCls} aria-label={`Needs of ${m.code}`} value={edit.needs} onChange={(e) => setEdit({ ...edit, needs: e.target.value })} placeholder="EMPM, ATLV  or  CLHR|INHR" />
                    <button type="button" className="btn-primary text-xs" onClick={saveNeeds}>Save</button>
                    <button type="button" className="btn-secondary text-xs" onClick={() => setEdit(null)}>Cancel</button>
                  </span>
                ) : (
                  <button type="button" className="text-left text-xs text-primary-700 hover:underline" onClick={() => setEdit({ code: m.code, needs: needsText(m) })}>{needsText(m) || 'none'}</button>
                )}
              </td>
              <td className={td}>
                <label className="mr-3 text-xs"><input type="checkbox" checked={m.active} onChange={(e) => patch(m.code, { active: e.target.checked }, 'Saved')} /> On</label>
                <label className="text-xs"><input type="checkbox" checked={m.coming_soon} onChange={(e) => patch(m.code, { coming_soon: e.target.checked }, 'Saved')} /> Coming soon</label>
              </td>
              <td className={td} />
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Books() {
  const [books, reload] = useData('/price-books');
  const [mods] = useData('/modules');
  const save = useSave();
  const [form, setForm] = useState({ name: '', effective_from: '' });
  const [draft, setDraft] = useState({}); // bookId -> { admin_price, prices: {code: value} }
  if (books === null || mods === null) return <Skeleton className="h-64" />;
  if (books === false) return <p className="text-sm text-tertiary-500">The price books could not be loaded.</p>;
  const create = async (e) => {
    e.preventDefault();
    const r = await save(() => apiClient.post('/platform/price-books', form), 'Price book created as a copy of the latest', 'Could not create the price book');
    if (r) { setForm({ name: '', effective_from: '' }); reload(); }
  };
  const persist = async (b) => {
    const d = draft[b.id] || {};
    const prices = Object.fromEntries(Object.entries(d.prices || {}).map(([k, v]) => [k, Number(v)]));
    const r = await save(() => apiClient.patch(`/platform/price-books/${b.id}`, { ...(d.admin_price !== undefined ? { admin_price: Number(d.admin_price) } : {}), prices }), 'Price book saved', 'Could not save the price book');
    if (r) { setDraft((x) => ({ ...x, [b.id]: undefined })); reload(); }
  };
  return (
    <div className="space-y-4">
      <form onSubmit={create} className="flex flex-wrap items-end gap-3 rounded-2xl border border-tertiary-100 bg-white p-4">
        <label className={labelCls}>New price book<input required className={inputCls} aria-label="Price book name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. April 2027" /></label>
        <label className={labelCls}>Applies from<input required type="date" className={inputCls} aria-label="Effective from" value={form.effective_from} onChange={(e) => setForm({ ...form, effective_from: e.target.value })} /></label>
        <button type="submit" className="btn-primary">Create (copy of the latest)</button>
      </form>
      {books.map((b) => (
        <section key={b.id} className="rounded-2xl border border-tertiary-100 bg-white p-4" data-testid={`book-${b.id}`}>
          <h3 className="font-heading text-sm font-semibold">{b.name} <span className="font-normal text-tertiary-500">applies from {String(b.effective_from).slice(0, 10)}</span></h3>
          <p className="mt-1 text-xs text-tertiary-500">Every amount is yours to set and can change with the season: make a new book (a copy of the latest) with its start date. New subscriptions use the book with the latest start date that has already begun; older subscriptions keep their price. Per user per 30 days, before GST.</p>
          <div className="mt-3 grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <label className={labelCls}>Admin slot<input type="number" min="0" className={inputCls} value={draft[b.id]?.admin_price ?? b.admin_price} onChange={(e) => setDraft((x) => ({ ...x, [b.id]: { ...x[b.id], admin_price: e.target.value } }))} /></label>
            {mods.modules.map((m) => (
              <label key={m.code} className={labelCls}>{m.code} <span className="font-normal text-tertiary-400">{m.name.slice(0, 22)}</span>
                <input type="number" min="0" className={inputCls} value={draft[b.id]?.prices?.[m.code] ?? b.prices[m.code] ?? ''} onChange={(e) => setDraft((x) => ({ ...x, [b.id]: { ...x[b.id], prices: { ...(x[b.id]?.prices || {}), [m.code]: e.target.value } } }))} />
              </label>
            ))}
          </div>
          <button type="button" className="btn-primary mt-3" disabled={!draft[b.id]} onClick={() => persist(b)}>Save changes</button>
        </section>
      ))}
    </div>
  );
}

function Settings() {
  const [rows, reload] = useData('/settings');
  const save = useSave();
  const [draft, setDraft] = useState({});
  if (rows === null) return <Skeleton className="h-40" />;
  if (rows === false) return <p className="text-sm text-tertiary-500">The settings could not be loaded.</p>;
  const persist = async (key) => {
    const r = await save(() => apiClient.patch(`/platform/settings/${key}`, { value: Number(draft[key]) }), 'Saved', 'Could not save the setting');
    if (r) { setDraft((d) => ({ ...d, [key]: undefined })); reload(); }
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {rows.map((r) => (
        <div key={r.key} className="rounded-2xl border border-tertiary-100 bg-white p-4">
          <label className={labelCls}>{r.note}
            <span className="mt-1 flex gap-2">
              <input type="number" min="0" className={inputCls} aria-label={r.key} value={draft[r.key] ?? r.value} onChange={(e) => setDraft((d) => ({ ...d, [r.key]: e.target.value }))} />
              <button type="button" className="btn-primary" disabled={draft[r.key] === undefined} onClick={() => persist(r.key)}>Save</button>
            </span>
          </label>
          <p className="mt-1 font-mono text-[11px] text-tertiary-400">{r.key}</p>
        </div>
      ))}
    </div>
  );
}

function RouteMap() {
  const [rows, reload] = useData('/route-modules');
  const [mods] = useData('/modules');
  const save = useSave();
  const [form, setForm] = useState({ path_prefix: '', module_code: '', menu_prefix: '' });
  if (rows === null || mods === null) return <Skeleton className="h-40" />;
  if (rows === false) return <p className="text-sm text-tertiary-500">The mapping could not be loaded.</p>;
  const put = async (body, ok) => { const r = await save(() => apiClient.put('/platform/route-modules', body), ok, 'Could not save the mapping'); if (r) reload(); return r; };
  const add = async (e) => {
    e.preventDefault();
    const r = await put({ path_prefix: form.path_prefix.trim(), module_code: form.module_code, menu_prefix: form.menu_prefix.trim() || null }, 'Mapping saved');
    if (r) setForm({ path_prefix: '', module_code: '', menu_prefix: '' });
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-tertiary-500">Which module each part of the product belongs to. Used only while &ldquo;Module access checks&rdquo; is ON and only for customer companies. The longest matching address wins; an address with no row is open to everyone.</p>
      <form onSubmit={add} className="flex flex-wrap items-end gap-3 rounded-2xl border border-tertiary-100 bg-white p-4">
        <label className={labelCls}>API address<input required className={inputCls} aria-label="API address" placeholder="/accounts" value={form.path_prefix} onChange={(e) => setForm({ ...form, path_prefix: e.target.value })} /></label>
        <label className={labelCls}>Module<select required className={inputCls} aria-label="Module" value={form.module_code} onChange={(e) => setForm({ ...form, module_code: e.target.value })}><option value="">Choose</option>{mods.modules.map((m) => <option key={m.code} value={m.code}>{m.code} {m.name}</option>)}</select></label>
        <label className={labelCls}>Menu path (optional)<input className={inputCls} placeholder="/accounts" value={form.menu_prefix} onChange={(e) => setForm({ ...form, menu_prefix: e.target.value })} /></label>
        <button type="submit" className="btn-primary">Add or change</button>
      </form>
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
        <table className="min-w-full text-sm"><thead><tr><th className={th}>API address</th><th className={th}>Module</th><th className={th}>Menu</th><th className={th}>On</th><th className={th} /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-t border-tertiary-100">
              <td className={`${td} font-mono text-xs`}>{r.path_prefix}</td>
              <td className={td}><select className={inputCls} aria-label={`Module of ${r.path_prefix}`} value={r.module_code} onChange={(e) => put({ path_prefix: r.path_prefix, module_code: e.target.value, menu_prefix: r.menu_prefix, active: r.active }, 'Saved')}>{mods.modules.map((m) => <option key={m.code} value={m.code}>{m.code}</option>)}</select></td>
              <td className={`${td} font-mono text-xs`}>{r.menu_prefix || '-'}</td>
              <td className={td}><input type="checkbox" checked={r.active} aria-label={`On ${r.path_prefix}`} onChange={(e) => put({ path_prefix: r.path_prefix, module_code: r.module_code, menu_prefix: r.menu_prefix, active: e.target.checked }, 'Saved')} /></td>
              <td className={td}><button type="button" className="btn-secondary text-xs" onClick={async () => { if (await confirmAction(`Remove ${r.path_prefix} from the mapping? It will then be open to everyone.`) && await save(() => apiClient.delete(`/platform/route-modules/${r.id}`), 'Removed', 'Could not remove')) reload(); }}>Remove</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function Switches() {
  const [rows, reload] = useData('/switches');
  const save = useSave();
  if (rows === null) return <Skeleton className="h-40" />;
  if (rows === false) return <p className="text-sm text-tertiary-500">The switches could not be loaded.</p>;
  const flip = async (s) => {
    const next = !s.on;
    if (!await confirmAction(`Turn "${s.label}" ${next ? 'ON' : 'OFF'}?\n\n${s.help}\n\nThis is recorded in the audit trail.`)) return;
    const r = await save(() => apiClient.put(`/platform/switches/${s.name}`, { on: next, confirm: true }), `${s.label} is now ${next ? 'on' : 'off'}`, 'Could not change the switch');
    if (r) reload();
  };
  return (
    <div className="space-y-3">
      <p className="text-xs text-tertiary-500">All three are off until you turn them on here. A value set here wins over the server setting, which is only the starting value.</p>
      {rows.map((s) => (
        <div key={s.name} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-tertiary-100 bg-white p-4" data-testid={`switch-${s.name}`}>
          <div>
            <p className="font-heading text-sm font-semibold">{s.label} <Pill tone={s.on ? 'green' : 'gray'}>{s.on ? 'ON' : 'OFF'}</Pill></p>
            <p className="text-xs text-tertiary-500">{s.help}</p>
            <p className="text-[11px] text-tertiary-400">Set by: {s.source}</p>
          </div>
          <button type="button" className={s.on ? 'btn-secondary' : 'btn-primary'} onClick={() => flip(s)}>{s.on ? 'Turn off' : 'Turn on'}</button>
        </div>
      ))}
    </div>
  );
}

function Audit() {
  const [rows] = useData('/audit');
  if (rows === null) return <Skeleton className="h-40" />;
  if (rows === false) return <p className="text-sm text-tertiary-500">The audit trail could not be loaded.</p>;
  if (!rows.length) return <p className="text-sm text-tertiary-500">No changes recorded yet.</p>;
  const show = (v) => (v == null ? '' : JSON.stringify(v));
  return (
    <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
      <table className="min-w-full text-sm"><thead><tr><th className={th}>When</th><th className={th}>Who</th><th className={th}>What</th><th className={th}>Before</th><th className={th}>After</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id} className="border-t border-tertiary-100 align-top"><td className={`${td} whitespace-nowrap text-xs`}>{new Date(r.at).toLocaleString()}</td><td className={td}>{r.actor?.name || '-'}</td><td className={td}>{r.action.replace(/_/g, ' ')} <span className="font-mono text-xs text-tertiary-500">{r.entity_id}</span></td><td className={`${td} max-w-xs break-words font-mono text-[11px]`}>{show(r.before)}</td><td className={`${td} max-w-xs break-words font-mono text-[11px]`}>{show(r.after)}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Customers({ canDelete }) {
  const [rows, reload] = useData('/customers');
  const [removing, setRemoving] = useState(null);
  const [shown, setShown] = useState(null);
  const [adding, setAdding] = useState(null); // { id, email, label } of the customer getting a new slot
  const save = useSave();
  const addSlot = async (e) => {
    e.preventDefault();
    const body = { ...(adding.email.trim() ? { email: adding.email.trim() } : {}), ...(adding.label.trim() ? { label: adding.label.trim() } : {}), ...(adding.is_admin ? { is_admin: true } : {}) };
    const r = await save(() => apiClient.post(`/platform/customers/${adding.id}/slots`, body), 'Slot added', 'Could not add the slot');
    if (r) { setAdding(null); reload(); }
  };
  const resetAdmin = async (c) => {
    if (!await confirmAction(`Reset the admin password of ${c.name}? A new password is shown once and their earlier sign-ins end.`)) return;
    const r = await save(() => apiClient.post(`/platform/customers/${c.id}/reset-admin-password`, {}), null, 'Could not reset the admin password');
    if (r) setShown(r.data.data);
  };
  if (rows === null) return <Skeleton className="h-40" />;
  if (rows === false) return <p className="text-sm text-tertiary-500">The customers could not be loaded.</p>;
  if (!rows.length) return <p className="rounded-2xl border border-dashed border-tertiary-200 p-6 text-sm text-tertiary-500">No customer workspaces yet. They are created from Delphic One &gt; Customers once customer workspaces are switched on.</p>;
  return (
    <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
      <table className="min-w-full text-sm"><thead><tr><th className={th}>Customer</th><th className={th}>Status</th><th className={th}>Trial ends</th><th className={th}>Users</th><th className={th} /></tr></thead>
        <tbody>{rows.map((c) => <Fragment key={c.id}><tr className="border-t border-tertiary-100"><td className={td}>{c.name}</td><td className={td}><Pill tone={c.status === 'active' ? 'green' : c.status === 'trial' ? 'blue' : 'gray'}>{c.status}</Pill></td><td className={td}>{c.trial_ends_on ? String(c.trial_ends_on).slice(0, 10) : '-'}</td><td className={td}>{c.slots} of {c.max_users}</td><td className={`${td} whitespace-nowrap`}><button type="button" className="btn-ghost mr-1 text-xs" onClick={() => setAdding(adding?.id === c.id ? null : { id: c.id, email: '', label: '' })}>Add slot</button>{canDelete && <><button type="button" className="btn-ghost mr-1 text-xs" onClick={() => resetAdmin(c)}>Reset admin password</button><button type="button" className="btn-ghost text-xs text-danger-700" onClick={() => setRemoving(c)}>Delete</button></>}</td></tr>
          {adding?.id === c.id && (
            <tr className="bg-tertiary-50/60"><td colSpan={5} className={td}>
              <form onSubmit={addSlot} className="flex flex-wrap items-end gap-3" data-testid={`add-slot-${c.id}`}>
                <label className={labelCls}>User email (optional)<input type="email" className={inputCls} aria-label="Slot email" placeholder="Assign later" value={adding.email} onChange={(e) => setAdding({ ...adding, email: e.target.value })} /></label>
                <label className={labelCls}>Label (optional)<input maxLength={80} className={inputCls} aria-label="Slot label" placeholder="e.g. Accounts" value={adding.label} onChange={(e) => setAdding({ ...adding, label: e.target.value })} /></label>
                <label className="flex items-center gap-2 text-sm text-tertiary-700"><input type="checkbox" aria-label="Admin slot" checked={Boolean(adding.is_admin)} onChange={(e) => setAdding({ ...adding, is_admin: e.target.checked })} />Admin slot (full admin, admin fee on every renewal)</label>
                <button type="submit" className="btn-primary">Add slot</button>
                <button type="button" className="btn-ghost" onClick={() => setAdding(null)}>Cancel</button>
                {c.status === 'trial' && <span className="text-xs text-tertiary-500">A trial can have up to {c.max_users} slots.</span>}
              </form>
            </td></tr>
          )}</Fragment>)}</tbody>
      </table>
      <PasswordResultDrawer result={shown} onClose={() => setShown(null)} />
      <CustomerDeleteDrawer customer={removing} mode="delete" onClose={() => setRemoving(null)} onDone={reload}
        api={{ preview: () => apiClient.post(`/platform/customers/${removing.id}/delete-preview`, {}).then((r) => r.data.data), run: (b) => apiClient.post(`/platform/customers/${removing.id}/delete`, b) }} />
    </div>
  );
}

// Orders: pick several modules at once (a checklist in a drop-down). Nothing ticked = Basic View only.
function ModulePicker({ modules, value, onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  const toggle = (code) => onChange(value.includes(code) ? value.filter((c) => c !== code) : [...value, code]);
  const shown = modules.filter((m) => !q.trim() || `${m.code} ${m.name}`.toLowerCase().includes(q.trim().toLowerCase()));
  const label = value.length === 0 ? 'None (Basic View only)' : value.length <= 2 ? value.join(', ') : `${value.length} modules`;
  return (
    <div className="relative" ref={ref}>
      <button type="button" className={`${inputCls} flex min-w-[16rem] items-center justify-between gap-2 text-left`} aria-label="Order modules" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="order-modules">
        <span className={`truncate ${value.length ? '' : 'text-tertiary-400'}`}>{label}</span><span aria-hidden="true" className="text-tertiary-400">▾</span>
      </button>
      {open && (
        <div className="absolute z-30 mt-1 w-80 rounded-xl border border-tertiary-100 bg-white p-2 shadow-lg" role="listbox" aria-multiselectable="true">
          <input className={`${inputCls} mb-2 w-full`} placeholder="Search modules" aria-label="Search modules" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="max-h-64 overflow-y-auto">
            {shown.map((m) => (
              <label key={m.code} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm font-normal text-tertiary-800 hover:bg-primary-50" data-testid="order-module-option">
                <input type="checkbox" checked={value.includes(m.code)} onChange={() => toggle(m.code)} />
                <span className="font-mono text-xs text-tertiary-500">{m.code}</span><span className="truncate">{m.name}</span>
              </label>
            ))}
            {!shown.length && <p className="px-2 py-1.5 text-xs text-tertiary-500">No module matches.</p>}
          </div>
          <div className="mt-2 flex items-center justify-between border-t border-tertiary-100 pt-2 text-xs">
            <button type="button" className="text-tertiary-600 hover:underline" onClick={() => onChange([])}>Clear (Basic View only)</button>
            <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => setOpen(false)}>Done</button>
          </div>
        </div>
      )}
      {value.length > 0 && (
        <div className="mt-1 flex max-w-md flex-wrap gap-1">
          {value.map((c) => <button key={c} type="button" className="rounded-full bg-primary-50 px-2 py-0.5 text-[11px] font-medium text-primary-800 hover:bg-primary-100" onClick={() => toggle(c)} aria-label={`Remove ${c}`}>{c} ×</button>)}
        </div>
      )}
    </div>
  );
}

function Orders() {
  const [orders, reload] = useData('/orders');
  const [customers] = useData('/customers');
  const save = useSave();
  const [customerId, setCustomerId] = useState('');
  const [detail, setDetail] = useState(null);
  const [pick, setPick] = useState({ slot_id: '', codes: [], days: '' }); // several modules per order; none = Basic View only
  const [mods] = useData('/modules');
  const [quote, setQuote] = useState(null);
  const [pay, setPay] = useState({}); // orderId -> { amount, reference }
  useEffect(() => { setDetail(null); setQuote(null); if (customerId) get(`/customers/${customerId}`).then(setDetail).catch(() => setDetail(false)); }, [customerId]);
  if (orders === null || customers === null || mods === null) return <Skeleton className="h-40" />;
  if (orders === false) return <p className="text-sm text-tertiary-500">The orders could not be loaded.</p>;
  // one line per chosen module on the slot (the server adds each prerequisite once); no module = renew Basic View alone
  const dayPart = pick.days ? { days: Number(pick.days) } : {};
  const body = () => ({ lines: pick.codes.length ? pick.codes.map((code) => ({ slot_id: pick.slot_id, code, ...dayPart })) : [{ slot_id: pick.slot_id, ...dayPart }] });
  const setPickAnd = (next) => { setPick(next); setQuote(null); };
  const preview = async (e) => { e.preventDefault(); const r = await save(() => apiClient.post(`/platform/customers/${customerId}/quote`, body()), null, 'Could not price the order'); if (r) setQuote(r.data.data); };
  const create = async () => { const r = await save(() => apiClient.post(`/platform/customers/${customerId}/orders`, body()), 'Order created', 'Could not create the order'); if (r) { setQuote(null); reload(); } };
  const record = async (o) => {
    const p = pay[o.id] || {};
    const amount = Number(p.amount || o.total);
    if (!await confirmAction(`Record a payment of Rs ${amount.toLocaleString('en-IN')} against ${o.order_no}? When the order is fully paid the credit days are added and the GST invoice is raised.`)) return;
    const r = await save(() => apiClient.post(`/platform/orders/${o.id}/payments`, { amount, method: 'bank_transfer', reference: p.reference || undefined, idempotency_key: `ui-${o.id}-${Date.now()}` }), 'Payment recorded', 'Could not record the payment');
    if (r) { setPay((x) => ({ ...x, [o.id]: undefined })); reload(); }
  };
  return (
    <div className="space-y-4">
      <p className="text-xs text-tertiary-500">Orders buy credit days of modules for a customer&apos;s slots. Prices come from the price book in force today and GST from the settings; nothing is typed in by hand. Payments are recorded here (bank transfer) or arrive through the payment webhook.</p>
      <form onSubmit={preview} className="flex flex-wrap items-end gap-3 rounded-2xl border border-tertiary-100 bg-white p-4">
        <label className={labelCls}>Customer<select required className={inputCls} aria-label="Customer" value={customerId} onChange={(e) => setCustomerId(e.target.value)}><option value="">Choose</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className={labelCls}>Slot<select required className={inputCls} aria-label="Slot" value={pick.slot_id} onChange={(e) => setPickAnd({ ...pick, slot_id: e.target.value })}><option value="">Choose</option>{(detail?.slots || []).map((s) => <option key={s.id} value={s.id}>{s.is_admin ? `Admin${s.email ? ` - ${s.email}` : ''}` : (s.email || s.label || 'Unassigned')}</option>)}</select></label>
        <div className={labelCls}>Modules<ModulePicker modules={mods.modules.filter((m) => m.active && !m.coming_soon)} value={pick.codes} onChange={(codes) => setPickAnd({ ...pick, codes })} /></div>
        <label className={labelCls}>Days<input type="number" min="1" className={inputCls} placeholder="default" value={pick.days} onChange={(e) => setPickAnd({ ...pick, days: e.target.value })} /></label>
        <button type="submit" className="btn-secondary">Price it</button>
      </form>
      {quote && (
        <div className="rounded-2xl border border-primary-200 bg-primary-50/40 p-4 text-sm" data-testid="order-quote">
          <table className="min-w-full"><tbody>{quote.lines.map((l, i) => <tr key={i}><td className="py-0.5">{l.module_code}{l.is_prerequisite ? ' (needed)' : ''}</td><td>{l.days} days</td><td className="text-right">{rupee(l.line_amount)}</td></tr>)}</tbody></table>
          <p className="mt-2 text-right">Subtotal {rupee(quote.subtotal)} + GST {quote.gst_rate}% {rupee(quote.gst_amount)} = <b>{rupee(quote.total)}</b> <span className="text-xs text-tertiary-500">({quote.book.name})</span></p>
          <div className="mt-2 text-right"><button type="button" className="btn-primary" onClick={create}>Create order</button></div>
        </div>
      )}
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white">
        <table className="min-w-full text-sm"><thead><tr><th className={th}>Order</th><th className={th}>Customer</th><th className={th}>Total</th><th className={th}>Status</th><th className={th} /></tr></thead>
          <tbody>{orders.map((o) => (
            <tr key={o.id} className="border-t border-tertiary-100 align-top">
              <td className={`${td} font-mono text-xs`}>{o.order_no}<span className="block text-tertiary-400">{String(o.created_at).slice(0, 10)}</span></td>
              <td className={td}>{customers.find((c) => c.id === o.customer_id)?.name || '-'}</td>
              <td className={td}>{rupee(o.total)}<span className="block text-xs text-tertiary-500">paid {rupee(o.payments.reduce((a, p) => a + p.amount, 0))}</span></td>
              <td className={td}><Pill tone={o.status === 'paid' ? 'green' : o.status === 'cancelled' ? 'gray' : 'amber'}>{o.status}</Pill>{o.dox_invoice_id && <span className="ml-2 text-xs text-tertiary-500">invoiced</span>}</td>
              <td className={td}>{o.status === 'pending' && (
                <span className="flex items-center gap-2">
                  <input type="number" min="1" className={inputCls} aria-label={`Amount for ${o.order_no}`} placeholder={String(o.total)} value={pay[o.id]?.amount || ''} onChange={(e) => setPay((x) => ({ ...x, [o.id]: { ...x[o.id], amount: e.target.value } }))} />
                  <button type="button" className="btn-primary text-xs" onClick={() => record(o)}>Record payment</button>
                  <button type="button" className="btn-secondary text-xs" onClick={async () => { if (await confirmAction(`Cancel ${o.order_no}?`) && await save(() => apiClient.post(`/platform/orders/${o.id}/cancel`), 'Cancelled', 'Could not cancel')) reload(); }}>Cancel</button>
                </span>
              )}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function Admins() {
  const [data, reload] = useData('/admins');
  const save = useSave();
  const [email, setEmail] = useState('');
  if (data === null) return <Skeleton className="h-40" />;
  if (data === false) return <p className="text-sm text-tertiary-500">The list could not be loaded.</p>;
  const add = async (e) => {
    e.preventDefault();
    const r = await save(() => apiClient.post('/platform/admins', { email }), 'Platform admin added', 'Could not add that person (they need an existing login)');
    if (r) { setEmail(''); reload(); }
  };
  return (
    <div className="space-y-4">
      <p className="text-xs text-tertiary-500">Platform admins run the SaaS product (customers, prices, modules). This is separate from being an admin of a company. Keep the list short.</p>
      <form onSubmit={add} className="flex items-end gap-3"><label className={labelCls}>Add by email<input required type="email" className={inputCls} aria-label="Admin email" value={email} onChange={(e) => setEmail(e.target.value)} /></label><button type="submit" className="btn-primary">Add</button></form>
      <ul className="divide-y divide-tertiary-100 rounded-2xl border border-tertiary-100 bg-white">
        {data.admins.map((a) => (
          <li key={a.id} className="flex items-center justify-between px-4 py-2 text-sm"><span>{a.name} <span className="text-tertiary-500"><EmailLink email={a.email} /></span></span>
            <button type="button" className="btn-secondary text-xs" onClick={async () => { if (await save(() => apiClient.delete(`/platform/admins/${a.id}`), 'Removed', 'Could not remove')) reload(); }}>Remove</button></li>
        ))}
        {data.env_emails.map((e) => <li key={e} className="px-4 py-2 text-sm text-tertiary-500">{e} <span className="text-xs">(named in the server settings)</span></li>)}
      </ul>
    </div>
  );
}

export default function PlatformPage() {
  const [allowed, setAllowed] = useState(null);
  const [canDelete, setCanDelete] = useState(false);
  const [tab, setTab] = useState('modules');
  useEffect(() => { get('/me').then(() => setAllowed(true)).catch(() => setAllowed(false)); get('/access').then((a) => setCanDelete(Boolean(a.can_delete_customers))).catch(() => {}); }, []);
  if (allowed === null) return <div className="p-6"><Skeleton className="h-40" /></div>;
  if (!allowed) return <div className="p-6 text-sm text-tertiary-500" data-testid="platform-denied">This area is only for the platform administrators.</div>;
  const Body = { modules: Modules, books: Books, settings: Settings, routes: RouteMap, switches: Switches, customers: Customers, orders: Orders, admins: Admins, audit: Audit }[tab];
  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6" data-testid="platform-page">
      <div>
        <h1 className="font-heading text-xl font-semibold text-tertiary-900">Platform</h1>
        <p className="text-sm text-tertiary-500">The SaaS product: modules and prices, trial and credit rules, customers.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'btn-primary' : 'btn-secondary'} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      <Body canDelete={canDelete} />
    </div>
  );
}
