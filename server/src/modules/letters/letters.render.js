// Pure rules of HR letters: the serial number format, the {{fields}} of a template and the final text. No database here.

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const { isHtml, escapeHtml } = require('./letters.html');
const FIELD_RE = /\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/gi;

/** Indian financial year of a date, e.g. 2026-27 (April to March). */
function financialYear(date) {
  const d = new Date(date);
  const y = d.getUTCFullYear();
  const start = d.getUTCMonth() + 1 >= 4 ? y : y - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/**
 * Serial number from a format. Tokens: {PREFIX} {YYYY} {YY} {MM} {FY} {SEQ:n} (running number padded to n digits; {SEQ} = 4).
 * The series is the format with everything filled in except the running number: letters of one series are numbered one after another,
 * and a new series (a new financial year in the format, say) starts again at 1.
 */
function serialParts(format, { prefix, issuedOn, office }) {
  const d = new Date(issuedOn);
  const fill = (text) => text
    .replace(/\{PREFIX\}/g, String(prefix || 'LTR').toUpperCase())
    .replace(/\{OFFICE\}/g, officeSlug(office) || 'office')
    .replace(/\{YYYY\}/g, String(d.getUTCFullYear()))
    .replace(/\{YY\}/g, String(d.getUTCFullYear() % 100).padStart(2, '0'))
    .replace(/\{MM\}/g, String(d.getUTCMonth() + 1).padStart(2, '0'))
    .replace(/\{FY\}/g, financialYear(d));
  const m = /\{SEQ(?::(\d{1,2}))?\}/.exec(format);
  const width = m && m[1] ? Number(m[1]) : 4;
  const filled = fill(format);
  const seqToken = /\{SEQ(?::\d{1,2})?\}/;
  return {
    series: filled.replace(seqToken, '#'),
    build: (n) => filled.replace(seqToken, String(n).padStart(width, '0')),
  };
}

/** The issuing office as it reads inside a serial number: "Ahmedabad Office" -> "ahmedabad". */
function officeSlug(name) {
  return String(name || '').toLowerCase().replace(/\boffice\b/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** A format must hold exactly one {SEQ} and only known tokens, or two letters could share a number. */
function checkSerialFormat(format) {
  const f = String(format || '');
  if (!f.trim()) return 'The serial number format is empty';
  if ((f.match(/\{SEQ(?::\d{1,2})?\}/g) || []).length !== 1) return 'The serial number format needs exactly one {SEQ} (the running number)';
  const unknown = (f.match(/\{[^}]*\}/g) || []).filter((t) => !/^\{(PREFIX|OFFICE|YYYY|YY|MM|FY|SEQ(:\d{1,2})?)\}$/.test(t));
  if (unknown.length) return `Unknown serial token ${unknown[0]}. Use {PREFIX} {OFFICE} {YYYY} {YY} {MM} {FY} {SEQ:4}`;
  if (f.length > 60) return 'The serial number format is too long (60 characters at most)';
  return null;
}

/** The {{field}} names a text uses, in order of appearance, each once. */
function fieldsIn(...texts) {
  const out = [];
  for (const t of texts) for (const m of String(t || '').matchAll(FIELD_RE)) if (!out.includes(m[1].toLowerCase())) out.push(m[1].toLowerCase());
  return out;
}

/** Fill {{fields}}; a field with no value stays visible as [field] so a preview shows what is missing. Returns { text, missing }. */
function fill(text, values) {
  const missing = [];
  // text written in the rich-text editor is HTML: the values typed or taken from a record are escaped so they can never add markup
  const html = isHtml(text);
  const out = String(text || '').replace(FIELD_RE, (_, name) => {
    const key = name.toLowerCase();
    const v = values[key];
    if (v === undefined || v === null || String(v).trim() === '') { if (!missing.includes(key)) missing.push(key); return `[${key}]`; }
    return html ? escapeHtml(v) : String(v);
  });
  return { text: out, missing };
}

const longDate = (d) => { if (!d) return ''; const x = new Date(d); return `${x.getUTCDate()} ${MONTHS_LONG[x.getUTCMonth()]} ${x.getUTCFullYear()}`; };

/** Fields every letter can use without typing: the company, the date and the serial number. */
const COMMON_FIELDS = [
  ['company_name', 'Company name (the legal name of the issuing office)'], ['company_address', 'Address of the issuing office'], ['office_name', 'Name of the issuing office'], ['office_address', 'Address of the issuing office'],
  ['date', 'Date of the letter'], ['serial_number', 'Serial number of the letter'],
];
/** Fields taken from an employee's record. */
const EMPLOYEE_FIELDS = [
  ['employee_name', 'Employee name'], ['employee_code', 'Employee code'], ['designation', 'Designation'], ['department', 'Department'], ['joining_date', 'Joining date'],
  ['last_working_day', 'Last working day'], ['manager_name', 'Reporting manager'], ['work_email', 'Work email'],
];
const RECIPIENT_FIELDS = [['recipient_name', 'Name of the person or company'], ['recipient_email', 'Email'], ['recipient_address', 'Address']];

// ---- salary break-up -------------------------------------------------------------------------------------------------------------
// The company's Salary template (Payroll > Salary template) splits a CTC into components. A letter can show that split by itself:
// {{salary_basic}}, {{salary_hra}}, ... (one per component, named after it) and {{salary_total}}, worked out per year from the annual
// CTC the letter already asks for. The CTC is the first of these fields the template uses.
const CTC_KEYS = ['revised_amount', 'amount_to', 'new_ctc', 'revised_ctc', 'annual_ctc', 'ctc_per_year', 'ctc', 'annual_salary', 'offered_ctc'];
const salarySlug = (name) => String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
const salaryKey = (name) => `salary_${salarySlug(name)}`;
/** Rupees the Indian way (3,60,000), no paise. */
const rupees = (n) => Math.round(Number(n)).toLocaleString('en-IN');
/** An amount as typed ("Rs. 12,00,000", "12,00,000/-") as a number; 0 when it holds none. */
const amountOf = (v) => { const m = String(v ?? '').match(/\d[\d,]*(?:\.\d+)?/); const n = m ? Number(m[0].replace(/,/g, '')) : 0; return Number.isFinite(n) ? n : 0; };

module.exports = { CTC_KEYS, salaryKey, salarySlug, rupees, amountOf, officeSlug, financialYear, serialParts, checkSerialFormat, fieldsIn, fill, longDate, COMMON_FIELDS, EMPLOYEE_FIELDS, RECIPIENT_FIELDS };
