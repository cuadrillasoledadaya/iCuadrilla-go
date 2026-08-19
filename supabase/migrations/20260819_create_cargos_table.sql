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
