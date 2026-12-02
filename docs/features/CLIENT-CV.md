# Client CV (an extra feature, off by default)

Asked for on 2026-12-02: a recruiter should be able to turn a candidate's resume into a professional, client-ready CV for a job,
see how well it matches the job and its ATS score, and send it to the client. It is an extra: nothing changes for anyone until an
admin switches it on, and it is never part of the normal flow.

## Where
- **Switch:** Hiring setup > Client CV (admin). Off by default. Also the default match % to aim for (80).
- **Use:** Pipeline > a submission > **Create client CV** (admin, recruiter who owns the submission, sales). Shown only when the switch is on.
- **Send:** the same submission's **Share profile on email** dialog offers each client CV as the attachment instead of the original resume.

## What it does
1. The recruiter enters the match % to aim for (for example 80 or 90) and presses Create CV.
2. The server reads the candidate's resume (PDF text, or Word .docx) and sends it, with the job (title, skills, description) and the
   profile fields, to Claude (the same Anthropic key and model the AI interview uses: `ANTHROPIC_API_KEY`, `AI_INTERVIEW_MODEL`).
3. The AI returns a CV (summary, grouped skills, experience bullets, education) and the job's requirements. The job's own primary /
   secondary skills and required certifications always count as requirements too.
4. The numbers are worked out by plain rules on the finished CV (`cvAnalysis.js`), never reported by the AI.
5. The recruiter can edit the text, check the numbers again, then **Create PDF + Word**. Both files are saved on the submission
   (Documents, label "Client CV - NN% match") in one professional template: one column, standard headings, no tables or pictures,
   skills that match the job in bold green, the candidate's contact details not printed, "Prepared by <company> | Confidential" footer.

## The honesty rule (why the numbers cannot be gamed)
- The CV may only reword, reorder and highlight what the resume / profile says. The AI is told never to invent anything.
- **Match %** = weighted share of the job's requirements (must = 2, nice to have = 1) that are on the CV **and** backed by the
  resume / profile text (whole-word match), or confirmed by the recruiter. A requirement the resume cannot back is a **gap**: shown,
  never written into the CV, and it lowers the match. If the resume supports less than the target, the screen says so.
- A skill on the CV that the resume / profile does not mention is **unverified**: the files cannot be created until the recruiter
  either removes it or confirms "the candidate has this". The confirmation is written to the audit log (`client_cv_created`,
  `confirmed_with_candidate`). A confirmed gap is added under "Additional skills (confirmed with the candidate)".
- **ATS score** (out of 100): keywords from the job 45 (the match %), standard sections 20, strong bullets 15 (action verbs, numbers),
  clean format 10, length 10. The same CV always scores the same.

## Code
- Server: `server/src/modules/clientCv/` (`clientCv.service.js`, `cvAnalysis.js`, `cvRender.js` (pdfkit + a hand-built .docx),
  `resumeText.js` (pdfjs-dist for PDF, jszip for .docx), `clientCv.controller.js`, `clientCv.routes.js`).
- Routes: `GET/PUT /client-cv/settings`; `POST /submissions/:id/client-cv/{generate,analyse,render}`; `POST /submissions/:id/share-email`
  accepts `attach_document_id`. Table `client_cv_settings` (migration `20261231170000_client_cv_settings`, additive).
- Client: `pages/submissions/ClientCvButton.jsx`, `ClientCvDrawer.jsx`, `pages/hiringSetup/ClientCvTab.jsx`.
- `pdfjs-dist` was added to the server's dependencies (it was client-only; the server image installs only the server workspace).
- Tests: `server/tests/client-cv.test.js` (AI stubbed with `aiClient.setProvider`).

## Limits
- Needs a text resume (PDF or .docx). A scanned picture or an old .doc is refused with a plain reason.
- The AI call takes 20-60 seconds; it needs Anthropic credits (the same account as the AI interview).
- The Word file is built by hand (no Word library); it has been checked as well-formed but not opened in Word itself.
