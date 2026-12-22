# HR letters (People > Letters)

Built 2026-11-11, local. Migration `20261211110000_hr_letters` (tables `letter_templates`, `letter_counters`, `letters`).

## What it does
* **Templates** (admin): name, kind (offer, appointment, appraisal, relieving, experience, warning, or any label), who it is for (anyone, employees, new joiners, left employees, vendors, others), subject, letter text with `{{fields}}`, signatory, and the **serial number format**.
* **Issue** (HR): pick a template, pick who it is for - an employee (current or past), a candidate, a vendor or anyone else - see the live preview, type the fields that do not come from a record (for example `{{ctc}}`), issue. The PDF is drawn from the text stored on the letter.
* **Store**: every issued letter keeps its own final text, its fields, its recipient and its serial number. Filter by kind, status, person or vendor; search by serial number or name.
* **Cancel, never edit**: a wrong letter is cancelled with a reason (the PDF then carries a CANCELLED stamp) and a new one is issued.

## Fields
Fill themselves: `company_name`, `date`, `serial_number`, `recipient_name`, `recipient_email`, `recipient_address`, and for an employee `employee_name`, `employee_code`, `designation`, `department`, `joining_date`, `last_working_day`, `manager_name`, `work_email`. Any other `{{name}}` is asked for when the letter is issued. What HR types wins over the record.

## Serial numbers
Format tokens: `{PREFIX}` (the template prefix), `{FY}` (2026-27), `{YYYY}`, `{YY}`, `{MM}`, `{SEQ:n}` (running number, n digits). Exactly one `{SEQ}` is required. The **series** is the format with the running number left out; each series has its own counter (`letter_counters`, incremented in one SQL statement so two people issuing at once never get the same number, and `UNIQUE (org_id, serial_number)` as a second guard). A new financial year in the format, or an edited format, starts a new series at 1; issued letters are never renumbered. Default format: `{PREFIX}/{FY}/{SEQ:4}` -> `OFR/2026-27/0001`.

## Access
New permission module **Letters**: `letters.view` (read), `letters.create` (issue, preview, cancel), `letters.manage` (templates and serial formats). Companies still on the old roles: admin only. Routes `/api/v1/letters/*`; screen People hub > Letters.

## Not in this version
Letterhead images and signatures (text signatory only), emailing the letter to the recipient, a letters list on the employee profile page, approval before issue. The company address is not stored on the company, so use `{{company_address}}` only if HR types it.

## Rich-text letters (2026-11-24)
The template "Letter text" is a rich-text editor (bold, italic, underline, headings, lists, links, divider, quote). It is stored as sanitised HTML (`lib/richText.js`); values typed at issue time are HTML-escaped when filled in; the PDF draws the formatting (`letters.html.js`). Templates saved before this are plain text and still work (shown in the editor as paragraphs; the PDF keeps the old path for them).

## Blanks of a form become fields (2026-12-22)
Letter forms written with blanks ("Date of joining: ________") can now fill themselves. **People > Letters > Templates**:
- **Turn blanks into fields (all templates)**: looks at every template, lists what would change (template: field names), and after a yes saves it. The old text is kept in the audit log (`letter_template_blanks_to_fields`). A template without a blank is left alone, so pressing it again does nothing.
- In the template editor the same is one template at a time: a yellow bar "The text has blanks" with **Turn blanks into fields**; the text and the field list change in the form, and nothing is saved until **Save template**.
- How a blank is named: the words just before it ("Offer Letter Reference No:" -> field *Offer Letter Reference No*). Names that match a field which fills itself from the record (designation, department, date of joining, last working day, employee code, name after Mr./Ms., manager, date) use that one; "from ____ to ____" become *From date* / *To date*; "as ____" is the designation. Everything else becomes a field of the template that HR types when issuing.
- Code: `letters.blanks.js` (`convert`), `POST /letters/templates/blanks` (preview one text) and `POST /letters/templates/convert-blanks` ({apply, ids}), both Letters > manage.
- Also read (2026-12-22): `[Revised Amount]` style placeholders (named from the brackets; `[Designation]`, `[Employee Name]`, `[Company Name]` use the built-in field) and an empty `Date:` line (gets `{{date}}`). A field's name shown when issuing can be changed in the template editor (pencil on the chip); the key inside the text stays.

## Salary break-up in a letter (2026-12-22)
A letter can show the company's salary split by itself. The split comes from Payroll > Salary template (percent of CTC per component: Basic, HRA, Conveyance, Medical, Special Allowance by default).
- Fields: `{{salary_basic}}`, `{{salary_hra}}`, `{{salary_conveyance}}`, `{{salary_medical}}`, `{{salary_special_allowance}}` (one per component, named after it) and `{{salary_total}}`; they are listed with the other fields that fill themselves in the template editor. Amounts are per year, Indian format (3,60,000).
- Source of the CTC: the first of the fields the template asks for among `revised_amount`, `amount_to`, `new_ctc`, `revised_ctc`, `annual_ctc`, `ctc_per_year`, `ctc`, `annual_salary`, `offered_ctc`; the amount is read as an annual CTC ("Rs. 12,00,000" works). Until it is typed the preview shows the salary fields as [salary_basic] etc.
- Turn blanks into fields (editor button or all templates): a table row whose first cell is a component name ("Basic (a)", "HRA (b)", "Special Allowance (c)") and whose amount cell is empty or a blank gets that component's salary field. A row that already has an amount, and a header row, are left alone.
- The salary fields are never asked from HR (they cannot be typed); the template custom field names starting with `salary_` are reserved.
- Not built: a component that is not in the table is not added (add the row by hand); the amounts cannot be adjusted by hand in the preview.

