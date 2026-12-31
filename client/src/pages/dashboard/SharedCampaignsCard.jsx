import { useCallback, useEffect, useState } from 'react';
import { Megaphone } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Drawer from '../../components/ui/Drawer.jsx';
import DashCard, { DashCardHeader } from './DashCard.jsx';

const CHANNEL = { linkedin: 'LinkedIn', google_ads: 'Google Ads', meta_ads: 'Meta Ads', email: 'Email', event: 'Event', website: 'Website', referral: 'Referral', content: 'Content', other: 'Other' };
const STATUS = { planned: ['Planned', 'bg-sky-50 text-sky-800'], live: ['Live', 'bg-success-50 text-success-800'], paused: ['Paused', 'bg-amber-50 text-amber-800'], done: ['Done', 'bg-tertiary-100 text-tertiary-600'] };
const inr = (n) => (n == null ? '-' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`);
const lab = 'block text-xs font-medium text-tertiary-600';
const inp = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm disabled:bg-canvas-muted';

function Fact({ k, v }) { return <div><p className="text-[11px] uppercase tracking-wide text-tertiary-500">{k}</p><p className="text-sm font-medium tabular-nums text-tertiary-900">{v}</p></div>; }

function CampaignDrawer({ campaign, onClose, onChanged }) {
  const { pushError, pushSuccess } = useAlerts();
  const canEdit = campaign?.access_level === 'edit';
  const [v, setV] = useState({});
  const [spend, setSpend] = useState({ amount: '', note: '' });
  useEffect(() => { if (campaign) setV({ status: campaign.status, leads: campaign.leads, deals_won: campaign.deals_won, revenue: campaign.revenue, notes: campaign.notes || '' }); }, [campaign]);
  if (!campaign) return <Drawer open={false} onClose={onClose} title="" />;
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  async function save(e) {
    e.preventDefault();
    try { const { data } = await apiClient.patch(`/my-campaigns/${campaign.id}`, v); pushSuccess('Campaign updated'); onChanged(data.data); } catch (err) { pushError(apiErrorMessage(err, 'Could not save'), 'Not saved'); }
  }
  async function addSpend(e) {
    e.preventDefault();
    try { const { data } = await apiClient.post(`/my-campaigns/${campaign.id}/spends`, { amount: Number(spend.amount), note: spend.note }); setSpend({ amount: '', note: '' }); onChanged(data.data); } catch (err) { pushError(apiErrorMessage(err, 'Could not add'), 'Not added'); }
  }
  async function delSpend(s) {
    try { const { data } = await apiClient.delete(`/my-campaigns/${campaign.id}/spends/${s.id}`); onChanged(data.data); } catch (err) { pushError(apiErrorMessage(err, 'Could not remove'), 'Not removed'); }
  }
  return (
    <Drawer open title={campaign.name} onClose={onClose} size="lg" footer={canEdit ? <><button type="button" className="btn-secondary" onClick={onClose}>Close</button><button type="submit" form="shared-campaign-form" className="btn-primary" data-testid="shared-campaign-save">Save changes</button></> : undefined}>
      <div className="space-y-4">
        <p className="text-xs text-tertiary-600">{canEdit ? 'You can update the results, status and spend of this campaign.' : 'View only: this campaign was shared with you to follow.'}</p>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Fact k="Channel" v={CHANNEL[campaign.channel] || campaign.channel} />
          <Fact k="Dates" v={`${campaign.start_date || '…'} to ${campaign.end_date || '…'}`} />
          <Fact k="Budget" v={inr(campaign.budget)} />
          <Fact k="Spent" v={`${inr(campaign.spent)}${campaign.over_budget ? ' (over)' : ''}`} />
          <Fact k="Leads" v={`${campaign.leads}${campaign.target_leads ? ` / ${campaign.target_leads}` : ''}`} />
          <Fact k="Deals won" v={campaign.deals_won} />
          <Fact k="Revenue" v={inr(campaign.revenue)} />
          <Fact k="Cost per lead" v={inr(campaign.cost_per_lead)} />
        </div>
        <p className="text-xs text-tertiary-600">For: {campaign.all_companies ? 'all companies' : campaign.companies.map((c) => c.name).join(', ')}{campaign.owner_name ? ` · Owner: ${campaign.owner_name}` : ''}</p>
        {canEdit ? (
          <>
            <form id="shared-campaign-form" onSubmit={save} className="grid gap-3 sm:grid-cols-2">
              <label className={lab}>Status<select className={inp} value={v.status || ''} onChange={set('status')}>{Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></label>
              <label className={lab}>Leads so far<input type="number" min="0" className={inp} value={v.leads ?? ''} onChange={set('leads')} /></label>
              <label className={lab}>Deals won<input type="number" min="0" className={inp} value={v.deals_won ?? ''} onChange={set('deals_won')} /></label>
              <label className={lab}>Revenue from it (₹)<input type="number" min="0" className={inp} value={v.revenue ?? ''} onChange={set('revenue')} /></label>
              <label className={`${lab} sm:col-span-2`}>Notes<textarea rows={3} className={inp} value={v.notes} onChange={set('notes')} /></label>
            </form>
            <form onSubmit={addSpend} className="grid grid-cols-3 gap-2 border-t border-tertiary-100 pt-3">
              <label className={lab}>Spend (₹)<input type="number" min="0" className={inp} value={spend.amount} onChange={(e) => setSpend((x) => ({ ...x, amount: e.target.value }))} /></label>
              <label className={`${lab} col-span-2`}>Note<input className={inp} value={spend.note} onChange={(e) => setSpend((x) => ({ ...x, note: e.target.value }))} /></label>
              <button type="submit" className="btn-secondary col-span-3" disabled={!(Number(spend.amount) > 0)}>Add spend</button>
            </form>
          </>
        ) : campaign.notes ? <p className="whitespace-pre-wrap rounded-xl bg-canvas-muted p-3 text-sm text-tertiary-700">{campaign.notes}</p> : null}
        {campaign.spends.length > 0 && (
          <ul className="divide-y divide-tertiary-100 text-sm" aria-label="Spend log">
            {campaign.spends.map((s) => <li key={s.id} className="flex items-center justify-between py-1.5"><span>{s.spent_on} · {inr(s.amount)}{s.note ? <span className="text-tertiary-500"> · {s.note}</span> : null}</span>{canEdit && <button type="button" className="btn-ghost text-xs text-danger-600" onClick={() => delSpend(s)}>Remove</button>}</li>)}
          </ul>
        )}
      </div>
    </Drawer>
  );
}

/** Dashboard > Campaigns shared with me: the marketing campaigns the group admin shared with your email, view only or with edit access. */
export default function SharedCampaignsCard() {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);
  const load = useCallback(() => apiClient.get('/my-campaigns').then(({ data }) => setRows(data.data)).catch(() => setRows([])), []);
  useEffect(() => { load(); }, [load]);
  if (!rows || rows.length === 0) return null;
  return (
    <DashCard testId="shared-campaigns-card">
      <DashCardHeader tone="teal" icon={Megaphone} title="Campaigns shared with me" hint={`${rows.length} campaign${rows.length === 1 ? '' : 's'} · ${rows.filter((r) => r.access_level === 'edit').length} you can update`} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[36rem] text-sm">
          <thead className="border-b border-tertiary-100 text-[11px] uppercase tracking-wide text-tertiary-500"><tr><th className="px-4 py-2.5 text-left font-semibold sm:px-5">Campaign</th><th className="px-3 py-2.5 text-left font-semibold">Status</th><th className="px-3 py-2.5 text-right font-semibold">Spent / budget</th><th className="px-3 py-2.5 text-right font-semibold">Leads</th><th className="px-4 py-2.5 text-left font-semibold sm:px-5">Access</th></tr></thead>
          <tbody className="divide-y divide-tertiary-100">
            {rows.map((c) => (
              <tr key={c.id} className="cursor-pointer hover:bg-canvas-muted" onClick={() => setOpen(c.id)} data-testid="shared-campaign-row">
                <td className="px-4 py-2.5 sm:px-5"><span className="font-medium text-tertiary-900">{c.name}</span><span className="block text-xs text-tertiary-500">{CHANNEL[c.channel] || c.channel}</span></td>
                <td className="px-3 py-2.5"><span className={`rounded-full px-2 py-0.5 text-xs ${STATUS[c.status]?.[1] || ''}`}>{STATUS[c.status]?.[0] || c.status}</span></td>
                <td className="px-3 py-2.5 text-right tabular-nums">{inr(c.spent)}<span className="block text-[11px] text-tertiary-500">of {inr(c.budget)}</span></td>
                <td className="px-3 py-2.5 text-right tabular-nums">{c.leads}{c.target_leads ? <span className="text-tertiary-500"> / {c.target_leads}</span> : null}</td>
                <td className="px-4 py-2.5 text-xs sm:px-5">{c.access_level === 'edit' ? 'Can edit' : 'View only'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <CampaignDrawer campaign={rows.find((r) => r.id === open) || null} onClose={() => setOpen(null)} onChanged={(c) => setRows((all) => all.map((r) => (r.id === c.id ? c : r)))} />
    </DashCard>
  );
}
