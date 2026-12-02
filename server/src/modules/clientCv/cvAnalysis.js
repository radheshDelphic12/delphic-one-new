// The numbers behind a client CV, worked out by plain rules (never by the AI), so the same CV always gets the same numbers:
//   match %   how much of the job's requirements the CV covers - and the resume really backs (a requirement counts only when
//             the term is in the CV AND in the candidate's own resume / profile, or the recruiter confirmed it with the candidate)
//   ATS score how readable the CV is for an applicant-tracking system: keyword coverage, standard sections, strong bullets, length
//   unverified skills in the CV that the resume / profile does not mention (each must be confirmed before the CV can be created)

const MUST_WEIGHT = 2;
const NICE_WEIGHT = 1;

const norm = (text) => String(text || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[–—]/g, '-');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Is `term` in `text` as a whole word / phrase (so "Java" is not found inside "JavaScript", "C" not inside "Cloud")? */
function hasTerm(text, term) {
  const t = norm(term).trim();
  if (!t) return false;
  // not glued to other letters / digits on either side, and not followed by ".something" (so Java is not in java.util)
  const re = new RegExp(`(^|[^a-z0-9+#.])${escapeRe(t)}(?![a-z0-9+#])(?!\\.[a-z0-9])`);
  return re.test(norm(text));
}

const termsOf = (req) => [req.term, ...(Array.isArray(req.aliases) ? req.aliases : [])].filter(Boolean);
const hasAny = (text, req) => termsOf(req).some((t) => hasTerm(text, t));

/** The CV as plain text: what an ATS would read. */
function cvText(cv) {
  const parts = [cv.headline, cv.summary];
  for (const g of cv.skills || []) parts.push(g.group, ...(g.items || []));
  for (const e of cv.experience || []) parts.push(e.title, e.company, e.period, e.location, ...(e.bullets || []));
  for (const p of cv.projects || []) parts.push(p.name, p.description, ...(p.bullets || []));
  for (const e of cv.education || []) parts.push(e.degree, e.institution, e.year);
  parts.push(...(cv.certifications || []), ...(cv.achievements || []));
  return parts.filter(Boolean).join('\n');
}

function weightOf(req) { return req.kind === 'nice' ? NICE_WEIGHT : MUST_WEIGHT; }

/**
 * @param requirements [{ term, kind: 'must'|'nice', aliases? }]
 * @param source       the resume text + the profile's own skill lists (what is true about the candidate)
 * @param confirmed    terms the recruiter confirmed with the candidate (they count even if the resume does not say them)
 */
function analyseMatch({ cv, requirements, source, confirmed = [] }) {
  const text = cvText(cv);
  const confirmedSet = new Set(confirmed.map((c) => norm(c).trim()));
  const rows = requirements.map((req) => {
    const inResume = hasAny(source, req);
    const isConfirmed = termsOf(req).some((t) => confirmedSet.has(norm(t).trim()));
    const inCv = hasAny(text, req);
    return { term: req.term, kind: req.kind === 'nice' ? 'nice' : 'must', in_resume: inResume, confirmed: isConfirmed && !inResume, in_cv: inCv, counted: inCv && (inResume || isConfirmed) };
  });
  const total = rows.reduce((s, r) => s + weightOf(r), 0);
  const got = rows.reduce((s, r) => s + (r.counted ? weightOf(r) : 0), 0);
  // what the resume could support but the CV leaves out, and what the resume cannot support at all
  const gaps = rows.filter((r) => !r.in_resume && !r.confirmed);
  const missingFromCv = rows.filter((r) => r.in_resume && !r.in_cv);
  return { percent: total ? Math.round((got / total) * 100) : 0, requirements: rows, gaps, missing_from_cv: missingFromCv, highlights: rows.filter((r) => r.counted).map((r) => r.term) };
}

/** Skills the CV lists that neither the resume nor the profile mention and the recruiter has not confirmed. */
function unverifiedSkills({ cv, source, confirmed = [] }) {
  const confirmedSet = new Set(confirmed.map((c) => norm(c).trim()));
  const out = [];
  for (const g of cv.skills || []) {
    for (const item of g.items || []) {
      const key = norm(item).trim();
      if (!key || confirmedSet.has(key)) continue;
      if (!hasTerm(source, item)) out.push(item);
    }
  }
  return [...new Set(out)];
}

const ACTION_VERBS = /^(led|built|developed|designed|implemented|delivered|created|managed|improved|reduced|increased|optimi[sz]ed|migrated|automated|launched|architected|owned|drove|mentored|integrated|deployed|maintained|analy[sz]ed|streamlined|established|coordinated|resolved|enhanced|engineered|scaled|supported|configured|tested|collaborated|wrote|refactored|executed|planned|trained|negotiated|achieved)\b/i;
const HAS_NUMBER = /\d/;
const wordsOf = (text) => (String(text).match(/\S+/g) || []).length;

/**
 * ATS score out of 100 (the same CV always scores the same):
 *   keyword coverage 45 (the match %), standard sections 20, experience bullets 15 (action verbs, numbers), clean format 10, length 10
 */
function atsScore({ cv, matchPercent }) {
  const text = cvText(cv);
  const breakdown = [];
  const add = (label, points, max, note) => breakdown.push({ label, points: Math.round(points * 10) / 10, max, note });

  add('Keywords from the job', (matchPercent / 100) * 45, 45, `${matchPercent}% of the job's requirements are covered and backed by the resume`);

  const sections = [['Summary', Boolean(cv.summary)], ['Skills', (cv.skills || []).some((g) => (g.items || []).length)], ['Experience', (cv.experience || []).length > 0], ['Education', (cv.education || []).length > 0]];
  const present = sections.filter(([, ok]) => ok).length;
  add('Standard sections', present * 5, 20, present === 4 ? 'Summary, Skills, Experience and Education are all there' : `Missing: ${sections.filter(([, ok]) => !ok).map(([n]) => n).join(', ')}`);

  const bullets = (cv.experience || []).flatMap((e) => e.bullets || []);
  const verbRatio = bullets.length ? bullets.filter((b) => ACTION_VERBS.test(String(b).trim())).length / bullets.length : 0;
  const numberRatio = bullets.length ? bullets.filter((b) => HAS_NUMBER.test(b)).length / bullets.length : 0;
  add('Strong bullets', verbRatio * 7 + Math.min(1, numberRatio / 0.4) * 8, 15, bullets.length ? `${Math.round(verbRatio * 100)}% start with an action verb, ${Math.round(numberRatio * 100)}% carry a number` : 'No experience bullets');

  add('Clean format', 10, 10, 'One column, standard headings, no tables or pictures: an ATS reads it in order');

  const words = wordsOf(text);
  const lengthPoints = words >= 250 && words <= 900 ? 10 : (words >= 150 && words < 250) || (words > 900 && words <= 1200) ? 6 : 2;
  add('Length', lengthPoints, 10, `${words} words${lengthPoints === 10 ? ' (a good length for 1-2 pages)' : words < 250 ? ' (a little short)' : ' (a little long)'}`);

  const score = Math.round(breakdown.reduce((s, b) => s + b.points, 0));
  return { score, breakdown };
}

module.exports = { hasTerm, cvText, analyseMatch, unverifiedSkills, atsScore, MUST_WEIGHT, NICE_WEIGHT };
