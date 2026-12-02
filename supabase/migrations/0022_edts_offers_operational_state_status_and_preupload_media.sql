-- =============================================================================
-- Migration 0022: operational_state, novos offer_status & Pre-upload de Fotos
-- =============================================================================
-- 1. public.offer_status: adiciona CANCELADA, EM_TRIAGEM e EXPIRADA.
-- 2. public.offers: adiciona operational_state (5 estados oficiais do app) +
--    GRANT SELECT para anon/authenticated + backfill das ofertas existentes.
-- 3. public.offer_media: permite offer_id NULL para pre-upload via POST /media,
--    adiciona uploaded_by e is_defect_photo.
-- =============================================================================

-- 1. Novos valores no enum public.offer_status (nivel superior)
ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'CANCELADA';
ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'EM_TRIAGEM';
ALTER TYPE public.offer_status ADD VALUE IF NOT EXISTS 'EXPIRADA';

-- 2. Enum e coluna public.operational_state em public.offers
DO $$ BEGIN
    CREATE TYPE public.operational_state AS ENUM (
        'FUNCIONA',
        'FUNCIONA_COM_DEFEITO',
        'NAO_FUNCIONA_DESCONHECIDO',
        'NAO_FUNCIONA_CONHECIDO',
        'FUNCIONA_EM_PARTES'
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TABLE public.offers
    ADD COLUMN IF NOT EXISTS operational_state public.operational_state;

GRANT SELECT (operational_state) ON public.offers TO anon, authenticated;

UPDATE public.offers
   SET operational_state = CASE
       WHEN condition = 'DEFEITO_SUCATA' THEN 'NAO_FUNCIONA_CONHECIDO'::public.operational_state
       ELSE 'FUNCIONA'::public.operational_state
   END
 WHERE operational_state IS NULL;

-- 3. Pre-upload de fotos em public.offer_media (POST /media antes do POST /offers)
ALTER TABLE public.offer_media
    ALTER COLUMN offer_id DROP NOT NULL;

ALTER TABLE public.offer_media
    ADD COLUMN IF NOT EXISTS uploaded_by     UUID REFERENCES public.users(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS is_defect_photo BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_offer_media_unattached
    ON public.offer_media (uploaded_by, created_at DESC)
    WHERE offer_id IS NULL;

DROP POLICY IF EXISTS rls_offer_media_select ON public.offer_media;
CREATE POLICY rls_offer_media_select
    ON public.offer_media
    FOR SELECT TO anon, authenticated
    USING (
        (offer_id IS NULL AND uploaded_by = auth.uid())
        OR EXISTS (
            SELECT 1 FROM public.offers o
             WHERE o.id = offer_media.offer_id
               AND (o.status = 'ATIVA'::public.offer_status OR o.seller_id = auth.uid())
        )
    );

NOTIFY pgrst, 'reload schema';
