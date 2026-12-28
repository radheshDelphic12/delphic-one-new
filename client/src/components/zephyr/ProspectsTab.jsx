import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, ExternalLink, Trash2, Undo2, X } from 'lucide-react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { zephyrApi, zephyrError } from '../../lib/zephyr/api.js';
import { confirmAction } from '../../lib/confirmAction.js';
import { dateLabel } from '../../lib/format.js';
import DataTable from '../ui/DataTable.jsx';
import Drawer from '../ui/Drawer.jsx';
import Pill from '../ui/Pill.jsx';
import StatCard from '../ui/StatCard.jsx';
import FilterBar from './FilterBar.jsx';

// "Automated leads": real estate investors (companies and individuals) the lead-generation workflow found. They stay here, apart from the sales
// pipeline, until a person reviews them; "Move to Leads" then creates a normal lead (docs/features/ZEPHYR-LEAD-AUTOMATION.md).
const STATUS = {
  new: { label: 'To review', tone: 'blue' },
  reviewed: { label: 'Reviewed', tone: 'green' },
  mailed: { label: 'Mailed', tone: 'cyan' },
  replied: { label: 'Replied', tone: 'green' },
  bounced: { label: 'Bounced', tone: 'amber' },
  rejected: { label: 'Rejected', tone: 'red' },
  promoted: { label: 'In Leads', tone: 'purple' },
};
const ACTIONABLE = ['new', 'reviewed'];
const fieldCls = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:bg-tertiary-50';
const EDIT_KEYS = ['kind', 'company', 'person_name', 'role', 'email', 'phone', 'city', 'investor_type', 'interest', 'notes'];
const KIND = { company: 'Company', individual: 'Individual' };

function Link({ href, children }) {
  if (!href) return <span className="text-tertiary-400">—</span>;
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 truncate text-primary-700 hover:underline" onClick={(e) => e.stopPropagation()}>
      <span className="truncate">{children}</span><ExternalLink className="h-3 w-3 shrink-0" />
    </a>
  );
}
const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return 'Open'; } };

