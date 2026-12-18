-- Vendor portal: the point of contact is told when a vendor sends new bank details. (An enum value cannot be used in the transaction that adds it.)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'vendor_bank_details_submitted';
ALTER TYPE "NotificationEntityType" ADD VALUE IF NOT EXISTS 'vendor_bank_change_request';
