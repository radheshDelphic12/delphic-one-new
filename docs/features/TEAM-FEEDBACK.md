# Team Feedback (cross feedback about a colleague)

Built 2026-12-28. Delphic Global (master workspace) only. Migrations (additive): `20261231760000_team_feedback` (`team_feedback`, `team_feedback_viewer`), `20261231770000_team_feedback_other_kind` (`kind_other`).

## What it does
- Any signed-in colleague (team member, HR, the founders) gives feedback **about another colleague**: kind (Appreciation / Needs improvement / Concern or problem / Other - choosing Other opens a box to type the kind yourself, e.g. "Time keeping"), optional 1-5 rating, a message. Never about yourself.
- Only the **viewers an admin names**, plus admins who hold `Team Feedback > manage` (and the group superadmin), can read it. The person it is about never sees it. A giver sees only what they gave (`My feedback`).
- Viewers get a per-colleague summary (count by kind, average rating, latest) and the full list, filtered by colleague or kind. The giver's name is shown to viewers (not anonymous).
- Admin tab "Who can read it" replaces the viewer list (checkbox picker). Managers can delete a wrong entry.

## Where
- Where: Time & Attendance > **Team feedback** tab, right after Team availability (`/attendance?section=team-feedback`). Every colleague card on Team availability has a **Give feedback** link that opens the form with that person already picked. The old `/team-feedback` link redirects there. No separate sidebar item. API `/api/v1/team-feedback` (`meta`, `POST /`, `mine`, `GET /`, `viewers` GET/PUT, `DELETE /:id`).
- Permissions: `basic.team_feedback` (everyone), `team_feedback.manage` (choose viewers, delete). Route rules in `lib/access/routeRules.js`; the read check is in the service.
- Code: `server/src/modules/teamFeedback/`, `client/src/pages/teamFeedback/TeamFeedbackPage.jsx`, test `server/tests/team-feedback.test.js`. Adoption registry entry `wb.team-feedback`. Client: `TimeAttendanceHubPage.jsx` (tab), `TeamAvailability.jsx` (button).

## Not built (ask if wanted)
Anonymous option, email/notification to viewers when feedback arrives, per-team scoping (today anyone can give about any colleague), feedback tied to a project or month.
