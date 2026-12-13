/**
 * @jest-environment node
 *
 * Regression probes from independent verification (S2/S3/S4/S5, T1):
 * fail-closed auth, hash-only credentials, env-only multi-consumer lifecycle,
 * the season-scoped response contract, and middleware scope.
 *
 * The membership select string is the contract defined in T2 (spec
 * odd/tasks/costaleros-por-temporada.md, S6): it deliberately replaces the
 * pre-season baseline of commit 2d296b8 — the nine contract fields keep their
 * names and order in the response, and `rol` is appended as an additive field.
 */
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/costaleros/route';
import { authenticateApiRequest } from '@/lib/api-auth';
import { config } from '@/middleware';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const createClientMock = createClient as unknown as jest.Mock;
const sha256 = (v: string) =>
  require('crypto').createHash('sha256').update(v, 'utf8').digest('hex');

// Contrato T2: pertenencia de la temporada + identidad embebida. `user_id`
// alimenta el join en memoria con `cargos`; ningún campo embebido sale del
// orden del contrato en la respuesta.
const MEMBERSHIP_SELECT =
  'trabajadera, puesto, puesto_secundario, puntuacion_total, rol, costaleros(id, nombre, apellidos, apodo, email, user_id)';
const CARGOS_SELECT = 'user_id, email, cargo';

let ipCounter = 0;
const req = (auth?: string, ip?: string) =>
  new Request('http://localhost:3000/api/costaleros', {
    headers: {
      'x-forwarded-for': ip ?? `10.9.9.${++ipCounter}`,
      ...(auth ? { Authorization: auth } : {}),
    },
  });

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

type FakeBuilder = {
  select: jest.Mock;
  eq: jest.Mock;
  maybeSingle: jest.Mock;
};

/** Builder PostgREST simulado: select/eq encadenan; el builder es awaitable. */
function makeBuilder(result: QueryResult): FakeBuilder {
  const builder: Record<string, unknown> = {};
  const self = () => builder;
  builder.select = jest.fn(self);
  builder.eq = jest.fn(self);
  builder.maybeSingle = jest.fn(async () => result);
  builder.then = (
    onFulfilled: (r: QueryResult) => unknown,
    onRejected?: (e: unknown) => unknown,
  ) => Promise.resolve(result).then(onFulfilled, onRejected);
  return builder as unknown as FakeBuilder;
}

/** Mock de `from(table)` por tabla, con resultados configurables. */
function mockTables({
  temporadas = { data: { id: 't-activa' }, error: null },
  costalero_temporada = { data: [{ id: 1 }], error: null },
  cargos = { data: [], error: null },
}: Record<string, QueryResult> = {}) {
  const builders: Record<string, FakeBuilder> = {
    temporadas: makeBuilder(temporadas),
    costalero_temporada: makeBuilder(costalero_temporada),
    cargos: makeBuilder(cargos),
  };
  const from = jest.fn((table: string) => {
    if (!builders[table]) throw new Error(`tabla no esperada en la consulta: ${table}`);
    return builders[table];
  });
  createClientMock.mockReturnValue({ from });
  return builders;
}

let builders: Record<string, FakeBuilder>;

beforeEach(() => {
  ipCounter = 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sk-test';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co';
  process.env.API_SECRET_KEY = 'legacy-secret';
  delete process.env.API_CLIENTS;
  createClientMock.mockReset();
  builders = mockTables();
});

describe('S2 fail-closed', () => {
  it('401 when no credentials are configured at all', async () => {
    delete process.env.API_SECRET_KEY;
    delete process.env.API_CLIENTS;

    expect((await GET(req('Bearer anything'))).status).toBe(401);
  });

  it('401 when only malformed API_CLIENTS entries exist', async () => {
    delete process.env.API_SECRET_KEY;
    process.env.API_CLIENTS = 'basura, sin-hash=x, =, app=not-a-hash';

    expect((await GET(req('Bearer not-a-hash'))).status).toBe(401);
  });

  it('a raw secret stored in API_CLIENTS never authenticates', () => {
    process.env.API_CLIENTS = 'app=raw-secret-value';

    expect(authenticateApiRequest(req('Bearer raw-secret-value')).ok).toBe(false);
    expect(authenticateApiRequest(req(`Bearer ${sha256('raw-secret-value')}`)).ok).toBe(false);
  });

  it('rejects an empty Bearer value and a lowercase scheme', () => {
    expect(authenticateApiRequest(req('Bearer ')).ok).toBe(false);
    expect(authenticateApiRequest(req('Bearer    ')).ok).toBe(false);
    expect(authenticateApiRequest(req('bearer legacy-secret')).ok).toBe(false);
  });
});

