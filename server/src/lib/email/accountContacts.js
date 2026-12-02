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

module.exports = { accountContacts, isEmail };
