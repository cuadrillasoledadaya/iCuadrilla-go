import { createHash, timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';

/**
 * Credenciales de API por aplicación consumidora.
 *
 * El secreto real nunca se guarda en el entorno del servidor: `API_CLIENTS`
 * contiene `nombre=<sha256 hex>` por aplicación, separadas por coma. Así el
 * archivo de entorno no otorga acceso directo si se filtra, y revocar una
 * aplicación es borrar su entrada sin tocar código.
 *
 * `API_SECRET_KEY` se mantiene como cliente `legacy` (hasheado en memoria) para
 * no romper consumidores que todavía usan el esquema anterior.
 */

export type ApiAuthResult =
  | { ok: true; client: string }
  | { ok: false; response: NextResponse };

export interface ApiClient {
  name: string;
  keyHash: Buffer;
}

const ERROR_MISSING_TOKEN = 'No autorizado. Se requiere un token válido.';
const ERROR_INVALID_TOKEN = 'No autorizado. Token inválido.';

const BEARER_PREFIX = 'Bearer ';
const SHA256_HEX = /^[a-f0-9]{64}$/i;

// Política de límites compartida por todos los endpoints de API: el límite por
// IP frena el abuso anónimo antes de tocar la base de datos, el límite por
// credencial es el que protege a cada aplicación consumidora.
export const API_IP_LIMIT = { limit: 100, windowMs: 60_000 };
export const API_CLIENT_LIMIT = { limit: 60, windowMs: 60_000 };

export const ERROR_TOO_MANY_REQUESTS = 'Demasiadas peticiones. Inténtelo más tarde.';

const sha256 = (value: string): Buffer =>
  createHash('sha256').update(value, 'utf8').digest();

const unauthorized = (error: string) => NextResponse.json({ error }, { status: 401 });

/**
 * Credenciales configuradas en el entorno. Se parsea en cada llamada: el costo
 * es despreciable frente a la consulta y evita estado cacheado obsoleto.
 */
export function listApiClients(): ApiClient[] {
  const clients: ApiClient[] = [];

  const rawClients = process.env.API_CLIENTS ?? '';
  for (const entry of rawClients.split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;

    const separator = trimmed.lastIndexOf('=');
    if (separator <= 0) continue;

    const name = trimmed.slice(0, separator).trim();
    const hash = trimmed.slice(separator + 1).trim();
    if (!name || !SHA256_HEX.test(hash)) continue;

    clients.push({ name, keyHash: Buffer.from(hash, 'hex') });
  }

  const legacySecret = process.env.API_SECRET_KEY?.trim();
  if (legacySecret) {
    clients.push({ name: 'legacy', keyHash: sha256(legacySecret) });
  }

  return clients;
}

/**
 * Valida `Authorization: Bearer <token>` contra las credenciales configuradas.
 *
 * Se comparan digests SHA-256 (siempre 32 bytes) con `timingSafeEqual`, y el
 * bucle recorre todas las credenciales sin cortar en el primer acierto para no
 * filtrar información por tiempo de respuesta.
 */
export function authenticateApiRequest(request: Request): ApiAuthResult {
  const authHeader = request.headers.get('Authorization');

  if (!authHeader || !authHeader.startsWith(BEARER_PREFIX)) {
    return { ok: false, response: unauthorized(ERROR_MISSING_TOKEN) };
  }

  const token = authHeader.slice(BEARER_PREFIX.length).trim();
  if (!token) {
    return { ok: false, response: unauthorized(ERROR_MISSING_TOKEN) };
  }

  const clients = listApiClients();
  if (clients.length === 0) {
    // Fail closed: sin credenciales configuradas la API no queda abierta.
    return { ok: false, response: unauthorized(ERROR_INVALID_TOKEN) };
  }

  const presented = sha256(token);
  let matchedClient: string | null = null;

  for (const client of clients) {
    if (timingSafeEqual(presented, client.keyHash) && matchedClient === null) {
      matchedClient = client.name;
    }
  }

  if (matchedClient === null) {
    return { ok: false, response: unauthorized(ERROR_INVALID_TOKEN) };
  }

  return { ok: true, client: matchedClient };
}
