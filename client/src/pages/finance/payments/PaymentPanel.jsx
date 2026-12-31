import { Check, Circle, X } from 'lucide-react';
import Drawer from '../../../components/ui/Drawer.jsx';
import Pill from '../../../components/ui/Pill.jsx';
import { money, shortDay, STATUS, OPEN } from './format.js';

/** The road of one payment, step by step, from what has actually happened to it. */
function stepsOf(r) {
  const level = r.approvals.filter((a) => a.stage !== 'final');
  const final = r.approvals.filter((a) => a.stage === 'final');
  const by = (list) => list.map((a) => `${a.decision === 'approve' ? 'Approved' : 'Rejected'} by ${a.user_name || 'an approver'}, ${shortDay(a.at)}${a.comment ? ` - ${a.comment}` : ''}`);
  const passed = (...s) => s.includes(r.status);
  const steps = [
    { label: 'Queued', done: true, lines: [`${r.created_by_name || 'An admin'}${r.created_at ? `, ${shortDay(r.created_at)}` : ''}`] },
    { label: `Approval (${r.approvals_given} of ${r.approvals_required})`, done: passed('pending_final', 'approved', 'exported', 'paid'), now: r.status === 'pending_approval', lines: by(level) },
  ];
  if (final.length || r.status === 'pending_final') steps.push({ label: 'Management approval', done: passed('approved', 'exported', 'paid'), now: r.status === 'pending_final', lines: by(final) });
  steps.push(
    { label: 'Sent to bank', done: Boolean(r.batch_ref) || r.status === 'paid', now: r.status === 'approved', lines: r.batch_ref ? [`Bank file ${r.batch_ref}`] : [] },
    { label: 'Paid', done: r.status === 'paid', now: r.status === 'exported', lines: r.status === 'paid' ? [`${r.paid_on ? shortDay(r.paid_on) : ''}, UTR ${r.utr}`] : [] },
  );
  return steps;
}

export default function PaymentPanel({ request: r, userId, adminActions, onClose, onApprove, onReject, onPaid, onCancel, onDue }) {
  const closed = ['rejected', 'cancelled'].includes(r.status);
  const facts = [
    ['Type', `${r.kind_label}${r.period_label ? `, ${r.period_label}` : ''}`],
    ['For', r.narration],
    ['Bank', r.payee_bank_name],
    ['Account', r.payee_account_number],
    ['IFSC', r.payee_ifsc],
  ].filter(([, v]) => v);
  return (
    <Drawer
      open
      size="lg"
      title={r.payee_name}
      onClose={onClose}
      footer={(
        <div className="flex flex-wrap justify-end gap-2">
          {r.can_decide && <><button type="button" className="btn-ghost" onClick={() => onReject(r)}>Reject</button><button type="button" className="btn-primary" data-testid="pq-approve" onClick={() => onApprove(r)}>Approve</button></>}
          {adminActions && OPEN.includes(r.status) && <button type="button" className="btn-ghost" onClick={() => onCancel(r)}>Cancel payment</button>}
          {adminActions && ['approved', 'exported'].includes(r.status) && <button type="button" className="btn-primary" data-testid="pq-paid" onClick={() => onPaid(r)}>Mark paid</button>}
        </div>
      )}
    >
      <div className="space-y-5">
        <div className="rounded-2xl border border-tertiary-100 bg-tertiary-50/60 p-4">
          <p className="font-heading text-2xl font-semibold tabular-nums text-tertiary-900">{money(r.amount, r.currency)}</p>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-tertiary-500">
            <Pill tone={STATUS[r.status]?.[0]}>{STATUS[r.status]?.[1] || r.status}</Pill>
            {r.due_date && <span>Due {shortDay(r.due_date)}</span>}
            {r.due_state && <span className={r.due_state === 'overdue' ? 'font-medium text-danger-600' : 'font-medium text-warning-700'}>{r.due_state === 'overdue' ? 'Overdue' : 'Due today'}</span>}
          </p>
          {adminActions && OPEN.includes(r.status) && (
            <label className="mt-3 flex items-center gap-2 text-xs text-tertiary-600">Change due date
              <input type="date" className="rounded-lg border px-2 py-1 text-xs" defaultValue={r.due_date || ''} onBlur={(e) => onDue(r, e.target.value)} />
            </label>
          )}
        </div>
        {r.bank_missing && OPEN.includes(r.status) && <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">Bank account or IFSC is missing, so this cannot go in a bank file.</p>}
        <dl className="grid grid-cols-[5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {facts.map(([k, v]) => <div key={k} className="contents"><dt className="text-xs text-tertiary-500">{k}</dt><dd className="break-words text-tertiary-900">{v}</dd></div>)}
        </dl>
        <ol className="space-y-3" aria-label="Progress">
          {stepsOf(r).map((s) => (
            <li key={s.label} className="flex gap-3">
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${s.done ? 'bg-emerald-100 text-emerald-700' : s.now && !closed ? 'bg-amber-100 text-amber-700' : 'bg-tertiary-100 text-tertiary-400'}`}>
                {s.done ? <Check className="h-3 w-3" aria-hidden="true" /> : <Circle className="h-2 w-2" aria-hidden="true" />}
              </span>
              <span className="min-w-0 text-sm">
                <span className={s.done || s.now ? 'font-medium text-tertiary-900' : 'text-tertiary-400'}>{s.label}</span>
                {s.lines.map((l) => <span key={l} className="block text-xs text-tertiary-500">{l}</span>)}
              </span>
            </li>
          ))}
          {closed && (
            <li className="flex gap-3">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-700"><X className="h-3 w-3" aria-hidden="true" /></span>
              <span className="text-sm"><span className="font-medium text-tertiary-900">{STATUS[r.status][1]}</span>{r.closed_reason && <span className="block text-xs text-tertiary-500">{r.closed_reason}</span>}</span>
            </li>
          )}
        </ol>
        {r.created_by === userId && ['pending_approval', 'pending_final'].includes(r.status) && <p className="text-xs text-tertiary-500">You queued this payment, so someone else has to approve it.</p>}
      </div>
    </Drawer>
  );
}
