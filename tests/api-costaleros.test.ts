/**
 * @jest-environment node
 *
 * T2 (S6): /api/costaleros sirve la PERTENENCIA de una temporada
 * (`costalero_temporada` unida a la identidad `costaleros`), no las columnas
 * por temporada de `costaleros`. El contrato de 9 campos se conserva tal cual
 * y se agrega `rol` (campo aditivo): rol de staff de `cargos` si la persona lo
 * tiene, si no `costalero_temporada.rol`.
 */
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/costaleros/route';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const SERVICE_KEY = 'service-role-de-prueba';
const ANON_KEY = 'anon-key-publica';
const SUPABASE_URL = 'https://proyecto.supabase.co';
const ACTIVE_TEMPORADA_ID = '44444444-4444-4444-4444-444444444444';
const REQUESTED_TEMPORADA_ID = '55555555-5555-5555-5555-555555555555';

// Orden exacto del contrato: los 9 campos históricos y `rol` agregado al final.
const EXPECTED_FIELDS = [
  'id',
  'nombre',
  'apellidos',
  'apodo',
  'trabajadera',
  'puesto',
  'puesto_secundario',
  'email',
  'puntuacion_total',
  'rol',
];

// Filas tal como las devuelve el embed de `costalero_temporada`:
// pertenencia en el nivel superior, identidad en `costaleros`.
const MEMBERSHIP_ROWS = [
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
  {
    trabajadera: 1,
    puesto: 'Contragolpes Der',
    puesto_secundario: null,
    puntuacion_total: 40,
    rol: 'costalero',
    costaleros: {
      id: 'c-2',
      nombre: 'Ana',
      apellidos: 'Gómez',
      apodo: null,
      email: 'ana@ejemplo.com',
      user_id: 'u-ana',
    },
  },
];

// c-2 es staff según `cargos`; su rol de temporada debe quedar desplazado (S6).
const CARGO_ROWS = [
  { user_id: 'u-ana', email: 'ana@ejemplo.com', cargo: 'capataz' },
];

const createClientMock = createClient as unknown as jest.Mock;
let ipCounter = 0;

interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

/**
 * Builder PostgREST simulado: `.select()/.eq()/.limit()` encadenan y el propio
 * builder es awaitable; `.maybeSingle()` resuelve directo. Los jest.fn de cada
 * método permiten inspeccionar la consulta real que armó la ruta.
 */
function makeBuilder(result: QueryResult) {
  const builder: Record<string, unknown> = {};
  const self = () => builder;
  builder.select = jest.fn(self);
  builder.eq = jest.fn(self);
  builder.limit = jest.fn(self);
  builder.maybeSingle = jest.fn(async () => result);
  builder.then = (onFulfilled: (r: QueryResult) => unknown, onRejected?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(onFulfilled, onRejected);
  return builder as {
    select: jest.Mock;
    eq: jest.Mock;
    limit: jest.Mock;
    maybeSingle: jest.Mock;
  };
}

let temporadaBuilder: ReturnType<typeof makeBuilder>;
let membershipBuilder: ReturnType<typeof makeBuilder>;
let cargosBuilder: ReturnType<typeof makeBuilder>;
let fromMock: jest.Mock;

const buildRequest = (
  authorization?: string,
  forcedIp?: string,
  url = 'http://localhost:3000/api/costaleros',
) =>
  new Request(url, {
    headers: {
      'x-forwarded-for': forcedIp ?? `10.0.0.${++ipCounter}`,
      ...(authorization ? { Authorization: authorization } : {}),
    },
  });

const authedUrl = (query: string) => `http://localhost:3000/api/costaleros?${query}`;

const sha256 = (value: string) =>
  require('crypto').createHash('sha256').update(value, 'utf8').digest('hex');

/** Configura `from(table)` con los resultados esperados por tabla. */
function wireTables({
  temporada = { data: { id: ACTIVE_TEMPORADA_ID }, error: null },
  membership = { data: MEMBERSHIP_ROWS, error: null },
  cargos = { data: CARGO_ROWS, error: null },
}: {
  temporada?: QueryResult;
  membership?: QueryResult;
  cargos?: QueryResult;
} = {}) {
  temporadaBuilder = makeBuilder(temporada);
  membershipBuilder = makeBuilder(membership);
  cargosBuilder = makeBuilder(cargos);
  fromMock = jest.fn((table: string) => {
    if (table === 'temporadas') return temporadaBuilder;
    if (table === 'costalero_temporada') return membershipBuilder;
    if (table === 'cargos') return cargosBuilder;
    throw new Error(`tabla no esperada en la consulta: ${table}`);
  });
  createClientMock.mockReturnValue({ from: fromMock });
}

beforeEach(() => {
  ipCounter = 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  process.env.API_SECRET_KEY = 'token-legacy-de-prueba';
  process.env.API_CLIENTS = `irelevos=${sha256('token-irelevos')}`;

  createClientMock.mockReset();
  wireTables();
});

describe('GET /api/costaleros — autenticación', () => {
  it('devuelve 401 sin Authorization y no toca la base de datos', async () => {
    const res = await GET(buildRequest());

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({
      error: 'No autorizado. Se requiere un token válido.',
    });
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('devuelve 401 con un token inválido', async () => {
    const res = await GET(buildRequest('Bearer token-basura'));

    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: 'No autorizado. Token inválido.' });
  });

  it('acepta una credencial nombrada de API_CLIENTS', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(200);
  });
});

