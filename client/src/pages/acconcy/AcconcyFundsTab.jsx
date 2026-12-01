import { useCallback, useEffect, useState } from 'react';
import { ArrowDownToLine, ArrowUpFromLine, Pencil, Plus, Trash2, Undo2, UserPlus } from 'lucide-react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { acconcyApi, acconcyError } from '../../lib/acconcy/api.js';
import { axCan } from '../../lib/acconcy/useAcconcy.js';
import { pctLabel } from '../../lib/acconcy/meta.js';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import { Area, DateInput, Detail, Empty, Kpi, Money, Num, Section, Select, Text, today, toBody, withReason } from '../../components/acconcy/ui.jsx';
import { dateLabel } from '../../lib/format.js';
import { confirmAction } from '../../lib/confirmAction.js';

const STATUSES = [
  { value: 'raising', label: 'Raising', tone: 'amber' },
  { value: 'investing', label: 'Investing', tone: 'blue' },
  { value: 'harvesting', label: 'Harvesting', tone: 'green' },
  { value: 'closed', label: 'Closed', tone: 'gray' },
];
const STATUS_META = Object.fromEntries(STATUSES.map((s) => [s.value, s]));
const INVESTOR_TYPES = [
  { value: 'individual', label: 'Individual' },
  { value: 'family_office', label: 'Family office' },
  { value: 'company', label: 'Company' },
  { value: 'institution', label: 'Institution' },
  { value: 'other', label: 'Other' },
];
const TYPE_LABEL = Object.fromEntries(INVESTOR_TYPES.map((t) => [t.value, t.label]));
const multiple = (v) => (v != null ? `${v}x` : '-');
const FUND_FIELDS = ['name', 'code', 'vintage_year', 'status', 'target_size', 'management_fee_pct', 'carry_pct', 'hurdle_pct', 'description', 'notes'];
const FUND_NUMS = ['vintage_year', 'target_size', 'management_fee_pct', 'carry_pct', 'hurdle_pct'];

function FundForm({ initial, onSubmit, onCancel, saving }) {
  const [v, setV] = useState(() => Object.fromEntries(FUND_FIELDS.map((k) => [k, initial?.[k] ?? (k === 'status' ? 'raising' : '')])));
  const set = (k) => (val) => setV((c) => ({ ...c, [k]: val }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); const body = toBody(v, { numbers: FUND_NUMS }); body.name = v.name.trim(); onSubmit(body); }} className="space-y-4">
      <Section title="Fund">
        <Text label="Fund name" className="sm:col-span-2" value={v.name} onChange={set('name')} required maxLength={200} autoFocus />
        <Text label="Short code" value={v.code} onChange={set('code')} maxLength={40} placeholder="AGF-I" />
        <Num label="Vintage year" value={v.vintage_year} onChange={set('vintage_year')} min="1990" max="2100" step="1" />
        <Select label="Status" value={v.status} onChange={set('status')} options={STATUSES} required />
        <Num label="Target size" value={v.target_size} onChange={set('target_size')} />
      </Section>
      <Section title="Terms" hint="For reference: the yearly management fee is worked out on the committed amount.">
        <Num label="Management fee % a year" value={v.management_fee_pct} onChange={set('management_fee_pct')} max="100" />
        <Num label="Carry %" value={v.carry_pct} onChange={set('carry_pct')} max="100" />
        <Num label="Hurdle %" value={v.hurdle_pct} onChange={set('hurdle_pct')} max="100" />
        <Area label="Description" className="sm:col-span-2" rows={2} value={v.description} onChange={set('description')} maxLength={4000} />
        <Area label="Notes" className="sm:col-span-2" rows={2} value={v.notes} onChange={set('notes')} maxLength={4000} />
      </Section>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving...' : 'Save fund'}</button>
      </div>
    </form>
  );
}

