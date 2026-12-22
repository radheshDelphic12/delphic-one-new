-- A signed offer / appointment letter saved on an employee's file carried the letter template's name as its document type ("Appointment Letter"),
-- which is not the name of the document that must be on file ("Offer / appointment letter"), so People > Documents showed it as missing.
-- Move those copies to the matching document of the company's own list (only when the company has exactly one such document).
UPDATE "documents" d
SET "doc_type" = q."name"
FROM "document_requirements" q
WHERE q."org_id" = d."org_id"
  AND q."kind" = 'employee'
  AND q."active" = true
  AND lower(q."name") LIKE '%appointment%'
  AND d."entity_type" = 'org_membership'
  AND d."doc_type" IS NOT NULL
  AND lower(d."doc_type") ~ '(appointment|offer)'
  AND lower(d."doc_type") <> lower(q."name")
  AND (SELECT count(*) FROM "document_requirements" q2 WHERE q2."org_id" = d."org_id" AND q2."kind" = 'employee' AND q2."active" = true AND lower(q2."name") LIKE '%appointment%') = 1;
