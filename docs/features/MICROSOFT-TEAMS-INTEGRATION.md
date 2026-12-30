# Microsoft Teams integration (Delphic One + Microsoft 365)

> **Status:** Plan. **Phase 1.2 (Teams meeting in the organiser's Outlook calendar) is built** for interview rounds and client/vendor follow-up meetings, switched off by default. It needs `Calendars.ReadWrite` (application, admin consent, limited to the organisers' mailboxes) on the Azure app and `TEAMS_INTEGRATION_ENABLED=true` in the server `.env`. It has only been tested against a fake Graph, never the real one. The rest is not built. No timeline set.
>
> **How 1.2 works:** a "Create a Teams meeting in my Outlook calendar" tick box (shown only when `GET /integrations/teams/status` says available) on Interview plan / Interview rounds and Accounts > Meetings. The event is created in the mailbox of the person saving (`server/src/lib/microsoft/teamsMeetings.js`), the join link is saved on the round / meeting, and Outlook sends the invites (our own .ics mail is skipped so nobody is invited twice). Moving a round or meeting moves the Outlook event; cancelling or deleting a client meeting cancels it. If Graph fails the record is still saved and the user is told to paste a link by hand.
> **Created:** 2026-12-04
> **Decision:** On 2026-12-04, in the official group, Paras decided to **integrate Delphic One with Microsoft (Teams / Microsoft Graph APIs) instead of building our own chat and video**. Biswajit agreed. An in-house mail server was ruled out on cost (about ₹2 lakh for a server plus ₹1 lakh for a backup).
> **Replaces:** the "Delphic One Connect" proposal (own chat, calls and video on LiveKit). That proposal is parked. Its PDF is kept outside the repo.
> Related: [RD-NOTIFICATIONS-AND-CALENDAR.md](RD-NOTIFICATIONS-AND-CALENDAR.md) (MS Teams extension points), [ACCOUNT-CLIENT-MEETINGS.md](ACCOUNT-CLIENT-MEETINGS.md), [EMAIL-CC-REMINDERS-ROOMS.md](EMAIL-CC-REMINDERS-ROOMS.md), [RECORDINGS-SHAREPOINT.md](RECORDINGS-SHAREPOINT.md), [TEAM-AVAILABILITY.md](TEAM-AVAILABILITY.md).

---

## 1. Goal

Teams stays the place where people chat, call and hold meetings. Delphic One becomes the place where the work happens, and the two are joined so that people do not copy information between them:

1. A meeting scheduled in Delphic One (interview, client meeting, internal meeting) gets a **Teams link automatically** and appears in everyone's **Outlook / Teams calendar**.
2. Delphic One **alerts reach people in Teams** (channel posts now, personal messages with action buttons later).
3. Delphic One shows **Teams status** (Available, Busy, In a meeting, Out of office) next to people's names.
4. **Chat or call a colleague in Teams** in one click from any person in Delphic One.
5. Outlook / Teams meetings (including meetings that clients host) show in the **Delphic One Calendar**.

**Not in scope:** our own chat, calls or video. Any media server. Replacing Microsoft 365 email.

---

## 2. What exists today

| Piece | Where | State |
|---|---|---|
| Azure app (app-only) with `Mail.Send`, limited to the sending mailbox | `server/src/lib/email/graphMail.js`; env `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID`, `MS_GRAPH_CLIENT_SECRET` | Live: all Delphic One mail goes out through Graph |
| SharePoint upload of interview recordings (same Azure app) | `RECORDINGS_SP_SITE_URL`, `RECORDINGS_SP_LIBRARY`; tenant `cozzera.sharepoint.com` | Live |
| Reserved Teams fields on interview rounds | `InterviewRound.online_meeting_provider`, `InterviewRound.external_event_id` | Columns exist, nothing writes them |
| Reserved Graph config for Teams meeting creation | `config/env.js` `msGraph` ("Teams meeting creation still reserved") | Read by nothing yet |
| Notification dispatch with one choke point and a channel-agnostic envelope | `server/src/lib/notifications/dispatch.js`, `eventCatalog.js` ("a future email / MS Teams channel formats from the same shape") | In-app and email channels live; Teams channel not built |
| Calendar invites sent by Delphic One itself (`.ics` attachment) | `lib/email/outbox.js` (`icalEvent`), `graphMail.js` | Live for interviews and meetings |
| Client meetings (`ClientMeeting`, attendees, `link`), room and cabin bookings (`RoomBooking`) | Calendar, Accounts, Offices | Live; meeting link is typed in by hand |

---

## 3. Features, in the suggested order

### Phase 1: Quick wins

**1.1 Chat and call in Teams from Delphic One (deep links)**
- "Chat in Teams" and "Call in Teams" buttons wherever an employee appears: Directory, Org chart, Team availability, employee profile, and the interviewer on an interview round.
- Links: `https://teams.microsoft.com/l/chat/0/0?users=<email>` and `https://teams.microsoft.com/l/call/0/0?users=<email>&withVideo=true`. A link can also start a group chat with several people and a topic, for example everyone on a requirement.
- No Azure permission and no backend work. Client only.

