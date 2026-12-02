-- Migration 0024: Garante public.user_reputation_reviews (com tags e order_id) + tabela de recovery codes 2FA
-- Auto-contida e idempotente: segura para reexecução.

CREATE TABLE IF NOT EXISTS public.user_reputation_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reviewer_id UUID NOT NULL REFERENCES public.users(id),
    reviewed_id UUID NOT NULL REFERENCES public.users(id),
    reference_offer_id UUID,
    rating SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
    comment TEXT,
    editable_until TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_no_self_review CHECK (reviewer_id <> reviewed_id)
);

ALTER TABLE public.user_reputation_reviews
    ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

ALTER TABLE public.user_reputation_reviews
    ADD COLUMN IF NOT EXISTS order_id UUID;

CREATE INDEX IF NOT EXISTS idx_reviews_reviewed
    ON public.user_reputation_reviews (reviewed_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reviews_reviewer
    ON public.user_reputation_reviews (reviewer_id);

CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_reviewer_order
    ON public.user_reputation_reviews (reviewer_id, order_id)
    WHERE order_id IS NOT NULL;

ALTER TABLE public.user_reputation_reviews ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_reviews_select_all ON public.user_reputation_reviews;
CREATE POLICY rls_reviews_select_all ON public.user_reputation_reviews
    FOR SELECT TO authenticated, anon
    USING (TRUE);

REVOKE INSERT, UPDATE, DELETE ON TABLE public.user_reputation_reviews FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_reputation_reviews TO anon, authenticated;
GRANT ALL ON TABLE public.user_reputation_reviews TO service_role;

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
