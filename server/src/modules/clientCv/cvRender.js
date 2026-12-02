const PDFDocument = require('pdfkit');
const JSZip = require('jszip');

// The client-CV template, in PDF (to send) and Word (to edit). One column, standard headings, no tables, no pictures: an applicant
// tracking system reads it in order. The candidate's own contact details are never printed (the client reaches the candidate
// through the company). Skills and wording that match the job are shown in bold green; the footer says who prepared it.

const COLORS = { navy: '#12457A', green: '#157347', gray: '#5B6677', text: '#1F2937', line: '#D5DCE6' };
const DOCX_COLORS = { navy: '12457A', green: '157347', gray: '5B6677', text: '1F2937' };
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Splits `text` into [{ t, hit }] where hit marks a word / phrase from `terms` (whole words only, any case). */
function segments(text, terms) {
  const list = [...new Set((terms || []).filter(Boolean))].sort((a, b) => b.length - a.length);
  const s = String(text || '');
  if (!list.length || !s) return [{ t: s, hit: false }];
  const re = new RegExp(`(?<![A-Za-z0-9+#.])(?:${list.map(escapeRe).join('|')})(?![A-Za-z0-9+#])`, 'gi');
  const out = [];
  let last = 0;
  let m = re.exec(s);
  while (m) {
    if (m.index > last) out.push({ t: s.slice(last, m.index), hit: false });
    out.push({ t: m[0], hit: true });
    last = m.index + m[0].length;
    m = re.exec(s);
  }
  if (last < s.length) out.push({ t: s.slice(last), hit: false });
  return out.length ? out : [{ t: s, hit: false }];
}

// ---------------------------------------------------------------- PDF

function pdfRich(doc, text, terms, size, extra = {}) {
  const parts = segments(text, terms);
  parts.forEach((p, i) => {
    doc.font(p.hit ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(p.hit ? COLORS.green : COLORS.text);
    doc.text(p.t, { ...(i === 0 ? extra : {}), continued: i < parts.length - 1 });
  });
}

function pdfHeading(doc, title) {
  doc.moveDown(0.7);
  if (doc.y > doc.page.height - 120) doc.addPage();
  doc.font('Helvetica-Bold').fontSize(10.5).fillColor(COLORS.navy).text(title.toUpperCase(), { characterSpacing: 0.8 });
  const y = doc.y + 1;
  doc.moveTo(doc.page.margins.left, y).lineTo(doc.page.width - doc.page.margins.right, y).lineWidth(0.7).strokeColor(COLORS.line).stroke();
  doc.moveDown(0.45);
}

function pdfBullets(doc, bullets, terms) {
  for (const b of bullets || []) {
    if (doc.y > doc.page.height - 90) doc.addPage();
    const y = doc.y;
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.navy).text('•', doc.page.margins.left + 4, y, { lineBreak: false });
    doc.x = doc.page.margins.left + 16;
    doc.y = y;
    pdfRich(doc, b, terms, 10, { width: doc.page.width - doc.page.margins.right - doc.page.margins.left - 16, lineGap: 1.5 });
    doc.x = doc.page.margins.left;
    doc.moveDown(0.15);
  }
}

