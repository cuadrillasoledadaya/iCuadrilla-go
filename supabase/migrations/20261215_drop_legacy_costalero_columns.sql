-- ==============================================================================
-- MIGRACIÓN (FASE 2): eliminar de `costaleros` las columnas por temporada
-- Fecha: 2026-12-15
--
-- Cierre de la migración a costaleros por temporada. `costaleros` queda como
-- identidad (id, user_id, nombre, apellidos, apodo, email, telefono, qr_code)
-- y todo lo que varía por temporada vive en `costalero_temporada`.
--
-- IRREVERSIBLE sin restaurar un respaldo. Antes de correr esto:
--   * el código desplegado ya no lee ni escribe estas columnas (v1.7.4);
--   * existe un respaldo de las tablas (415 filas).
--
-- Dependencias verificadas antes del DROP:
--   * `get_user_role()` leía `costaleros.rol` → se redefine acá abajo SIN esa
--     columna, conservando la prioridad de `cargos` y el bypass de
--     `app_settings.master_email`. Sin esto, todas las policies de RLS que
--     llaman a esa función fallarían en tiempo de ejecución.
--   * El trigger `trg_protect_roles` y la función
--     `prevent_role_change_non_superadmin` ya fueron eliminados por
--     20260819_backfill_and_split_costaleros.sql.
--   * El CHECK `costaleros_rol_check` depende de la columna: se va con ella.
--   * `recalculate_costalero_score` y `update_costalero_score_on_asistencia`
--     ya escriben en `costalero_temporada` (20261213_puntuacion_por_temporada).
--   * El trigger de auto-link solo toca `user_id`.
--------------------------------------------------------------
-- ==============================================================================

BEGIN;

-- 1. Rehacer get_user_role() sin `costaleros.rol`.
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE
      WHEN auth.jwt() ->> 'email' = (
        SELECT value FROM public.app_settings WHERE key = 'master_email'
      ) THEN 'superadmin'
      ELSE COALESCE(
        (SELECT cargo FROM public.cargos WHERE user_id = auth.uid()),
        'costalero'
      )
    END;
$$;

-- 2. Eliminar las columnas por temporada de la tabla global.
ALTER TABLE public.costaleros
    DROP COLUMN IF EXISTS trabajadera,
    DROP COLUMN IF EXISTS puesto,
    DROP COLUMN IF EXISTS puesto_secundario,
    DROP COLUMN IF EXISTS suplemento,
    DROP COLUMN IF EXISTS altura,
    DROP COLUMN IF EXISTS ano_ingreso,
    DROP COLUMN IF EXISTS estado,
    DROP COLUMN IF EXISTS rol,
    DROP COLUMN IF EXISTS puntuacion_total;

COMMIT;

-- ==============================================================================
-- Verificación sugerida después de correr (no modifica nada):
--
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'costaleros' ORDER BY ordinal_position;
--
-- Deben quedar solo identidad: id, user_id, nombre, apellidos, apodo, email,
-- telefono, qr_code y created_at.
-- ==============================================================================
