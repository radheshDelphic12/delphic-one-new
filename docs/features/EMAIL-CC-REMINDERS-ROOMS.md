# Email CC / one thread, payment reminder, timesheet email, attachment preview, cabins, meeting rooms (2026-12-02)

## Emails (share profile, email invoice, payment reminder, timesheet to client)
- One dialog (`client/src/components/EmailComposeModal.jsx`) for all four. Every recipient is **To** or **CC** and all go in **one email**, so everyone stays in the same mail thread (reply-all reaches all).
- "Kept in CC (our side)": the sender, the account owner (plus the sales owner and the recruiter for a profile). They are ticked by default and can be unticked.
- **Attachment preview** before sending. A PDF (resume, client CV, invoice) shows inside the dialog. A Word or Excel file is downloaded so it can be checked.
  - Share profile: `GET /submissions/:id/share-email/attachment[?document_id=<client CV>]` serves the same file the mail would carry.
  - Invoice / reminder: `GET /billing/invoices/:id/pdf`.
  - Timesheet: `GET /timesheets/project-timesheet/download?...`.
- **Payment reminder**: Finance > Invoicing > "Send reminder" on a sent, unpaid invoice.
  - The email has the pending amount, the due date and the days overdue, with the invoice PDF attached again.
  - It is written into the invoice's follow-ups. An optional next follow-up date can be set.
- **Client filter** on Finance > Invoicing.
- **Timesheet to client**: Time & Attendance > Project Timesheets > pick an employee and one project > "Email to client".
  - It sends the same Excel as the download to the project's client contacts.
  - Only people who may view others' timesheets (admin / `timesheets.view`) can send it.
  - It is audited as `timesheet_emailed` on the account and listed in the dialog.
- Outbox and Graph accept several To / CC addresses (`lib/email/outbox.js`, `lib/email/graphMail.js`).

## People > Seating: cabins
- A seat is a `desk` or a `cabin` (`office_seats.kind`). Add desks or cabins; the pencil on a seat changes its number, type, zone, and whether it is in use (switch it off or back on).
- "Seat someone" also lists people at other desks ("Move from another desk").
- There is a filter for All / Desks / Cabins. The summary counts cabins and free cabins.
- Fix: the add / seat dialogs no longer close when the save is refused.

## People > Meeting rooms (new)
- Tables: `office_rooms` and `office_room_bookings`, from migration `20261231180000_office_cabins_meeting_rooms`. The API is `/api/v1/meeting-rooms`.
- Everyone sees the rooms of an office on a day timeline (08:00 to 21:00) and books a free slot. To book, click the empty part of a row or use "Book a room".
- A booking that overlaps another one for the same room is refused and names the clashing meeting. The check runs under a row lock, so two people booking the same slot at the same moment cannot both get it.
- Other rules:
  - A booking can be at most 12 hours.
  - It cannot be in the past (15 minutes of grace).
  - The number of people cannot be more than the room's seats.
- The person who booked, or HR (`hr_settings.update` / admin), can cancel. "My upcoming bookings" is listed below the timeline.
- HR adds and edits rooms (name, seats, floor, facilities) and can switch a room off. A room with meetings still to come cannot be deleted.
- Tests: `meeting-rooms`, `seating`, `timesheet-email`, `profile-share-email`, `invoice-email`, `graph-mail`.

## Team always in CC (added 2026-12-15)

Settings > Company holds a team CC list (`orgs.email_team_cc`, `GET/PUT /orgs/current/email-cc`, admin). `lib/email/outbox.js` adds it to every mail going to a client, vendor or candidate. The sender is also forced into CC on invoice, shared profile and timesheet mails.
