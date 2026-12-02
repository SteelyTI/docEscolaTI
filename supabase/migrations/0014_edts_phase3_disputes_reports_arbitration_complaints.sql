-- =============================================================================
-- Migration 0014: Fase 3 — Disputas, Laudos Tecnicos, Arbitragem N2 & Denuncias
-- =============================================================================
-- Decisao 3: Suporta 2o nivel de arbitragem (UNIQUE (dispute_id, escalation_level)),
--            parametro p_escalation_level e validacao de concordancia do 2o
--            moderador em private.register_arbitration_approval.
-- =============================================================================

-- 1. Enums de disputa e denuncias (idempotentes)
DO $$ BEGIN
    CREATE TYPE escrow.dispute_type AS ENUM ('DEVOLUCAO', 'RECLAMACAO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.complaint_reason AS ENUM (
        'ANUNCIO_FALSO', 'GOLPE', 'CONDUTA_INADEQUADA', 'SPAM', 'OUTRO'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    CREATE TYPE public.complaint_status AS ENUM ('ABERTA', 'EM_ANALISE', 'PROCEDENTE', 'IMPROCEDENTE');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. Colunas extras em escrow.disputes e tabela escrow.dispute_events
ALTER TABLE escrow.disputes
    ADD COLUMN IF NOT EXISTS dispute_type                escrow.dispute_type NOT NULL DEFAULT 'DEVOLUCAO',
    ADD COLUMN IF NOT EXISTS response_deadline           TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS escalation_level            SMALLINT NOT NULL DEFAULT 1 CHECK (escalation_level IN (1, 2)),
    ADD COLUMN IF NOT EXISTS escalation_request_deadline TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS escrow.dispute_events (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispute_id UUID NOT NULL REFERENCES escrow.disputes(id) ON DELETE CASCADE,
    code       VARCHAR(60) NOT NULL,
    label      TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dispute_events_dispute ON escrow.dispute_events (dispute_id, created_at ASC);

ALTER TABLE escrow.dispute_events ENABLE ROW LEVEL SECURITY;

-- 3. Tabela escrow.technical_reports (laudos tecnicos)
CREATE TABLE IF NOT EXISTS escrow.technical_reports (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dispute_id             UUID NOT NULL REFERENCES escrow.disputes(id) ON DELETE CASCADE,
    submitted_by           UUID NOT NULL REFERENCES public.users(id),
    relato                 TEXT NOT NULL,
    video_path             TEXT,
    serial_number_informed VARCHAR(120),
    serial_number_matches  BOOLEAN,
    photo_paths            TEXT[] NOT NULL DEFAULT '{}',
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_technical_reports_dispute ON escrow.technical_reports (dispute_id, created_at DESC);

ALTER TABLE escrow.technical_reports ENABLE ROW LEVEL SECURITY;

-- 4. Decisao 3: escrow.arbitration_decisions por nivel (dispute_id, escalation_level) + finalized_at
ALTER TABLE escrow.arbitration_decisions
    ADD COLUMN IF NOT EXISTS finalized_at TIMESTAMPTZ;

ALTER TABLE escrow.arbitration_decisions
    DROP CONSTRAINT IF EXISTS arbitration_decisions_dispute_id_key;

DO $$ BEGIN
    ALTER TABLE escrow.arbitration_decisions
        ADD CONSTRAINT uq_arbitration_dispute_level UNIQUE (dispute_id, escalation_level);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Atualiza private.register_arbitration_approval com p_escalation_level e validacao de concordancia
DROP FUNCTION IF EXISTS private.register_arbitration_approval(UUID, UUID, VARCHAR, TEXT, JSONB, BOOLEAN);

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
    v_decision      RECORD;
    v_decision_type VARCHAR(20);
    v_needs_dual    BOOLEAN;
BEGIN
    IF p_escalation_level NOT IN (1, 2) THEN
        RAISE EXCEPTION '422 INVALID_ESCALATION_LEVEL: must be 1 or 2';
    END IF;

    SELECT * INTO v_dispute FROM escrow.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION '404 DISPUTE_NOT_FOUND';
    END IF;

    SELECT * INTO v_order FROM escrow.orders WHERE id = v_dispute.order_id;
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

    -- Finalize dispute & execute escrow effect + SHA-256 audit log
    UPDATE escrow.disputes
       SET status           = CASE WHEN v_decision.outcome = 'REFUND_BUYER' THEN 'RESOLVIDA_COMPRADOR'::escrow.dispute_status ELSE 'RESOLVIDA_VENDEDOR'::escrow.dispute_status END,
           escalation_level = p_escalation_level,
           moderator_1_id   = v_decision.moderator_1_id,
           moderator_2_id   = v_decision.moderator_2_id,
           resolution_notes = p_reason,
           resolved_at      = NOW(),
           updated_at       = NOW()
     WHERE id = p_dispute_id;

    IF v_decision.outcome = 'REFUND_BUYER' THEN
        IF v_decision.decision_type = 'REVELIA' THEN
            UPDATE escrow.escrow_accounts
               SET status                 = 'ESTORNADO',
                   custody_release_status = 'ESTORNADO_GATEWAY',
                   finalized_at           = NOW(),
                   final_type             = 'ESTORNO',
                   updated_at             = NOW()
             WHERE id = v_dispute.escrow_account_id;

            UPDATE escrow.orders SET status = 'REFUNDED', updated_at = NOW() WHERE id = v_order.id;
        ELSE
            PERFORM private.estornar_escrow(v_order.id, p_dispute_id);
        END IF;
    ELSE
        PERFORM private.release_escrow(v_order.id, 'LIBERACAO_ANTECIPADA');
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

-- 5. Tabela public.complaints (denuncias)
CREATE TABLE IF NOT EXISTS public.complaints (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id      UUID NOT NULL REFERENCES public.users(id),
    reported_user_id UUID NOT NULL REFERENCES public.users(id),
    reason           public.complaint_reason NOT NULL,
    description      TEXT NOT NULL,
    evidence_paths   TEXT[] NOT NULL DEFAULT '{}',
    order_id         UUID REFERENCES escrow.orders(id) ON DELETE SET NULL,
    status           public.complaint_status NOT NULL DEFAULT 'ABERTA',
    moderator_id     UUID REFERENCES public.users(id),
    resolution_notes TEXT,
    resolved_at      TIMESTAMPTZ,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_complaint_distinct_users CHECK (reporter_id <> reported_user_id)
);

CREATE INDEX IF NOT EXISTS idx_complaints_reporter ON public.complaints (reporter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_complaints_reported ON public.complaints (reported_user_id, status);

ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_complaints_reporter_own ON public.complaints;
CREATE POLICY rls_complaints_reporter_own
    ON public.complaints
    FOR ALL TO authenticated
    USING (reporter_id = auth.uid())
    WITH CHECK (reporter_id = auth.uid());

-- 6. Colunas extras em public.user_sanctions
ALTER TABLE public.user_sanctions
    ADD COLUMN IF NOT EXISTS moderator_2_id         UUID REFERENCES public.users(id),
    ADD COLUMN IF NOT EXISTS complaint_id           UUID REFERENCES public.complaints(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS dispute_id             UUID REFERENCES escrow.disputes(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS requires_dual_approval BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS finalized              BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS revoked                BOOLEAN NOT NULL DEFAULT FALSE;
