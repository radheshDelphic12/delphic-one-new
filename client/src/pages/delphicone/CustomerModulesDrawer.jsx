import { Fragment, useCallback, useEffect, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { confirmAction } from '../../lib/confirmAction.js';
import Drawer from '../../components/ui/Drawer.jsx';
import Pill from '../../components/ui/Pill.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { inputCls, labelCls, th, td, rupees, useSave } from './ui.jsx';

// Delphic One > Customers > Modules & orders: for a customer with a workspace, the users' slots and the modules each holds (days left),
// placing an order (priced from the price book in force, GST from the settings), recording its payment, and allocating module days to a
// slot directly (a trial extension or a complimentary month, with a reason). Uses the Platform endpoints, so platform admins only.

const get = (path) => apiClient.get(`/platform${path}`).then((r) => r.data.data);
const slotName = (s) => (s.is_admin ? 'Admin' : s.email || s.label || 'Unassigned');

export default function CustomerModulesDrawer({ customer, onClose }) {
  const open = Boolean(customer);
  const id = customer?.saas_customer_id;
  const save = useSave();
  const [detail, setDetail] = useState(null);
  const [orders, setOrders] = useState(null);
  const [mods, setMods] = useState(null);
  const [lines, setLines] = useState([{ slot_id: '', code: '', days: '' }]);
  const [quote, setQuote] = useState(null);
  const [alloc, setAlloc] = useState({ slot_id: '', code: '', days: '30', reason: '' });
  const [allocErr, setAllocErr] = useState({}); // inline messages of the Allocate form
  const [slot, setSlot] = useState({ email: '', label: '' });
  const [pay, setPay] = useState({});
  const load = useCallback(() => {
    if (!id) return;
    get(`/customers/${id}`).then(setDetail, () => setDetail(false));
    get(`/orders?customer_id=${id}`).then(setOrders, () => setOrders(false));
  }, [id]);
  useEffect(() => {
    if (!open) return;
    setDetail(null); setOrders(null); setQuote(null); setLines([{ slot_id: '', code: '', days: '' }]); setAlloc({ slot_id: '', code: '', days: '30', reason: '' }); setAllocErr({});
    load();
    get('/modules').then(setMods, () => setMods(false));
  }, [open, load]);
  const modules = (mods?.modules || []).filter((m) => m.active && !m.coming_soon);
  const body = () => ({ lines: lines.filter((l) => l.slot_id).map((l) => ({ slot_id: l.slot_id, ...(l.code && !slots.find((s) => s.id === l.slot_id)?.is_admin ? { code: l.code } : {}), ...(l.days ? { days: Number(l.days) } : {}) })) });
  const setLine = (i, k, v) => { setQuote(null); setLines((cur) => cur.map((l, j) => (j === i ? { ...l, [k]: v } : l))); };
  const price = async (e) => { e.preventDefault(); const r = await save(() => apiClient.post(`/platform/customers/${id}/quote`, body()), null, 'Could not price the order'); if (r) setQuote(r.data.data); };
  const placeOrder = async () => { const r = await save(() => apiClient.post(`/platform/customers/${id}/orders`, body()), 'Order placed', 'Could not place the order'); if (r) { setQuote(null); setLines([{ slot_id: '', code: '', days: '' }]); load(); } };
  const record = async (o) => {
    const amount = Number(pay[o.id] || o.total);
    if (!await confirmAction(`Record a payment of ${rupees(amount)} against ${o.order_no}? When the order is fully paid its module days are allocated and the GST invoice is raised.`)) return;
    const r = await save(() => apiClient.post(`/platform/orders/${o.id}/payments`, { amount, method: 'bank_transfer', idempotency_key: `dox-${o.id}-${Date.now()}` }), 'Payment recorded', 'Could not record the payment');
    if (r) { setPay((x) => ({ ...x, [o.id]: '' })); load(); }
  };
  const allocate = async (e) => {
    e.preventDefault();
    // checked here (not by the browser's "Please select an item in the list" bubble) so the message sits under the field
    const errs = {};
    if (!alloc.slot_id) errs.slot_id = 'Choose the user slot to give days to.';
    if (!alloc.code) errs.code = 'Choose a module.';
    if (!Number.isInteger(Number(alloc.days)) || Number(alloc.days) === 0) errs.days = 'Enter a whole number of days (negative takes days back).';
    setAllocErr(errs);
    if (Object.keys(errs).length) return;
    const days = Number(alloc.days);
    if (!await confirmAction(`${days >= 0 ? 'Give' : 'Take back'} ${Math.abs(days)} days of ${alloc.code} ${days >= 0 ? 'to' : 'from'} this user without an order?`)) return;
    const r = await save(() => apiClient.post(`/platform/slots/${alloc.slot_id}/credits`, { code: alloc.code, days, reason: alloc.reason.trim() || 'allocated from Delphic One' }), 'Module days allocated', 'Could not allocate');
    if (r) { setAlloc({ slot_id: '', code: '', days: '30', reason: '' }); load(); }
  };
  const addSlot = async (e) => {
    e.preventDefault();
    const r = await save(() => apiClient.post(`/platform/customers/${id}/slots`, { ...(slot.email.trim() ? { email: slot.email.trim() } : {}), ...(slot.label.trim() ? { label: slot.label.trim() } : {}) }), 'User slot added', 'Could not add the slot');
    if (r) { setSlot({ email: '', label: '' }); load(); }
  };
  const slots = detail?.slots || [];
  return (
    <Drawer open={open} onClose={onClose} size="xl" title={customer ? `Modules & orders - ${customer.name}` : ''}>
      {!open ? null : !id ? <p className="text-sm text-tertiary-600">Create the customer&apos;s workspace first; modules are allocated to the users of that workspace.</p>
        : detail === null || mods === null ? <Skeleton className="h-40" />
        : detail === false || mods === false ? <p className="text-sm text-danger-700">Only platform administrators can place orders and allocate modules.</p> : (
        <div className="space-y-5 text-sm" data-testid="dox-modules">
          <section>
            <h3 className="mb-1 font-semibold text-tertiary-900">Users and their modules</h3>
            <div className="overflow-x-auto rounded-xl border border-tertiary-100">
              <table className="min-w-full"><thead><tr><th className={th}>User slot</th><th className={th}>Status</th><th className={th}>Modules (days left)</th></tr></thead>
                <tbody>{slots.map((s) => (
                  <tr key={s.id} className="border-t border-tertiary-100" data-testid="dox-slot-row">
                    <td className={td}>{slotName(s)}{s.label && !s.is_admin && s.email ? <span className="block text-xs text-tertiary-500">{s.label}</span> : null}</td>
                    <td className={td}><Pill tone={s.status === 'active' ? 'green' : 'gray'}>{s.status}</Pill></td>
                    <td className={td}>{s.is_admin ? (
                      // the admin slot: every module while the admin fee's days last (same rule as the workspace's menu)
                      s.access?.all
                        ? <span className={`inline-block rounded-full px-2 py-0.5 text-xs ${s.access.days_left > 7 ? 'bg-success-50 text-success-700' : 'bg-amber-50 text-amber-800'}`} data-testid="dox-admin-all">All modules · {s.access.days_left}d left</span>
                        : <span className="text-xs text-tertiary-400">no days - order the admin fee to open every module</span>
                    ) : (
                      <>{(s.credits || []).filter((c) => c.days_left !== 0).map((c) => <span key={c.module_code} className={`mr-1.5 inline-block rounded-full px-2 py-0.5 text-xs ${c.days_left > 7 ? 'bg-success-50 text-success-700' : 'bg-amber-50 text-amber-800'}`}>{c.module_code} {c.days_left}d</span>)}{!(s.credits || []).some((c) => c.days_left) && <span className="text-xs text-tertiary-400">no module days</span>}</>
                    )}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
            <form onSubmit={addSlot} className="mt-2 flex flex-wrap items-end gap-2">
              <label className={labelCls}>New user email (optional)<input type="email" className={inputCls} value={slot.email} onChange={(e) => setSlot((x) => ({ ...x, email: e.target.value }))} placeholder="assign later" /></label>
              <label className={labelCls}>Label<input className={inputCls} maxLength={80} value={slot.label} onChange={(e) => setSlot((x) => ({ ...x, label: e.target.value }))} placeholder="e.g. Accounts" /></label>
              <button type="submit" className="btn-secondary text-xs">Add user slot</button>
            </form>
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-tertiary-900">Place an order</h3>
            <p className="mb-2 text-xs text-tertiary-500">One line per user slot and module. An Admin slot pays only the admin fee and gets every module, so pick no module for it. Modules a module needs are added for you.</p>
            <form onSubmit={price} className="space-y-2">
              {lines.map((l, i) => (
                <div key={i} className="flex flex-wrap items-end gap-2" data-testid="dox-order-line">
                  <label className={labelCls}>User slot<select required className={inputCls} value={l.slot_id} onChange={(e) => setLine(i, 'slot_id', e.target.value)}><option value="">Choose</option>{slots.map((s) => <option key={s.id} value={s.id}>{slotName(s)}</option>)}</select></label>
                  <label className={labelCls}>Module<select className={inputCls} disabled={Boolean(slots.find((s) => s.id === l.slot_id)?.is_admin)} value={slots.find((s) => s.id === l.slot_id)?.is_admin ? '' : l.code} onChange={(e) => setLine(i, 'code', e.target.value)}><option value="">{slots.find((s) => s.id === l.slot_id)?.is_admin ? 'All modules (admin fee)' : 'None (Basic View only)'}</option>{modules.map((m) => <option key={m.code} value={m.code}>{m.code} {m.name}</option>)}</select></label>
                  <label className={labelCls}>Days<input type="number" min="1" max="3650" className={`${inputCls} w-24`} placeholder="default" value={l.days} onChange={(e) => setLine(i, 'days', e.target.value)} /></label>
                  {lines.length > 1 && <button type="button" className="text-xs text-danger-600" onClick={() => { setQuote(null); setLines((cur) => cur.filter((_, j) => j !== i)); }}>Remove</button>}
                </div>
              ))}
              <div className="flex gap-2">
                <button type="button" className="btn-ghost text-xs" onClick={() => setLines((cur) => [...cur, { slot_id: '', code: '', days: '' }])}>+ Another line</button>
                <button type="submit" className="btn-secondary text-xs">Price it</button>
              </div>
            </form>
            {quote && (
              <div className="mt-2 rounded-xl border border-primary-200 bg-primary-50/40 p-3" data-testid="dox-order-quote">
                <table className="min-w-full"><tbody>{quote.lines.map((l, i) => <tr key={i}><td className="py-0.5">{slotName(slots.find((s) => s.id === l.slot_id) || {})}</td><td>{l.module_code}{l.is_prerequisite ? ' (needed)' : ''}</td><td>{l.days} days</td><td className="text-right">{rupees(l.line_amount)}</td></tr>)}</tbody></table>
                <p className="mt-1 text-right">Subtotal {rupees(quote.subtotal)} + GST {quote.gst_rate}% {rupees(quote.gst_amount)} = <b>{rupees(quote.total)}</b></p>
                <div className="mt-2 text-right"><button type="button" className="btn-primary" onClick={placeOrder} data-testid="dox-place-order">Place order</button></div>
              </div>
            )}
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-tertiary-900">Orders</h3>
            {!orders ? <p className="text-xs text-tertiary-500">{orders === false ? 'The orders could not be loaded.' : 'Loading...'}</p> : orders.length === 0 ? <p className="text-xs text-tertiary-500">No orders yet.</p> : (
              <table className="min-w-full"><tbody>{orders.map((o) => (
                <Fragment key={o.id}>
                  <tr className="border-t border-tertiary-100">
                    <td className={td}>{o.order_no}<span className="block text-xs text-tertiary-500">{String(o.created_at).slice(0, 10)}</span></td>
                    <td className={td}>{rupees(o.total)}<span className="block text-xs text-tertiary-500">paid {rupees(o.payments.reduce((a, p) => a + p.amount, 0))}</span></td>
                    <td className={td}><Pill tone={o.status === 'paid' ? 'green' : o.status === 'cancelled' ? 'gray' : 'amber'}>{o.status}</Pill>{o.dox_invoice_id && <span className="ml-1 text-xs text-tertiary-500">invoiced</span>}</td>
                    <td className={td}>{o.status === 'pending' && (
                      <span className="flex flex-wrap items-center gap-1.5">
                        <input type="number" min="1" className="w-28 rounded-lg border border-tertiary-200 px-2 py-1 text-xs" aria-label={`Amount for ${o.order_no}`} placeholder={String(o.total)} value={pay[o.id] || ''} onChange={(e) => setPay((x) => ({ ...x, [o.id]: e.target.value }))} />
                        <button type="button" className="btn-primary px-2 py-1 text-xs" onClick={() => record(o)}>Record payment</button>
                        <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={async () => { if (await confirmAction(`Cancel ${o.order_no}?`) && await save(() => apiClient.post(`/platform/orders/${o.id}/cancel`), 'Order cancelled', 'Could not cancel')) load(); }}>Cancel</button>
                      </span>
                    )}</td>
                  </tr>
                </Fragment>
              ))}</tbody></table>
            )}
          </section>

          <section>
            <h3 className="mb-1 font-semibold text-tertiary-900">Allocate module days without an order</h3>
            <p className="mb-2 text-xs text-tertiary-500">For a trial extension or a complimentary period. Negative days take days back. Written to the credit ledger with the reason.</p>
            <form onSubmit={allocate} noValidate className="flex flex-wrap items-start gap-2" data-testid="dox-allocate">
              <label className={labelCls}>User slot<select aria-invalid={Boolean(allocErr.slot_id)} className={`${inputCls} ${allocErr.slot_id ? 'border-danger-400' : ''}`} value={alloc.slot_id} onChange={(e) => { setAlloc((a) => ({ ...a, slot_id: e.target.value })); setAllocErr((x) => ({ ...x, slot_id: undefined })); }}><option value="">Choose</option>{slots.map((s) => <option key={s.id} value={s.id}>{slotName(s)}</option>)}</select>{allocErr.slot_id && <span className="mt-1 block text-xs font-normal text-danger-600" role="alert">{allocErr.slot_id}</span>}</label>
              <label className={labelCls}>Module<select aria-invalid={Boolean(allocErr.code)} className={`${inputCls} ${allocErr.code ? 'border-danger-400' : ''}`} value={alloc.code} onChange={(e) => { setAlloc((a) => ({ ...a, code: e.target.value })); setAllocErr((x) => ({ ...x, code: undefined })); }}><option value="">Choose</option>{modules.map((m) => <option key={m.code} value={m.code}>{m.code} {m.name}</option>)}</select>{allocErr.code && <span className="mt-1 block text-xs font-normal text-danger-600" role="alert">{allocErr.code}</span>}</label>
              <label className={labelCls}>Days<input type="number" min="-3650" max="3650" aria-invalid={Boolean(allocErr.days)} className={`${inputCls} w-24 ${allocErr.days ? 'border-danger-400' : ''}`} value={alloc.days} onChange={(e) => { setAlloc((a) => ({ ...a, days: e.target.value })); setAllocErr((x) => ({ ...x, days: undefined })); }} />{allocErr.days && <span className="mt-1 block text-xs font-normal text-danger-600" role="alert">{allocErr.days}</span>}</label>
              <label className={labelCls}>Reason<input maxLength={120} className={inputCls} value={alloc.reason} onChange={(e) => setAlloc((a) => ({ ...a, reason: e.target.value }))} placeholder="e.g. trial extension" /></label>
              <button type="submit" className="btn-secondary mt-5 text-xs">Allocate</button>
            </form>
          </section>
        </div>
      )}
    </Drawer>
  );
}
