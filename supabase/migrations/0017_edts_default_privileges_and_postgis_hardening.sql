-- =============================================================================
-- Migration 0017: Default Privileges & PostGIS Hardening (ADR-09)
-- =============================================================================
-- 1. Impede que futuras tabelas criadas no schema public recebam privilegios
--    padrao de escrita/DDL para anon e authenticated.
-- 2. Revoga escrita nas tabelas/views de sistema do PostGIS (spatial_ref_sys,
--    geography_columns, geometry_columns) quando permitido pelo owner.
-- =============================================================================

-- 1. Default privileges para o role atual (executor das migrations)
ALTER DEFAULT PRIVILEGES IN SCHEMA public
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES
    FROM anon, authenticated;

-- Garante tambem para roles administrativos comuns no Supabase (postgres / supabase_admin)
DO $$
DECLARE
    v_role TEXT;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['postgres', 'supabase_admin'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
            BEGIN
                EXECUTE format(
                    'ALTER DEFAULT PRIVILEGES FOR ROLE %I IN SCHEMA public ' ||
                    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated',
                    v_role
                );
            EXCEPTION WHEN insufficient_privilege THEN
                RAISE NOTICE 'Skipping ALTER DEFAULT PRIVILEGES FOR ROLE % (insufficient_privilege)', v_role;
            END;
        END IF;
    END LOOP;
END
$$;

-- 2. Revogacao segura de escrita nas relacoes do PostGIS em public
DO $$
DECLARE
    v_rel TEXT;
BEGIN
    FOREACH v_rel IN ARRAY ARRAY['spatial_ref_sys', 'geography_columns', 'geometry_columns'] LOOP
        IF EXISTS (
            SELECT 1 FROM pg_class c
            JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relname = v_rel
        ) THEN
            BEGIN
                EXECUTE format(
                    'REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.%I FROM anon, authenticated',
                    v_rel
                );
            EXCEPTION WHEN insufficient_privilege THEN
                RAISE NOTICE 'Skipping REVOKE on public.% (insufficient_privilege)', v_rel;
            END;
        END IF;
    END LOOP;
END
$$;

NOTIFY pgrst, 'reload schema';
