-- =============================================================================
-- Migration 0020: Seed Ecopontos (Maringa), ong_requests & Moedas de Doacao
-- =============================================================================
-- 1. public.ecopontos: campos extras (ecoponto_type, mail_in, preparation) e
--    seed idempotente dos 6 ecopontos reais de Maringa/Sarandi.
-- 2. public.ong_requests: tabela de pedidos de ONG para o mural (Tela 051),
--    com meta, prazo, RLS e seed inicial de 3 pedidos.
-- 3. public.ong_donations: request_id, idempotency_key, delivered_at,
--    confirmed_by e status 'AGUARDANDO_ENTREGA'.
-- 4. private.confirmar_doacao_ong: credita ECOPONTO_REWARD (15 moedas padrao)
--    na confirmacao de entrega, com idempotencia, lote FIFO 365d, teto mensal
--    (3000) e incremento de received_quantity em public.ong_requests.
-- =============================================================================

-- 1. public.ecopontos: campos extras e seed Maringa/Sarandi
ALTER TABLE public.ecopontos
    ADD COLUMN IF NOT EXISTS ecoponto_type VARCHAR(20) NOT NULL DEFAULT 'ECOPONTO'
        CHECK (ecoponto_type IN ('ECOPONTO', 'PARCEIRO', 'ONG')),
    ADD COLUMN IF NOT EXISTS mail_in       BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS preparation   TEXT[] NOT NULL DEFAULT '{}';

INSERT INTO public.ecopontos (
    name, responsible_entity, ecoponto_type, mail_in, accepted_materials,
    preparation, address, city, state, latitude, longitude, opening_hours, is_active
)
SELECT
    v.name, v.responsible_entity, v.ecoponto_type, v.mail_in, v.accepted_materials,
    v.preparation, v.address, v.city, v.state, v.latitude, v.longitude, v.opening_hours, TRUE
FROM (
    VALUES
        (
            'Ecoponto Zona 7',
            'Prefeitura de Maringa — SEMA',
            'ECOPONTO',
            FALSE,
            ARRAY['Placas', 'Cabos', 'Baterias', 'Perifericos'],
            ARRAY['Apague seus dados de HDs e SSDs', 'Retire pilhas e baterias', 'Leve os cabos enrolados e separados'],
            'Rua das Acacias, Zona 7',
            'Maringa',
            'PR',
            -23.4079000::numeric(10,7),
            -51.9338000::numeric(10,7),
            'Seg a sab, 8h as 18h'
        ),
        (
            'Coleta do fabricante',
            'Programa Logistica Reversa Parceira',
            'PARCEIRO',
            TRUE,
            ARRAY['Placas', 'Perifericos', 'Processadores'],
            ARRAY['Embale a peca em saco antiestatico', 'Imprima a etiqueta de envio gratuito'],
            'Loja parceira, Zona 1',
            'Maringa',
            'PR',
            -23.4196000::numeric(10,7),
            -51.9281000::numeric(10,7),
            'Seg a sex, 9h as 18h'
        ),
        (
            'Ecoponto Jardim Alvorada',
            'Prefeitura de Maringa — SEMA',
            'ECOPONTO',
            FALSE,
            ARRAY['Placas', 'Fontes', 'Gabinetes', 'Cabos'],
            ARRAY['Retire pilhas e baterias', 'Gabinetes sem vidro solto'],
            'Av. dos Ipes, Jardim Alvorada',
            'Maringa',
            'PR',
            -23.3951000::numeric(10,7),
            -51.9468000::numeric(10,7),
            'Seg a sab, 7h as 17h'
        ),
        (
            'ONG Reuso Digital',
            'Associacao Reuso Digital Maringa',
            'ONG',
            FALSE,
            ARRAY['Placas', 'Memorias', 'Processadores', 'HDs e SSDs'],
            ARRAY['Pecas que ainda ligam viram computador para escola', 'Apague seus dados antes de doar'],
            'Rua dos Girassois, Zona 5',
            'Maringa',
            'PR',
            -23.4152000::numeric(10,7),
            -51.9488000::numeric(10,7),
            'Ter a sab, 9h as 17h'
        ),
        (
            'Cooperativa Recicla Norte',
            'Cooperativa Recicla Norte',
            'PARCEIRO',
            FALSE,
            ARRAY['Gabinetes', 'Fontes', 'Cabos', 'Baterias'],
            ARRAY['Separe metal de plastico se der'],
            'Rua do Trabalho, Vila Operaria',
            'Maringa',
            'PR',
            -23.4226000::numeric(10,7),
            -51.9160000::numeric(10,7),
            'Seg a sex, 8h as 17h'
        ),
        (
            'Ecoponto Sarandi',
            'Secretaria de Meio Ambiente de Sarandi',
            'ECOPONTO',
            FALSE,
            ARRAY['Placas', 'Cabos', 'Baterias', 'Fontes', 'Gabinetes'],
            ARRAY['Retire pilhas e baterias'],
            'Av. das Industrias, Sarandi',
            'Sarandi',
            'PR',
            -23.4447000::numeric(10,7),
            -51.8731000::numeric(10,7),
            'Seg a sab, 8h as 17h'
        )
) AS v(
    name, responsible_entity, ecoponto_type, mail_in, accepted_materials,
    preparation, address, city, state, latitude, longitude, opening_hours
)
WHERE NOT EXISTS (
    SELECT 1 FROM public.ecopontos e WHERE e.name = v.name
);

