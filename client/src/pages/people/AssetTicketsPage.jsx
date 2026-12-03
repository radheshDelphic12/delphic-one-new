import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import { confirmAction } from '../../lib/confirmAction.js';

// People > My assets (every employee): the assets issued to you, and tickets for a new asset or a problem with one you hold.
// People > Asset requests (whoever manages assets): every ticket of the company, set in progress / resolved / rejected with a note.

const ASSET_TYPES = ['Windows Laptop', 'Mac Book', 'Monitor', 'Mobile', 'Keyboard', 'Mouse', 'Headset', 'Accessory'];
const KIND_LABEL = { new_asset: 'New asset', problem: 'Problem' };
const STATUS_LABEL = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved', rejected: 'Rejected', cancelled: 'Withdrawn' };
const STATUS_TONE = { open: 'blue', in_progress: 'amber', resolved: 'green', rejected: 'red', cancelled: 'gray' };
const PRIORITY_TONE = { low: 'gray', normal: 'blue', high: 'red' };
const input = 'mt-1 w-full rounded-xl border px-3 py-2 text-sm';
const label = 'block text-xs font-medium text-tertiary-600';

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString() : '');

function TicketStatus({ status }) {
  return <Pill tone={STATUS_TONE[status]}>{STATUS_LABEL[status] || status}</Pill>;
}

function RaiseDrawer({ open, assets, preset, onClose, onSaved }) {
  const { pushError, pushInfo } = useAlerts();
  const blank = { kind: 'problem', asset_id: '', asset_type: '', title: '', description: '', priority: 'normal' };
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) setForm({ ...blank, kind: assets.length ? 'problem' : 'new_asset', ...(preset || {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const ready = form.title.trim().length >= 3 && (form.kind === 'problem' ? !!form.asset_id : !!form.asset_type.trim());

  async function save() {
    setSaving(true);
    try {
      await apiClient.post('/asset-tickets', {
        kind: form.kind,
        asset_id: form.kind === 'problem' ? form.asset_id : null,
        asset_type: form.kind === 'new_asset' ? form.asset_type.trim() : null,
        title: form.title.trim(),
        description: form.description.trim() || null,
        priority: form.priority,
      });
      pushInfo('Ticket raised: the people who manage assets have been told');
      onSaved();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not raise the ticket'), 'Something went wrong');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={open}
      title="Raise an asset ticket"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="asset-ticket-form" className="btn-primary" disabled={saving || !ready} data-testid="asset-ticket-submit">
            {saving ? 'Raising…' : 'Raise ticket'}
          </button>
        </>
      )}
    >
      <form id="asset-ticket-form" className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready) save(); }}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="What do you need">
          {[['problem', 'Problem with my asset'], ['new_asset', 'Request a new asset']].map(([k, text]) => (
            <button
              key={k}
              type="button"
              aria-pressed={form.kind === k}
              disabled={k === 'problem' && !assets.length}
              onClick={() => set('kind', k)}
              className={`rounded-full border px-3 py-1 text-sm ${form.kind === k ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-600'} disabled:opacity-50`}
            >
              {text}
            </button>
          ))}
        </div>
        {form.kind === 'problem' && !assets.length && <p className="text-xs text-tertiary-500">No asset is issued to you, so you can only request a new one.</p>}
        {form.kind === 'problem' ? (
          <label className={label}>
            Which asset
            <select className={input} value={form.asset_id} onChange={(e) => set('asset_id', e.target.value)} data-testid="asset-ticket-asset">
              <option value="">Pick one of your assets</option>
              {assets.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
            </select>
          </label>
        ) : (
          <label className={label}>
            What kind of asset
            <input className={input} list="asset-ticket-types" value={form.asset_type} onChange={(e) => set('asset_type', e.target.value)} placeholder="e.g. Monitor" maxLength={60} data-testid="asset-ticket-type" />
            <datalist id="asset-ticket-types">{ASSET_TYPES.map((t) => <option key={t} value={t} />)}</datalist>
          </label>
        )}
        <label className={label}>
          Title
          <input className={input} value={form.title} onChange={(e) => set('title', e.target.value)} maxLength={150} placeholder={form.kind === 'problem' ? 'e.g. Battery drains in an hour' : 'e.g. Second monitor for design work'} data-testid="asset-ticket-title" />
        </label>
        <label className={label}>
          Details (optional)
          <textarea className={`${input} min-h-[96px]`} value={form.description} onChange={(e) => set('description', e.target.value)} maxLength={2000} />
        </label>
        <label className={label}>
          Priority
          <select className={input} value={form.priority} onChange={(e) => set('priority', e.target.value)}>
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </select>
        </label>
      </form>
    </Drawer>
  );
}

