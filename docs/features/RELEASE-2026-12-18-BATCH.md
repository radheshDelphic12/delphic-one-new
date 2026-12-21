# Batch of 2026-12-18 (Skills trend, Directory follow-ups, Travel meeting feedback, vendor bank details, timesheet gaps)

Everything below is committed on `super_admin_branch` locally. Genuine commits: `9d44591`, `2ceec92`, `9beac86`, `5ddae9c` (pushed 2026-12-18, CI + Deploy passed, live on prod) and `66b72c1` (timesheet gaps, local only, **not pushed**).

## Reports > Skills trend (ticket 185)
- Requirements created and candidate profiles added per skill, month by month (market trend). Filters: dates, primary / all skills, top N, search, requirement type, client, profile source.
- Every count is clickable and opens the records behind it; Export CSV; live refresh every 60 s.
- Files: `server/src/modules/reports/skillsTrend.service.js`, `client/src/pages/reports/SkillsTrend.jsx`, test `reports-skills-trend.test.js`. Roles: admin, sales, bda, recruiter.

## Group Directory follow-ups
- The follow-up note is the rich-text editor (line breaks and formatting kept); earlier follow-ups can be edited and deleted. The contact's last-connected / next-follow-up dates follow the newest follow-up.
- `PATCH` / `DELETE /group-directory/:id/followups/:followupId`.

## Travel meeting feedback (Group Dashboard > Work > Travel)
- Optional feedback on any meeting linked to a trip (any company). Tick "Also add as a follow-up in the Directory" and pick a contact: the same note is that contact's follow-up (chip "From travel meeting: ..." in the Directory).
- Tables: `group_meeting_feedback` (one per group + meeting key), `group_directory_followups.meeting_key / meeting_label` (migration `20261231610000`).
- Sync both ways: editing the follow-up in the Directory changes the feedback; deleting the follow-up there keeps the feedback text and drops only the link; deleting the feedback removes its follow-up.
- API: `PUT / DELETE /super-dashboard/group/travel/:id/meetings/:key/feedback`. UI: `client/src/pages/groupOverview/MeetingFeedback.jsx`. Test in `group-travel.test.js`.

## Vendor portal: bank details
See `docs/features/VENDOR-PORTAL.md` (section "Bank details"). Vendor sends, company approves (`vendor_portal.manage`), then it becomes the vendor account's bank fields. Migrations `20261231615000` (notification enum values) and `20261231620000` (table `vendor_bank_change_requests`).

## Time & Attendance > Timesheet gaps (local, not pushed)
- A day on which someone else logged hours on the same project is **covered** (blue number, tooltip names who), not a gap for the allocated person (a manager is allocated, the team logs). Red cross only when nobody logged on the project that day.
- `server/src/modules/timesheets/missingMatrix.service.js`, `client/src/pages/time/TimesheetGapsTab.jsx`, test `timesheet-gaps.test.js`.
- Open question for the owner: a project with several allocated people where only one logs now covers the others too.

## Where each is found
| Feature | Where |
|---|---|
| Skills trend | Reports > report picker > Skills trend |
| Directory follow-up editor | Group Dashboard > People & places > Directory > Follow-up |
| Travel meeting feedback | Group Dashboard > Work > Travel > trip > Meetings |
| Vendor bank details | Vendor portal > Bank details; company side Accounts > vendor > Vendor portal card |
| Timesheet gaps | Time & Attendance > Timesheet gaps |
