/**
 * @jest-environment node
 *
 * S1: el middleware de auth no puede interceptar /api. Las rutas de API se
 * autentican con Bearer, no con cookie de Supabase; si el matcher las captura
 * responde 307 → /login y el consumidor recibe HTML en vez de JSON.
 */
import { config } from '@/middleware';

/** Aproxima el matcher de Next.js (la entrada es una regex anclada al pathname). */
const matcherMatches = (pathname: string) =>
  config.matcher.some((pattern) => new RegExp(`^${pattern}$`).test(pathname));

describe('middleware matcher', () => {
  it('no intercepta /api/costaleros', () => {
    expect(matcherMatches('/api/costaleros')).toBe(false);
  });

  it('no intercepta ningún endpoint de /api', () => {
    expect(matcherMatches('/api/temporada-activa')).toBe(false);
    expect(matcherMatches('/api')).toBe(false);
  });

  it('no excluye por prefijo crudo: /apifoo sigue pasando por el middleware', () => {
    // El token es `api/` + `api$`, no `api` a secas: si no, cualquier ruta
    // hermana (`/apifoo`, `/apidocs`) quedaría fuera de la protección.
    expect(matcherMatches('/apifoo')).toBe(true);
    expect(matcherMatches('/apidocs')).toBe(true);
  });

  it('sigue protegiendo las páginas del dashboard', () => {
    expect(matcherMatches('/dashboard')).toBe(true);
    expect(matcherMatches('/cuadrilla')).toBe(true);
    expect(matcherMatches('/eventos/123/asistentes')).toBe(true);
  });

  it('sigue dejando pasar los estáticos', () => {
    expect(matcherMatches('/_next/static/chunk.js')).toBe(false);
    expect(matcherMatches('/favicon.ico')).toBe(false);
  });
});
