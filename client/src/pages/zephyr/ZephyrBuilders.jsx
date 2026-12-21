import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { zephyrApi, zephyrError } from '../../lib/zephyr/api.js';
import { LISTING_LABEL, LISTING_TONE, LISTING_TYPES, DEAL_MODE_LABEL, PROPERTY_STATUS_META } from '../../lib/zephyr/propertyMeta.js';
import { rupees } from '../../lib/zephyr/projectMeta.js';
import DataTable from '../../components/ui/DataTable.jsx';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import { Section, inputCls, labelCls, toBody, Empty } from '../../components/zephyr/formKit.jsx';
import { PropertyForm } from './ZephyrPropertiesPage.jsx';

function BuilderForm({ saving, onSubmit, onCancel }) {
  const [v, setV] = useState({ name: '', company_name: '', contact_name: '', phone: '', email: '', city: '', notes: '' });
  const set = (key) => (e) => setV((cur) => ({ ...cur, [key]: e.target.value }));
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit({ ...toBody(v), kind: 'builder' }); }} className="space-y-4">
      <Section title="Builder / developer">
        <label className={`${labelCls} sm:col-span-2`}>Name<input className={inputCls} value={v.name} onChange={set('name')} required maxLength={200} autoFocus /></label>
        <label className={labelCls}>Company name<input className={inputCls} value={v.company_name} onChange={set('company_name')} maxLength={200} /></label>
        <label className={labelCls}>Contact person<input className={inputCls} value={v.contact_name} onChange={set('contact_name')} maxLength={200} /></label>
        <label className={labelCls}>Phone<input className={inputCls} value={v.phone} onChange={set('phone')} maxLength={40} /></label>
        <label className={labelCls}>Email<input type="email" className={inputCls} value={v.email} onChange={set('email')} maxLength={200} /></label>
        <label className={labelCls}>City<input className={inputCls} value={v.city} onChange={set('city')} maxLength={120} /></label>
        <label className={`${labelCls} sm:col-span-2`}>Notes<textarea className={inputCls} rows={2} value={v.notes} onChange={set('notes')} maxLength={4000} /></label>
      </Section>
      <p className="text-xs text-tertiary-500">GSTIN, PAN, documents and the full statement are on the builder&apos;s page under Client / Vendor.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save builder'}</button>
      </div>
    </form>
  );
}

const unitsText = (u) => (u?.total ? `${u.total} units · ${u.available || 0} available${u.sold ? ` · ${u.sold} sold` : ''}${u.rented ? ` · ${u.rented} rented` : ''}` : 'No units');

