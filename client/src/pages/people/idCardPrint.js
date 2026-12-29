import { orgLogo } from '../../lib/orgLogo.js';

// The printable ID cards: a CR80 card (54 x 86 mm), front and back side by side so a sheet can be folded or cut and laminated.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const TYPE_LABEL = { employee: 'Employee', contractor: 'Contractor', staff: 'Staff' };
export const DEFAULT_COLOR = '#1d4e89';

const date = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const line = (label, value) => (value ? `<div class="row"><span>${esc(label)}</span><b>${esc(value)}</b></div>` : '');

export function cardHtml({ person, office, company, photo }) {
  const color = /^#[0-9a-f]{6}$/i.test(office?.color || '') ? office.color : DEFAULT_COLOR;
  const legal = office?.legal_name || company.name;
  const logo = orgLogo(company);
  return `<div class="pair">
<div class="card">
  <div class="head" style="background:${color}">${logo ? `<img class="logo" src="${esc(logo)}" alt="">` : ''}<div>${esc(legal)}</div></div>
  <div class="photo" style="border-color:${color}">${photo ? `<img src="${esc(photo)}" alt="">` : '<span>Photo</span>'}</div>
  <div class="name">${esc(person.name)}</div>
  <div class="role">${esc(person.designation || person.department || '')}</div>
  <div class="type" style="color:${color};border-color:${color}">${esc(TYPE_LABEL[person.holder_type])}</div>
  <div class="foot">${line('ID', person.code)}${line('Office', office?.name)}</div>
</div>
<div class="card">
  <div class="band" style="background:${color}"></div>
  <div class="back">${line('Blood group', person.blood_group)}${line('Emergency', person.emergency_phone)}${line('Valid until', date(person.valid_until))}
    <p>${esc([office?.address, office?.city].filter(Boolean).join(', '))}</p>
    <p>${esc(office?.instructions || `This card is the property of ${legal}. If found, please return it to the office.`)}</p>
  </div>
  <div class="sign">Authorised signatory</div>
</div></div>`;
}

const CSS = `@page{size:A4;margin:10mm}*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:Arial,Helvetica,sans-serif;color:#1f2937;display:flex;flex-wrap:wrap;gap:6mm}
.pair{display:flex;gap:2mm;break-inside:avoid}.card{width:54mm;height:86mm;border:.3mm solid #cbd5e1;border-radius:3mm;overflow:hidden;display:flex;flex-direction:column;align-items:center;text-align:center}
.head{width:100%;color:#fff;font-size:8.5pt;font-weight:700;padding:3mm 2mm;display:flex;gap:2mm;align-items:center;justify-content:center;min-height:14mm}
.logo{width:8mm;height:8mm;object-fit:contain;background:#fff;border-radius:1.5mm;padding:.5mm}
.photo{width:26mm;height:32mm;margin-top:3mm;border:.6mm solid;border-radius:2mm;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:8pt;color:#94a3b8}
.photo img{width:100%;height:100%;object-fit:cover}.name{font-size:11pt;font-weight:700;margin-top:2.5mm;padding:0 2mm}.role{font-size:8pt;color:#64748b;padding:0 2mm}
.type{margin-top:1.5mm;border:.3mm solid;border-radius:4mm;padding:.5mm 3mm;font-size:7pt;font-weight:700;text-transform:uppercase}
.foot{margin-top:auto;width:100%;padding:0 3mm 2.5mm}.row{display:flex;justify-content:space-between;gap:2mm;font-size:7.5pt;text-align:left;padding:.4mm 0}.row span{color:#64748b}
.band{width:100%;height:8mm}.back{width:100%;padding:4mm 3mm}.back p{font-size:7pt;color:#475569;margin-top:3mm}
.sign{margin-top:auto;margin-bottom:4mm;border-top:.3mm solid #94a3b8;width:34mm;padding-top:1mm;font-size:7pt;color:#64748b}`;

/** The same card as a standalone page, for showing on screen. */
export const cardDocument = (card) => `<!doctype html><html><head><meta charset="utf-8"><base href="${esc(window.location.origin)}/"><style>${CSS}body{justify-content:center;padding:2mm}.pair{flex-wrap:wrap;justify-content:center}</style></head><body>${cardHtml(card)}</body></html>`;

/** Write the cards into an already opened window (opened on the click, so it is not blocked) and print once the pictures have loaded. */
export function printCards(win, cards) {
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>ID cards</title><style>${CSS}</style></head><body>${cards.map(cardHtml).join('')}</body></html>`);
  win.document.close();
  const ready = [...win.document.images].map((img) => (img.complete ? null : new Promise((done) => { img.onload = done; img.onerror = done; })));
  Promise.all(ready).then(() => { win.focus(); win.print(); });
}
