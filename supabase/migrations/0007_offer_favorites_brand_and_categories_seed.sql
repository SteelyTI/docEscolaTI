-- =============================================================================
-- Steely Platform - Migration 0007
-- Complemento de Integracao Backend (EDTS-373 / EDTS-376):
--   - Coluna opcional 'brand' em public.offers (anuncios manuais sem model_id)
--   - Tabela public.offer_favorites com RLS para favoritos por usuario
--   - Seed idempotente das 10 categorias em public.hardware_categories
-- Target Engine: PostgreSQL 15+ / Supabase (steely-core)
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Coluna 'brand' em public.offers
-- -----------------------------------------------------------------------------
ALTER TABLE public.offers
    ADD COLUMN IF NOT EXISTS brand VARCHAR(80);

CREATE INDEX IF NOT EXISTS idx_offers_brand
    ON public.offers(brand)
    WHERE brand IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Tabela public.offer_favorites + RLS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.offer_favorites (
    offer_id UUID NOT NULL REFERENCES public.offers(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (offer_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_offer_favorites_user
    ON public.offer_favorites(user_id, created_at DESC);

ALTER TABLE public.offer_favorites ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS rls_offer_favorites_select_own ON public.offer_favorites;
DROP POLICY IF EXISTS rls_offer_favorites_insert_own ON public.offer_favorites;
DROP POLICY IF EXISTS rls_offer_favorites_delete_own ON public.offer_favorites;

CREATE POLICY rls_offer_favorites_select_own ON public.offer_favorites
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY rls_offer_favorites_insert_own ON public.offer_favorites
    FOR INSERT TO authenticated
    WITH CHECK (user_id = auth.uid());

CREATE POLICY rls_offer_favorites_delete_own ON public.offer_favorites
    FOR DELETE TO authenticated
    USING (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- 3. Seed Inicial de Categorias em public.hardware_categories
-- -----------------------------------------------------------------------------
INSERT INTO public.hardware_categories (slug, name, is_active)
VALUES
    ('gpu', 'Placas de Vídeo (GPU)', TRUE),
    ('cpu', 'Processadores (CPU)', TRUE),
    ('motherboard', 'Placas-Mãe', TRUE),
    ('ram', 'Memórias RAM', TRUE),
    ('psu', 'Fontes de Alimentação (PSU)', TRUE),
    ('cpu_cooler', 'Coolers e Water Coolers', TRUE),
    ('case_fan', 'Ventoinhas (Fans)', TRUE),
    ('case_chassis', 'Gabinetes', TRUE),
    ('storage', 'Armazenamento (SSD / NVMe / HDD)', TRUE),
    ('other', 'Outros Componentes e Periféricos', TRUE)
ON CONFLICT (slug) DO UPDATE SET
    name = EXCLUDED.name,
    is_active = EXCLUDED.is_active;
