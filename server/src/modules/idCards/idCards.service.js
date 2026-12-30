const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');

// People > ID cards: one card per employee / contractor (from their membership) and per staff member without a portal account. The card
// carries the office it belongs to: that office's legal name, address, colour and instructions.

const HOLDER_TYPES = ['employee', 'contractor', 'staff'];
const ymd = (d) => (d ? d.toISOString().slice(0, 10) : null);
const removePhoto = (stored) => stored && fs.unlink(path.join(env.uploadDir, path.basename(stored)), () => {});

function row(card, m) {
  return {
    id: card?.id || null,
    membership_id: m?.id || null,
    name: m ? m.person.name : card.name,
    designation: card?.designation || m?.designation?.name || null,
    department: m?.department?.name || null,
    holder_type: card?.holder_type || (m ? (m.worker_type === 'contractor' ? 'contractor' : 'employee') : 'staff'),
    location_id: card?.location_id || m?.location_id || null,
    code: card?.card_code || m?.employee_code || null,
    access_card_no: card?.access_card_no || null,
    blood_group: card?.blood_group || null,
    emergency_phone: card?.emergency_phone || m?.emergency_contact_phone || null,
    valid_until: ymd(card?.valid_until),
    // the card's own photo (HR uploaded) or, by default, the person's profile picture
    has_photo: Boolean(card?.photo_stored || m?.person?.photo_stored),
    photo_source: card?.photo_stored ? 'card' : m?.person?.photo_stored ? 'profile' : null,
  };
}

const memberSelect = {
  id: true, employee_code: true, worker_type: true, location_id: true, emergency_contact_phone: true,
  person: { select: { name: true, photo_stored: true } }, designation: { select: { name: true } }, department: { select: { name: true } },
};

async function list(orgId) {
  const [org, offices, settings, members, cards] = await Promise.all([
    prisma.org.findUnique({ where: { id: orgId }, select: { name: true, slug: true, logo_url: true } }),
    prisma.location.findMany({ where: { org_id: orgId }, orderBy: [{ is_default: 'desc' }, { name: 'asc' }] }),
    prisma.idCardOfficeSetting.findMany({ where: { org_id: orgId } }),
    prisma.orgMembership.findMany({ where: { org_id: orgId, employment_status: { not: 'terminated' }, person: { active: true } }, select: memberSelect }),
    prisma.idCard.findMany({ where: { org_id: orgId } }),
  ]);
  const byMember = new Map(cards.filter((c) => c.org_membership_id).map((c) => [c.org_membership_id, c]));
  return {
    company: org,
    offices: offices.map((o) => {
      const s = settings.find((x) => x.location_id === o.id);
      return { id: o.id, name: o.name, city: o.city, address: o.address, legal_name: o.legal_name, color: s?.color || null, instructions: s?.instructions || null, tagline: s?.tagline || null, website: s?.website || null, email: s?.email || null, phone: s?.phone || null };
    }),
    people: [...members.map((m) => row(byMember.get(m.id), m)), ...cards.filter((c) => !c.org_membership_id).map((c) => row(c))].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * Save a card's details: of a member (membership_id), of an existing card (id) or a new staff member (neither). Returns { error } or
 * { id }.
 */
async function save(orgId, { id, membership_id, ...input }) {
  if (input.location_id && !(await prisma.location.findFirst({ where: { id: input.location_id, org_id: orgId }, select: { id: true } }))) return { error: 'bad_office' };
  const data = { ...input, ...(input.valid_until === undefined ? {} : { valid_until: input.valid_until ? new Date(input.valid_until) : null }) };
  try {
    if (membership_id) {
      const m = await prisma.orgMembership.findFirst({ where: { id: membership_id, org_id: orgId }, select: { id: true } });
      if (!m) return { error: 'not_found' };
      delete data.name; // a member's name is their account's
      const saved = await prisma.idCard.upsert({ where: { org_membership_id: membership_id }, create: { ...data, org_id: orgId, org_membership_id: membership_id }, update: data });
      return { id: saved.id };
    }
    if (id) {
      const card = await prisma.idCard.findFirst({ where: { id, org_id: orgId } });
      if (!card) return { error: 'not_found' };
      if (!card.org_membership_id && input.name === '') return { error: 'name_required' };
      await prisma.idCard.update({ where: { id }, data });
      return { id };
    }
    if (!input.name) return { error: 'name_required' };
    const saved = await prisma.idCard.create({ data: { ...data, org_id: orgId, holder_type: data.holder_type || 'staff' } });
    return { id: saved.id };
  } catch (err) {
    if (err.code === 'P2002') return { error: 'card_no_taken' };
    throw err;
  }
}

async function remove(orgId, id) {
  const card = await prisma.idCard.findFirst({ where: { id, org_id: orgId } });
  if (!card) return { error: 'not_found' };
  await prisma.idCard.delete({ where: { id } });
  removePhoto(card.photo_stored);
  return { id };
}

async function setPhoto(orgId, id, file) {
  const card = await prisma.idCard.findFirst({ where: { id, org_id: orgId } });
  if (!card) {
    removePhoto(file.filename);
    return { error: 'not_found' };
  }
  await prisma.idCard.update({ where: { id }, data: { photo_stored: file.filename, photo_mime: file.mimetype } });
  removePhoto(card.photo_stored);
  return { id };
}

// The photo for a card id or a membership id: the photo HR put on the card wins; without one the person's profile picture is used.
async function photo(orgId, id) {
  const root = path.resolve(env.uploadDir);
  const found = (stored, mime) => (stored && fs.existsSync(path.join(root, path.basename(stored))) ? { root, stored: path.basename(stored), mime } : null);
  let card = await prisma.idCard.findFirst({ where: { id, org_id: orgId } });
  let membershipId = card?.org_membership_id || null;
  if (!card) {
    const m = await prisma.orgMembership.findFirst({ where: { id, org_id: orgId }, select: { id: true } });
    if (!m) return { error: 'not_found' };
    membershipId = m.id;
    card = await prisma.idCard.findFirst({ where: { org_id: orgId, org_membership_id: m.id } });
  }
  const own = found(card?.photo_stored, card?.photo_mime);
  if (own) return own;
  if (!membershipId) return { error: 'not_found' };
  const m = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: { person: { select: { photo_stored: true, photo_mime: true } } } });
  return found(m?.person?.photo_stored, m?.person?.photo_mime) || { error: 'not_found' };
}

