/**
 * @jest-environment node
 *
 * S1/S2/S5 aplicado al endpoint hermano: misma credencial de API, lectura con
 * service role key y fallo ruidoso en vez de un 500 que culpaba a los datos.
 */
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/temporada-activa/route';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const SERVICE_KEY = 'service-role-de-prueba';
const ANON_KEY = 'anon-key-publica';
const TEMPORADA = { id: 't-1', nombre: '2026', activa: true };

const createClientMock = createClient as unknown as jest.Mock;
let singleMock: jest.Mock;
let ipCounter = 0;

const buildRequest = (authorization?: string) =>
  new Request('http://localhost:3000/api/temporada-activa', {
    headers: {
      'x-forwarded-for': `10.1.0.${++ipCounter}`,
      ...(authorization ? { Authorization: authorization } : {}),
    },
  });

beforeEach(() => {
  ipCounter = 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = SERVICE_KEY;
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://proyecto.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = ANON_KEY;
  process.env.API_SECRET_KEY = 'token-legacy-de-prueba';
  delete process.env.API_CLIENTS;

  singleMock = jest.fn(async () => ({ data: TEMPORADA, error: null }));
  const eqMock = jest.fn(() => ({ single: singleMock }));
  const selectMock = jest.fn(() => ({ eq: eqMock }));
  createClientMock.mockReset();
  createClientMock.mockReturnValue({ from: jest.fn(() => ({ select: selectMock })) });
});

describe('GET /api/temporada-activa', () => {
  it('devuelve 401 sin token', async () => {
    const res = await GET(buildRequest());

    expect(res.status).toBe(401);
  });

  it('lee con la service role key, nunca con la anon key', async () => {
    await GET(buildRequest('Bearer token-legacy-de-prueba'));

    const [, usedKey] = createClientMock.mock.calls[0];
    expect(usedKey).toBe(SERVICE_KEY);
    expect(usedKey).not.toBe(ANON_KEY);
  });

  it('devuelve la temporada activa', async () => {
    const res = await GET(buildRequest('Bearer token-legacy-de-prueba'));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual(TEMPORADA);
  });

  it('devuelve 500 explícito si falta SUPABASE_SERVICE_ROLE_KEY', async () => {
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const res = await GET(buildRequest('Bearer token-legacy-de-prueba'));

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toMatch(/SUPABASE_SERVICE_ROLE_KEY/);
  });
});
