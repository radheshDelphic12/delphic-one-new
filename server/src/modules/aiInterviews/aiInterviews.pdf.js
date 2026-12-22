// The AI interview result as a PDF: everything the team sees in the result panel, plus still pictures from the recording.
const PDFDocument = require('pdfkit');

const BLUE = '#105aa9';
const GREY = '#64748b';
const DARK = '#0f172a';
const LINE = '#e2e8f0';
const LEFT = 40;
const WIDTH = 515;
const OUTCOME = { pass: 'Pass', borderline: 'Borderline', below_pass: 'Below pass', pending_review: 'Needs review' };
const OUTCOME_COLOR = { pass: '#15803d', borderline: '#b45309', below_pass: '#dc2626', pending_review: '#b45309' };
const SECTION = { role: 'Role', aptitude: 'Aptitude' };
const WARNINGS = {
  no_face: 'Face not visible', multiple_faces: 'More than one face', eyes_away: 'Eyes away from the screen', looking_down: 'Looking down',
  noise: 'Background noise', screen_share_stopped: 'Screen share stopped',
};

// The built-in PDF fonts only hold Western characters; anything else would print as noise, so common signs are spelled out.
const clean = (v) => String(v ?? '')
  .replace(/₹/g, 'Rs. ').replace(/[→⇒]/g, '->').replace(/≥/g, '>=').replace(/≤/g, '<=').replace(/−/g, '-')
  .replace(/\r/g, '').replace(/\t/g, ' ')
  .replace(/[^\n\x20-\x7e\xa0-\xff\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u2026\u20ac\u2122]/g, '?');

const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-');
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const round = (n) => Math.round(n * 100) / 100;

const bottom = (doc) => doc.page.height - doc.page.margins.bottom;
const room = (doc, height) => { if (doc.y + height > bottom(doc)) doc.addPage(); };

function text(doc, value, { size = 10, color = DARK, font = 'Helvetica', x = LEFT, width = WIDTH, gap = 0.2, ...rest } = {}) {
  doc.font(font).fontSize(size).fillColor(color).text(clean(value), x, doc.y, { width, ...rest });
  if (gap) doc.moveDown(gap);
}

function heading(doc, value) {
  room(doc, 60); // a heading never sits alone at the foot of a page
  doc.moveDown(0.7);
  text(doc, value.toUpperCase(), { size: 9, color: BLUE, font: 'Helvetica-Bold', gap: 0, characterSpacing: 0.6 });
  doc.moveTo(LEFT, doc.y + 2).lineTo(LEFT + WIDTH, doc.y + 2).strokeColor(LINE).stroke();
  doc.moveDown(0.5);
}

function bullets(doc, items) {
  for (const item of items) text(doc, `•  ${item}`, { x: LEFT + 6, width: WIDTH - 6 });
}

function pairs(doc, items) {
  for (let i = 0; i < items.length; i += 2) {
    const row = [items[i], items[i + 1]].filter(Boolean);
    doc.font('Helvetica-Bold').fontSize(9);
    const height = Math.max(...row.map(([, v]) => doc.heightOfString(clean(v || '-'), { width: 170 }))) + 4;
    room(doc, height);
    const y = doc.y;
    row.forEach(([label, value], col) => {
      const x = LEFT + col * 265;
      doc.font('Helvetica').fontSize(9).fillColor(GREY).text(label, x, y, { width: 80 });
      doc.font('Helvetica-Bold').fillColor(DARK).text(clean(value || '-'), x + 82, y, { width: 170 });
    });
    doc.x = LEFT;
    doc.y = y + height;
  }
}

function marksSheet(doc, parameters, passMark) {
  const weightSum = parameters.reduce((s, p) => s + (Number(p.weight) || 0), 0) || 1;
  const rows = parameters.map((p) => {
    const max = p.max_points ?? round(((Number(p.weight) || 0) / weightSum) * 100);
    return { label: p.label, scored: p.scored !== false, score: p.score, max, got: p.points ?? round((p.score / 10) * max) };
  });
  const line = (cells, { bold = false, color = DARK } = {}) => {
    room(doc, 18);
    const y = doc.y;
    const cols = [[LEFT, 215, 'left'], [260, 80, 'right'], [350, 100, 'right'], [455, 100, 'right']];
    cells.forEach((c, i) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(color).text(clean(c), cols[i][0], y, { width: cols[i][1], align: cols[i][2], lineBreak: false }));
    doc.x = LEFT;
    doc.y = y + 15;
    doc.moveTo(LEFT, doc.y - 3).lineTo(LEFT + WIDTH, doc.y - 3).strokeColor(LINE).stroke();
  };
  line(['Section', 'Score', 'Maximum marks', 'Marks obtained'], { bold: true, color: GREY });
  for (const r of rows) line([r.label, r.scored ? `${r.score} / 10` : 'Not scored', r.scored ? r.max : '-', r.scored ? r.got : '-']);
  line(['Total', '', round(rows.reduce((s, r) => s + r.max * (r.scored ? 1 : 0), 0)), round(rows.reduce((s, r) => s + (r.scored ? r.got : 0), 0))], { bold: true });
  text(doc, `Pass mark ${passMark} out of 100`, { size: 8.5, color: GREY });
}

