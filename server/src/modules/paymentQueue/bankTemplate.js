const ExcelJS = require('exceljs');
const prisma = require('../../config/db');

// The bank's own payout template: the admin uploads the sheet the bank accepts, says which of our fields goes in which column, and the
// bank file is then written into that sheet. Excel (.xlsx) and CSV.

const FIELDS = [
  ['serial', 'Serial number'], ['name', 'Beneficiary name'], ['account', 'Beneficiary account number'], ['ifsc', 'IFSC'], ['bank', 'Beneficiary bank'],
  ['amount', 'Amount'], ['mode', 'Payment mode (NEFT / RTGS)'], ['mode_code', 'Payment mode letter (N / R)'], ['narration', 'Narration'], ['reference', 'Our reference'],
  ['date', 'Payment date (DD/MM/YYYY)'], ['email', 'Beneficiary email'], ['debit_account', 'Debit account number'], ['debit_bank', 'Debit bank'], ['fixed', 'A fixed value'],
];
const KEYS = FIELDS.map(([k]) => k);

// what a column heading most likely means; the admin can change any of it
const GUESS = [
  ['debit_account', /debit.*(a\/?c|acc)/i], ['email', /e-?mail/i], ['ifsc', /ifsc/i], ['account', /(benef|payee|credit).*(a\/?c|acc)|account\s*(no|number)/i],
  ['bank', /(benef|payee).*bank|bank\s*name/i], ['name', /(benef|payee).*name|^name$/i], ['amount', /amount|amt/i], ['mode', /(payment|transaction|txn).*(mode|type|method)/i],
  ['date', /date/i], ['narration', /narration|remark|purpose|particular/i], ['reference', /ref/i], ['serial', /^s(r|l)?\.?\s*(no)?\.?$|serial/i],
];

function parseCsv(text) {
  const rows = [[]];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { rows[rows.length - 1].push(cell); cell = ''; } else if (c === '\n') { rows[rows.length - 1].push(cell); cell = ''; rows.push([]); } else if (c !== '\r') cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows.filter((r) => r.some((v) => v.trim() !== ''));
}
const csvCell = (v) => {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+@\t\r]/.test(s)) s = `'${s}`; // a name must not run as a spreadsheet formula
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const isCsv = (name) => /\.csv$/i.test(name || '');
const textOf = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? v.richText?.map((t) => t.text).join('') || v.text || '' : String(v)).trim();

/** The headings of a template: the row, among the first 20, with the most filled cells. */
async function headingsOf(buffer, name) {
  let rows;
  if (isCsv(name)) rows = parseCsv(buffer.toString('utf8').replace(/^\uFEFF/, '')).slice(0, 20);
  else {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);
    const ws = wb.worksheets[0];
    rows = [];
    for (let r = 1; r <= Math.min(ws?.rowCount || 0, 20); r += 1) rows.push(Array.from({ length: ws.columnCount }, (_, c) => textOf(ws.getRow(r).getCell(c + 1).value)));
  }
  let best = 0;
  const filled = (r) => (r || []).filter((v) => String(v).trim() !== '').length;
  rows.forEach((r, i) => { if (filled(r) > filled(rows[best])) best = i; });
  return { header_row: best + 1, headings: (rows[best] || []).map((v) => String(v).trim()) };
}

function guessMap(headings) {
  const used = new Set();
  return headings.map((h) => {
    const hit = h && GUESS.find(([key, re]) => !used.has(key) && re.test(h));
    if (!hit) return { field: '', value: '' };
    used.add(hit[0]);
    return { field: hit[0], value: '' };
  });
}

async function view(orgId) {
  const s = await prisma.paySetting.findUnique({ where: { org_id: orgId }, select: { template_file: true, template_name: true, template_map: true } });
  const fields = FIELDS.map(([key, label]) => ({ key, label }));
  if (!s?.template_file) return { template: null, fields };
  const { headings } = await headingsOf(Buffer.from(s.template_file), s.template_name);
  return { template: { name: s.template_name, headings, map: s.template_map || guessMap(headings) }, fields };
}

