import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { rateLimit } from '@/lib/rate-limit';
import {
  API_CLIENT_LIMIT,
  API_IP_LIMIT,
  ERROR_TOO_MANY_REQUESTS,
  authenticateApiRequest,
} from '@/lib/api-auth';

export const dynamic = 'force-dynamic';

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
  // La policy de `temporadas` es `TO authenticated`, así que con la anon key la
  // consulta no devuelve filas y el error resultante culpaba a la configuración
  // de temporadas. Se lee con la service role key y se falla explícito si falta.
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

  // 4. Temporada activa
  const { data: temporada, error } = await supabase
    .from('temporadas')
    .select('id, nombre, activa')
    .eq('activa', true)
    .single();

  if (error || !temporada) {
    return NextResponse.json(
      { error: 'No hay una temporada activa configurada.' },
      { status: 500 }
    );
  }

  return NextResponse.json(temporada, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
