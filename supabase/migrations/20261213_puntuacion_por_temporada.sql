-- ==============================================================================
-- MIGRACIÓN: la puntuación vive por temporada
-- Fecha: 2026-12-13
--
-- Problema: `recalculate_costalero_score` calculaba bien la puntuación de una
-- temporada pero la escribía en `costaleros.puntuacion_total`, una sola columna
-- global. Y `reset_scores_on_season_change` ponía esa columna en cero cada vez
-- que se activaba una temporada, así que la puntuación de la temporada anterior
-- se destruía. Tras migrar a costaleros por temporada, todas las filas de
-- `costalero_temporada` quedaron con `puntuacion_total = 0`.
--
-- Reparto de puntuación (el que ya estaba definido, no se cambia):
--     presente    = 1.0
--     justificado = 0.5
--     justificada = 0.5
--     resto       = 0
--     suma por costalero y temporada sobre las asistencias a eventos de ESA
--     temporada.
--
-- Arreglo:
--   1. `recalculate_costalero_score` escribe en `costalero_temporada` de su
--      temporada. El trigger de `asistencias` la sigue llamando igual.
--   2. Se elimina `reset_scores_on_season_change`: con una fila por temporada ya
--      no hace falta poner nada en cero. Una temporada nueva arranca en 0 por
--      construcción (el clonado inserta 0) y la anterior conserva lo suyo.
--   3. Se recalcula el histórico completo desde las asistencias.
--
-- Idempotente.
-- ==============================================================================

BEGIN;

-- 1. El recálculo apunta a la pertenencia, no a la tabla global.
CREATE OR REPLACE FUNCTION public.recalculate_costalero_score(
    p_costalero_id uuid,
    p_temporada_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_score NUMERIC;
BEGIN
    SELECT COALESCE(SUM(
        CASE a.estado
            WHEN 'presente' THEN 1.0
            WHEN 'justificado' THEN 0.5
            WHEN 'justificada' THEN 0.5
            ELSE 0
        END
    ), 0)
    INTO v_score
    FROM public.asistencias a
    JOIN public.eventos e ON a.evento_id = e.id
    WHERE a.costalero_id = p_costalero_id
      AND e.temporada_id = p_temporada_id;

    UPDATE public.costalero_temporada
    SET puntuacion_total = v_score,
        updated_at = now()
    WHERE costalero_id = p_costalero_id
      AND temporada_id = p_temporada_id;
END;
$$;

-- 2. El reset destructivo ya no corresponde: cada temporada tiene su fila.
DROP TRIGGER IF EXISTS trg_reset_scores_on_season_change ON public.temporadas;
DROP FUNCTION IF EXISTS public.reset_scores_on_season_change();

-- 3. Recalcular el histórico desde las asistencias.
UPDATE public.costalero_temporada ct
SET puntuacion_total = COALESCE((
        SELECT SUM(
            CASE a.estado
                WHEN 'presente' THEN 1.0
                WHEN 'justificado' THEN 0.5
                WHEN 'justificada' THEN 0.5
                ELSE 0
            END
        )
        FROM public.asistencias a
        JOIN public.eventos e ON a.evento_id = e.id
        WHERE a.costalero_id = ct.costalero_id
          AND e.temporada_id = ct.temporada_id
    ), 0),
    updated_at = now()
-- El WHERE no es cosmético: la base rechaza un UPDATE sin filtro (SQLSTATE 21000).
WHERE ct.costalero_id IS NOT NULL;

COMMIT;
