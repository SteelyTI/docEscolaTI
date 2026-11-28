-- =============================================================================
-- Steely Platform - Migration 0006 (EDTS-455 / Alinhamento ADR-03, ADR-10, DER)
-- Gateway Sandbox (PIX / Cartao c/ Custodia), Saldo Pendente & Teto 3.000 Moedas/Mes
-- Target Engine: PostgreSQL 15+ / Supabase
-- Dependencies: 0003_edts_412_escrow_coin_ledger_place_bid.sql, 0005_sprint14_017_esg_daas_pg_cron_outbox.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Gateway Sandbox Columns on escrow.orders & escrow.escrow_accounts (ADR-03 / DER)
-- -----------------------------------------------------------------------------
DO $$ BEGIN
    CREATE TYPE escrow.payment_method_type AS ENUM ('PIX', 'CARTAO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE escrow.custody_release_status AS ENUM (
        'AGUARDANDO_QR', 'EM_GARANTIA_7D', 'LIBERADO_GATEWAY', 'ESTORNADO_GATEWAY'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE escrow.orders
    ADD COLUMN IF NOT EXISTS gateway_provider VARCHAR(40) NOT NULL DEFAULT 'ASAAS_SANDBOX',
    ADD COLUMN IF NOT EXISTS gateway_transaction_id TEXT,
    ADD COLUMN IF NOT EXISTS payment_method escrow.payment_method_type NOT NULL DEFAULT 'PIX',
    ADD COLUMN IF NOT EXISTS coins_discount_used INT NOT NULL DEFAULT 0 CHECK (coins_discount_used >= 0);

ALTER TABLE escrow.escrow_accounts
    ADD COLUMN IF NOT EXISTS gateway_provider VARCHAR(40) NOT NULL DEFAULT 'ASAAS_SANDBOX',
    ADD COLUMN IF NOT EXISTS gateway_transaction_id TEXT,
    ADD COLUMN IF NOT EXISTS custody_release_status escrow.custody_release_status NOT NULL DEFAULT 'AGUARDANDO_QR';

CREATE INDEX IF NOT EXISTS idx_escrow_orders_gateway_tx
    ON escrow.orders(gateway_transaction_id)
    WHERE gateway_transaction_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Harmonized Business Parameters (ADR-10: 3.000 moedas/mes, +20 Scanner IA)
-- -----------------------------------------------------------------------------
INSERT INTO public.app_config (key, value, description)
VALUES
    ('coins_monthly_mint_cap', '3000'::jsonb, 'Harmonized monthly coin minting cap per user (ADR-10 / Regras v2.1)'),
    ('scanner_reward_coins', '20'::jsonb, 'MVP coin reward for homologated label/S/N/part-number scan (ADR-01 / ADR-12)'),
    ('escrow_payment_mode', '"GATEWAY_SANDBOX"'::jsonb, 'Payment custody via Sandbox Gateway PIX/Cartao released post-QR (ADR-03)')
ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    updated_at = NOW();
