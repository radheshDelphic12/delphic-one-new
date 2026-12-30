-- Client meetings: the Teams meeting created in the organiser's Outlook calendar. Additive.
ALTER TABLE "client_meetings" ADD COLUMN "online_meeting_provider" TEXT, ADD COLUMN "external_event_id" TEXT;
