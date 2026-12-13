import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { rateLimit } from '@/lib/rate-limit';
import {
  API_CLIENT_LIMIT,
  API_IP_LIMIT,
  ERROR_TOO_MANY_REQUESTS,
  authenticateApiRequest,
} from '@/lib/api-auth';

// Configurar el endpoint para no cachearse y servir datos en tiempo real
export const dynamic = 'force-dynamic';

/**
 * Contrato de respuesta consumido por iRelevos: no reordenar ni quitar campos.
 * T2 (S6): los campos de pertenencia (trabajadera, puesto, puesto_secundario,
 * puntuacion_total, rol) se leen de `costalero_temporada` y la identidad
 * (id, nombre, apellidos, apodo, email) de `costaleros` vía el embed de
 * PostgREST. `user_id` es aditivo sólo dentro del embed: alimenta el vínculo
 * con `cargos` y nunca sale en la respuesta.
 */
const MEMBERSHIP_SELECT = [
  'trabajadera',
  'puesto',
  'puesto_secundario',
  'puntuacion_total',
  'rol',
  'costaleros(id, nombre, apellidos, apodo, email, user_id)',
].join(', ');

// `cargos` no tiene FK hacia `costaleros` (ambas cuelgan de auth.users), así
// que PostgREST no puede embeberla: se lee aparte y se une en memoria. Son
// filas de staff (superadmin/capataz/auxiliar), no de temporada, por eso no
// se filtra por temporada. `user_id` puede ser NULL en cargos legacy; por eso
// también se trae el email como clave alternativa.
const CARGOS_SELECT = 'user_id, email, cargo';

