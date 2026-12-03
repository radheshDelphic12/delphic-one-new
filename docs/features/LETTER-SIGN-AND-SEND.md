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
