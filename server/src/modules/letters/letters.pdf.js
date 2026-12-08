const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const htmlText = require('./letters.html');

// The PDF of an issued letter, drawn from the text stored on the letter (so it reads the same years later, whatever the template says now).
// It is on the company letterhead: the logo at the top of every page, the issuing office under it on the first page, and the company's
// legal name, registration line and every office at the foot of every page.
const INK = '#0f172a';
const GREY = '#64748b';
const LINE = '#cbd5e1';
const BLUE = '#105aa9';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (d) => {
  const x = new Date(d);
  return `${x.getUTCDate()} ${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
};

const PAGE = { width: 595.28, height: 841.89 };
const MARGIN = { top: 132, bottom: 128, left: 64, right: 64 };
const CONTENT_WIDTH = PAGE.width - MARGIN.left - MARGIN.right;
const BUNDLED_LOGO = path.join(__dirname, '..', '..', 'assets', 'delphic-letterhead-logo.png');

/**
 * The logo for a company's letterhead: the logo the company uploaded (a PNG / JPEG data URL), else, for the master workspace (Delphic Global),
 * the Delphic wordmark that ships with the app. Null = no logo (the company name is printed instead).
 */
function logoFor(org) {
  const url = org?.logo_url || '';
  const m = /^data:image\/(png|jpe?g);base64,([A-Za-z0-9+/=]+)$/i.exec(url);
  if (m) return Buffer.from(m[2], 'base64');
  if (org?.is_master_workspace && fs.existsSync(BUNDLED_LOGO)) return fs.readFileSync(BUNDLED_LOGO);
  return null;
}

function drawHeader(doc, { logo, companyName }) {
  const top = 30;
  if (logo) {
    try {
      doc.image(logo, (PAGE.width - 150) / 2, top, { fit: [150, 62], align: 'center' });
      return;
    } catch { /* an unreadable image falls back to the name */ }
  }
  doc.fillColor(BLUE).font('Helvetica-Bold').fontSize(18).text(companyName || '', MARGIN.left, top + 18, { width: CONTENT_WIDTH, align: 'center', lineBreak: false });
}

const PAGE_NO_GAP = 30; // the page number line under the footer
const FOOT = { name: 6.8, address: 6.4, gap: 8 };

/**
 * Where the footer's parts go: the legal name, the registration line and every office with its FULL address (wrapped, never cut),
 * in 2 or 3 columns; each row of offices is as tall as its longest address. Measured, so the page body stops above it.
 */
function footerLayout(doc, { head, companyName }) {
  const legal = head?.legal_name || companyName || '';
  const reg = head?.registration_info || '';
  const offices = head?.offices || [];
  const cols = offices.length <= 2 ? Math.max(offices.length, 1) : offices.length === 4 ? 2 : 3;
  const colWidth = CONTENT_WIDTH / cols;
  const textWidth = colWidth - 10;
  const cells = offices.map((o) => {
    const place = o.address || [o.city, o.country].filter(Boolean).join(', ');
    const mine = Boolean(head?.office?.id && o.id === head.office.id);
    doc.font(mine ? 'Helvetica-Bold' : 'Helvetica').fontSize(FOOT.name);
    const nameH = doc.heightOfString(o.name || ' ', { width: textWidth });
    doc.font('Helvetica').fontSize(FOOT.address);
    const placeH = place ? doc.heightOfString(place, { width: textWidth, lineGap: 0.6 }) : 0;
    return { o, place, mine, nameH, h: nameH + (place ? 1 + placeH : 0) };
  });
  const rows = [];
  for (let i = 0; i < cells.length; i += cols) rows.push(cells.slice(i, i + cols));
  const rowHeights = rows.map((r) => Math.max(...r.map((c) => c.h)) + 5);
  doc.font('Helvetica').fontSize(7);
  const regH = reg ? doc.heightOfString(reg, { width: CONTENT_WIDTH, align: 'center' }) + 3 : 0;
  const height = 6 + (legal ? 11 : 0) + regH + (rows.length ? 3 : 0) + rowHeights.reduce((a, h) => a + h, 0);
  return { legal, reg, regH, cols, colWidth, textWidth, rows, rowHeights, height };
}

/** The foot of a page: the legal name, the registration line and every office (the issuing one in bold), then the page number. */
function drawFooter(doc, { head, companyName, pageNo, pages }) {
  const f = footerLayout(doc, { head, companyName });
  const top = PAGE.height - PAGE_NO_GAP - f.height;
  doc.save().lineWidth(0.6).strokeColor(LINE).moveTo(MARGIN.left, top).lineTo(PAGE.width - MARGIN.right, top).stroke().restore();
  let y = top + 6;
  if (f.legal) { doc.fillColor(INK).font('Helvetica-Bold').fontSize(8.5).text(f.legal, MARGIN.left, y, { width: CONTENT_WIDTH, align: 'center', lineBreak: false }); y += 11; }
  if (f.reg) { doc.fillColor(GREY).font('Helvetica').fontSize(7).text(f.reg, MARGIN.left, y, { width: CONTENT_WIDTH, align: 'center' }); y += f.regH; }
  if (f.rows.length) y += 3;
  f.rows.forEach((row, r) => {
    row.forEach((c, i) => {
      const x = MARGIN.left + i * f.colWidth;
      doc.fillColor(c.mine ? INK : GREY).font(c.mine ? 'Helvetica-Bold' : 'Helvetica').fontSize(FOOT.name).text(c.o.name || '', x, y, { width: f.textWidth });
      if (c.place) doc.fillColor(GREY).font('Helvetica').fontSize(FOOT.address).text(c.place, x, y + c.nameH + 1, { width: f.textWidth, lineGap: 0.6 });
    });
    y += f.rowHeights[r];
  });
  doc.fillColor(GREY).font('Helvetica').fontSize(7.5).text(`Page ${pageNo} of ${pages}`, MARGIN.left, PAGE.height - 24, { width: CONTENT_WIDTH, align: 'right', lineBreak: false });
}

/** The page body's bottom margin: above the footer (which grows with long addresses), never less than the usual 128 pt. */
function bottomMarginFor(ctx) {
  const probe = new PDFDocument({ size: 'A4', autoFirstPage: true });
  const h = footerLayout(probe, ctx).height;
  probe.end();
  return Math.max(MARGIN.bottom, Math.ceil(PAGE_NO_GAP + h + 14));
}

/** Header, footer and the CANCELLED stamp on every page, once the pages are known (so the footer can say "Page 2 of 3"). */
function decoratePages(doc, ctx) {
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i += 1) {
    doc.switchToPage(range.start + i);
    const saved = { ...doc.page.margins };
    doc.page.margins = { top: 0, bottom: 0, left: 0, right: 0 }; // drawing in the margins must not start a new page
    drawHeader(doc, ctx);
    drawFooter(doc, { ...ctx, pageNo: i + 1, pages: range.count });
    if (ctx.cancelled) doc.save().rotate(-30, { origin: [300, 420] }).fillColor('#dc2626').opacity(0.18).font('Helvetica-Bold').fontSize(90).text('CANCELLED', 90, 380, { lineBreak: false }).restore();
    doc.page.margins = saved;
  }
}

/**
 * A signed letter: the signatory's saved signature under "Yours sincerely,", the company stamp beside it (when asked) and a small
 * "Digitally signed by ... on ..." line. `signing` = { signature: Buffer, stamp: Buffer | null, signedBy, signedOn: Date }.
 */
function drawSignature(doc, signing) {
  const top = doc.y + 6;
  let height = 0;
  try {
    doc.image(signing.signature, MARGIN.left, top, { fit: [150, 48], align: 'left', valign: 'bottom' });
    height = 48;
  } catch { /* an unreadable signature image leaves the space blank */ }
  if (signing.stamp) {
    try { doc.image(signing.stamp, MARGIN.left + 225, top - 16, { fit: [78, 78] }); } catch { /* no stamp */ }
  }
  const lineY = top + Math.max(height, 40) + 3;
  doc.fillColor(GREY).font('Helvetica').fontSize(7).text(`Digitally signed by ${signing.signedBy || 'the signatory'} on ${longDate(signing.signedOn || new Date())}`, MARGIN.left, lineY, { lineBreak: false });
  doc.fontSize(10.5);
  doc.x = MARGIN.left;
  doc.y = lineY + 13;
}

/** The signature of the person the letter is for. `accepted` = { signature: Buffer, name, signedOn: Date }. */
function drawAcceptance(doc, accepted) {
  doc.moveDown(1.6);
  if (doc.y + 120 > doc.page.height - doc.page.margins.bottom) doc.addPage();
  doc.font('Helvetica').fontSize(10.5).fillColor(INK).text('Accepted and signed,', MARGIN.left);
  const top = doc.y + 6;
  try { doc.image(accepted.signature, MARGIN.left, top, { fit: [150, 48], align: 'left', valign: 'bottom' }); } catch { /* an unreadable signature image leaves the space blank */ }
  const lineY = top + 51;
  doc.fillColor(GREY).font('Helvetica').fontSize(7).text(`Digitally signed by ${accepted.name} on ${longDate(accepted.signedOn || new Date())}`, MARGIN.left, lineY, { lineBreak: false });
  doc.x = MARGIN.left;
  doc.y = lineY + 13;
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(INK).text(accepted.name, MARGIN.left);
}

function letterPdf(letter, { companyName = '', logo = null, signing = null, accepted = null } = {}) {
  return new Promise((resolve, reject) => {
    const head = letter.letterhead || null;
    const margins = { ...MARGIN, bottom: bottomMarginFor({ head, companyName }) };
    const doc = new PDFDocument({ size: 'A4', bufferPages: true, margins, info: { Title: `${letter.kind} letter ${letter.serial_number}` } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const officeName = head?.office?.name || null;

    // Ref, date and the issuing office
    const top = doc.y;
    doc.fillColor(GREY).font('Helvetica').fontSize(10).text('Ref:', MARGIN.left, top, { continued: true }).fillColor(INK).font('Helvetica-Bold').text(` ${letter.serial_number}`);
    // the date sits at the right edge: label and value are placed by their measured widths (a continued right-aligned text overlaps itself)
    const dateText = longDate(letter.issued_on);
    doc.font('Helvetica-Bold').fontSize(10);
    const dateWidth = doc.widthOfString(dateText);
    doc.font('Helvetica').fontSize(10);
    const labelWidth = doc.widthOfString('Date: ');
    const dateX = PAGE.width - MARGIN.right - dateWidth - labelWidth;
    doc.fillColor(GREY).font('Helvetica').fontSize(10).text('Date: ', dateX, top, { lineBreak: false });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(10).text(dateText, dateX + labelWidth, top, { lineBreak: false });
    doc.x = MARGIN.left;
    doc.y = top + 15;
    if (officeName) {
      doc.fillColor(GREY).font('Helvetica').fontSize(10).text('Office:', MARGIN.left, doc.y, { continued: true }).fillColor(INK).font('Helvetica-Bold').text(` ${officeName}${head?.legal_name ? ` · ${head.legal_name}` : ''}`);
    }
    doc.x = MARGIN.left;
    doc.moveDown(1.4);

    doc.fillColor(INK).font('Helvetica-Bold').fontSize(10.5).text(letter.recipient_name);
    if (letter.recipient_address) doc.font('Helvetica').fontSize(10).fillColor(GREY).text(letter.recipient_address);
    doc.moveDown(1);

    if (letter.subject) doc.fillColor(INK).font('Helvetica-Bold').fontSize(11).text(`Sub: ${letter.subject}`).moveDown(0.9);

    doc.fillColor(INK).font('Helvetica').fontSize(10.5);
    if (htmlText.isHtml(letter.body)) {
      // written in the rich-text editor: bold, italic, underline, headings, lists, links, dividers
      htmlText.drawBlocks(doc, letter.body, { ink: INK, blue: BLUE, line: LINE, left: MARGIN.left, width: CONTENT_WIDTH });
      doc.fillColor(INK).font('Helvetica').fontSize(10.5);
    } else {
      for (const paragraph of String(letter.body).split(/\n{2,}/)) {
        doc.text(paragraph, { align: 'left', lineGap: 3 });
        doc.moveDown(0.8);
      }
    }

    if (letter.signatory_name || letter.signatory_title || signing) {
      doc.moveDown(1.5);
      // the sign-off, the signature (and stamp) and the name stay together on one page
      const blockHeight = signing ? 150 : 90;
      if (doc.y + blockHeight > doc.page.height - doc.page.margins.bottom) doc.addPage();
      doc.font('Helvetica').fillColor(INK).text('Yours sincerely,', MARGIN.left);
      if (signing) drawSignature(doc, signing);
      else doc.moveDown(2.2);
      const name = letter.signatory_name || signing?.signedBy;
      if (name) doc.font('Helvetica-Bold').fillColor(INK).text(name, MARGIN.left);
      if (letter.signatory_title) doc.font('Helvetica').fillColor(GREY).text(letter.signatory_title, MARGIN.left);
      doc.font('Helvetica').fillColor(GREY).text(head?.legal_name || companyName, MARGIN.left);
    }

    if (accepted) drawAcceptance(doc, accepted);

    decoratePages(doc, { logo, companyName, head, cancelled: letter.status === 'cancelled' });
    doc.end();
  });
}

module.exports = { letterPdf, logoFor };
