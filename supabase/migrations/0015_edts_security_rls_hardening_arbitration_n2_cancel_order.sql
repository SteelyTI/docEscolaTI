-- =============================================================================
-- Migration 0015: Hardening RLS/Privilegios, Revelia/N2 BRL & Cancelamento
-- =============================================================================
-- 1. public.proposals: authenticated apenas leitura (escrita via service_role).
-- 2. public.offers: bloqueia SELECT de min_price_cents, serial_number e
--    reserved_* para anon/authenticated (privilegio por coluna).
-- 3. public.complaints: apenas criar (ABERTA) e ler para authenticated.
-- 4. public.offers e public.chat_messages: escrita somente pela API (service_role).
-- 5. private.register_arbitration_approval: movimenta brl_wallets/brl_ledger no
--    estorno por REVELIA e suporta reversao financeira no Nivel 2 (com erro
--    409 INSUFFICIENT_FUNDS_FOR_REVERSAL se saldo disponivel for insuficiente).
-- 6. private.cancelar_pedido_antes_entrega: cancela e estorna pedido antes da
--    entrega (CREATED / AWAITING_MEETUP), cancela meetups, revoga qr_tokens e
--    reativa public.offers para ATIVA limpando reserved_*.
-- =============================================================================

-- 1. public.proposals: authenticated so leitura
DROP POLICY IF EXISTS rls_proposals_participants ON public.proposals;
DROP POLICY IF EXISTS rls_proposals_select_participants ON public.proposals;
CREATE POLICY rls_proposals_select_participants
    ON public.proposals
    FOR SELECT TO authenticated
    USING (buyer_id = auth.uid() OR seller_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.proposals FROM anon, authenticated;

-- 2. public.offers: bloqueia leitura publica de preco minimo, serial e reserva
-- 4. public.offers: escrita somente pela API (service_role)
DROP POLICY IF EXISTS rls_offers_modify_seller ON public.offers;
REVOKE INSERT, UPDATE, DELETE ON public.offers FROM anon, authenticated;
REVOKE SELECT ON public.offers FROM anon, authenticated;

GRANT SELECT (
    id,
    seller_id,
    category_id,
    model_id,
    brand,
    model_or_sku,
    title,
    description,
    offer_type,
    condition,
    price_cents,
    allows_proposals,
    allows_trade,
    is_combo,
    status,
    location_geom,
    approx_neighborhood,
    city,
    state,
    boost_active_until,
    views_count,
    published_at,
    created_at,
    updated_at
) ON public.offers TO anon, authenticated;

GRANT ALL ON public.offers TO service_role;

-- 3. public.complaints: apenas criar e ler para authenticated
DROP POLICY IF EXISTS rls_complaints_reporter_own ON public.complaints;
DROP POLICY IF EXISTS rls_complaints_select_reporter ON public.complaints;
DROP POLICY IF EXISTS rls_complaints_insert_reporter ON public.complaints;

CREATE POLICY rls_complaints_select_reporter
    ON public.complaints
    FOR SELECT TO authenticated
    USING (reporter_id = auth.uid());

CREATE POLICY rls_complaints_insert_reporter
    ON public.complaints
    FOR INSERT TO authenticated
    WITH CHECK (
        reporter_id = auth.uid()
        AND status = 'ABERTA'
        AND moderator_id IS NULL
        AND resolution_notes IS NULL
        AND resolved_at IS NULL
    );

REVOKE UPDATE, DELETE ON public.complaints FROM anon, authenticated;

-- 4. public.chat_messages: escrita somente pela API (service_role)
DROP POLICY IF EXISTS rls_chat_messages_insert_participant ON public.chat_messages;
REVOKE INSERT, UPDATE, DELETE ON public.chat_messages FROM anon, authenticated;

-- 5. private.register_arbitration_approval: Revelia BRL + Reversao N2 BRL
CREATE OR REPLACE FUNCTION private.register_arbitration_approval(
    p_dispute_id       UUID,
    p_moderator_id     UUID,
    p_outcome          VARCHAR,
    p_reason           TEXT,
    p_rubric           JSONB    DEFAULT '{}'::jsonb,
    p_is_revelia       BOOLEAN  DEFAULT FALSE,
    p_escalation_level SMALLINT DEFAULT 1
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, escrow, private, audit, extensions, pg_temp
AS $$
DECLARE
    v_dispute       RECORD;
    v_order         RECORD;
    v_escrow        RECORD;
    v_decision      RECORD;
    v_wallet_deb    RECORD;
    v_decision_type VARCHAR(20);
    v_needs_dual    BOOLEAN;
    v_net_cents     BIGINT;
BEGIN
    IF p_escalation_level NOT IN (1, 2) THEN
        RAISE EXCEPTION '422 INVALID_ESCALATION_LEVEL: must be 1 or 2';
    END IF;

    SELECT * INTO v_dispute FROM escrow.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 DISPUTE_NOT_FOUND';
    END IF;

    SELECT * INTO v_order FROM escrow.orders WHERE id = v_dispute.order_id FOR UPDATE;
    SELECT * INTO v_escrow FROM escrow.escrow_accounts WHERE id = v_dispute.escrow_account_id FOR UPDATE;
    v_net_cents := GREATEST(v_order.amount_cents - COALESCE(v_order.platform_fee_cents, 0), 0);
    v_decision_type := CASE WHEN p_is_revelia THEN 'REVELIA' ELSE 'MODERADOR' END;

    IF NOT p_is_revelia AND p_moderator_id IS NULL THEN
        RAISE EXCEPTION '422 MODERATOR_ID_REQUIRED';
    END IF;

    SELECT *
      INTO v_decision
      FROM escrow.arbitration_decisions
     WHERE dispute_id = p_dispute_id
       AND escalation_level = p_escalation_level
       FOR UPDATE;

    IF NOT FOUND THEN
        v_needs_dual := (v_decision_type = 'MODERADOR' AND (p_outcome = 'REFUND_BUYER' OR v_order.amount_cents > 50000));

        INSERT INTO escrow.arbitration_decisions (
            dispute_id, order_id, decision_type, outcome, amount_cents,
            rubric_criteria, reason, escalation_level, moderator_1_id,
            finalized, finalized_at
        ) VALUES (
            p_dispute_id, v_order.id, v_decision_type, p_outcome, v_order.amount_cents,
            COALESCE(p_rubric, '{}'::jsonb), p_reason, p_escalation_level, p_moderator_id,
            (NOT v_needs_dual), CASE WHEN NOT v_needs_dual THEN NOW() ELSE NULL END
        )
        RETURNING * INTO v_decision;

        IF p_moderator_id IS NOT NULL THEN
            INSERT INTO escrow.moderation_approvals (decision_id, moderator_id)
            VALUES (v_decision.id, p_moderator_id);
        END IF;

        IF v_needs_dual THEN
            UPDATE escrow.disputes
               SET status           = 'AGUARDANDO_DUPLA_APROVACAO',
                   escalation_level = p_escalation_level,
                   moderator_1_id   = p_moderator_id,
                   moderator_2_id   = NULL,
                   updated_at       = NOW()
             WHERE id = p_dispute_id;

            RETURN jsonb_build_object(
                'decision_id',            v_decision.id,
                'escalation_level',       p_escalation_level,
                'finalized',              FALSE,
                'status',                 'AGUARDANDO_DUPLA_APROVACAO',
                'requires_dual_approval', TRUE,
                'amount_cents',           v_order.amount_cents
            );
        END IF;
    ELSE
        IF v_decision.finalized THEN
            RETURN jsonb_build_object(
                'decision_id',      v_decision.id,
                'escalation_level', p_escalation_level,
                'finalized',        TRUE,
                'status',           'ALREADY_FINALIZED'
            );
        END IF;

        IF v_decision.moderator_1_id = p_moderator_id THEN
            RAISE EXCEPTION '403 DISTINCT_SECOND_MODERATOR_REQUIRED: same moderator cannot approve twice (R-04)';
        END IF;

        IF p_outcome <> v_decision.outcome THEN
            RAISE EXCEPTION '409 MODERATOR_OUTCOME_MISMATCH: second moderator outcome (%) differs from first (%)',
                p_outcome, v_decision.outcome;
        END IF;

        INSERT INTO escrow.moderation_approvals (decision_id, moderator_id)
        VALUES (v_decision.id, p_moderator_id);

        UPDATE escrow.arbitration_decisions
           SET moderator_2_id = p_moderator_id,
               finalized      = TRUE,
               finalized_at   = NOW(),
               updated_at     = NOW()
         WHERE id = v_decision.id
        RETURNING * INTO v_decision;
    END IF;

    -- Finaliza disputa e aplica efeito financeiro (inclusive revelia e reversao N2)
    UPDATE escrow.disputes
       SET status           = CASE WHEN v_decision.outcome = 'REFUND_BUYER' THEN 'RESOLVIDA_COMPRADOR'::escrow.dispute_status ELSE 'RESOLVIDA_VENDEDOR'::escrow.dispute_status END,
           escalation_level = p_escalation_level,
           moderator_1_id   = v_decision.moderator_1_id,
           moderator_2_id   = v_decision.moderator_2_id,
           resolution_notes = p_reason,
           resolved_at      = NOW(),
           updated_at       = NOW()
     WHERE id = p_dispute_id;

    INSERT INTO public.brl_wallets (user_id) VALUES (v_order.buyer_id)  ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO public.brl_wallets (user_id) VALUES (v_order.seller_id) ON CONFLICT (user_id) DO NOTHING;

    IF v_escrow.status = 'RETIDO' THEN
        IF v_decision.outcome = 'REFUND_BUYER' THEN
            IF v_decision.decision_type = 'REVELIA' THEN
                UPDATE escrow.escrow_accounts
                   SET status                 = 'ESTORNADO',
                       custody_release_status = 'ESTORNADO_GATEWAY',
                       finalized_at           = NOW(),
                       final_type             = 'ESTORNO',
                       updated_at             = NOW()
                 WHERE id = v_escrow.id;

                UPDATE escrow.orders SET status = 'REFUNDED', updated_at = NOW() WHERE id = v_order.id;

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
                    'Estorno por revelia na disputa', 'ORDER', v_order.id, 'brl_rev_ref:' || v_escrow.id::text
                )
                ON CONFLICT (idempotency_key) DO NOTHING;

                INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
                VALUES (v_escrow.id, 'RETIDO', 'ESTORNADO', 'estorno_revelia:' || v_escrow.id::text)
                ON CONFLICT (idempotency_key) DO NOTHING;

                INSERT INTO escrow.order_events (order_id, code, label)
                VALUES (v_order.id, 'ESCROW_REFUNDED_REVELIA', 'Pagamento estornado ao comprador por revelia');
            ELSE
                PERFORM private.estornar_escrow(v_order.id, p_dispute_id);
            END IF;
        ELSE
            PERFORM private.release_escrow(v_order.id, 'LIBERACAO_ANTECIPADA');
        END IF;

    ELSIF p_escalation_level = 2 AND v_escrow.status = 'LIBERADO' AND v_decision.outcome = 'REFUND_BUYER' THEN
        -- N1 liberou para o vendedor; N2 reverteu para o comprador
        SELECT * INTO v_wallet_deb FROM public.brl_wallets WHERE user_id = v_order.seller_id FOR UPDATE;
        IF v_wallet_deb.brl_available_cents < v_net_cents THEN
            RAISE EXCEPTION '409 INSUFFICIENT_FUNDS_FOR_REVERSAL: seller available % < required %',
                v_wallet_deb.brl_available_cents, v_net_cents;
        END IF;

        UPDATE public.brl_wallets
           SET brl_available_cents = brl_available_cents - v_net_cents,
               updated_at          = NOW()
         WHERE user_id = v_order.seller_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.seller_id, 'WITHDRAWAL', -v_net_cents, 0,
            'Reversao de arbitragem Nivel 2', 'ORDER', v_order.id, 'brl_n2_deb_s:' || v_decision.id::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        UPDATE public.brl_wallets
           SET brl_available_cents = brl_available_cents + v_order.amount_cents,
               updated_at          = NOW()
         WHERE user_id = v_order.buyer_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.buyer_id, 'DEPOSIT', v_order.amount_cents, 0,
            'Credito por reversao de arbitragem Nivel 2', 'ORDER', v_order.id, 'brl_n2_cred_b:' || v_decision.id::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        UPDATE escrow.escrow_accounts
           SET status                 = 'ESTORNADO',
               custody_release_status = 'ESTORNADO_GATEWAY',
               finalized_at           = NOW(),
               final_type             = 'ESTORNO',
               moderator_1_id         = COALESCE(v_decision.moderator_1_id, moderator_1_id),
               moderator_2_id         = COALESCE(v_decision.moderator_2_id, moderator_2_id),
               updated_at             = NOW()
         WHERE id = v_escrow.id;

        UPDATE escrow.orders SET status = 'REFUNDED', updated_at = NOW() WHERE id = v_order.id;

        INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
        VALUES (v_escrow.id, 'LIBERADO', 'ESTORNADO', 'n2_rev:' || v_decision.id::text)
        ON CONFLICT (idempotency_key) DO NOTHING;

        INSERT INTO escrow.order_events (order_id, code, label)
        VALUES (v_order.id, 'ESCROW_REVERSED_N2', 'Decisao Nivel 2 reverteu liberacao e estornou ao comprador');

    ELSIF p_escalation_level = 2 AND v_escrow.status = 'ESTORNADO' AND v_decision.outcome = 'RELEASE_SELLER' THEN
        -- N1 estornou para o comprador; N2 reverteu para o vendedor
        SELECT * INTO v_wallet_deb FROM public.brl_wallets WHERE user_id = v_order.buyer_id FOR UPDATE;
        IF v_wallet_deb.brl_available_cents < v_order.amount_cents THEN
            RAISE EXCEPTION '409 INSUFFICIENT_FUNDS_FOR_REVERSAL: buyer available % < required %',
                v_wallet_deb.brl_available_cents, v_order.amount_cents;
        END IF;

        UPDATE public.brl_wallets
           SET brl_available_cents = brl_available_cents - v_order.amount_cents,
               updated_at          = NOW()
         WHERE user_id = v_order.buyer_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.buyer_id, 'WITHDRAWAL', -v_order.amount_cents, 0,
            'Reversao de arbitragem Nivel 2', 'ORDER', v_order.id, 'brl_n2_deb_b:' || v_decision.id::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        UPDATE public.brl_wallets
           SET brl_available_cents = brl_available_cents + v_net_cents,
               updated_at          = NOW()
         WHERE user_id = v_order.seller_id;

        INSERT INTO public.brl_ledger (
            user_id, entry_type, delta_available, delta_locked, description, reference_type, reference_id, idempotency_key
        ) VALUES (
            v_order.seller_id, 'SALE_RELEASE', v_net_cents, 0,
            'Liberacao por reversao de arbitragem Nivel 2', 'ORDER', v_order.id, 'brl_n2_cred_s:' || v_decision.id::text
        )
        ON CONFLICT (idempotency_key) DO NOTHING;

        UPDATE escrow.escrow_accounts
           SET status                 = 'LIBERADO',
               custody_release_status = 'LIBERADO_GATEWAY',
               finalized_at           = NOW(),
               final_type             = 'LIBERACAO_ANTECIPADA',
               moderator_1_id         = COALESCE(v_decision.moderator_1_id, moderator_1_id),
               moderator_2_id         = COALESCE(v_decision.moderator_2_id, moderator_2_id),
               updated_at             = NOW()
         WHERE id = v_escrow.id;

        UPDATE escrow.orders
           SET status       = 'COMPLETED',
               completed_at = COALESCE(completed_at, NOW()),
               updated_at   = NOW()
         WHERE id = v_order.id;

        INSERT INTO escrow.escrow_events (escrow_account_id, from_status, to_status, idempotency_key)
        VALUES (v_escrow.id, 'ESTORNADO', 'LIBERADO', 'n2_rev:' || v_decision.id::text)
        ON CONFLICT (idempotency_key) DO NOTHING;

        INSERT INTO escrow.order_events (order_id, code, label)
        VALUES (v_order.id, 'ESCROW_REVERSED_N2', 'Decisao Nivel 2 reverteu estorno e liberou ao vendedor');
    END IF;

    PERFORM private.audit_log(
        'FINANCIAL',
        'ARBITRATION_DECISION',
        COALESCE(p_moderator_id, v_decision.moderator_1_id),
        'arb:' || v_decision.id::text,
        jsonb_build_object(
            'entity_id', v_decision.id,
            'action', v_decision.outcome,
            'financial_delta_cents', v_order.amount_cents,
            'new_state', jsonb_build_object(
                'dispute_id', p_dispute_id,
                'escalation_level', p_escalation_level,
                'decision_type', v_decision.decision_type,
                'requires_dual_approval', v_decision.requires_dual_approval,
                'moderator_1_id', v_decision.moderator_1_id,
                'moderator_2_id', v_decision.moderator_2_id
            )
        )
    );

    RETURN jsonb_build_object(
        'decision_id',            v_decision.id,
        'escalation_level',       p_escalation_level,
        'finalized',              TRUE,
        'outcome',                v_decision.outcome,
        'requires_dual_approval', v_decision.requires_dual_approval
    );
END;
$$;

REVOKE ALL ON FUNCTION private.register_arbitration_approval(UUID, UUID, VARCHAR, TEXT, JSONB, BOOLEAN, SMALLINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.register_arbitration_approval(UUID, UUID, VARCHAR, TEXT, JSONB, BOOLEAN, SMALLINT) TO service_role;

-- 6. Funcao para cancelar e estornar pedido antes da entrega (sem disputa)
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
    v_order    RECORD;
    v_escrow   RECORD;
    v_is_mod   BOOLEAN := FALSE;
    v_net_cents BIGINT;
    v_idem     TEXT := COALESCE(NULLIF(trim(p_idempotency_key), ''), 'cancel:' || p_order_id::text);
BEGIN
    SELECT * INTO v_order FROM escrow.orders WHERE id = p_order_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 ORDER_NOT_FOUND';
    END IF;

    SELECT EXISTS (
        SELECT 1 FROM public.moderators m WHERE m.user_id = p_actor_id
        UNION ALL
        SELECT 1 FROM public.users u WHERE u.id = p_actor_id AND u.role IN ('MODERATOR', 'ADMIN')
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
