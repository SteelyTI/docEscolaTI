-- =============================================================================
-- Migration 0009: Alinhamento Storage (ADR-11) & Supabase Realtime (EDTS-415)
-- =============================================================================
-- 1. ADR-11: Torna o bucket 'offers-media' publico para leitura no catalogo
--    (mantendo escrita/delecao restritas a usuarios autenticados no proprio
--    prefixo auth.uid() ou via FastAPI service_role).
-- 2. ADR-11: Cria o 4o bucket obrigatorio 'kyc-institutional-docs' (privado,
--    sem leitura anonima; acesso exclusivo via Signed URL de 5 min).
-- 3. EDTS-415 / ADR-15: Adiciona public.auctions, public.bids e
--    public.chat_messages a publicacao supabase_realtime de forma idempotente.
-- =============================================================================

-- 1. ADR-11: offers-media publico para leitura
UPDATE storage.buckets
   SET public = TRUE
 WHERE id = 'offers-media';

DROP POLICY IF EXISTS rls_storage_offers_media_select ON storage.objects;
CREATE POLICY rls_storage_offers_media_select ON storage.objects
    FOR SELECT TO anon, authenticated
    USING (bucket_id = 'offers-media');

-- 2. ADR-11: 4o bucket estritamente privado (kyc-institutional-docs)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'kyc-institutional-docs',
    'kyc-institutional-docs',
    FALSE,
    10485760, -- 10 MB
    ARRAY['application/pdf', 'image/webp', 'image/jpeg', 'image/png']
)
ON CONFLICT (id) DO UPDATE SET
    public             = EXCLUDED.public,
    file_size_limit    = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 3. EDTS-415 / ADR-15: Habilita Supabase Realtime nas tabelas de leilao e chat
DO $$
DECLARE
    v_table TEXT;
    v_tables TEXT[] := ARRAY['auctions', 'bids', 'chat_messages'];
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        FOREACH v_table IN ARRAY v_tables LOOP
            IF NOT EXISTS (
                SELECT 1
                  FROM pg_publication_tables
                 WHERE pubname = 'supabase_realtime'
                   AND schemaname = 'public'
                   AND tablename = v_table
            ) THEN
                EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
            END IF;
        END LOOP;
    END IF;
END
$$;
