-- =============================================================================
-- Migration 0010: Sync auth.users <-> public.users / profiles / wallets + RLS
-- =============================================================================
-- 1. Adiciona policy INSERT em public.users para sessoes autenticadas (auth.uid()).
-- 2. Cria funcoes SECURITY DEFINER e triggers em auth.users:
--    - on_auth_user_created: cria/atualiza public.users, public.profiles e public.wallets.
--    - on_auth_user_updated: sincroniza email e last_login_at (last_sign_in_at).
--    - on_auth_user_deleted: remove public.users em cascata (ou marca DELETED se
--      houver retencao/FK imutavel em coin_ledger ou escrow).
-- 3. Backfill idempotente de usuarios ja existentes em auth.users.
-- =============================================================================

-- 1. RLS INSERT em public.users
DROP POLICY IF EXISTS rls_users_insert_own ON public.users;
CREATE POLICY rls_users_insert_own
    ON public.users
    FOR INSERT TO authenticated
    WITH CHECK (id = auth.uid());

-- 2. Trigger functions (SECURITY DEFINER)
CREATE OR REPLACE FUNCTION private.handle_auth_user_created()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_display_name TEXT;
BEGIN
    v_display_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
        split_part(COALESCE(NEW.email, 'usuario@steely.local'), '@', 1)
    );

    INSERT INTO public.users (
        id,
        email,
        last_login_at,
        created_at,
        updated_at
    ) VALUES (
        NEW.id,
        COALESCE(NEW.email, NEW.id::text || '@steely.local'),
        NEW.last_sign_in_at,
        COALESCE(NEW.created_at, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        email         = EXCLUDED.email,
        last_login_at = COALESCE(EXCLUDED.last_login_at, public.users.last_login_at),
        updated_at    = NOW();

    INSERT INTO public.profiles (user_id, display_name)
    VALUES (NEW.id, left(v_display_name, 120))
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.wallets (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_auth_user_updated()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
    v_display_name TEXT;
BEGIN
    v_display_name := COALESCE(
        NULLIF(trim(NEW.raw_user_meta_data->>'full_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'display_name'), ''),
        NULLIF(trim(NEW.raw_user_meta_data->>'name'), ''),
        split_part(COALESCE(NEW.email, 'usuario@steely.local'), '@', 1)
    );

    INSERT INTO public.users (
        id,
        email,
        last_login_at,
        created_at,
        updated_at
    ) VALUES (
        NEW.id,
        COALESCE(NEW.email, NEW.id::text || '@steely.local'),
        NEW.last_sign_in_at,
        COALESCE(NEW.created_at, NOW()),
        NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
        email         = EXCLUDED.email,
        last_login_at = COALESCE(NEW.last_sign_in_at, public.users.last_login_at),
        updated_at    = NOW();

    INSERT INTO public.profiles (user_id, display_name)
    VALUES (NEW.id, left(v_display_name, 120))
    ON CONFLICT (user_id) DO NOTHING;

    INSERT INTO public.wallets (user_id)
    VALUES (NEW.id)
    ON CONFLICT (user_id) DO NOTHING;

    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION private.handle_auth_user_deleted()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
BEGIN
    BEGIN
        DELETE FROM public.users WHERE id = OLD.id;
    EXCEPTION
        WHEN foreign_key_violation OR raise_exception THEN
            UPDATE public.users
               SET status     = 'DELETED',
                   updated_at = NOW()
             WHERE id = OLD.id;
    END;
    RETURN OLD;
END;
$$;

-- 3. Triggers em auth.users
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION private.handle_auth_user_created();

DROP TRIGGER IF EXISTS on_auth_user_updated ON auth.users;
CREATE TRIGGER on_auth_user_updated
    AFTER UPDATE OF email, last_sign_in_at, raw_user_meta_data ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION private.handle_auth_user_updated();

DROP TRIGGER IF EXISTS on_auth_user_deleted ON auth.users;
CREATE TRIGGER on_auth_user_deleted
    AFTER DELETE ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION private.handle_auth_user_deleted();

-- 4. Backfill idempotente de usuarios ja existentes em auth.users
INSERT INTO public.users (id, email, last_login_at, created_at, updated_at)
SELECT
    au.id,
    COALESCE(au.email, au.id::text || '@steely.local'),
    au.last_sign_in_at,
    COALESCE(au.created_at, NOW()),
    NOW()
FROM auth.users au
WHERE NOT EXISTS (
    SELECT 1 FROM public.users pu WHERE pu.email = COALESCE(au.email, au.id::text || '@steely.local') AND pu.id <> au.id
)
ON CONFLICT (id) DO UPDATE SET
    last_login_at = COALESCE(EXCLUDED.last_login_at, public.users.last_login_at),
    updated_at    = NOW();

INSERT INTO public.profiles (user_id, display_name)
SELECT
    pu.id,
    left(
        COALESCE(
            NULLIF(trim(au.raw_user_meta_data->>'full_name'), ''),
            NULLIF(trim(au.raw_user_meta_data->>'display_name'), ''),
            NULLIF(trim(au.raw_user_meta_data->>'name'), ''),
            split_part(pu.email, '@', 1)
        ),
        120
    )
FROM public.users pu
LEFT JOIN auth.users au ON au.id = pu.id
ON CONFLICT (user_id) DO NOTHING;

INSERT INTO public.wallets (user_id)
SELECT pu.id
FROM public.users pu
ON CONFLICT (user_id) DO NOTHING;
