// Pure statistics computation for the dashboard ESTADÍSTICAS section.
// All values refer to the ACTIVE season; the legacy `costaleros` columns no
// longer exist, so membership comes from `costalero_temporada` and attendance
// from `asistencias` joined through `eventos.temporada_id`.

export interface EventoAsistenciaStats {
  eventoId: string;
  titulo: string;
  fechaInicio: string;
  presentes: number;
  registrados: number;
  porcentaje: number;
}

export interface CuadrillaStats {
  altas: number;
  bajas: number;
  total: number;
}

export interface AsistenciaStats {
  presentes: number;
  registrados: number;
  /** Average of the per-event percentages (S6): every event weighs the same. */
  porcentaje: number;
  porEvento: EventoAsistenciaStats[];
}

export interface Stats {
  eventosPendientes: number;
  asistencias: AsistenciaStats;
  cuadrilla: CuadrillaStats;
}

export const EMPTY_STATS: Stats = {
  eventosPendientes: 0,
  asistencias: { presentes: 0, registrados: 0, porcentaje: 0, porEvento: [] },
  cuadrilla: { altas: 0, bajas: 0, total: 0 },
};

export interface EventoRef {
  id: string;
  titulo: string;
  fecha_inicio: string;
}

/**
 * Build the per-event attendance block (S5). Returns null when the event has
 * no attendance rows at all — such events must not appear (S4).
 * `presentes` counts estado = 'presente'; `registrados` is every row.
 */
export function buildEventoAsistencia(
  evento: EventoRef,
  asistencias: { estado: string }[]
): EventoAsistenciaStats | null {
  const registrados = asistencias.length;
  if (registrados === 0) return null;
  const presentes = asistencias.filter((a) => a.estado === 'presente').length;
  return {
    eventoId: evento.id,
    titulo: evento.titulo,
    fechaInicio: evento.fecha_inicio,
    presentes,
    registrados,
    porcentaje: Math.round((presentes / registrados) * 100),
  };
}

/**
 * General block plus the per-event list (S3/S6). The general percentage is
 * the plain average of the per-event percentages, not of the raw rows.
 */
export function buildAsistenciaStats(porEvento: EventoAsistenciaStats[]): AsistenciaStats {
  const presentes = porEvento.reduce((acc, e) => acc + e.presentes, 0);
  const registrados = porEvento.reduce((acc, e) => acc + e.registrados, 0);
  const porcentaje =
    porEvento.length === 0
      ? 0
      : Math.round(porEvento.reduce((acc, e) => acc + e.porcentaje, 0) / porEvento.length);
  return { presentes, registrados, porcentaje, porEvento };
}

/**
 * Squad card for the active season (S7): 'activo' = altas, 'baja' = bajas,
 * total = every membership row of the season.
 */
export function buildCuadrillaStats(members: { estado: string | null }[]): CuadrillaStats {
  let altas = 0;
  let bajas = 0;
  for (const m of members) {
    if (m.estado === 'activo') altas += 1;
    else if (m.estado === 'baja') bajas += 1;
  }
  return { altas, bajas, total: members.length };
}

/**
 * Guard for the persisted `dashboard_stats` cache entry: an older session may
 * have stored the previous shape (totalCostaleros + scalar asistencias),
 * which would crash the new render if adopted blindly.
 */
export function isCachedStats(value: unknown): value is Stats {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  const asistencias = v.asistencias as Record<string, unknown> | undefined;
  const cuadrilla = v.cuadrilla as Record<string, unknown> | undefined;
  return (
    typeof v.eventosPendientes === 'number' &&
    !!asistencias &&
    typeof asistencias.porcentaje === 'number' &&
    Array.isArray(asistencias.porEvento) &&
    !!cuadrilla &&
    typeof cuadrilla.altas === 'number' &&
    typeof cuadrilla.bajas === 'number' &&
    typeof cuadrilla.total === 'number'
  );
}
