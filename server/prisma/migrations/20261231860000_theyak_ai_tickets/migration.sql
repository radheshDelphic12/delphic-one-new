-- One-time data load: the TheYak AI (YAKAI) project tickets from tasks.csv. P1 = high, P2 = medium, P3 = low; all start Open and unassigned.
-- Does nothing where that project does not exist. A ticket whose title is already in the project is skipped.
DO $$
DECLARE
  p RECORD;
  t RECORD;
  n INTEGER;
  tid UUID;
BEGIN
  FOR p IN SELECT id, org_id, created_by, owner_membership_id FROM pm_projects WHERE code = 'YAKAI' AND name ILIKE 'TheYak%' LOOP
    FOR t IN SELECT * FROM (VALUES
      (1, 'M1', '1.1', 'Backend architecture and API gateway (authentication)', 'Finalize the backend architecture and the authenticated API gateway. Confirm that JWT auth protects all APIs.', DATE '2026-12-30', 'high'),
      (2, 'M1', '1.2', 'PostgreSQL schema', 'Confirm and complete the schema for users, trips, itineraries, preferences, subscriptions and logs.', DATE '2026-12-31', 'high'),
      (3, 'M1', '1.3', 'REST APIs for itinerary management', 'Make the APIs return structured itinerary data.', DATE '2027-01-07', 'medium'),
      (4, 'M1', '1.4', 'Affiliate integrations', 'Integrate the client-approved affiliate APIs. Booking actions redirect to the external providers.', DATE '2027-01-07', 'high'),
      (5, 'M1', '1.5', 'Price normalization layer', 'Normalize affiliate responses into one price format.', DATE '2027-01-06', 'high'),
      (6, 'M1', '1.6', 'Stripe backend integration', 'Add Stripe webhooks and plan logic. The purchase endpoint is currently a stub.', DATE '2027-01-05', 'high'),
      (7, 'M1', '1.7', 'Subscription upgrade/downgrade', 'Make upgrades and downgrades take effect in the system.', DATE '2027-01-06', 'high'),
      (8, 'M1', '1.8', 'Stripe checkout UI', 'Build the checkout UI. The /upgrade page currently redirects to /.', DATE '2027-01-07', 'high'),
      (9, 'M1', '1.9', 'Stripe subscription workflow', 'Make the full subscription flow work end to end.', DATE '2027-01-07', 'high'),
      (10, 'M1', '1.10', 'Save restriction for Free users', 'The backend already limits saves. Add tests and frontend handling.', DATE '2027-01-05', 'medium'),
      (11, 'M1', '1.11', 'Preference storage', 'Store user preferences and expose them through the API.', DATE '2027-01-08', 'low'),
      (12, 'M1', '1.12', 'Itinerary generation from Home screen', 'Trigger generation from the Home screen.', DATE '2027-01-07', 'high'),
      (13, 'M1', '1.13', 'PWA functionality', 'Enable PWA. No manifest or service worker exists yet. Confirm the PWA baseline (M3 gate).', DATE '2027-01-08', 'high'),
      (14, 'M1', '1.14', 'Prerequisites', 'Get the Stripe account and credentials, affiliate API keys and operational infrastructure. Select the voice AI (voice token).', DATE '2027-01-08', 'high'),
      (15, 'M3', '3.1', 'Cost governance sign-off', 'Both parties confirm the Section 12 (v2.1) values before the build starts.', DATE '2027-01-11', 'high'),
      (16, 'M3', '3.2', 'LLM abstraction layer (multi-model)', 'Support multiple models. Only the Azure OpenAI adapter exists today. Use GPT-4o as primary and Gemini as validator.', DATE '2027-01-13', 'high'),
      (17, 'M3', '3.3', 'Token monitoring', 'Monitor token usage across models.', DATE '2027-01-14', 'medium'),
      (18, 'M3', '3.4', 'Automatic fallback switching', 'Switch models automatically on failure.', DATE '2027-01-15', 'high'),
      (19, 'M3', '3.5', 'Gemini validator triggers', 'The validator fires on confidence <0.60, booking-critical actions, score <0.50 and 4+ destinations.', DATE '2027-01-18', 'high'),
      (20, 'M3', '3.6', 'Ranking engine', 'Implement the Orchestrator, Intent & Profile, Completeness, Budget & Pricing, Routing & Timing and Inventory & Policy stages.', DATE '2027-01-19', 'high'),
      (21, 'M3', '3.7', 'Constraint engine', 'Detect violation types and surface a specific alternative for each. The package is empty today.', DATE '2027-01-20', 'high'),
      (22, 'M3', '3.8', 'AI itinerary generation (geo-spatial)', 'Routing prevents overlapping schedules. Initial generation takes <=60 s and incremental edits <=5 s.', DATE '2027-01-20', 'high'),
      (23, 'M3', '3.9', 'Budget validation and alternatives', 'Flag budget anomalies. Show alternative hotel and date options.', DATE '2027-01-21', 'medium'),
      (24, 'M3', '3.10', 'Itinerary regeneration logic', 'Regenerate itineraries.', DATE '2027-01-21', 'medium'),
      (25, 'M3', '3.11', 'Missing data prompts', 'Trigger prompts automatically when data is missing.', DATE '2027-01-21', 'medium'),
      (26, 'M3', '3.12', 'Review validation API integration', 'Integrate the Google Review API (client to provide access).', DATE '2027-01-22', 'medium'),
      (27, 'M3', '3.13', 'Preference engine', 'Cover confidence thresholds, signal counts, memory tier promotion and decay. Promote to persistent memory at confidence >=0.70 and signal_count >=3. Make preferences retrievable. Most of this exists, so verify it.', DATE '2027-01-22', 'low'),
      (28, 'M3', '3.14', 'Dead-letter queue', 'Make the dead-letter queue operational.', DATE '2027-01-22', 'medium'),
      (29, 'M5', '5.1', 'STT integration', 'Integrate speech-to-text.', DATE '2027-01-27', 'high'),
      (30, 'M5', '5.2', 'TTS integration', 'Integrate text-to-speech.', DATE '2027-01-28', 'high'),
      (31, 'M5', '5.3', 'Voice agent engine and multi-agent responses', 'Build the voice agent engine with AI multi-agent response generation.', DATE '2027-01-29', 'high'),
      (32, 'M5', '5.4', 'WebSocket streaming and session management', 'Stream audio over WebSocket and manage voice sessions.', DATE '2027-02-01', 'high'),
      (33, 'M5', '5.5', 'Voice-enabled trip input and item interaction', 'Voice input generates an itinerary. Users can interact with itinerary items by voice.', DATE '2027-02-02', 'high'),
      (34, 'M5', '5.6', 'STT/TTS provider switch', 'Add the ability to switch providers.', DATE '2027-02-02', 'medium'),
      (35, 'M5', '5.7', 'Voice analytics logging', 'Log voice interactions.', DATE '2027-02-03', 'medium'),
      (36, 'M5', '5.8', 'End-to-end STT > AI > TTS flow', 'Verify the full flow works.', DATE '2027-02-03', 'high'),
      (37, 'M4', '4.1', 'Admin and customer management', 'Admins can manage users and roles. Some admin pages still use mock data so wire them to the live API.', DATE '2027-02-09', 'high'),
      (38, 'M4', '4.2', 'Subscription monitoring dashboard', 'Show subscription status. Billing logs are visible.', DATE '2027-02-11', 'high'),
      (39, 'M4', '4.3', 'Trip oversight', 'View, filter and export trips. Admins can view and regenerate itineraries.', DATE '2027-02-12', 'medium'),
      (40, 'M4', '4.4', 'AI agent activity logs', 'Agent logs are accessible.', DATE '2027-02-11', 'medium'),
      (41, 'M4', '4.5', 'LLM usage monitoring', 'Monitor LLM usage.', DATE '2027-02-11', 'medium'),
      (42, 'M4', '4.6', 'Affiliate configuration and metrics', 'Configure affiliates and display their metrics.', DATE '2027-02-12', 'medium'),
      (43, 'M4', '4.7', 'Revenue dashboard', 'Show revenue.', DATE '2027-02-12', 'medium'),
      (44, 'M4', '4.8', 'Audit trail', 'Record admin actions in the audit trail.', DATE '2027-02-10', 'high'),
      (45, 'M4', '4.9', 'Email notification', 'Send email notifications.', DATE '2027-02-15', 'low'),
      (46, 'M6', '6.1', 'Staging and production environments', 'Set up both environments. Only dev exists today.', DATE '2027-02-17', 'high'),
      (47, 'M6', '6.2', 'CI/CD quality gates', 'The pipeline must be green before release. The current pipelines only build and deploy.', DATE '2027-02-17', 'high'),
      (48, 'M6', '6.3', 'Unit and integration testing', 'Reach >=80% backend test coverage.', DATE '2027-02-19', 'high'),
      (49, 'M6', '6.4', 'End-to-end automation', 'Automate trip creation, edit, export and the weekend flow. All flows pass in staging.', DATE '2027-02-19', 'high'),
      (50, 'M6', '6.5', 'Regression suite', 'Build the regression suite.', DATE '2027-02-19', 'medium'),
      (51, 'M6', '6.6', 'Observability setup', 'Set up observability.', DATE '2027-02-18', 'medium'),
      (52, 'M6', '6.7', 'API contract validation, rate limiting and logging', 'Validate API contracts. Set rate limiting and logging.', DATE '2027-02-18', 'medium'),
      (53, 'M6', '6.8', 'Performance and load testing', 'Page load <=2 s and itinerary generation <=60 s.', DATE '2027-02-20', 'high'),
      (54, 'M6', '6.9', 'RBAC and audit logs', 'Verify RBAC and audit logs.', DATE '2027-02-20', 'medium'),
      (55, 'M6', '6.10', 'UAT coordination, sign-off and production deployment', 'Coordinate UAT. Complete the release sign-off checklist. Deploy to production successfully.', DATE '2027-02-22', 'high')
    ) AS v(seq, milestone, ref, title, description, due, priority) ORDER BY seq LOOP
      IF EXISTS (SELECT 1 FROM pm_tickets WHERE project_id = p.id AND title = t.milestone || ' · ' || t.ref || ' ' || t.title) THEN
        CONTINUE;
      END IF;
      UPDATE pm_projects SET ticket_seq = ticket_seq + 1 WHERE id = p.id RETURNING ticket_seq INTO n;
      INSERT INTO pm_tickets (org_id, project_id, number, title, description, priority, due_date, reporter_membership_id, created_by)
      VALUES (p.org_id, p.id, n, t.milestone || ' · ' || t.ref || ' ' || t.title, t.description, t.priority, t.due, p.owner_membership_id, p.created_by)
      RETURNING id INTO tid;
      INSERT INTO pm_activity (org_id, project_id, ticket_id, actor_user_id, action, to_value)
      VALUES (p.org_id, p.id, tid, p.created_by, 'ticket_created', t.milestone || ' · ' || t.ref || ' ' || t.title);
    END LOOP;
  END LOOP;
END $$;
