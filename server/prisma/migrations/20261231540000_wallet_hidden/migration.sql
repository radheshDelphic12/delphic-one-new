-- Book Keeping: a wallet can be hidden (left out of the pickers and the default lists) while its balance still counts.
ALTER TABLE "wallets" ADD COLUMN "hidden" BOOLEAN NOT NULL DEFAULT false;
