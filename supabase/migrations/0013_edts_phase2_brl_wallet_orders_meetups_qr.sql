-- =============================================================================
-- Migration 0013: Fase 2 — Carteira BRL, Ledger BRL, FIFO Trace, Orders & Escrow
-- =============================================================================
-- Decisao 1: Reter no checkout (AGUARDANDO_QR / AWAITING_MEETUP) e iniciar os
--            7 dias de custodia na entrega/leitura do QR (EM_GARANTIA_7D / IN_CUSTODY).
-- Decisao 2: Adicionar PENDENTE, CONFIRMADO e EXPIRADO ao enum escrow.meetup_status.
-- =============================================================================

-- 1. Decisao 2: Novos valores no enum escrow.meetup_status (nivel superior)
ALTER TYPE escrow.meetup_status ADD VALUE IF NOT EXISTS 'PENDENTE';
ALTER TYPE escrow.meetup_status ADD VALUE IF NOT EXISTS 'CONFIRMADO';
ALTER TYPE escrow.meetup_status ADD VALUE IF NOT EXISTS 'EXPIRADO';

-- 2. Enum e tabelas de Carteira e Extrato em Reais (centavos BIGINT)
DO $$ BEGIN
    CREATE TYPE public.brl_entry_type AS ENUM (
        'DEPOSIT', 'WITHDRAWAL', 'PURCHASE_HOLD', 'PURCHASE_RELEASE', 'SALE_HOLD', 'SALE_RELEASE'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS public.brl_wallets (
    user_id                  UUID PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    brl_available_cents      BIGINT NOT NULL DEFAULT 0 CHECK (brl_available_cents >= 0),
    brl_sales_held_cents     BIGINT NOT NULL DEFAULT 0 CHECK (brl_sales_held_cents >= 0),
    brl_purchases_held_cents BIGINT NOT NULL DEFAULT 0 CHECK (brl_purchases_held_cents >= 0),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.brl_wallets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_brl_wallets_own ON public.brl_wallets;
CREATE POLICY rls_brl_wallets_own
    ON public.brl_wallets
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- Backfill de brl_wallets para usuarios ja existentes
INSERT INTO public.brl_wallets (user_id)
SELECT id FROM public.users
ON CONFLICT (user_id) DO NOTHING;

-- Atualiza triggers de auth.users (da 0010) para tambem criar brl_wallets automaticamente
CREATE OR REPLACE FUNCTION private.handle_auth_user_created()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_display_name TEXT;
BEGIN
    v_display_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
        split_part(COALESCE(NEW.email, 'usuario@steely.local'), '@', 1)
    );

    INSERT INTO public.users (id, email, last_login_at, created_at, updated_at)
    VALUES (
        NEW.id,
        COALESCE(NEW.email, NEW.id::text || '@steely.local'),
        NEW.last_sign_in_at,
        COALESCE(NEW.created_at, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        email         = EXCLUDED.email,
        last_login_at = COALESCE(EXCLUDED.last_login_at, public.users.last_login_at),
        updated_at    = NOW();

    INSERT INTO public.profiles (user_id, display_name)
    VALUES (NEW.id, left(v_display_name, 120))
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.wallets (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.brl_wallets (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_auth_user_updated()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_display_name TEXT;
BEGIN
    v_display_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
        split_part(COALESCE(NEW.email, 'usuario@steely.local'), '@', 1)
    );

    INSERT INTO public.users (id, email, last_login_at, created_at, updated_at)
    VALUES (
        NEW.id,
        COALESCE(NEW.email, NEW.id::text || '@steely.local'),
        NEW.last_sign_in_at,
        COALESCE(NEW.created_at, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        email         = EXCLUDED.email,
        last_login_at = COALESCE(NEW.last_sign_in_at, public.users.last_login_at),
        updated_at    = NOW();

    INSERT INTO public.profiles (user_id, display_name)
    VALUES (NEW.id, left(v_display_name, 120))
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.wallets (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.brl_wallets (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

CREATE TABLE IF NOT EXISTS public.brl_ledger (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         UUID NOT NULL REFERENCES public.brl_wallets(user_id) ON DELETE RESTRICT,
    entry_type      public.brl_entry_type NOT NULL,
    delta_available BIGINT NOT NULL DEFAULT 0,
    delta_locked    BIGINT NOT NULL DEFAULT 0,
    description     TEXT,
    reference_type  VARCHAR(40),
    reference_id    UUID,
    idempotency_key VARCHAR(128) UNIQUE NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_brl_ledger_user ON public.brl_ledger (user_id, created_at DESC);

ALTER TABLE public.brl_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_brl_ledger_own ON public.brl_ledger;
CREATE POLICY rls_brl_ledger_own
    ON public.brl_ledger
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

DROP TRIGGER IF EXISTS trg_brl_ledger_immutable ON public.brl_ledger;
CREATE TRIGGER trg_brl_ledger_immutable
    BEFORE UPDATE OR DELETE ON public.brl_ledger
    FOR EACH ROW EXECUTE FUNCTION private.prevent_append_only_mutation();

-- 3. Rastreamento de consumo de lotes FIFO (coin_fifo_consumptions)
CREATE TABLE IF NOT EXISTS public.coin_fifo_consumptions (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ledger_id  UUID NOT NULL REFERENCES public.coin_ledger(id) ON DELETE RESTRICT,
    lot_id     UUID NOT NULL REFERENCES public.coin_fifo_lots(ledger_id) ON DELETE RESTRICT,
    amount     INT  NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_coin_fifo_consumptions_ledger ON public.coin_fifo_consumptions (ledger_id);
CREATE INDEX IF NOT EXISTS idx_coin_fifo_consumptions_lot    ON public.coin_fifo_consumptions (lot_id);

ALTER TABLE public.coin_fifo_consumptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_coin_fifo_consumptions_own ON public.coin_fifo_consumptions;
CREATE POLICY rls_coin_fifo_consumptions_own
    ON public.coin_fifo_consumptions
    FOR SELECT TO authenticated
    USING (EXISTS (
        SELECT 1 FROM public.coin_ledger cl
        WHERE cl.id = ledger_id AND cl.user_id = auth.uid()
    ));

-- Atualiza private.consume_coins_fifo com parametro opcional p_debit_ledger_id (retrocompativel)
DROP FUNCTION IF EXISTS private.consume_coins_fifo(UUID, INT);
CREATE OR REPLACE FUNCTION private.consume_coins_fifo(
    p_user_id         UUID,
    p_amount          INT,
    p_debit_ledger_id UUID DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
    v_remaining_to_burn INT := p_amount;
    v_lot RECORD;
    v_take INT;
BEGIN
    IF p_amount <= 0 THEN
        RAISE EXCEPTION 'FIFO consume amount must be positive, got %', p_amount;
    END IF;

    FOR v_lot IN
        SELECT ledger_id, remaining_amount
          FROM public.coin_fifo_lots
         WHERE user_id = p_user_id
           AND remaining_amount > 0
           AND expires_at > NOW()
         ORDER BY expires_at ASC, created_at ASC
         FOR UPDATE
    LOOP
        EXIT WHEN v_remaining_to_burn <= 0;

        v_take := LEAST(v_lot.remaining_amount, v_remaining_to_burn);

        UPDATE public.coin_fifo_lots
           SET remaining_amount = remaining_amount - v_take
         WHERE ledger_id = v_lot.ledger_id;

        IF p_debit_ledger_id IS NOT NULL THEN
            INSERT INTO public.coin_fifo_consumptions (ledger_id, lot_id, amount)
            VALUES (p_debit_ledger_id, v_lot.ledger_id, v_take);
        END IF;

        v_remaining_to_burn := v_remaining_to_burn - v_take;
    END LOOP;

    IF v_remaining_to_burn > 0 THEN
        RAISE EXCEPTION '409 INSUFFICIENT_VALID_FIFO_LOTS: missing % coins', v_remaining_to_burn;
    END IF;

    RETURN p_amount;
END;
$$;

REVOKE ALL ON FUNCTION private.consume_coins_fifo(UUID, INT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.consume_coins_fifo(UUID, INT, UUID) TO service_role;

-- Atualiza private.activate_offer_boost para gravar coin_ledger antes e registrar coin_fifo_consumptions
CREATE OR REPLACE FUNCTION private.activate_offer_boost(
    p_offer_id        UUID,
    p_user_id         UUID,
    p_duration_hours  INT  DEFAULT 24,
    p_coin_cost       INT  DEFAULT 20,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_offer            RECORD;
    v_wallet           RECORD;
    v_existing         RECORD;
    v_request_hash     CHAR(64);
    v_base_until       TIMESTAMPTZ;
    v_new_until        TIMESTAMPTZ;
    v_new_balance      INT;
    v_ledger_id        UUID;
    v_idem_key         TEXT;
    v_response         JSONB;
BEGIN
    IF p_duration_hours IS NULL OR p_duration_hours <= 0 THEN
        RAISE EXCEPTION 'p_duration_hours must be positive';
    END IF;
    IF p_coin_cost IS NULL OR p_coin_cost < 0 THEN
        RAISE EXCEPTION 'p_coin_cost must be non-negative';
    END IF;

    v_request_hash := encode(
        digest(
            COALESCE(p_offer_id::text, '') || ':' ||
            COALESCE(p_user_id::text, '') || ':' ||
            p_duration_hours::text || ':' ||
            p_coin_cost::text,
            'sha256'
        ),
        'hex'
    );

    v_idem_key := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');

    IF v_idem_key IS NOT NULL THEN
        SELECT request_hash, response_snapshot
          INTO v_existing
          FROM public.idempotency_keys
         WHERE scope = 'OFFER_BOOST'
           AND key = v_idem_key
           AND expires_at > NOW();

        IF FOUND THEN
            IF v_existing.request_hash <> v_request_hash THEN
                RAISE EXCEPTION 'Idempotency-Key conflict for OFFER_BOOST';
            END IF;
            RETURN v_existing.response_snapshot;
        END IF;
    END IF;

    SELECT id, seller_id, boost_active_until
      INTO v_offer
      FROM public.offers
     WHERE id = p_offer_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Offer % not found', p_offer_id;
    END IF;

    IF v_offer.seller_id <> p_user_id THEN
        RAISE EXCEPTION 'User % is not the owner of offer %', p_user_id, p_offer_id;
    END IF;

    SELECT user_id, available_balance, is_frozen
      INTO v_wallet
      FROM public.wallets
     WHERE user_id = p_user_id
     FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Wallet not found for user %', p_user_id;
    END IF;

    IF v_wallet.is_frozen THEN
        RAISE EXCEPTION 'Wallet for user % is frozen', p_user_id;
    END IF;

    IF v_wallet.available_balance < p_coin_cost THEN
        RAISE EXCEPTION 'Insufficient coins: available %, required %',
            v_wallet.available_balance, p_coin_cost;
    END IF;

    IF p_coin_cost > 0 THEN
        UPDATE public.wallets
           SET available_balance = available_balance - p_coin_cost,
               last_activity_at  = NOW(),
               updated_at        = NOW()
         WHERE user_id = p_user_id
        RETURNING available_balance INTO v_new_balance;

        INSERT INTO public.coin_ledger (
            user_id,
            entry_type,
            delta_available,
            delta_locked,
            delta_pending,
            reference_type,
            reference_id,
            idempotency_key,
            request_hash
        ) VALUES (
            p_user_id,
            'BOOST_PURCHASE',
            -p_coin_cost,
            0,
            0,
            'OFFER',
            p_offer_id,
            COALESCE(v_idem_key, 'boost:' || gen_random_uuid()::text),
            v_request_hash
        )
        RETURNING id INTO v_ledger_id;

        BEGIN
            PERFORM private.consume_coins_fifo(p_user_id, p_coin_cost, v_ledger_id);
        EXCEPTION
            WHEN raise_exception THEN
                IF SQLERRM LIKE '%INSUFFICIENT_VALID_FIFO_LOTS%' THEN
                    RAISE EXCEPTION 'Insufficient coins (valid FIFO lots insufficient): %', SQLERRM;
                END IF;
                RAISE;
        END;
    ELSE
        v_new_balance := v_wallet.available_balance;
    END IF;

    v_base_until := GREATEST(COALESCE(v_offer.boost_active_until, NOW()), NOW());
    v_new_until  := v_base_until + make_interval(hours => p_duration_hours);

    UPDATE public.offers
       SET boost_active_until = v_new_until,
           updated_at         = NOW()
     WHERE id = p_offer_id;

    v_response := jsonb_build_object(
        'offer_id',           p_offer_id,
        'user_id',            p_user_id,
        'coin_cost',          p_coin_cost,
        'available_balance',  v_new_balance,
        'boost_active_until', v_new_until
    );

    IF v_idem_key IS NOT NULL THEN
        INSERT INTO public.idempotency_keys (
            scope, key, user_id, request_hash, response_snapshot, status_code
        ) VALUES (
            'OFFER_BOOST', v_idem_key, p_user_id, v_request_hash, v_response, 200
        )
        ON CONFLICT (scope, key) DO UPDATE
            SET request_hash      = EXCLUDED.request_hash,
                response_snapshot = EXCLUDED.response_snapshot,
                status_code       = EXCLUDED.status_code,
                expires_at        = NOW() + INTERVAL '72 hours';
    END IF;

    RETURN v_response;
END;
$$;

REVOKE ALL ON FUNCTION private.activate_offer_boost(UUID, UUID, INT, INT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.activate_offer_boost(UUID, UUID, INT, INT, TEXT) TO service_role;

-- 4. Sequencia e colunas em escrow.orders + historico escrow.order_events
CREATE SEQUENCE IF NOT EXISTS escrow.order_number_seq START WITH 1001 INCREMENT BY 1;

ALTER TABLE escrow.orders
    ADD COLUMN IF NOT EXISTS order_number   VARCHAR(20) UNIQUE NOT NULL DEFAULT ('STY-' || nextval('escrow.order_number_seq')::text),
    ADD COLUMN IF NOT EXISTS proposal_id    UUID REFERENCES public.proposals(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS completed_at   TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS cashback_coins INT NOT NULL DEFAULT 0 CHECK (cashback_coins >= 0);

CREATE TABLE IF NOT EXISTS escrow.order_events (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id   UUID NOT NULL REFERENCES escrow.orders(id) ON DELETE CASCADE,
    code       VARCHAR(60) NOT NULL,
    label      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_events_order ON escrow.order_events (order_id, created_at ASC);

ALTER TABLE escrow.order_events ENABLE ROW LEVEL SECURITY;

-- 5. escrow.escrow_accounts (custody_releases_at anulavel ate a entrega)
ALTER TABLE escrow.escrow_accounts
    ALTER COLUMN custody_releases_at DROP NOT NULL,
    ALTER COLUMN custody_releases_at DROP DEFAULT;

-- 6. escrow.meetups e escrow.qr_tokens
ALTER TABLE escrow.meetups
    ADD COLUMN IF NOT EXISTS safe_point_id UUID,
    ADD COLUMN IF NOT EXISTS notes         TEXT,
    ADD COLUMN IF NOT EXISTS confirm_by    TIMESTAMPTZ;

ALTER TABLE escrow.qr_tokens
    ADD COLUMN IF NOT EXISTS manual_code       VARCHAR(32),
    ADD COLUMN IF NOT EXISTS payload           JSONB,
    ADD COLUMN IF NOT EXISTS valid_from        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN IF NOT EXISTS revoked_at        TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS failed_attempts   SMALLINT NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
    ADD COLUMN IF NOT EXISTS device_scanned_at TIMESTAMPTZ;

-- 7. Decisao 1 + Saldo BRL: reter_escrow (checkout), iniciar_custodia_entrega (QR), release_escrow e estornar_escrow
CREATE OR REPLACE FUNCTION private.reter_escrow(
    p_order_id        UUID,
    p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, escrow, private, pg_temp
AS $$
DECLARE
    v_order     RECORD;
    v_escrow_id UUID;
    v_buyer_w   RECORD;
    v_net_cents BIGINT;
BEGIN
    SELECT * INTO v_order FROM escrow.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 ORDER_NOT_FOUND';
    END IF;

    INSERT INTO escrow.escrow_accounts (
        order_id, buyer_id, seller_id, amount_cents, status, held_at, custody_releases_at, custody_release_status
    ) VALUES (
        v_order.id, v_order.buyer_id, v_order.seller_id, v_order.amount_cents,
        'RETIDO', NOW(), NULL, 'AGUARDANDO_QR'
    )
    ON CONFLICT (order_id) DO NOTHING
    RETURNING id INTO v_escrow_id;

    IF v_escrow_id IS NULL THEN
        SELECT id INTO v_escrow_id FROM escrow.escrow_accounts WHERE order_id = p_order_id;
        RETURN v_escrow_id;
    END IF;

    UPDATE escrow.orders
       SET status     = 'AWAITING_MEETUP',
           updated_at = NOW()
     WHERE id = p_order_id;

    -- Garante carteiras BRL e movimenta saldos retidos
    INSERT INTO public.brl_wallets (user_id) VALUES (v_order.buyer_id)  ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO public.brl_wallets (user_id) VALUES (v_order.seller_id) ON CONFLICT (user_id) DO NOTHING;

    SELECT * INTO v_buyer_w FROM public.brl_wallets WHERE user_id = v_order.buyer_id FOR UPDATE;
    IF v_buyer_w.brl_available_cents >= v_order.amount_cents THEN
        UPDATE public.brl_wallets
           SET brl_available_cents      = brl_available_cents - v_order.amount_cents,
               brl_purchases_held_cents = brl_purchases_held_cents + v_order.amount_cents,
               updated_at               = NOW()
         WHERE user_id = v_order.buyer_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.buyer_id, 'PURCHASE_HOLD', -v_order.amount_cents, v_order.amount_cents,
            'Reserva de pagamento no checkout', 'ORDER', v_order.id, 'brl_buy_hold:' || p_idempotency_key
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
    ELSE
        UPDATE public.brl_wallets
           SET brl_purchases_held_cents = brl_purchases_held_cents + v_order.amount_cents,
               updated_at               = NOW()
         WHERE user_id = v_order.buyer_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.buyer_id, 'PURCHASE_HOLD', 0, v_order.amount_cents,
            'Pagamento via gateway em custodia', 'ORDER', v_order.id, 'brl_buy_hold:' || p_idempotency_key
        )
        ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    v_net_cents := GREATEST(v_order.amount_cents - COALESCE(v_order.platform_fee_cents, 0), 0);

    UPDATE public.brl_wallets
       SET brl_sales_held_cents = brl_sales_held_cents + v_net_cents,
           updated_at           = NOW()
     WHERE user_id = v_order.seller_id;

    INSERT INTO public.brl_ledger (
        user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
    ) VALUES (
        v_order.seller_id, 'SALE_HOLD', 0, v_net_cents,
        'Valor retido aguardando entrega via QR Code', 'ORDER', v_order.id, 'brl_sale_hold:' || p_idempotency_key
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
    VALUES (v_escrow_id, NULL, 'RETIDO', 'reter:' || p_idempotency_key)
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.order_events (order_id, code, label)
    VALUES (v_order.id, 'PAYMENT_HELD', 'Pagamento confirmado e retido em custodia');

    RETURN v_escrow_id;
END;
$$;

CREATE OR REPLACE FUNCTION private.iniciar_custodia_entrega(
    p_order_id        UUID,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, escrow, private, pg_temp
AS $$
DECLARE
    v_escrow      RECORD;
    v_releases_at TIMESTAMPTZ := NOW() + INTERVAL '7 days';
BEGIN
    SELECT * INTO v_escrow FROM escrow.escrow_accounts WHERE order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 ESCROW_NOT_FOUND';
    END IF;

    IF v_escrow.custody_releases_at IS NOT NULL THEN
        RETURN v_escrow.custody_releases_at;
    END IF;

    UPDATE escrow.escrow_accounts
       SET custody_releases_at    = v_releases_at,
           custody_release_status = 'EM_GARANTIA_7D',
           updated_at             = NOW()
     WHERE id = v_escrow.id;

    UPDATE escrow.orders
       SET status       = 'IN_CUSTODY',
           delivered_at = COALESCE(delivered_at, NOW()),
           updated_at   = NOW()
     WHERE id = p_order_id;

    INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
    VALUES (
        v_escrow.id,
        'AGUARDANDO_QR',
        'EM_GARANTIA_7D',
        'entrega:' || COALESCE(NULLIF(trim(p_idempotency_key), ''), v_escrow.id::text)
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.order_events (order_id, code, label)
    VALUES (p_order_id, 'DELIVERED_QR', 'Entrega validada por QR Code — garantia de 7 dias iniciada');

    RETURN v_releases_at;
END;
$$;

CREATE OR REPLACE FUNCTION private.release_escrow(
    p_order_id   UUID,
    p_final_type escrow.custody_final_type DEFAULT 'LIBERACAO_AUTOMATICA'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, escrow, private, pg_temp
AS $$
DECLARE
    v_escrow    RECORD;
    v_order     RECORD;
    v_net_cents BIGINT;
BEGIN
    SELECT * INTO v_escrow FROM escrow.escrow_accounts WHERE order_id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 ESCROW_NOT_FOUND';
    END IF;

    IF v_escrow.status <> 'RETIDO' THEN
        RETURN FALSE;
    END IF;

    IF EXISTS (
        SELECT 1 FROM escrow.disputes
         WHERE escrow_account_id = v_escrow.id
           AND status IN ('ABERTA', 'EM_MEDIACAO', 'EM_ANALISE_TECNICA', 'AGUARDANDO_DUPLA_APROVACAO')
    ) THEN
        RAISE EXCEPTION '409 ACTIVE_DISPUTE_BLOCKS_RELEASE';
    END IF;

    SELECT * INTO v_order FROM escrow.orders WHERE id = p_order_id FOR UPDATE;
    v_net_cents := GREATEST(v_order.amount_cents - COALESCE(v_order.platform_fee_cents, 0), 0);

    UPDATE escrow.escrow_accounts
       SET status                 = 'LIBERADO',
           custody_release_status = 'LIBERADO_GATEWAY',
           finalized_at           = NOW(),
           final_type             = p_final_type,
           updated_at             = NOW()
     WHERE id = v_escrow.id;

    UPDATE escrow.orders
       SET status       = 'COMPLETED',
           completed_at = COALESCE(completed_at, NOW()),
           updated_at   = NOW()
     WHERE id = p_order_id;

    -- Move saldos BRL: libera para disponivel do vendedor e baixa held do comprador
    UPDATE public.brl_wallets
       SET brl_sales_held_cents = GREATEST(brl_sales_held_cents - v_net_cents, 0),
           brl_available_cents  = brl_available_cents + v_net_cents,
           updated_at           = NOW()
     WHERE user_id = v_escrow.seller_id;

    INSERT INTO public.brl_ledger (
        user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
    ) VALUES (
        v_escrow.seller_id, 'SALE_RELEASE', v_net_cents, -v_net_cents,
        'Liberacao de venda apos periodo de garantia', 'ORDER', p_order_id, 'brl_sale_rel:' || v_escrow.id::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    UPDATE public.brl_wallets
       SET brl_purchases_held_cents = GREATEST(brl_purchases_held_cents - v_order.amount_cents, 0),
           updated_at               = NOW()
     WHERE user_id = v_escrow.buyer_id;

    INSERT INTO public.brl_ledger (
        user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
    ) VALUES (
        v_escrow.buyer_id, 'PURCHASE_RELEASE', 0, -v_order.amount_cents,
        'Compra concluida e custódia encerrada', 'ORDER', p_order_id, 'brl_buy_rel:' || v_escrow.id::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
    VALUES (v_escrow.id, 'RETIDO', 'LIBERADO', 'release:' || v_escrow.id::text)
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.order_events (order_id, code, label)
    VALUES (p_order_id, 'ESCROW_RELEASED', 'Custodia liberada para o vendedor');

    RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION private.estornar_escrow(
    p_order_id   UUID,
    p_dispute_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, escrow, private, pg_temp
AS $$
DECLARE
    v_escrow    RECORD;
    v_dispute   RECORD;
    v_order     RECORD;
    v_net_cents BIGINT;
BEGIN
    SELECT * INTO v_escrow FROM escrow.escrow_accounts WHERE order_id = p_order_id FOR UPDATE;
    IF NOT FOUND OR v_escrow.status <> 'RETIDO' THEN
        RETURN FALSE;
    END IF;

    SELECT * INTO v_dispute FROM escrow.disputes WHERE id = p_dispute_id;
    IF NOT FOUND OR v_dispute.moderator_1_id IS NULL OR v_dispute.moderator_2_id IS NULL
       OR v_dispute.moderator_1_id = v_dispute.moderator_2_id THEN
        RAISE EXCEPTION '403 DUAL_MODERATOR_APPROVAL_REQUIRED';
    END IF;

    SELECT * INTO v_order FROM escrow.orders WHERE id = p_order_id FOR UPDATE;
    v_net_cents := GREATEST(v_order.amount_cents - COALESCE(v_order.platform_fee_cents, 0), 0);

    UPDATE escrow.escrow_accounts
       SET status                 = 'ESTORNADO',
           custody_release_status = 'ESTORNADO_GATEWAY',
           finalized_at           = NOW(),
           final_type             = 'ESTORNO',
           moderator_1_id         = v_dispute.moderator_1_id,
           moderator_2_id         = v_dispute.moderator_2_id,
           updated_at             = NOW()
     WHERE id = v_escrow.id;

    UPDATE escrow.orders
       SET status     = 'REFUNDED',
           updated_at = NOW()
     WHERE id = p_order_id;

    UPDATE public.brl_wallets
       SET brl_sales_held_cents = GREATEST(brl_sales_held_cents - v_net_cents, 0),
           updated_at           = NOW()
     WHERE user_id = v_escrow.seller_id;

    UPDATE public.brl_wallets
       SET brl_purchases_held_cents = GREATEST(brl_purchases_held_cents - v_order.amount_cents, 0),
           brl_available_cents      = brl_available_cents + v_order.amount_cents,
           updated_at               = NOW()
     WHERE user_id = v_escrow.buyer_id;

    INSERT INTO public.brl_ledger (
        user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
    ) VALUES (
        v_escrow.buyer_id, 'PURCHASE_RELEASE', v_order.amount_cents, -v_order.amount_cents,
        'Estorno de custodia por decisao de disputa', 'ORDER', p_order_id, 'brl_refund:' || v_escrow.id::text
    )
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
    VALUES (v_escrow.id, 'RETIDO', 'ESTORNADO', 'estorno:' || v_escrow.id::text)
    ON CONFLICT (idempotency_key) DO NOTHING;

    INSERT INTO escrow.order_events (order_id, code, label)
    VALUES (p_order_id, 'ESCROW_REFUNDED', 'Pagamento estornado ao comprador');

    RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION private.reter_escrow(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.reter_escrow(UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION private.iniciar_custodia_entrega(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.iniciar_custodia_entrega(UUID, TEXT) TO service_role;

REVOKE ALL ON FUNCTION private.release_escrow(UUID, escrow.custody_final_type) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.release_escrow(UUID, escrow.custody_final_type) TO service_role;

REVOKE ALL ON FUNCTION private.estornar_escrow(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.estornar_escrow(UUID, UUID) TO service_role;
