-- ==============================================================================
-- MIGRACIÓN: DELETE policy sobre `notificaciones`
-- Fecha: 2026-07-24
-- Descripción: Hallazgo CRITICAL del code review.
--              `20260212_enable_rls.sql` define solo `notificaciones_select_own`
--              (SELECT) y `notificaciones_insert_all` (INSERT) sobre
--              `public.notificaciones`. RLS está habilitada, pero no existe
--              política de DELETE.
--
--              Postgres evalúa las políticas RLS también sobre los CASCADE
--              DELETEs, no solo sobre DELETEs directos. El nuevo
--              `delete_event(p_evento_id)` RPC (ver
--              20260724_rpc_delete_event.sql) hace un solo
--              `DELETE FROM eventos WHERE id = ...` y delega la limpieza de
--              las tablas hijas al ON DELETE CASCADE de las FKs `evento_id`
--              (ver 20260724_extend_cascade_to_all_evento_fks.sql). La FK
--              `notificaciones.evento_id` también entra en ese CASCADE.
--
--              Sin una DELETE policy, el role `authenticated` no satisface
--              la USING clause al propagarse el CASCADE → el DELETE entero
--              hace rollback → la nueva RPC falla para cualquier evento
--              que tenga al menos una fila en `notificaciones` (caso común:
--              cualquier costalero que usó el botón "Notificar Ausencia").
--
--              Esta migración añade `notificaciones_delete_admin` con el
--              mismo criterio que `eventos_admin` / `asistencias_admin` /
--              `repertorios_admin`: capataz, auxiliar o superadmin.
--              Idempotente vía DROP POLICY IF EXISTS.
-- ==============================================================================

DROP POLICY IF EXISTS "notificaciones_delete_admin" ON public.notificaciones;

CREATE POLICY "notificaciones_delete_admin" ON public.notificaciones
FOR DELETE TO authenticated USING (
    public.get_user_role() IN ('superadmin', 'capataz', 'auxiliar')
);
