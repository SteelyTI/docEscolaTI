-- =============================================================================
-- Migration 0011: Consumo FIFO (ADR-10) dentro de private.activate_offer_boost
-- =============================================================================
-- Atualiza private.activate_offer_boost para invocar private.consume_coins_fifo
-- quando p_coin_cost > 0, garantindo que os lotes em public.coin_fifo_lots
-- sejam abatidos em ordem FEFO/FIFO antes do debito na wallet e registro no
-- coin_ledger. Mantem a mensagem 'Insufficient coins...' para compatibilidade
-- com o mapeamento 409 INSUFFICIENT_BALANCE do backend.
-- =============================================================================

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

    IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
        SELECT request_hash, response_snapshot
          INTO v_existing
          FROM public.idempotency_keys
         WHERE scope = 'OFFER_BOOST'
           AND key = p_idempotency_key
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
        BEGIN
            PERFORM private.consume_coins_fifo(p_user_id, p_coin_cost);
        EXCEPTION
            WHEN raise_exception THEN
                IF SQLERRM LIKE '%INSUFFICIENT_VALID_FIFO_LOTS%' THEN
                    RAISE EXCEPTION 'Insufficient coins (valid FIFO lots insufficient): %', SQLERRM;
                END IF;
                RAISE;
        END;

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
            NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
            v_request_hash
        );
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

    IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
        INSERT INTO public.idempotency_keys (
            scope,
            key,
            user_id,
            request_hash,
            response_snapshot,
            status_code
        ) VALUES (
            'OFFER_BOOST',
            p_idempotency_key,
            p_user_id,
            v_request_hash,
            v_response,
            200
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