function renderPdf({ cv, orgName, highlights = [] }) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: { top: 48, bottom: 56, left: 50, right: 50 }, bufferPages: true, info: { Title: `${cv.name || 'Candidate'} - Profile`, Author: orgName || 'Delphic' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const innerWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    // header
    doc.font('Helvetica-Bold').fontSize(22).fillColor(COLORS.navy).text(cv.name || 'Candidate');
    if (cv.headline) doc.font('Helvetica').fontSize(11).fillColor(COLORS.gray).text(cv.headline, { lineGap: 1 });
    const hy = doc.y + 5;
    doc.moveTo(doc.page.margins.left, hy).lineTo(doc.page.width - doc.page.margins.right, hy).lineWidth(2).strokeColor(COLORS.navy).stroke();
    doc.y = hy + 4;

    if (cv.summary) {
      pdfHeading(doc, 'Professional summary');
      pdfRich(doc, cv.summary, highlights, 10.5, { width: innerWidth, lineGap: 2 });
    }

    const skills = (cv.skills || []).filter((g) => (g.items || []).length);
    if (skills.length) {
      pdfHeading(doc, 'Core skills');
      for (const g of skills) {
        if (doc.y > doc.page.height - 90) doc.addPage();
        doc.font('Helvetica-Bold').fontSize(10).fillColor(COLORS.gray).text(`${g.group || 'Skills'}:  `, { continued: true, width: innerWidth });
        const items = g.items.join('  •  ');
        const parts = segments(items, highlights);
        parts.forEach((p, i) => {
          doc.font(p.hit ? 'Helvetica-Bold' : 'Helvetica').fontSize(10).fillColor(p.hit ? COLORS.green : COLORS.text).text(p.t, { continued: i < parts.length - 1 });
        });
        doc.moveDown(0.2);
      }
      if (highlights.length) doc.font('Helvetica-Oblique').fontSize(8).fillColor(COLORS.gray).text('Skills in bold green match this role.', { width: innerWidth });
    }

    if ((cv.experience || []).length) {
      pdfHeading(doc, 'Professional experience');
      for (const e of cv.experience) {
        if (doc.y > doc.page.height - 110) doc.addPage();
        const top = doc.y;
        doc.font('Helvetica-Bold').fontSize(11).fillColor(COLORS.text).text(e.title || '', doc.page.margins.left, top, { width: innerWidth - 120, continued: false });
        const afterTitle = doc.y;
        if (e.period) doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.gray).text(e.period, doc.page.margins.left + innerWidth - 120, top, { width: 120, align: 'right' });
        doc.y = afterTitle;
        const sub = [e.company, e.location].filter(Boolean).join('  |  ');
        if (sub) doc.font('Helvetica-Oblique').fontSize(10).fillColor(COLORS.gray).text(sub, doc.page.margins.left, doc.y, { width: innerWidth });
        doc.moveDown(0.25);
        pdfBullets(doc, e.bullets, highlights);
        doc.moveDown(0.35);
      }
    }

    if ((cv.projects || []).length) {
      pdfHeading(doc, 'Key projects');
      for (const p of cv.projects) {
        if (doc.y > doc.page.height - 100) doc.addPage();
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(COLORS.text).text(p.name || 'Project', doc.page.margins.left, doc.y, { width: innerWidth });
        if (p.description) pdfRich(doc, p.description, highlights, 10, { width: innerWidth, lineGap: 1.5 });
        pdfBullets(doc, p.bullets, highlights);
        doc.moveDown(0.3);
      }
    }

    if ((cv.education || []).length) {
      pdfHeading(doc, 'Education');
      for (const e of cv.education) {
        if (doc.y > doc.page.height - 80) doc.addPage();
        const top = doc.y;
        doc.font('Helvetica-Bold').fontSize(10.5).fillColor(COLORS.text).text(e.degree || '', doc.page.margins.left, top, { width: innerWidth - 80 });
        const after = doc.y;
        if (e.year) doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.gray).text(String(e.year), doc.page.margins.left + innerWidth - 80, top, { width: 80, align: 'right' });
        doc.y = after;
        if (e.institution) doc.font('Helvetica').fontSize(10).fillColor(COLORS.gray).text(e.institution, doc.page.margins.left, doc.y, { width: innerWidth });
        doc.moveDown(0.25);
      }
    }

    const extras = [['Certifications', cv.certifications], ['Achievements', cv.achievements]].filter(([, list]) => (list || []).length);
    for (const [title, list] of extras) {
      pdfHeading(doc, title);
      pdfBullets(doc, list, highlights);
    }

    // footer on every page
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      doc.switchToPage(range.start + i);
      const y = doc.page.height - 36;
      // The footer sits inside the bottom margin; pdfkit adds a page for any text written there unless the margin is lifted first.
      const bottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc.font('Helvetica').fontSize(8).fillColor(COLORS.gray);
      doc.text(`Prepared by ${orgName || 'Delphic'}  |  Confidential`, doc.page.margins.left, y, { width: innerWidth / 2, lineBreak: false });
      doc.text(`Page ${i + 1} of ${range.count}`, doc.page.margins.left + innerWidth / 2, y, { width: innerWidth / 2, align: 'right', lineBreak: false });
      doc.page.margins.bottom = bottom;
    }
    doc.end();
  });
}

// ---------------------------------------------------------------- Word (.docx)

