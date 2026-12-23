// Turns the blanks of a letter form ("Date of joining: ________") into {{fields}}, so the letter fills itself when it is issued.
// A blank is a run of underscores (or dots). The words just before it name the field; a name that matches a field which fills
// itself from the record (designation, joining date, ...) uses that one, any other becomes a field of the template that HR types.

// a blank is a run of underscores or dots; a placeholder is a name in square brackets: [Revised Amount]
const BLANK = /_{3,}|\.{5,}|\u2026{2,}|\[([A-Za-z][A-Za-z0-9 ./&'-]{1,50})\]/g;
const BLOCK_TAG = /^<\/?(p|br|li|ul|ol|tr|td|th|table|div|h[1-6]|blockquote|hr)\b/i;
const STOP = new Set(['the', 'of', 'a', 'an', 'is', 'are', 'was', 'were', 'that', 'this', 'to', 'for', 'with', 'and', 'on', 'in', 'at', 'as', 'by', 'from', 'your', 'our', 'we', 'you', 'us', 'i', 'have', 'has', 'be', 'been', 'will', 'shall', 'per', 'upto', 'up', 'or']);
const HONORIFIC = /(^|\s)(mr|ms|mrs|miss|shri|smt|dr|sri|mr\.\/ms|mr\/ms)\.?$/i;

// label -> the field that fills itself
const BUILT_IN = [
  [/(^|\s)(designation|position|post|role|appointed as|employed as|working as|serving as|engaged as|hereby appointed|appointed)$/i, 'designation'],
  [/department$/i, 'department'],
  [/^(company|organi[sz]ation) name$/i, 'company_name'],
  [/(date of joining|joining date|joined on|joined us on|date of commencement|joining|commencement date)$/i, 'joining_date'],
  [/(last working day|last day|relieving date|date of relieving|relieved on|date of leaving)$/i, 'last_working_day'],
  [/(employee (code|id|no|number)|emp\.? ?(code|id|no)|staff (code|id))$/i, 'employee_code'],
  [/(employee name|name of (the )?employee|candidate name|name of (the )?candidate|^name)$/i, 'employee_name'],
  [/(reporting (manager|to)|reports to|manager)$/i, 'manager_name'],
  [/(^date|date of issue|dated|issue date)$/i, 'date'],
  [/(^address|residential address|address of (the )?employee)$/i, 'recipient_address'],
];

const decode = (s) => String(s).replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"').replace(/\s+/g, ' ');

/** The words that name the blank, from the text just before it (the same line or paragraph). */
function labelBefore(before) {
  let t = decode(before).trim();
  t = t.replace(/[\s:\-\u2013\u2014=(,]+$/, '');
  const money = /(\b(rs|inr|usd|aed)\.?|[\u20b9$])$/i.test(t);
  t = t.replace(/\b(rs|inr|usd|aed)\.?$|[\u20b9$]$/i, '').replace(/[\s:\-\u2013\u2014=(,]+$/, '').trim();
  if (HONORIFIC.test(t)) return 'Name';
  const clause = t.split(/(?<=[.;!?:,])\s+/).pop() || '';
  const lastRaw = clause.trim().split(/\s+/).pop().toLowerCase().replace(/[^a-z.]/g, '');
  if (/(reporting to|reports to|report to)$/i.test(t)) return 'Reporting manager';
  if (/(with effect from|w\.?e\.?f\.?)$/i.test(t)) return 'Effective from';
  if (money && AMOUNT_CONNECTORS[lastRaw]) return AMOUNT_CONNECTORS[lastRaw];
  if (CONNECTORS[lastRaw]) return CONNECTORS[lastRaw];
  const words = clause.replace(/[^\p{L}\p{N}\s/.&'-]/gu, ' ').split(/\s+/).filter(Boolean);
  if (!words.length) return '';
  let take = words.slice(-4);
  while (take.length > 1 && STOP.has(take[0].toLowerCase())) take = take.slice(1);
  while (take.length > 1 && STOP.has(take[take.length - 1].toLowerCase())) take = take.slice(0, -1);
  const label = take.join(' ').replace(/[.\-/]+$/, '').trim();
  return label.length > 60 ? label.slice(-60) : label;
}

// "from ____ to ____": the blank is the date the word points at
const CONNECTORS = { from: 'From date', 'w.e.f': 'From date', 'w.e.f.': 'From date', to: 'To date', till: 'To date', until: 'To date', since: 'Since date', as: 'Designation', on: 'On date', dear: 'Name' };
// an amount: "revised from Rs. ____ to Rs. ____"
const AMOUNT_CONNECTORS = { from: 'Amount from', to: 'Amount to' };

/** The last few words before a blank, for the help text (never cut in the middle of a word). */
function tailOf(context) {
  const words = decode(context).trim().split(' ');
  const out = words.slice(-6).join(' ');
  return words.length > 6 ? `...${out}` : out;
}

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
const toKey = (label) => {
  let key = String(label).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36);
  if (!key) return '';
  if (!/^[a-z]/.test(key)) key = `f_${key}`;
  return key;
};

const plain = (html) => decode(String(html).replace(/<[^>]*>/g, ' ')).trim();

/**
 * A salary table: a row whose first cell names a component of the Salary template ("Basic (a)", "HRA", "Special Allowance") and whose
 * amount cell is empty or holds a blank gets that component's {{salary_...}} field, so the amounts fill themselves from the CTC.
 * Returns { body, replaced: [field keys it overwrote], found }.
 */
function fillSalaryRows(source, components, salaryKey) {
  const norm = (s) => String(s).toLowerCase().replace(/\([a-z0-9]{1,3}\)|[^a-z0-9]/g, '');
  const byName = new Map();
  for (const c of components || []) { byName.set(norm(c.name), c.name); byName.set(`${norm(c.name)}salary`, c.name); }
  const found = [];
  const replaced = [];
  const body = source.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (row) => {
    const cells = [...row.matchAll(/<t([dh])\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)];
    if (cells.length < 2 || cells[0][1].toLowerCase() === 'h') return row;
    const name = byName.get(norm(plain(cells[0][3])));
    if (!name) return row;
    const inner = cells[1][3];
    const text = plain(inner);
    const token = /^\{\{\s*([a-z][a-z0-9_]*)\s*\}\}$/i.exec(text);
    if (text && !token && !/^(_{3,}|\.{5,})$/.test(text)) return row; // an amount is already written there
    if (token && token[1].toLowerCase().startsWith('salary_')) return row;
    const field = `{{${salaryKey(name)}}}`;
    const next = !text ? (/<p\b[^>]*>/i.test(inner) ? inner.replace(/(<p\b[^>]*>)([\s\S]*?)(<\/p>)/i, `$1${field}$3`) : field) : inner.replace(/\{\{[^}]*\}\}|_{3,}|\.{5,}/, field);
    if (token) replaced.push(token[1].toLowerCase());
    found.push({ key: salaryKey(name), label: `${name} (from the Salary template)`, built_in: true });
    const cell = cells[1][0];
    return row.replace(cell, () => `${cell.slice(0, cell.indexOf('>') + 1)}${next}${cell.slice(cell.lastIndexOf('</'))}`);
  });
  return { body, replaced, found };
}

/**
 * @param {string} body letter text (rich-text HTML or plain text)
 * @param {{ builtIn: Set<string>, existing: Array<{key,label,hint}>, salary?: { components: Array<{name}>, key: Function } }} opts
 * @returns {{ body: string, count: number, fields: Array<{key,label,hint,built_in}>, custom_fields: Array }}
 */
function convert(body, { builtIn, existing = [], salary = null }) {
  const custom = existing.map((f) => ({ key: f.key, label: f.label, hint: f.hint || null }));
  const taken = new Set([...builtIn, ...custom.map((f) => f.key)]);
  const found = [];
  let before = '';
  let count = 0;
  let lastLabel = '';

  // "Date:" with nothing after it is the letter's date
  let source = String(body || '');
  const salaryDone = salary ? fillSalaryRows(source, salary.components, salary.key) : { body: source, replaced: [], found: [] };
  source = salaryDone.body;
  count += salaryDone.found.length;
  found.push(...salaryDone.found);
  if (builtIn.has('date')) {
    const empty = /((?:^|<p[^>]*>|<br\s*\/?>|\n)\s*(?:<(?:strong|b|em|u|span)[^>]*>)*\s*Date\s*:\s*(?:<\/(?:strong|b|em|u|span)>)*)(?=\s*(?:$|<\/p>|<br|\n))/gi;
    source = source.replace(empty, (all) => { count += 1; found.push({ key: 'date', label: 'Date', built_in: true }); return `${all} {{date}}`; });
  }
  const parts = source.split(/(<[^>]+>)/);
  const out = parts.map((part) => {
    if (part.startsWith('<') && part.endsWith('>')) {
      if (BLOCK_TAG.test(part)) { before = ''; lastLabel = ''; }
      return part;
    }
    // a text piece: blanks inside it are replaced one by one; the text before each gives its name
    let text = '';
    let last = 0;
    for (const m of part.matchAll(BLANK)) {
      const run = part.slice(last, m.index);
      const lines = (before + run).split(/\n/);
      const context = lines[lines.length - 1];
      const placeholder = m[1] ? m[1].replace(/\s+/g, ' ').trim() : '';
      let label = placeholder || labelBefore(context);
      const stopOnly = label && label.split(' ').every((w) => STOP.has(w.toLowerCase()));
      if (!placeholder && (!label || stopOnly)) {
        // nothing useful before it: the word right after names it ("in the ____ department", "within ____ days")
        const next = decode(part.slice(m.index + m[0].length)).trim().match(/^([A-Za-z]{3,})\b/);
        if (next && !STOP.has(next[1].toLowerCase())) label = cap(next[1]);
        else label = label ? cap(label) : (lastLabel ? `${lastLabel} (2)` : `Blank ${count + 1}`);
      }
      const norm = decode(label).toLowerCase();
      const hit = /^(new|revised|old|previous|proposed|earlier|current)\b/.test(norm) ? null : BUILT_IN.find(([re]) => re.test(norm));
      let key; let builtInHit = false; let hint = null;
      if (hit && builtIn.has(hit[1])) { key = hit[1]; builtInHit = true; } else {
        const base = toKey(label) || `field_${count + 1}`;
        key = base;
        for (let n = 2; taken.has(key); n += 1) key = `${base}_${n}`;
        taken.add(key);
        hint = placeholder ? `The [${placeholder}] placeholder in the form` : `The blank after "${tailOf(context)}" in the form`;
        custom.push({ key, label: cap(label).slice(0, 80), hint });
      }
      found.push({ key, label: cap(label).slice(0, 80), built_in: builtInHit });
      text += `${run}{{${key}}}`;
      last = m.index + m[0].length;
      count += 1;
      before = ''; // what follows names the next blank
      lastLabel = label;
    }
    text += part.slice(last);
    before += part.slice(last);
    if (/\n/.test(part)) { before = part.slice(part.lastIndexOf('\n') + 1); lastLabel = ''; }
    return text;
  });
  const finalBody = out.join('');
  // a blank the salary table took over is not a field of the template any more
  const kept = custom.filter((f) => !salaryDone.replaced.includes(f.key) || new RegExp(`\\{\\{\\s*${f.key}\\s*\\}\\}`, 'i').test(finalBody));
  return { body: finalBody, count, fields: found, custom_fields: kept };
}

module.exports = { convert, labelBefore, fillSalaryRows, BLANK };
