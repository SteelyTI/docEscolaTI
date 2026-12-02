-- =============================================================================
-- Migration 0023: Metadados de Oferta & Limpeza Periodica de Fotos Orfas
-- =============================================================================
-- 1. public.offers: adiciona delivery_method, field_origin e used_scanner
--    (com GRANT SELECT para anon/authenticated).
-- 2. private.sweep_orphan_offer_media(p_older_than_hours DEFAULT 24): remove
--    registros de public.offer_media com offer_id IS NULL apos 24h e enfileira
--    evento CLEANUP_ORPHAN_MEDIA em private.outbox_events para expurgo do Storage.
-- 3. Agenda job diario no pg_cron ('steely_sweep_orphan_offer_media').
-- =============================================================================

-- 1. Novas colunas em public.offers
ALTER TABLE public.offers
    ADD COLUMN IF NOT EXISTS delivery_method VARCHAR(30) NOT NULL DEFAULT 'PONTO_SEGURO',
    ADD COLUMN IF NOT EXISTS field_origin    JSONB       NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS used_scanner    BOOLEAN     NOT NULL DEFAULT FALSE;

GRANT SELECT (delivery_method, field_origin, used_scanner)
    ON public.offers
    TO anon, authenticated;

-- 2. Funcao de limpeza de fotos orfas em public.offer_media
CREATE OR REPLACE FUNCTION private.sweep_orphan_offer_media(
    p_older_than_hours INT DEFAULT 24
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_paths   TEXT[];
    v_deleted INT := 0;
BEGIN
    IF p_older_than_hours IS NULL OR p_older_than_hours < 1 THEN
        RAISE EXCEPTION 'p_older_than_hours must be >= 1';
    END IF;

    WITH removed AS (
        DELETE FROM public.offer_media
         WHERE offer_id IS NULL
           AND created_at < NOW() - make_interval(hours => p_older_than_hours)
        RETURNING storage_path
    )
    SELECT COALESCE(array_agg(storage_path), ARRAY[]::TEXT[]), count(*)::int
      INTO v_paths, v_deleted
      FROM removed;

    IF v_deleted > 0 THEN
        INSERT INTO private.outbox_events (
            event_type,
            target_webhook,
            payload,
            idempotency_key
        ) VALUES (
            'CLEANUP_ORPHAN_MEDIA',
            '/api/v1/internal/jobs/cleanup-orphan-media',
            jsonb_build_object('storage_paths', to_jsonb(v_paths), 'deleted_count', v_deleted),
            'cleanup_orphan_media:' || to_char(NOW(), 'YYYYMMDDHH24MI') || ':' || gen_random_uuid()::text
        );
    END IF;

    RETURN v_deleted;
END;
$$;

REVOKE ALL ON FUNCTION private.sweep_orphan_offer_media(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.sweep_orphan_offer_media(INT) TO service_role;

-- 3. Agendamento diario no pg_cron (04:00 UTC)
DO $$
DECLARE
    v_job_id BIGINT;
BEGIN
    IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'cron') THEN
        SELECT jobid INTO v_job_id
          FROM cron.job
         WHERE jobname = 'steely_sweep_orphan_offer_media';

        IF v_job_id IS NOT NULL THEN
            PERFORM cron.unschedule(v_job_id);
        END IF;

        PERFORM cron.schedule(
            'steely_sweep_orphan_offer_media',
            '0 4 * * *',
            'SELECT private.sweep_orphan_offer_media(24);'
        );
    END IF;
END
$$;

NOTIFY pgrst, 'reload schema';
