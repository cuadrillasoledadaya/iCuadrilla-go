-- ==============================================================================
-- MIGRACIÓN: RPC `delete_event(p_evento_id UUID)` — borrado atómico
-- Fecha: 2026-07-24
-- Descripción: CRITICAL 1 del code review.
--              El cliente borraba primero las asistencias y después el evento
--              en dos operaciones separadas. Eso tenía tres problemas:
--
--              (a) Las FKs de otras tablas hijas (relevos, notificaciones, ...)
--                  no tenían CASCADE, así que el DELETE del evento fallaba con
--                  violación de FK.
--              (b) El trigger `update_costalero_score_on_asistencia` se dispara
--                  AFTER DELETE sobre cada fila de `asistencias`. Para resolver
--                  la temporada, hace `SELECT temporada_id FROM eventos WHERE
--                  id = OLD.evento_id`. Como el DELETE del evento se ejecuta
--                  *después* del DELETE de las asistencias, en ese momento
--                  `OLD.evento_id` ya no existe → la consulta devuelve NULL →
--                  el trigger SKIP el recálculo → `puntuacion_total` queda
--                  con el puntaje "viejo" que ya no debería contar.
--              (c) Las dos operaciones no eran atómicas: si la segunda fallaba,
--                  quedaban filas huérfanas en `asistencias` para un evento
--                  borrado.
--
--              Esta RPC resuelve los tres puntos:
--              1) Captura `temporada_id` y los `costalero_id`s ANTES de borrar.
--              2) Borra el evento con un solo `DELETE FROM eventos WHERE id = ...`.
--                 El CASCADE de las FKs (asistencias, relevos, notificaciones, ...)
--                 propaga a todas las tablas hijas en una sola sentencia.
--              3) Por cada costalero afectado, recalcula `puntuacion_total`
--                 usando la función helper `recalculate_costalero_score()`
--                 existente (definida en
--                 20260608_add_puntuacion_total_automation.sql:6-29).
--
--              SECURITY: SECURITY INVOKER (default). El RLS ya permite que
--              capataces/auxiliares/superadmin hagan DELETE sobre `eventos`
--              (ver 20260212_enable_rls.sql:117-120), y la captura de
--              `costalero_id`s desde `asistencias` antes del DELETE tampoco
--              queda restringida para esos roles. La función NO relaja RLS.
--
--              El cuerpo de la función corre en una transacción implícita, así
--              que si cualquier paso falla, nada se persiste.
-- ==============================================================================

CREATE OR REPLACE FUNCTION delete_event(p_evento_id UUID)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
    v_temporada_id UUID;
    v_affected     UUID[];
    v_costalero_id UUID;
BEGIN
    -- 1) Resolver la temporada del evento antes de cualquier borrado.
    --    Si el evento no existe, simplemente RETURN sin error: la operación
    --    desde el punto de vista del cliente es idempotente (borrar algo que
    --    ya no está no es un error). Esta elección se documenta para que el
    --    cliente pueda reintentar sin tratar el "no encontrado" como fallo.
    SELECT e.temporada_id
    INTO v_temporada_id
    FROM eventos e
    WHERE e.id = p_evento_id;

    IF v_temporada_id IS NULL THEN
        RETURN;
    END IF;

    -- 2) Capturar los costaleros afectados por las asistencias de este evento.
    --    ARRAY_AGG sobre un set vacío devuelve NULL, no un array vacío; usamos
    --    COALESCE para forzar array vacío y evitar el NULL en el FOREACH.
    SELECT COALESCE(
        ARRAY_AGG(DISTINCT a.costalero_id),
        ARRAY[]::UUID[]
    )
    INTO v_affected
    FROM asistencias a
    WHERE a.evento_id = p_evento_id;

    -- 3) Borrar el evento. El ON DELETE CASCADE de las FKs evento_id
    --    (asistencias, relevos, notificaciones, ...) propaga a las tablas
    --    hijas en la misma sentencia. Si alguna FK todavía NO tiene CASCADE,
    --    este DELETE fallará con violación de FK y toda la transacción
    --    hará rollback, dejando los datos intactos.
    DELETE FROM eventos
    WHERE id = p_evento_id;

    -- 4) Recalcular el puntaje de cada costalero afectado en la temporada
    --    del evento. La función helper es idempotente y suma toda la historia
    --    del costalero en esa temporada, así que llamar después del CASCADE
    --    es seguro: las filas borradas ya no entran en el SUM.
    IF v_affected IS NOT NULL THEN
        FOREACH v_costalero_id IN ARRAY v_affected
        LOOP
            PERFORM recalculate_costalero_score(v_costalero_id, v_temporada_id);
        END LOOP;
    END IF;
END;
$$;