describe('GET /api/costaleros — acceso a datos', () => {
  it('lee con la service role key, nunca con la anon key', async () => {
    await GET(buildRequest('Bearer token-irelevos'));

    expect(createClientMock).toHaveBeenCalledTimes(1);
    const [, usedKey] = createClientMock.mock.calls[0];
    expect(usedKey).toBe(SERVICE_KEY);
    expect(usedKey).not.toBe(ANON_KEY);
  });

  it('consulta la pertenencia de la temporada, no las columnas de costaleros', async () => {
    await GET(buildRequest('Bearer token-irelevos'));

    expect(fromMock).toHaveBeenCalledWith('costalero_temporada');
    expect(fromMock).not.toHaveBeenCalledWith('costaleros');
    expect(membershipBuilder.eq).toHaveBeenCalledWith('temporada_id', ACTIVE_TEMPORADA_ID);
    expect(membershipBuilder.eq).toHaveBeenCalledWith('estado', 'activo');
  });

  it('resuelve la temporada activa con el filtro canónico', async () => {
    await GET(buildRequest('Bearer token-irelevos'));

    expect(fromMock).toHaveBeenCalledWith('temporadas');
    expect(temporadaBuilder.eq).toHaveBeenCalledWith('activa', true);
  });

  it('un ?temporada=<uuid> explícito pide esa temporada y salta el lookup de la activa', async () => {
    const res = await GET(
      buildRequest('Bearer token-irelevos', undefined, authedUrl(`temporada=${REQUESTED_TEMPORADA_ID}`)),
    );

    expect(res.status).toBe(200);
    expect(fromMock).not.toHaveBeenCalledWith('temporadas');
    expect(membershipBuilder.eq).toHaveBeenCalledWith('temporada_id', REQUESTED_TEMPORADA_ID);
    expect(membershipBuilder.eq).toHaveBeenCalledWith('estado', 'activo');
  });

  it('ignora parámetros desconocidos como ?select=* (consumidor real)', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos', undefined, authedUrl('select=*\&otro=1')));

    expect(res.status).toBe(200);
    // Sin ?temporada manda la activa, como siempre.
    expect(fromMock).toHaveBeenCalledWith('temporadas');
    expect(membershipBuilder.eq).toHaveBeenCalledWith('temporada_id', ACTIVE_TEMPORADA_ID);
  });

  it('devuelve las filas reales con el contrato completo (no un array vacío)', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos'));

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(2);
    expect(Object.keys(body[0])).toEqual(EXPECTED_FIELDS);
  });

  it('conserva el contrato: id de identidad y campos de la pertenencia, con rol al final', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos'));

    const body = await res.json();
    expect(body[0]).toEqual({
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
    });
  });

  it('el rol de staff de cargos desplaza al rol de la pertenencia', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos'));

    const body = await res.json();
    expect(body[1]).toEqual(
      expect.objectContaining({ id: 'c-2', email: 'ana@ejemplo.com', rol: 'capataz' }),
    );
  });

  it('sin user_id, el staff se vincula por email (legacy de cargos)', async () => {
    wireTables({
      cargos: { data: [{ user_id: null, email: 'Ana@ejemplo.com ', cargo: 'auxiliar' }], error: null },
    });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    const body = await res.json();
    expect(body[1].rol).toBe('auxiliar');
    expect(body[0].rol).toBe('costalero');
  });

  it('si no hay fila de cargos, el rol sale de la pertenencia de temporada', async () => {
    wireTables({ cargos: { data: [], error: null } });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    const body = await res.json();
    expect(body.map((r: { rol: string }) => r.rol)).toEqual(['costalero', 'costalero']);
  });

  it('no cachea la respuesta', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.headers.get('cache-control')).toContain('no-store');
  });
});

describe('GET /api/costaleros — fallo ruidoso', () => {
  it('devuelve 500 si falta SUPABASE_SERVICE_ROLE_KEY y no un 200 vacío', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
    expect(Array.isArray(body)).toBe(false);
  });

  it('devuelve 500 si la consulta de pertenencia falla', async () => {
    wireTables({ membership: { data: null, error: { message: 'permission denied' } } });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Error al obtener datos: permission denied',
    });
  });

  it('devuelve 500 si la consulta de cargos falla', async () => {
    wireTables({ cargos: { data: null, error: { message: 'cargos caído' } } });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Error al obtener datos: cargos caído',
    });
  });

  it('devuelve 500 si la consulta de temporadas falla', async () => {
    wireTables({ temporada: { data: null, error: { message: 'temporadas caído' } } });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Error al obtener datos: temporadas caído',
    });
  });

  it('sin temporada activa y sin ?temporada falla explícito, nunca 200 con []', async () => {
    wireTables({ temporada: { data: null, error: null } });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'No hay una temporada activa configurada.',
    });
    expect(fromMock).not.toHaveBeenCalledWith('costalero_temporada');
  });
});

describe('GET /api/costaleros — rate limit por cliente', () => {
  it('corta al superar el límite por credencial con 429', async () => {
    // Credencial dedicada: el contador por cliente es global al proceso, así
    // que el burst no debe compartirlo con los tests anteriores.
    process.env.API_CLIENTS = `burst=${sha256('token-burst')}`;

    const sameIp = '192.168.77.1';
    const results: number[] = [];
    for (let i = 0; i < 61; i++) {
      const res = await GET(buildRequest('Bearer token-burst', sameIp));
      results.push(res.status);
    }

    expect(results.slice(0, 60).every((s) => s === 200)).toBe(true);
    expect(results[60]).toBe(429);
  });
});

describe('GET /api/costaleros — parámetro temporada', () => {
  it('rechaza con 400 un temporada que no es UUID y no toca la base', async () => {
    const res = await GET(
      buildRequest(
        'Bearer token-legacy-de-prueba',
        undefined,
        'http://localhost:3000/api/costaleros?temporada=no-es-uuid'
      )
    );

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: 'El parámetro temporada no es un UUID válido.',
    });
    expect(createClientMock).not.toHaveBeenCalled();
  });
});
