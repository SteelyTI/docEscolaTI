-- =============================================================================
-- Migration 0012: Fase 1 — Negociacao (Propostas, Reserva, Read-At & Notificacoes)
-- =============================================================================
-- 1. public.offers: min_price_cents, serial_number e campos de reserva.
-- 2. public.proposals: negociacao de propostas/contrapropostas com RLS.
-- 3. public.chat_messages: read_at para contagem de mensagens nao lidas.
-- 4. public.notifications: central de notificacoes com RLS + supabase_realtime.
-- =============================================================================

-- 1. Enums de negociacao e notificacoes (idempotentes)
DO $$ BEGIN
    CREATE TYPE public.delivery_mode AS ENUM ('PONTO_SEGURO', 'LOCAL_COMBINADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.proposal_status AS ENUM ('PENDENTE', 'ACEITA', 'RECUSADA', 'CANCELADA', 'EXPIRADA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.proposal_awaiting AS ENUM ('COMPRADOR', 'VENDEDOR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.notification_category AS ENUM ('NEGOCIACOES', 'ANUNCIOS', 'CONTA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Colunas de preco minimo, serial e reserva em public.offers
ALTER TABLE public.offers
    ADD COLUMN IF NOT EXISTS min_price_cents       BIGINT CHECK (min_price_cents IS NULL OR min_price_cents > 0),
    ADD COLUMN IF NOT EXISTS serial_number         VARCHAR(120),
    ADD COLUMN IF NOT EXISTS reserved_for          UUID REFERENCES public.users(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reserved_amount_cents BIGINT CHECK (reserved_amount_cents IS NULL OR reserved_amount_cents > 0),
    ADD COLUMN IF NOT EXISTS reserved_until        TIMESTAMPTZ;

-- 3. Tabela public.proposals
CREATE TABLE IF NOT EXISTS public.proposals (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    offer_id          UUID NOT NULL REFERENCES public.offers(id) ON DELETE CASCADE,
    buyer_id          UUID NOT NULL REFERENCES public.users(id),
    seller_id         UUID NOT NULL REFERENCES public.users(id),
    amount_cents      BIGINT NOT NULL CHECK (amount_cents > 0),
    delivery_mode     public.delivery_mode NOT NULL DEFAULT 'PONTO_SEGURO',
    safe_point_id     UUID,
    trade_description TEXT,
    trade_value_cents BIGINT CHECK (trade_value_cents IS NULL OR trade_value_cents >= 0),
    message           TEXT,
    status            public.proposal_status NOT NULL DEFAULT 'PENDENTE',
    awaiting          public.proposal_awaiting NOT NULL DEFAULT 'VENDEDOR',
    counter_rounds    SMALLINT NOT NULL DEFAULT 0 CHECK (counter_rounds >= 0),
    expires_at        TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours'),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_proposal_distinct_parties CHECK (buyer_id <> seller_id)
);

CREATE INDEX IF NOT EXISTS idx_proposals_offer  ON public.proposals (offer_id, status);
CREATE INDEX IF NOT EXISTS idx_proposals_buyer  ON public.proposals (buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_proposals_seller ON public.proposals (seller_id, status, created_at DESC);

ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_proposals_participants ON public.proposals;
CREATE POLICY rls_proposals_participants
    ON public.proposals
    FOR ALL TO authenticated
    USING (buyer_id = auth.uid() OR seller_id = auth.uid())
    WITH CHECK (buyer_id = auth.uid() OR seller_id = auth.uid());

-- FK de reserva em public.offers apontando para public.proposals
ALTER TABLE public.offers
    ADD COLUMN IF NOT EXISTS reserved_proposal_id UUID REFERENCES public.proposals(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_offers_reserved_for
    ON public.offers (reserved_for)
    WHERE reserved_for IS NOT NULL;

-- 4. read_at em public.chat_messages
ALTER TABLE public.chat_messages
    ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_chat_messages_unread
    ON public.chat_messages (thread_id, created_at DESC)
    WHERE read_at IS NULL;

-- 5. Tabela public.notifications
CREATE TABLE IF NOT EXISTS public.notifications (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    category       public.notification_category NOT NULL DEFAULT 'NEGOCIACOES',
    type           VARCHAR(60) NOT NULL,
    title          VARCHAR(160) NOT NULL,
    body           TEXT NOT NULL,
    reference_type VARCHAR(40),
    reference_id   UUID,
    read_at        TIMESTAMPTZ,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
    ON public.notifications (user_id, created_at DESC)
    WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_user_category
    ON public.notifications (user_id, category, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_notifications_own ON public.notifications;
CREATE POLICY rls_notifications_own
    ON public.notifications
    FOR ALL TO authenticated
    USING (user_id = auth.uid())
    WITH CHECK (user_id = auth.uid());

-- Habilita Supabase Realtime para notificacoes (idempotente)
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1
              FROM pg_publication_tables
             WHERE pubname = 'supabase_realtime'
               AND schemaname = 'public'
               AND tablename = 'notifications'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
        END IF;
    END IF;
END
$$;
