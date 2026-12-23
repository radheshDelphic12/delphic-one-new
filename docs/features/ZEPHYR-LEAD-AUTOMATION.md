# Zephyr lead automation (n8n)

An n8n workflow finds companies and decision makers (Gemini / Claude with source links), enriches their email and phone (Apollo, then Lusha),
and stores them in Zephyr as **automated leads (prospects)**. A person reviews them; "Move to Leads" creates a normal Zephyr lead.
Prospects are kept apart from the sales pipeline on purpose: they are unverified AI output and would distort the pipeline counts.

## Flow

```
n8n form -> AI search -> drop rows with no source link -> POST /prospects/bulk            (status: new)
n8n      -> GET /prospects?status=new&needs_contact=true -> Apollo / Lusha -> PATCH /prospects/:id  (email, phone)
person   -> Zephyr > Leads > Automated leads: check the source link, Mark reviewed          (status: reviewed)
n8n      -> GET /prospects?status=reviewed -> send mail -> PATCH /prospects/:id {status: mailed}
n8n      -> PATCH {status: replied | bounced}
person   -> Move to Leads (pick the service)                                             (status: promoted, a zx_leads row, source "Automation")
```

Statuses: `new`, `reviewed`, `mailed`, `replied`, `bounced`, `rejected`, `promoted`.

## Setup (server)

| Setting | Meaning |
|---|---|
| `ZEPHYR_AUTOMATION_KEY` | Random key, 32 characters or more. Unset or shorter = the machine endpoints answer 404 as if they did not exist. |
| `ZEPHYR_AUTOMATION_ORG_SLUG` | Slug of the Zephyr company (default `zephyr`). The company must have the Zephyr module. |

Generate a key: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Keep it only in the server environment and in n8n's credentials.
The migration `20261231730000_zx_lead_prospects` adds the table `zx_lead_prospects` (additive).

## Machine API (for n8n)

Base: `<server>/api/v1/public/zephyr-automation`. Header on every call: `x-automation-key: <key>`. 401 = wrong key, 404 = not configured.

**Add prospects** `POST /prospects/bulk` (max 200 rows, body up to 1 MB)

```json
{ "run_id": "2026-12-23-gurugram-realestate", "industry": "Real estate", "city": "Gurugram",
  "prospects": [ { "company": "Skyline Developers", "website": "https://skyline.example", "person_name": "Asha Rao", "role": "CEO",
                   "linkedin_url": "https://linkedin.com/in/asha", "source_url": "https://news.example/skyline" } ] }
```

Response `201`: `{ created, updated, duplicates, rejected: [{ index, reason }] }`. A row **without `source_url` is refused**. A person is one company (website
domain, else name) plus one person name, or one email; a repeat only fills fields that are still empty and never changes status or a person's edits.

**Read** `GET /prospects?status=new&needs_contact=true&limit=100` (also `status=reviewed`, `run_id`, `q`, `city`).

**Report back** `PATCH /prospects/:id` with any of `email`, `phone`, `linkedin_url`, `channel`, `notes`, `last_contacted_at` (ISO), `status` (`mailed`, `replied` or `bounced` only).
`mailed` is refused (409) unless a person reviewed the prospect; `replied` / `bounced` only after `mailed`; a rejected or promoted prospect is locked.

## People side (Zephyr, "leads" permission: admin and manager)

Zephyr > Leads > **Automated leads**: counts, filters, source links, edit, **Mark reviewed**, **Reject** (single or several rows), **Move to Leads**
(asks for the service), Delete (admin). Routes under `/api/v1/zephyr/prospects`: `GET /`, `GET /summary`, `PATCH /:id`, `POST /bulk-action` (`review | unreview | reject`),
`POST /:id/promote`, `DELETE /:id`. Review, reject, promote and delete are written to Zephyr's audit trail.

## n8n workflow file

`docs/features/n8n/zephyr-lead-generation.workflow.json` (no keys inside). In n8n: Workflows > Import from file. Nodes: Schedule Trigger (daily 10:00) and
Run manually > **Form** (code: today's target from a list, count, model name, Zephyr address) > **Known companies** (GET prospects, so the AI is told to skip
companies already stored) > **Build search request** > **Gemini search** (Google Search grounding) > **Build JSON request** > **Gemini to JSON** > **Check**
(drops rows without a source link and bad values) > **Save in Zephyr** (POST bulk). Two "Header Auth" credentials are needed: `x-goog-api-key` (Gemini key) on the
two Gemini nodes, `x-automation-key` (ZEPHYR_AUTOMATION_KEY) on Known companies and Save in Zephyr. Edit targets, count, model name and address in the Form node.
Nothing is mailed by this workflow. The model name and request shape follow the Gemini API as last known; confirm them with "Get code" in Google AI Studio.

## Not built

n8n workflows themselves (they are built in n8n), Apollo / Lusha calls, the mail sending, LinkedIn and WhatsApp. Cold email: send small daily batches from a
company mailbox over SMTP with SPF / DKIM / DMARC set and an unsubscribe line.

## Tests

`server/tests/zephyr-prospects.test.js` (key and org checks, ingest rules, report-back rules, review, move to Leads, permissions, company isolation).