**1.2 Teams meeting link created automatically**
- When an interview round, client meeting or internal meeting is scheduled with mode "Online", Delphic One creates the meeting in the organiser's Outlook calendar through Graph:
  `POST /users/{organiser}/events` with `isOnlineMeeting: true` and `onlineMeetingProvider: "teamsForBusiness"`.
- Outlook sends the invites (internal people and external guests such as candidates and client contacts). The Teams join link comes back in `onlineMeeting.joinUrl`.
- Store it: `meeting_link` / `link` = join URL, `online_meeting_provider = 'teams'`, `external_event_id` = Graph event id. `ClientMeeting` needs the last two columns (additive migration).
- Reschedule: `PATCH /users/{organiser}/events/{id}`. Cancel: `POST /users/{organiser}/events/{id}/cancel`. Both are sent to attendees by Outlook.
- **Avoid double invites:** when a Teams event is created, Delphic One must not also send its own `.ics` invite for the same meeting. Reminders and notifications from Delphic One stay as they are.
- **Fallback:** if Graph fails, the meeting is still saved, the user sees "Teams link could not be created" and can paste a link by hand, as today. A Graph error never blocks saving.
- A room or cabin booking can still be attached in the same form. Rooms stay in Delphic One (they are not Exchange room mailboxes).

**1.3 Alerts posted to Teams channels**
- Each company can link Teams channels to Delphic One event types. Examples: #sales gets "requirement created" and "candidate submitted to client"; #hr gets "leave requested" and "resignation submitted"; #finance gets "invoice approved".
- Mechanism: a **Teams Workflows webhook** ("When a Teams webhook request is received", then post to the channel). An admin creates it in the channel and pastes the URL into Delphic One. The old Office 365 incoming-webhook connectors are being retired by Microsoft, so do not build on them.
- Delphic One posts an Adaptive Card: title, short detail, and an "Open in Delphic One" button. It is built from the same envelope that `renderNotification` already produces.
- Delivery goes through a small outbox (like `email_outbox`), so a Teams outage never affects the business transaction. This follows the "never throws" rule in `dispatch.js`.

### Phase 2: Calendar and status

**2.1 Outlook / Teams meetings in the Delphic One Calendar**
- Read each person's calendar with `GET /users/{id}/calendarView?startDateTime=…&endDateTime=…` and show the events in the Delphic One Calendar as a separate layer (for example "Outlook"), with a Join button for Teams links. Client-hosted Teams meetings appear here too.
- Read on demand with a short cache. No full copy of people's calendars is stored. Private events show only as "Busy".

**2.2 Free / busy check when scheduling**
- In the meeting form, `POST /users/{organiser}/calendar/getSchedule` checks attendees' Outlook availability and shows free, busy or out of office before the invite is sent. Leave from Delphic One is shown as well.

**2.3 Teams status in Delphic One**
- `POST /communications/getPresencesByUserId` for the people on screen (batched, cached for about 1 minute).
- Show a status dot (Available, Busy, Do not disturb, Away, In a meeting, Offline) in Directory, Org chart, Team availability and people pickers.
- Needs each user's Microsoft account id: add `User.ms_user_id`, filled by matching work email through `GET /users?$filter=mail eq '…'` (one-off sync, then on user create).

**2.4 Leave → Outlook out-of-office (optional)**
- When leave is approved, set the person's automatic reply for the leave dates (`PATCH /users/{id}/mailboxSettings`, `automaticRepliesSetting`, scheduled). Teams then shows "Out of office" on its own. Off by default; each company switches it on.

### Phase 3: Delphic One inside Teams

**3.1 Delphic One bot for personal alerts**
- A Teams app with a bot (Azure Bot Service; the Teams channel is free) sends **personal** messages: "Leave request from X: Approve / Reject", "Interview in 15 minutes: Join", "You were assigned REQ-2041".
- Buttons act in Delphic One through the bot (Adaptive Card actions), so simple approvals happen without opening Delphic One.
- This becomes a new channel in `dispatch.js` next to in-app and email. Each user can choose per event type in the existing notification preferences.
- The app is uploaded once by the Teams admin and pinned for everyone.

**3.2 Delphic One tab in Teams**
- The same Teams app adds a "Delphic One" tab in the Teams left bar that opens Delphic One inside Teams.
- Needs: Delphic One allows framing by Teams (`frame-ancestors` for `teams.microsoft.com` and related hosts), and sign-in works inside the tab (Microsoft single sign-on later, normal login first).

### Phase 4: Meeting content (optional)

