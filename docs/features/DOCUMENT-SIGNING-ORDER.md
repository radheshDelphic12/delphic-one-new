# Document signing in a sequence, with a view-only step

Asked 2026-12-07: "set the sequence of signing, also give view mode; the HR team sets the sequence in which signing requests go."
Where: People > Documents > Sign (send, sign), same screen as before. (Letters from People > Letters keep their own single-signer "Sign & send".)

## Sending (anyone with Documents > upload)
"Send for signature" now has **Who signs it, and in which order**: a list of people, top to bottom.
- each row: the person, **Signs** or **Only views**, move up / down, remove; **Add another person** (up to 10; a person once);
- at least one person must sign; a person without a saved signature is marked "(no signature yet)" and the form warns, they have to add it under My signature first;
- one row = the old way (one signer), nothing changes for that.

## What happens
1. Only the **first** person is asked (email "Please sign" / "Please review"). The others see the request among theirs (Documents I sent or am signing), can open it to look at it, but cannot act yet.
2. A **signer** places the signature as before. The signature goes on the copy that already carries the earlier signatures ("Signed so far" button shows it). The turn moves to the next person, who is emailed.
3. A **view-only** person opens the document, reads it and presses **I have seen it** (or **Send back** with a reason = the request stops as "Not signed" with the reason). Then the next person is asked.
4. When the last signer has signed, the request is **Signed**: the sender is emailed; people whose step is only viewing *after* the last signature are informed by email (nothing to do, they do not hold it up) and can open the signed copy.
5. Download, attach to the client / vendor / employee record: as before, from the finished copy.

Rules: a view-only person cannot sign and a signer cannot press "seen" (clear message). Declining stops the whole request. Cancelling (sender or a document manager) stops it and removes the half-signed copy; the person who is up is told. Nobody out of turn can sign.

## Code
- `signature_requests.steps` (json: user, role, status, time) and `step_index`; `signer_user_id` always = whoever is up, so every old query / screen keeps working. Migration `20261231290000_signing_sequence` (additive). Requests made before this have no steps and behave as a one-person order.
- `documentCentre.service.js`: `createRequest` (steps or `signer_user_id`), `sign` (works on the latest copy, advances or finishes), `seen`, `currentFile`, `decline`, `cancel`, `listSigners({ all })`.
- Routes: `POST /document-centre/sign-requests` (`steps` json field), `POST /sign-requests/:id/seen`, `GET /sign-requests/:id/current`, `GET /signers?all=1` (everyone, for view-only steps).
- Client: `SignTab.jsx` (order editor, order shown per request), `SigningStudio.jsx` (view-only mode, "the order" panel).
- Test: `server/tests/document-centre.test.js` (order test: sign, view, sign, trailing view; mails; cancel removes the partial copy).

## Open
- A view step cannot be skipped by the sender once the turn is on it (cancel and resend, or the person presses Seen / Send back). A "skip this person" button can be added if HR needs it.
- No reminder emails for a request that waits long (the list marks it "waiting for more than 2 weeks").

## Who can act on a document (2026-12-08)

- Anyone it is sent to can open it, sign it or confirm it, and keep their own signature, even without access to People > Documents. They see only their own requests, under **Sign documents** in the menu (`/sign-documents`; the email links there).
- The company stamp stays with people who have Documents access.
- Signature and stamp pictures up to 600 KB can be saved (they were refused above about 75 KB).

## Sign boxes, emails with the sender in CC, live status (2026-12-10)

This replaces points 1, 2 and 4 of "What happens" above where they differ.

**Sending** is two screens: (1) PDF, title, tag, who signs and in which order; (2) **Where do they sign?** - the sender puts a signature box (and, with Documents access, a company stamp box) on the pages for every signer, drags and resizes them. Every signer needs a signature box. Fill the document first, then upload the PDF.

**Signing:** the signer clicks their highlighted boxes (or "Fill all my boxes") and presses Sign and finish. Without a saved signature they add it on the same screen. Requests made before boxes existed keep the drag-your-signature way. Turned (scanned) pages are handled.

**Emails** (kind `document_signing`; the link opens the document, `/sign-documents?doc=<id>`):

| When | To | CC |
|---|---|---|
| It is someone's turn | that person | sender |
| A signer signed, more to come ("Signed 1 of 2") | that signer | sender |
| Last signature ("Signed by everyone"), signed PDF attached | sender | everyone in the order |
| Declined / cancelled | sender / person whose turn it was | the other of the two |

The PDF is attached up to 2.8 MB with Microsoft Graph (its message limit), 10 MB with SMTP; a bigger copy is downloaded from the portal.

**Status** (Documents > Sign): each person shows "Signed <time>", "Pending - with them since <time>" or "Not sent to them yet"; overall "Waiting for <name>", "n of m signed", "Signed by everyone". Read again when the tab gets focus.

Boxes live in `signature_requests.steps[].fields` (no migration). Only people of the company can be signers; outside parties cannot yet.