function InvestorForm({ initial, onSubmit, onCancel, saving }) {
  const [v, setV] = useState(() => ({ name: initial?.name ?? '', investor_type: initial?.investor_type ?? 'individual', email: initial?.email ?? '', phone: initial?.phone ?? '', commitment: initial?.commitment ?? '', committed_on: initial?.committed_on ?? '', notes: initial?.notes ?? '' }));
  const set = (k) => (val) => setV((c) => ({ ...c, [k]: val }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); const body = toBody(v, { numbers: ['commitment'] }); body.name = v.name.trim(); onSubmit(body); }} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <Text label="Investor name" className="sm:col-span-2" value={v.name} onChange={set('name')} required maxLength={200} autoFocus />
        <Select label="Type" value={v.investor_type} onChange={set('investor_type')} options={INVESTOR_TYPES} required />
        <Num label="Amount committed" value={v.commitment} onChange={set('commitment')} required min="0.01" />
        <DateInput label="Committed on" value={v.committed_on} onChange={set('committed_on')} />
        <Text label="Email" value={v.email} onChange={set('email')} maxLength={200} />
        <Text label="Phone" value={v.phone} onChange={set('phone')} maxLength={40} />
        <Area label="Notes" className="sm:col-span-2" rows={2} value={v.notes} onChange={set('notes')} maxLength={4000} />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving || v.commitment === ''}>{saving ? 'Saving...' : 'Save investor'}</button>
      </div>
    </form>
  );
}

// A capital call (money in from the investors) or a distribution (money out to them), split across the investors automatically.
function MoneyForm({ kind, fund, onSubmit, onCancel, saving }) {
  const [v, setV] = useState({ date: today(), amount: '', notes: '' });
  const set = (k) => (val) => setV((c) => ({ ...c, [k]: val }));
  const call = kind === 'call';
  const limit = call ? fund.metrics.uncalled : fund.metrics.cash;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(toBody(v, { numbers: ['amount'] })); }} className="space-y-3">
      <p className="text-sm text-tertiary-600">
        {call
          ? <>Asks the investors of <b>{fund.name}</b> to pay in. Each one pays in proportion to what they still owe. Still uncalled: <Money v={limit} />.</>
          : <>Pays cash from <b>{fund.name}</b> to its investors, each in proportion to what they paid in. Cash in the fund: <Money v={limit} />.</>}
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <DateInput label="Date" value={v.date} onChange={set('date')} required />
        <Num label={call ? 'Amount to call' : 'Amount to distribute'} value={v.amount} onChange={set('amount')} required min="0.01" max={String(limit)} />
        <Area label="Notes" className="sm:col-span-2" rows={2} value={v.notes} onChange={set('notes')} maxLength={1000} />
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving || v.amount === ''}>{saving ? 'Saving...' : call ? 'Call capital' : 'Distribute'}</button>
      </div>
    </form>
  );
}

