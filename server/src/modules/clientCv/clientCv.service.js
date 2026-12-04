const fs = require('fs');
const path = require('path');
const prisma = require('../../config/db');
const env = require('../../config/env');
const logger = require('../../config/logger');
const { askJson, AiUnavailableError } = require('../aiInterviews/aiClient');
const { loadSubmission, mayShare, checkResume } = require('../submissions/profileShare.service');
const { extractResumeText } = require('./resumeText');
const { analyseMatch, unverifiedSkills, atsScore, cvText } = require('./cvAnalysis');
const { renderPdf, renderDocx } = require('./cvRender');

// Client CV (Pipeline > a submission > "Create client CV"): an EXTRA feature, off until an admin switches it on. The AI turns the
// candidate's own resume into a professional CV that leads with what the job asks for, in one template, as PDF and Word. It may only
// reword, reorder and highlight what the resume / profile says - nothing is invented. Match % and ATS score are worked out by plain
// rules on the finished CV (cvAnalysis.js), not reported by the AI. A requirement the resume cannot back is shown as a gap; a skill
// on the CV that the resume does not mention must be confirmed with the candidate first, and the confirmation is audited.

const DEFAULT_TARGET = 80;
const MAX_REQUIREMENTS = 40;
const clip = (v, n) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, n);
const list = (v, n, each) => (Array.isArray(v) ? v : []).map((x) => clip(x, each)).filter(Boolean).slice(0, n);

// ---------------------------------------------------------------- settings

async function getSettings(orgId) {
  const row = await prisma.clientCvSettings.findUnique({ where: { org_id: orgId } });
  return { is_enabled: row?.is_enabled ?? false, default_target_percent: row?.default_target_percent ?? DEFAULT_TARGET, ai_configured: Boolean(env.aiInterview.apiKey) };
}

async function updateSettings(orgId, user, { is_enabled, default_target_percent }) {
  const data = { updated_by: user.id };
  if (is_enabled !== undefined) data.is_enabled = Boolean(is_enabled);
  if (default_target_percent !== undefined) data.default_target_percent = default_target_percent;
  await prisma.clientCvSettings.upsert({ where: { org_id: orgId }, create: { org_id: orgId, ...data }, update: data });
  await prisma.auditLog.create({ data: { org_id: orgId, actor_id: user.id, action: 'client_cv_settings', entity_type: 'org', entity_id: orgId, reason: `Client CV ${is_enabled === undefined ? 'settings changed' : is_enabled ? 'switched on' : 'switched off'}`, snapshot: { is_enabled, default_target_percent } } }).catch((err) => logger.error('client_cv_settings_audit_failed', { err }));
  return getSettings(orgId);
}

// ---------------------------------------------------------------- the CV model

/** The CV as plain, size-limited text fields - whatever the AI (or the edited screen) sent. */
function normalizeCv(raw, profileName) {
  const c = raw && typeof raw === 'object' ? raw : {};
  return {
    name: clip(profileName || c.name, 120),
    headline: clip(c.headline, 200),
    summary: clip(c.summary, 900),
    skills: (Array.isArray(c.skills) ? c.skills : []).slice(0, 10).map((g) => ({ group: clip(g?.group, 60), items: list(g?.items, 30, 60) })).filter((g) => g.items.length),
    experience: (Array.isArray(c.experience) ? c.experience : []).slice(0, 12).map((e) => ({ title: clip(e?.title, 120), company: clip(e?.company, 120), period: clip(e?.period, 60), location: clip(e?.location, 80), bullets: list(e?.bullets, 10, 400) })).filter((e) => e.title || e.company),
    projects: (Array.isArray(c.projects) ? c.projects : []).slice(0, 6).map((p) => ({ name: clip(p?.name, 120), description: clip(p?.description, 500), bullets: list(p?.bullets, 6, 300) })).filter((p) => p.name),
    education: (Array.isArray(c.education) ? c.education : []).slice(0, 6).map((e) => ({ degree: clip(e?.degree, 160), institution: clip(e?.institution, 160), year: clip(e?.year, 20) })).filter((e) => e.degree || e.institution),
    certifications: list(c.certifications, 12, 160),
    achievements: list(c.achievements, 8, 300),
  };
}

function normalizeRequirements(raw) {
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    const term = clip(r?.term, 60);
    const key = term.toLowerCase();
    if (!term || seen.has(key)) continue;
    seen.add(key);
    out.push({ term, kind: r?.kind === 'nice' ? 'nice' : 'must', aliases: list(r?.aliases, 6, 60) });
    if (out.length >= MAX_REQUIREMENTS) break;
  }
  return out;
}