function screenshots(doc, frames, partCount) {
  const cell = { w: 252, h: 142, gap: 11, caption: 16 };
  doc.addPage(); // the pictures get pages of their own
  heading(doc, `Screenshots from the recording (${frames.length})`);
  text(doc, 'Taken at random moments spread over the whole interview. The time under each picture is counted from the start of the recording.', { size: 8.5, color: GREY, gap: 0.6 });
  let y = doc.y;
  frames.forEach((f, i) => {
    const col = i % 2;
    if (col === 0 && i > 0) y += cell.h + cell.caption + cell.gap;
    if (col === 0 && y + cell.h + cell.caption > bottom(doc)) { doc.addPage(); y = doc.page.margins.top; }
    const x = LEFT + col * (cell.w + cell.gap);
    doc.rect(x, y, cell.w, cell.h).fill('#0f172a');
    doc.image(f.jpeg, x, y, { fit: [cell.w, cell.h], align: 'center', valign: 'center' });
    doc.font('Helvetica').fontSize(8.5).fillColor(GREY).text(`${partCount > 1 ? `Part ${f.part + 1}, ` : ''}${clock(f.at)}`, x, y + cell.h + 3, { width: cell.w, align: 'center', lineBreak: false });
  });
}

/**
 * `data`: { review (the team view with transcript and scores), org_name, role_title, client_name, candidate_email, started_at,
 * integrity, feedback: [{ name, feedback, at }], frames: [{ part, at, jpeg }], frames_note, part_count }
 */