async function save(orgId, user, file) {
  if (!/\.(xlsx|csv)$/i.test(file.originalname)) return { error: 'bad_template' };
  let found;
  try { found = await headingsOf(file.buffer, file.originalname); } catch (_err) { return { error: 'bad_template' }; }
  if (found.headings.filter(Boolean).length < 3) return { error: 'bad_template' };
  const data = { template_file: file.buffer, template_name: file.originalname.slice(0, 200), template_header_row: found.header_row, template_map: guessMap(found.headings), updated_by: user.id };
  await prisma.paySetting.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  return view(orgId);
}

async function setMap(orgId, user, map) {
  const current = await view(orgId);
  if (!current.template) return { error: 'no_template' };
  const clean = current.template.headings.map((_, i) => ({ field: KEYS.includes(map[i]?.field) ? map[i].field : '', value: String(map[i]?.value || '').slice(0, 120) }));
  const has = (f) => clean.some((c) => c.field === f);
  if (!has('account') || !has('amount') || !has('name')) return { error: 'template_needs_columns' };
  await prisma.paySetting.update({ where: { org_id: orgId }, data: { template_map: clean, updated_by: user.id } });
  return view(orgId);
}

async function remove(orgId, user) {
  await prisma.paySetting.updateMany({ where: { org_id: orgId }, data: { template_file: null, template_name: null, template_header_row: null, template_map: null, updated_by: user.id } });
  return view(orgId);
}

/** The batch written into the company's template, or null when it has none. `values(row, i)` gives our fields of one payment. */
async function fill(orgId, rows, values) {
  const s = await prisma.paySetting.findUnique({ where: { org_id: orgId }, select: { template_file: true, template_name: true, template_header_row: true, template_map: true } });
  if (!s?.template_file || !s.template_map) return null;
  const buffer = Buffer.from(s.template_file);
  const line = (r, i) => {
    const v = values(r, i);
    return s.template_map.map((c) => (c.field === 'fixed' ? c.value : c.field ? v[c.field] : ''));
  };
  if (isCsv(s.template_name)) {
    const head = parseCsv(buffer.toString('utf8').replace(/^\uFEFF/, '')).slice(0, s.template_header_row);
    return { buffer: Buffer.from([...head, ...rows.map(line)].map((r) => r.map(csvCell).join(',')).join('\r\n'), 'utf8'), ext: 'csv' };
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (ws.rowCount > s.template_header_row) ws.spliceRows(s.template_header_row + 1, ws.rowCount - s.template_header_row); // sample rows of the template
  rows.forEach((r, i) => {
    const row = ws.getRow(s.template_header_row + 1 + i);
    line(r, i).forEach((value, c) => { row.getCell(c + 1).value = value; });
    row.commit();
  });
  return { buffer: await wb.xlsx.writeBuffer(), ext: 'xlsx' };
}

// Axis Bank's bulk payment file, column for column. Used when the paying account is with Axis and no template of the company's own is uploaded.
const AXIS_HEADINGS = ['Payment Method Name', 'Payment Amount (Request)', 'Activation Date', 'Beneficiary Name (Request)', 'Account No', 'Email', 'Email Body', 'Debit Account No', 'CRN No', 'RECEIVER IFSC Code', 'RECEIVER Account Type', 'Remarks', 'Phone No'];
const AXIS_SAVINGS = 10;
const isAxis = (bankName) => /axis/i.test(bankName || '');
/** I = to another Axis account, N = NEFT to any other bank. */
const axisMode = (ifsc) => (/^UTIB/i.test(ifsc || '') ? 'I' : 'N');
const plain = (v, max) => String(v || '').replace(/[^A-Za-z0-9 .&-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** `lines`: { name, account, ifsc, amount, crn, remarks }. `date` is YYYY-MM-DD. */
function axisFile(lines, { debitAccount, date }) {
  const [y, m, d] = date.split('-').map(Number);
  const day = `${d}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]}-${y}`;
  const rows = lines.map((l) => [axisMode(l.ifsc), Number(l.amount), day, plain(l.name, 70), l.account, '', '', debitAccount, l.crn, String(l.ifsc).toUpperCase(), AXIS_SAVINGS, plain(l.remarks, 30), '']);
  return { buffer: Buffer.from([AXIS_HEADINGS, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n'), 'utf8'), ext: 'csv' };
}

module.exports = { view, save, setMap, remove, fill, axisFile, axisMode, isAxis };
