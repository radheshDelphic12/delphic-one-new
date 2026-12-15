-- Settings > Company: our own team addresses that are always copied (CC) on emails that go to clients, vendors and candidates.
ALTER TABLE "orgs" ADD COLUMN "email_team_cc" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
