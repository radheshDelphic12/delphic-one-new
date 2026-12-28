# AI interview (optional first-round screening)

Built on branch `feature/ai-interview`; **shipped to `super_admin_branch`, `staging` and `main` (production) on 2026-10-30** (commits up to `b9f039c`, 4 additive migrations `20261105*`). Prod `.env` has `ANTHROPIC_API_KEY`, `ANTHROPIC_WORKSPACE_ID` (user-level key) and `AI_INTERVIEW_MODEL` (quoted, picked up by the next server recreate). **Not yet verified end to end** (browser microphone / speech, recording, the live Anthropic call): trial it on a dummy candidate first. An **optional, separate link** for a candidate's first
round. It is **off by default** and nothing in the existing flow (screening test, interview plan, stage rules, offer gate)
depends on it or waits for it.

## What it does
1. A recruiter opens a candidate's page and clicks **Send AI interview link** (card "AI interview (optional, first round)",
   shown only when an admin has switched the feature on). The link is `/ai-interview/<token>`, valid 7 days (setting), one attempt.
2. The candidate (no login) does a microphone test, agrees to AI evaluation (and, if the company records, optionally to recording).
3. The AI asks one question at a time:
   - **role questions** (default 7) built from the requirement (title, JD, skills, experience) and the candidate's profile
     (designation, company, skills, experience, education, and the CV when a PDF is stored);
   - up to 3 short **follow-ups** on vague answers (never on aptitude);
   - an **aptitude section** (default 4): AI-written logic / number / pattern questions, each with an expected answer that stays on the server.
   Answers are spoken (browser speech-to-text, Chrome/Edge); only the aptitude / numerical answers are typed, everywhere else the answer box is read-only, and the candidate must pass the microphone test and use a browser that supports speech-to-text before Start is enabled. Closing the tab keeps progress; the same link resumes.
4. At the end the AI scores a rubric: **Role knowledge, Communication, Depth, Aptitude** (0-10 each, with summary + evidence). The
   total is the weighted average using the admin's weights. Outcome: **pass** (>= pass mark, default 60), **borderline**
   (within 10 points below), **below pass**.
5. The card shows score, outcome and a plain-language **"Why"** (built from the numbers, not asked of the AI): score vs pass mark,
   weakest parts, red flags. "View result" shows the breakdown, strengths, red flags, transcript and the recording.
6. **Auto-reject (setting, off by default).** With it on, a below-pass result moves the candidate to Rejected through the normal stage
   machine (history, notification, reason `AI interview: <why>`), only while they are in `sourced` / `internal_screening`. Later
   stages, locked tickets, borderline and pass results are never rejected; the card shows why it did not. An admin can reactivate a
   rejected candidate.
7. **Result notification.** When an interview finishes (scored or pending review) the person who sent it, and the admins, get a bell
   notification (and an e-mail, per their notification preferences): event `ai_interview_completed`.
8. A person can **override** the outcome with a reason (audit log `override_ai_interview`); the AI result is kept. An admin can delete
   an interview (audited) so a new link can be sent.

## CV
If a PDF is stored for the profile (Documents; newest "Resume" / "CV" first; up to 4 MB) it is attached to the question-writing call
so the questions are specific to the candidate's real work. No PDF, a Word file or a huge file means the AI uses the profile fields only.

## Per requirement
On the card, "Turn off for this requirement" (admin / recruiter / sales; audited as `set_ai_interview_switch`) stops new links for that
requirement even when the company setting is on. `requirements.ai_interview_enabled`: null = follow the company, false = off.

## Analytics
Hiring setup > AI interview shows: links sent, finished, pass / borderline / below pass, needs review, not opened, in progress, decided
by a person, auto-rejected, average score and minutes. API: `GET /ai-interviews/analytics?from&to`.

