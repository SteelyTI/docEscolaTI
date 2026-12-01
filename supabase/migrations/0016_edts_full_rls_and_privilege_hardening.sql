-- =============================================================================
-- Migration 0016: Full RLS & Privilege Hardening (ADR-09, ADR-22)
-- =============================================================================
-- 1. Revoga escrita e DDL (INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER)
--    em todas as tabelas de public para anon e authenticated (escrita via API).
--    Mantem apenas INSERT restrito em public.complaints para authenticated.
-- 2. Blinda public.users (apenas leitura da propria linha, sem cpf_hash/password_hash).
-- 3. Remove policies de escrita direta em profiles, auctions, ong_donations,
--    offer_media, offer_specs, scanner_results, idempotency_keys, chat_threads,
--    notifications, user_reputation_reviews, user_addresses, offer_favorites e
--    policies obsoletas de offers.
-- 4. Blinda private.esg_platform_summary (k >= 30, sellers >= 3) e exige
--    m.is_active = TRUE em private.cancelar_pedido_antes_entrega.
-- 5. Recarrega schema cache do PostgREST (NOTIFY pgrst, 'reload schema').
-- =============================================================================

-- 1. Revogacao em massa de escrita/DDL em public.* para anon e authenticated
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON ALL TABLES IN SCHEMA public
    FROM anon, authenticated;

GRANT INSERT ON public.complaints TO authenticated;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;

-- 2. Blindagem de public.users (PII + escalacao de privilegio)
DROP POLICY IF EXISTS rls_users_update_own    ON public.users;
DROP POLICY IF EXISTS rls_users_insert_own    ON public.users;
DROP POLICY IF EXISTS rls_users_select_active ON public.users;
DROP POLICY IF EXISTS rls_users_select_own    ON public.users;

CREATE POLICY rls_users_select_own
    ON public.users
    FOR SELECT TO authenticated
    USING (id = auth.uid());

REVOKE SELECT ON public.users FROM anon, authenticated;
GRANT SELECT (
    id,
    email,
    role,
    status,
    kyc_verified,
    trust_score,
    phone_masked,
    deletion_requested_at,
    grace_period_until,
    last_login_at,
    created_at,
    updated_at
) ON public.users TO authenticated;

-- 3. Limpeza de policies de escrita direta / obsoletas em public.*
DROP POLICY IF EXISTS rls_profiles_modify_own             ON public.profiles;
DROP POLICY IF EXISTS rls_auctions_modify_seller          ON public.auctions;
DROP POLICY IF EXISTS rls_ong_donations_insert_own        ON public.ong_donations;
DROP POLICY IF EXISTS rls_offer_media_modify_own          ON public.offer_media;
DROP POLICY IF EXISTS rls_offer_specs_modify_own          ON public.offer_specs;
DROP POLICY IF EXISTS rls_chat_threads_insert_participant ON public.chat_threads;
DROP POLICY IF EXISTS rls_chat_threads_update_participant ON public.chat_threads;
DROP POLICY IF EXISTS rls_reviews_insert_own              ON public.user_reputation_reviews;
DROP POLICY IF EXISTS rls_offer_favorites_insert_own      ON public.offer_favorites;
DROP POLICY IF EXISTS rls_offer_favorites_delete_own      ON public.offer_favorites;
DROP POLICY IF EXISTS rls_offers_insert_own               ON public.offers;
DROP POLICY IF EXISTS rls_offers_update_own               ON public.offers;
DROP POLICY IF EXISTS rls_offers_delete_own               ON public.offers;

-- scanner_results: apenas SELECT do proprio usuario
DROP POLICY IF EXISTS rls_scanner_results_own        ON public.scanner_results;
DROP POLICY IF EXISTS rls_scanner_results_select_own ON public.scanner_results;
CREATE POLICY rls_scanner_results_select_own
    ON public.scanner_results
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- idempotency_keys: acesso exclusivo da API (service_role)
DROP POLICY IF EXISTS rls_idempotency_keys_own ON public.idempotency_keys;
REVOKE ALL ON public.idempotency_keys FROM anon, authenticated;

-- notifications: apenas SELECT do proprio usuario (para Realtime + leitura)
DROP POLICY IF EXISTS rls_notifications_own        ON public.notifications;
DROP POLICY IF EXISTS rls_notifications_select_own ON public.notifications;
CREATE POLICY rls_notifications_select_own
    ON public.notifications
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- user_addresses: apenas SELECT do proprio usuario
DROP POLICY IF EXISTS rls_user_addresses_own        ON public.user_addresses;
DROP POLICY IF EXISTS rls_user_addresses_select_own ON public.user_addresses;
CREATE POLICY rls_user_addresses_select_own
    ON public.user_addresses
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

