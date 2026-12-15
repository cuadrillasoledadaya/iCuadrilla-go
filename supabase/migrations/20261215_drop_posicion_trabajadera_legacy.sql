-- ==============================================================================
-- MIGRACIÓN: eliminar la última columna por temporada que quedó en `costaleros`
-- Fecha: 2026-12-15
--
-- La fase 2 (20261215_drop_legacy_costalero_columns.sql) eliminó las nueve
-- columnas por temporada, pero `posicion_trabajadera` no estaba en esa lista:
-- se agregó a `costalero_temporada` durante la migración y el código (/relevos)
-- ya lee desde ahí. Quedó como resto sin uso en la tabla global.
--
-- Verificado antes del DROP: ninguna consulta del código lee
-- `costaleros.posicion_trabajadera`; el embed que usa /relevos pide solo
-- `(id, nombre, apellidos, apodo)`.
-- ==============================================================================

BEGIN;

ALTER TABLE public.costaleros
    DROP COLUMN IF EXISTS posicion_trabajadera;

COMMIT;
