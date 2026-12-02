-- Migration 0024: Suporte a tags e order_id em user_reputation_reviews + tabela de recovery codes 2FA
-- Idempotente: segura para reexecução.

ALTER TABLE public.user_reputation_reviews
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.user_reputation_reviews
    ADD COLUMN IF NOT EXISTS order_id UUID;

CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_reviewer_order
    ON public.user_reputation_reviews (reviewer_id, order_id)
    WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS private.user_2fa_recovery_codes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_2fa_recovery_user
    ON private.user_2fa_recovery_codes (user_id, created_at DESC);

ALTER TABLE private.user_2fa_recovery_codes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE private.user_2fa_recovery_codes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE private.user_2fa_recovery_codes TO service_role;
