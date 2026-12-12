-- ==============================================================================
-- MIGRACIÓN: reparar la activación de temporada
-- Fecha: 2026-12-10
-- Descripción: activar una temporada desde /temporadas no tenía efecto.
--
--   La pantalla hacía `update({ activa: false })` (funcionaba) y luego
--   `update({ activa: true })`. Este segundo statement dispara
--   `trg_reset_scores_on_season_change`, cuyo cuerpo ejecuta
--   `UPDATE costaleros SET puntuacion_total = 0`. La función NO era
--   SECURITY DEFINER, así que ese UPDATE interno corría con los permisos del
--   usuario logueado y quedaba sujeto a RLS sobre `costaleros`. Al fallar, se
--   revertía el statement completo: la temporada nunca se activaba y el cliente
--   no mostraba error (la pantalla no revisaba el resultado del update).
--   Resultado observable: todas las temporadas quedaban en `activa = false`.
--
--   Bug latente adicional: la función accedía a `OLD.activa` sin distinguir el
--   caso INSERT. En un INSERT, `OLD` es un record no asignado y PL/pgSQL lanza
--   excepción al acceder a sus campos, así que la creación de una temporada
--   nueva con `activa: true` (flujo "clonar perfil") también fallaba.
--
--   Esta migración:
--     1. Marca la función SECURITY DEFINER con search_path fijo, para que el
--        reset de puntuaciones no dependa de las policies del invocador.
--     2. Distingue INSERT de UPDATE con TG_OP antes de tocar OLD.
--     3. Deja la policy de `temporadas` con WITH CHECK explícito.
--
--   No modifica `get_user_role()` a propósito: el superadmin entra por el
--   email del JWT y ya pasa la policy. Ampliarla a leer `cargos` cambiaría
--   permisos en todas las tablas y merece su propia decisión.
-- ==============================================================================

BEGIN;

-- 1. Reset de puntuaciones independiente de RLS y correcto también en INSERT.
CREATE OR REPLACE FUNCTION public.reset_scores_on_season_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Se resetea al pasar a activa desde inactiva (UPDATE) o al nacer activa
    -- (INSERT). En INSERT no se toca OLD: es un record no asignado.
    IF NEW.activa = true AND (TG_OP = 'INSERT' OR COALESCE(OLD.activa, false) = false) THEN
        UPDATE public.costaleros SET puntuacion_total = 0;
    END IF;
    RETURN NEW;
END;
$$;

-- 2. El trigger se recrea para garantizar que apunte a la función nueva.
DROP TRIGGER IF EXISTS trg_reset_scores_on_season_change ON public.temporadas;
CREATE TRIGGER trg_reset_scores_on_season_change
    AFTER INSERT OR UPDATE ON public.temporadas
    FOR EACH ROW
    EXECUTE FUNCTION public.reset_scores_on_season_change();

-- 3. Policy con WITH CHECK explícito (mismo criterio que ya se usaba en USING).
DROP POLICY IF EXISTS "temporadas_superadmin" ON public.temporadas;
CREATE POLICY "temporadas_superadmin" ON public.temporadas
    FOR ALL
    TO authenticated
    USING (public.get_user_role() = 'superadmin')
    WITH CHECK (public.get_user_role() = 'superadmin');

COMMIT;
