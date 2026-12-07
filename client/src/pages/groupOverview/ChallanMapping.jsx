import { useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';

// The "what this challan pays" part of the challan form. GST: sales invoices minus vendor invoices = the amount to deposit. TDS: the TDS of the
// ticked vendor invoices, or of the ticked salaries. Ticking sets the challan amount; it can still be typed over.

const money = (n) => `${Number(n) < 0 ? '-' : ''}₹${Math.abs(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const refOf = (r) => `${r.source}:${r.id}`;

const GROUPS = {
  gst: [{ side: 'output', title: 'Sales invoices (GST collected)' }, { side: 'input', title: 'Vendor invoices (GST paid to vendors)' }],
  tds_vendor: [{ side: 'withheld', title: 'Vendor invoices (TDS withheld)' }],
  tds_salary: [{ side: 'withheld', title: 'Salaries (TDS withheld)' }],
};
export const canMap = (kind) => Boolean(GROUPS[kind]);

export default function ChallanMapping({ kind, orgId, month, year, covers, challanId, value, onChange }) {
  const [items, setItems] = useState(null);

  useEffect(() => {
    if (!canMap(kind) || !(Number(year) >= 2000)) return undefined;
    let stale = false;
    setItems(null);
    apiClient.get('/group-tax/challan-candidates', { params: { kind, period_month: month, period_year: year, covers_months: covers, ...(orgId ? { org_id: orgId } : {}), ...(challanId ? { challan_id: challanId } : {}) } })
      .then(({ data }) => {
        if (stale) return;
        setItems(data.data.items);
        const shown = new Set(data.data.items.filter((r) => !r.taken_by).map(refOf));
        if (value.some((ref) => !shown.has(ref))) onChange(value.filter((ref) => shown.has(ref)), null);
      })
      .catch(() => { if (!stale) setItems([]); });
    return () => { stale = true; };
  }, [kind, orgId, month, year, covers, challanId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!canMap(kind)) return null;
  const picked = new Set(value);
  const sum = (side, set) => round2((items || []).filter((r) => r.side === side && set.has(refOf(r))).reduce((s, r) => s + r.amount, 0));
  const netOf = (set) => round2(sum('output', set) - sum('input', set) + sum('withheld', set));
  const apply = (set) => onChange([...set], netOf(set));
  const toggle = (refs, on) => {
    const next = new Set(picked);
    for (const ref of refs) if (on) next.add(ref); else next.delete(ref);
    apply(next);
  };

  return (
    <fieldset className="min-w-0 space-y-2 rounded-xl border border-tertiary-100 p-3" data-testid="challan-mapping">
      <legend className="px-1 text-xs font-semibold text-tertiary-700">What this challan pays</legend>
      {items === null && <p className="text-xs text-tertiary-500">Loading…</p>}
      {items?.length === 0 && <p className="text-xs text-tertiary-500">Nothing with {kind === 'gst' ? 'GST' : 'TDS'} in the chosen period{orgId ? ' for this company' : ''}.</p>}
      {items?.length > 0 && GROUPS[kind].map((g) => {
        const rows = items.filter((r) => r.side === g.side);
        const free = rows.filter((r) => !r.taken_by).map(refOf);
        const all = free.length > 0 && free.every((ref) => picked.has(ref));
        return (
          <div key={g.side}>
            <label className="flex items-center gap-2 text-xs font-medium text-tertiary-600">
              <input type="checkbox" checked={all} disabled={!free.length} aria-label={`Select all: ${g.title}`} onChange={(e) => toggle(free, e.target.checked)} />
              {g.title} ({rows.length})
            </label>
            {rows.length > 0 && (
              <ul className="mt-1 max-h-44 divide-y divide-tertiary-100 overflow-y-auto rounded-lg border border-tertiary-100">
                {rows.map((r) => (
                  <li key={refOf(r)}>
                    <label className={`flex items-start gap-2 px-2 py-1.5 text-sm ${r.taken_by ? 'text-tertiary-400' : 'cursor-pointer hover:bg-tertiary-50'}`}>
                      <input type="checkbox" className="mt-1" disabled={Boolean(r.taken_by)} checked={picked.has(refOf(r))} onChange={(e) => toggle([refOf(r)], e.target.checked)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{r.party}{r.number ? ` · ${r.number}` : ''}</span>
                        <span className="block text-[11px] text-tertiary-500">{r.company} · {r.date || r.period}{r.taken_by ? ` · already on challan ${r.taken_by}` : ''}</span>
                      </span>
                      <span className="whitespace-nowrap tabular-nums">{money(r.amount)}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {picked.size > 0 && items && (
        <p className="rounded-lg bg-tertiary-50 px-2 py-1.5 text-xs text-tertiary-700" data-testid="challan-mapped-total">
          {kind === 'gst' ? <>Sales GST {money(sum('output', picked))} − vendor GST {money(sum('input', picked))} = <b>{money(netOf(picked))}</b> to deposit</> : <>TDS of the ticked entries: <b>{money(netOf(picked))}</b></>}
          {netOf(picked) <= 0 && <span className="mt-0.5 block text-warning-800">Vendor GST covers the sales GST, so nothing is left to pay on these.</span>}
        </p>
      )}
    </fieldset>
  );
}
