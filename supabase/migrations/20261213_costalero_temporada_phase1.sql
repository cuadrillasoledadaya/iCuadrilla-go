-- ==============================================================================
-- MIGRACIÓN (FASE 1 de 2): costaleros por temporada
-- Fecha: 2026-12-13
--
-- Problema: `costaleros` es una tabla global. `trabajadera`, `puesto`,
-- `puesto_secundario`, `suplemento`, `altura`, `ano_ingreso`, `estado`, `rol` y
-- `puntuacion_total` son un único valor por persona, así que cambiar cualquiera
-- reescribe el pasado y la puntuación de la temporada anterior se destruye
-- (por eso existía el trigger que la ponía en cero al activar una temporada).
--
-- Solución: separar IDENTIDAD de PERTENENCIA.
--   costaleros           -> quién es (nombre, email, teléfono, user_id único)
--   costalero_temporada  -> qué es en una temporada (trabajadera, puesto, rol,
--                           estado, puntuación, etc.)
--
-- Esta fase es ADITIVA: crea la tabla nueva y la rellena, y NO toca ninguna
-- columna de `costaleros`. La app sigue funcionando igual. La fase 2 eliminará
-- las columnas viejas cuando todo el código lea de la tabla nueva.
--
-- Idempotente: se puede correr dos veces sin duplicar filas.
-- ==============================================================================

BEGIN;

-- 1. Tabla de pertenencia -------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.costalero_temporada (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    costalero_id uuid NOT NULL REFERENCES public.costaleros(id) ON DELETE CASCADE,
    temporada_id uuid NOT NULL REFERENCES public.temporadas(id) ON DELETE CASCADE,
    trabajadera integer,
    puesto text,
    puesto_secundario text,
    suplemento numeric,
    altura integer,
    ano_ingreso integer,
    estado text NOT NULL DEFAULT 'activo',
    rol text NOT NULL DEFAULT 'costalero',
    puntuacion_total numeric NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT costalero_temporada_unica UNIQUE (costalero_id, temporada_id)
);

CREATE INDEX IF NOT EXISTS idx_costalero_temporada_temporada
    ON public.costalero_temporada (temporada_id);
CREATE INDEX IF NOT EXISTS idx_costalero_temporada_costalero
    ON public.costalero_temporada (costalero_id);

-- 2. Backfill: temporada ACTIVA ------------------------------------------------
-- Los que hoy están activos pertenecen a la temporada activa.
INSERT INTO public.costalero_temporada (
    costalero_id, temporada_id, trabajadera, puesto, puesto_secundario,
    suplemento, altura, ano_ingreso, estado, rol, puntuacion_total
)
SELECT c.id, t.id, c.trabajadera, c.puesto, c.puesto_secundario,
       c.suplemento, c.altura, c.ano_ingreso, 'activo', 'costalero', 0
FROM public.costaleros c
CROSS JOIN LATERAL (SELECT id FROM public.temporadas WHERE activa = true ORDER BY created_at DESC LIMIT 1) t
WHERE c.estado = 'activo'
ON CONFLICT (costalero_id, temporada_id) DO NOTHING;

-- 3. Backfill: temporadas anteriores -----------------------------------------
-- La pertenencia histórica se reconstruye desde la asistencia real: quien tenga
-- asistencias en eventos de esa temporada, pertenecía a esa temporada. Se usa la
-- asignación actual como aproximación de trabajadera/puesto, porque el histórico
-- granular no existe en ningún lado. La temporada ACTIVA queda excluida: su
-- censo es exactamente el de los costaleros en estado 'activo'.
INSERT INTO public.costalero_temporada (
    costalero_id, temporada_id, trabajadera, puesto, puesto_secundario,
    suplemento, altura, ano_ingreso, estado, rol, puntuacion_total
)
SELECT DISTINCT c.id, e.temporada_id, c.trabajadera, c.puesto, c.puesto_secundario,
       c.suplemento, c.altura, c.ano_ingreso, 'activo', 'costalero', 0
FROM public.costaleros c
JOIN public.asistencias a ON a.costalero_id = c.id
JOIN public.eventos e ON e.id = a.evento_id
WHERE e.temporada_id IS NOT NULL
  -- Sin este filtro se colaban los que hoy están en baja pero asistieron a
  -- eventos de la temporada en curso, inflando el censo activo.
  AND e.temporada_id IS DISTINCT FROM (
      SELECT id FROM public.temporadas WHERE activa = true ORDER BY created_at DESC LIMIT 1
  )
ON CONFLICT (costalero_id, temporada_id) DO NOTHING;

-- 4. Backfill: bajas en la temporada anterior ---------------------------------
-- Los que hoy están en baja no tienen asistencias recientes; se los ubica en la
-- temporada NO activa más reciente, marcados como baja.
INSERT INTO public.costalero_temporada (
    costalero_id, temporada_id, trabajadera, puesto, puesto_secundario,
    suplemento, altura, ano_ingreso, estado, rol, puntuacion_total
)
SELECT c.id, t.id, c.trabajadera, c.puesto, c.puesto_secundario,
       c.suplemento, c.altura, c.ano_ingreso, 'baja', 'costalero', 0
FROM public.costaleros c
CROSS JOIN LATERAL (
    SELECT id FROM public.temporadas
    WHERE activa = false ORDER BY created_at DESC LIMIT 1
) t
WHERE c.estado = 'baja'
ON CONFLICT (costalero_id, temporada_id) DO NOTHING;

-- 5. RLS ----------------------------------------------------------------------
ALTER TABLE public.costalero_temporada ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "costalero_temporada_select" ON public.costalero_temporada;
CREATE POLICY "costalero_temporada_select" ON public.costalero_temporada
    FOR SELECT TO authenticated USING (true);

-- Escritura: superadmin. `get_user_role()` hoy sólo devuelve 'superadmin' por el
-- email del JWT; no reconoce capataz/auxiliar de la tabla `cargos` (deuda previa
-- y separada, documentada en odd/tasks/costaleros-por-temporada.md).
DROP POLICY IF EXISTS "costalero_temporada_write" ON public.costalero_temporada;
CREATE POLICY "costalero_temporada_write" ON public.costalero_temporada
    FOR ALL TO authenticated
    USING (public.get_user_role() = 'superadmin')
    WITH CHECK (public.get_user_role() = 'superadmin');

COMMIT;
