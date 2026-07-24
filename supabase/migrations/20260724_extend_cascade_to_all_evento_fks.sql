-- ==============================================================================
-- MIGRACIÓN: ON DELETE CASCADE para TODAS las FKs que apuntan a eventos.id
-- Fecha: 2026-07-24
-- Descripción: El evento tiene varias tablas hijas (asistencias, relevos,
--              notificaciones, y posiblemente tablas añadidas a futuro) que
--              mantienen FKs hacia eventos.id. Cuando un capataz borra un
--              evento desde /eventos/[id], las FKs que no tengan CASCADE
--              bloquean el DELETE con un error de violación y dejan la
--              operación sin efecto.
--
--              Esta migración garantiza que el borrado de un evento sea
--              atómico: descubre TODAS las tablas del esquema public que
--              tengan una columna `evento_id` con FK a eventos.id, dropea esa
--              FK, y la recrea con ON DELETE CASCADE. Se ejecuta por
--              introspección dinámica de pg_constraint, no por lista
--              hardcoded, así que cubre tablas que se agreguen en el futuro.
--              La lista explícita abajo (asistencias, relevos,
--              notificaciones) queda sólo como documentación.
--
--              Lista explícita esperada (a la fecha de esta migración):
--                - asistencias
--                - relevos
--                - notificaciones
--
--              Requisito previo: la política RLS sobre `notificaciones`
--              debe permitir DELETE a capataz/auxiliar/superadmin
--              (ver 20260724_add_notificaciones_delete_policy.sql); sin
--              ella, el CASCADE sobre esa tabla es denegado por RLS.
--
--              Idempotente: re-ejecutable sin error.
-- ==============================================================================

-- 1. Dropear TODAS las FKs que apunten desde una columna `evento_id` hacia
--    `eventos.id` en el esquema public. Si una FK no existe, IF EXISTS la
--    convierte en no-op, así que es seguro correrla en cualquier estado.
DO $$
DECLARE
    constraint_record RECORD;
BEGIN
    FOR constraint_record IN
        SELECT c.conname, t.relname AS table_name
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_attribute a
          ON a.attrelid = t.oid
         AND a.attnum = ANY(c.conkey)
        JOIN pg_class r ON r.oid = c.confrelid
        WHERE n.nspname = 'public'
          AND r.relname = 'eventos'
          AND c.contype = 'f'
          AND a.attname = 'evento_id'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
            constraint_record.table_name,
            constraint_record.conname
        );
    END LOOP;
END
$$;

-- 2. Recrear TODAS las FKs con CASCADE. ADD CONSTRAINT FOREIGN KEY no
--    soporta IF NOT EXISTS; el bloque DO con EXCEPTION aísla cualquier
--    duplicado residual para mantener la migración idempotente.
DO $$
DECLARE
    constraint_record RECORD;
BEGIN
    FOR constraint_record IN
        -- Re-iteramos pg_constraint con `c.confdeltype = 'c'` para encontrar
        -- las FKs que ya tienen CASCADE (las dropeamos en el paso 1, así que
        -- no aparecerán; si la tabla nunca tuvo FK, tampoco aparece).
        -- En su lugar iteramos por las tablas que tienen una columna
        -- `evento_id` y reconstruimos la FK. Usamos pg_attribute directamente
        -- para que esta migración NO dependa de que pg_constraint aún tenga
        -- la fila tras el DROP.
        SELECT DISTINCT t.relname AS table_name
        FROM pg_class t
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_attribute a
          ON a.attrelid = t.oid
         AND a.attname = 'evento_id'
         AND a.attnum > 0
         AND NOT a.attisdropped
        WHERE n.nspname = 'public'
    LOOP
        BEGIN
            EXECUTE format(
                'ALTER TABLE public.%I
                    ADD CONSTRAINT %I
                    FOREIGN KEY (evento_id)
                    REFERENCES public.eventos(id)
                    ON DELETE CASCADE',
                constraint_record.table_name,
                constraint_record.table_name || '_evento_id_fkey'
            );
        EXCEPTION
            WHEN duplicate_object THEN
                -- Ya existe con el mismo nombre; nada que hacer.
                NULL;
            WHEN duplicate_constraint THEN
                -- Ya existe una FK equivalente; nada que hacer.
                NULL;
        END;
    END LOOP;
END
$$;