export default function ProspectsTab({ services, canDelete, onLeadCreated, onSummary }) {
  const { pushError, pushSuccess } = useAlerts();
  const [filters, setFilters] = useState({ status: 'open', city: '', kind: '' });
  const [q, setQ] = useState('');
  const [dq, setDq] = useState('');
  const [dCity, setDCity] = useState('');
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState([]);
  const [open, setOpen] = useState(null);
  const [form, setForm] = useState({});
  const [service, setService] = useState('');
  const [saving, setSaving] = useState(false);
  const reqId = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => { setDq(q.trim()); setDCity(filters.city.trim()); }, 250);
    return () => clearTimeout(t);
  }, [q, filters.city]);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const [list, sum] = await Promise.all([
        zephyrApi.prospects({ status: filters.status || undefined, ...(filters.kind ? { kind: filters.kind } : {}), ...(dCity ? { city: dCity } : {}), ...(dq ? { q: dq } : {}) }),
        zephyrApi.prospectSummary(),
      ]);
      if (id !== reqId.current) return;
      setRows(list);
      setSummary(sum);
      onSummary?.(sum);
      setSelected((cur) => cur.filter((x) => list.some((r) => r.id === x)));
    } catch (e) {
      if (id === reqId.current) pushError(zephyrError(e, 'Could not load automated leads'), 'Load failed');
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [filters.status, filters.kind, dCity, dq, pushError, onSummary]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!service && services.length) setService(services[0].key); }, [services, service]);

  function openRow(r) {
    setOpen(r);
    setForm(Object.fromEntries(EDIT_KEYS.map((k) => [k, r[k] || ''])));
  }

  async function run(action, success, fail) {
    setSaving(true);
    try {
      const result = await action();
      if (success) pushSuccess(success);
      await load();
      return result;
    } catch (e) {
      pushError(zephyrError(e, fail), fail);
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function bulk(ids, action) {
    if (action === 'reject' && !(await confirmAction(`Reject ${ids.length === 1 ? 'this prospect' : `${ids.length} prospects`}? They will not be mailed or moved to Leads.`))) return null;
    const r = await run(() => zephyrApi.prospectAction({ ids, action }), null, 'Could not update');
    if (r) {
      pushSuccess(r.changed === r.requested ? 'Updated' : `${r.changed} of ${r.requested} updated; the rest were already past that step`);
      setSelected([]);
    }
    return r;
  }

  async function saveEdit() {
    const body = Object.fromEntries(EDIT_KEYS.map((k) => [k, form[k] === '' ? null : form[k]]));
    const saved = await run(() => zephyrApi.updateProspect(open.id, body), 'Saved', 'Could not save');
    if (saved) setOpen({ ...saved });
  }

  async function moveToLeads() {
    const r = await run(() => zephyrApi.promoteProspect(open.id, { service_type: service }), null, 'Could not move to Leads');
    if (r) {
      pushSuccess(`Moved to Leads as ${r.lead.code}`);
      setOpen(null);
      onLeadCreated?.();
    }
  }

  async function remove() {
    if (!(await confirmAction(`Delete ${open.display_name}${open.kind === 'company' && open.person_name ? ` (${open.person_name})` : ''}?`))) return;
    if (await run(() => zephyrApi.deleteProspect(open.id), 'Deleted', 'Could not delete')) setOpen(null);
  }

  const by = summary?.by_status || {};
  const columns = [
    { key: 'name', header: 'Investor', render: (r) => <span><span className="font-medium text-tertiary-900">{r.display_name}</span> <Pill tone={r.kind === 'individual' ? 'purple' : 'gray'}>{KIND[r.kind] || 'Company'}</Pill></span> },
    { key: 'person', header: 'Contact person', render: (r) => (r.kind === 'individual' ? (r.role || r.company || '—') : r.person_name ? <span>{r.person_name}{r.role ? <span className="text-tertiary-500"> · {r.role}</span> : null}</span> : '—') },
    { key: 'investor_type', header: 'Investor type', render: (r) => r.investor_type || '—' },
    { key: 'email', header: 'Email', render: (r) => r.email || <Pill tone="amber">Needs contact</Pill> },
    { key: 'phone', header: 'Phone', render: (r) => r.phone || '—' },
    { key: 'city', header: 'City', render: (r) => r.city || '—' },
    { key: 'source', header: 'Source', render: (r) => <Link href={r.source_url}>{r.source_url ? hostOf(r.source_url) : ''}</Link> },
    { key: 'status', header: 'Status', render: (r) => <Pill tone={STATUS[r.status]?.tone}>{STATUS[r.status]?.label || r.status}</Pill> },
    { key: 'added', header: 'Added', render: (r) => dateLabel(r.created_at) },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="To review" value={by.new ?? 0} hint="found by the automation" tone={by.new ? 'warning' : undefined} />
        <StatCard label="Reviewed" value={by.reviewed ?? 0} hint="ready for outreach" />
        <StatCard label="Mailed" value={by.mailed ?? 0} />
        <StatCard label="Replied" value={by.replied ?? 0} />
        <StatCard label="Need contact" value={summary?.needs_contact ?? 0} hint="no email yet" />
      </div>

      <FilterBar
        q={q}
        onQ={setQ}
        searchPlaceholder="Search name, company, type or email…"
        searchLabel="Search automated leads"
        fields={[
          { key: 'status', label: 'Status', type: 'select', any: 'All statuses', options: [{ value: 'open', label: `To review and reviewed (${(by.new ?? 0) + (by.reviewed ?? 0)})` }, ...Object.entries(STATUS).map(([value, m]) => ({ value, label: `${m.label} (${by[value] ?? 0})` }))] },
          { key: 'kind', label: 'Type', type: 'select', any: 'All types', options: [{ value: 'company', label: `Companies (${summary?.by_kind?.company ?? 0} open)` }, { value: 'individual', label: `Individuals (${summary?.by_kind?.individual ?? 0} open)` }] },
          { key: 'city', label: 'City', placeholder: 'City' },
        ]}
        values={filters}
        defaults={{ status: 'open' }}
        onChange={(key, value) => setFilters((f) => ({ ...f, [key]: value }))}
        onReset={() => { setFilters({ status: 'open', city: '', kind: '' }); setQ(''); }}
      />

      <p className="text-xs text-tertiary-500">These are suggestions from the lead-generation workflow (companies and individual investors in real estate) and can contain mistakes. Check the source link, then mark a prospect reviewed; only reviewed prospects are mailed. Move the good ones to Leads.</p>

      <DataTable
        columns={columns}
        rows={rows}
        loading={loading}
        emptyLabel="No automated leads here yet"
        onRowClick={openRow}
        selectable
        rowSelectable={(r) => ACTIONABLE.includes(r.status)}
        selectedIds={selected}
        onSelectionChange={setSelected}
        actions={[
          { key: 'review', label: 'Mark reviewed', onClick: (ids) => bulk(ids, 'review') },
          { key: 'reject', label: 'Reject', danger: true, onClick: (ids) => bulk(ids, 'reject') },
        ]}
        maxHeight="60vh"
      />

      <Drawer
        open={Boolean(open)}
        onClose={() => setOpen(null)}
        size="lg"
        tone="default"
        title={open ? open.display_name : ''}
        footer={open && (
          <div className="flex flex-wrap items-center gap-2">
            {open.status === 'new' && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" disabled={saving} onClick={async () => { if (await bulk([open.id], 'review')) setOpen(null); }}><Check className="h-4 w-4" />Mark reviewed</button>}
            {open.status === 'reviewed' && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" disabled={saving} onClick={async () => { if (await bulk([open.id], 'unreview')) setOpen(null); }}><Undo2 className="h-4 w-4" />Back to review</button>}
            {ACTIONABLE.includes(open.status) && <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-red-700" disabled={saving} onClick={async () => { if (await bulk([open.id], 'reject')) setOpen(null); }}><X className="h-4 w-4" />Reject</button>}
            {canDelete && <button type="button" className="btn-secondary ml-auto inline-flex items-center gap-1.5 text-red-700" disabled={saving} onClick={remove}><Trash2 className="h-4 w-4" />Delete</button>}
          </div>
        )}
      >
        {open && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={STATUS[open.status]?.tone}>{STATUS[open.status]?.label || open.status}</Pill>
              {open.last_contacted_at && <span className="text-xs text-tertiary-500">Last contacted {dateLabel(open.last_contacted_at)}{open.channel ? ` by ${open.channel}` : ''}</span>}
            </div>
            <dl className="grid grid-cols-1 gap-2 rounded-xl border bg-tertiary-50/50 p-3 text-sm sm:grid-cols-2">
              <div><dt className="text-xs text-tertiary-500">Source (check this)</dt><dd><Link href={open.source_url}>{open.source_url || ''}</Link></dd></div>
              <div><dt className="text-xs text-tertiary-500">Website</dt><dd><Link href={/^https?:/i.test(open.website || '') ? open.website : open.website ? `https://${open.website}` : null}>{open.website || ''}</Link></dd></div>
              <div><dt className="text-xs text-tertiary-500">LinkedIn</dt><dd><Link href={open.linkedin_url}>{open.linkedin_url ? 'Profile' : ''}</Link></dd></div>
              <div><dt className="text-xs text-tertiary-500">Industry</dt><dd>{open.industry || '—'}</dd></div>
              {open.interest && <div className="sm:col-span-2"><dt className="text-xs text-tertiary-500">Real estate investing, as the source says</dt><dd>{open.interest}</dd></div>}
            </dl>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-sm font-medium text-tertiary-700">Type
                <select className={fieldCls} value={form.kind || 'company'} disabled={open.status === 'promoted'} onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value }))}>
                  <option value="company">Company</option>
                  <option value="individual">Individual investor</option>
                </select>
              </label>
              {[['company', form.kind === 'individual' ? 'Company (optional)' : 'Company'], ['person_name', form.kind === 'individual' ? 'Person' : 'Person (optional)'], ['role', 'Role'], ['investor_type', 'Investor type (HNI, family office, fund...)'], ['email', 'Email'], ['phone', 'Phone'], ['city', 'City']].map(([k, label]) => (
                <label key={k} className="text-sm font-medium text-tertiary-700">{label}
                  <input className={fieldCls} value={form[k] ?? ''} disabled={open.status === 'promoted'} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
                </label>
              ))}
            </div>
            <label className="block text-sm font-medium text-tertiary-700">Real estate interest
              <textarea className={fieldCls} rows={2} value={form.interest ?? ''} disabled={open.status === 'promoted'} onChange={(e) => setForm((f) => ({ ...f, interest: e.target.value }))} />
            </label>
            <label className="block text-sm font-medium text-tertiary-700">Notes
              <textarea className={fieldCls} rows={3} value={form.notes ?? ''} disabled={open.status === 'promoted'} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
            </label>
            {open.status !== 'promoted' && <div><button type="button" className="btn-primary" disabled={saving || !(form.kind === 'individual' ? form.person_name?.trim() : form.company?.trim())} onClick={saveEdit}>Save changes</button></div>}

            {open.status === 'promoted' && <p className="rounded-xl border border-primary-100 bg-primary-50 px-3 py-2 text-sm text-primary-800">This prospect is now a lead. Open it under Board or List to work on it.</p>}
            {open.status === 'rejected' && <p className="rounded-xl border border-red-100 bg-red-50 px-3 py-2 text-sm text-red-800">Rejected. It will not be mailed or moved to Leads.</p>}
            {!['promoted', 'rejected'].includes(open.status) ? (
              <section className="rounded-xl border p-3">
                <h4 className="text-sm font-semibold text-tertiary-900">Move to Leads</h4>
                <p className="mt-0.5 text-xs text-tertiary-500">Creates a normal lead from this prospect, with the source link in its details.</p>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <label className="min-w-[12rem] flex-1 text-sm font-medium text-tertiary-700">Service
                    <select className={fieldCls} value={service} onChange={(e) => setService(e.target.value)}>
                      {services.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                    </select>
                  </label>
                  <button type="button" className="btn-primary inline-flex items-center gap-1.5" disabled={saving || !service} onClick={moveToLeads}>Move to Leads<ArrowRight className="h-4 w-4" /></button>
                </div>
              </section>
            ) : null}
          </div>
        )}
      </Drawer>
    </div>
  );
}
