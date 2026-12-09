/**
 * @jest-environment node
 *
 * Regression probes from independent verification (S2/S3/S4/S5, T1):
 * fail-closed auth, hash-only credentials, env-only multi-consumer lifecycle,
 * baseline-identical response contract, and middleware scope.
 *
 * The baseline select string is the one the endpoint used at commit 2d296b8,
 * before this change: the response contract must stay byte-identical for
 * existing consumers.
 */
import { createClient } from '@supabase/supabase-js';
import { GET } from '@/app/api/costaleros/route';
import { authenticateApiRequest } from '@/lib/api-auth';
import { config } from '@/middleware';

jest.mock('@supabase/supabase-js', () => ({ createClient: jest.fn() }));

const createClientMock = createClient as unknown as jest.Mock;
const sha256 = (v: string) =>
  require('crypto').createHash('sha256').update(v, 'utf8').digest('hex');

const BASELINE_SELECT =
  'id, nombre, apellidos, apodo, trabajadera, puesto, puesto_secundario, email, puntuacion_total';

let ipCounter = 0;
const req = (auth?: string, ip?: string) =>
  new Request('http://localhost:3000/api/costaleros', {
    headers: {
      'x-forwarded-for': ip ?? `10.9.9.${++ipCounter}`,
      ...(auth ? { Authorization: auth } : {}),
    },
  });

beforeEach(() => {
  ipCounter = 0;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sk-test';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co';
  process.env.API_SECRET_KEY = 'legacy-secret';
  delete process.env.API_CLIENTS;
  createClientMock.mockReset();
  createClientMock.mockReturnValue({
    from: () => ({ select: () => ({ eq: async () => ({ data: [{ id: 1 }], error: null }) }) }),
  });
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

describe('S4 contract against baseline 2d296b8', () => {
  it('selects exactly the baseline field list, in order', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;
    const selectMock = jest.fn((_fields: string) => ({
      eq: async () => ({ data: [{ id: 1 }], error: null }),
    }));
    createClientMock.mockReturnValue({ from: () => ({ select: selectMock }) });

    const res = await GET(req('Bearer ta'));

    expect(res.status).toBe(200);
    expect(selectMock.mock.calls[0][0]).toBe(BASELINE_SELECT);
    await expect(res.json()).resolves.toEqual([{ id: 1 }]);
  });

  it('filters by estado=activo only', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;
    const eqMock = jest.fn(async () => ({ data: [], error: null }));
    createClientMock.mockReturnValue({ from: () => ({ select: () => ({ eq: eqMock }) }) });

    await GET(req('Bearer ta'));

    expect(eqMock).toHaveBeenCalledWith('estado', 'activo');
  });
});

describe('S5 no silent empty 200', () => {
  it('a database error resolves to an explicit 500 carrying the message', async () => {
    process.env.API_CLIENTS = `a=${sha256('ta')}`;
    createClientMock.mockReturnValue({
      from: () => ({
        select: () => ({ eq: async () => ({ data: null, error: { message: 'boom' } }) }),
      }),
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