## Optional recording (audio + video)
Off by default (Hiring setup > AI interview > Recording). **When on, the recording is mandatory** (2026-11-02): the candidate cannot
start without ticking the recording box and allowing camera + microphone (`start` answers 400 `recording_required` otherwise), the page
asks for the camera before it calls `start`, and the interview pauses behind a "Turn the camera on" box if the camera is turned off.
The server refuses an answer (409 `recording_missing`) until the first chunk has been stored. The browser records with `MediaRecorder` (about 500 kbps) and uploads 5-second chunks in order to
`POST /public/ai-interviews/:token/recording?part=p&seq=n`; the server appends to `uploads/ai-interviews/<id>.webm`. A candidate who
closes the tab and reopens the link records the **next part** as its own file (`<id>-p2.webm`, ...); the team plays / downloads each
part. Cap 250 MB per interview. The files are **deleted automatically after the retention days (default 2, setting 1-7; never more than 7)** by the
hourly job `jobs/aiInterviewRecordings.js`; the interview, transcript and scores stay. The team plays / downloads through
`GET /ai-interviews/:id/recording?part=n` (login required, never a public URL).

## Timer, page integrity, resend (2026-11-02)
- **Timer:** setting `answer_time_seconds` (default 180, 0 = no limit). The candidate view carries `question_asked_at`, `answer_seconds` and
  `server_now`, so the countdown comes from the server clock and a reload cannot reset it. At 0 the page sends what is typed, or
  `[No answer - time ran out]` with `timed_out: true` (no follow-up is asked; the answer counts as skipped).
- **No copy / paste / tab switching:** while the interview runs the page blocks copy, cut, paste, right-click, drag and the Ctrl+C/X/V/A/P/S/U
  keys, and logs leaving the page (visibility change or window blur, with a 4 s grace around permission prompts). A browser cannot
  truly stop a tab switch, so it is detected: a warning with the count, and at `max_tab_switches` (default 3, 0 = only log) the interview
  ends as `pending_review` with a red flag. Events go to `POST /public/ai-interviews/:token/event` and are appended atomically to
  `ai_interviews.integrity_events`; the team sees counts on the list and as red flags on the result.
- **Resend / restart:** `POST /ai-interviews/:id/resend` sends the SAME link again by email (an expired or nearly expired link gets a new
  validity) and returns it to copy; the card shows **Resend link** for not opened / in progress / expired. A candidate in progress is
  kept by a normal invite; **Restart with a new link** (`restart: true`, confirmed, audited as `restart_ai_interview`) replaces it.
- **Communication score:** the rubric now defines what communication is (answers the question, structure, completeness, concision) with a
  0-10 scale, the evaluator is given plain answer facts (answers, average words, very short, skipped), and the score is **capped** by
  those facts: skipped half or more = max 2, a quarter = 4, under 10 words on average = 4, under 20 = 6.
- Migration `20261112100000_ai_interview_timer_and_integrity` (additive: 2 settings columns + the events column).

## Marking scheme, level and reference sites (2026-11-03)
- **Marking scheme out of 100:** every section carries marks (Hiring setup > AI interview > Marking scheme). Defaults: role knowledge 30, communication 20,
  depth 15, problem solving 15, experience fit 10, aptitude 10. Each section is scored 0-10 and earns score/10 of its marks. A scheme that does
  not add up to 100 still works (the result is always worked out out of 100 from the shares) but is flagged, with a **Scale to 100** button.
  Aptitude off = its marks are left out and the rest scale. The result stores per section `weight`, `max_points`, `points`; the review drawer shows a
  **Marks sheet** (section, score, maximum marks, marks obtained, total, pass mark).
- **Communication** is the average of five judged parts (clarity, structure, relevance, completeness, professionalism, each 0-10 with a note), then
  capped by plain answer facts (skipped / very short answers). Shown under "How communication was judged".
- **Level:** questions and scoring follow the candidate's years: fresher (<1), junior (1-3), mid (3-6), senior (6-10), lead (10+); the requirement's
  experience range is used when the profile has none. Stored on the result (`scores.level`) and shown as a badge.
- **Two more weighted parameters:** problem solving and experience fit (does the answer match the claimed years and level).
- **Reference sites:** setting `use_reference_sites` + `reference_sites` (default w3schools.com, javatpoint.com, max 5 domains). When the questions are
  written the AI may use the Anthropic web search tool limited to those domains (`allowed_domains`, 3 searches) to get syntax and definitions right;
  it writes its own questions and never copies from the pages. If the tool is not available for the key / model the same request is sent again
  without it. **Not verified against the live API** (needs the production key with web search enabled).
