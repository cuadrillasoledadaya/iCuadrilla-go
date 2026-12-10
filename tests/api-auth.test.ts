/**
 * @jest-environment node
 *
 * Credenciales de API por aplicación consumidora.
 * S2/S3: el secreto nunca vive en el repositorio (solo su SHA-256) y sumar una
 * aplicación nueva no requiere tocar código.
 */
import { authenticateApiRequest, listApiClients } from '@/lib/api-auth';

const sha256 = (value: string) =>
  require('crypto').createHash('sha256').update(value, 'utf8').digest('hex');

const TOKEN_IRELEVOS = 'token-de-irelevos';
const TOKEN_CUADRILLA_APP = 'token-de-otra-app';
const LEGACY_TOKEN = 'token-legacy';

const request = (authorization?: string) =>
  new Request('http://localhost:3000/api/costaleros', {
    headers: authorization ? { Authorization: authorization } : {},
  });

describe('listApiClients', () => {
  beforeEach(() => {
    delete process.env.API_CLIENTS;
    delete process.env.API_SECRET_KEY;
  });

  it('parsea varias credenciales nombradas separadas por coma', () => {
    process.env.API_CLIENTS = `irelevos=${sha256(TOKEN_IRELEVOS)},otra-app=${sha256(TOKEN_CUADRILLA_APP)}`;

    const clients = listApiClients();

    expect(clients.map((c) => c.name)).toEqual(['irelevos', 'otra-app']);
  });

  it('ignora entradas malformadas sin romper el resto', () => {
    process.env.API_CLIENTS = `basura,sin-hash=x,irelevos=${sha256(TOKEN_IRELEVOS)}`;

    const clients = listApiClients();

    expect(clients.map((c) => c.name)).toEqual(['irelevos']);
  });

  it('expone API_SECRET_KEY como cliente legacy para no romper iRelevos', () => {
    process.env.API_SECRET_KEY = LEGACY_TOKEN;

    const clients = listApiClients();

    expect(clients.map((c) => c.name)).toEqual(['legacy']);
  });
});

describe('authenticateApiRequest', () => {
  beforeEach(() => {
    process.env.API_CLIENTS = `irelevos=${sha256(TOKEN_IRELEVOS)},otra-app=${sha256(TOKEN_CUADRILLA_APP)}`;
    process.env.API_SECRET_KEY = LEGACY_TOKEN;
  });

  it('rechaza cuando falta la cabecera Authorization', () => {
    const result = authenticateApiRequest(request());

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });

  it('rechaza un esquema que no sea Bearer', () => {
    const result = authenticateApiRequest(request(`Basic ${TOKEN_IRELEVOS}`));

    expect(result.ok).toBe(false);
  });

  it('acepta el token de la primera aplicación', () => {
    const result = authenticateApiRequest(request(`Bearer ${TOKEN_IRELEVOS}`));

    expect(result).toEqual({ ok: true, client: 'irelevos' });
  });

  it('acepta el token de una segunda aplicación (multi-consumidor)', () => {
    const result = authenticateApiRequest(request(`Bearer ${TOKEN_CUADRILLA_APP}`));

    expect(result).toEqual({ ok: true, client: 'otra-app' });
  });

  it('sigue aceptando API_SECRET_KEY como legacy', () => {
    const result = authenticateApiRequest(request(`Bearer ${LEGACY_TOKEN}`));

    expect(result).toEqual({ ok: true, client: 'legacy' });
  });

  it('rechaza un token que no está en la lista', () => {
    const result = authenticateApiRequest(request('Bearer token-que-no-existe'));

    expect(result.ok).toBe(false);
  });

  it('no acepta el hash como si fuera el token', () => {
    const result = authenticateApiRequest(request(`Bearer ${sha256(TOKEN_IRELEVOS)}`));

    expect(result.ok).toBe(false);
  });

  it('falla cerrado cuando no hay ninguna credencial configurada', () => {
    delete process.env.API_CLIENTS;
    delete process.env.API_SECRET_KEY;

    const result = authenticateApiRequest(request('Bearer cualquier-cosa'));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.response.status).toBe(401);
  });
});