/** UUID canónico, para validar `?temporada` antes de tocar la base. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface CostaleroIdentity {
  id: string;
  nombre: string | null;
  apellidos: string | null;
  apodo: string | null;
  email: string | null;
  user_id: string | null;
}

interface MembershipRow {
  trabajadera: number | null;
  puesto: string | null;
  puesto_secundario: string | null;
  puntuacion_total: number | null;
  rol: string | null;
  costaleros: CostaleroIdentity | null;
}

interface CargoRow {
  user_id: string | null;
  email: string | null;
  cargo: string;
}

// El límite por IP frena el abuso anónimo antes de tocar la base de datos;
// el límite por credencial es el que protege a cada aplicación consumidora.

export async function GET(request: Request) {
  // 0. Rate limiting por IP (previo a la autenticación)
  const ip =
    request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown';
  const ipLimit = await rateLimit(`ip:${ip}`, API_IP_LIMIT);
  if (!ipLimit.success) {
    return NextResponse.json({ error: ERROR_TOO_MANY_REQUESTS }, { status: 429 });
  }

  // 1. Autenticación por credencial de API (Bearer, comparación timing-safe)
  const auth = authenticateApiRequest(request);
  if (!auth.ok) {
    return auth.response;
  }

  // 2. Rate limiting por aplicación consumidora
  const clientLimit = await rateLimit(`client:${auth.client}`, API_CLIENT_LIMIT);
  if (!clientLimit.success) {
    return NextResponse.json({ error: ERROR_TOO_MANY_REQUESTS }, { status: 429 });
  }

  // 3. Validar `?temporada` antes de crear el cliente o tocar la base.
  // Un valor malformado pasado tal cual hace que Postgres devuelva
  // "invalid input syntax for type uuid" y ese mensaje interno se filtraba al
  // consumidor como 500.
  const requested = new URL(request.url).searchParams.get('temporada')?.trim();
  if (requested && !UUID_RE.test(requested)) {
    return NextResponse.json(
      { error: 'El parámetro temporada no es un UUID válido.' },
      { status: 400 }
    );
  }

  // 4. Credenciales de base de datos.
  // La lectura usa la service role key porque las policies de `costaleros` son
  // `TO authenticated`: con la anon key la consulta devuelve [] silenciosamente.
  // Si falta la clave se falla de forma explícita; nunca se cae a la anon key.
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      {
        error:
          'Error interno: faltan SUPABASE_SERVICE_ROLE_KEY o NEXT_PUBLIC_SUPABASE_URL en el servidor.',
      },
      { status: 500 }
    );
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 5. Resolver la temporada a servir: `?temporada=<uuid>` explícito o, por
  // defecto, la activa. Los demás parámetros de query se ignoran a propósito
  // (consumidores reales envían `?select=*`).
  let temporadaId: string;
  if (requested) {
    temporadaId = requested;
  } else {
    const { data: activa, error: temporadaError } = await supabase
      .from('temporadas')
      .select('id')
      .eq('activa', true)
      .maybeSingle();

    if (temporadaError) {
      return NextResponse.json(
        { error: `Error al obtener datos: ${temporadaError.message}` },
        { status: 500 }
      );
    }
    if (!activa) {
      // Fallo ruidoso: sin temporada no hay censo, y un 200 con [] se
      // confundiría con una cuadrilla vacía. Mismo mensaje que
      // /api/temporada-activa.
      return NextResponse.json(
        { error: 'No hay una temporada activa configurada.' },
        { status: 500 }
      );
    }
    temporadaId = (activa as { id: string }).id;
  }

  // 5. Pertenencia de ESA temporada, solo activos, unida a la identidad.
  const { data: membershipData, error: membershipError } = await supabase
    .from('costalero_temporada')
    .select(MEMBERSHIP_SELECT)
    .eq('temporada_id', temporadaId)
    .eq('estado', 'activo');

  if (membershipError) {
    return NextResponse.json(
      { error: `Error al obtener datos: ${membershipError.message}` },
      { status: 500 }
    );
  }

  // 6. Roles de staff de `cargos` para desplazar el rol de la pertenencia (S6).
  const { data: cargosData, error: cargosError } = await supabase
    .from('cargos')
    .select(CARGOS_SELECT);

  if (cargosError) {
    return NextResponse.json(
      { error: `Error al obtener datos: ${cargosError.message}` },
      { status: 500 }
    );
  }

  const cargoByUserId = new Map<string, string>();
  const cargoByEmail = new Map<string, string>();
  for (const cargo of (cargosData ?? []) as CargoRow[]) {
    if (cargo.user_id && !cargoByUserId.has(cargo.user_id)) {
      cargoByUserId.set(cargo.user_id, cargo.cargo);
    }
    const email = cargo.email?.trim().toLowerCase();
    if (email && !cargoByEmail.has(email)) {
      cargoByEmail.set(email, cargo.cargo);
    }
  }
  const staffRol = (identity: CostaleroIdentity): string | undefined =>
    (identity.user_id ? cargoByUserId.get(identity.user_id) : undefined) ??
    (identity.email?.trim().toLowerCase()
      ? cargoByEmail.get(identity.email.trim().toLowerCase())
      : undefined);

  // 7. Mapear al contrato: los 9 campos en su orden histórico + `rol` aditivo.
  // `Boolean(...)` en vez de `!== null`: una pertenencia huérfana llega como
  // NULL en PostgREST, pero un mock o un embed truncado puede dar undefined.
  const costaleros = (((membershipData ?? []) as unknown) as MembershipRow[])
    .filter((row): row is MembershipRow & { costaleros: CostaleroIdentity } =>
      Boolean(row.costaleros)
    )
    .map((row) => ({
      id: row.costaleros.id,
      nombre: row.costaleros.nombre,
      apellidos: row.costaleros.apellidos,
      apodo: row.costaleros.apodo,
      trabajadera: row.trabajadera,
      puesto: row.puesto,
      puesto_secundario: row.puesto_secundario,
      email: row.costaleros.email,
      puntuacion_total: row.puntuacion_total,
      rol: staffRol(row.costaleros) ?? row.rol ?? 'costalero',
    }));

  // 8. Devolver respuesta exitosa con los datos
  return NextResponse.json(costaleros, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
