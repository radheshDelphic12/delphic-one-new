import { useCallback, useEffect, useRef, useState } from 'react';
import apiClient from '../../lib/apiClient.js';
import { apiErrorMessage } from '../../lib/alerts/apiErrorMessage.js';
import Modal from '../ui/Modal.jsx';
import { useAlerts } from '../../lib/alerts/alertContext.jsx';

const MODES = [['neft', 'NEFT'], ['rtgs', 'RTGS'], ['imps', 'IMPS'], ['upi', 'UPI'], ['cheque', 'Cheque'], ['cash', 'Cash'], ['swift', 'SWIFT'], ['other', 'Other']];
const inputCls = 'mt-1 w-full rounded-xl border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100';
const labelCls = 'block text-xs font-medium text-tertiary-600';
const today = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v === '' || v === undefined || v === null ? 0 : Number(v) || 0);
const fmt = (n, cur) => `${cur ? `${cur} ` : ''}${Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const PAYMENT_CANCELLED = 'payment_cancelled';
export const isPaymentCancelled = (err) => err?.message === PAYMENT_CANCELLED;

/**
 * The one payment popup (Paras): how much (full or part, the rest stays pending), the rate typed at payment time for a foreign currency,
 * bank charges and other deductions with a note, and "track in a wallet?" Yes / No (default No) with the wallet.
 *
 * config = { title, direction ('in' | 'out'), currency, amount (pending, or the fixed amount), fixedAmount (no part payment), party,
 *             cap (the most that may be entered, default amount), initialAmount, initial (field values to prefill: an edit), note, submitLabel }
 */
// The wallet last used for a company's payments (the popup that follows a saved rent / EMI / salary ...), so the next one is one click.
const lastWalletKey = (orgId) => `payment.lastWallet.${orgId || 'active'}`;
const readLastWallet = (orgId) => { try { return window.localStorage.getItem(lastWalletKey(orgId)) || ''; } catch { return ''; } };
const rememberWallet = (orgId, id) => { try { window.localStorage.setItem(lastWalletKey(orgId), id); } catch { /* private window: nothing to remember */ } };

// The addresses last used for a party, so the confirmation email to the same vendor / client / person is one click next time.
const noticeKey = (party) => `payment.noticeTo.${String(party || '').toLowerCase().trim()}`;
const readNoticeTo = (party) => { try { return party ? window.localStorage.getItem(noticeKey(party)) || '' : ''; } catch { return ''; } };
const rememberNoticeTo = (party, text) => { try { if (party) window.localStorage.setItem(noticeKey(party), text); } catch { /* nothing to remember */ } };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const emailsOf = (text) => String(text || '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);

function PaymentDialog({ config, onSubmit, onCancel }) {
  const { pushInfo, pushError } = useAlerts();
  const open = Boolean(config);
  const currency = config?.currency || 'INR';
  const foreign = currency !== 'INR';
  const [v, setV] = useState({});
  const [wallets, setWallets] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!config) return;
    setError('');
    setV({ amount: config.initialAmount !== undefined ? String(config.initialAmount) : config.amount ? String(config.amount) : '', date: today(), exchange_rate: '', bank_charges: '', other_deductions: '', deduction_notes: '', notes: '', track: Boolean(config.defaultTrack), wallet_id: '', mode: 'neft', ...(config.initial || {}) });
    setSaving(false);
    setV((c) => ({ ...c, notify: false, notice_to: readNoticeTo(config.party) || (Array.isArray(config.noticeTo) ? config.noticeTo.join(', ') : config.noticeTo || ''), notice_message: '' }));
    // The wallets belong to the company the popup is opened in. This popup is mounted once for the whole app, so a list kept from
    // an earlier opening (another company, before a switch) must never be reused: load it again on every opening.
    setWallets(null);
    if (foreign) {
      apiClient.get('/billing/exchange-rates').then((r) => {
        const row = (r.data.data || []).find((x) => x.currency === currency);
        const rate = row?.rate_to_inr ?? row?.rate;
        if (rate) setV((c) => ({ ...c, exchange_rate: c.exchange_rate || String(rate) }));
      }).catch(() => {});
    }
  }, [config]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open || !v.track || wallets !== null) return undefined;
    let current = true; // a slow answer for an earlier opening must not overwrite this one
    // the company the payment belongs to (a group admin paying another company's EMI), else the active company
    apiClient.get('/payments/track/wallets', { params: config?.orgId ? { org_id: config.orgId } : {} }).then((r) => {
      if (!current) return;
      const list = r.data.data || [];
      setWallets(list);
      // A popup that starts on "Yes": pick the wallet used last time (or the company's only one); a company with no wallet falls back to "No".
      if (config?.defaultTrack) {
        setV((c) => {
          if (!c.track || c.wallet_id) return c;
          if (!list.length) return { ...c, track: false };
          const own = list.filter((w) => w.own !== false);
          const pick = list.find((w) => w.id === readLastWallet(config?.orgId)) || (own.length === 1 ? own[0] : null);
          return pick ? { ...c, wallet_id: pick.id } : c;
        });
      }
    }).catch(() => { if (current) setWallets([]); });
    return () => { current = false; };
  }, [open, v.track, wallets, config?.orgId, config?.defaultTrack]);  

  const set = (k) => (e) => setV((c) => ({ ...c, [k]: e.target.value }));
  const amount = config?.fixedAmount ? num(config.amount) : num(v.amount);
  const charges = num(v.bank_charges) + num(v.other_deductions);
  const net = amount - charges;
  const inr = foreign ? amount * num(v.exchange_rate) : amount;
  const pending = config?.cap !== undefined ? config.cap : num(config?.amount);
  const problem = !amount || amount <= 0 ? 'Enter the amount.'
    : !config?.fixedAmount && amount > pending + 0.001 ? 'That is more than what is pending.'
    : foreign && !num(v.exchange_rate) ? 'Enter the exchange rate.'
    : charges > amount ? 'Charges and deductions cannot be more than the amount.'
    : v.track && !v.wallet_id ? 'Choose the wallet.'
    : v.notify && !emailsOf(v.notice_to).length ? 'Enter the email address to send the confirmation to.'
    : v.notify && (emailsOf(v.notice_to).some((e) => !EMAIL.test(e)) || emailsOf(v.notice_to).length > 5) ? 'Check the email addresses (at most 5, separated by commas).'
    : '';
  const canEmail = !config?.initial && !config?.noEmail; // an edit of a saved payment does not offer to mail it again

  async function submit() {
    setSaving(true);
    const body = {
      ...(config.fixedAmount ? {} : { amount: String(v.amount) }),
      date: v.date || undefined,
      ...(foreign ? { exchange_rate: String(v.exchange_rate) } : {}),
      ...(num(v.bank_charges) ? { bank_charges: String(v.bank_charges) } : {}),
      ...(num(v.other_deductions) ? { other_deductions: String(v.other_deductions), deduction_notes: v.deduction_notes || undefined } : {}),
      ...(v.notes ? { notes: v.notes } : {}),
      ...(v.track ? { wallet_payment: { wallet_id: v.wallet_id, mode: v.mode, ...(v.date ? { date: v.date } : {}) } } : {}),
    };
    setError('');
    try {
      await onSubmit(body);
      if (v.track && v.wallet_id) rememberWallet(config?.orgId, v.wallet_id);
    } catch (err) { setError(apiErrorMessage(err, 'Could not save the payment')); setSaving(false); return; }
    setSaving(false);
    if (canEmail && v.notify) await sendNotice();
  }

  // After the payment is saved: the optional confirmation email. A mail that cannot be queued never undoes the payment.
  async function sendNotice() {
    const to = emailsOf(v.notice_to);
    const named = config.noticeName || (config.direction === 'out' && config.party && !config.party.includes(' \u00b7 ') ? config.party : '');
    try {
      await apiClient.post('/payments/notice', {
        direction: config.direction === 'in' ? 'in' : 'out', currency, amount: String(config.fixedAmount ? config.amount : v.amount), date: v.date || undefined,
        ...(num(v.bank_charges) ? { bank_charges: String(v.bank_charges) } : {}),
        ...(num(v.other_deductions) ? { other_deductions: String(v.other_deductions), deduction_notes: v.deduction_notes || undefined } : {}),
        title: config.title || undefined, to_name: named || undefined, to, message: v.notice_message?.trim() || undefined, ...(config.orgId ? { org_id: config.orgId } : {}),
      });
      rememberNoticeTo(config.party, to.join(', '));
      pushInfo(`Confirmation email queued for ${to.join(', ')}`);
    } catch (err) { pushError(apiErrorMessage(err, 'The email could not be sent'), 'Payment saved, email not sent'); }
  }

  return (
    <Modal
      open={open}
      wide
      title={config?.title || 'Record payment'}
      onClose={saving ? () => {} : onCancel}
      layer="z-[60]"
      footer={(
        <>
          <button type="button" className="btn-secondary" disabled={saving} onClick={onCancel}>Cancel</button>
          <button type="button" className="btn-primary" disabled={saving || Boolean(problem)} title={problem} onClick={submit}>{saving ? 'Saving…' : config?.submitLabel || (config?.direction === 'in' ? 'Save payment received' : 'Save payment')}</button>
        </>
      )}
    >
      {config && (
        <div className="space-y-3">
          {config.party && <p className="text-xs text-tertiary-500">{config.party}</p>}
          {config.note && <p className="rounded-lg bg-warning-50 px-2.5 py-1.5 text-xs text-warning-700">{config.note}</p>}
          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>{config.direction === 'in' ? 'Amount received' : 'Amount paid'} ({currency}){config.fixedAmount
              ? <input className={`${inputCls} bg-tertiary-50`} readOnly value={fmt(config.amount)} />
              : <input inputMode="decimal" className={inputCls} value={v.amount || ''} onChange={set('amount')} />}
            </label>
            <label className={labelCls}>Date<input type="date" className={inputCls} value={v.date || ''} onChange={set('date')} /></label>
          </div>
          {!config.fixedAmount && config.cap === undefined && <p className="-mt-1 text-xs text-tertiary-500">Pending: {fmt(pending, currency)}. A part payment leaves the rest pending.</p>}

          {foreign && (
            <div className="grid grid-cols-2 gap-3">
              <label className={labelCls}>Exchange rate (INR per 1 {currency})<input inputMode="decimal" className={inputCls} value={v.exchange_rate || ''} onChange={set('exchange_rate')} placeholder="Rate on the day" /></label>
              <div className={labelCls}>Value in INR<p className="mt-1 rounded-xl bg-tertiary-50 px-3 py-2 text-sm font-semibold text-tertiary-900">{fmt(inr, 'INR')}</p></div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <label className={labelCls}>Bank charges ({currency})<input inputMode="decimal" className={inputCls} value={v.bank_charges || ''} onChange={set('bank_charges')} placeholder="0" /></label>
            <label className={labelCls}>Other deductions ({currency})<input inputMode="decimal" className={inputCls} value={v.other_deductions || ''} onChange={set('other_deductions')} placeholder="0" /></label>
          </div>
          {num(v.other_deductions) > 0 && (
            <label className={labelCls}>What was deducted (note)<input className={inputCls} value={v.deduction_notes || ''} onChange={set('deduction_notes')} maxLength={500} placeholder="e.g. TDS, short payment" /></label>
          )}
          {charges > 0 && <p className="text-xs text-tertiary-600">{config.direction === 'in' ? 'Net received' : 'Net paid'}: <span className="font-semibold">{fmt(net, currency)}</span></p>}
          <label className={labelCls}>Notes (optional)<input className={inputCls} value={v.notes || ''} onChange={set('notes')} maxLength={1000} /></label>

          <div className="rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3">
            <p className="text-xs font-medium text-tertiary-700">{config.direction === 'in' ? 'Track this money in a wallet?' : 'Take this payment out of a wallet?'}</p>
            <div className="mt-2 flex gap-4 text-sm">
              <label className="inline-flex items-center gap-1.5"><input type="radio" name="track" checked={!v.track} onChange={() => setV((c) => ({ ...c, track: false }))} />No</label>
              <label className="inline-flex items-center gap-1.5"><input type="radio" name="track" checked={Boolean(v.track)} onChange={() => setV((c) => ({ ...c, track: true }))} />Yes</label>
            </div>
            {!v.track && <p className="mt-1.5 text-xs text-tertiary-500">No: the payment is recorded, but no wallet is touched (for example, the money went to another account).</p>}
            {v.track && (wallets && !wallets.length ? (
              <p className="mt-2 rounded-lg bg-warning-50 p-2 text-xs">No wallet is set up for this company yet. The group admin adds one under Group Dashboard &gt; Book Keeping &gt; Setup (owner: this company), or picks a wallet of the group here.</p>
            ) : (
              <div className="mt-2 grid grid-cols-2 gap-3">
                <label className={labelCls}>Wallet
                  <select className={inputCls} value={v.wallet_id || ''} onChange={set('wallet_id')}>
                    <option value="">Choose a wallet…</option>
                    {(wallets || []).filter((w) => w.own !== false).map((w) => <option key={w.id} value={w.id}>{w.name}{w.bank_account_name ? ` · ${w.bank_account_name}` : ''} ({w.currency})</option>)}
                    {(wallets || []).some((w) => w.own === false) && (
                      <optgroup label="Other wallets of the group">
                        {wallets.filter((w) => w.own === false).map((w) => <option key={w.id} value={w.id}>{w.name} · {w.owner_name}{w.bank_account_name ? ` · ${w.bank_account_name}` : ''} ({w.currency})</option>)}
                      </optgroup>
                    )}
                  </select>
                </label>
                <label className={labelCls}>How was it paid
                  <select className={inputCls} value={v.mode} onChange={set('mode')}>{MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                </label>
                <p className="col-span-2 text-xs text-tertiary-500">The net amount {config.direction === 'in' ? 'is added to' : 'is taken from'} the wallet. An INR wallet takes a foreign payment at the rate above.</p>
              </div>
            ))}
          </div>
          {canEmail && (
            <div className="rounded-xl border border-tertiary-100 bg-tertiary-50/50 p-3" data-testid="payment-email">
              <p className="text-xs font-medium text-tertiary-700">{config.direction === 'in' ? 'Email a payment received confirmation?' : 'Email a payment made confirmation?'}</p>
              <div className="mt-2 flex gap-4 text-sm">
                <label className="inline-flex items-center gap-1.5"><input type="radio" name="notify" checked={!v.notify} onChange={() => setV((c) => ({ ...c, notify: false }))} />No</label>
                <label className="inline-flex items-center gap-1.5"><input type="radio" name="notify" checked={Boolean(v.notify)} onChange={() => setV((c) => ({ ...c, notify: true }))} />Yes</label>
              </div>
              {!v.notify && <p className="mt-1.5 text-xs text-tertiary-500">No: nothing is sent. Choose Yes to tell {config.direction === 'in' ? 'the payer' : 'the person or company paid'} by email.</p>}
              {v.notify && (
                <div className="mt-2 space-y-2">
                  <label className={labelCls}>Send to (email, separate several with commas)<input className={inputCls} type="text" inputMode="email" aria-label="Send the confirmation to" value={v.notice_to || ''} onChange={set('notice_to')} placeholder="name@company.com" /></label>
                  <label className={labelCls}>Message (optional)<input className={inputCls} value={v.notice_message || ''} maxLength={1000} onChange={set('notice_message')} /></label>
                  <p className="text-xs text-tertiary-500">The email states the amount, date and any charges or deductions, and you get a copy. The payment is saved even if the email cannot be sent.</p>
                </div>
              )}
            </div>
          )}
          {(error || problem) && <p className="text-xs text-danger-600">{error || problem}</p>}
        </div>
      )}
    </Modal>
  );
}

/**
 * const { pay, dialog } = usePaymentDialog();   ...   await pay({ title, direction, currency, amount, fixedAmount, party }, (body) => apiClient.post(url, body));
 * The popup stays open while the request runs and shows its error; pay() resolves with the request's result, or rejects with
 * PAYMENT_CANCELLED when the popup is closed (ignore that with isPaymentCancelled).
 */
export default function usePaymentDialog() {
  const [config, setConfig] = useState(null);
  const pending = useRef(null);
  const pay = useCallback((cfg, run) => new Promise((resolve, reject) => { pending.current = { resolve, reject, run }; setConfig(cfg); }), []);
  const dialog = (
    <PaymentDialog
      config={config}
      onSubmit={async (body) => { const p = pending.current; const result = await p.run(body); setConfig(null); p.resolve(result); }}
      onCancel={() => { const p = pending.current; setConfig(null); p?.reject(new Error(PAYMENT_CANCELLED)); }}
    />
  );
  return { pay, dialog };
}