function FundDetail({ fund, canEdit, onAction, onUndo, onRemoveInvestor, onDelete }) {
  const m = fund.metrics;
  return (
    <div className="space-y-4" data-testid="fund-detail">
      <div className="flex flex-wrap items-center gap-2">
        <Pill tone={STATUS_META[fund.status]?.tone}>{STATUS_META[fund.status]?.label}</Pill>
        {canEdit && <button type="button" className="btn-primary inline-flex items-center gap-1.5 text-sm" onClick={() => onAction('call')} disabled={!fund.investors.length}><ArrowDownToLine className="h-4 w-4" />Call capital</button>}
        {canEdit && <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-sm" onClick={() => onAction('distribution')} disabled={!(m.cash > 0)}><ArrowUpFromLine className="h-4 w-4" />Distribute</button>}
        {canEdit && <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-sm" onClick={() => onAction('investor')}><UserPlus className="h-4 w-4" />Add investor</button>}
        {canEdit && <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-sm" onClick={() => onAction('edit')}><Pencil className="h-4 w-4" />Edit</button>}
        {canEdit && !fund.events.length && !fund.portfolio.length && <button type="button" className="btn-secondary inline-flex items-center gap-1.5 text-sm text-danger-700" onClick={onDelete}><Trash2 className="h-4 w-4" />Delete</button>}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Committed" value={<Money v={m.committed} />} hint={m.raised_pct != null ? `${m.raised_pct}% of the target` : undefined} />
        <Kpi label="Called" value={<Money v={m.called} />} hint={m.called_pct != null ? `${m.called_pct}% · uncalled ${Math.round(m.uncalled).toLocaleString('en-IN')}` : undefined} />
        <Kpi label="Invested" value={<Money v={m.invested} />} hint={<>now worth <Money v={m.current_value} /></>} />
        <Kpi label="Cash in the fund" value={<Money v={m.cash} />} />
        <Kpi label="Distributed" value={<Money v={m.distributed} />} />
        <Kpi label="NAV" value={<Money v={m.nav} />} hint="value held + cash" tone="ax-gold" />
        <Kpi label="TVPI" value={multiple(m.tvpi)} hint={`DPI ${multiple(m.dpi)} · RVPI ${multiple(m.rvpi)}`} />
        <Kpi label="Management fee a year" value={m.yearly_management_fee != null ? <Money v={m.yearly_management_fee} /> : '-'} hint={fund.management_fee_pct != null ? `${fund.management_fee_pct}% of committed` : 'no fee set'} />
      </div>
      <Section title="Terms">
        <Detail label="Code">{fund.code || '-'}</Detail>
        <Detail label="Vintage">{fund.vintage_year || '-'}</Detail>
        <Detail label="Target size">{fund.target_size != null ? <Money v={fund.target_size} /> : '-'}</Detail>
        <Detail label="Carry / hurdle">{[fund.carry_pct != null ? `${fund.carry_pct}% carry` : null, fund.hurdle_pct != null ? `${fund.hurdle_pct}% hurdle` : null].filter(Boolean).join(' · ') || '-'}</Detail>
      </Section>
      {fund.description && <p className="whitespace-pre-wrap text-sm text-tertiary-700">{fund.description}</p>}

      <section className="space-y-2">
        <h4 className="font-heading text-sm font-semibold text-tertiary-800">Investors</h4>
        {fund.investors.length === 0 ? <Empty>No investor yet. Add the investors and what each one commits.</Empty> : (
          <div className="overflow-x-auto rounded-xl border bg-white">
            <table className="w-full min-w-[48rem] text-sm">
              <thead className="bg-primary-50/60 text-left text-xs text-tertiary-500">
                <tr><th className="px-3 py-2 font-medium">Investor</th><th className="px-3 py-2 text-right font-medium">Committed</th><th className="px-3 py-2 text-right font-medium">Share</th><th className="px-3 py-2 text-right font-medium">Paid in</th><th className="px-3 py-2 text-right font-medium">Still owes</th><th className="px-3 py-2 text-right font-medium">Received back</th><th className="px-3 py-2 text-right font-medium">Value now</th><th className="px-3 py-2 text-right font-medium">TVPI</th>{canEdit && <th className="px-3 py-2" />}</tr>
              </thead>
              <tbody>
                {fund.investors.map((i) => (
                  <tr key={i.id} className="border-t" data-testid="fund-investor">
                    <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{i.name}</span><span className="block text-xs text-tertiary-500">{TYPE_LABEL[i.investor_type] || i.investor_type}{i.committed_on ? ` · since ${dateLabel(i.committed_on)}` : ''}</span></td>
                    <td className="px-3 py-2 text-right"><Money v={i.commitment} /></td>
                    <td className="px-3 py-2 text-right">{pctLabel(i.share_pct)}</td>
                    <td className="px-3 py-2 text-right"><Money v={i.called} /></td>
                    <td className="px-3 py-2 text-right"><Money v={i.uncalled} /></td>
                    <td className="px-3 py-2 text-right"><Money v={i.distributed} /></td>
                    <td className="px-3 py-2 text-right"><Money v={i.nav} /></td>
                    <td className="px-3 py-2 text-right tabular-nums">{multiple(i.tvpi)}</td>
                    {canEdit && (
                      <td className="whitespace-nowrap px-3 py-2 text-right">
                        <button type="button" title="Edit" className="rounded p-1 text-tertiary-500 hover:bg-primary-50" onClick={() => onAction('investor', i)}><Pencil className="h-4 w-4" /></button>
                        {!(i.called > 0) && !(i.distributed > 0) && <button type="button" title="Remove" className="rounded p-1 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => onRemoveInvestor(i)}><Trash2 className="h-4 w-4" /></button>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h4 className="font-heading text-sm font-semibold text-tertiary-800">Companies this fund invested in</h4>
        {fund.portfolio.length === 0 ? <Empty>Nothing invested yet. On Portfolio companies, use Fund this company and pick this fund.</Empty> : (
          <ul className="divide-y rounded-xl border bg-white text-sm">
            {fund.portfolio.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" data-testid="fund-holding">
                <div><p className="font-medium text-tertiary-900">{p.investee?.name || p.name}</p><p className="text-xs text-tertiary-500">{dateLabel(p.investment_date)} · stake {pctLabel(p.equity_pct)}</p></div>
                <div className="text-right text-xs"><p><Money v={p.amount} /> invested · now <Money v={p.current_value} /></p><p className="text-tertiary-500">returned <Money v={p.amount_received} /> · <Money v={p.gain_loss} signed /></p></div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="space-y-2">
        <h4 className="font-heading text-sm font-semibold text-tertiary-800">Capital calls and distributions</h4>
        {fund.events.length === 0 ? <Empty>No capital called yet.</Empty> : (
          <ul className="divide-y rounded-xl border bg-white text-sm">
            {fund.events.map((e) => (
              <li key={e.event_id} className="px-3 py-2" data-testid="fund-event">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Pill tone={e.kind === 'call' ? 'blue' : 'green'}>{e.kind === 'call' ? 'Capital call' : 'Distribution'}</Pill>
                    <span className="text-tertiary-700">{dateLabel(e.date)}</span>
                    {e.notes && <span className="text-xs text-tertiary-500">· {e.notes}</span>}
                  </div>
                  <div className="flex items-center gap-2"><Money v={e.amount} className="font-semibold" />{canEdit && <button type="button" title="Undo" className="rounded p-1 text-tertiary-400 hover:bg-danger-50 hover:text-danger-600" onClick={() => onUndo(e)}><Undo2 className="h-4 w-4" /></button>}</div>
                </div>
                <p className="mt-0.5 text-xs text-tertiary-500">{e.parts.map((p) => `${p.investor} ${Math.round(p.amount).toLocaleString('en-IN')}`).join(' · ')}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/** Investments > Funds: the funds Acconcy manages for its investors (VC funds), their investors, capital calls, distributions and returns. */
export default function AcconcyFundsTab({ me }) {
  const { pushError, pushSuccess } = useAlerts();
  const [res, setRes] = useState({ rows: [], totals: null });
  const [fetching, setFetching] = useState(true);
  const [drawer, setDrawer] = useState(null); // { mode: 'create' | 'view' | 'edit' | 'investor' | 'call' | 'distribution', fund?, investor? }
  const [saving, setSaving] = useState(false);
  const canEdit = axCan(me, 'investments');

  const load = useCallback(async () => {
    setFetching(true);
    try { const r = await acconcyApi.funds(); setRes({ rows: r.data, totals: r.totals }); } catch (e) { pushError(acconcyError(e, 'Could not load the funds'), 'Load failed'); } finally { setFetching(false); }
  }, [pushError]);
  useEffect(() => { load(); }, [load]);

  const fund = drawer?.fund;
  async function run(fn, done) {
    setSaving(true);
    try { const out = await fn(); setDrawer({ mode: 'view', fund: out }); load(); pushSuccess(done); } catch (e) { pushError(acconcyError(e, 'Could not save'), 'Could not save'); } finally { setSaving(false); }
  }
  const withR = (call) => withReason((reason) => call(reason ? { reason } : {}));
  const saveFund = (body) => run(() => withR((r) => (drawer.mode === 'create' ? acconcyApi.createFund({ ...body, ...r }) : acconcyApi.updateFund(fund.id, { ...body, ...r }))), 'Fund saved');
  const saveInvestor = (body) => run(() => withR((r) => (drawer.investor ? acconcyApi.updateFundInvestor(fund.id, drawer.investor.id, { ...body, ...r }) : acconcyApi.addFundInvestor(fund.id, { ...body, ...r }))), 'Investor saved');
  const saveMoney = (body) => run(() => withR((r) => (drawer.mode === 'call' ? acconcyApi.fundCall(fund.id, { ...body, ...r }) : acconcyApi.fundDistribution(fund.id, { ...body, ...r }))), drawer?.mode === 'call' ? 'Capital called' : 'Distribution recorded');
  async function open(f) {
    try { setDrawer({ mode: 'view', fund: await acconcyApi.fund(f.id) }); } catch (e) { pushError(acconcyError(e, 'Could not open the fund'), 'Load failed'); }
  }
  async function undo(e) {
    if (!await confirmAction(`Undo this ${e.kind === 'call' ? 'capital call' : 'distribution'} of ${Math.round(e.amount).toLocaleString('en-IN')}?`)) return;
    try { const out = await withReason((reason) => acconcyApi.undoFundEvent(fund.id, e.event_id, reason)); setDrawer({ mode: 'view', fund: out }); load(); } catch (err) { pushError(acconcyError(err, 'Could not undo'), 'Not undone'); }
  }
  async function removeInvestor(i) {
    if (!await confirmAction(`Remove ${i.name} from ${fund.name}?`)) return;
    try { const out = await acconcyApi.removeFundInvestor(fund.id, i.id); setDrawer({ mode: 'view', fund: out }); load(); } catch (err) { pushError(acconcyError(err, 'Could not remove'), 'Not removed'); }
  }
  async function removeFund() {
    if (!await confirmAction(`Delete ${fund.name}?`)) return;
    try { await withReason((reason) => acconcyApi.deleteFund(fund.id, reason)); setDrawer(null); load(); } catch (err) { pushError(acconcyError(err, 'Could not delete'), 'Delete failed'); }
  }

  const t = res.totals;
  const back = () => setDrawer({ mode: 'view', fund });
  const title = { create: 'New fund', edit: `Edit ${fund?.name}`, investor: drawer?.investor ? `Edit ${drawer.investor.name}` : 'Add investor', call: 'Call capital', distribution: 'Distribute to investors' }[drawer?.mode] || fund?.name || '';
  return (
    <div className="space-y-4" data-testid="funds-tab">
      {t && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <Kpi label="Funds" value={t.funds} hint={`${t.investors} investor${t.investors === 1 ? '' : 's'}`} />
          <Kpi label="Committed" value={<Money v={t.committed} />} hint={<>uncalled <Money v={t.uncalled} /></>} />
          <Kpi label="Called" value={<Money v={t.called} />} />
          <Kpi label="Invested" value={<Money v={t.invested} />} hint={<>now worth <Money v={t.current_value} /></>} />
          <Kpi label="Distributed" value={<Money v={t.distributed} />} hint={<>cash held <Money v={t.cash} /></>} />
          <Kpi label="NAV · TVPI" value={<Money v={t.nav} />} hint={`TVPI ${multiple(t.tvpi)}`} tone="ax-gold" />
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-tertiary-600">Funds Acconcy manages for its investors. Money from a fund goes into a company through Portfolio companies &gt; Fund this company.</p>
        {canEdit && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setDrawer({ mode: 'create' })}><Plus className="h-4 w-4" />New fund</button>}
      </div>

      {fetching && !res.rows.length ? <Empty>Loading...</Empty> : res.rows.length === 0 ? <Empty>No fund yet. Use New fund to set one up.</Empty> : (
        <div className="overflow-x-auto rounded-xl border bg-white">
          <table className="w-full min-w-[60rem] text-sm">
            <thead className="bg-primary-50/60 text-left text-xs text-tertiary-500">
              <tr><th className="px-3 py-2 font-medium">Fund</th><th className="px-3 py-2 font-medium">Status</th><th className="px-3 py-2 text-right font-medium">Committed</th><th className="px-3 py-2 text-right font-medium">Called</th><th className="px-3 py-2 text-right font-medium">Invested</th><th className="px-3 py-2 text-right font-medium">Cash</th><th className="px-3 py-2 text-right font-medium">Distributed</th><th className="px-3 py-2 text-right font-medium">NAV</th><th className="px-3 py-2 text-right font-medium">TVPI</th></tr>
            </thead>
            <tbody>
              {res.rows.map((f) => (
                <tr key={f.id} className="cursor-pointer border-t hover:bg-primary-50/40" data-testid="fund-row" onClick={() => open(f)}>
                  <td className="px-3 py-2"><span className="font-medium text-tertiary-900">{f.name}</span><span className="block text-xs text-tertiary-500">{[f.code, f.vintage_year, `${f.investors_count} investor${f.investors_count === 1 ? '' : 's'}`, `${f.companies_count} compan${f.companies_count === 1 ? 'y' : 'ies'}`].filter(Boolean).join(' · ')}</span></td>
                  <td className="px-3 py-2"><Pill tone={STATUS_META[f.status]?.tone}>{STATUS_META[f.status]?.label}</Pill></td>
                  <td className="px-3 py-2 text-right"><Money v={f.metrics.committed} /></td>
                  <td className="px-3 py-2 text-right"><Money v={f.metrics.called} /><span className="block text-[11px] text-tertiary-400">{f.metrics.called_pct != null ? `${f.metrics.called_pct}%` : ''}</span></td>
                  <td className="px-3 py-2 text-right"><Money v={f.metrics.invested} /></td>
                  <td className="px-3 py-2 text-right"><Money v={f.metrics.cash} /></td>
                  <td className="px-3 py-2 text-right"><Money v={f.metrics.distributed} /></td>
                  <td className="px-3 py-2 text-right"><Money v={f.metrics.nav} /></td>
                  <td className="px-3 py-2 text-right tabular-nums">{multiple(f.metrics.tvpi)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Drawer open={Boolean(drawer)} onClose={() => !saving && setDrawer(null)} size="lg" tone={drawer?.mode === 'create' ? 'create' : drawer?.mode === 'view' ? 'info' : 'edit'} title={title}>
        {drawer?.mode === 'create' && <FundForm onSubmit={saveFund} onCancel={() => setDrawer(null)} saving={saving} />}
        {drawer?.mode === 'edit' && <FundForm initial={fund} onSubmit={saveFund} onCancel={back} saving={saving} />}
        {drawer?.mode === 'investor' && <InvestorForm initial={drawer.investor} onSubmit={saveInvestor} onCancel={back} saving={saving} />}
        {(drawer?.mode === 'call' || drawer?.mode === 'distribution') && <MoneyForm kind={drawer.mode} fund={fund} onSubmit={saveMoney} onCancel={back} saving={saving} />}
        {drawer?.mode === 'view' && fund && (
          <FundDetail
            fund={fund}
            canEdit={canEdit}
            onAction={(mode, investor) => setDrawer({ mode, fund, investor })}
            onUndo={undo}
            onRemoveInvestor={removeInvestor}
            onDelete={removeFund}
          />
        )}
      </Drawer>
    </div>
  );
}
