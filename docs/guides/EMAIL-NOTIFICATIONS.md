# Email notifications: what is sent today

Snapshot taken on 2026-12-22 from the code (branch `super_admin_branch`). It lists every email the server can send, who gets it,
and what triggers it. Production SMTP/Graph setup is in [EMAIL-SMTP-PRODUCTION.md](EMAIL-SMTP-PRODUCTION.md).

## 1. How mail leaves the system

Every mail is first written to the `email_outbox` table (`server/src/lib/email/outbox.js`, function `enqueue`). A job
(`server/src/jobs/emailOutbox.js`) empties the queue **every minute**.

| Topic | Behaviour |
|---|---|
| Transport | Microsoft Graph if its three env values are set; otherwise SMTP. Neither set: rows are marked `skipped` and nothing leaves. |
| From address | `NOTIFICATIONS_EMAIL_FROM`; if unset, `Delphic One <no-reply@delphic.local>`. |
| Retries | A failed row is retried until 5 attempts, then stays `failed` (the error is in `last_error`). |
| Failure isolation | `enqueue` never throws. A mail problem never rolls back the business action. |
| Team CC | For outside-facing kinds the team list (Settings > Company, `email_team_cc`) is always CC'd: `invoice_email`, `invoice_reminder`, `profile_shared`, `vendor_requirements`, `timesheet_email`, `letter_signed`, `fnf_documents`, `vendor_invoice`, `vendor_payment`, `candidate_feedback`. |
| Layout | Plain text is wrapped in the standard HTML template (`lib/email/template.js`). |

## 2. Mails that follow notification preferences

Sent by `notify()` (`lib/notifications/dispatch.js`). Email is independent of the bell. A user with no saved preference gets the
matrix default (`ROLE_EVENT_MATRIX` in `lib/notifications/eventCatalog.js`). A saved preference overrides it. **Admins are
copied on every event, but admin email is opt-in** unless the event sets `defaultEmailAdmins`.

| Event | Email by default | Goes to | Admin mailed by default |
|---|---|---|---|
| Interview scheduled | Yes | People following the candidate (bda, sales, recruiter) | No |
| Interview rescheduled | Yes | Same | No |
| Interview cancelled | Yes | Same | No |
| Interview reminder (24h and 1h before; job runs every 15 min) | Yes | Same | No |
| Candidate offer sent | Yes | recruiter, sales, bda | No |
| AI interview result | Yes | The recruiter who sent it | No |
| Resignation submitted | Yes | Employee-side roles and HR | **Yes** |
| Resignation, manager updated | Yes | Same | **Yes** |
| Resignation decided | Yes | The employee | No |

All other events are **bell only** unless the user turns email on in preferences: account activated, requirement
created/assigned/unassigned/status, interview feedback, submitted to client, candidate rejected/backout/closed, escalation
raised/updated/overdue (escalations send their own mail, see section 3), PM ticket events, asset tickets, timesheet events,
increment review due, bench countdown, celebration wish, Speak Up, vendor portal events.

## 3. Mails sent directly by a module

| Kind (`email_outbox.kind`) | Trigger | Recipients | Source |
|---|---|---|---|
| `invoice_email` | User emails a client invoice (single or several invoices in one mail) | Client contacts chosen on the send screen, plus team CC | `modules/billing/invoiceEmail.service.js`, `modules/groupInvoices/invoiceEmail.service.js` |
| `invoice_reminder` | User sends a payment reminder | Same | same |
| `timesheet_email` | User emails a timesheet to the client | Client contacts plus team CC | `modules/timesheets/timesheetEmail.service.js` |
| `profile_shared` | User shares a candidate profile with a client | Client contacts plus team CC | `modules/submissions/profileShare.service.js` |
| `vendor_requirements` | User emails requirements to a vendor | Vendor contacts plus team CC | `modules/vendorEmail/vendorEmail.service.js` |
| `candidate_feedback` | Interview feedback sent to the candidate | The candidate | `modules/interviewTemplates/interviewTemplates.service.js` |
| `ai_interview_invite` | AI interview link sent to a candidate (two places) | The candidate | `modules/aiInterviews/aiInterviews.service.js` |
| `assessment_invite` | Assessment link sent | The candidate | `modules/assessments/assessments.service.js` |
| `calendar_invite` | Calendar invite with `.ics` attached | Invitees | `modules/invites/invites.routes.js` |
| `letter_signed` | Letter sent for signing, signed copy sent, copy to CC | Recipient, CC list, team CC | `modules/letters/letterSend.service.js` |
| `document_signing` | Signing request, "signed, waiting for the other side", "signed by both parties" | Signer, HR, requester | `letterSend.service.js`, `modules/documentCentre/documentCentre.service.js` |
| `fnf_documents` | F&F settlement pack sent | The employee plus team CC | `modules/payroll/fnfStatement.service.js` |
| `employee_onboarding` / `employee_offboarding` / `employee_fnf` | HR drafts and sends from People > Emails | The employee, optional CC | `modules/employeeEmails/employeeEmails.service.js` |
| `escalation` | Raised, updated, or deleted (people are told to stop); overdue checks run every minute | Everyone concerned, in one thread, plus CC | `modules/escalations/escalations.service.js` |
| `leave_applied` | An employee applies for leave | The reporting manager and the leave mailing list (not the applicant) | `modules/leave/leave.service.js` |
| `whistleblower_new` | A new Speak Up complaint | Group superadmins only. The mail carries no subject, details or reporter, only reference, company, category, mode and a link. | `modules/whistleblower/whistleblower.service.js` |
| `vendor_portal_password_reset` | Vendor portal "forgot password" (one per minute per login) | The vendor portal user | `modules/vendorPortal/vendorPortal.service.js` |

## 4. Not emailed today

- Leave approved or rejected: the employee gets no email. Only the application mail above goes out, to the manager and the list.
- Payslips and salary payment: no automatic mail.
- Project Management tickets (assigned, status, comment, due soon): bell only.
- Increment review, bench countdown, celebration wishes: bell only.
- Group Dashboard and reports: nothing is mailed.
- `vendor_invoice` and `vendor_payment` are listed in the team-CC set in `outbox.js`, but no code enqueues them yet.

## 5. Scheduled jobs that produce mail or bell items

| Job | Schedule | Produces |
|---|---|---|
| `emailOutbox` | every minute | Sends the queue |
| `escalations` | every minute | Overdue escalation checks |
| `interviewReminders` | every 15 minutes | T-24h and T-1h interview reminders |
| `lwdExit` | 00:10 daily | Last working day processing |
| `celebrationWishCleanup` | 00:05 daily | Clean-up only |
| `incrementReminders` | 00:20 daily | Bell item for Super Admin |
| `benchCountdown` | 00:30 daily | Bell item for the person on the bench and admins |
| `pmDueSoon` | 08:30 daily | Bell item for PM tickets |

## 6. Checklist when "no mail arrived"

1. Production has Graph or SMTP env values (see EMAIL-SMTP-PRODUCTION.md). If not, rows show `skipped` / `smtp_not_configured`.
2. Look at `email_outbox` for the row: `status`, `attempts`, `last_error`.
3. The recipient has an email address and an active account (people without either are dropped silently).
4. For preference-based mails, the user has not muted email for that event in Notification preferences.
5. Admins: remember email is opt-in for them on most events.

## 7. Adding a new mail

Queue it with `enqueue(prisma, { orgId, kind, to, cc, subject, text })`, or with `notify()` if it should respect preferences.
Add the kind to `EXTERNAL_KINDS` in `outbox.js` if it goes outside the company, and update this page.
