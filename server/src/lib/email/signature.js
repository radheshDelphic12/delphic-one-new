const prisma = require('../../config/db');

// An email signature the sender can add to the mails sent from the app (share profile, email invoice, payment reminder, timesheet to the
// client). It is optional and OFF by default: the email dialog offers "Add my signature" unticked, with this text ready to edit.
const MAX_SIGNATURE = 800;

/** The sender's default signature: name, designation in this company, company, email and phone (only what is known). */
async function signatureFor(orgId, user, orgName) {
  const [person, membership] = await Promise.all([
    user?.id ? prisma.user.findUnique({ where: { id: user.id }, select: { name: true, email: true, phone: true } }).catch(() => null) : null,
    user?.id && orgId ? prisma.orgMembership.findFirst({ where: { person_id: user.id, org_id: orgId }, select: { designation: { select: { name: true } } } }).catch(() => null) : null,
  ]);
  const name = person?.name || user?.name || '';
  const lines = [
    name,
    membership?.designation?.name || null,
    orgName || null,
    person?.email || user?.email ? `Email: ${person?.email || user?.email}` : null,
    person?.phone ? `Phone: ${person.phone}` : null,
  ].filter(Boolean);
  return lines.join('\n');
}

/**
 * The mail text with the signature: it replaces the plain sign-off under "Regards," (name and company) so nothing is repeated;
 * a text with no "Regards," line gets the signature at the end. No signature ("Add my signature" left unticked) = the mail ends
 * at "Regards,": the sender's name and company are not added under it either.
 */
function applySignature(text, signature) {
  const sig = String(signature || '').replace(/\r/g, '').trim().slice(0, MAX_SIGNATURE);
  const lines = String(text).split('\n');
  const at = lines.lastIndexOf('Regards,');
  if (!sig) return at === -1 ? text : lines.slice(0, at + 1).join('\n');
  if (at === -1) return `${String(text).replace(/\s+$/, '')}\n\n${sig}`;
  return [...lines.slice(0, at + 1), sig].join('\n');
}

module.exports = { signatureFor, applySignature, MAX_SIGNATURE };
