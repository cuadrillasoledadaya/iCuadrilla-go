import { createServerClient, type CookieOptions } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

export async function middleware(request: NextRequest) {
  // Las rutas de API no se autentican con cookie de Supabase sino con
  // `Authorization: Bearer <API key>`, y cada handler responde su propio JSON.
  // Si el middleware las procesara, un consumidor externo recibiría un 307 a
  // /login. El matcher ya las excluye; esta guarda evita que un cambio futuro
  // del matcher vuelva a romper la API.
  if (request.nextUrl.pathname === '/api' || request.nextUrl.pathname.startsWith('/api/')) {
    return NextResponse.next();
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        get(name: string) {
          return request.cookies.get(name)?.value;
        },
        set(name: string, value: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value,
            ...options,
          });
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          response.cookies.set({
            name,
            value,
            ...options,
          });
        },
        remove(name: string, options: CookieOptions) {
          request.cookies.set({
            name,
            value: '',
            ...options,
          });
          response = NextResponse.next({
            request: {
              headers: request.headers,
            },
          });
          response.cookies.set({
            name,
            value: '',
            ...options,
          });
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Protección de rutas
  const isAuthPage =
    request.nextUrl.pathname.startsWith('/login') ||
    request.nextUrl.pathname.startsWith('/registro') ||
    request.nextUrl.pathname.startsWith('/recuperar') ||
    request.nextUrl.pathname.startsWith('/auth');
  const isRootPage = request.nextUrl.pathname === '/' || request.nextUrl.pathname === '';

  // Si no hay usuario y no estamos en login/registro o la raíz, redirigir a login
  if (!user && !isAuthPage && !isRootPage) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // Si hay usuario e intentamos entrar a login/registro, redirigir a dashboard
  // PERO permitimos que el usuario vea la raíz (/) para ver la pantalla de bienvenida
  if (user && isAuthPage) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  // 🔒 VERIFICACIÓN DE ROLES (Security Fix)
  // Rutas que solo pueden acceder usuarios con rol de administrador o superior
  const adminOnlyRoutes = ['/ajustes/roles', '/temporadas', '/cuadrilla'];
  const adminOrAuxiliarRoutes = ['/asistencia/scanner'];

  // Verificar si estamos intentando acceder a una ruta protegida
  const pathname = request.nextUrl.pathname;
  const isAdminRoute = adminOnlyRoutes.some((route) => pathname.startsWith(route));
  const isAdminOrAuxiliarRoute = adminOrAuxiliarRoutes.some((route) => pathname.startsWith(route));

  if (user && (isAdminRoute || isAdminOrAuxiliarRoute)) {
    // Verificar el rol del usuario. v1.7.0: los roles de staff viven en
    // `cargos`, los de porters en la pertenencia de temporada. Priorizamos
    // cargos. Fase 1.5: el rol del porter se lee de `costalero_temporada.rol`
    // de la temporada ACTIVA, nunca de `costaleros.rol` (la BD lo congela a
    // 'costalero' con un CHECK).
    let userRole = 'costalero';
    const { data: cargoData } = await supabase
      .from('cargos')
      .select('cargo')
      .eq('user_id', user.id)
      .maybeSingle();

    if (cargoData) {
      userRole = cargoData.cargo;
    } else {
      const { data: costaleroData } = await supabase
        .from('costaleros')
        .select('id')
        .eq('user_id', user.id)
        .maybeSingle();

      if (costaleroData) {
        const { data: temporadaActiva } = await supabase
          .from('temporadas')
          .select('id')
          .eq('activa', true)
          .limit(1)
          .maybeSingle();

        if (temporadaActiva) {
          const { data: pertenencia } = await supabase
            .from('costalero_temporada')
            .select('rol')
            .eq('costalero_id', costaleroData.id)
            .eq('temporada_id', temporadaActiva.id)
            .maybeSingle();

          userRole = pertenencia?.rol || 'costalero';
        }
      }
    }

    const masterEmail = process.env.MASTER_EMAIL?.trim().toLowerCase(); // fail closed: undefined when unset → isMaster = false
    const isMaster = user.email && user.email.trim().toLowerCase() === masterEmail;

    // Verificar permisos según el tipo de ruta
    if (isAdminRoute) {
      // Rutas admin: solo master, capataz o auxiliar
      const hasAdminAccess = isMaster || userRole === 'capataz' || userRole === 'auxiliar';
      if (!hasAdminAccess) {
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
    }

    if (isAdminOrAuxiliarRoute) {
      // Rutas admin/auxiliar: solo master, capataz o auxiliar
      const hasAccess = isMaster || userRole === 'capataz' || userRole === 'auxiliar';
      if (!hasAccess) {
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
    }
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for the ones starting with:
     * - api (rutas de API: se autentican con Bearer, no con cookie)
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico (favicon file)
     * Feel free to modify this pattern to include more paths.
     */
    '/((?!api/|api$|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
