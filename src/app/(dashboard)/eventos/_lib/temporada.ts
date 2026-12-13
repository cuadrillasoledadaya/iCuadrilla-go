/**
 * Season-resolution helpers for the event-side screens (T7).
 *
 * Membership (`trabajadera`, `puesto`, `puesto_secundario`, `suplemento`,
 * `altura`, `puntuacion_total`) lives in `costalero_temporada`, one row per
 * costalero per season. Screens that show a specific event MUST resolve the
 * season from `eventos.temporada_id` (a past event has to show the
 * assignment that season had, not the current mirror on `costaleros`).
 * Screens without an event context fall back to the ACTIVE season
 * (`temporadas.activa = true`).
 *
 * `estado` is intentionally NOT filtered here: the legacy screens listed
 * every row of `costaleros` (activo and baja alike), so the per-season
 * equivalent lists every membership row of that season.
 */
import { supabase } from '@/lib/supabase';

/** Season member: identity fields from `costaleros`, per-season fields from `costalero_temporada`. */
export interface SeasonMember {
  id: string;
  nombre: string;
  apellidos: string;
  apodo?: string;
  trabajadera: number;
  puesto: string;
  puesto_secundario?: string;
  suplemento?: number;
  altura?: number;
  puntuacion_total: number;
}

/** Raw join row returned by Supabase for the membership query. */
interface MembershipJoinRow {
  trabajadera: number | null;
  puesto: string | null;
  puesto_secundario: string | null;
  suplemento: number | string | null;
  altura: number | string | null;
  puntuacion_total: number | string | null;
  costaleros: {
    id: string;
    nombre: string;
    apellidos: string;
    apodo: string | null;
  } | null;
}

/** Resolve the id of the active season (`temporadas.activa = true`), or null when none exists. */
export async function getActiveTemporadaId(): Promise<string | null> {
  const { data } = await supabase
    .from('temporadas')
    .select('id')
    .eq('activa', true)
    .limit(1)
    .maybeSingle();
  return data?.id ?? null;
}

/**
 * Season a screen should read: the event's own `temporada_id` when the event
 * exists, otherwise the active season. Null when neither is available (the
 * caller then shows an empty list, same policy as `useCuadrilla`).
 */
export async function resolveEventTemporadaId(
  eventTemporadaId?: string | null
): Promise<string | null> {
  if (eventTemporadaId) return eventTemporadaId;
  return getActiveTemporadaId();
}

/**
 * Membership of one season joined to identity, ordered trabajadera ASC then
 * apellidos ASC (same as `useCuadrilla`) so the migrated screens keep the
 * legacy listing order while reading per-season values instead of the
 * `costaleros` mirror columns. Throws on fetch error, like the queries it
 * replaces inside the pages' existing try/catch blocks.
 */
export async function fetchSeasonMembers(temporadaId: string): Promise<SeasonMember[]> {
  const { data, error } = await supabase
    .from('costalero_temporada')
    .select(
      'trabajadera, puesto, puesto_secundario, suplemento, altura, puntuacion_total, costaleros(id, nombre, apellidos, apodo)'
    )
    .eq('temporada_id', temporadaId)
    .order('trabajadera', { ascending: true })
    .order('apellidos', { ascending: true, foreignTable: 'costaleros' });

  if (error) throw error;

  return ((data as unknown as MembershipJoinRow[]) ?? [])
    .filter((row) => row.costaleros !== null)
    .map((row) => ({
      id: row.costaleros!.id,
      nombre: row.costaleros!.nombre,
      apellidos: row.costaleros!.apellidos,
      apodo: row.costaleros!.apodo ?? undefined,
      trabajadera: row.trabajadera ?? 0,
      puesto: row.puesto ?? '',
      puesto_secundario: row.puesto_secundario ?? undefined,
      suplemento: row.suplemento != null ? Number(row.suplemento) : undefined,
      altura: row.altura != null ? Number(row.altura) : undefined,
      puntuacion_total: Number(row.puntuacion_total ?? 0),
    }));
}