describe('S3 multi-consumer via environment only', () => {
  it('a third app added purely by env is accepted, and revoking drops it', () => {
    process.env.API_CLIENTS = `a=${sha256('ta')},b=${sha256('tb')},third=${sha256('tc')}`;
    expect(authenticateApiRequest(req('Bearer tc'))).toEqual({ ok: true, client: 'third' });

    process.env.API_CLIENTS = `a=${sha256('ta')},b=${sha256('tb')}`;
    expect(authenticateApiRequest(req('Bearer tc')).ok).toBe(false);
  });

  it('a client later in the list still matches (the loop runs every entry)', () => {
    process.env.API_CLIENTS = `first=${sha256('zzz')},second=${sha256('match')}`;

    expect(authenticateApiRequest(req('Bearer match'))).toEqual({ ok: true, client: 'second' });
  });
});

describe('S4 season-scoped contract (T2 replaces the 2d296b8 baseline)', () => {
  it('selects the membership fields plus embedded identity, and the cargos link', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;

    const res = await GET(req('Bearer ta'));

    expect(res.status).toBe(200);
    expect(builders['costalero_temporada'].select.mock.calls[0][0]).toBe(MEMBERSHIP_SELECT);
    // `cargos` se consulta aparte: no hay FK cargos→costaleros que PostgREST
    // pueda embeber, así que el rol de staff se resuelve en memoria.
    expect(builders['cargos'].select.mock.calls[0][0]).toBe(CARGOS_SELECT);
    // El mock devuelve una fila sin `costaleros` embebido: la ruta la ignora.
    await expect(res.json()).resolves.toEqual([]);
  });

  it('maps membership + identity into the contract fields, rol appended', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;
    mockTables({
      costalero_temporada: {
        data: [
          {
            trabajadera: 3,
            puesto: 'Fijador Izq',
            puesto_secundario: 'Patero Der',
            puntuacion_total: 12.5,
            rol: 'costalero',
            costaleros: {
              id: 'c-1',
              nombre: 'Juan',
              apellidos: 'Pérez',
              apodo: 'El Rubio',
              email: 'juan@ejemplo.com',
              user_id: null,
            },
          },
        ],
        error: null,
      },
    });

    const res = await GET(req('Bearer ta'));

    await expect(res.json()).resolves.toEqual([
      {
        id: 'c-1',
        nombre: 'Juan',
        apellidos: 'Pérez',
        apodo: 'El Rubio',
        trabajadera: 3,
        puesto: 'Fijador Izq',
        puesto_secundario: 'Patero Der',
        email: 'juan@ejemplo.com',
        puntuacion_total: 12.5,
        rol: 'costalero',
      },
    ]);
  });

  it('filters by estado=activo only', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;

    await GET(req('Bearer ta'));

    expect(builders['costalero_temporada'].eq).toHaveBeenCalledWith('estado', 'activo');
  });

  it('filters by the resolved active season', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;

    await GET(req('Bearer ta'));

    expect(builders['temporadas'].eq).toHaveBeenCalledWith('activa', true);
    expect(builders['costalero_temporada'].eq).toHaveBeenCalledWith('temporada_id', 't-activa');
  });
});

describe('S5 no silent empty 200', () => {
  it('a database error resolves to an explicit 500 carrying the message', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;
    mockTables({
      costalero_temporada: { data: null, error: { message: 'boom' } },
    });

    const res = await GET(req('Bearer ta'));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: 'Error al obtener datos: boom' });
  });
});

describe('T1 middleware scope', () => {
  const matches = (p: string) => config.matcher.some((pat) => new RegExp(`^${pat}$`).test(p));

  it('excludes /api paths and still protects pages', () => {
    expect(matches('/api/costaleros')).toBe(false);
    expect(matches('/api')).toBe(false);
    expect(matches('/dashboard')).toBe(true);
  });

  it('does not exclude sibling prefixes that merely start with "api"', () => {
    expect(matches('/apifoo')).toBe(true);
    expect(matches('/apidocs')).toBe(true);
  });
});
