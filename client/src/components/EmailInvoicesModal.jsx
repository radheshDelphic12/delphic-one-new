import EmailComposeModal from './EmailComposeModal.jsx';

const FORMATS = [['separate', 'Separate PDFs', 'one file for each invoice'], ['single', 'One combined PDF', 'all invoices in one file']];
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
const money = (n, currency) => `${currency} ${Number(n || 0).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Several invoices of one customer in one email. `base` is '/billing' (Finance > Invoicing) or '/group-cash' (Book Keeping); open while
 * `ids` holds the chosen invoices. The server refuses invoices of different customers and says so in the popup.
 */
export default function EmailInvoicesModal({ ids, base, onClose, onSent }) {
  const list = ids || [];
  return (
    <EmailComposeModal
      open={list.length > 0}
      onClose={onClose}
      title={`Email ${list.length} invoice${list.length === 1 ? '' : 's'}`}
      previewUrl={`${base}/invoices-email?ids=${list.join(',')}`}
      sendUrl={`${base}/invoices-email`}
      initialExtra={{ format: 'separate' }}
      renderTop={(d) => (
        <div className="rounded-lg border border-tertiary-100 bg-tertiary-50/60 px-3 py-2 text-xs text-tertiary-700">
          <p className="font-semibold text-tertiary-900">{d.customer?.name || 'Invoices'}</p>
          <ul className="mt-0.5">{d.invoices.map((i) => <li key={i.id}>{i.number || 'Invoice'} · {money(i.amount, i.currency)}{i.due_date ? ` · due ${i.due_date}` : ''}</li>)}</ul>
        </div>
      )}
      blockers={(d, extra) => (d.bytes[extra.format || 'separate'] > d.max_bytes ? [`The files are ${mb(d.bytes[extra.format || 'separate'])} together; one email takes ${mb(d.max_bytes)}. Send fewer invoices, or try the other attachment choice.`] : [])}
      renderOptions={(d, extra, setExtra) => (
        <>
          <fieldset className="rounded-lg border border-tertiary-100 px-3 py-2" data-testid="attach-format">
            <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-tertiary-500">Attach as</legend>
            {FORMATS.map(([key, title, hint]) => (
              <label key={key} className="flex cursor-pointer items-center gap-2 py-0.5 text-tertiary-800">
                <input type="radio" name="invoice-attach-format" checked={(extra.format || 'separate') === key} onChange={() => setExtra({ ...extra, format: key })} />
                {title} <span className="text-xs text-tertiary-400">{hint}</span>
              </label>
            ))}
          </fieldset>
          {d.mark_sent_offered && (
            <label className="flex items-center gap-2 text-tertiary-700"><input type="checkbox" checked={Boolean(extra.mark_sent)} onChange={(e) => setExtra({ ...extra, mark_sent: e.target.checked })} />Also mark the draft invoices as sent</label>
          )}
        </>
      )}
      extraPayload={(extra) => ({ ids: list, format: extra.format || 'separate', ...(extra.mark_sent !== undefined ? { mark_sent: extra.mark_sent } : {}) })}
      attachment={(d, extra) => (extra.format === 'single'
        ? { url: `${base}/invoices/pdf`, body: { ids: list }, name: 'invoices.pdf' }
        : d.invoices.map((i) => ({ url: `${base}/invoices/${i.id}/pdf`, name: i.pdf_name })))}
      onSent={onSent}
    />
  );
}
