# Tool / AI subscriptions (People > Subscriptions, My subscriptions)

Built 2026-12-31. Tracks the AI and tool subscriptions the company holds (Claude, Cursor, ChatGPT and others), who uses each, when each runs out, and whether an employee who paid was reimbursed. Manual entry; nothing is bought or billed through it.

## What it does
- **Categories** (a tool, for example Claude or Cursor): added, renamed and deleted from the Categories button. A category with subscriptions cannot be deleted.
- **Subscription**: category, plan name, account it is under (never a password), **slots**, **users** (a slot per person; more people than slots is refused), **start and end date (both required)**, cost and currency, who paid, notes.
- **Status from the dates**: Active, Expiring soon (ends within 30 days), Expired, Starts later. Expired ones stop counting as held slots.
- **Reimbursement**: "who paid" is the company (nothing to claim) or an employee (they claim it back). For an employee: Not claimed yet / Claimed / Reimbursed (with a date, today if left empty). It can be changed from the table row.
- **Counts are clickable**: the five totals at the top and every number on a category card (subscriptions, people, expiring, expired, to reimburse) open the register filtered to those rows; the users count on a row opens the list of people.
- **By person** view: who has which subscriptions (expired ones optional); the count opens the register for that person.
- **Requests**: anyone asks from **My subscriptions** (tool, plan, why, from, until, will they claim it back: all required). Whoever edits Assets (Diksha) sees them under Subscriptions > Requests (red count) and approves into a new subscription, or into a free slot on one that exists, or rejects with a reason. The requester sees the decision and the note, and can cancel while it is pending.

## Where
- Server: `server/src/modules/subscriptions/` (`subscriptions.*` = register, `subscriptionRequests.*` = requests and "my" endpoints). Mounted at `/api/v1/subscriptions` and `/api/v1/subscription-requests`.
- Client: `client/src/pages/people/SubscriptionsPage.jsx`, `MySubscriptionsPage.jsx`, `subscriptionsShared.js`; tabs in `PeopleHubPage.jsx`.
- Access: the register and the approvals use the **Assets** permissions (view / create / update / delete) in `routeRules.js`; `/subscription-requests/mine/*` is for everyone (`basic.home`) and returns only the person's own rows.
- Migrations (additive): `20261231980000_tool_subscriptions`, `20261231985000_subscription_requests`.
- Tests: `server/tests/subscriptions.test.js`.

## Not built (ask first)
- No email or in-app notification when a request is made or decided (the approver sees the red count on the tab).
- Not linked to the Reimbursements module: the tag here is for monitoring only.
- No renewal reminders by mail, no per-subscription price history.