-- 2. public.ong_requests (Mural de pedidos de ONG — Tela 051)
CREATE TABLE IF NOT EXISTS public.ong_requests (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ong_user_id       UUID REFERENCES public.verified_organizations(user_id) ON DELETE SET NULL,
    ong_name          VARCHAR(160) NOT NULL,
    title             VARCHAR(180) NOT NULL,
    description       TEXT,
    categories        TEXT[] NOT NULL DEFAULT '{}',
    requirement       TEXT,
    goal_quantity     INT NOT NULL CHECK (goal_quantity > 0),
    received_quantity INT NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
    open_until        DATE NOT NULL,
    city              VARCHAR(100) NOT NULL DEFAULT 'Maringa',
    state             CHAR(2) NOT NULL DEFAULT 'PR',
    latitude          NUMERIC(10, 7),
    longitude         NUMERIC(10, 7),
    status            VARCHAR(20) NOT NULL DEFAULT 'ABERTO'
        CHECK (status IN ('ABERTO', 'CONCLUIDO', 'ENCERRADO', 'CANCELADO')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ong_requests_status ON public.ong_requests (status, open_until ASC);
CREATE INDEX IF NOT EXISTS idx_ong_requests_ong    ON public.ong_requests (ong_user_id);

ALTER TABLE public.ong_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_ong_requests_select_public ON public.ong_requests;
CREATE POLICY rls_ong_requests_select_public
    ON public.ong_requests
    FOR SELECT TO anon, authenticated
    USING (status = 'ABERTO' OR ong_user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
    ON public.ong_requests
    FROM anon, authenticated;

INSERT INTO public.ong_requests (
    ong_name, title, categories, requirement, goal_quantity, received_quantity,
    open_until, city, state, latitude, longitude, status
)
SELECT
    v.ong_name, v.title, v.categories, v.requirement, v.goal_quantity, v.received_quantity,
    v.open_until, v.city, v.state, v.latitude, v.longitude, 'ABERTO'
FROM (
    VALUES
        (
            'Instituto Bits do Bem',
            'Computadores para o laboratorio de robotica',
            ARRAY['Placa de video', 'Memoria RAM'],
            'Min. 2 GB',
            8,
            3,
            DATE '2027-01-15',
            'Maringa',
            'PR',
            -23.4210000::numeric(10,7),
            -51.9330000::numeric(10,7)
        ),
        (
            'Escola Comunitaria Nova Era',
            'Montar 4 computadores para a sala de informatica',
            ARRAY['Processador', 'Placa-mae', 'Fonte'],
            'Funcionando',
            12,
            5,
            DATE '2027-02-10',
            'Maringa',
            'PR',
            -23.4100000::numeric(10,7),
            -51.9410000::numeric(10,7)
        ),
        (
            'Associacao Recomeco Digital',
            'Gabinetes para cursos de manutencao',
            ARRAY['Gabinete'],
            'Pode ter defeito',
            5,
            1,
            DATE '2026-12-20',
            'Maringa',
            'PR',
            -23.4320000::numeric(10,7),
            -51.9250000::numeric(10,7)
        )
) AS v(
    ong_name, title, categories, requirement, goal_quantity, received_quantity,
    open_until, city, state, latitude, longitude
)
WHERE NOT EXISTS (
    SELECT 1 FROM public.ong_requests r WHERE r.ong_name = v.ong_name AND r.title = v.title
);

-- 3. public.ong_donations: request_id, idempotency_key, delivered_at, confirmed_by e status AGUARDANDO_ENTREGA
ALTER TABLE public.ong_donations
    ADD COLUMN IF NOT EXISTS request_id      UUID REFERENCES public.ong_requests(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(128) UNIQUE,
    ADD COLUMN IF NOT EXISTS delivered_at    TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS confirmed_by    UUID REFERENCES public.users(id);

CREATE INDEX IF NOT EXISTS idx_ong_donations_request ON public.ong_donations (request_id);

DO $$
DECLARE
    v_conname TEXT;
BEGIN
    FOR v_conname IN
        SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_namespace n ON n.oid = t.relnamespace
         WHERE n.nspname = 'public'
           AND t.relname = 'ong_donations'
           AND c.contype = 'c'
           AND pg_get_constraintdef(c.oid) ILIKE '%status%'
    LOOP
        EXECUTE format('ALTER TABLE public.ong_donations DROP CONSTRAINT %I', v_conname);
    END LOOP;
END
$$;

ALTER TABLE public.ong_donations
    ADD CONSTRAINT ong_donations_status_check
    CHECK (status IN ('PENDENTE', 'AGUARDANDO_ENTREGA', 'CONFIRMADA', 'ENTREGUE', 'CANCELADA'));

-- 4. private.confirmar_doacao_ong: credita ECOPONTO_REWARD somente na entrega confirmada
CREATE OR REPLACE FUNCTION private.confirmar_doacao_ong(
    p_donation_id     UUID,
    p_confirmed_by    UUID,
    p_coins_reward    INT  DEFAULT 15,
    p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_donation      RECORD;
    v_req           RECORD;
    v_month_minted  INT := 0;
    v_cap           INT := 3000;
    v_coins_granted INT := 0;
    v_coin_idem     TEXT;
    v_coin_hash     CHAR(64);
    v_ledger_id     UUID;
BEGIN
    IF p_coins_reward IS NULL OR p_coins_reward < 0 THEN
        RAISE EXCEPTION '422 INVALID_COINS_REWARD';
    END IF;

    SELECT * INTO v_donation FROM public.ong_donations WHERE id = p_donation_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 DONATION_NOT_FOUND';
    END IF;

    IF v_donation.status = 'CANCELADA' THEN
        RAISE EXCEPTION '409 DONATION_CANCELLED';
    END IF;

    IF v_donation.status = 'ENTREGUE' THEN
        RETURN jsonb_build_object(
            'donation_id',      v_donation.id,
            'status',           'ENTREGUE',
            'already_entregue', TRUE,
            'coins_awarded',    0
        );
    END IF;

    UPDATE public.ong_donations
       SET status       = 'ENTREGUE',
           delivered_at = COALESCE(delivered_at, NOW()),
           confirmed_by = p_confirmed_by
     WHERE id = p_donation_id;

    -- Credita ECOPONTO_REWARD na entrega confirmada (idempotente e respeitando teto mensal)
    v_coin_idem := 'ong_donation:' || v_donation.id::text;
    IF p_coins_reward > 0 AND NOT EXISTS (SELECT 1 FROM public.coin_ledger WHERE idempotency_key = v_coin_idem) THEN
        SELECT COALESCE((value #>> '{}')::int, 3000)
          INTO v_cap
          FROM public.app_config
         WHERE key = 'coins_monthly_mint_cap';
        v_cap := COALESCE(v_cap, 3000);

        SELECT COALESCE(SUM(delta_available + delta_pending), 0)::int
          INTO v_month_minted
          FROM public.coin_ledger
         WHERE user_id = v_donation.donor_id
           AND (delta_available + delta_pending) > 0
           AND (entry_type IN ('SIGNUP_BONUS', 'SCANNER_REWARD', 'REVIEW_REWARD', 'ECOPONTO_REWARD') OR entry_type::text LIKE 'CAP%_REWARD')
           AND created_at >= date_trunc('month', NOW());

        v_coins_granted := LEAST(p_coins_reward, GREATEST(v_cap - v_month_minted, 0));

        IF v_coins_granted > 0 THEN
            v_coin_hash := encode(digest(v_coin_idem || ':' || v_coins_granted::text, 'sha256'), 'hex');

            INSERT INTO public.wallets (user_id) VALUES (v_donation.donor_id) ON CONFLICT (user_id) DO NOTHING;

            UPDATE public.wallets
               SET available_balance = available_balance + v_coins_granted,
                   last_activity_at  = NOW(),
                   updated_at        = NOW()
             WHERE user_id = v_donation.donor_id;

            INSERT INTO public.coin_ledger (
                user_id, entry_type, delta_available, reference_type, reference_id, idempotency_key, request_hash
            ) VALUES (
                v_donation.donor_id, 'ECOPONTO_REWARD', v_coins_granted,
                'ONG_DONATION', v_donation.id, v_coin_idem, v_coin_hash
            )
            RETURNING id INTO v_ledger_id;

            INSERT INTO public.coin_fifo_lots (
                ledger_id, user_id, initial_amount, remaining_amount, expires_at
            ) VALUES (
                v_ledger_id, v_donation.donor_id, v_coins_granted, v_coins_granted,
                NOW() + INTERVAL '365 days'
            );
        END IF;
    END IF;

    -- Atualiza progresso do pedido de ONG (se vinculado a request_id)
    IF v_donation.request_id IS NOT NULL THEN
        SELECT * INTO v_req FROM public.ong_requests WHERE id = v_donation.request_id FOR UPDATE;
        IF FOUND THEN
            UPDATE public.ong_requests
               SET received_quantity = received_quantity + v_donation.quantity,
                   status            = CASE
                                           WHEN (received_quantity + v_donation.quantity) >= goal_quantity THEN 'CONCLUIDO'
                                           ELSE status
                                       END,
                   updated_at        = NOW()
             WHERE id = v_req.id;
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'donation_id',      v_donation.id,
        'status',           'ENTREGUE',
        'already_entregue', FALSE,
        'coins_awarded',    v_coins_granted
    );
END;
$$;

REVOKE ALL ON FUNCTION private.confirmar_doacao_ong(UUID, UUID, INT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.confirmar_doacao_ong(UUID, UUID, INT, TEXT) TO service_role;

NOTIFY pgrst, 'reload schema';
