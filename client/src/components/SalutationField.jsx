/**
 * "Start with a greeting" for every email written from a dialog (invoice, reminder, share profile, timesheet, letter, vendors, F&F).
 * Ticked by default with the standard greeting ("Dear Priya,"); untick to send the mail without one, or edit the text for this mail.
 * The server builds the standard greeting itself (for the chosen recipients), so an unchanged greeting is not sent.
 */
export function salutationPayload({ on, text, standard }) {
  if (!on) return { salutation: '' };
  const own = String(text || '').trim();
  return !own || own === String(standard || '').trim() ? {} : { salutation: own };
}

/** The greeting as it will read in the mail, for previews: null = no greeting line. */
export function salutationText({ on, text, standard }) {
  if (!on) return null;
  return String(text || '').trim() || standard || null;
}

/** Replaces (or removes) the first line of a mail text, as the server does. */
export function withSalutation(body, state) {
  if (!state || state.on === undefined) return body;
  const lines = String(body || '').split('\n');
  const greeting = salutationText(state);
  if (greeting) return [greeting, ...lines.slice(1)].join('\n');
  return lines.slice(lines[1] === '' ? 2 : 1).join('\n');
}

export default function SalutationField({ value, onChange, className = '' }) {
  const { on, text, standard } = value;
  return (
    <div className={`rounded-lg border border-tertiary-100 px-3 py-2.5 ${className}`}>
      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-tertiary-800">
        <input type="checkbox" checked={on} onChange={(e) => onChange({ ...value, on: e.target.checked })} data-testid="email-salutation-toggle" />
        Start with a greeting <span className="text-xs font-normal text-tertiary-400">(optional)</span>
      </label>
      {on ? (
        <input
          className="mt-2 w-full rounded-lg border border-tertiary-200 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100"
          value={text}
          maxLength={200}
          placeholder={standard || 'Dear Sir / Madam,'}
          onChange={(e) => onChange({ ...value, text: e.target.value })}
          aria-label="Greeting"
          data-testid="email-salutation"
        />
      ) : <p className="mt-1 text-[11px] text-tertiary-500">The email starts straight with the message, with no &quot;Dear ...&quot; line.</p>}
    </div>
  );
}
