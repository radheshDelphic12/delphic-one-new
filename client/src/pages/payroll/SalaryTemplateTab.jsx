import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Save, Trash2 } from 'lucide-react';
import apiClient from '../../lib/apiClient.js';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Skeleton from '../../components/ui/Skeleton.jsx';

const inputCls = 'mt-1 block w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm';
const labelCls = 'block text-xs font-medium text-tertiary-600';
const num = (v) => (v === '' || v == null ? 0 : Number(v));
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function Switch({ checked, onChange, label, hint, testid }) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-tertiary-200 px-3 py-2.5">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-tertiary-300 text-primary-600" data-testid={testid} />
      <span>
        <span className="block text-sm font-medium text-tertiary-900">{label}</span>
        {hint && <span className="block text-xs text-tertiary-500">{hint}</span>}
      </span>
    </label>
  );
}

function Rate({ label, value, onChange, disabled, suffix = '%', testid, step = '0.01' }) {
  return (
    <label className={labelCls}>
      {label}
      <div className="relative">
        <input type="number" min="0" step={step} className={`${inputCls} pr-8 tabular-nums`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} data-testid={testid} />
        <span className="pointer-events-none absolute right-3 top-1/2 mt-0.5 -translate-y-1/2 text-xs text-tertiary-400">{suffix}</span>
      </div>
    </label>
  );
}

/**
 * Payroll > Salary template (admin): how a monthly CTC is split into components (a percent of CTC each), and the Provident Fund and ESIC rules payroll
 * follows. A company's salary structures are filled from this; saving it never rewrites an employee's saved salary or a processed payslip.
 */
