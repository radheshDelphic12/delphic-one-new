# Escalations

Built 2026-12-16. Anything that needs immediate attention (mainly for the IT team): a priority with time limits, an owner, one email thread to the people concerned, and automatic escalation when nobody answers. Internal only: no client is ever mailed.

Decisions (owner, 2026-12-16): start with Delphic Global, other companies switch it on in Settings; "management" = admins, plus anyone from the team added in Settings; the time limits below.

## Priorities (editable per company)

| | Respond | Resolve | Clock | Emailed |
|---|---|---|---|---|
| P1 Critical | 15 min | 4 h | 24x7 | IT team, management, project team, reporting manager |
| P2 High | 1 h | 24 h | 24x7 | project team, reporting manager |
| P3 Medium | 4 h | 3 working days | Mon-Fri 9:30-18:30 IST | project leads |
| P4 Low | 1 working day | 7 working days | Mon-Fri 9:30-18:30 IST | the owner |

The owner and people added by hand are always included; the raiser is in CC. When a rule names nobody but the raiser, the IT team is mailed, else management. "Email everyone" is a tick box when raising.

## Flow
Open > Acknowledged ("I'm on it" makes you the owner) > In progress > Resolved > Closed, with Reopen (fresh time limits). Resolving needs a note; P1 and P2 also need the root cause and what stops it from happening again.

A job runs every minute (`jobs/escalations.js`): unanswered past the respond time it moves up one step per further respond time (project leads + IT team, then reporting managers, then management); past the resolve time one alert; a P1 with an owner and no update for 60 minutes reminds the owner.

Who may do what: everyone in the company can view, raise, post updates and attach files; the owner or an admin starts, resolves, reassigns and changes priority; the raiser can also close, reopen and add people; settings are admin only. Delete (hidden everywhere, kept in the table): an admin at any time, the raiser while nobody has accepted it; people are mailed that no action is needed (migration `20261231570000_escalation_delete`).

## Links and report summary
An escalation can be linked to any number of clients, projects, contracts and resources involved (Raise > "Linked to"). Contracts are the Contracts module rows plus project agreements. Linked people join the people mailed. The list shows what each escalation is about and filters by client, project, contract or resource. Report has a headline summary and tables by priority, category, client, project, contract and resource; every number opens exactly those records; "Export summary CSV" downloads it. Table `escalation_links` (migration `20261231800000_escalation_links`, additive; old single client/project links are copied over).

## Technical
- Tables `escalations`, `escalation_events`, `escalation_attachments`, `escalation_settings` (migration `20261231550000_escalations`, additive).
- API `/api/v1/escalations` (`/meta`, `/links`, list, `/:id`, `/:id/actions`, `/:id/attachments`, `/settings`). Route rule `open`; the route checks the company switch and the record rights.
- Mail kind `escalation` through `lib/email/outbox.js`, same subject for the whole life of an escalation. Links use the first `CORS_ORIGIN`. Bell types `escalation_raised|updated|overdue`.
- Client `pages/escalations/`, sidebar "Escalations".
- Tests `server/tests/escalations.test.js`.

## Limits and later
- Email only: at night a P1 may not be seen; Microsoft Teams or phone alerts would be the next step.
- If Delphic One itself is down it cannot alert; that needs an outside uptime monitor.
- Later: one-click escalate from a Project Management ticket, automatic escalations from server / CI failures.
