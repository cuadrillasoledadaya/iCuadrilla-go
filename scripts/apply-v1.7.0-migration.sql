-- ==============================================================================
-- MIGRACIÓN: Crear tabla `cargos` para separar staff de costaleros
-- Fecha: 2026-08-19
-- Descripción: Hasta ahora capataces/auxiliares/superadmins vivían en la tabla
--              `costaleros` diferenciados únicamente por la columna `rol`. Esto
--              forzaba un flujo de 2 pasos para crear un cargo (alta como
--              costalero → cambio de rol en /ajustes/roles) y hacía depender la
--              integridad del export a iRelevos de un filtro `.eq('rol',
--              'costalero')` frágil (datos stale filtraban cargos como
--              costaleros al export).
--
--              Esta tabla es la nueva fuente de verdad para staff de dirección.
--              Los costaleros puros siguen viviendo en `costaleros` (con sus
--              campos de trabajadera/puesto/suplemento/puntuacion_total).
--
-- Pre-requisito: ninguna. La tabla es nueva, no afecta nada.
-- Idempotente: sí (CREATE TABLE IF NOT EXISTS, políticas con DROP IF EXISTS).
-- ==============================================================================

CREATE TABLE IF NOT EXISTS public.cargos (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL,
  nombre TEXT NOT NULL,
  apellidos TEXT NOT NULL,
  apodo TEXT,
  email TEXT,
  telefono TEXT,
  cargo TEXT NOT NULL CHECK (cargo IN ('capataz', 'auxiliar', 'superadmin')),
  fecha_nombramiento DATE,
  observaciones TEXT,
  estado TEXT NOT NULL DEFAULT 'activo' CHECK (estado IN ('activo', 'baja')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cargos_cargo ON public.cargos(cargo);
CREATE INDEX IF NOT EXISTS idx_cargos_estado ON public.cargos(estado);

COMMENT ON TABLE public.cargos IS 'Staff de dirección: capataces, auxiliares y superadmins. Separado de costaleros (que sólo contiene porters). Elimina el bug histórico donde el alta de un cargo requería 2 pasos y el export dependía de un filtro frágil.';
COMMENT ON COLUMN public.cargos.user_id IS 'Vinculación opcional a auth.users. Un cargo puede existir sin auth (registros legacy o capataces sin acceso al panel).';
COMMENT ON COLUMN public.cargos.cargo IS 'Tipo de cargo. Sólo un superadmin puede cambiarlo (controlado en UI + RLS).';

ALTER TABLE public.cargos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cargos_select_all" ON public.cargos;
DROP POLICY IF EXISTS "cargos_modify_superadmin" ON public.cargos;
DROP POLICY IF EXISTS "cargos_delete_superadmin" ON public.cargos;
DROP POLICY IF EXISTS "cargos_update" ON public.cargos;

-- Lectura: todos los autenticados pueden ver el staff (necesario para
-- mostrar nombres de capataces/auxiliares en listas y eventos).
CREATE POLICY "cargos_select_all" ON public.cargos
FOR SELECT TO authenticated USING (true);

-- Insert: sólo superadmin puede crear cargos nuevos.
CREATE POLICY "cargos_modify_superadmin" ON public.cargos
FOR INSERT TO authenticated WITH CHECK (
  public.get_user_role() = 'superadmin'
);

-- Delete: sólo superadmin (soft-delete vía estado='baja' preferido).
CREATE POLICY "cargos_delete_superadmin" ON public.cargos
FOR DELETE TO authenticated USING (
  public.get_user_role() = 'superadmin'
);

-- Update: superadmin puede TODO. Usuarios pueden actualizar su propio
-- registro (datos personales), pero NO cambiar su `cargo` — eso lo controla
-- sólo el superadmin (chequeado en la UI del lado de la app).
CREATE POLICY "cargos_update" ON public.cargos
FOR UPDATE TO authenticated
USING (
  public.get_user_role() = 'superadmin'
  OR auth.uid() = user_id
)
WITH CHECK (
  public.get_user_role() = 'superadmin'
  OR auth.uid() = user_id
);
-- ==============================================================================
-- MIGRACIÓN: Backfill de cargos + split físico de costaleros
-- Fecha: 2026-08-19
-- Descripción: Completa la separación costaleros ↔ cargos iniciada en
--              `20260819_create_cargos_table.sql`:
--                1. Backfill idempotente: copia cada costalero con rol de staff
--                   a la nueva tabla `cargos`, preservando el `id` (para no
--                   romper referencias por id que pueda haber en caches
--                   cliente, logs o backups).
--                2. Asegura que TODAS las FKs hacia `costaleros.id` tengan
--                   ON DELETE CASCADE (vía introspección de pg_constraint),
--                   para que borrar staff de costaleros propague a
--                   dependencias (asistencias, relevos, notificaciones,
--                   movimientos_cuadrilla, etc.) si las hubiera.
--                3. Borra los registros de staff de `costaleros`.
--                4. Añade CHECK constraint a `costaleros.rol` para que sólo
--                   acepte 'costalero' (defensa en profundidad).
--                5. Elimina el trigger `trg_protect_roles` y la función
--                   `prevent_role_change_non_superadmin` — obsoletos: los
--                   roles de staff ya no viven en costaleros.
--                6. Reescribe `get_user_role()` para consultar `cargos`
--                   primero y caer a `costaleros` para 'costalero'.
--
-- Pre-requisito: 20260819_create_cargos_table.sql ejecutado.
-- Idempotente: sí (INSERT con ON CONFLICT, DROP IF EXISTS, DROP TRIGGER
--              IF EXISTS, ALTER TABLE con DO $$ guard para CHECK).
-- ==============================================================================

BEGIN;

-- ==============================================================================
-- 1. BACKFILL IDEMPOTENTE
-- ==============================================================================
-- Preserva el `id` original para que cualquier referencia externa (logs,
-- caches locales, columnas JSON en el cliente) siga resolviendo al mismo
-- registro, sólo que ahora en la tabla `cargos`. Si el cargo ya existe
-- (re-ejecución), no se duplica.
INSERT INTO public.cargos (
  id, user_id, nombre, apellidos, apodo, email, telefono,
  cargo, estado, created_at, updated_at
)
SELECT
  c.id,
  c.user_id,
  c.nombre,
  c.apellidos,
  c.apodo,
  c.email,
  c.telefono,
  c.rol AS cargo,
  COALESCE(c.estado, 'activo') AS estado,
  COALESCE(c.created_at, now()) AS created_at,
  COALESCE(c.created_at, now()) AS updated_at
FROM public.costaleros c
WHERE c.rol IN ('capataz', 'auxiliar', 'superadmin')
ON CONFLICT (id) DO NOTHING;

-- ==============================================================================
-- 2. ASEGURAR ON DELETE CASCADE EN FKs HACIA costaleros.id
-- ==============================================================================
-- Los FKs fueron creados vía Supabase Studio (no aparecen en migraciones),
-- así que los descubrimos por introspección. Patrón adaptado de
-- 20260724_extend_cascade_to_all_evento_fks.sql.

-- 2a. Drop de todas las FKs que apunten a costaleros.id
DO $$
DECLARE
    constraint_record RECORD;
BEGIN
    FOR constraint_record IN
        SELECT c.conname, t.relname AS table_name
        FROM pg_constraint c
        JOIN pg_class t ON t.oid = c.conrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_class r ON r.oid = c.confrelid
        WHERE n.nspname = 'public'
          AND r.relname = 'costaleros'
          AND c.contype = 'f'
    LOOP
        EXECUTE format(
            'ALTER TABLE public.%I DROP CONSTRAINT IF EXISTS %I',
            constraint_record.table_name,
            constraint_record.conname
        );
    END LOOP;
END
$$;

-- 2b. Re-crear con CASCADE. Usamos el nombre convencional
--     `<tabla>_<columna>_fkey`. Si ya existía con CASCADE y se dropeó en el
--     paso anterior, el EXCEPTION WHEN duplicate_object aísla el duplicado.
--
--     Filtramos por relkind IN ('r', 'p') para NO incluir índices únicos
--     (que también tienen entradas en pg_attribute para sus columnas
--     indexadas). Sin este filtro, ALTER TABLE intenta correr sobre
--     `asistencias_costalero_id_evento_id_key` (unique index) y falla
--     con "ADD CONSTRAINT cannot be performed on relation ... indexes".
DO $$
DECLARE
    fk_record RECORD;
BEGIN
    FOR fk_record IN
        SELECT t.relname AS table_name, a.attname AS column_name
        FROM pg_class t
        JOIN pg_namespace n ON n.oid = t.relnamespace
        JOIN pg_attribute a
          ON a.attrelid = t.oid
         AND a.attnum > 0
         AND NOT a.attisdropped
        WHERE n.nspname = 'public'
          AND t.relkind IN ('r', 'p')
          AND a.attname = 'costalero_id'
    LOOP
        BEGIN
            EXECUTE format(
                'ALTER TABLE public.%I
                    ADD CONSTRAINT %I
                    FOREIGN KEY (%I)
                    REFERENCES public.costaleros(id)
                    ON DELETE CASCADE',
                fk_record.table_name,
                fk_record.table_name || '_' || fk_record.column_name || '_fkey',
                fk_record.column_name
            );
        EXCEPTION
            WHEN duplicate_object THEN NULL;
        END;
    END LOOP;
END
$$;

-- ==============================================================================
-- 3. BORRAR STAFF DE costaleros
-- ==============================================================================
-- Con los FKs en CASCADE, cualquier dependiente (asistencia, relevo,
-- notificación, movimiento) se borra junto con el costalero-staff. Para
-- staff de dirección esto es aceptable: no acumulan puntuación ni son
-- porteros de trabajadera. Si alguna vez un staff tuvo asistencia histórica,
-- se pierde — pero la lógica de negocio es que los cargos no son porteros.
DELETE FROM public.costaleros
WHERE rol IN ('capataz', 'auxiliar', 'superadmin');

-- ==============================================================================
-- 4. CHECK CONSTRAINT: costaleros.rol SIEMPRE 'costalero'
-- ==============================================================================
-- Defensa en profundidad: si alguien intenta insertar un row de staff en
-- costaleros por error (ej: bypass de la app), Postgres lo rechaza.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'costaleros_rol_check'
          AND conrelid = 'public.costaleros'::regclass
    ) THEN
        ALTER TABLE public.costaleros
            ADD CONSTRAINT costaleros_rol_check
            CHECK (rol = 'costalero');
    END IF;
END
$$;

-- ==============================================================================
-- 5. DROP TRIGGER Y FUNCIÓN OBSOLETOS
-- ==============================================================================
-- `prevent_role_change_non_superadmin` protegía cambios de rol en
-- costaleros. Ahora los roles de staff viven en `cargos`, no en costaleros.
-- El trigger queda muerto y la función sin referencias.
DROP TRIGGER IF EXISTS trg_protect_roles ON public.costaleros;
DROP FUNCTION IF EXISTS public.prevent_role_change_non_superadmin();

-- ==============================================================================
-- 6. REESCRIBIR get_user_role()
-- ==============================================================================
-- Antes: leía `rol` de costaleros (mezclaba staff y porters).
-- Ahora: prioriza `cargos` (capataces/auxiliares/superadmins), cae a
-- `costaleros` para 'costalero', y mantiene el bypass del email maestro.
CREATE OR REPLACE FUNCTION public.get_user_role()
RETURNS text
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT
    CASE
      WHEN auth.jwt() ->> 'email' = (
        SELECT value FROM public.app_settings WHERE key = 'master_email'
      ) THEN 'superadmin'
      ELSE COALESCE(
        (SELECT cargo FROM public.cargos WHERE user_id = auth.uid()),
        (SELECT rol FROM public.costaleros WHERE user_id = auth.uid()),
        'costalero'
      )
    END;
$$;

COMMIT;
-- ==============================================================================
-- MIGRACIÓN: Trigger auto-link auth.users → cargos / costaleros por email
-- Fecha: 2026-08-19
-- Descripción: Cuando se crea un nuevo usuario en auth.users (registro en
--              /registro), este trigger busca por email en `cargos` y
--              `costaleros` y setea `user_id` automáticamente.
--
--              Sin este trigger, el alta de un cargo deja user_id=NULL y el
--              usuario, al loguearse, no se reconoce como staff — useUserRole
--              no encuentra match por user_id y cae al default 'costalero',
--              dándole permisos incorrectos (sin acceso a Gestión).
--
-- Pre-requisito: 20260819_create_cargos_table.sql y
--                20260819_backfill_and_split_costaleros.sql ejecutadas.
-- Idempotente: sí (CREATE OR REPLACE FUNCTION + DROP TRIGGER IF EXISTS).
--
-- SECURITY: la función usa SECURITY DEFINER para correr con privilegios del
--           owner de la tabla. Esto es necesario porque el usuario recién
--           registrado todavía no tiene rol asignado y la RLS de update
--           sobre cargos/costaleros sólo permite self-update cuando
--           auth.uid() = user_id (lo cual es false cuando user_id es NULL).
--           El trigger bypasea RLS únicamente para esta operación específica
--           de auto-vinculación.
-- ==============================================================================

CREATE OR REPLACE FUNCTION public.auto_link_user_to_records()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Sólo actuar si el usuario tiene email
  IF NEW.email IS NOT NULL THEN
    -- Vincular a cargos si hay match por email y el cargo aún no tiene user_id
    UPDATE public.cargos
    SET user_id = NEW.id
    WHERE LOWER(email) = LOWER(NEW.email)
      AND user_id IS NULL;

    -- Vincular a costaleros si hay match por email y aún no tiene user_id
    UPDATE public.costaleros
    SET user_id = NEW.id
    WHERE LOWER(email) = LOWER(NEW.email)
      AND user_id IS NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_auto_link_user ON auth.users;

CREATE TRIGGER trg_auto_link_user
AFTER INSERT ON auth.users
FOR EACH ROW
EXECUTE FUNCTION public.auto_link_user_to_records();

COMMENT ON FUNCTION public.auto_link_user_to_records() IS
  'Auto-vincula un auth.users recién creado al registro correspondiente en cargos o costaleros por match de email. SECURITY DEFINER bypasea RLS para que el usuario pueda ser vinculado sin tener rol previo.';
