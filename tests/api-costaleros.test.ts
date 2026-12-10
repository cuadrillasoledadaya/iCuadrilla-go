/**
 * @jest-environment node
 *
 * S1/S2/S5: la ruta debe leer con la service role key (bypass de RLS controlado
 * por servidor), mantener el contrato de respuesta y fallar de forma ruidosa
 * en vez de devolver 200 con [].
 */
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/costaleros/route';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const SERVICE_KEY = 'service-role-de-prueba';
const ANON_KEY = 'anon-key-publica';
const SUPABASE_URL = 'https://proyecto.supabase.co';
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
];
const ROWS = [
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
  },
];

const createClientMock = createClient as unknown as jest.Mock;
let eqMock: jest.Mock;
let selectMock: jest.Mock;
let fromMock: jest.Mock;
let ipCounter = 0;

/** Cada request usa una IP distinta para aislar el limiter entre tests. */
const buildRequest = (authorization?: string, forcedIp?: string) =>
  new Request('http://localhost:3000/api/costaleros', {
    headers: {
      'x-forwarded-for': forcedIp ?? `10.0.0.${++ipCounter}`,
      ...(authorization ? { Authorization: authorization } : {}),
    },
  });

const sha256 = (value: string) =>
  require('crypto').createHash('sha256').update(value, 'utf8').digest('hex');

beforeEach(() => {
  ipCounter = 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = SUPABASE_URL;
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  process.env.API_SECRET_KEY = 'token-legacy-de-prueba';
  process.env.API_CLIENTS = `irelevos=${sha256('token-irelevos')}`;

  eqMock = jest.fn(async () => ({ data: ROWS, error: null }));
  selectMock = jest.fn(() => ({ eq: eqMock }));
  fromMock = jest.fn(() => ({ select: selectMock }));
  createClientMock.mockReset();
  createClientMock.mockReturnValue({ from: fromMock });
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

  it('consulta la tabla costaleros filtrando solo activos', async () => {
    await GET(buildRequest('Bearer token-irelevos'));

    expect(fromMock).toHaveBeenCalledWith('costaleros');
    expect(eqMock).toHaveBeenCalledWith('estado', 'activo');
  });

  it('devuelve las filas reales con el contrato completo (no un array vacío)', async () => {
    const res = await GET(buildRequest('Bearer token-irelevos'));

    const body = await res.json();
    expect(res.status).toBe(200);
    expect(Array.isArray(body)).toBe(true);
    expect(body).toHaveLength(1);
    expect(Object.keys(body[0]).sort()).toEqual([...EXPECTED_FIELDS].sort());
    expect(body[0]).toEqual(ROWS[0]);
    expect(selectMock.mock.calls[0][0]).toEqual(expect.stringContaining('puntuacion_total'));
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

  it('devuelve 500 si Supabase responde con error', async () => {
    eqMock.mockResolvedValueOnce({ data: null, error: { message: 'permission denied' } });

    const res = await GET(buildRequest('Bearer token-irelevos'));

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      error: 'Error al obtener datos: permission denied',
    });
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
