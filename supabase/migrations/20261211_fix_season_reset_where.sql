-- ==============================================================================
-- MIGRACIÓN: reset de puntuaciones con WHERE (v2)
-- Fecha: 2026-12-11
-- Reemplaza a: 20261210_fix_season_activation.sql (esa migración quedó incompleta)
--
-- Diagnóstico definitivo, reproducido con service role (o sea, sin RLS):
--
--   GET   /temporadas?id=eq.<id>                    -> 200
--   PATCH /temporadas?id=eq.<id>  {nombre: '2025'}  -> 200
--   PATCH /temporadas?id=eq.<id>  {activa: true}    -> 400
--     {"code":"21000","message":"UPDATE requires a WHERE clause"}
--
--   El filtro del cliente llega bien; lo único que cambia al activar es que se
--   dispara `trg_reset_scores_on_season_change`, cuyo cuerpo ejecuta
--   `UPDATE public.costaleros SET puntuacion_total = 0` SIN cláusula WHERE.
--   La base rechaza ese statement con SQLSTATE 21000 y el trigger arrastra
--   consigo todo el UPDATE de `temporadas`: la temporada nunca se activa.
--
--   Efecto observable: el primer update de la pantalla (`activa: false` sobre
--   todas) sí se aplica y el segundo (`activa: true`) se revierte, así que cada
--   intento deja TODAS las temporadas inactivas.
--
-- Correcciones que aplica esta migración:
--   1. El reset incluye WHERE (equivalente, y además solo toca filas que
--      realmente necesitan el cambio).
--   2. SECURITY DEFINER con search_path fijo, para que el reset no dependa de
--      las policies del usuario que dispara la activación.
--   3. TG_OP antes de tocar OLD: en INSERT el record está sin asignar y
--      PL/pgSQL lanza excepción (rompía también el alta de temporada activa).
--
-- Es idempotente: se puede correr aunque 20261210 no se haya aplicado.
-- ==============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.reset_scores_on_season_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.activa = true AND (TG_OP = 'INSERT' OR COALESCE(OLD.activa, false) = false) THEN
        -- El WHERE no es cosmético: la base rechaza un UPDATE sin filtro
        -- (SQLSTATE 21000) y eso aborta la activación de la temporada.
        UPDATE public.costaleros
        SET puntuacion_total = 0
        WHERE puntuacion_total IS DISTINCT FROM 0;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reset_scores_on_season_change ON public.temporadas;
CREATE TRIGGER trg_reset_scores_on_season_change
    AFTER INSERT OR UPDATE ON public.temporadas
    FOR EACH ROW
    EXECUTE FUNCTION public.reset_scores_on_season_change();

DROP POLICY IF EXISTS "temporadas_superadmin" ON public.temporadas;
CREATE POLICY "temporadas_superadmin" ON public.temporadas
    FOR ALL
    TO authenticated
    USING (public.get_user_role() = 'superadmin')
    WITH CHECK (public.get_user_role() = 'superadmin');

COMMIT;
