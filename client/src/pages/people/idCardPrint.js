import QRCode from 'qrcode';
import { orgLogo } from '../../lib/orgLogo.js';

// The printable ID cards: a CR80 card (54 x 86 mm), front and back side by side so a sheet can be folded or cut and laminated.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const TYPE_LABEL = { employee: 'Employee', contractor: 'Contractor', staff: 'Staff' };
export const DEFAULT_COLOR = '#1d4e89';

const date = (v) => (v ? new Date(`${v}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// Where a scan of the QR goes when the office has no website of its own.
const WEBSITE_URL = 'https://www.delphic.in/';
// The two colours of the design. An office that picked its own card colour gets it as the accent, with a deep shade of it as the dark one.
const NAVY = '#03244f';
const ACCENT = '#2e86d1';
const shade = (hex, f) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * f).toString(16).padStart(2, '0')).join('')}`;
const coloursOf = (picked) => (/^#[0-9a-f]{6}$/i.test(picked || '') && picked.toLowerCase() !== DEFAULT_COLOR ? { d: shade(picked, 0.45), c: picked } : { d: NAVY, c: ACCENT });

// Brand logos with a transparent background can be painted in one colour (white on the dark header, dark on the back). Others, and
// uploaded logos, are shown as they are on a white tile.
const ONE_COLOUR = ['delphic', 'delphic-one', 'zephyr', 'acconcy', 'valterra', 'gulati', 'foundation', 'aurenza'];

function logoHtml(company, className) {
  const src = orgLogo(company);
  if (!src) return '';
  if (company.logo_url || !ONE_COLOUR.includes(company.slug)) return `<span class="${className} tile"><img src="${esc(src)}" alt=""></span>`;
  // the hidden image makes printing wait until the logo has loaded
  return `<span class="${className} mono" style="-webkit-mask-image:url('${esc(src)}');mask-image:url('${esc(src)}')"></span><img class="preload" src="${esc(src)}" alt="">`;
}

// The angled blocks of the two faces, in the card's own millimetres (54 x 86), with soft light facets for depth and a small dot cluster.
// The gradients are defined once per face, under ids of their own: a sheet holds many cards, each in its office's colours.
let seq = 0;
const stop = (at, colour) => `<stop offset="${at}" style="stop-color:${colour}"/>`;
const gradients = (id) => `<defs><linearGradient id="${id}d" x1="0" y1="0" x2="1" y2="1">${stop(0, 'var(--d)')}${stop(0.55, 'color-mix(in srgb,var(--d) 82%,var(--c))')}${stop(1, 'color-mix(in srgb,var(--d) 55%,var(--c))')}</linearGradient><linearGradient id="${id}c" x1="0" y1="1" x2="1" y2="0">${stop(0, 'var(--c)')}${stop(1, 'color-mix(in srgb,var(--c) 45%,#fff)')}</linearGradient></defs>`;
const polygons = (list, id) => list.map(([points, fill, opacity]) => `<polygon points="${points}" style="fill:${fill === 'w' ? '#fff' : `url(#${id}${fill})`}"${opacity ? ` fill-opacity="${opacity}"` : ''}/>`).join('');
const dots = (left, top) => Array.from({ length: 20 }, (_, i) => `<circle cx="${left + (i % 4) * 1.5}" cy="${top + Math.floor(i / 4) * 1.5}" r=".3" style="fill:var(--c)" fill-opacity=".35"/>`).join('');
const shapes = (list, cluster) => () => {
  seq += 1;
  const id = `idg${seq}`;
  return `<svg class="bg" viewBox="0 0 54 86" preserveAspectRatio="none" aria-hidden="true">${gradients(id)}${polygons(list, id)}${cluster}</svg>`;
};
const FRONT = shapes([
  ['0,0 54,0 54,20.3 38.2,28.1 14,38 8.4,39.8 0,35.1', 'd'], ['28,0 54,0 54,17', 'w', '.05'], ['40,0 54,0 54,9', 'w', '.06'], ['0,8 0,35.1 8.4,39.8 14,38', 'w', '.05'],
  ['38.2,28.1 54,20.3 54,24.8 41,31.2', 'c'], ['54,73.4 54,86 37,86', 'd'], ['54,71.8 54,73.4 37,86 34.9,86', 'c'],
], dots(47, 37));
const BACK = shapes([
  ['0,0 54,0 54,1.4 0,1.4', 'd'], ['9.6,67.4 54,67.4 54,86 0,86 0,74.4', 'd'], ['34,86 54,70 54,86', 'w', '.05'], ['44,86 54,78 54,86', 'w', '.06'], ['0,74.4 9.6,67.4 9.6,69.8 0,76.8', 'c'],
], dots(2.6, 56));

const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const PHONE = 'M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z';
const PIN = 'M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0zM12 13a3 3 0 1 0 0-6 3 3 0 0 0 0 6z';
const GLOBE = 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15 15 0 0 1 0 20 15 15 0 0 1 0-20z';
const MAIL = 'M3 5h18v14H3zM3 6l9 7 9-7';

const row = (label, value) => (value ? `<div class="row"><span>${esc(label)}</span><i>:</i><b>${esc(value)}</b></div>` : '');
const contact = (path, value) => (value ? `<div>${icon(path)}<span>${esc(value)}</span></div>` : '');

/** A QR drawn as SVG so it prints sharp. */
function qrSvg(text) {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  let d = '';
  for (let y = 0; y < n; y += 1) for (let x = 0; x < n; x += 1) if (modules.get(y, x)) d += `M${x} ${y}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img" aria-label="QR code"><path d="${d}" fill="#0f172a"/></svg>`;
}

export function cardHtml({ person, office, company, photo }) {
  const { d, c } = coloursOf(office?.color);
  // the card shows the trading name: "Delphic Global Private Limited" prints as "Delphic Global"
  const legal = String(office?.legal_name || company.name).replace(/[\s,]+(private|pvt\.?)\s+(limited|ltd\.?)\s*$/i, '').replace(/[\s,]+(limited|ltd\.?|llp|llc|inc\.?)\s*$/i, '').trim() || company.name;
  // "Delphic Global Private Limited" reads as a large first word over the rest of the name
  const [first, ...rest] = String(legal).trim().split(/\s+/);
  const address = [office?.address, office?.city].filter(Boolean).join(', ');
  const codeLabel = person.holder_type === 'employee' ? 'Employee code' : 'ID number';
  // a scan opens the website: the office's own if it has one
  const site = String(office?.website || '').trim();
  const qr = qrSvg(!site ? WEBSITE_URL : /^https?:\/\//i.test(site) ? site : `https://${site}`);
  // long names and departments need smaller type to stay above the signature line
  const tight = String(person.name || '').length > 20 || String(person.department || '').length > 24;
  const note = office?.instructions
    ? esc(office.instructions)
    : `This ID card is the property of <b>${esc(legal)}</b>. If found, please return it to the office.`;
  return `<div class="pair" style="--c:${c};--d:${d}">
<div class="card${tight ? ' tight' : ''}">
  ${FRONT()}<span class="slot"></span>${logoHtml(company, 'water')}
  <div class="brand">${logoHtml(company, 'logo')}<div class="co"><b class="${first.length > 9 ? 'long' : ''}">${esc(first)}</b>${rest.length ? `<span class="${rest.join(' ').length > 28 ? 'longest' : rest.join(' ').length > 12 ? 'long' : ''}">${esc(rest.join(' '))}</span>` : ''}</div></div>
  ${office?.tagline ? `<div class="tagline">${esc(office.tagline)}</div>` : ''}
  <div class="ring"><div class="photo">${photo ? `<img src="${esc(photo)}" alt="">` : '<span>Photo</span>'}</div></div>
  <div class="who">
    <div class="name">${esc(person.name)}</div>
    <div class="role">${esc(person.designation || person.department || '')}</div>
    <span class="rule"></span>
    <div class="rows">${row(codeLabel, person.code || '-')}${person.holder_type === 'employee' ? '' : row('Type', TYPE_LABEL[person.holder_type])}${row('Department', person.department)}${row('Office', office?.name)}${row('Valid until', date(person.valid_until))}</div>
  </div>
  <div class="sign">Authorised signatory</div>
  <span class="initial">${esc(legal.slice(0, 1))}</span>
</div>
<div class="card">
  ${BACK()}<span class="slot"></span>
  <div class="face">
  <div class="crest">${logoHtml(company, 'logo') || `<b>${esc(legal)}</b>`}</div>
  <span class="rule"></span>
  <p class="note">${note}</p>
  ${person.emergency_phone || person.blood_group ? '<span class="rule"></span>' : ''}
  ${person.emergency_phone || person.blood_group ? `<div class="sos"><i>${icon(PHONE)}</i><div>${person.emergency_phone ? `<small>In case of emergency</small><b>${esc(person.emergency_phone)}</b>` : ''}${person.blood_group ? `<small>Blood group: ${esc(person.blood_group)}</small>` : ''}</div></div>` : ''}
  <div class="qr">${qr}</div>
  </div>
  <div class="contacts${office?.website || office?.email ? '' : ' only'}">${contact(PIN, address)}${contact(GLOBE, office?.website)}${contact(MAIL, office?.email)}</div>
</div></div>`;
}

// The page margin is 0 so the browser adds no date / address line of its own; the sheet's margin is the body padding.
// Everything on a face is placed in millimetres, so the printed card matches the design.
const CSS = `@page{size:A4;margin:0}*{box-sizing:border-box;margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:'Segoe UI',Arial,Helvetica,sans-serif;color:#0f172a;display:flex;flex-wrap:wrap;align-content:flex-start;gap:6mm;padding:10mm}
.pair{display:flex;gap:4mm;break-inside:avoid}
.card{position:relative;width:54mm;height:86mm;background:#fcfcfd;border:.2mm solid #d9dee6;border-radius:3.6mm;overflow:hidden;text-align:center}
.card>*{position:absolute}
.card>.bg{inset:0;width:100%;height:100%}
.preload{display:none}
.slot{left:20.4mm;top:2.9mm;width:13.1mm;height:2.5mm;border-radius:2mm;background:#b9bfc9;box-shadow:inset 0 .3mm .5mm rgba(0,0,0,.25)}
.logo{display:block;flex:none}.logo.mono,.water.mono{-webkit-mask-repeat:no-repeat;mask-repeat:no-repeat;-webkit-mask-position:center;mask-position:center;-webkit-mask-size:contain;mask-size:contain}
.logo.tile{background:#fff;border-radius:1.5mm;padding:.8mm}.logo img{width:100%;height:100%;object-fit:contain}
.brand{left:3mm;right:3mm;top:7.8mm;height:10mm;display:flex;align-items:center;justify-content:center;gap:1.8mm;color:#fff;text-align:left}
.brand .logo{width:9.6mm;height:9.6mm}.brand .logo.mono{background:#fff}
.co{font-family:Georgia,'Times New Roman',serif;text-transform:uppercase;min-width:0}
.co b{display:block;font-size:12.5pt;font-weight:700;line-height:1;letter-spacing:.02em}.co b.long{font-size:10pt}
.co span{display:block;font-size:6.6pt;line-height:1.25;letter-spacing:.11em;margin-top:.5mm}
.co span.long{font-size:5.3pt;letter-spacing:.05em}.co span.longest{font-size:4.6pt;letter-spacing:.03em}
.tagline{left:3mm;right:3mm;top:18.2mm;color:#dbe5f4;font-size:5.6pt;font-weight:600;letter-spacing:.14em;text-transform:uppercase;white-space:nowrap;display:flex;align-items:center;justify-content:center;gap:1.4mm}
.tagline:before,.tagline:after{content:"";width:3.4mm;height:.25mm;background:var(--c)}
.ring{left:14.2mm;top:22.3mm;width:25.6mm;height:25.6mm;border-radius:50%;padding:.9mm;background:conic-gradient(from 200deg,var(--c),color-mix(in srgb,var(--c) 30%,#fff),var(--c),var(--d),var(--c));box-shadow:0 1.8mm 3.4mm rgba(3,20,48,.3)}
.photo{width:100%;height:100%;border-radius:50%;border:.8mm solid #fff;background:#f1f5f9;overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:8pt;color:#94a3b8}
.photo img{width:100%;height:100%;object-fit:cover;object-position:top;border-radius:50%}
/* a faint mark of the company behind the details */
.water{display:block;left:13mm;top:55mm;width:28mm;height:22mm;opacity:.06}.water img{display:none}.water.mono{background:var(--d)}.water.tile{display:none}
.who{left:0;right:0;top:48.6mm}
.name{padding:0 2.5mm;font-size:10.8pt;font-weight:800;line-height:1.1;text-transform:uppercase;color:var(--d)}
.role{margin-top:.4mm;padding:0 2.5mm;font-size:7.2pt;font-weight:600;line-height:1.2;color:var(--c)}
.who .rule{display:block;margin:1.2mm auto 0}
.rule{width:6.6mm;height:.35mm;background:var(--c);border-radius:1mm}
.rows{margin-top:1.3mm;padding:0 5.5mm 0 7.2mm;text-align:left}
.row+.row{border-top:.15mm solid #e6eaf1}.row:first-child{align-items:center;padding-bottom:.6mm}.row:first-child b{flex:none;color:#fff;font-weight:800;letter-spacing:.07em;font-size:6.6pt;padding:.35mm 2.2mm;border-radius:3mm;background:linear-gradient(90deg,var(--d),var(--c))}
.row{display:flex;gap:1.2mm;padding:.3mm 0;font-size:5.9pt;line-height:1.18}
.row span{flex:none;width:15mm;color:#334155;text-transform:uppercase;font-size:5.2pt;padding-top:.15mm}.row i{flex:none;font-style:normal;color:#475569;margin-right:.6mm}
.row b{flex:1;min-width:0;font-weight:600;overflow-wrap:anywhere}
.tight .who{top:48mm}.tight .name{font-size:8.6pt}.tight .role{font-size:6.2pt}.tight .rule{margin-top:.7mm}.tight .rows{margin-top:.8mm}.tight .row{font-size:5.4pt;padding:.12mm 0}
.sign{left:7.2mm;top:79.4mm;width:14.2mm;border-top:.25mm solid #475569;padding-top:.6mm;font-size:4.4pt;font-weight:600;text-transform:uppercase;white-space:nowrap;color:#334155;display:flex;justify-content:center}
.initial{right:2.8mm;bottom:1.6mm;font:400 15pt Georgia,serif;color:var(--c);opacity:.75}
.face{left:4.5mm;right:4.5mm;top:6.6mm;height:59.4mm;display:flex;flex-direction:column;align-items:center;justify-content:space-evenly}
.face>*{flex:none}
.crest{width:100%;height:10.5mm;display:flex;align-items:center;justify-content:center}
.crest .logo{width:22mm;height:10.5mm}.crest .logo.mono{background:var(--d)}.crest b{font-size:9pt;color:var(--d);text-transform:uppercase}
.note{max-height:12mm;overflow:hidden;font-size:5.9pt;line-height:1.38;color:#1e293b}
.sos{display:flex;align-items:center;justify-content:center;gap:1.8mm;text-align:left}
.sos i{flex:none;width:5.5mm;height:5.5mm;border-radius:1.2mm;background:color-mix(in srgb,var(--c) 14%,#fff);color:var(--c);display:flex;align-items:center;justify-content:center}.sos i svg{width:3.2mm;height:3.2mm}
.sos small{display:block;font-size:5.4pt;line-height:1.3;text-transform:uppercase;color:var(--c);font-weight:700}.sos b{display:block;font-size:6.8pt;line-height:1.25}
.qr{width:19mm;height:19mm;padding:.9mm;background:#fff;border:.45mm solid #cbd5e1;border-radius:1.6mm}.qr svg{display:block;width:100%;height:100%}
.contacts{left:11mm;right:2.5mm;top:69.4mm;bottom:1.8mm;display:flex;flex-direction:column;justify-content:center;gap:1.4mm;text-align:left;color:#fff;font-size:5.3pt;line-height:1.3}
.contacts.only{left:4mm;right:4mm;top:74mm;align-items:center;text-align:center}
.contacts div{display:flex;align-items:center;gap:1.6mm}.contacts svg{flex:none;width:2.6mm;height:2.6mm}.contacts span{min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow-wrap:anywhere}`;

/** The same card as a standalone page, for showing on screen. */
export const cardDocument = (card) => `<!doctype html><html><head><meta charset="utf-8"><base href="${esc(window.location.origin)}/"><style>${CSS}body{justify-content:center;align-content:center;padding:2mm}.pair{flex-wrap:wrap;justify-content:center}</style></head><body>${cardHtml(card)}</body></html>`;

/** Write the cards into an already opened window (opened on the click, so it is not blocked) and print once the pictures have loaded. */
export function printCards(win, cards) {
  win.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>ID cards</title><style>${CSS}</style></head><body>${cards.map(cardHtml).join('')}</body></html>`);
  win.document.close();
  const ready = [...win.document.images].map((img) => (img.complete ? null : new Promise((done) => { img.onload = done; img.onerror = done; })));
  Promise.all(ready).then(() => { win.focus(); win.print(); });
}