/** Properties > Builders: every builder with their projects on offer, the units still available, and what Zephyr closed and earned. */
export default function ZephyrBuilders({ canEdit, canFinance, onChanged }) {
  const navigate = useNavigate();
  const { pushError, pushSuccess } = useAlerts();
  const [summary, setSummary] = useState(null);
  const [rows, setRows] = useState([]);
  const [listing, setListing] = useState('');
  const [builder, setBuilder] = useState('');
  const [drawer, setDrawer] = useState(null); // 'project' | 'builder'
  const [saving, setSaving] = useState(false);
  const [fetching, setFetching] = useState(true);

  const load = useCallback(async () => {
    setFetching(true);
    try {
      const [s, list] = await Promise.all([
        zephyrApi.builderSummary(),
        zephyrApi.properties({ builders_only: 'yes', ...(listing ? { listing_type: listing } : {}), ...(builder ? { builder_party_id: builder } : {}) }),
      ]);
      setSummary(s);
      setRows(list);
    } catch (e) {
      pushError(zephyrError(e, 'Could not load builder projects'), 'Load failed');
    } finally {
      setFetching(false);
    }
  }, [listing, builder, pushError]);

  useEffect(() => {
    load();
  }, [load]);

  async function saveProject(values) {
    setSaving(true);
    try {
      const saved = await zephyrApi.createProperty(values);
      pushSuccess(`${saved.code} added`);
      setDrawer(null);
      onChanged?.();
      navigate(`/zephyr/properties/${saved.id}`);
    } catch (e) {
      pushError(zephyrError(e, 'Could not add the project'), 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  async function saveBuilder(values) {
    setSaving(true);
    try {
      await zephyrApi.createParty(values);
      pushSuccess('Builder added');
      setDrawer(null);
      load();
    } catch (e) {
      pushError(zephyrError(e, 'Could not add the builder'), 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  const builders = summary?.builders || [];
  const builderColumns = [
    { key: 'name', header: 'Builder', render: (r) => <span><span className="font-medium text-tertiary-900">{r.name}</span>{(r.company_name || r.city) && <span className="block text-xs text-tertiary-500">{[r.company_name, r.city].filter(Boolean).join(' · ')}</span>}</span> },
    { key: 'projects', header: 'Projects', render: (r) => <span className="tabular-nums">{r.projects}<span className="ml-1 text-xs text-tertiary-500">{[r.for_sale && `${r.for_sale} sale`, r.for_purchase && `${r.for_purchase} purchase`, r.for_rent && `${r.for_rent} rent`].filter(Boolean).join(' · ')}</span></span> },
    { key: 'units', header: 'Units', render: (r) => <span className="text-sm text-tertiary-700">{unitsText(r.units)}</span> },
    { key: 'deals', header: 'Deals closed', render: (r) => <span className="tabular-nums">{r.deals}</span> },
    { key: 'value', header: 'Deal value', render: (r) => <span className="tabular-nums">{rupees(r.deal_value)}</span> },
    ...(canFinance ? [{ key: 'earned', header: 'Zephyr earned', render: (r) => <span className="tabular-nums font-medium text-green-700">{rupees(r.earned)}</span> }] : []),
  ];
  const projectColumns = [
    { key: 'code', header: 'ID', render: (r) => <span className="text-sm font-medium tabular-nums text-tertiary-600">{r.code}</span> },
    { key: 'name', header: 'Project', render: (r) => <span><span className="font-medium text-tertiary-900">{r.name}</span><span className="block text-xs text-tertiary-500">{[r.city, r.state].filter(Boolean).join(', ')}</span></span> },
    { key: 'builder', header: 'Builder', render: (r) => r.builder?.name || <span className="text-tertiary-400">Not set</span> },
    { key: 'listing', header: 'Listing', render: (r) => <Pill tone={LISTING_TONE[r.listing_type]}>{LISTING_LABEL[r.listing_type]}</Pill> },
    { key: 'mode', header: 'Zephyr earns', render: (r) => (r.deal_mode === 'commission' ? `${DEAL_MODE_LABEL.commission} ${r.commission_pct ?? '—'}%` : DEAL_MODE_LABEL.own_inventory) },
    { key: 'units', header: 'Units', render: (r) => <span className="text-sm text-tertiary-700">{unitsText(r.units)}</span> },
    { key: 'status', header: 'Status', render: (r) => <Pill tone={PROPERTY_STATUS_META[r.status]?.tone}>{PROPERTY_STATUS_META[r.status]?.label}</Pill> },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className={labelCls}>Listing<select className={`${inputCls} min-w-40`} value={listing} onChange={(e) => setListing(e.target.value)}><option value="">All listings</option>{LISTING_TYPES.filter((t) => t.value !== 'own').map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}</select></label>
        <label className={labelCls}>Builder<select className={`${inputCls} min-w-48`} value={builder} onChange={(e) => setBuilder(e.target.value)}><option value="">All builders</option>{builders.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></label>
        {(listing || builder) && <button type="button" className="btn-secondary" onClick={() => { setListing(''); setBuilder(''); }}>Reset</button>}
        <div className="ml-auto flex gap-2">
          {canEdit && <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={() => setDrawer('builder')}><Plus className="h-4 w-4" />Add builder</button>}
          {canEdit && <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={() => setDrawer('project')}><Plus className="h-4 w-4" />Add builder project</button>}
        </div>
      </div>

      {summary && builders.length === 0 ? (
        <Empty>No builders yet. Add a builder, then add the projects Zephyr lists for sale, purchase or rent.</Empty>
      ) : (
        <DataTable columns={builderColumns} rows={builders} loading={fetching && !summary} emptyLabel="No builders" onRowClick={(r) => setBuilder(r.id)} maxHeight="40vh" />
      )}

      <h3 className="font-heading text-sm font-semibold text-tertiary-900">Projects {summary?.unassigned_projects ? <span className="font-normal text-tertiary-500">· {summary.unassigned_projects} without a builder</span> : null}</h3>
      <DataTable columns={projectColumns} rows={rows} loading={fetching && rows.length === 0} emptyLabel={listing || builder ? 'No projects match these filters' : 'No builder projects yet. Add the first one.'} onRowClick={(r) => navigate(`/zephyr/properties/${r.id}`)} maxHeight="50vh" />

      <Drawer open={drawer === 'project'} onClose={() => setDrawer(null)} size="xl" tone="create" title="Add builder project">
        {drawer === 'project' && <PropertyForm initial={{ listing_type: 'sale', deal_mode: 'commission', property_type: 'building' }} canFinance={canFinance} saving={saving} onSubmit={saveProject} onCancel={() => setDrawer(null)} />}
      </Drawer>
      <Drawer open={drawer === 'builder'} onClose={() => setDrawer(null)} size="lg" tone="create" title="Add builder">
        {drawer === 'builder' && <BuilderForm saving={saving} onSubmit={saveBuilder} onCancel={() => setDrawer(null)} />}
      </Drawer>
    </div>
  );
}
