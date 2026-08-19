-- ==============================================================================
-- MIGRACIÓN: Trigger auto-link auth.users → cargos / costaleros por email
-- Fecha: 2026-08-19
-- Descripción: Cuando se crea un nuevo usuario en auth.users (registro en
--              /registro), este trigger busca por email en `cargos` y
--              `costaleros` y setea `user_id` automáticamente.
--
--              Sin este trigger, el alta de un cargo deja user_id=NULL y el
--              usuario, al loguearse, no se reconoce como staff — useUserRole
--              no encuentra match por user_id y cae al default 'costalero',
--              dándole permisos incorrectos (sin acceso a Gestión).
--
-- Pre-requisito: 20260819_create_cargos_table.sql y
--                20260819_backfill_and_split_costaleros.sql ejecutadas.
-- Idempotente: sí (CREATE OR REPLACE FUNCTION + DROP TRIGGER IF EXISTS).
--
-- SECURITY: la función usa SECURITY DEFINER para correr con privilegios del
--           owner de la tabla. Esto es necesario porque el usuario recién
--           registrado todavía no tiene rol asignado y la RLS de update
--           sobre cargos/costaleros sólo permite self-update cuando
--           auth.uid() = user_id (lo cual es false cuando user_id es NULL).
--           El trigger bypasea RLS únicamente para esta operación específica
--           de auto-vinculación.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.auto_link_user_to_records()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Sólo actuar si el usuario tiene email
  IF NEW.email IS NOT NULL THEN
    -- Vincular a cargos si hay match por email y el cargo aún no tiene user_id
    UPDATE public.cargos
    SET user_id = NEW.id
    WHERE LOWER(email) = LOWER(NEW.email)
      AND user_id IS NULL;

    -- Vincular a costaleros si hay match por email y aún no tiene user_id
    UPDATE public.costaleros
    SET user_id = NEW.id
    WHERE LOWER(email) = LOWER(NEW.email)
      AND user_id IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_link_user ON auth.users;

CREATE TRIGGER trg_auto_link_user
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.auto_link_user_to_records();

COMMENT ON FUNCTION public.auto_link_user_to_records() IS
  'Auto-vincula un auth.users recién creado al registro correspondiente en cargos o costaleros por match de email. SECURITY DEFINER bypasea RLS para que el usuario pueda ser vinculado sin tener rol previo.';
