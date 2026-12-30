import { orgLogo } from '../../lib/orgLogo.js';

// The printable ID cards: a CR80 card (54 x 86 mm), front and back side by side so a sheet can be folded or cut and laminated.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const TYPE_LABEL = { employee: 'Employee', contractor: 'Contractor', staff: 'Staff' };
export const DEFAULT_COLOR = '#1d4e89';

const date = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// A darker shade of the office's card colour, for the gradient.
const shade = (hex, f) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('')}`;
const field = (label, value) => (value ? `<div class="field"><span>${esc(label)}</span><b>${esc(value)}</b></div>` : '');
// The curved foot of the coloured header.
const rings = '<svg class="rings" viewBox="0 0 100 52" preserveAspectRatio="xMidYMid slice" aria-hidden="true" fill="none" stroke="#fff"><circle cx="96" cy="4" r="20" stroke-opacity=".14" stroke-width="7"/><circle cx="96" cy="4" r="33" stroke-opacity=".08" stroke-width="4"/><circle cx="2" cy="46" r="17" stroke-opacity=".08" stroke-width="5"/></svg>';
const curve = '<svg class="curve" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true"><path d="M0 12V4Q50 16 100 4V12Z" fill="#fff"/><path d="M0 3Q50 15 100 3" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width=".8"/></svg>';

export function cardHtml({ person, office, company, photo }) {
  const color = /^#[0-9a-f]{6}$/i.test(office?.color || '') ? office.color : DEFAULT_COLOR;
  const legal = office?.legal_name || company.name;
  const logo = orgLogo(company);
  const brand = `<div class="brand">${logo ? `<i><img src="${esc(logo)}" alt=""></i>` : ''}<span>${esc(legal)}</span></div>`;
  const address = [office?.address, office?.city].filter(Boolean).join(', ');
  const vars = `--c:${color};--d:${shade(color, 0.55)}`;
  return `<div class="pair" style="${vars}">
<div class="card">
  <div class="head">${rings}${brand}${curve}</div>
  <div class="photo">${photo ? `<img src="${esc(photo)}" alt="">` : '<span>Photo</span>'}</div>
  <div class="name">${esc(person.name)}</div>
  <div class="role">${esc(person.designation || person.department || '')}</div>
  <div class="type">${esc(TYPE_LABEL[person.holder_type])}</div>
  <div class="info">${field('Department', person.department)}${field('Office', office?.name)}</div>
  <div class="code"><span>${person.holder_type === 'employee' ? 'Employee code' : 'ID number'}</span><b>${esc(person.code || '-')}</b></div>
  <div class="bar"></div>
</div>
<div class="card">
  <div class="head small">${rings}${brand}</div>
  <div class="mark">${logo ? `<img src="${esc(logo)}" alt="">` : ''}</div>
  <div class="back">
    <div class="info">${field('Blood group', person.blood_group)}${field('Emergency', person.emergency_phone)}${field('Valid until', date(person.valid_until))}</div>
    ${address ? `<div class="label">Office address</div><p>${esc(address)}</p>` : ''}
    <p class="note">${esc(office?.instructions || `This card is the property of ${legal}. If found, please return it to the office.`)}</p>
  </div>
  <div class="sign">Authorised signatory</div>
  <div class="bar"></div>