export default function SalaryTemplateTab({ onSaved }) {
  const { pushError, pushSuccess } = useAlerts();
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [sample, setSample] = useState('100000');

  const load = useCallback(() => apiClient.get('/payroll/salary-template').then(({ data }) => setForm(data.data)).catch((err) => pushError(apiErrorMessage(err, 'Could not load the salary template'), 'Load failed')), [pushError]);
  useEffect(() => { load(); }, [load]);

  const total = useMemo(() => round2((form?.components || []).reduce((s, c) => s + num(c.percent), 0)), [form]);
  if (!form) return <Skeleton className="h-64" />;

  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const setComp = (i, patch) => setForm((f) => ({ ...f, components: f.components.map((c, j) => (j === i ? { ...c, ...patch } : c)) }));
  const ok = Math.abs(total - 100) < 0.005 && form.components.every((c) => String(c.name).trim());
  const monthly = num(sample);
  const preview = () => {
    let used = 0;
    return form.components.map((c, i) => {
      const amount = i === form.components.length - 1 ? round2(monthly - used) : round2((monthly * num(c.percent)) / 100);
      used = round2(used + amount);
      return amount;
    });
  };
  const amounts = preview();
  const basicAmount = (() => { const i = form.components.findIndex((c) => /^basic(\s*(pay|salary))?$/i.test(String(c.name).trim())); return i >= 0 ? amounts[i] : monthly; })();
  const esiApplies = form.esi_enabled && monthly > 0 && monthly <= num(form.esi_gross_ceiling);

  const save = async () => {
    setSaving(true);
    try {
      const body = {
        components: form.components.map((c) => ({ name: String(c.name).trim(), percent: num(c.percent) })),
        pf_enabled: form.pf_enabled, pf_for_all: form.pf_for_all, pf_employee_rate: num(form.pf_employee_rate), pf_employer_rate: num(form.pf_employer_rate), pf_wage_ceiling: num(form.pf_wage_ceiling),
        esi_enabled: form.esi_enabled, esi_employee_rate: num(form.esi_employee_rate), esi_employer_rate: num(form.esi_employer_rate), esi_gross_ceiling: num(form.esi_gross_ceiling),
      };
      const { data } = await apiClient.put('/payroll/salary-template', body);
      setForm(data.data);
      pushSuccess('Salary template saved');
      if (onSaved) onSaved(data.data);
    } catch (err) {
      pushError(apiErrorMessage(err, 'Could not save the salary template'), 'Save failed');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-4" data-testid="salary-template">
      <section className="space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4">
        <div>
          <h3 className="font-heading text-base font-semibold text-tertiary-900">Salary components</h3>
          <p className="text-xs text-tertiary-500">Each component is a percent of the monthly CTC; together they must make 100%. When you add a salary structure, it is filled from these.{form.is_default ? ' This is the default split: save it to make it the company\'s own.' : ''}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead><tr className="text-left text-xs text-tertiary-500"><th className="py-1 pr-3 font-medium">Component</th><th className="px-3 py-1 text-right font-medium">Percent of CTC</th><th className="px-3 py-1 text-right font-medium">On a CTC of</th><th /></tr></thead>
            <tbody className="divide-y divide-tertiary-100">
              {form.components.map((c, i) => (
                <tr key={i} data-testid="template-component">
                  <td className="py-1.5 pr-3"><input className={`${inputCls} mt-0 max-w-xs`} value={c.name} maxLength={60} onChange={(e) => setComp(i, { name: e.target.value })} aria-label="Component name" /></td>
                  <td className="px-3 py-1.5 text-right"><input type="number" min="0" max="100" step="0.01" className={`${inputCls} mt-0 ml-auto w-28 text-right tabular-nums`} value={c.percent} onChange={(e) => setComp(i, { percent: e.target.value })} aria-label={`${c.name} percent`} /></td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-tertiary-700">{inr(amounts[i])}</td>
                  <td className="py-1.5 text-right"><button type="button" className="btn-ghost p-1.5 text-danger-600" aria-label={`Remove ${c.name}`} disabled={form.components.length <= 1} onClick={() => setForm((f) => ({ ...f, components: f.components.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-tertiary-200 font-medium">
                <td className="py-2 pr-3">Total</td>
                <td className={`px-3 py-2 text-right tabular-nums ${Math.abs(total - 100) < 0.005 ? 'text-success-700' : 'text-danger-700'}`} data-testid="template-total">{total}%</td>
                <td className="px-3 py-2 text-right tabular-nums">{inr(monthly)}</td><td />
              </tr>
            </tfoot>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <button type="button" className="btn-ghost inline-flex items-center gap-1 text-xs" onClick={() => setForm((f) => ({ ...f, components: [...f.components, { name: '', percent: 0 }] }))} data-testid="template-add"><Plus className="h-4 w-4" /> Add component</button>
          <label className={`${labelCls} w-44`}>Try with a monthly CTC of<input type="number" min="0" className={`${inputCls} tabular-nums`} value={sample} onChange={(e) => setSample(e.target.value)} /></label>
          {Math.abs(total - 100) >= 0.005 && <p className="pb-2 text-xs text-danger-700">The percentages add up to {total}%; they must add up to 100%.</p>}
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4" data-testid="template-pf">
        <div>
          <h3 className="font-heading text-base font-semibold text-tertiary-900">Provident Fund (PF)</h3>
          <p className="text-xs text-tertiary-500">When on, PF is taken from net pay by the rates below (on the earned Basic, up to the wage ceiling) and the PF tab shows the month-wise register. When off, no PF is taken and the PF tab is hidden.</p>
        </div>
        <Switch checked={form.pf_enabled} onChange={set('pf_enabled')} label="Enable Provident Fund" hint="Off: payroll takes no PF, whatever an employee chose before." testid="template-pf-enabled" />
        <div className={`grid gap-3 sm:grid-cols-2 lg:grid-cols-4 ${form.pf_enabled ? '' : 'opacity-50'}`}>
          <Rate label="Employee contribution (of Basic)" value={form.pf_employee_rate} onChange={set('pf_employee_rate')} disabled={!form.pf_enabled} testid="template-pf-employee" />
          <Rate label="Employer contribution (of Basic)" value={form.pf_employer_rate} onChange={set('pf_employer_rate')} disabled={!form.pf_enabled} testid="template-pf-employer" />
          <Rate label="PF wage ceiling (monthly)" value={form.pf_wage_ceiling} onChange={set('pf_wage_ceiling')} disabled={!form.pf_enabled} suffix="₹" step="1" testid="template-pf-ceiling" />
          <div className="flex items-end"><Switch checked={form.pf_for_all} onChange={set('pf_for_all')} label="For every employee" hint="Off: only employees enrolled on their salary structure." testid="template-pf-all" /></div>
        </div>
        {form.pf_enabled && <p className="text-xs text-tertiary-500">On a CTC of {inr(monthly)} (Basic {inr(basicAmount)}): employee {inr(Math.round(Math.min(basicAmount, num(form.pf_wage_ceiling) || basicAmount) * num(form.pf_employee_rate) / 100))}, employer {inr(Math.round(Math.min(basicAmount, num(form.pf_wage_ceiling) || basicAmount) * num(form.pf_employer_rate) / 100))} a month.</p>}
      </section>

      <section className="space-y-3 rounded-2xl border border-tertiary-100 bg-white p-4" data-testid="template-esi">
        <div>
          <h3 className="font-heading text-base font-semibold text-tertiary-900">ESIC (Employee State Insurance)</h3>
          <p className="text-xs text-tertiary-500">When on, an employee whose monthly gross is within the ceiling has ESIC taken from net pay (the employee rate) and the company pays its own share (the employer rate), both on the earned Basic. An ESIC tab then shows the month-wise register and its challans.</p>
        </div>
        <Switch checked={form.esi_enabled} onChange={set('esi_enabled')} label="Enable ESIC" hint="Off: no ESIC is taken and the ESIC tab is hidden." testid="template-esi-enabled" />
        <div className={`grid gap-3 sm:grid-cols-3 ${form.esi_enabled ? '' : 'opacity-50'}`}>
          <Rate label="Employee contribution (of Basic)" value={form.esi_employee_rate} onChange={set('esi_employee_rate')} disabled={!form.esi_enabled} testid="template-esi-employee" />
          <Rate label="Employer contribution (of Basic)" value={form.esi_employer_rate} onChange={set('esi_employer_rate')} disabled={!form.esi_enabled} testid="template-esi-employer" />
          <Rate label="Applies while the monthly gross is up to" value={form.esi_gross_ceiling} onChange={set('esi_gross_ceiling')} disabled={!form.esi_enabled} suffix="₹" step="1" testid="template-esi-ceiling" />
        </div>
        {form.esi_enabled && <p className="text-xs text-tertiary-500">{esiApplies ? `On a CTC of ${inr(monthly)} (Basic ${inr(basicAmount)}): employee ${inr(Math.ceil(basicAmount * num(form.esi_employee_rate) / 100))}, employer ${inr(Math.ceil(basicAmount * num(form.esi_employer_rate) / 100))} a month.` : `A CTC of ${inr(monthly)} is above the ceiling, so no ESIC applies to it.`}</p>}
      </section>

      <div className="flex justify-end">
        <button type="button" className="btn-primary inline-flex items-center gap-1.5" onClick={save} disabled={saving || !ok} data-testid="template-save"><Save className="h-4 w-4" /> {saving ? 'Saving…' : 'Save salary template'}</button>
      </div>
    </div>
  );
}
