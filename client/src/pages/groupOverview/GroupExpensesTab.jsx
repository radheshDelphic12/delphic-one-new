import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EyeOff, Eye, Pencil, Plus, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import { confirmAction } from '../../lib/confirmAction.js';
import useSavedState from '../../lib/useSavedState.js';
import Drawer from '../../components/ui/Drawer.jsx';
import OfficeExpenseRequests, { RequestFiles } from '../finance/OfficeExpenseRequests.jsx';

// Group Dashboard > Group Expenses: what the group itself spends (marketing of the whole group, group travel, the group salary withdrawal ...),
// in categories the group admin keeps, with caps, daily targets and a money check. It is not the expense of one company.

const inr = (n) => (n == null ? '-' : `${Number(n) < 0 ? '-' : ''}₹${Math.abs(Number(n)).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
const label = 'block text-xs font-medium text-tertiary-600';
const input = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const today = () => new Date().toISOString().slice(0, 10);
const VIEWS = [['expenses', 'Expenses'], ['requests', 'Requests'], ['categories', 'Categories'], ['targets', 'Caps & daily targets'], ['money', 'Money check'], ['balance', 'Balance match']];
const CURRENCIES = ['INR', 'USD', 'AED', 'SAR', 'EUR', 'GBP'];
const PAY_MODES = [['neft', 'NEFT'], ['upi', 'UPI'], ['imps', 'IMPS'], ['rtgs', 'RTGS'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['swift', 'SWIFT'], ['other', 'Other']];

function Tile({ k, v, hint }) {
  return <div className="rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card"><p className="text-xs text-tertiary-500">{k}</p><p className="font-heading text-xl font-semibold tabular-nums">{v}</p>{hint && <p className="text-[11px] text-tertiary-500">{hint}</p>}</div>;
}

export default function GroupExpensesTab() {
  const { pushError } = useAlerts();
  const [view, setView] = useSavedState('groupExpenses.view', 'expenses');
  const [filters, setFilters] = useSavedState('groupExpenses.filters', { from: '', to: '', category_id: '', company_id: '' });
  const [data, setData] = useState(null);
  const [categories, setCategories] = useState([]);
  const [pending, setPending] = useState(0); // office expense requests waiting for a decision
  const fail = useCallback((err, what) => pushError(apiErrorMessage(err, what), 'Something went wrong'), [pushError]);
  const loadCategories = useCallback(() => apiClient.get('/group-expenses/categories').then(({ data: res }) => setCategories(res.data)).catch((err) => fail(err, 'Could not load the categories')), [fail]);
  const loadList = useCallback(() => apiClient.get('/group-expenses', { params: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }).then(({ data: res }) => setData(res.data)).catch((err) => { setData({ expenses: [], summary: null, companies: [] }); fail(err, 'Could not load the expenses'); }), [filters, fail]);
  useEffect(() => { loadCategories(); }, [loadCategories]);
  useEffect(() => { loadList(); }, [loadList]);
  const loadPending = useCallback(() => apiClient.get('/group-expenses/requests/access').then(({ data: res }) => setPending(res.data.pending)).catch(() => {}), []);
  useEffect(() => { loadPending(); }, [loadPending]);
  const reload = () => { loadCategories(); loadList(); };

  return (
    <div className="space-y-4" data-testid="group-expenses">
      <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Group expenses sections">
        {VIEWS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} data-testid={`ge-view-${k}`} className={`rounded-full border px-3 py-1 text-sm ${view === k ? 'border-primary-300 bg-primary-50 font-medium text-primary-800' : 'border-tertiary-200 text-tertiary-700 hover:bg-tertiary-50'}`}>{l}{k === 'requests' && pending > 0 && <span className="ml-1.5 rounded-full bg-amber-500 px-1.5 text-[11px] font-semibold text-white" data-testid="ge-pending">{pending}</span>}</button>)}
      </div>
      {view === 'expenses' && <ExpensesView data={data} categories={categories} filters={filters} setFilters={setFilters} reload={reload} fail={fail} />}
      {view === 'requests' && <OfficeExpenseRequests approver onChanged={() => { loadPending(); loadList(); }} />}
      {view === 'categories' && <CategoriesView categories={categories} reload={reload} fail={fail} onOpenCategory={(id) => { setFilters({ from: '', to: '', category_id: id, company_id: '' }); setView('expenses'); }} />}
      {view === 'targets' && <TargetsView fail={fail} />}
      {view === 'money' && <MoneyView fail={fail} />}
      {view === 'balance' && <BalanceView fail={fail} />}
    </div>
  );
}

function ExpensesView({ data, categories, filters, setFilters, reload, fail }) {
  const { pushSuccess } = useAlerts();
  const [editing, setEditing] = useState(null);
  const setF = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));
  const s = data?.summary;
  async function remove(e) {
    if (!await confirmAction(`Delete "${e.title}" (${inr(e.amount)})?`)) return;
    try { await apiClient.delete(`/group-expenses/${e.id}`); pushSuccess('Expense deleted'); reload(); } catch (err) { fail(err, 'Could not delete'); }
  }
  const maxCat = Math.max(1, ...(s?.by_category || []).map((c) => c.total));
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex flex-wrap items-end gap-2">
          <label className={label}>From<input type="month" value={filters.from || data?.from || ''} onChange={setF('from')} className="mt-1 block rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" /></label>
          <label className={label}>To<input type="month" value={filters.to || data?.to || ''} onChange={setF('to')} className="mt-1 block rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" /></label>
          <select value={filters.category_id} onChange={setF('category_id')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Category"><option value="">All categories</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}{c.active ? '' : ' (hidden)'}</option>)}</select>
          <select value={filters.company_id} onChange={setF('company_id')} className="rounded-xl border border-tertiary-200 px-3 py-1.5 text-sm" aria-label="Company"><option value="">All companies</option>{(data?.companies || []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </div>
        <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setEditing({})} data-testid="ge-new"><Plus className="h-4 w-4" />Add expense</button>
      </div>
      {s && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Tile k="Group expenses" v={inr(s.total)} hint={`${s.count} ${s.count === 1 ? 'entry' : 'entries'} · ${data.from} to ${data.to}`} />
          <Tile k="Biggest category" v={s.by_category[0] ? s.by_category[0].name : '-'} hint={s.by_category[0] ? inr(s.by_category[0].total) : undefined} />
          <Tile k="Other currencies" v={s.other_currencies.length ? s.other_currencies.map((c) => `${c.currency} ${c.total.toLocaleString('en-IN')}`).join(', ') : 'None'} hint="Not added to the INR total" />
        </div>
      )}
      {s && s.by_category.length > 0 && (
        <section className="rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
          <h3 className="text-sm font-semibold text-tertiary-900">By category</h3>
          <ul className="mt-2 space-y-2 text-xs">{s.by_category.map((c) => (
            <li key={c.id}><div className="flex justify-between"><span className="font-medium text-tertiary-800">{c.name}</span><span className="tabular-nums text-tertiary-600">{inr(c.total)} · <button type="button" className="text-primary-700 hover:underline" title="Show only these" data-testid="ge-bycat-count" onClick={() => setFilters((f) => ({ ...f, category_id: c.id }))}>{c.count} {c.count === 1 ? 'entry' : 'entries'}</button></span></div><div className="mt-1 h-2 rounded-full bg-tertiary-100"><div className="h-2 rounded-full bg-primary-500" style={{ width: `${(c.total / maxCat) * 100}%` }} /></div></li>
          ))}</ul>
        </section>
      )}
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        {!data ? <p className="p-4 text-sm text-tertiary-500">Loading...</p> : data.expenses.length === 0 ? <p className="p-6 text-center text-sm text-tertiary-500">No group expenses in this period. Use &quot;Add expense&quot; for the first one.</p> : (
          <table className="min-w-full text-sm">
            <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Category</th><th className="px-3 py-2">What for</th><th className="px-3 py-2">Company</th><th className="px-3 py-2">Paid from</th><th className="px-3 py-2 text-right">Amount</th><th /></tr></thead>
            <tbody>{data.expenses.map((e) => (
              <tr key={e.id} className="border-t border-tertiary-100" data-testid="ge-row">
                <td className="whitespace-nowrap px-3 py-2 text-xs">{e.expense_date}</td>
                <td className="px-3 py-2 text-xs">{e.category.name}</td>
                <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{e.title}</span>{(e.vendor_name || e.notes) && <span className="block text-[11px] text-tertiary-500">{[e.vendor_name, e.notes].filter(Boolean).join(' · ')}</span>}{e.request && <RequestFiles requestId={e.request.id} files={e.request.files} />}</td>
                <td className="px-3 py-2 text-xs">{e.company ? e.company.name : 'Group'}</td>
                <td className="px-3 py-2 text-xs" data-testid="ge-paid-from">{e.paid_from ? <>{e.paid_from.name}<span className="block text-[11px] text-tertiary-500">{e.paid_from.mode.toUpperCase()}</span></> : <span className="text-tertiary-400">No wallet</span>}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{e.currency === 'INR' ? inr(e.amount) : `${e.currency} ${e.amount.toLocaleString('en-IN')}`}</td>
                <td className="px-3 py-2"><span className="flex justify-end gap-1">
                  <button type="button" aria-label={`Edit ${e.title}`} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditing(e)}><Pencil className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label={`Delete ${e.title}`} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => remove(e)}><Trash2 className="h-3.5 w-3.5" /></button>
                </span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      {data?.truncated && <p className="text-xs text-tertiary-500">The list shows the newest 2000 entries; the totals count all of them.</p>}
      <ExpenseDrawer expense={editing} categories={categories} companies={data?.companies || []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} fail={fail} />
    </div>
  );
}

function ExpenseDrawer({ expense, categories, companies, onClose, onSaved, fail }) {
  const { pushSuccess } = useAlerts();
  const open = expense !== null;
  const blank = useMemo(() => ({ category_id: '', expense_date: today(), title: '', amount: '', currency: 'INR', vendor_name: '', company_id: '', notes: '', wallet_id: '', mode: 'neft' }), []);
  const [v, setV] = useState(blank);
  const [wallets, setWallets] = useState([]); // the wallets this expense can be paid from (its currency)
  useEffect(() => {
    if (!open) return;
    setV(expense.id ? { ...blank, category_id: expense.category.id, expense_date: expense.expense_date, title: expense.title, amount: expense.amount, currency: expense.currency, vendor_name: expense.vendor_name || '', company_id: expense.company?.id || '', notes: expense.notes || '', wallet_id: expense.paid_from?.wallet_id || '', mode: expense.paid_from?.mode || 'neft' } : blank);
  }, [open, expense, blank]);
  useEffect(() => {
    if (!open) return;
    apiClient.get('/group-expenses/wallets', { params: { currency: v.currency } }).then(({ data }) => setWallets(data.data)).catch(() => setWallets([]));
  }, [open, v.currency]);
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  const choices = categories.filter((c) => c.active || c.id === v.category_id);
  async function save(e) {
    e.preventDefault();
    const { wallet_id: walletId, mode, ...fields } = v;
    // a wallet picked = this expense is paid from it (an entry in that wallet); none = no wallet (an earlier wallet entry is removed)
    const body = { ...fields, amount: Number(v.amount), vendor_name: v.vendor_name || null, company_id: v.company_id || null, notes: v.notes || null, wallet_payment: walletId ? { wallet_id: walletId, mode } : null };
    try {
      if (expense.id) await apiClient.patch(`/group-expenses/${expense.id}`, body); else await apiClient.post('/group-expenses', body);
      pushSuccess('Expense saved'); onSaved();
    } catch (err) { fail(err, 'Could not save'); }
  }
  return (
    <Drawer open={open} title={expense?.id ? 'Edit group expense' : 'Add group expense'} onClose={onClose} size="lg" tone={expense?.id ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="ge-form" className="btn-primary" disabled={!v.category_id || !v.title.trim() || !(Number(v.amount) > 0)} data-testid="ge-save">Save</button></>}>
      <form id="ge-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Category<select className={input} value={v.category_id} onChange={set('category_id')} required data-testid="ge-category"><option value="">Choose…</option>{choices.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className={label}>Date<input type="date" className={input} value={v.expense_date} onChange={set('expense_date')} required /></label>
        <label className={`${label} sm:col-span-2`}>What for<input className={input} value={v.title} onChange={set('title')} required data-testid="ge-title" placeholder="For example: Salary withdrawal, November" /></label>
        <label className={label}>Amount<input type="number" min="0" step="0.01" className={input} value={v.amount} onChange={set('amount')} required data-testid="ge-amount" /></label>
        <label className={label}>Currency<select className={input} value={v.currency} onChange={set('currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className={label}>Paid to (optional)<input className={input} value={v.vendor_name} onChange={set('vendor_name')} /></label>
        <label className={label}>Paid through a company (optional)<select className={input} value={v.company_id} onChange={set('company_id')}><option value="">The group itself</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <label className={label}>Paid from wallet<select className={input} value={v.wallet_id} onChange={set('wallet_id')} data-testid="ge-wallet"><option value="">No wallet (not tracked in Book Keeping)</option>{wallets.map((w) => <option key={w.id} value={w.id}>{w.name}{w.bank_account_name ? ` · ${w.bank_account_name}` : ''}</option>)}{v.wallet_id && !wallets.some((w) => w.id === v.wallet_id) && <option value={v.wallet_id}>Current wallet</option>}</select></label>
        <label className={label}>How it was paid<select className={input} value={v.mode} onChange={set('mode')} disabled={!v.wallet_id} data-testid="ge-wallet-mode">{PAY_MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <p className="text-xs text-tertiary-500 sm:col-span-2">With a wallet, the amount leaves that wallet in Book Keeping on the expense date, and follows any edit or delete of this expense. Only wallets in {v.currency} are listed.</p>
        <label className={`${label} sm:col-span-2`}>Notes<textarea rows={3} className={input} value={v.notes} onChange={set('notes')} /></label>
        <p className="text-xs text-tertiary-500 sm:col-span-2">A group expense counts once, as the group&apos;s own spending, and is never added to a company&apos;s expenses.</p>
      </form>
    </Drawer>
  );
}

function CategoriesView({ categories, reload, fail, onOpenCategory }) {
  const { pushSuccess } = useAlerts();
  const [name, setName] = useState('');
  const [cap, setCap] = useState('');
  const [editing, setEditing] = useState(null);
  async function add(e) {
    e.preventDefault();
    try { await apiClient.post('/group-expenses/categories', { name, cap_pct: cap === '' ? null : Number(cap) }); setName(''); setCap(''); pushSuccess('Category added'); reload(); } catch (err) { fail(err, 'Could not add the category'); }
  }
  async function patch(c, body, done) {
    try { await apiClient.patch(`/group-expenses/categories/${c.id}`, body); if (done) pushSuccess(done); reload(); } catch (err) { fail(err, 'Could not save the category'); }
  }
  async function remove(c) {
    if (!await confirmAction(`Delete the category "${c.name}"?`)) return;
    try { await apiClient.delete(`/group-expenses/categories/${c.id}`); pushSuccess('Category deleted'); reload(); } catch (err) { fail(err, 'Could not delete the category'); }
  }
  return (
    <div className="space-y-4">
      <form onSubmit={add} className="flex flex-wrap items-end gap-2 rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
        <label className={label}>New category<input className="mt-1 block w-60 rounded-xl border border-tertiary-200 px-3 py-2 text-sm" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Salary withdrawal" data-testid="ge-cat-name" /></label>
        <label className={label}>Cap (% of group revenue, optional)<input type="number" min="0" max="100" step="0.1" className="mt-1 block w-40 rounded-xl border border-tertiary-200 px-3 py-2 text-sm" value={cap} onChange={(e) => setCap(e.target.value)} data-testid="ge-cat-cap" /></label>
        <button type="submit" className="btn-primary" disabled={!name.trim()} data-testid="ge-cat-add">Add category</button>
      </form>
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <table className="min-w-full text-sm">
          <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Category</th><th className="px-3 py-2 text-right">Cap</th><th className="px-3 py-2 text-right">Entries</th><th className="px-3 py-2">Status</th><th /></tr></thead>
          <tbody>{categories.map((c) => (
            <tr key={c.id} className="border-t border-tertiary-100" data-testid="ge-cat-row">
              <td className="px-3 py-2 font-medium text-tertiary-900">{c.name}</td>
              <td className="px-3 py-2 text-right tabular-nums">{c.cap_pct == null ? '-' : `${c.cap_pct}%`}</td>
              <td className="px-3 py-2 text-right tabular-nums">{c.expense_count > 0 ? <button type="button" className="text-primary-700 hover:underline" onClick={() => onOpenCategory(c.id)} title="Show these expenses" data-testid="ge-cat-count">{c.expense_count}</button> : 0}</td>
              <td className="px-3 py-2 text-xs">{c.active ? 'In use' : 'Hidden'}</td>
              <td className="px-3 py-2"><span className="flex justify-end gap-1">
                <button type="button" aria-label={`Edit ${c.name}`} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditing({ ...c })}><Pencil className="h-3.5 w-3.5" /></button>
                <button type="button" aria-label={c.active ? `Hide ${c.name}` : `Show ${c.name}`} title={c.active ? 'Hide from the list of new expenses' : 'Show again'} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-tertiary-100 hover:text-tertiary-700" onClick={() => patch(c, { active: !c.active }, c.active ? 'Category hidden' : 'Category shown')}>{c.active ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}</button>
                {c.expense_count === 0 && <button type="button" aria-label={`Delete ${c.name}`} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => remove(c)}><Trash2 className="h-3.5 w-3.5" /></button>}
              </span></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <p className="text-xs text-tertiary-500">A category with expenses cannot be deleted, so past months keep their figures; hide it instead and it disappears from the list of new expenses.</p>
      <Drawer open={Boolean(editing)} title="Edit category" onClose={() => setEditing(null)} size="sm" tone="edit" footer={<><button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button><button type="submit" form="ge-cat-form" className="btn-primary" disabled={!editing?.name?.trim()}>Save</button></>}>
        {editing && (
          <form id="ge-cat-form" className="space-y-3" onSubmit={async (e) => { e.preventDefault(); await patch(editing, { name: editing.name, cap_pct: editing.cap_pct === '' || editing.cap_pct == null ? null : Number(editing.cap_pct) }, 'Category saved'); setEditing(null); }}>
            <label className={label}>Name<input className={input} value={editing.name} onChange={(e) => setEditing((c) => ({ ...c, name: e.target.value }))} /></label>
            <label className={label}>Cap (% of group revenue, empty = none)<input type="number" min="0" max="100" step="0.1" className={input} value={editing.cap_pct ?? ''} onChange={(e) => setEditing((c) => ({ ...c, cap_pct: e.target.value }))} /></label>
          </form>
        )}
      </Drawer>
    </div>
  );
}

function TargetsView({ fail }) {
  const { pushSuccess } = useAlerts();
  const [v, setV] = useState(null);
  useEffect(() => { apiClient.get('/group-expenses/settings').then(({ data }) => setV(Object.fromEntries(Object.entries(data.data).map(([k, x]) => [k, x ?? '']))), (err) => fail(err, 'Could not load the settings')); }, [fail]);
  if (!v) return <p className="text-sm text-tertiary-500">Loading...</p>;
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    const n = (x) => (x === '' ? null : Number(x));
    try { await apiClient.put('/group-expenses/settings', { cap_pct: n(v.cap_pct), cap_basis: v.cap_basis, daily_profit_target: n(v.daily_profit_target), daily_expense_limit: n(v.daily_expense_limit) }); pushSuccess('Saved'); } catch (err) { fail(err, 'Could not save'); }
  }
  return (
    <form onSubmit={save} className="max-w-2xl space-y-4 rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card" data-testid="ge-targets">
      <h3 className="text-sm font-semibold text-tertiary-900">Cap on group expenses</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Overall cap (% , empty = none)<input type="number" min="0" max="100" step="0.1" className={input} value={v.cap_pct} onChange={set('cap_pct')} data-testid="ge-cap" /></label>
        <label className={label}>Counted against<select className={input} value={v.cap_basis} onChange={set('cap_basis')}><option value="revenue">Group revenue</option><option value="profit">Group profit</option></select></label>
      </div>
      <p className="text-xs text-tertiary-500">When group expenses reach 80% of the cap, Group Finance shows a warning; above the cap it shows an alert. Caps of single categories are set on the Categories tab and use the same basis.</p>
      <h3 className="text-sm font-semibold text-tertiary-900">Daily targets (per calendar day)</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>Profit after group expenses, at least<input type="number" min="0" className={input} value={v.daily_profit_target} onChange={set('daily_profit_target')} /></label>
        <label className={label}>Group expenses, at most<input type="number" min="0" className={input} value={v.daily_expense_limit} onChange={set('daily_expense_limit')} /></label>
      </div>
      <button type="submit" className="btn-primary" data-testid="ge-targets-save">Save</button>
    </form>
  );
}

const KIND_ORDER = ['bank', 'cash', 'tds_receivable', 'receivable', 'invested', 'other_asset', 'tds_payable', 'payable', 'other_liability'];

// The group balance from the books (wallets, receivables, payables, GST and TDS) against the balance of the Reports, month on month.
const PART_LINK = {
  wallets: '/group-overview?section=cash', client_receivable: '/group-overview?section=cash', vendor_payable: '/group-overview?section=cash',
  client_gst_receivable: '/group-overview?section=taxes', vendor_gst_payable: '/group-overview?section=taxes', government_gst_payable: '/group-overview?section=taxes',
  vendor_tds_payable: '/group-overview?section=taxes', salary_tds_payable: '/group-overview?section=taxes', client_tds_receivable: '/group-overview?section=taxes',
};
const monthText = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const signed = (n) => (n == null ? '-' : `${n > 0 ? '+' : ''}${inr(n)}`);

/** The records behind one line of the balance: wallets, invoices, bills, GST months or TDS entries, each in its own currency and in INR. */
function PartRecords({ part, onClose, fail }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!part) { setData(null); return; }
    apiClient.get('/group-expenses/balance-match/records', { params: { part: part.key } }).then(({ data: res }) => setData(res.data)).catch((err) => { fail(err, 'Could not load the records'); onClose(); });
  }, [part]); // eslint-disable-line react-hooks/exhaustive-deps
  const money = (n, cur) => (cur === 'INR' ? inr(n) : `${cur} ${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);
  return (
    <Drawer open={Boolean(part)} title={part ? part.label : ''} onClose={onClose} size="lg" tone="edit" footer={<button type="button" className="btn-secondary" onClick={onClose}>Close</button>}>
      {!data ? <p className="text-sm text-tertiary-500">Loading...</p> : (
        <div className="space-y-3" data-testid="ge-part-records">
          {data.note && <p className="text-sm text-tertiary-600">{data.note}</p>}
          {data.missing_rate.length > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="ge-part-missing-rate">No exchange rate is saved for {data.missing_rate.join(', ')}, so those amounts are listed but not added. Add the rate in Finance &gt; exchange rates.</p>}
          <div className="overflow-x-auto rounded-xl border border-tertiary-100">
            <table className="min-w-full text-sm">
              <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Record</th><th className="px-3 py-2">Month</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">In ₹</th></tr></thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className="border-t border-tertiary-100" data-testid="ge-part-row">
                    <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{r.party || '-'}</span>{r.ref && <span className="ml-1 text-xs text-tertiary-500">{r.ref}</span>}<span className="block text-xs text-tertiary-500">{[r.company, r.note].filter(Boolean).join(' · ')}</span></td>
                    <td className="whitespace-nowrap px-3 py-2 text-tertiary-600">{r.period || '-'}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{money(r.amount, r.currency)}{r.currency !== 'INR' && <span className="block text-xs text-tertiary-500">{r.rate === null ? 'no rate' : `at ₹${r.rate}`}</span>}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums">{r.missing_rate ? '-' : inr(r.amount_inr)}</td>
                  </tr>
                ))}
                {!data.rows.length && <tr><td colSpan={4} className="px-3 py-6 text-center text-sm text-tertiary-500">Nothing here: this line is ₹0.</td></tr>}
              </tbody>
              <tfoot className="border-t-2 border-tertiary-200 bg-canvas-muted font-semibold"><tr><td className="px-3 py-2" colSpan={3}>Total</td><td className="px-3 py-2 text-right tabular-nums" data-testid="ge-part-total">{inr(data.total)}</td></tr></tfoot>
            </table>
          </div>
        </div>
      )}
    </Drawer>
  );
}