</div></div>`;
}

// The page margin is 0 so the browser adds no date / address line of its own; the sheet's margin is the body padding.
const CSS = `@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#0f172a;display:flex;flex-wrap:wrap;align-content:flex-start;gap:6mm;padding:10mm}
.pair{display:flex;gap:3mm;break-inside:avoid}
.card{width:54mm;height:86mm;background:#fff;border:.3mm solid #cbd5e1;border-radius:3.5mm;overflow:hidden;display:flex;flex-direction:column;align-items:center;text-align:center}
.head{position:relative;flex:none;width:100%;height:28mm;background:linear-gradient(135deg,var(--c),var(--d));color:#fff}
.head.small{height:14mm}
.brand{display:flex;align-items:center;justify-content:center;gap:2mm;padding:2.5mm 3mm;min-height:13mm;text-align:left}
.head.small .brand{height:14mm}
.brand i{flex:none;width:8mm;height:8mm;background:#fff;border-radius:2mm;padding:.8mm}.brand img{width:100%;height:100%;object-fit:contain}
.brand span{font-size:8pt;font-weight:700;line-height:1.2;letter-spacing:.02em}
.rings{position:absolute;inset:0;width:100%;height:100%}.head{overflow:hidden}.brand{position:relative}
.mark{flex:1;min-height:0;width:100%;display:flex;align-items:center;justify-content:center;padding:2mm}.mark img{max-width:20mm;max-height:100%;opacity:.14}
.code{flex:none;width:46mm;display:flex;justify-content:space-between;align-items:center;gap:2mm;margin:.5mm 0 2mm;padding:1.3mm 2.5mm;border-radius:2mm;border:.25mm solid var(--c);border-left-width:1.2mm;background:#f8fafc;text-align:left}
.code span{font-size:6pt;color:#64748b;text-transform:uppercase;letter-spacing:.08em}.code b{font-size:10.5pt;letter-spacing:.06em;color:var(--d)}
.curve{position:absolute;left:0;bottom:-.2mm;width:100%;height:7mm}
.photo{position:relative;flex:0 1 31mm;min-height:17mm;width:27mm;margin-top:-13mm;border:.8mm solid #fff;border-radius:3mm;outline:.5mm solid var(--c);background:#f1f5f9;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:8pt;color:#94a3b8}
.photo img{width:100%;height:100%;object-fit:cover;object-position:top}
.name,.role,.type,.card>.info{flex:none}.name{font-size:11pt;font-weight:700;line-height:1.15;margin-top:2mm;padding:0 2.5mm}
.role{font-size:7.5pt;color:#64748b;line-height:1.25;margin-top:.5mm;padding:0 2.5mm}
.type{margin-top:1.8mm;background:var(--c);color:#fff;border-radius:4mm;padding:.7mm 3.5mm;font-size:6.5pt;font-weight:700;letter-spacing:.14em;text-transform:uppercase}
.info{width:100%;text-align:left}
.field{display:flex;gap:2mm;align-items:baseline;border-top:.2mm solid #e2e8f0;padding:.7mm 0;font-size:7pt;line-height:1.2}
.field span{flex:none;width:15mm;color:#64748b;font-size:6.5pt;text-transform:uppercase;letter-spacing:.05em}.field b{flex:1;min-width:0;text-align:right;overflow-wrap:anywhere}
.card>.info{margin-top:auto;padding:1.5mm 4mm 1mm}
.bar{flex:none;width:100%;height:3mm;background:linear-gradient(90deg,var(--d),var(--c))}
.back{flex:none;width:100%;padding:0 4mm 3mm}.back .field b{color:var(--d)}.back .field span{width:18mm}
.label{margin-top:2mm;font-size:6pt;font-weight:700;color:var(--c);text-transform:uppercase;letter-spacing:.12em}
.back p{font-size:7pt;line-height:1.35;color:#334155;margin-top:.8mm}.back p.note{margin-top:2mm;color:#64748b;font-size:6.5pt}
.sign{flex:none;margin-top:3mm;margin-bottom:3mm;border-top:.3mm solid #94a3b8;width:34mm;padding-top:1mm;font-size:6.5pt;color:#64748b}`;

/** The same card as a standalone page, for showing on screen. */
export const cardDocument = (card) => `<!doctype html><html><head><meta charset="utf-8"><base href="${esc(window.location.origin)}/"><style>${CSS}body{justify-content:center;align-content:center;padding:2mm}.pair{flex-wrap:wrap;justify-content:center}</style></head><body>${cardHtml(card)}</body></html>`;

/** Write the cards into an already opened window (opened on the click, so it is not blocked) and print once the pictures have loaded. */
export function printCards(win, cards) {
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>ID cards</title><style>${CSS}</style></head><body>${cards.map(cardHtml).join('')}</body></html>`);
  win.document.close();
  const ready = [...win.document.images].map((img) => (img.complete ? null : new Promise((done) => { img.onload = done; img.onerror = done; })));
  Promise.all(ready).then(() => { win.focus(); win.print(); });
}
