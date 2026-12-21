-- Gulati: stock (share) trading module. Additive.
CREATE TABLE "gx_stock_trades" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "trade_date" DATE NOT NULL,
    "side" TEXT NOT NULL,
    "symbol" TEXT NOT NULL,
    "name" TEXT,
    "exchange" TEXT NOT NULL DEFAULT 'NSE',
    "quantity" DECIMAL(18,4) NOT NULL,
    "price" DECIMAL(16,4) NOT NULL,
    "charges" DECIMAL(16,2) NOT NULL DEFAULT 0,
    "broker" TEXT,
    "reference" TEXT,
    "notes" TEXT,
    "created_by" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "gx_stock_trades_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "gx_stock_trades_org_id_symbol_trade_date_idx" ON "gx_stock_trades"("org_id", "symbol", "trade_date");
CREATE INDEX "gx_stock_trades_org_id_trade_date_idx" ON "gx_stock_trades"("org_id", "trade_date");
ALTER TABLE "gx_stock_trades" ADD CONSTRAINT "gx_stock_trades_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "gx_stock_prices" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "org_id" UUID NOT NULL,
    "symbol" TEXT NOT NULL,
    "price" DECIMAL(16,4) NOT NULL,
    "as_of" DATE NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "gx_stock_prices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "gx_stock_prices_org_id_symbol_key" ON "gx_stock_prices"("org_id", "symbol");
ALTER TABLE "gx_stock_prices" ADD CONSTRAINT "gx_stock_prices_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