/** The job's own structured fields always count as requirements, whatever the AI picked out of the description. */
function structuredRequirements(requirement) {
  const rows = [];
  for (const t of requirement?.primary_tech_stack || []) rows.push({ term: t, kind: 'must' });
  for (const t of requirement?.certifications_required || []) rows.push({ term: t, kind: 'must' });
  for (const t of requirement?.secondary_tech_stack || []) rows.push({ term: t, kind: 'nice' });
  return rows;
}

const profileSkillText = (profile) => [profile.primary_skills, profile.secondary_skills, profile.certifications, profile.domain_experience].flat().filter(Boolean).join('\n');

// ---------------------------------------------------------------- AI

const SYSTEM = `You prepare a client-ready CV for a recruitment agency. You are given the job description, the candidate's profile fields and the text of the candidate's own resume.

HARD RULES
1. Use ONLY facts that are in the resume text or the profile fields. Never invent or guess an employer, job title, date, number, tool, skill, certification, degree or project. If something is not there, leave it out.
2. You may reword, shorten, reorder and combine the candidate's own statements so they read professionally and put what this job asks for first. Keep every number, date and name exactly as given. Start each experience bullet with a strong action verb.
3. Do NOT include the candidate's phone, email, address, LinkedIn or any other contact detail.
4. "requirements" are the job's requirements (skills, tools, domains, certifications, experience areas) as short terms of at most 4 words, 8 to 25 of them. kind is "must" for what the job says is required or primary and "nice" for optional; aliases are other common spellings of the same term.
5. The summary is 2 to 4 sentences (at most 70 words) about this candidate for THIS job, using only facts above.
6. A target match percentage is given only as information. Cover as many of the job's requirements as the candidate's real background supports. If the background supports fewer, that is the honest result: never add anything to reach the target.

Reply with JSON only, in exactly this shape:
{"requirements":[{"term":"","kind":"must","aliases":[]}],"cv":{"headline":"","summary":"","skills":[{"group":"","items":[""]}],"experience":[{"title":"","company":"","period":"","location":"","bullets":[""]}],"projects":[{"name":"","description":"","bullets":[""]}],"education":[{"degree":"","institution":"","year":""}],"certifications":[""],"achievements":[""]}}`;

function userPrompt({ sub, requirement, resumeText, target }) {
  const p = sub.profile;
  const num = (v) => (v == null ? null : Number(v));
  return JSON.stringify({
    target_match_percent: target,
    job: {
      title: requirement?.title, designation: requirement?.designation, experience_years: [num(requirement?.experience_min), num(requirement?.experience_max)],
      primary_skills: requirement?.primary_tech_stack, secondary_skills: requirement?.secondary_tech_stack, certifications: requirement?.certifications_required,
      domain: requirement?.domain_experience, description: clip(requirement?.job_description || requirement?.description, 6000),
    },
    candidate_profile: {
      name: p.name, total_experience_years: num(p.total_experience_years), relevant_experience_years: num(p.relevant_experience_years), current_designation: p.current_designation, current_company: p.current_company,
      location: p.current_location, primary_skills: p.primary_skills, secondary_skills: p.secondary_skills, certifications: p.certifications, domain_experience: p.domain_experience, education: p.education,
    },
    resume_text: resumeText,
  });
}

// ---------------------------------------------------------------- analysis (no AI)

function analyse({ cv, requirements, source, confirmed }) {
  const match = analyseMatch({ cv, requirements, source, confirmed });
  const ats = atsScore({ cv, matchPercent: match.percent });
  const unverified = unverifiedSkills({ cv, source, confirmed });
  return { match, ats, unverified };
}

const present = (a, target) => ({
  match_percent: a.match.percent,
  target_percent: target,
  reached: a.match.percent >= target,
  requirements: a.match.requirements.map((r) => ({ term: r.term, kind: r.kind, in_resume: r.in_resume, confirmed: r.confirmed, in_cv: r.in_cv, counted: r.counted })),
  // what the resume cannot back: shown honestly, never written into the CV
  gaps: a.match.gaps.map((r) => ({ term: r.term, kind: r.kind })),
  // what the resume backs but the CV leaves out
  missing_from_cv: a.match.missing_from_cv.map((r) => ({ term: r.term, kind: r.kind })),
  highlights: a.match.highlights,
  ats: a.ats,
  unverified: a.unverified,
});