-- 4a. Hardening de private.esg_platform_summary (piso inviolavel k >= 30 e sellers >= 3)
CREATE OR REPLACE FUNCTION private.esg_platform_summary(
    p_region      VARCHAR DEFAULT 'BRASIL_CONSOLIDADO',
    p_min_k       INT     DEFAULT 30,
    p_min_sellers INT     DEFAULT 3
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, esg, private, extensions, pg_temp
AS $$
DECLARE
    v_req_region  VARCHAR := COALESCE(upper(p_region), 'BRASIL_CONSOLIDADO');
    v_eff_region  VARCHAR := v_req_region;
    v_eff_k       INT     := GREATEST(COALESCE(p_min_k, 30), 30);
    v_eff_sellers INT     := GREATEST(COALESCE(p_min_sellers, 3), 3);
    v_escalated   BOOLEAN := FALSE;
    v_orders      BIGINT  := 0;
    v_sellers     BIGINT  := 0;
    v_ewaste      NUMERIC := 0;
    v_co2         NUMERIC := 0;
    v_minerals    NUMERIC := 0;
    v_water       NUMERIC := 0;
BEGIN
    SELECT
        COALESCE(SUM(completed_orders), 0),
        COALESCE(SUM(distinct_sellers), 0),
        COALESCE(SUM(ewaste_avoided_kg), 0),
        COALESCE(SUM(co2e_avoided_kg), 0),
        COALESCE(SUM(minerals_preserved_g), 0),
        COALESCE(SUM(water_saved_liters), 0)
    INTO v_orders, v_sellers, v_ewaste, v_co2, v_minerals, v_water
    FROM esg.platform_monthly
    WHERE (v_req_region = 'BRASIL_CONSOLIDADO' OR macro_region = v_req_region);

    -- Enforce k >= 30 and >= 3 distinct sellers; escalate to BRASIL_CONSOLIDADO if sub-threshold
    IF (v_orders < v_eff_k OR v_sellers < v_eff_sellers) AND v_req_region <> 'BRASIL_CONSOLIDADO' THEN
        v_eff_region := 'BRASIL_CONSOLIDADO';
        v_escalated := TRUE;

        SELECT
            COALESCE(SUM(completed_orders), 0),
            COALESCE(SUM(distinct_sellers), 0),
            COALESCE(SUM(ewaste_avoided_kg), 0),
            COALESCE(SUM(co2e_avoided_kg), 0),
            COALESCE(SUM(minerals_preserved_g), 0),
            COALESCE(SUM(water_saved_liters), 0)
        INTO v_orders, v_sellers, v_ewaste, v_co2, v_minerals, v_water
        FROM esg.platform_monthly;
    END IF;

    RETURN jsonb_build_object(
        'requested_region',      v_req_region,
        'effective_region',      v_eff_region,
        'escalation_applied',    v_escalated,
        'k_anonymity_satisfied', (v_orders >= v_eff_k AND v_sellers >= v_eff_sellers),
        'sample_orders',         v_orders,
        'distinct_sellers',      v_sellers,
        'ewaste_avoided_kg',     v_ewaste,
        'co2e_avoided_kg',       v_co2,
        'minerals_preserved_g',  v_minerals,
        'water_saved_liters',    v_water,
        'methodology_version',   'v1.0-2026'
    );
END;
$$;

-- 4b. Exigir m.is_active = TRUE em private.cancelar_pedido_antes_entrega
CREATE OR REPLACE FUNCTION private.cancelar_pedido_antes_entrega(
    p_order_id        UUID,
    p_actor_id        UUID,
    p_reason          TEXT DEFAULT 'Cancelado antes da entrega',
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, escrow, private, audit, extensions, pg_temp
AS $$
DECLARE
    v_order     RECORD;
    v_escrow    RECORD;
    v_is_mod    BOOLEAN := FALSE;
    v_net_cents BIGINT;
    v_idem      TEXT := COALESCE(NULLIF(trim(p_idempotency_key), ''), 'cancel:' || p_order_id::text);
BEGIN
    SELECT * INTO v_order FROM escrow.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 ORDER_NOT_FOUND';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.moderators m WHERE m.user_id = p_actor_id AND m.is_active = TRUE
        UNION ALL
        SELECT 1 FROM public.users u WHERE u.id = p_actor_id AND u.role IN ('MODERATOR', 'ADMIN') AND u.status = 'ACTIVE'
    ) INTO v_is_mod;

    IF p_actor_id <> v_order.buyer_id AND p_actor_id <> v_order.seller_id AND NOT v_is_mod THEN
        RAISE EXCEPTION '403 FORBIDDEN_ORDER_CANCEL';
    END IF;

    IF v_order.status = 'CANCELLED' THEN
        RETURN jsonb_build_object(
            'order_id',          v_order.id,
            'status',            'CANCELLED',
            'already_cancelled', TRUE
        );
    END IF;

    IF v_order.delivered_at IS NOT NULL OR v_order.status NOT IN ('CREATED', 'AWAITING_MEETUP') THEN
        RAISE EXCEPTION '409 ORDER_CANNOT_BE_CANCELLED_AFTER_DELIVERY: status=%', v_order.status;
    END IF;

    v_net_cents := GREATEST(v_order.amount_cents - COALESCE(v_order.platform_fee_cents, 0), 0);

    SELECT * INTO v_escrow FROM escrow.escrow_accounts WHERE order_id = p_order_id FOR UPDATE;
    IF FOUND AND v_escrow.status = 'RETIDO' THEN
        UPDATE escrow.escrow_accounts
           SET status                 = 'ESTORNADO',
               custody_release_status = 'ESTORNADO_GATEWAY',
               finalized_at           = NOW(),
               final_type             = 'ESTORNO',
               updated_at             = NOW()
         WHERE id = v_escrow.id;

        INSERT INTO public.brl_wallets (user_id) VALUES (v_order.buyer_id)  ON CONFLICT (user_id) DO NOTHING;
        INSERT INTO public.brl_wallets (user_id) VALUES (v_order.seller_id) ON CONFLICT (user_id) DO NOTHING;

        UPDATE public.brl_wallets
           SET brl_sales_held_cents = GREATEST(brl_sales_held_cents - v_net_cents, 0),
               updated_at           = NOW()
         WHERE user_id = v_order.seller_id;

        UPDATE public.brl_wallets
           SET brl_purchases_held_cents = GREATEST(brl_purchases_held_cents - v_order.amount_cents, 0),
               brl_available_cents      = brl_available_cents + v_order.amount_cents,
               updated_at               = NOW()
         WHERE user_id = v_order.buyer_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.buyer_id, 'PURCHASE_RELEASE', v_order.amount_cents, -v_order.amount_cents,
            COALESCE(NULLIF(trim(p_reason), ''), 'Cancelamento antes da entrega'),
            'ORDER', v_order.id, 'brl_cancel:' || v_idem
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
        VALUES (v_escrow.id, 'RETIDO', 'ESTORNADO', 'cancel:' || v_escrow.id::text)
        ON CONFLICT (idempotency_key) DO NOTHING;
    END IF;

    UPDATE escrow.orders
       SET status     = 'CANCELLED',
           updated_at = NOW()
     WHERE id = p_order_id;

    UPDATE escrow.meetups
       SET status     = 'CANCELADO',
           updated_at = NOW()
     WHERE order_id = p_order_id
       AND status IN ('AGENDADO', 'PENDENTE', 'CONFIRMADO');

    UPDATE escrow.qr_tokens
       SET revoked_at = COALESCE(revoked_at, NOW())
     WHERE order_id = p_order_id
       AND used = FALSE;

    UPDATE public.offers
       SET status                = 'ATIVA',
           reserved_for          = NULL,
           reserved_amount_cents = NULL,
           reserved_proposal_id  = NULL,
           reserved_until        = NULL,
           updated_at            = NOW()
     WHERE id = v_order.offer_id;

    INSERT INTO escrow.order_events (order_id, code, label)
    VALUES (
        p_order_id,
        'ORDER_CANCELLED_BEFORE_DELIVERY',
        COALESCE(NULLIF(trim(p_reason), ''), 'Pedido cancelado e estornado antes da entrega')
    );

    RETURN jsonb_build_object(
        'order_id',          v_order.id,
        'status',            'CANCELLED',
        'offer_reactivated', TRUE
    );
END;
$$;

REVOKE ALL ON FUNCTION private.cancelar_pedido_antes_entrega(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.cancelar_pedido_antes_entrega(UUID, UUID, TEXT, TEXT) TO service_role;

-- 5. Recarrega schema cache do PostgREST
NOTIFY pgrst, 'reload schema';