const xml = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const run = (text, { bold = false, italic = false, color = DOCX_COLORS.text, size = 21 } = {}) =>
  `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}<w:color w:val="${color}"/><w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const tab = () => '<w:r><w:tab/></w:r>';
const para = (runs, { after = 60, before = 0, indent = 0, hanging = 0, border = null, tabRight = false } = {}) =>
  `<w:p><w:pPr>${tabRight ? '<w:tabs><w:tab w:val="right" w:pos="9906"/></w:tabs>' : ''}${border ? `<w:pBdr><w:bottom w:val="single" w:sz="${border.size}" w:space="1" w:color="${border.color}"/></w:pBdr>` : ''}<w:spacing w:before="${before}" w:after="${after}"/>${indent ? `<w:ind w:left="${indent}" w:hanging="${hanging}"/>` : ''}</w:pPr>${runs}</w:p>`;
const richRuns = (text, terms, size = 21) => segments(text, terms).map((p) => run(p.t, p.hit ? { bold: true, color: DOCX_COLORS.green, size } : { size })).join('');
const heading = (title) => para(run(title.toUpperCase(), { bold: true, color: DOCX_COLORS.navy, size: 21 }), { before: 200, after: 80, border: { size: 6, color: 'D5DCE6' } });
const bulletPara = (text, terms) => para(run('•  ', { color: DOCX_COLORS.navy }) + richRuns(text, terms, 20), { indent: 360, hanging: 240, after: 30 });

async function renderDocx({ cv, orgName, highlights = [] }) {
  const body = [];
  body.push(para(run(cv.name || 'Candidate', { bold: true, color: DOCX_COLORS.navy, size: 44 }), { after: 20 }));
  if (cv.headline) body.push(para(run(cv.headline, { color: DOCX_COLORS.gray, size: 22 }), { after: 60, border: { size: 18, color: DOCX_COLORS.navy } }));
  if (cv.summary) { body.push(heading('Professional summary')); body.push(para(richRuns(cv.summary, highlights, 21), { after: 60 })); }

  const skills = (cv.skills || []).filter((g) => (g.items || []).length);
  if (skills.length) {
    body.push(heading('Core skills'));
    for (const g of skills) body.push(para(run(`${g.group || 'Skills'}:  `, { bold: true, color: DOCX_COLORS.gray, size: 20 }) + richRuns(g.items.join('  •  '), highlights, 20), { after: 40 }));
    if (highlights.length) body.push(para(run('Skills in bold green match this role.', { italic: true, color: DOCX_COLORS.gray, size: 16 }), { after: 40 }));
  }
  if ((cv.experience || []).length) {
    body.push(heading('Professional experience'));
    for (const e of cv.experience) {
      body.push(para(run(e.title || '', { bold: true, size: 22 }) + (e.period ? tab() + run(e.period, { color: DOCX_COLORS.gray, size: 19 }) : ''), { before: 80, after: 10, tabRight: true }));
      const sub = [e.company, e.location].filter(Boolean).join('  |  ');
      if (sub) body.push(para(run(sub, { italic: true, color: DOCX_COLORS.gray, size: 20 }), { after: 40 }));
      for (const b of e.bullets || []) body.push(bulletPara(b, highlights));
    }
  }
  if ((cv.projects || []).length) {
    body.push(heading('Key projects'));
    for (const p of cv.projects) {
      body.push(para(run(p.name || 'Project', { bold: true, size: 21 }), { before: 60, after: 20 }));
      if (p.description) body.push(para(richRuns(p.description, highlights, 20), { after: 30 }));
      for (const b of p.bullets || []) body.push(bulletPara(b, highlights));
    }
  }
  if ((cv.education || []).length) {
    body.push(heading('Education'));
    for (const e of cv.education) {
      body.push(para(run(e.degree || '', { bold: true }) + (e.year ? tab() + run(String(e.year), { color: DOCX_COLORS.gray, size: 19 }) : ''), { before: 40, after: 10, tabRight: true }));
      if (e.institution) body.push(para(run(e.institution, { color: DOCX_COLORS.gray, size: 20 }), { after: 30 }));
    }
  }
  for (const [title, list] of [['Certifications', cv.certifications], ['Achievements', cv.achievements]]) {
    if (!(list || []).length) continue;
    body.push(heading(title));
    for (const b of list) body.push(bulletPara(b, highlights));
  }
  body.push(para(run(`Prepared by ${orgName || 'Delphic'}  |  Confidential`, { italic: true, color: DOCX_COLORS.gray, size: 16 }), { before: 240 }));

  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="21"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>';
  const zip = new JSZip();
  const NO_FOLDERS = { createFolders: false }; // plain file entries only, like Word writes them
  zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>', NO_FOLDERS);
  zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>', NO_FOLDERS);
  zip.file('word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>', NO_FOLDERS);
  zip.file('word/document.xml', document, NO_FOLDERS);
  zip.file('word/styles.xml', styles, NO_FOLDERS);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

module.exports = { renderPdf, renderDocx, segments };