function BalanceView({ fail }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [records, setRecords] = useState(null); // the line whose records are open
  useEffect(() => { apiClient.get('/group-expenses/balance-match').then(({ data: res }) => setData(res.data)).catch((err) => fail(err, 'Could not load the balance match')); }, [fail]);
  if (!data) return <p className="text-sm text-tertiary-500">Loading...</p>;
  if (!data.available) return <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="ge-balance-unavailable">{data.reason}</p>;
  const status = { matched: ['Both balances match', 'text-success-700'], system_higher: ['The books show more than the Reports', 'text-amber-700'], reports_higher: ['The Reports show more than the books', 'text-danger-700'], needs_opening: ['Set the opening balance to compare', 'text-amber-700'] }[data.status];
  const series = data.reports?.available ? data.reports.by_month : [];
  const months = [...new Set([...data.history.map((h) => h.month), ...series.map((r) => r.month)])].sort();
  const snap = new Map(data.history.map((h) => [h.month, h]));
  const rep = new Map(series.map((r) => [r.month, r]));
  return (
    <div className="space-y-4" data-testid="ge-balance">
      <p className="text-sm text-tertiary-600">All wallets&apos; balance + client receivable - vendor payable + client GST receivable - vendor GST payable - government GST payable - vendor TDS payable - salary TDS payable + client&apos;s TDS receivable must be equal to the balance of the Reports. Receivables and payables are split into the amount without GST and the GST, so nothing is counted twice.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <Tile k="Balance from the books" v={inr(data.system_balance)} hint={`as of ${monthText(data.month)} · every currency in ₹`} />
        <Tile k="Balance of the Reports" v={data.reports?.available ? inr(data.reports.balance) : '-'} hint={data.reports?.available ? `opening ${inr(data.reports.opening_balance)} on ${data.reports.since} + profit - group expenses + TDS counted as profit` : (data.reports?.reason || 'Set the start date and balance on the Money check tab')} />
        <Tile k="Difference" v={data.difference == null ? '-' : signed(data.difference)} hint={<span className={`font-medium ${status[1]}`} data-testid="ge-balance-status">{status[0]}</span>} />
      </div>
      {data.currencies?.missing_rate?.length > 0 && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="ge-balance-missing-rate">No exchange rate is saved for {data.currencies.missing_rate.join(', ')}: the money and invoices in that currency are not added yet. Add the rate in Finance &gt; exchange rates. Open any amount below to see the records.</p>}
      {(data.currencies?.wallets || []).some((w) => w.currency !== 'INR') && <p className="text-xs text-tertiary-500" data-testid="ge-balance-currencies">Other currencies are counted in ₹ at the saved rate: {data.currencies.wallets.filter((w) => w.currency !== 'INR').map((w) => `${w.currency} ${w.amount.toLocaleString('en-IN')} wallet${w.rate === null ? ' (no rate)' : ` at ₹${w.rate}`}`).join(', ')}{data.currencies.clients.filter((c) => c.currency !== 'INR').length ? `; client invoices: ${data.currencies.clients.filter((c) => c.currency !== 'INR').map((c) => `${c.currency} ${c.pending.toLocaleString('en-IN')}`).join(', ')}` : ''}.</p>}
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <table className="min-w-full text-sm" data-testid="ge-balance-parts">
          <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Part of the balance</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2 text-right">Change since last month</th></tr></thead>
          <tbody>
            {data.parts.map((p) => {
              const prev = data.history.filter((h) => h.month < data.month).slice(-1)[0];
              const before = prev?.parts.find((x) => x.key === p.key)?.amount;
              return (
                <tr key={p.key} className="border-t border-tertiary-100" data-testid="ge-balance-part">
                  <td className="px-3 py-2">{p.sign > 0 ? '+' : '-'} {p.label}</td>
                  <td className="px-3 py-2 text-right tabular-nums"><button type="button" className="font-medium text-primary-700 hover:underline" title="See the records behind this amount" onClick={() => setRecords(p)} data-testid="ge-part-open">{inr(p.amount)}</button><Link to={PART_LINK[p.key]} className="ml-2 text-xs text-tertiary-500 hover:underline" title="Open the screen this comes from">open screen</Link></td>
                  <td className="px-3 py-2 text-right tabular-nums text-tertiary-600">{before == null ? '-' : signed(Math.round((p.amount - before) * 100) / 100)}</td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="border-t-2 border-tertiary-200 bg-canvas-muted font-semibold"><tr><td className="px-3 py-2">Balance from the books</td><td className="px-3 py-2 text-right tabular-nums">{inr(data.system_balance)}</td><td /></tr></tfoot>
        </table>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        <p className="border-b border-tertiary-100 px-3 py-2 text-sm font-semibold text-tertiary-900">Month on month</p>
        <table className="min-w-full text-sm" data-testid="ge-balance-history">
          <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Month</th><th className="px-3 py-2 text-right">Balance from the books</th><th className="px-3 py-2 text-right">Change</th><th className="px-3 py-2 text-right">Balance of the Reports</th><th className="px-3 py-2 text-right">Change</th><th className="px-3 py-2 text-right">Difference</th></tr></thead>
          <tbody>
            {months.map((m) => {
              const h = snap.get(m); const r = rep.get(m);
              return (
                <tr key={m} className="border-t border-tertiary-100" data-testid="ge-balance-month">
                  <td className="px-3 py-2 font-medium">{h ? <button type="button" className="text-primary-700 hover:underline" onClick={() => setOpen(open === m ? null : m)} aria-expanded={open === m} data-testid="ge-balance-month-open">{monthText(m)}</button> : monthText(m)}{open === m && h && (
                    <ul className="mt-1 space-y-0.5 text-xs font-normal text-tertiary-600">{h.parts.map((p) => <li key={p.key}>{p.label}: {inr(p.amount)}{p.change == null ? '' : ` (${signed(p.change)})`}</li>)}</ul>
                  )}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{h ? inr(h.system_balance) : '-'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-tertiary-600">{h?.change == null ? '-' : signed(h.change)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{r ? inr(r.balance) : '-'}</td>
                  <td className="px-3 py-2 text-right tabular-nums text-tertiary-600">{r ? signed(r.change) : '-'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{h && r ? signed(Math.round((h.system_balance - r.balance) * 100) / 100) : '-'}</td>
                </tr>
              );
            })}
            {!months.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-tertiary-500">The month-wise history starts today: every visit stores the balance of the current month. Set the start date on the Money check tab to see the Reports balance month by month.</td></tr>}
          </tbody>
        </table>
      </div>
      <PartRecords part={records} onClose={() => setRecords(null)} fail={fail} />
    </div>
  );
}

function MoneyView({ fail }) {
  const { pushSuccess } = useAlerts();
  const [rec, setRec] = useState(null);
  const [opening, setOpening] = useState({ opening_date: '', opening_balance: '' });
  const [editing, setEditing] = useState(null);
  const formFilled = useRef(false); // the opening fields are filled from the server once, so a late reload never wipes what is being typed
  const load = useCallback(() => apiClient.get('/group-expenses/reconciliation').then(({ data }) => { setRec(data.data); if (!formFilled.current) { formFilled.current = true; setOpening({ opening_date: data.data.settings.opening_date || '', opening_balance: data.data.settings.opening_balance ?? '' }); } }).catch((err) => fail(err, 'Could not load the money check')), [fail]);
  useEffect(() => { load(); }, [load]);
  async function saveOpening(e) {
    e.preventDefault();
    try { await apiClient.put('/group-expenses/settings', { opening_date: opening.opening_date || null, opening_balance: Number(opening.opening_balance) || 0 }); pushSuccess('Saved'); load(); } catch (err) { fail(err, 'Could not save'); }
  }
  async function remove(l) {
    if (!await confirmAction(`Remove "${l.name}"?`)) return;
    try { await apiClient.delete(`/group-expenses/locations/${l.id}`); load(); } catch (err) { fail(err, 'Could not remove'); }
  }
  if (!rec) return <p className="text-sm text-tertiary-500">Loading...</p>;
  const kinds = rec.kinds;
  const statusText = { matched: ['Everything is accounted for', 'text-success-700'], unexplained_short: ['Money that cannot be found', 'text-danger-700'], unexplained_extra: ['More money than the books explain', 'text-amber-700'] };
  return (
    <div className="space-y-4" data-testid="ge-money">
      <p className="text-sm text-tertiary-600">Where is the group&apos;s money? Start from the balance on a date (at the start of that day), add the group profit from that day on (the first month counts only the days from it) and take away the group expenses: that is what the group should hold. Then list where it sits: bank, TDS to get back, money to receive, less what the group still owes. The difference is money that is lost, leaking or not yet recorded.</p>
      <form onSubmit={saveOpening} className="flex flex-wrap items-end gap-2 rounded-2xl border border-tertiary-100 bg-white p-4 shadow-card">
        <label className={label}>Balance made on (date)<input type="date" className="mt-1 block rounded-xl border border-tertiary-200 px-3 py-2 text-sm" value={opening.opening_date} onChange={(e) => setOpening((o) => ({ ...o, opening_date: e.target.value }))} data-testid="ge-open-date" /></label>
        <label className={label}>Group balance on that date (₹)<input type="number" step="0.01" className="mt-1 block w-48 rounded-xl border border-tertiary-200 px-3 py-2 text-sm" value={opening.opening_balance} onChange={(e) => setOpening((o) => ({ ...o, opening_balance: e.target.value }))} data-testid="ge-open-balance" /></label>
        <button type="submit" className="btn-secondary" data-testid="ge-open-save">Save</button>
      </form>
      {rec.needs_opening && <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Pick the date the balance was made on, and the balance the group had then.</p>}
      {rec.available === false && <p className="rounded-xl border border-tertiary-200 bg-white px-3 py-2 text-sm text-tertiary-600">{rec.reason}</p>}
      {rec.available && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="ge-recon">
          <Tile k="Should hold" v={inr(rec.expected)} hint={`${inr(rec.opening_balance)} + profit ${inr(rec.profit)} − group expenses ${inr(rec.expenses)} (${rec.from} to ${rec.to})`} />
          <Tile k="Found in" v={inr(rec.accounted)} hint={`${inr(rec.assets)} held or due − ${inr(rec.liabilities)} to pay`} />
          <Tile k="Difference" v={inr(rec.difference)} hint={statusText[rec.status][0]} />
          <div className={`rounded-2xl border border-tertiary-100 bg-white p-3 shadow-card ${statusText[rec.status][1]}`}><p className="text-xs text-tertiary-500">Status</p><p className="font-heading text-lg font-semibold">{statusText[rec.status][0]}</p></div>
        </div>
      )}
      <div className="flex items-center justify-between"><h3 className="text-sm font-semibold text-tertiary-900">Where the money sits</h3><button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setEditing({})} data-testid="ge-loc-new"><Plus className="h-4 w-4" />Add</button></div>
      <div className="overflow-x-auto rounded-2xl border border-tertiary-100 bg-white shadow-card">
        {rec.locations.length === 0 ? <p className="p-6 text-center text-sm text-tertiary-500">Nothing listed yet. Add the bank accounts, TDS to get back and money due.</p> : (
          <table className="min-w-full text-sm">
            <thead className="bg-canvas-muted text-left text-xs uppercase text-tertiary-500"><tr><th className="px-3 py-2">Where</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">As of</th><th className="px-3 py-2 text-right">Amount</th><th /></tr></thead>
            <tbody>{[...rec.locations].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind)).map((l) => (
              <tr key={l.id} className="border-t border-tertiary-100" data-testid="ge-loc-row">
                <td className="px-3 py-2 font-medium text-tertiary-900">{l.name}{l.notes && <span className="block text-[11px] font-normal text-tertiary-500">{l.notes}</span>}</td>
                <td className="px-3 py-2 text-xs">{l.kind_label}</td>
                <td className="whitespace-nowrap px-3 py-2 text-xs">{l.as_of}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${l.side === 'liability' ? 'text-rose-700' : ''}`}>{l.side === 'liability' ? '−' : ''}{inr(l.amount)}</td>
                <td className="px-3 py-2"><span className="flex justify-end gap-1">
                  <button type="button" aria-label={`Edit ${l.name}`} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-primary-50 hover:text-primary-700" onClick={() => setEditing(l)}><Pencil className="h-3.5 w-3.5" /></button>
                  <button type="button" aria-label={`Remove ${l.name}`} className="rounded-lg p-1.5 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => remove(l)}><Trash2 className="h-3.5 w-3.5" /></button>
                </span></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
      <LocationDrawer loc={editing} kinds={kinds} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} fail={fail} />
    </div>
  );
}

function LocationDrawer({ loc, kinds, onClose, onSaved, fail }) {
  const open = loc !== null;
  const blank = useMemo(() => ({ kind: 'bank', name: '', amount: '', as_of: today(), notes: '' }), []);
  const [v, setV] = useState(blank);
  useEffect(() => { if (open) setV(loc.id ? { kind: loc.kind, name: loc.name, amount: loc.amount, as_of: loc.as_of, notes: loc.notes || '' } : blank); }, [open, loc, blank]);
  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    const body = { ...v, amount: Number(v.amount), notes: v.notes || null };
    try { if (loc.id) await apiClient.patch(`/group-expenses/locations/${loc.id}`, body); else await apiClient.post('/group-expenses/locations', body); onSaved(); } catch (err) { fail(err, 'Could not save'); }
  }
  return (
    <Drawer open={open} title={loc?.id ? 'Edit' : 'Add where the money sits'} onClose={onClose} size="md" tone={loc?.id ? 'edit' : 'create'} footer={<><button type="button" className="btn-secondary" onClick={onClose}>Cancel</button><button type="submit" form="ge-loc-form" className="btn-primary" disabled={!v.name.trim() || v.amount === ''} data-testid="ge-loc-save">Save</button></>}>
      <form id="ge-loc-form" onSubmit={save} className="space-y-3">
        <label className={label}>Type<select className={input} value={v.kind} onChange={set('kind')}><optgroup label="The group holds or will get">{Object.entries(kinds).filter(([, k]) => k.side === 'asset').map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</optgroup><optgroup label="The group has to pay">{Object.entries(kinds).filter(([, k]) => k.side === 'liability').map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</optgroup></select></label>
        <label className={label}>Name<input className={input} value={v.name} onChange={set('name')} required placeholder="For example: HDFC current account" data-testid="ge-loc-name" /></label>
        <label className={label}>Amount (₹)<input type="number" min="0" step="0.01" className={input} value={v.amount} onChange={set('amount')} required data-testid="ge-loc-amount" /></label>
        <label className={label}>Balance as of<input type="date" className={input} value={v.as_of} onChange={set('as_of')} required /></label>
        <label className={label}>Notes<textarea rows={3} className={input} value={v.notes} onChange={set('notes')} /></label>
      </form>
    </Drawer>
  );
}