async function context(orgId, user, submissionId) {
  const settings = await getSettings(orgId);
  if (!settings.is_enabled) return { error: 'feature_off' };
  const sub = await loadSubmission(orgId, submissionId);
  if (!sub) return { error: 'not_found' };
  if (!mayShare(user, sub)) return { error: 'not_yours' };
  const check = await checkResume(sub.profile);
  if (!check.ok) return { error: 'resume_invalid', issues: check.issues };
  const read = await extractResumeText(check.file);
  if (read.error) return { error: read.error, message: read.message };
  const requirement = sub.seat?.requirement || null;
  return { settings, sub, requirement, check, resumeText: read.text, source: `${read.text}\n${profileSkillText(sub.profile)}`, orgName: (await prisma.org.findUnique({ where: { id: orgId }, select: { name: true } }))?.name || '' };
}

// The whole CV comes back as one JSON reply. 4000 was too small: a resume with about 14 roles (or long bullets) was cut off
// mid-JSON, the retry was cut off the same way, and the recruiter saw "AI service is not available". 12000 fits a long senior
// resume (about 75 s), so even with the one retry it stays inside nginx's 300 s.
const CV_MAX_TOKENS = 12000;

/** Asks the AI for the CV and the job's requirements, then works out the numbers on what came back. */
async function generate(orgId, user, submissionId, { target_percent }) {
  const ctx = await context(orgId, user, submissionId);
  if (ctx.error) return ctx;
  const target = target_percent || ctx.settings.default_target_percent;
  let reply;
  try {
    reply = await askJson({ system: SYSTEM, user: userPrompt({ sub: ctx.sub, requirement: ctx.requirement, resumeText: ctx.resumeText, target }), maxTokens: CV_MAX_TOKENS, timeoutMs: 120000 });
  } catch (err) {
    if (err instanceof AiUnavailableError) { logger.error('client_cv_ai_failed', { err: err.message }); return { error: 'ai_unavailable' }; }
    throw err;
  }
  const cv = normalizeCv(reply.data.cv, ctx.sub.profile.name);
  // the job's own fields first, then whatever else the AI picked out of the description
  const requirements = normalizeRequirements([...structuredRequirements(ctx.requirement), ...(Array.isArray(reply.data.requirements) ? reply.data.requirements : [])]);
  const a = analyse({ cv, requirements, source: ctx.source, confirmed: [] });
  return { cv, requirements, analysis: present(a, target), job: { title: ctx.requirement?.title || null, client: ctx.requirement?.account?.name || null }, resume: { name: ctx.check.file.name }, usage: reply.usage };
}

/**
 * A CV the recruiter writes by hand (no AI, so it also works without AI credits): the name, a headline from the profile, the
 * profile's own skills and certifications, an empty role to fill in, and the job's requirements to measure it against.
 */
async function start(orgId, user, submissionId, { target_percent }) {
  const ctx = await context(orgId, user, submissionId);
  if (ctx.error) return ctx;
  const p = ctx.sub.profile;
  const skills = [];
  if ((p.primary_skills || []).length) skills.push({ group: 'Core skills', items: p.primary_skills });
  if ((p.secondary_skills || []).length) skills.push({ group: 'Other skills', items: p.secondary_skills });
  const raw = {
    headline: [p.current_designation || ctx.requirement?.title, Number(p.total_experience_years) > 0 ? `${Number(p.total_experience_years)} years of experience` : null].filter(Boolean).join(' · '),
    summary: '',
    skills,
    experience: [{ title: p.current_designation || 'Role', company: p.current_company || '', period: '', location: '', bullets: [] }],
    certifications: p.certifications || [],
  };
  const cv = normalizeCv(raw, p.name);
  const requirements = normalizeRequirements(structuredRequirements(ctx.requirement));
  const target = target_percent || ctx.settings.default_target_percent;
  const a = analyse({ cv, requirements, source: ctx.source, confirmed: [] });
  return { cv, requirements, analysis: present(a, target), job: { title: ctx.requirement?.title || null, client: ctx.requirement?.account?.name || null }, resume: { name: ctx.check.file.name }, manual: true };
}

