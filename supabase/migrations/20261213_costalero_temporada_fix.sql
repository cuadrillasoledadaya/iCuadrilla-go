-- ==============================================================================
-- MIGRACIÓN: correcciones de la fase 1 de costalero_temporada
-- Fecha: 2026-12-13
--
-- Tres correcciones detectadas al verificar contra datos reales:
--
--   1. `altura` se creó como integer, pero la UI edita con step 0.01 y hay tres
--      costaleros con altura decimal. El backfill casteó numérico a integer y los
--      REDONDEÓ: Fernando 1.65 -> 2, Carlos 1.62 -> 2, Francisco Jose 1.63 -> 2.
--      Se pasa la columna a numeric(5,2) y se resincroniza desde `costaleros`,
--      que todavía conserva el valor correcto.
--
--   2. La policy de escritura quedó en `get_user_role() = 'superadmin'`, pero
--      `get_user_role()` solo devuelve 'superadmin' por el email del JWT: no
--      reconoce a capataz ni auxiliar, que viven en `cargos`. Antes de la fase 1
--      esos roles podían editar costaleros (policy `costaleros_update`), así que
--      la nueva tabla les habría roto el flujo. Se replica el criterio anterior
--      consultando `cargos` directamente, sin tocar `get_user_role()`.
--
--   3. Sin cambios de datos: las 44 alturas NULL siguen NULL (en la tabla vieja
--      también lo estaban).
--
-- Idempotente.
-- ==============================================================================

BEGIN;

-- 1. Altura con decimales y resincronización desde la tabla vieja.
ALTER TABLE public.costalero_temporada
    ALTER COLUMN altura TYPE numeric(5,2) USING altura::numeric;

UPDATE public.costalero_temporada ct
SET altura = c.altura
FROM public.costaleros c
WHERE ct.costalero_id = c.id
  AND c.altura IS NOT NULL
  AND ct.altura IS DISTINCT FROM c.altura;

-- 2. Escritura: superadmin por email, o staff real de `cargos`.
DROP POLICY IF EXISTS "costalero_temporada_write" ON public.costalero_temporada;
CREATE POLICY "costalero_temporada_write" ON public.costalero_temporada
    FOR ALL
    TO authenticated
    USING (
        public.get_user_role() = 'superadmin'
        OR EXISTS (
            SELECT 1 FROM public.cargos ca
            WHERE ca.user_id = auth.uid()
              AND ca.cargo IN ('superadmin', 'capataz', 'auxiliar')
        )
    )
    WITH CHECK (
        public.get_user_role() = 'superadmin'
        OR EXISTS (
            SELECT 1 FROM public.cargos ca
            WHERE ca.user_id = auth.uid()
              AND ca.cargo IN ('superadmin', 'capataz', 'auxiliar')
        )
    );

COMMIT;
