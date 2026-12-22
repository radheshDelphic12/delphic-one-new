# Letters: Sign & send

Asked 2026-12-03: HR (Diksha) had to download a letter, upload it to Documents, have the director's signature and stamp placed, download
the signed PDF and email it by hand. Now it is one click.

## How it works
1. **People > Letters > Sign & send** on an issued letter. The dialog is filled in already:
   - **Signed by**: the signatory named on the letter when they have a saved signature (else the first person with one);
   - **company stamp** beside the signature (ticked when a stamp is uploaded);
   - **Send to**: the employee's company (login) email, else the email on the letter; **CC**: the sender; subject and message.
2. **If you are not the signatory** ("Send to Paras to sign"): a signature request goes to the signatory (email + Documents > Sign
   documents > "Waiting for your signature", marked "Letter: once you sign, it is emailed to ..."). The letter row shows
   "Waiting for <name>". The signatory presses **Sign & send** (one click, no placing): the letter PDF is made again with their saved
   signature under "Yours sincerely,", the stamp beside it and "Digitally signed by ... on ...", then
   - emailed to the recipients with the signed PDF attached (email kind `letter_signed`),
   - saved in the employee's documents ("<template> <serial> (signed)"),
   - the letter shows "Signed & sent <date>", HR gets an email, and it is audited (`letter_sent_for_signature`, `letter_signed_and_sent`).
3. **If you are the signatory** ("Sign & send now"): all of step 2 happens at once.
- A letter waiting for a signature cannot be sent again until it is signed; a cancelled letter cannot be sent; "Send again" sends a new
  signed copy after the first one.

## The person signs too (2026-12-08)
Order: HR sends -> the signatory signs -> the person signs -> **Signed by both parties**.

- **Only the named signatory signs.** When the letter's "Signed by (name)" matches a person of the company, only they can be chosen. HR
  can no longer sign it off under their own saved signature. If the name matches nobody, anyone with a saved signature can be chosen.
- **"<person> signs it too"** in the dialog is ticked for offer, appointment and appraisal letters, unticked for the others.
- After the signatory signs, the person gets the PDF and a private link (`/letter-sign/<token>`, no login, 30 days). The CC gets a copy
  without the link. The person types their name, draws or uploads a signature, ticks that they accept, and signs.
- The final PDF carries both signatures. It is emailed to the person, the signatory and HR, replaces the copy on the employee's file, and
  is what **PDF** downloads. A letter signed by both cannot be sent again.
- Lost or expired link: **Send again** on the letter > **Send the link again** (the old link stops working). Cancelling or deleting the
  letter stops the link.
- Letters sent before this change keep "Signed & sent"; **Send again** can ask for the person's signature.

Data: migration `20261231350000_letter_recipient_signature` (additive, `signature_requests.recipient_*`; only a hash of the token is
stored). Routes: `GET/POST /public/letter-sign/:token`, `GET .../pdf`, `POST /letters/:id/resend-sign-link`.

## Fields HR is asked to fill
New letter shows what the chosen template asks for before the person is picked, and says so when it asks for nothing. A record field that
is empty (no designation on file, say) gets a box too. Details of its own (new CTC, effective date) come from the template:
Templates > Edit > Your own fields.

## Code
- `server/src/modules/letters/letterSend.service.js` (preview, send, signAndSend); routes `GET/POST /letters/:id/send`
  (letters.create) and `POST /document-centre/sign-requests/:id/sign-and-send` (documents.sign; route rule updated).
  `documentCentre.sign()` hands a letter request to `signAndSend` too.
- `letters.pdf.js`: `letterPdf(letter, { signing: { signature, stamp, signedBy, signedOn } })` draws the signature block.
- Migration `20261231210000_letter_sign_and_send` (additive): `signature_requests.letter_id / auto_send / sent_at`,
  `letters.sent_at / sent_to`.
- Client: `pages/people/SendLetterDrawer.jsx`, `LettersPage.jsx` (button + status), `pages/documents/SignTab.jsx` (one-click button).
- Test: `server/tests/letter-sign-send.test.js`.

## Before using it
- The signatory (Paras) saves a signature once: Documents > Sign documents > My signature.
- The company stamp is uploaded once in the same place (Documents manager).

## Sending a signed letter again, and mail copies (2026-12-10)

Reported: a signed appointment letter went to the wrong address (the mail to HR named it) and the person never got it.

- **Fix:** every letter email now carries its own copy of the PDF. Before, the mailer deleted the signed PDF itself after the first mail, so later mails to others failed and "Send the link again" / the private link stopped working. Copies already lost are read from the employee's documents.
- **Send again without signing again:** People > Letters > Sign & send on a signed letter shows "Send the signed copy" (or "Send the link again"), to the addresses in "Send to".
- **Warning:** the dialog warns, and asks before sending, when "Send to" misses the email on the person's record or holds the signatory's own.
