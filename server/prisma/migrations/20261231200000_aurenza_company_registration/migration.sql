-- Registers Aurenza Advisory (management, strategy and operations consulting) as a company of the holding group. It runs on the
-- consulting workspace (module `acconcy`, marked `aurenza` so it gets its three consulting services and no investments).
-- It creates ONLY the company row and gives the group Super Admin(s) access to it. No client, lead, deal or money record is
-- created. Safe to run again: nothing is created twice. On a database without the Delphic company (a fresh test database) it does nothing.

INSERT INTO "orgs" ("org_group_id", "name", "slug", "timezone", "default_currency", "enabled_modules")
SELECT a."org_group_id", 'Aurenza Advisory', 'aurenza', 'Asia/Kolkata', 'INR'::"Currency", ARRAY['acconcy', 'aurenza']::TEXT[]
FROM (
    SELECT "org_group_id"
    FROM "orgs"
    WHERE "slug" = 'delphic' OR "is_master_workspace" = true
    ORDER BY ("slug" = 'delphic') DESC, "created_at" ASC
    LIMIT 1
) a
ON CONFLICT ("slug") DO NOTHING;

INSERT INTO "org_memberships" ("person_id", "org_id", "role")
SELECT u."id", o."id", 'admin'::"UserRole"
FROM "orgs" o
JOIN "org_group_memberships" gm ON gm."org_group_id" = o."org_group_id"
JOIN "users" u ON u."id" = gm."user_id"
WHERE o."slug" = 'aurenza'
  AND u."is_group_superadmin" = true
  AND u."active" = true
  AND NOT EXISTS (SELECT 1 FROM "org_memberships" m WHERE m."person_id" = u."id" AND m."org_id" = o."id");