function interviewReportPdf(data, { compress = true } = {}) {
  const r = data.review;
  const scores = r.scores || {};
  const doc = new PDFDocument({ size: 'A4', margin: LEFT, bufferPages: true, compress, info: { Title: clean(`AI interview report - ${r.candidate_name}`) } });
  const chunks = [];
  const done = new Promise((resolve, reject) => { doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });

  text(doc, 'AI Interview Report', { size: 18, color: BLUE, font: 'Helvetica-Bold', gap: 0 });
  text(doc, `${data.org_name ? `${data.org_name} - ` : ''}generated ${when(new Date())}`, { color: GREY, gap: 0 });
  doc.moveTo(LEFT, doc.y + 4).lineTo(LEFT + WIDTH, doc.y + 4).lineWidth(2).strokeColor(BLUE).stroke().lineWidth(1);
  doc.moveDown(0.9);

  pairs(doc, [
    ['Candidate', r.candidate_name], ['Email', data.candidate_email],
    ['Role', data.role_title], ['Client', data.client_name],
    ['Sent by', r.created_by_name], ['Sent on', when(r.invited_at)],
    ['Started', when(data.started_at)], ['Finished', when(r.completed_at)],
    ['Level', scores.level ? `${scores.level.label}${scores.level.years != null ? ` (${scores.level.years} yrs)` : ''}` : null],
  ]);

  heading(doc, 'Result');
  text(doc, r.score_percent != null ? `${r.score_percent}%` : 'No AI score', { size: 22, font: 'Helvetica-Bold', gap: 0 });
  text(doc, `Pass mark ${r.pass_percentage}%`, { size: 9, color: GREY });
  if (r.outcome) text(doc, `AI result: ${OUTCOME[r.outcome]}`, { font: 'Helvetica-Bold', color: OUTCOME_COLOR[r.outcome] });
  if (r.override_outcome) {
    text(doc, `Decision by the team: ${OUTCOME[r.override_outcome]}`, { font: 'Helvetica-Bold', color: OUTCOME_COLOR[r.override_outcome] });
    text(doc, `${r.override_by_name || 'A team member'}, ${when(r.override_at)}: ${r.override_reason || ''}`, { size: 9, color: GREY });
  }
  if (scores.decision_reason) text(doc, `Why: ${scores.decision_reason}`);
  if (!r.scores) text(doc, 'The AI could not score this interview. Every answer is in the transcript below.', { color: '#b45309' });
  if (scores.summary) text(doc, scores.summary);

  const parameters = scores.parameters || [];
  if (parameters.length) {
    heading(doc, 'Marks sheet');
    marksSheet(doc, parameters, r.pass_percentage);
    heading(doc, 'Section-wise remarks');
    for (const p of parameters) {
      room(doc, 40);
      text(doc, `${p.label} - ${p.scored !== false ? `${p.score}/10` : 'Not scored'}`, { font: 'Helvetica-Bold', gap: 0 });
      if (p.summary) text(doc, p.summary, { size: 9, gap: 0 });
      if (p.evidence) text(doc, `“${p.evidence}”`, { size: 9, color: GREY, font: 'Helvetica-Oblique', gap: 0 });
      doc.moveDown(0.4);
    }
  }
  if (scores.communication_detail?.length) {
    heading(doc, 'How communication was judged');
    for (const d of scores.communication_detail) text(doc, `${d.key.charAt(0).toUpperCase()}${d.key.slice(1)} - ${d.score}/10${d.note ? `: ${d.note}` : ''}`, { size: 9 });
    const f = scores.answer_facts;
    if (f) text(doc, `Counted from the answers: ${f.answers} answers, ${f.average_words} words on average, ${f.very_short} very short, ${f.skipped} not answered in time.`, { size: 8.5, color: GREY });
  }
  if (scores.strengths?.length) { heading(doc, 'Strengths'); bullets(doc, scores.strengths); }
  if (scores.red_flags?.length) { heading(doc, 'Red flags'); bullets(doc, scores.red_flags); }

  const i = data.integrity;
  const events = [
    i.tab_switches && `Left the interview page: ${i.tab_switches}`, i.copy_paste && `Copy / paste blocked: ${i.copy_paste}`,
    i.camera_off && `Camera turned off: ${i.camera_off}`, i.multiple_displays && `Second display connected: ${i.multiple_displays}`,
    ...Object.entries(i.proctor || {}).filter(([, n]) => n > 0).map(([k, n]) => `${WARNINGS[k] || k}: ${n}`),
    i.monitoring_off && 'Face watching could not run in the candidate’s browser',
  ].filter(Boolean);
  heading(doc, 'Logged during the interview');
  if (events.length) bullets(doc, events);
  else text(doc, 'Nothing was logged.', { color: GREY });

  if (data.feedback.length) {
    heading(doc, 'Feedback from the team');
    for (const n of data.feedback) {
      text(doc, n.feedback, { gap: 0 });
      text(doc, `${n.name}, ${when(n.at)}`, { size: 8.5, color: GREY, gap: 0.5 });
    }
  }

  heading(doc, 'Transcript');
  const transcript = Array.isArray(r.transcript) ? r.transcript : [];
  if (!transcript.length) text(doc, 'No answers were recorded.', { color: GREY });
  for (const t of transcript) {
    room(doc, 28);
    if (t.role === 'ai') {
      const label = t.kind === 'follow_up' ? 'Follow-up' : `Q${t.question_index}`;
      text(doc, `${label}${t.section ? ` (${SECTION[t.section] || t.section})` : ''}: ${t.text}`, { font: 'Helvetica-Bold', size: 9.5 });
    } else {
      text(doc, t.text, { size: 9.5, x: LEFT + 14, width: WIDTH - 14, gap: 0.6 });
    }
  }

  if (data.frames.length) screenshots(doc, data.frames, data.part_count);
  else {
    heading(doc, 'Screenshots from the recording');
    text(doc, data.frames_note, { color: GREY });
  }

  const pages = doc.bufferedPageRange();
  for (let p = pages.start; p < pages.start + pages.count; p += 1) {
    doc.switchToPage(p);
    const margin = doc.page.margins.bottom;
    doc.page.margins.bottom = 0; // writing below the margin would otherwise open a new page
    doc.font('Helvetica').fontSize(8).fillColor('#94a3b8').text(clean(`Confidential - ${r.candidate_name} - page ${p + 1} of ${pages.count}`), LEFT, doc.page.height - 28, { width: WIDTH, align: 'center', lineBreak: false });
    doc.page.margins.bottom = margin;
  }
  doc.end();
  return done;
}

module.exports = { interviewReportPdf };