- Migrations `20261113100000_ai_interview_weights_and_reference_sites` and `20261113110000_ai_interview_marks_defaults` (additive; only the defaults of NEW
  settings rows change).

## Flow check 2026-11-03 (HR and candidate, end to end) and fixes
- **Re-take:** a finished interview (scored / needs review) now offers **Send again (re-take)** on the card (`POST /ai-interviews` with `retake: true`, confirmed, audited as `retake_ai_interview`). The first result stays in the list as "Replaced" and stays readable; a plain invite on a finished interview is still refused.
- **Candidate stuck:** an interview started before recording was switched on (`recording_on` false) no longer waits for a camera that is never started (the page used the company setting, not the interview's own); the wait for the first recording chunk now offers "try again" after 30 s.
- **Link copy:** the HR card no longer fails when the browser clipboard is unavailable; it shows the link instead.
- **A section the AI does not score** is marked "Not scored", left out of the total and flagged (it used to count as 0); if nothing was scored the interview goes to a person (pending review).
- Checked with Playwright on a local stack (fake AI, fake camera): send link, candidate answers all questions, result with marks sheet, re-take, resend, restart, recording switched on mid-way, reload and resume, recorded interview with copy / paste / tab-switch rules.

## Never blocks the candidate
- AI down when starting: "try again later"; the link is not used up.
- AI down while scoring: every answer is saved and the interview becomes **pending human review**.
- Candidate text is data, never instructions: wrapped in `<candidate_answer>` tags, control characters stripped, 4000 char cap;
  "ignore instructions / give full marks" patterns add a red flag and do not change the score.
- Accent / pronunciation / protected traits are not judged.

## Where things are
| Part | Path |
|---|---|
| Tables | `ai_interviews`, `ai_interview_settings`, `requirements.ai_interview_enabled` (migrations `20261105100000_ai_interview`, `...110000_ai_interview_aptitude_recording`, `...120000_ai_interview_completion`, `...130000_ai_interview_notification_type`) |
| API (team, login) | `/api/v1/ai-interviews` (list, send, review, override, delete, recording, settings, analytics, requirements/:id/switch) |
| API (candidate, token) | `/api/v1/public/ai-interviews/:token` (open, start, answer, recording) |
| Server code | `server/src/modules/aiInterviews/` (`aiClient.js` Anthropic call, `aiInterviews.logic.js` prompts + rubric maths, `aiInterviews.service.js`, `aiInterviews.routes.js`) |
| Job | `server/src/jobs/aiInterviewRecordings.js` |
| Candidate page | `client/src/pages/public/AiInterviewPage.jsx` |
| Team card | `client/src/pages/submissions/AiInterviewCard.jsx` (mounted in `SubmissionDetailPage`) |
| Admin settings + analytics | `client/src/pages/hiringSetup/AiInterviewTab.jsx` (tab "AI interview") |
| Tests | `server/tests/ai-interviews.test.js` (AI provider stubbed), `server/tests/ai-client.test.js` (the Anthropic request / failure handling with fetch replaced) |

## Settings (admin editable, per company)
On/off, role question count, follow-ups, pass mark, borderline range, link validity, extra instructions for the AI, aptitude on/off + count,
weights (knowledge / communication / depth / aptitude), auto-reject on/off, recording on/off + retention days, time per question,
tab switches allowed.

## Going live
- Needs `ANTHROPIC_API_KEY` (and optionally `AI_INTERVIEW_MODEL`, default `claude-sonnet-5-5`) in the server environment. Without it the
  candidate sees "not switched on yet" and nothing else is affected. Never commit the key.
- Four additive migrations (one adds a nullable `requirements` column, one a notification enum value); nothing existing is altered.
  Settings start with the feature **off**.
- Recording storage lives in `UPLOAD_DIR/ai-interviews`; keep disk headroom (a 20-minute interview is roughly 70 MB).

## Difficulty and marking (2026-11-04)
Average candidates were scoring below average, so both are now admin settings (Hiring setup > AI interview > Interview), default **Easy + Lenient**
(migration `20261117100000_ai_interview_difficulty`: `ai_interview_settings.difficulty` easy|medium|hard, `marking` lenient|balanced|strict; existing companies get the defaults).
- **Question difficulty**: Easy = everyday-work questions a competent average person at the level can answer, even difficulty, one thing per question, no trick questions;
  Medium = typical for the level; Hard = upper end of the level, rising difficulty, probing edge cases. The level (fresher ... lead) still follows the candidate’s years, one step easier than before.
- **Marking**: tells the scorer where an average competent candidate should land: Lenient 6-7 (about 60-70%, passes), Balanced 5-6, Strict 4-5. The rubric now says what 9-10 / 7-8 / 6 / 4-5 / below mean,
  no longer "use the full range", and does not mark down short spoken answers, wording or details nobody asked about. Depth, Problem solving and Experience fit were softened (a bonus, not a requirement).
- Aptitude questions are easy (school-level arithmetic, simple series), about a minute each.
- Pass mark (60) and the borderline range (10 points) are unchanged and still editable.

## Full screen, one display, and two warnings (2026-11-04)
A candidate ran another window (Claude) in a split screen next to the interview; the page could not see it. Now (setting **Require full screen and a single
display**, on by default, migration `20261118110000_ai_interview_fullscreen`):
- **Start** puts the page in full screen (from the click). A browser that cannot do it cannot start the interview. In full screen no other window can sit beside it.
- Leaving full screen while the interview runs is a counted event (`fullscreen_exit`, counted like leaving the page), once per exit. The page is covered by a
  "Return to full screen" dialog until the candidate is back; the question timer keeps running. A link reopened from a closed tab gets 10 seconds to press the button first.
- A **second display** (`screen.isExtended`, Chrome / Edge) stops Start and covers a running interview until it is gone; logged as `multiple_displays` (a red flag, not counted).
- **Two warnings, then end:** every leave of the page / full screen shows "Warning 1 of 2", then "final warning", and the third one ends the interview for a person to read.
  The limit (Hiring setup > AI interview > "Leaves before the interview ends", default 3) is 0 (only log) or at least 3; an older lower value is raised to 3.
- Not possible from a web page: seeing what is on another screen or in another window. For that the interview would have to share and record the candidate's screen
  (not built yet) or be taken in a controlled place.

## Still manual / known limits
- Needs the Anthropic key and a real run on staging with a real camera + mic. Playwright with a fake camera (2026-11-02) covered the
  start gating, countdown, auto-submit on timeout, recording, copy / paste / right-click blocks and the tab-switch warning and ending;
  speech-to-text and the "camera turned off mid-interview" box were not exercised.
- A CV that is a Word file is not read (PDF only): reading .docx would need a new dependency (jszip is only a transitive one today).
- A recording split into parts is not merged; each part plays on its own.
- The e-mail to the candidate with the link follows the existing "e-mail the test link" company setting.
- Public rate limits: 240 interview calls per hour per IP, and a separate 2500 per hour for recording chunks (one every 5 seconds).

## Full browser check 2026-11-20 and fixes
A candidate and a team member were driven end to end in a real browser (Chromium with a fake camera / microphone / screen picker, the speech-to-text
stood in for by a controllable stub, the Anthropic call replaced by a fake that can be switched to "down" or "slow"), on an isolated database. About 125
checks across: the default flow (full screen + screen share + camera watching), speech pauses, the per-question timer, wrong / expired / replaced /
finished links, closing the browser and coming back, two tabs, AI failures (down at start, at the follow-up, at scoring, slow), page rules (copy / paste,
leaving the page, leaving full screen, screen share stopped, the limit that ends the interview), recording (consent, first chunk, a 15 s and a 110 s
network drop, a reload), phones and browsers without speech-to-text or screen sharing, a refused microphone or camera, the team card (send, resend,
restart, re-take, result drawer, decision, delete), the admin settings tab and the AI interviews report. Server suite: 83 tests.

Found and fixed:
- **Speech**: when the browser ended a listening session at a pause, the answer box restarted from text that was one render behind (the last words were
  overwritten) and a refused restart stopped the microphone silently. It now keeps the live text in a ref, restarts at once, retries a refused restart, joins
  two phrases with a space, and sends the freshest words when Send is pressed (or the timer runs out) while still listening.
- **Aptitude answers**: a one-digit answer ("4") could not be sent (page and server wanted 2 characters). One character is now enough for aptitude; spoken
  answers still need two.
- **Communication score**: the typed aptitude answers were counted in "average words" and "very short answers", which cap the communication score for
  every candidate. They are now left out; communication is judged on the spoken answers.
- **Recording after a network drop**: a chunk that could not be uploaded was given up after about a minute and every later chunk of that part was then
  refused, so the rest of the interview was silently not recorded while the page said "Recording". A chunk is now kept and retried for about 15 minutes
  (nothing is lost); if one is still lost the recording carries on as the next part.
- **Two windows**: an answer from a window that was behind was accepted as the answer to the NEXT question. The page now sends `turn` (how many answers
  it had seen) and the server refuses an old one with 409 `stale_question`; the page then shows the current question.
- **Wrong link** showed "Not found"; it now says the link is not valid and what to do.
- **Phones**: a phone cannot share its screen, which is required by default, so the candidate could never start and was only told to "allow" it. The page now
  says plainly that a laptop or desktop computer is needed.

Not covered (needs the real services): the real Anthropic reply (credits), the real browser speech-to-text, a real face on the camera (the fake camera
shows no face, so the "face not visible" warning appears), a real "Entire screen" pick, SharePoint upload of recordings, the e-mail to the candidate.

## PDF report with screenshots (2026-12-10)
**PDF report** button on the AI interview card (each finished interview) and at the foot of the result panel: `GET /ai-interviews/:id/report.pdf`.
It holds the candidate and requirement details, result, team decision, marks sheet, section remarks, strengths, red flags, what was logged during the
interview, team feedback, the transcript and up to **10 screenshots from the recording** (one at a random moment in each tenth of it, the same pictures on
every download).
- Screenshots only for those who may watch the recording; others get the report without them and a line saying why.
- No copy of the pictures is stored: once the recording is deleted (retention days) a new download has none. Download the PDF before then to keep them.
- Needs `ffmpeg` on the server (added to `Dockerfile` and `server/Dockerfile`; locally put it on the PATH or set `FFMPEG_PATH`). Without it the report is still made, without pictures.
- The candidate consent text now says a few screenshots may be included in the report.

## Watching the candidate: when the reminder and the warning come (2026-12-15)

Face watching (client/src/lib/aiProctor.js) was too forgiving: candidates could look at a second screen or a phone and get no message. Now:

| Problem | Reminder shown after | Counted as a warning after |
|---|---|---|
| Eyes or head turned away (eyes to the side 0.30, head turned 18 degrees, head tilted 22 degrees) | 1 s | 2 s |
| Looking down for long (eyes down 0.40) | 1.5 s | 3 s |
| No face | 1.2 s | 3 s |
| A second person | 1 s | 2.5 s |

The reminder is not counted: it shows at once so the candidate can correct it, and goes away by itself after 8 s. A blink or one missed frame (under 0.7 s) does not restart the clock.
The warning is always shown, even when the server could not be reached to count it. A warning is one per episode, then at least 10 s before the next.

## Sourcer (2026-12-28)

Each AI interview records the **sourcer**: the recruiter who sourced the candidate.

- When the link is sent (Submission > AI interview), the **Sourcer** box lists the team. Left as "Who added the profile" it takes the person who added the candidate's profile. A new link for the same candidate (re-take, restart) keeps the sourcer already on record unless another one is chosen.
- For an interview already sent, change it from the **Sourcer** box on that interview's row (`PATCH /ai-interviews/:id/sourcer`; audit action `ai_interview_sourcer`). "Not named" clears it.
- It is stored as `ai_interviews.sourcer_id` and `sourcer_name` (the name as it was on the day), shown in the interview list, the PDF report ("Sourcer") and Reports > AI interview (column, a Sourcer filter, search, Excel/CSV column).
- A person outside the company cannot be named (422).
- Interviews sent before this change show "Not named" until someone sets it.
