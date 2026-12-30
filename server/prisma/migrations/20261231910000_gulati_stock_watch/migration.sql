-- Gulati > Stocks > Market: the shares the team follows. Additive.
CREATE TABLE "gx_stock_watch" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT,
    "exchange" TEXT NOT NULL DEFAULT 'NSE',
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gx_stock_watch_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "gx_stock_watch_org_id_symbol_key" ON "gx_stock_watch"("org_id", "symbol");
ALTER TABLE "gx_stock_watch" ADD CONSTRAINT "gx_stock_watch_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
