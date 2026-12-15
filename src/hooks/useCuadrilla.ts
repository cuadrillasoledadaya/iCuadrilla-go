'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getFromCache, saveToCache } from '@/lib/offline-utils';
import { buildCacheKey } from '@/hooks/utils';

/**
 * Shape of a costalero row for the cuadrilla list.
 *
 * Identity fields come from `costaleros`; trabajadera/puesto/puesto_secundario
 * and the season score come from `costalero_temporada` (v1.7 phase 1.5:
 * membership is per season, identity is global).
 */
export interface Costalero {
  id: string;
  nombre: string;
  apellidos: string;
  apodo?: string;
  trabajadera: number;
  puesto: string;
  puesto_secundario?: string;
  /** Score of the ACTIVE season, read from costalero_temporada.puntuacion_total (T5). */
  puntuacion_total?: number;
}

export interface UseCuadrillaOptions {
  /**
   * When false, the hook returns loading=true until role resolution completes.
   * Defaults to true so the hook works out-of-the-box for pages that don't
   * need to defer fetching behind role resolution.
   */
  roleReady?: boolean;
}

const DEFAULT_MAX_AGE = 5 * 60 * 1000; // 5 minutes, same policy as useFetch

// The active season id is always asked to the server (see
// fetchActiveTemporadaId); the cache entry is only an offline fallback.
const ACTIVE_SEASON_CACHE_KEY = buildCacheKey('temporadas', { activa: true });

/** Raw join row returned by Supabase for the membership query. */
interface MembershipRow {
  trabajadera: number | null;
  puesto: string | null;
  puesto_secundario: string | null;
  puntuacion_total: number | null;
  costaleros: {
    id: string;
    nombre: string;
    apellidos: string;
    apodo: string | null;
  } | null;
}

/**
 * Resolve the id of the active season (row in `temporadas` with activa=true),
 * cache-first. Returns null when the lookup fails or no season is active.
 */
async function fetchActiveTemporadaId(): Promise<string | null> {
  // Siempre se pregunta al servidor: si el cache de 60 s se sirviera primero,
  // al activar una temporada nueva la lista seguiría mostrando el censo de la
  // anterior hasta que expirara. El cache queda solo como respaldo sin red.
  try {
    const { data, error } = await supabase
      .from('temporadas')
      .select('id')
      .eq('activa', true)
      .limit(1);

    if (error) throw error;
    if (!data || data.length === 0) return null;

    saveToCache(ACTIVE_SEASON_CACHE_KEY, data);
    return data[0].id;
  } catch {
    const cached = getFromCache<{ id: string }[]>(ACTIVE_SEASON_CACHE_KEY);
    return cached && cached.length > 0 ? cached[0].id : null;
  }
}

/**
 * Hook for fetching the active costaleros list (cuadrilla).
 *
 * v1.7 phase 1.5: membership lives in `costalero_temporada`, filtered by the
 * ACTIVE season and estado='activo', joined to `costaleros` for identity.
 * Orders: trabajadera ASC, then apellidos ASC (via the embedded identity).
 * Cache keys are derived from table + season filter via buildCacheKey, with
 * the same 5-minute cache-first policy as useFetch.
 *
 * @param options.roleReady — defer query until role is resolved (default: true)
 * @returns { costaleros, loading, error, refetch }
 */
export function useCuadrilla(options: UseCuadrillaOptions = {}) {
  const { roleReady = true } = options;

  const [costaleros, setCostaleros] = useState<Costalero[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    setLoading(true);
    let cacheKey: string | null = null;
    try {
      const temporadaId = await fetchActiveTemporadaId();

      if (!temporadaId) {
        // No active season resolved: the list is empty. Same visual outcome
        // as the previous implementation returning no rows.
        setCostaleros([]);
        setError(null);
        return;
      }

      cacheKey = buildCacheKey('costalero_temporada', {
        temporada_id: temporadaId,
        estado: 'activo',
      });

      // 1. Pintar de inmediato lo que haya en cache, pero SIN cortar: antes se
      //    devolvía acá y la lista quedaba con la foto anterior hasta 5 minutos.
      //    Después de editar o dar de alta, al volver a /cuadrilla la pantalla
      //    seguía mostrando los datos viejos.
      const cached = getFromCache<Costalero[]>(cacheKey, DEFAULT_MAX_AGE);
      if (cached) {
        setCostaleros(cached);
        setError(null);
        setLoading(false);
      }

      // 2. Membership de la temporada activa unida a identidad. Siempre se
      //    revalida contra la red para reflejar los cambios recientes.
      const { data, error: fetchError } = await supabase
        .from('costalero_temporada')
        .select(
          'trabajadera, puesto, puesto_secundario, puntuacion_total, costaleros(id, nombre, apellidos, apodo)'
        )
        .eq('temporada_id', temporadaId)
        .eq('estado', 'activo')
        .order('trabajadera', { ascending: true })
        .order('apellidos', { ascending: true, foreignTable: 'costaleros' });

      if (fetchError) throw fetchError;

      const rows: Costalero[] = ((data as unknown as MembershipRow[]) ?? [])
        .filter((row) => row.costaleros !== null)
        .map((row) => ({
          id: row.costaleros!.id,
          nombre: row.costaleros!.nombre,
          apellidos: row.costaleros!.apellidos,
          apodo: row.costaleros!.apodo ?? undefined,
          trabajadera: row.trabajadera ?? 0,
          puesto: row.puesto ?? '',
          puesto_secundario: row.puesto_secundario ?? undefined,
          puntuacion_total: Number(row.puntuacion_total ?? 0),
        }));

      setCostaleros(rows);
      saveToCache(cacheKey, rows);
      setError(null);
    } catch (err: unknown) {
      // 3. On network failure, serve the expired cache if one exists
      // (same policy as useFetch); a miss here surfaces the error.
      const fallback = (cacheKey ? getFromCache<Costalero[]>(cacheKey) : null) ?? costaleros;
      if (fallback) {
        setCostaleros(fallback);
        setError(null); // cache served — no error exposed to user
      } else {
        setCostaleros([]);
        setError(err instanceof Error ? err.message : 'No se pudo conectar');
      }
    } finally {
      setLoading(false);
    }
    // `costaleros` is only read as the fallback snapshot; excluding it from
    // the deps keeps `fetchData` stable across renders (same rationale as
    // useFetch's serialized deps).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (roleReady) fetchData();
  }, [roleReady, fetchData]);

  // When role is not ready, surface loading state to the caller
  const effectiveLoading = !roleReady || loading;

  return { costaleros, loading: effectiveLoading, error, refetch: fetchData };
}
