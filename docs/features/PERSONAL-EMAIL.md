# Personal email and choosing where documents are sent

## The field

- One personal email per person (`users.personal_email`), the same in every company they belong to.
- Set on **People > (person) > Employment details**, or by the person under **Settings > My details**.
- Seen only by people with People access and by the person. It is not in the company directory.

## Filling it from Profiles

Candidate profiles and employees are not linked, so a match is only a suggestion: by phone number (last 10 digits), else by the same name. **People > Directory > Personal emails from Profiles** lists them; only phone matches are ticked to begin with. Nothing is saved without HR confirming.

## Sending

Personal and company email are tick boxes (one or both), with a box for any other address. A missing personal email can be added there.

| Where | Ticked to begin with |
|---|---|
| Letters > Sign & send: offer letter, not joined yet, or exited | Personal |
| Letters > Sign & send: everyone else | Company |
| Onboarding / exit emails | Personal if not joined or exited, else company |
| FnF documents | Personal |

If the preferred address is missing, the other one is ticked (FnF: nothing is ticked). Salary slips still go to the company email only.

For someone not in People yet, choose **Candidate** when writing the letter and search Profiles to fill the name and email.

## Team CC

Letter emails are no longer copied to the team list (Settings > Company): they carry salary and a private signing link. Only the CC typed while sending receives a copy.

## Code

`server/src/lib/personalEmail.js`, `client/src/components/RecipientEmails.jsx`, migration `20261231996000_personal_email`. Test: `server/tests/personal-email.test.js`.
