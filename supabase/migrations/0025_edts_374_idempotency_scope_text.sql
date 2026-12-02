-- =============================================================================
-- Migration 0025: Ampliar public.idempotency_keys.scope para TEXT (EDTS-374)
-- =============================================================================
-- O middleware de idempotencia grava "{user_id}:{path}" em scope, que excede
-- VARCHAR(60) em rotas como /api/v1/orders/{uuid}/confirm-delivery e
-- /api/v1/wallet/withdrawals.

ALTER TABLE public.idempotency_keys
    ALTER COLUMN scope TYPE TEXT;