/** The last client CV saved for this submission, to open and edit again (a new save makes new files; the old ones stay). */
async function latest(orgId, user, submissionId) {
  const ctx = await context(orgId, user, submissionId);
  if (ctx.error) return ctx;
  const row = await prisma.auditLog.findFirst({ where: { org_id: orgId, action: 'client_cv_created', entity_type: 'submission', entity_id: ctx.sub.id }, orderBy: { created_at: 'desc' } });
  const snap = row?.snapshot || null;
  if (!snap?.cv) return { saved: null };
  const cv = normalizeCv(snap.cv, ctx.sub.profile.name);
  const requirements = normalizeRequirements(snap.requirements);
  const confirmed = list(snap.confirmed_with_candidate, 60, 80);
  const target = snap.target_percent || ctx.settings.default_target_percent;
  const a = analyse({ cv, requirements, source: ctx.source, confirmed });
  return { saved: { cv, requirements, confirmed, target_percent: target, saved_at: row.created_at, analysis: present(a, target), job: { title: ctx.requirement?.title || null, client: ctx.requirement?.account?.name || null } } };
}

/** The numbers for a CV the recruiter edited (or after confirming terms): no AI, no file. */
async function reanalyse(orgId, user, submissionId, { cv: rawCv, requirements: rawReqs, confirmed, target_percent }) {
  const ctx = await context(orgId, user, submissionId);
  if (ctx.error) return ctx;
  const cv = normalizeCv(rawCv, ctx.sub.profile.name);
  const a = analyse({ cv, requirements: normalizeRequirements(rawReqs), source: ctx.source, confirmed: list(confirmed, 60, 80) });
  return { cv, analysis: present(a, target_percent || ctx.settings.default_target_percent) };
}

/** Builds the PDF and the Word file, saves both on the submission and audits it (with what the recruiter confirmed). */
async function render(orgId, user, submissionId, { cv: rawCv, requirements: rawReqs, confirmed: rawConfirmed, target_percent }) {
  const ctx = await context(orgId, user, submissionId);
  if (ctx.error) return ctx;
  const target = target_percent || ctx.settings.default_target_percent;
  const cv = normalizeCv(rawCv, ctx.sub.profile.name);
  if (!cvText(cv).trim() || !cv.experience.length) return { error: 'cv_empty' };
  const confirmed = list(rawConfirmed, 60, 80);
  const a = analyse({ cv, requirements: normalizeRequirements(rawReqs), source: ctx.source, confirmed });
  if (a.unverified.length) return { error: 'unverified_terms', terms: a.unverified };

  const highlights = a.match.highlights;
  const [pdf, docx] = await Promise.all([renderPdf({ cv, orgName: ctx.orgName, highlights }), renderDocx({ cv, orgName: ctx.orgName, highlights })]);
  fs.mkdirSync(env.uploadDir, { recursive: true });
  const stamp = Date.now();
  const label = `Client CV - ${a.match.percent}% match`;
  const files = [
    { ext: '.pdf', buffer: pdf, type: 'application/pdf' },
    { ext: '.docx', buffer: docx, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
  ];
  const documents = [];
  for (const f of files) {
    const stored = `clientcv-${ctx.sub.id}-${stamp}${f.ext}`;
    await fs.promises.writeFile(path.join(env.uploadDir, stored), f.buffer);
    const row = await prisma.document.create({ data: { entity_type: 'submission', entity_id: ctx.sub.id, label: `${label} (${f.ext.slice(1).toUpperCase()})`, file_url: `/uploads/${stored}`, file_type: f.type, file_size_bytes: f.buffer.length, uploaded_by: user.id, org_id: orgId } });
    documents.push({ id: row.id, label: row.label, ext: f.ext.slice(1), size: f.buffer.length, url: row.file_url });
  }
  await prisma.auditLog.create({
    data: {
      org_id: orgId, actor_id: user.id, action: 'client_cv_created', entity_type: 'submission', entity_id: ctx.sub.id,
      reason: `Client CV for ${ctx.sub.profile.name} created (${a.match.percent}% match, ATS ${a.ats.score}, target ${target}%)`,
      snapshot: { match_percent: a.match.percent, ats_score: a.ats.score, target_percent: target, confirmed_with_candidate: confirmed, gaps: a.match.gaps.map((r) => r.term), documents: documents.map((d) => d.id), cv, requirements: normalizeRequirements(rawReqs) }, // cv + requirements: to open and edit it again
    },
  }).catch((err) => logger.error('client_cv_audit_failed', { err }));
  return { documents, analysis: present(a, target) };
}

module.exports = { getSettings, updateSettings, generate, start, latest, reanalyse, render, normalizeCv, normalizeRequirements, analyse, DEFAULT_TARGET };
