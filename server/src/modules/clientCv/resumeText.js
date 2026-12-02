const fs = require('fs');
const JSZip = require('jszip');

// The plain text of a candidate's resume (PDF or Word .docx), for the client-CV feature. Everything the CV may say has to be found
// in this text (or in the profile), so a resume with no readable text - a scanned picture - is refused instead of guessed at.

const MAX_CHARS = 30000;
const MIN_CHARS = 80;

const NBSP = new RegExp(String.fromCharCode(160), 'g'); // a non-breaking space, as a plain space
const clean = (text) => String(text || '').replace(NBSP, ' ').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

// pdfjs prints "Cannot polyfill DOMMatrix" style warnings on load in Node (it only needs them to draw pages); text extraction does not.
let pdfjsCache;
function loadPdfjs() {
  if (pdfjsCache) return pdfjsCache;
  const log = console.log;
  const warn = console.warn;
  console.log = () => {};
  console.warn = () => {};
  try {
    pdfjsCache = require('pdfjs-dist/legacy/build/pdf.js');
  } finally {
    console.log = log;
    console.warn = warn;
  }
  return pdfjsCache;
}

async function pdfText(buffer) {
  const pdfjs = loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(buffer), useSystemFonts: true, isEvalSupported: false, disableFontFace: true, verbosity: 0 });
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= Math.min(pdf.numPages, 12); i += 1) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    let line = '';
    let out = '';
    for (const item of content.items) {
      line += item.str;
      if (item.hasEOL) { out += `${line}\n`; line = ''; } else line += ' ';
    }
    pages.push(out + line);
  }
  await pdf.destroy();
  return pages.join('\n');
}

const XML_ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };

async function docxText(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const entry = zip.file('word/document.xml');
  if (!entry) throw new Error('not_docx');
  const xml = await entry.async('string');
  return xml
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\/>/g, ' ')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m]);
}

/** { text } for a readable PDF / .docx on disk, else { error } with a reason the screen can say in plain words. */
async function extractResumeText({ diskPath, ext }) {
  try {
    const buffer = await fs.promises.readFile(diskPath);
    let raw;
    if (ext === '.pdf') raw = await pdfText(buffer);
    else if (ext === '.docx') raw = await docxText(buffer);
    else return { error: 'resume_format', message: 'The client CV is made from a PDF or Word (.docx) resume. Save the resume in one of those and upload it again.' };
    const text = clean(raw).slice(0, MAX_CHARS);
    if (text.length < MIN_CHARS) return { error: 'resume_unreadable', message: 'The resume has no readable text (it may be a scanned picture). Upload a text PDF or a Word file.' };
    return { text };
  } catch {
    return { error: 'resume_unreadable', message: 'The resume could not be read. Upload it again as a PDF or a Word (.docx) file.' };
  }
}

module.exports = { extractResumeText };
