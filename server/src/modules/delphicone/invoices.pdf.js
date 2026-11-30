const prisma = require('../../config/db');
const { taxInvoicePdf, dateText } = require('../../lib/taxInvoicePdf');
const { stateName } = require('../../lib/gstStates');
const { D } = require('../cashPosition/cash.calc');
const { companyParty } = require('../billing/invoices.pdf');

// The GST invoice of a Delphic One subscription, printed in the shared tax-invoice layout (lib/taxInvoicePdf).
// Seller: the legal entity tied to the Delphic One workspace (name, address, GSTIN, signature, stamp, bank details).
// Buyer: the customer, with the state taken from its GSTIN. GST is CGST + SGST when both are in the same state, IGST otherwise.

const stateOf = (gstin) => (gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null);

function doxInvoiceModel(inv, customer, { party, bankLines }) {
  const amount = D(inv.amount);
  const gstAmount = D(inv.gst_amount);
  const gst = gstAmount.gt(0);
  const rate = gst && amount.gt(0) ? Number(gstAmount.dividedBy(amount).times(100).toDecimalPlaces(2)) : 0;
  const buyerState = stateOf(customer.gstin);
  const intra = Boolean(gst && party.state_code && buyerState && party.state_code === buyerState);
  const half = gstAmount.dividedBy(2).toDecimalPlaces(2);
  const cgst = intra ? half : D(0);
  const sgst = intra ? gstAmount.minus(half) : D(0);
  const igst = gst && !intra ? gstAmount : D(0);
  const total = D(inv.total);
  const [first, ...rest] = String(inv.description || 'Delphic One subscription').split('\n').map((t) => t.trim()).filter(Boolean);
  return {
    title: gst ? 'Tax Invoice' : 'Invoice',
    currency: 'INR',
    seller: party,
    buyer: { name: customer.name, address: customer.address || null, gstin: customer.gstin || null, state_code: buyerState, state_name: stateName(buyerState) },
    place_of_supply: gst && buyerState ? stateName(buyerState) || buyerState : null,
    meta: { number: inv.number, date: dateText(inv.invoice_date), terms: inv.due_date ? `Due ${dateText(inv.due_date)}` : null },
    lines: [{ description: first || 'Delphic One subscription', details: rest, hsn: null, gst_rate: gst ? rate : null, qty: 1, unit: '', rate: amount.toFixed(2), amount: amount.toFixed(2) }],
    showHsn: false,
    showTax: gst,
    taxes: [{ label: 'CGST', amount: cgst.toFixed(2) }, { label: 'SGST', amount: sgst.toFixed(2) }, { label: 'IGST', amount: igst.toFixed(2) }],
    subtotal: amount.toFixed(2),
    // a tax invoice is printed to the whole rupee, the difference as "Less : Round Off" (as the other invoices do)
    ...(gst ? { total: total.toDecimalPlaces(0, 4).toFixed(2), round_off: total.toDecimalPlaces(0, 4).minus(total).toFixed(2) } : { total: total.toFixed(2) }),
    tax_summary: gst ? [{ rate: intra ? rate / 2 : rate, taxable: amount.toFixed(2), parts: intra ? [{ label: 'CGST', amount: cgst.toFixed(2) }, { label: 'SGST', amount: sgst.toFixed(2) }] : [{ label: 'IGST', amount: igst.toFixed(2) }] }] : null,
    bank: { holder: party.name, lines: bankLines },
    notes: inv.notes || null,
    jurisdiction: party.state_name ? `SUBJECT TO ${party.state_name.toUpperCase()} JURISDICTION` : null,
    cancelled: inv.status === 'cancelled',
  };
}

/** The PDF of one Delphic One invoice of this workspace, or null when there is no such invoice. */
async function doxInvoicePdf(orgId, id) {
  const inv = await prisma.doxInvoice.findFirst({ where: { id, org_id: orgId } });
  if (!inv) return null;
  const customer = await prisma.doxCustomer.findFirst({ where: { id: inv.customer_id, org_id: orgId, deleted_at: null } });
  if (!customer) return null;
  const pdf = await taxInvoicePdf(doxInvoiceModel(inv, customer, await companyParty(orgId, 'INR')));
  return { pdf, filename: `${inv.number.replace(/[^A-Za-z0-9._-]+/g, '-')}.pdf` };
}

module.exports = { doxInvoicePdf, doxInvoiceModel };
