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

/** Contrato de respuesta consumido por iRelevos: no reordenar ni quitar campos. */
const COSTALERO_FIELDS = [
  'id',
  'nombre',
  'apellidos',
  'apodo',
  'trabajadera',
  'puesto',
  'puesto_secundario',
  'email',
  'puntuacion_total',
].join(', ');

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

  // 3. Credenciales de base de datos.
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

  // 4. Recuperar solo los datos solicitados (activos únicamente)
  const { data: costalerosData, error: costalerosError } = await supabase
    .from('costaleros')
    .select(COSTALERO_FIELDS)
    .eq('estado', 'activo');

  if (costalerosError) {
    return NextResponse.json(
      { error: `Error al obtener datos: ${costalerosError.message}` },
      { status: 500 }
    );
  }

  // 5. Devolver respuesta exitosa con los datos
  return NextResponse.json(costalerosData ?? [], {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
