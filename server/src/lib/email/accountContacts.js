// The people an account (a client / customer) can be emailed at: its main contact and the additional contacts on the account,
// each with a valid address, without repeats. Used by the "share profile with the client" and "email the invoice" screens to
// suggest recipients.

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const isEmail = (value) => EMAIL.test(String(value || '').trim());

function accountContacts(account) {
  const out = [];
  const seen = new Set();
  const add = (name, email, role) => {
    const address = String(email || '').trim().toLowerCase();
    if (!EMAIL.test(address) || seen.has(address)) return;
    seen.add(address);
    out.push({ email: address, name: String(name || '').trim() || null, role: role || null });
  };
  if (!account) return out;
  add(account.poc_name, account.poc_email, account.poc_designation || 'Main contact');
  const extra = Array.isArray(account.additional_contacts) ? account.additional_contacts : [];
  for (const c of extra) add(c?.name || c?.contact_name, c?.email || c?.contact_email, c?.designation || c?.contact_designation || 'Contact');
  return out;
}

/**
 * A list of typed / picked addresses as [{ email, name }]: trimmed, lower-cased, without repeats, each valid. Names come from `nameOf`
 * (a Map of email -> name). Returns { error, email } on the first bad address.
 */
function cleanRecipients(raw, nameOf = new Map()) {
  const seen = new Set();
  const people = [];
  for (const value of raw || []) {
    const email = String(value || '').trim().toLowerCase();
    if (!isEmail(email)) return { error: 'bad_email', email: String(value || '').trim() };
    if (seen.has(email)) continue;
    seen.add(email);
    people.push({ email, name: nameOf.get(email) || null });
  }
  return { people };
}

/** "Dear ..." for one or several recipients: Priya, or "Priya and Hari", or "A, B and C"; "all" when some have no name. */
function greetingName(people) {
  const names = people.map((p) => p.name).filter(Boolean);
  if (!people.length || !names.length) return '';
  if (names.length < people.length) return 'all';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * The people on our side who are kept in CC by default (shown as ticked boxes the sender can untick): the sender, then each
 * { id, role } given - the account owner, the requirement's sales owner, whoever made the submission. One row per address.
 */
async function internalCc(prisma, sender, others) {
  const ids = [...new Set(others.map((o) => o.id).filter(Boolean))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } }) : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  const seen = new Set();
  const out = [];
  const add = (email, name, role) => {
    const address = String(email || '').trim().toLowerCase();
    if (!isEmail(address) || seen.has(address)) return;
    seen.add(address);
    out.push({ email: address, name: name || null, role });
  };
  add(sender?.email, sender?.name, 'You');
  for (const o of others) { const u = byId.get(o.id); if (u) add(u.email, u.name, o.role); }
  return out;
}

module.exports = { accountContacts, isEmail, cleanRecipients, greetingName, internalCc };
