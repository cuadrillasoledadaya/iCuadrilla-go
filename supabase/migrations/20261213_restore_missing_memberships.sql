-- ==============================================================================
-- MIGRACIÓN: restaurar pertenencias faltantes + posicion_trabajadera
-- Fecha: 2026-12-13
--
-- Dos correcciones que la fase 1 dejó abiertas:
--
--   1. En la fase 1 se borraron 9 filas de `costalero_temporada` de 2026 porque
--      estaban marcadas `activo` y esas personas hoy están en baja. El criterio
--      fue demasiado agresivo: SÍ pertenecen a 2026 (asistieron a sus 4 eventos),
--      solo que no están disponibles. Borrarlas deja invisibles 36 registros de
--      asistencia en las pantallas de evento, que ahora listan desde la
--      pertenencia.
--
--      Regla correcta: si una persona tiene asistencias en eventos de una
--      temporada, tiene fila de pertenencia en esa temporada, con el estado
--      actual de su ficha. `estado` es lo que distingue "pertenece al registro"
--      de "está disponible para asignar".
--
--   2. `costaleros.posicion_trabajadera` no tenía equivalente en la tabla nueva
--      y lo usa /relevos para ordenar dentro de una trabajadera. Es un dato por
--      temporada: sin columna propia, la fase 2 no puede eliminar las columnas
--      viejas.
--
-- Idempotente: se puede correr dos veces.
-- ==============================================================================

BEGIN;

-- 1. Restaurar pertenencias faltantes, con el estado real de cada ficha.
INSERT INTO public.costalero_temporada (
    costalero_id, temporada_id, trabajadera, puesto, puesto_secundario,
    suplemento, altura, ano_ingreso, estado, rol, puntuacion_total
)
SELECT DISTINCT
       c.id, e.temporada_id, c.trabajadera, c.puesto, c.puesto_secundario,
       c.suplemento, c.altura, c.ano_ingreso, c.estado, 'costalero', 0
FROM public.costaleros c
JOIN public.asistencias a ON a.costalero_id = c.id
JOIN public.eventos e ON e.id = a.evento_id
WHERE e.temporada_id IS NOT NULL
ON CONFLICT (costalero_id, temporada_id) DO NOTHING;

-- 2. Posición dentro de la trabajadera, como dato de temporada.
ALTER TABLE public.costalero_temporada
    ADD COLUMN IF NOT EXISTS posicion_trabajadera integer;

UPDATE public.costalero_temporada ct
SET posicion_trabajadera = c.posicion_trabajadera
FROM public.costaleros c
WHERE ct.costalero_id = c.id
  AND c.posicion_trabajadera IS NOT NULL
  AND ct.posicion_trabajadera IS DISTINCT FROM c.posicion_trabajadera;

COMMIT;
