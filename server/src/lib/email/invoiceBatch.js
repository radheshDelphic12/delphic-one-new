const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const env = require('../../config/env');

// Several invoices of one customer in ONE email: the text lists them, and the PDFs go either as separate files or as one combined PDF.
// Used by Finance > Invoicing and Book Keeping > Invoices.

const MAX_INVOICES = 10;
const MAX_TOTAL_BYTES = 3 * 1024 * 1024; // everything attached to one mail (the mail provider's simple attachment limit)
const FORMATS = ['separate', 'single'];

const money = (n, currency) => `${currency} ${Number(n || 0).toLocaleString(currency === 'INR' ? 'en-IN' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const safeName = (v) => String(v || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'invoice';

/** One file name per invoice; two invoices with the same number still get different names. */
function fileNames(rows) {
  const used = new Map();
  return rows.map((r) => {
    const base = safeName(r.number);
    const n = (used.get(base.toLowerCase()) || 0) + 1;
    used.set(base.toLowerCase(), n);
    return `${base}${n > 1 ? `-${n}` : ''}.pdf`;
  });
}

/** Amounts added up per currency, never mixed: "INR 1,000.00 and USD 20.00". */
function totalsText(rows) {
  const by = new Map();
  for (const r of rows) by.set(r.currency, (by.get(r.currency) || 0) + Number(r.amount || 0));
  return [...by].map(([currency, sum]) => money(sum, currency)).join(' and ');
}

/** rows: [{ number, date, due_date, currency, amount, about }]. The third line is the opening line the sender may replace. */
function composeText({ rows, recipientName, message, sender, fromName }) {
  return [
    `Dear ${String(recipientName || '').trim() || 'Sir / Madam'},`, '',
    String(message || '').trim() || `Please find attached ${rows.length} invoices.`,
    '',
    ...rows.map((r, i) => `${i + 1}. ${r.number || 'Invoice'}${r.date ? ` dated ${r.date}` : ''} for ${money(r.amount, r.currency)}${r.about ? ` (${r.about})` : ''}${r.due_date ? `, due ${r.due_date}` : ''}`),
    '', `Total: ${totalsText(rows)}`,
    '', 'The payment details are on the invoices. Please write to us if you have any questions.',
    '', 'Regards,', String(sender?.name || '').trim() || 'Accounts team', fromName || '',
  ].join('\n');
}

function subjectFor(rows, fromName) {
  const numbers = rows.map((r) => r.number).filter(Boolean);
  const what = numbers.length === rows.length && rows.length <= 3 ? `Invoices ${numbers.join(', ')}` : `${rows.length} invoices`;
  return `${what}${fromName ? ` from ${fromName}` : ''}`.slice(0, 200);
}

/**
 * The files in both forms, so the screen can say before sending whether they fit.
 * Returns { separate: [{ name, buffer }], single: [{ name, buffer }], bytes: { separate, single } }.
 */
async function buildFiles(names, pdfOf, combinedPdf, formats = FORMATS) {
  const out = { bytes: {} };
  if (formats.includes('separate')) {
    out.separate = [];
    for (let i = 0; i < names.length; i += 1) out.separate.push({ name: names[i], buffer: await pdfOf(i) });
  }
  if (formats.includes('single')) out.single = [{ name: 'invoices.pdf', buffer: await combinedPdf() }];
  for (const f of formats) out.bytes[f] = out[f].reduce((sum, x) => sum + x.buffer.length, 0);
  return out;
}

/** Copies on disk for the outbox, which deletes them once the mail is sent. */
function writeFiles(files) {
  fs.mkdirSync(env.uploadDir, { recursive: true });
  return files.map((f) => {
    const file = path.join(env.uploadDir, `invoice-mail-${crypto.randomUUID()}.pdf`);
    fs.writeFileSync(file, f.buffer);
    return { path: file, name: f.name };
  });
}

const removeFiles = (files) => { for (const f of files) fs.promises.unlink(f.path).catch(() => {}); };

module.exports = { MAX_INVOICES, MAX_TOTAL_BYTES, FORMATS, fileNames, composeText, subjectFor, buildFiles, writeFiles, removeFiles };
