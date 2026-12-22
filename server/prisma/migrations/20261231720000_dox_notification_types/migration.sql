-- Delphic One leads: given to you, became Active, a meeting or demo you are tagged on. (An enum value cannot be used in the transaction that adds it.)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'dox_lead_assigned';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'dox_lead_active';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'dox_meeting_scheduled';
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'dox_lead';