**4.1 Interview transcript and recording on the interview round**
- After a Teams interview ends, fetch the transcript (`GET /users/{organiser}/onlineMeetings/{id}/transcripts`) and attach it to the interview round. Optionally, the existing AI features (off by default) draft a feedback summary for the interviewer to edit. A recording link can be stored next to the existing SharePoint recordings.
- Needs meeting transcription switched on in Teams, and consent rules for candidates. Decide with HR before building.

---

## 4. Microsoft permissions needed

All on the existing Azure app, or better on a **dedicated "Delphic One" Azure app** with a fresh secret (recommended: the current secret has been shared in chat before and should be rotated anyway). Admin consent by the Microsoft 365 global admin.

| Feature | Permission (application unless noted) | Scope limit |
|---|---|---|
| 1.1 Deep links | None | - |
| 1.2 Teams meetings via calendar events | `Calendars.ReadWrite` | Limit to the organisers' mailboxes (Exchange application access policy or RBAC for Applications, same as `Mail.Send` today) |
| 1.3 Channel alerts | None in Azure; Workflows webhook per channel | Webhook URL stored encrypted |
| 2.1 / 2.2 Calendar read and free/busy | `Calendars.ReadWrite` (above) or `Calendars.Read` | Same mailbox scope |
| 2.3 Status | `Presence.Read.All`, `User.Read.All` (to map users) | Tenant-wide read |
| 2.4 Out-of-office | `MailboxSettings.ReadWrite` | Same mailbox scope |
| 3.1 / 3.2 Bot and tab | Azure Bot registration + Teams app package | Uploaded in Teams admin centre |
| 4.1 Transcripts | `OnlineMeetingTranscript.Read.All` (+ Teams application access policy) | Organisers only |

---

## 5. Changes in Delphic One

**Data (additive migrations only):**
- `User.ms_user_id` (nullable).
- `ClientMeeting.online_meeting_provider`, `ClientMeeting.external_event_id` (nullable). `InterviewRound` already has them.
- `TeamsChannelLink`: company, channel name, encrypted webhook URL, event types, active flag.
- `teams_outbox`: queued channel and bot posts with status and retries (same pattern as `email_outbox`).
- Phase 3: a bot conversation reference per user (needed to message someone proactively).

**Backend:**
- `lib/microsoft/graphClient.js`: one token cache and a request helper, shared with `graphMail.js` (move the token code out of the mail file).
- `lib/microsoft/teamsMeetings.js`: create, update and cancel the event, mapping Delphic One meetings to Graph events.
- `lib/notifications/teamsChannel.js`: Adaptive Card from the notification envelope, posted through the outbox.
- New routes go into `routeRules.js` like every new route. Admin settings sit under the existing admin / integrations area.
- Switch: `TEAMS_INTEGRATION_ENABLED` (off by default) plus per-company settings, so nothing changes until a company switches it on.

**Client:**
- Teams buttons (1.1), the "Teams meeting" toggle in meeting forms (1.2), admin page for channel links (1.3), Outlook layer and Join buttons in the Calendar (2.1), status dots (2.3).

**Tests:** service tests with a mocked Graph client (create, update, cancel, failure fallback, no double invite), card rendering, outbox retry, permission checks on the settings routes.

---

## 6. Cost

- **Microsoft licences:** nothing extra. Graph calendar, presence and mail APIs are part of Microsoft 365. Every user needs a Microsoft 365 licence with Teams and a mailbox, which we already have.
- **Azure Bot Service:** the Teams channel is free.
- **Teams Workflows:** included with Microsoft 365. Confirm that the webhook trigger is available on our plan.
- **Servers:** runs on the existing Delphic One server. No media server and no new instance.
- **Optional transcripts (Phase 4):** check whether Microsoft meters the API used at that time.

---

## 7. Open questions (to confirm with Paras / IT)

1. Which Microsoft 365 tenant(s) do the group companies use? Does every company's staff have mailboxes in the `cozzera` tenant, or do some use another tenant or domain?
2. Who is the meeting organiser: the person scheduling in Delphic One (their own calendar) or a shared mailbox (for example `meetings@`)? Recommendation: the person scheduling.
3. Do all Delphic One users have the same email in Microsoft 365? This is needed for mapping and status.
4. Which channels should get which alerts, per company?
5. Who in IT gives admin consent, sets up the mailbox scope, and uploads the Teams app?
6. Interview transcripts (Phase 4): is candidate consent needed, and how long should transcripts be kept?
7. Rushi's suggestion of a simple in-app chat inside Delphic One is not part of this plan. Confirm it is dropped, or keep it as a separate later idea.

---

## 8. Rollout

1. IT creates or updates the Azure app, rotates the secret, grants Phase 1 permissions and sets the mailbox scope.
2. Turn on for one company (Delphic Global) and one team (Sales + Recruitment). Check that Teams links, invites, reschedules and cancellations behave correctly with internal people and external candidates.
3. Add channel alerts for that team and adjust the noise level (which events are worth posting).
4. Roll out to the other companies, then start Phase 2.