/** The signed-in person's own card: read only, and nothing of anyone else. The door card number is left out. */
async function mine(orgId, membershipId) {
  if (!membershipId) return { error: 'not_found' };
  const m = await prisma.orgMembership.findFirst({ where: { id: membershipId, org_id: orgId }, select: memberSelect });
  if (!m) return { error: 'not_found' };
  const card = await prisma.idCard.findFirst({ where: { org_id: orgId, org_membership_id: m.id } });
  const person = row(card, m);
  delete person.access_card_no;
  const [company, office, setting] = await Promise.all([
    prisma.org.findUnique({ where: { id: orgId }, select: { name: true, slug: true, logo_url: true } }),
    person.location_id ? prisma.location.findFirst({ where: { id: person.location_id, org_id: orgId } }) : null,
    person.location_id ? prisma.idCardOfficeSetting.findFirst({ where: { org_id: orgId, location_id: person.location_id } }) : null,
  ]);
  return {
    company,
    person,
    office: office && { id: office.id, name: office.name, city: office.city, address: office.address, legal_name: office.legal_name, color: setting?.color || null, instructions: setting?.instructions || null, tagline: setting?.tagline || null, website: setting?.website || null, email: setting?.email || null, phone: setting?.phone || null },
  };
}

async function saveOffice(orgId, locationId, data) {
  if (!(await prisma.location.findFirst({ where: { id: locationId, org_id: orgId }, select: { id: true } }))) return { error: 'bad_office' };
  await prisma.idCardOfficeSetting.upsert({ where: { org_id_location_id: { org_id: orgId, location_id: locationId } }, create: { org_id: orgId, location_id: locationId, ...data }, update: data });
  return { location_id: locationId };
}

module.exports = { mine, list, save, remove, setPhoto, photo, saveOffice, HOLDER_TYPES };
