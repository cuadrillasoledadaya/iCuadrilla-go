-- ==============================================================================
-- MIGRACIÓN: RPC `swap_iguala_slots(...)` — swap atómico de dos relevos
-- Fecha: 2026-07-24
-- Descripción: CRITICAL 2 del code review.
--              El cliente hacía el swap con `Promise.all` sobre dos upserts
--              independientes (uno en cada hueco). Si el primer upsert
--              commiteaba y el segundo fallaba (timeout, RLS, constraint,
--              red), el costalero origen quedaba DUPLICADO en el hueco
--              destino mientras el hueco origen aún lo conservaba, sin
--              ninguna señal de error y sin rollback posible.
--
--              Esta RPC resuelve los tres casos del swap en una sola
--              transacción:
--              1) source == target  → no-op (early return).
--              2) target vacío (MOVE) → UPDATE del source row al target slot,
--                 conservando su `posicion_label` y `suplemento` (que viven
--                 en la fila, no en el slot).
--              3) target ocupado (SWAP) → intercambio de `costalero_id` entre
--                 las dos filas, conservando los `posicion_label` y
--                 `suplemento` de cada fila original (viajan con el
--                 costalero, no con el slot — ver comentario en
--                 src/app/(dashboard)/eventos/[id]/iguala/page.tsx:391-393).
--
--              SECURITY: SECURITY INVOKER (default). La política RLS actual
--              sobre `relevos` deja a capataces/auxiliares/superadmin
--              hacer UPDATE (mismo criterio que el resto del módulo iguala).
--              Esta función NO relaja RLS.
-- ==============================================================================

CREATE OR REPLACE FUNCTION swap_iguala_slots(
    p_evento_id          UUID,
    p_source_trabajadera INT,
    p_source_posicion    INT,
    p_target_trabajadera INT,
    p_target_posicion    INT,
    p_muda_id            UUID
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
    v_source_costalero_id UUID;
    v_target_costalero_id UUID;
    v_source_exists       BOOLEAN;
    v_target_exists       BOOLEAN;
BEGIN
    -- 0) No-op: source == target. Devolvemos sin tocar nada.
    IF p_source_trabajadera = p_target_trabajadera
       AND p_source_posicion = p_target_posicion THEN
        RETURN;
    END IF;

    -- 1) Bloquear y leer el source row. FOR UPDATE previene que un
    --    swap concurrente del mismo slot nos lea un costalero_id
    --    distinto al que vamos a mover.
    SELECT r.costalero_id, TRUE
    INTO v_source_costalero_id, v_source_exists
    FROM relevos r
    WHERE r.evento_id   = p_evento_id
      AND r.trabajadera = p_source_trabajadera
      AND r.posicion    = p_source_posicion
      AND r.muda_id     = p_muda_id
    FOR UPDATE;

    -- Si el source no existe, no hay nada que mover. Devolvemos sin error
    -- para mantener la idempotencia: el cliente probablemente está operando
    -- sobre un estado ya limpio.
    IF v_source_exists IS NULL THEN
        RETURN;
    END IF;

    -- 2) Bloquear y leer el target row (si existe). Si no existe, será un
    --    MOVE puro, no un swap.
    SELECT r.costalero_id, TRUE
    INTO v_target_costalero_id, v_target_exists
    FROM relevos r
    WHERE r.evento_id   = p_evento_id
      AND r.trabajadera = p_target_trabajadera
      AND r.posicion    = p_target_posicion
      AND r.muda_id     = p_muda_id
    FOR UPDATE;

    -- 2.5) Defensa: si ambos slots apuntan al mismo costalero (o ambos
    --      están vacíos) el swap es un no-op silencioso. El cliente ya
    --      bloquea este caso en la UI, pero este guard evita un UPDATE
    --      sin cambios que dispararía triggers / RLS innecesariamente.
    IF v_source_costalero_id IS NOT DISTINCT FROM v_target_costalero_id THEN
        RETURN;
    END IF;

    IF v_target_exists IS NULL THEN
        -- 2a) MOVE: el target está vacío. Trasladamos el source row al
        --     target slot conservando su metadata (posicion_label y
        --     suplemento, que viven en la fila).
        UPDATE relevos
        SET trabajadera = p_target_trabajadera,
            posicion    = p_target_posicion
        WHERE evento_id   = p_evento_id
          AND trabajadera = p_source_trabajadera
          AND posicion    = p_source_posicion
          AND muda_id     = p_muda_id;
    ELSE
        -- 2b) SWAP: el target está ocupado. Intercambiamos los costaleros
        --     sin tocar la metadata de cada fila (posicion_label y
        --     suplemento quedan donde estaban porque son "del costalero",
        --     no "del slot"). El UPDATE se hace en una sola sentencia para
        --     que Postgres evalúe los OLD costalero_id de las dos filas
        --     de forma consistente.
        UPDATE relevos r
        SET costalero_id = CASE
            WHEN r.trabajadera = p_source_trabajadera
             AND r.posicion    = p_source_posicion
            THEN v_target_costalero_id
            WHEN r.trabajadera = p_target_trabajadera
             AND r.posicion    = p_target_posicion
            THEN v_source_costalero_id
        END
        WHERE r.evento_id   = p_evento_id
          AND (
                (r.trabajadera = p_source_trabajadera
                 AND r.posicion  = p_source_posicion)
             OR (r.trabajadera = p_target_trabajadera
                 AND r.posicion  = p_target_posicion)
              )
          AND r.muda_id     = p_muda_id;
    END IF;
END;
$$;