function TicketCard({ t, actions }) {
  return (
    <li className="rounded-xl border border-tertiary-200 bg-white p-3" data-testid="asset-ticket">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-tertiary-500">
            <span className="font-mono">{t.code}</span>
            <Pill tone={t.kind === 'problem' ? 'purple' : 'cyan'}>{KIND_LABEL[t.kind]}</Pill>
            <Pill tone={PRIORITY_TONE[t.priority]}>{t.priority}</Pill>
            <span>{fmtDate(t.created_at)}</span>
          </div>
          <p className="mt-1 break-words font-medium text-tertiary-900">{t.title}</p>
          <p className="text-xs text-tertiary-500">{t.kind === 'problem' ? t.asset : t.asset_type}{t.for?.name ? ` · ${t.for.name}${t.for.employee_code ? ` (${t.for.employee_code})` : ''}` : ''}</p>
          {t.description && <p className="mt-1 whitespace-pre-wrap break-words text-sm text-tertiary-700">{t.description}</p>}
          {t.resolution_note && (
            <p className="mt-2 whitespace-pre-wrap break-words rounded-lg bg-tertiary-50 px-2 py-1 text-sm text-tertiary-700">
              <span className="font-medium">{t.handled_by || 'Note'}:</span> {t.resolution_note}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-2">
          <TicketStatus status={t.status} />
          {actions}
        </div>
      </div>
    </li>
  );
}

/** People > My assets. */
export function MyAssetsPage() {
  const { pushError, pushInfo } = useAlerts();
  const [data, setData] = useState({ assets: [], tickets: [] });
  const [loading, setLoading] = useState(true);
  const [raise, setRaise] = useState(null);
  const load = useCallback(() => {
    setLoading(true);
    apiClient.get('/asset-tickets/mine')
      .then(({ data: r }) => setData(r.data))
      .catch((err) => pushError(apiErrorMessage(err, 'Could not load your assets')))
      .finally(() => setLoading(false));
  }, [pushError]);
  useEffect(() => { load(); }, [load]);

  async function withdraw(t) {
    if (!await confirmAction(`Withdraw ${t.code} "${t.title}"?`)) return;
    try {
      await apiClient.post(`/asset-tickets/${t.id}/cancel`);
      pushInfo('Ticket withdrawn');
      load();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not withdraw the ticket'));
    }
  }

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-tertiary-800">Assets issued to you</h3>
          <button type="button" className="btn-primary inline-flex items-center gap-2" onClick={() => setRaise({})} data-testid="asset-ticket-raise">
            <Plus className="h-4 w-4" /> Raise a ticket
          </button>
        </div>
        {loading ? <p className="text-sm text-tertiary-500">Loading…</p> : !data.assets.length ? (
          <p className="rounded-xl border border-dashed border-tertiary-200 p-4 text-sm text-tertiary-500">No asset is issued to you. Need one? Raise a ticket.</p>
        ) : (
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {data.assets.map((a) => (
              <li key={a.id} className="rounded-xl border border-tertiary-200 bg-white p-3">
                <p className="font-medium text-tertiary-900">{a.asset_type}</p>
                <p className="text-xs text-tertiary-500">{[a.serial_number, a.issue_date && `issued ${fmtDate(a.issue_date)}`].filter(Boolean).join(' · ') || '—'}</p>
                {a.device_details && <p className="mt-1 break-words text-xs text-tertiary-600">{a.device_details}</p>}
                <button type="button" className="btn-ghost mt-2 px-0 text-xs text-primary-700" onClick={() => setRaise({ kind: 'problem', asset_id: a.id })}>Report a problem</button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold text-tertiary-800">Your tickets</h3>
        {!loading && !data.tickets.length && <p className="text-sm text-tertiary-500">You have not raised any ticket yet.</p>}
        <ul className="space-y-2">
          {data.tickets.map((t) => (
            <TicketCard key={t.id} t={t} actions={t.status === 'open' && <button type="button" className="btn-ghost text-xs text-red-600" onClick={() => withdraw(t)}>Withdraw</button>} />
          ))}
        </ul>
      </section>
      <RaiseDrawer open={!!raise} preset={raise} assets={data.assets} onClose={() => setRaise(null)} onSaved={load} />
    </div>
  );
}

const FILTERS = [
  { key: 'active', label: 'Open + in progress' },
  { key: 'open', label: 'Open' },
  { key: 'in_progress', label: 'In progress' },
  { key: 'resolved', label: 'Resolved' },
  { key: 'rejected', label: 'Rejected' },
  { key: 'all', label: 'All' },
];

function WorkDrawer({ ticket, onClose, onSaved }) {
  const { pushError, pushInfo } = useAlerts();
  const [status, setStatus] = useState('in_progress');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (ticket) { setStatus(ticket.status === 'open' ? 'in_progress' : ticket.status); setNote(ticket.resolution_note || ''); }
  }, [ticket]);
  const needsNote = status === 'rejected' && !note.trim();

  async function save() {
    setSaving(true);
    try {
      await apiClient.patch(`/asset-tickets/${ticket.id}`, { status, resolution_note: note.trim() || null });
      pushInfo(`${ticket.code} updated: ${ticket.for?.name || 'the employee'} has been told`);
      onSaved();
      onClose();
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not update the ticket'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open={!!ticket}
      title={ticket ? `${ticket.code} · ${ticket.title}` : ''}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="button" className="btn-primary" onClick={save} disabled={saving || needsNote} data-testid="asset-ticket-save">{saving ? 'Saving…' : 'Save'}</button>
        </>
      )}
    >
      {ticket && (
        <div className="space-y-3">
          <ul><TicketCard t={ticket} /></ul>
          <label className={label}>
            Status
            <select className={input} value={status} onChange={(e) => setStatus(e.target.value)} data-testid="asset-ticket-status">
              {['open', 'in_progress', 'resolved', 'rejected'].map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
          <label className={label}>
            Note for the employee{status === 'rejected' ? ' (why it is rejected)' : ' (optional)'}
            <textarea className={`${input} min-h-[96px]`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder={status === 'resolved' ? 'e.g. New charger handed over at the front desk' : ''} />
          </label>
          {needsNote && <p className="text-xs text-red-600">Write why it is rejected.</p>}
        </div>
      )}
    </Drawer>
  );
}

/** People > Asset requests. */
export function AssetRequestsPage() {
  const { pushError } = useAlerts();
  const [filter, setFilter] = useState('active');
  const [data, setData] = useState({ tickets: [], counts: {} });
  const [loading, setLoading] = useState(true);
  const [working, setWorking] = useState(null);
  const load = useCallback(() => {
    setLoading(true);
    apiClient.get('/asset-tickets', { params: { status: filter } })
      .then(({ data: r }) => setData(r.data))
      .catch((err) => pushError(apiErrorMessage(err, 'Could not load the asset tickets')))
      .finally(() => setLoading(false));
  }, [filter, pushError]);
  useEffect(() => { load(); }, [load]);

  const c = data.counts || {};
  const countOf = (k) => (k === 'all' ? Object.values(c).reduce((a, b) => a + b, 0) : k === 'active' ? (c.open || 0) + (c.in_progress || 0) : c[k] || 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
        {FILTERS.map(({ key, label: text }) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${filter === key ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-tertiary-200 bg-white text-tertiary-600 hover:border-tertiary-300'}`}
          >
            {text}
            <span className={`rounded-full px-1.5 tabular-nums ${filter === key ? 'bg-primary-100' : 'bg-tertiary-100'}`}>{countOf(key)}</span>
          </button>
        ))}
      </div>
      {loading ? <p className="text-sm text-tertiary-500">Loading…</p> : !data.tickets.length ? (
        <p className="rounded-xl border border-dashed border-tertiary-200 p-4 text-sm text-tertiary-500">No tickets here.</p>
      ) : (
        <ul className="space-y-2">
          {data.tickets.map((t) => (
            <TicketCard
              key={t.id}
              t={t}
              actions={t.status !== 'cancelled' && <button type="button" className="btn-secondary text-xs" onClick={() => setWorking(t)} data-testid="asset-ticket-work">Update</button>}
            />
          ))}
        </ul>
      )}
      <WorkDrawer ticket={working} onClose={() => setWorking(null)} onSaved={load} />
    </div>
  );
}
