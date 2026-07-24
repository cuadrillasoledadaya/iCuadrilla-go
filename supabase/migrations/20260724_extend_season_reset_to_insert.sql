-- ==============================================================================
-- MIGRACIÓN: Extender reset_scores_on_season_change a INSERT
-- Fecha: 2026-07-24
-- Descripción: El trigger original (20260608_add_puntuacion_total_automation.sql)
--              solo dispara en AFTER UPDATE. Cuando el usuario crea una nueva
--              temporada vía "clonar perfil" en /temporadas, la acción es un
--              INSERT con activa=true, así que el reset de puntuacion_total
--              nunca se ejecuta y los costaleros arrastran puntos de la
--              temporada anterior.
--
--              Esta migración redefine la función para que cubra INSERT y
--              UPDATE, y reemplaza el trigger con uno AFTER INSERT OR UPDATE.
--              Sigue siendo idempotente: solo se resetea cuando NEW.activa = true
--              y la temporada NO estaba activa antes (en INSERT, OLD es NULL →
--              COALESCE lo trata como false → sí dispara; en UPDATE, sólo
--              dispara en la transición false → true). Los INSERTs de temporadas
--              en borrador (activa=false) NO disparan el reset.
-- ==============================================================================

-- 1. Redefinir la función para soportar tanto INSERT como UPDATE.
--    En un INSERT, OLD es NULL; en un UPDATE, OLD contiene la fila previa.
--    COALESCE(OLD.activa, false) trata el INSERT como "no estaba activa antes".
CREATE OR REPLACE FUNCTION reset_scores_on_season_change()
RETURNS TRIGGER AS $$
BEGIN
    -- Reset on transition to active (UPDATE false→true) or on first activation
    -- (INSERT con activa=true). Draft inserts (activa=false) no disparan nada.
    IF NEW.activa = true AND COALESCE(OLD.activa, false) = false THEN
        UPDATE costaleros SET puntuacion_total = 0;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Reemplazar el trigger para que cubra INSERT y UPDATE.
DROP TRIGGER IF EXISTS trg_reset_scores_on_season_change ON temporadas;
CREATE TRIGGER trg_reset_scores_on_season_change
    AFTER INSERT OR UPDATE ON temporadas
    FOR EACH ROW
    EXECUTE FUNCTION reset_scores_on_season_change();
