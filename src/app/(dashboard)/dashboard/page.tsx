'use client';

import { useEffect, useState, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { Bell, Calendar, Users, CheckCircle2, Clock, ChevronRight } from 'lucide-react';
import { useLayout } from '@/components/layout-context';
import { useUserRole } from '@/hooks/useUserRole';
import { useIsDesktop } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/utils';
import { useRouter } from 'next/navigation';
import { saveToCache, getFromCache } from '@/lib/offline-utils';
import { formatDateShort, formatTime, formatDateDefault, toISODate } from '@/lib/date-utils';
import { Spinner } from '@/components/ui/spinner';
import { PageHeader } from '@/components/ui/page-header';
import { EmptyState } from '@/components/ui/empty-state';
import { SectionHeader } from '@/components/ui/section-header';
import {
  EMPTY_STATS,
  buildAsistenciaStats,
  buildCuadrillaStats,
  buildEventoAsistencia,
  isCachedStats,
  type AsistenciaStats,
  type CuadrillaStats,
  type EventoAsistenciaStats,
  type EventoRef,
  type Stats,
} from './stats';

interface Evento {
  id: string;
  titulo: string;
  estado: string;
  fecha_inicio: string;
  fecha_fin: string | null;
}

interface Aviso {
  id: string;
  titulo: string;
  contenido: string;
  created_at: string;
}

export default function DashboardPage() {
  const router = useRouter();
  const { setSidebarOpen } = useLayout();
  const isDesktop = useIsDesktop();
  const {
    isCostalero,
    isAdmin,
    isMaster,
    rol,
    loading: roleLoading,
    userId,
    costaleroId,
  } = useUserRole();
  const [userName, setUserName] = useState('Usuario');
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const [proximosEventos, setProximosEventos] = useState<Evento[]>([]);
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [activeSeasonName, setActiveSeasonName] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [activeAvisoIndex, setActiveAvisoIndex] = useState(0);

  const carouselRef = useRef<HTMLDivElement>(null);
  const avisosCarouselRef = useRef<HTMLDivElement>(null);

  const handleCarouselScroll = (
    container: HTMLDivElement | null,
    setIndex: (i: number) => void
  ) => {
    if (!container) return;

    const containerCenter = container.scrollLeft + container.clientWidth / 2;
    let closestIndex = 0;
    let minDiff = Infinity;

    Array.from(container.children).forEach((child, index) => {
      const childEl = child as HTMLElement;
      const childCenter = childEl.offsetLeft + childEl.offsetWidth / 2;
      const diff = Math.abs(childCenter - containerCenter);

      if (diff < minDiff) {
        minDiff = diff;
        closestIndex = index;
      }
    });

    setIndex(closestIndex);
  };

  useEffect(() => {
    if (roleLoading) return;

    const fetchDashboardData = async () => {
      try {
        // Cargar de caché primero
        const cachedStatsRaw = getFromCache<Stats>('dashboard_stats');
        const cachedProximos = getFromCache<Evento[]>('dashboard_eventos');
        const cachedAvisos = getFromCache<Aviso[]>('dashboard_avisos');
        const cachedSeason = getFromCache<string>('active_season');
        const cachedUser = getFromCache<string>('user_name');

        // Only adopt a cache entry matching the current shape; entries written
        // before the stats redesign (legacy totalCostaleros / scalar
        // asistencias) are ignored until the fresh fetch replaces them.
        if (cachedStatsRaw && isCachedStats(cachedStatsRaw)) setStats(cachedStatsRaw);
        const cachedStats = isCachedStats(cachedStatsRaw) ? cachedStatsRaw : null;
        if (cachedProximos) setProximosEventos(cachedProximos);
        if (cachedAvisos) setAvisos(cachedAvisos);
        if (cachedSeason) setActiveSeasonName(cachedSeason);
        if (cachedUser) setUserName(cachedUser);

        // Si hay algo en caché, quitamos el loading inicial (aunque se actualizará en background)
        if (cachedStats || cachedProximos) setLoading(false);

        try {
          const {
            data: { user },
          } = await supabase.auth.getUser();
          if (user) {
            const name = user.user_metadata?.full_name || user.email?.split('@')[0] || 'Usuario';
            setUserName(name);
            saveToCache('user_name', name);
          }
        } catch {
          // Error fetching user from auth — non-critical
        }

        // 0. Obtener temporada activa (id + nombre): todas las estadísticas
        // se calculan sobre ella. Sin temporada activa no se consulta nada y
        // las tarjetas quedan en ceros (degradación elegante).
        let seasonId: string | null = null;
        try {
          const { data: activeSeason } = await supabase
            .from('temporadas')
            .select('id, nombre')
            .eq('activa', true)
            .limit(1)
            .maybeSingle();
          if (activeSeason) {
            seasonId = activeSeason.id;
            setActiveSeasonName(activeSeason.nombre);
            saveToCache('active_season', activeSeason.nombre);
          }
        } catch {
          // Error fetching active season — non-critical
        }

        // 1. Check for anniversary
        await checkAnniversaryNotifications();

        // 2. Parallel Fetch
        const now = new Date().toISOString();

        const notifPromises = [];
        if (isAdmin) {
          notifPromises.push(
            supabase
              .from('notificaciones')
              .select('id', { count: 'exact' })
              .eq('leido', false)
              .eq('destinatario', 'admin')
          );
        }
        if (isCostalero && costaleroId) {
          notifPromises.push(
            supabase
              .from('notificaciones')
              .select('id', { count: 'exact' })
              .eq('leido', false)
              .eq('destinatario', 'costalero')
              .eq('costalero_id', costaleroId)
          );
        }

        const [eventosRes, proximosRes, anunciosRes, ...notifResults] = await Promise.all([
          supabase.from('eventos').select('*').neq('estado', 'finalizado'),
          supabase
            .from('eventos')
            .select('*')
            .gte('fecha_inicio', now)
            .order('fecha_inicio', { ascending: true })
            .limit(5),
          supabase.from('anuncios').select('*').order('created_at', { ascending: false }).limit(5),
          ...notifPromises,
        ]);

        const pendientesCount = eventosRes.data?.length || 0;
        const eventosProximos = proximosRes.data || [];
        const avisosData = anunciosRes.data || [];
        const resolvedNotifCount = notifResults.reduce((acc, res) => acc + (res.count || 0), 0);
        setUnreadCount(resolvedNotifCount);

        // Estadísticas de la temporada activa: asistencia desglosada por
        // evento (solo eventos con al menos una fila de asistencia) y
        // membership desde costalero_temporada (las columnas legacy de
        // `costaleros` ya no existen).
        let asistenciaStats: AsistenciaStats = buildAsistenciaStats([]);
        let cuadrillaStats: CuadrillaStats = buildCuadrillaStats([]);
        if (seasonId) {
          const [eventosRes, miembrosRes] = await Promise.all([
            supabase
              .from('eventos')
              .select('id, titulo, fecha_inicio')
              .eq('temporada_id', seasonId)
              .order('fecha_inicio', { ascending: true }),
            supabase
              .from('costalero_temporada')
              .select('estado')
              .eq('temporada_id', seasonId),
          ]);

          const seasonEvents = (eventosRes.data || []) as EventoRef[];
          // Una consulta acotada por evento (mismo patrón que /exportar):
          // evita el límite de filas de Supabase al crecer la temporada.
          const attendanceResults = await Promise.all(
            seasonEvents.map((e) =>
              supabase
                .from('asistencias')
                .select('estado')
                .eq('evento_id', e.id)
            )
          );
          const porEvento = attendanceResults
            .map((res, i) => buildEventoAsistencia(seasonEvents[i], res.data || []))
            .filter((block): block is EventoAsistenciaStats => block !== null);

          asistenciaStats = buildAsistenciaStats(porEvento);
          cuadrillaStats = buildCuadrillaStats(
            (miembrosRes.data || []) as { estado: string | null }[]
          );
        }

        const newStats: Stats = {
          eventosPendientes: pendientesCount,
          asistencias: asistenciaStats,
          cuadrilla: cuadrillaStats,
        };
        setStats(newStats);
        setProximosEventos(eventosProximos);
        setAvisos(avisosData);

        saveToCache('dashboard_stats', newStats);
        saveToCache('dashboard_eventos', eventosProximos);
        saveToCache('dashboard_avisos', avisosData);
      } catch {
        // Error updating dashboard data — using cache if available
      } finally {
        setLoading(false);
      }
    };

    const checkAnniversaryNotifications = async () => {
      const now = new Date();
      const currentMonth = now.getMonth(); // Jan is 0
      const currentDay = now.getDate();

      // Only notify between Jan 2nd (0/2) and May 1st (4/1)
      const isWithinRange =
        (currentMonth === 0 && currentDay >= 2) || // Jan 2+
        (currentMonth > 0 && currentMonth < 4) || // Feb, Mar, Apr
        (currentMonth === 4 && currentDay === 1); // May 1

      if (!isWithinRange) return;

      // ano_ingreso is a per-season field (costalero_temporada): resolve the
      // ACTIVE season. With none configured the anniversary widget degrades
      // to sending no notifications instead of crashing (the legacy
      // `costaleros` columns it used to read no longer exist).
      const { data: temporadaActiva } = await supabase
        .from('temporadas')
        .select('id')
        .eq('activa', true)
        .limit(1)
        .maybeSingle();
      if (!temporadaActiva) return;

      const currentYear = now.getFullYear();

      // Define anniversaries to check: { years: 25, offset: 24 }, { years: 50, offset: 49 }
      const anniversaries = [
        { years: 25, offset: 24 },
        { years: 50, offset: 49 },
      ];

      interface AnniversaryJoinRow {
        costaleros: { id: string; nombre: string; apellidos: string } | null;
      }

      for (const ann of anniversaries) {
        // Formula: ano_ingreso + offset = currentYear
        const targetYear = currentYear - ann.offset;

        // Find costaleros celebrating this anniversary: membership of the
        // active season (ano_ingreso lives there since the season split)
        // joined to the identity row for the name shown in the notification.
        const { data: anniversaryRows } = await supabase
          .from('costalero_temporada')
          .select('costaleros(id, nombre, apellidos)')
          .eq('temporada_id', temporadaActiva.id)
          .eq('ano_ingreso', targetYear);

        const jubilaryCostaleros = ((anniversaryRows as unknown as AnniversaryJoinRow[]) ?? [])
          .map((row) => row.costaleros)
          .filter((c): c is { id: string; nombre: string; apellidos: string } => c !== null);

        if (jubilaryCostaleros.length === 0) continue;

        // For each costalero, check/create notification
        for (const costalero of jubilaryCostaleros) {
          const notificationTitle = `🎉 ${ann.years} Años de Costalero: ${costalero.nombre} ${costalero.apellidos}`;

          if (isAdmin) {
            const { data: adminNotif } = await supabase
              .from('notificaciones')
              .select('id')
              .eq('titulo', notificationTitle)
              .eq('destinatario', 'admin')
              .eq('costalero_id', costalero.id)
              .limit(1);

            if (!adminNotif || adminNotif.length === 0) {
              await supabase.from('notificaciones').insert({
                titulo: notificationTitle,
                mensaje: `${costalero.nombre} ${costalero.apellidos} cumple ${ann.years} años como costalero este año ${currentYear}. ¡Enhorabuena!`,
                tipo: 'aniversario',
                leido: false,
                costalero_id: costalero.id,
                destinatario: 'admin',
              });
            }
          }

          // 2. Create/Check COSTALERO Notification
          if (isCostalero && costaleroId === costalero.id) {
            const { data: costNotif } = await supabase
              .from('notificaciones')
              .select('id')
              .eq('titulo', notificationTitle)
              .eq('destinatario', 'costalero')
              .eq('costalero_id', costalero.id)
              .limit(1);

            if (!costNotif || costNotif.length === 0) {
              await supabase.from('notificaciones').insert({
                titulo: notificationTitle,
                mensaje: `¡Enhorabuena! Este año ${currentYear} cumples ${ann.years} años en la cuadrilla. Gracias por una vida de entrega y devoción.`,
                tipo: 'aniversario',
                leido: false,
                costalero_id: costalero.id,
                destinatario: 'costalero',
              });
            }
          }
        }
      }
    };

    fetchDashboardData();
  }, [roleLoading, isAdmin, isCostalero, costaleroId]);

  // ... (rest of render logic remains until "Avisos Recientes" section)

  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Spinner size="lg" />
      </div>
    );

  return (
    <div className="p-6 space-y-8 pb-32 animate-in fade-in duration-700 bg-background">
      {/* Header */}
      {/* Header */}
      {/* Header */}
      <PageHeader
        title={`Hola ${userName}`}
        subtitle={
          <span className="flex items-center justify-center gap-2">
            <span className="text-[10px] font-black text-primary uppercase tracking-widest">
              {isMaster
                ? 'SUPERADMIN'
                : rol === 'capataz'
                  ? 'CAPATAZ'
                  : rol === 'auxiliar'
                    ? 'AUXILIAR'
                    : isAdmin && isCostalero
                      ? 'ADMIN + COSTALERO'
                      : isAdmin
                        ? 'ADMIN'
                        : 'COSTALERO'}
            </span>
            <span className="text-neutral-300">•</span>
            <span className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">
              Temporada {activeSeasonName || '...'}
            </span>
          </span>
        }
        back={isDesktop ? undefined : { onClick: () => setSidebarOpen(true) }}
        rightSlot={
          <button
            onClick={() => router.push('/notificaciones')}
            className="relative p-3 bg-white shadow-sm border border-black/5 rounded-2xl text-neutral-600 hover:bg-neutral-50 transition-colors"
          >
            <Bell size={24} />
            {unreadCount > 0 && (
              <span className="absolute top-3 right-3 w-4 h-4 bg-red-500 rounded-full border-2 border-white flex items-center justify-center text-[8px] font-bold text-white">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        }
      />

      {/* Próximos Eventos (Carrusel) */}
      <div className="space-y-4">
        <SectionHeader
          icon={<Calendar size={18} />}
          title="Próximos eventos"
        />

        {proximosEventos.length > 0 ? (
          <div className="space-y-4">
            {/* Carousel Container */}
            <div
              ref={carouselRef}
              onScroll={() => handleCarouselScroll(carouselRef.current, setActiveIndex)}
              className="flex overflow-x-auto snap-x snap-mandatory gap-4 pb-4 -mx-6 px-6 no-scrollbar"
            >
              {proximosEventos.map((evento) => (
                <div
                  key={evento.id}
                  className="snap-center shrink-0 w-[85%] bg-orange-50/50 border border-orange-100 p-6 rounded-[32px] shadow-sm flex flex-col justify-between min-h-[160px]"
                >
                  <div className="flex justify-between items-start gap-4">
                    <div className="space-y-1 flex-1">
                      <h3 className="text-xl font-black text-neutral-900 uppercase tracking-tight leading-tight line-clamp-2">
                        {evento.titulo}
                      </h3>
                    </div>
                    <div className="flex flex-col items-center gap-2 shrink-0">
                      <div className="p-2 bg-white/80 rounded-xl text-orange-600 shadow-sm border border-orange-100">
                        <Clock size={20} />
                      </div>
                      <span className="text-[8px] font-black uppercase tracking-widest text-orange-700 bg-white/50 px-2 py-0.5 rounded-lg border border-orange-100/50">
                        {evento.estado || 'PENDIENTE'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 pt-4 border-t border-orange-200/50 mt-4">
                    <span className="text-neutral-600 font-bold text-xs">
                      {formatDateShort(evento.fecha_inicio)}
                    </span>
                    <div className="h-3 w-[1px] bg-neutral-300" />
                    <span className="text-neutral-900 font-black text-sm flex items-center">
                      {formatTime(evento.fecha_inicio)}
                      {evento.fecha_fin && (
                        <>
                          <span className="text-neutral-300 mx-1">-</span>
                          {formatTime(evento.fecha_fin)}
                        </>
                      )}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Interactive Dots Indicator */}
            <div className="flex justify-center gap-1.5">
              {proximosEventos.map((_, idx) => (
                <div
                  key={idx}
                  className={cn(
                    'h-1.5 w-1.5 rounded-full transition-all duration-300',
                    idx === activeIndex ? 'bg-primary w-4' : 'bg-neutral-200'
                  )}
                />
              ))}
            </div>
          </div>
        ) : (
          <EmptyState icon={Calendar} title="No hay eventos próximos programados" />
        )}
      </div>

      {/* Avisos Recientes */}
      <div className="space-y-4">
        <SectionHeader
          icon={<Bell size={18} />}
          title="Avisos recientes"
          action={avisos.length > 0 ? { label: 'VER TODO', href: '/anuncios' } : undefined}
        />

        {avisos.length > 0 ? (
          <div className="space-y-4">
            {/* Carousel Container */}
            <div
              ref={avisosCarouselRef}
              onScroll={() => handleCarouselScroll(avisosCarouselRef.current, setActiveAvisoIndex)}
              className="flex overflow-x-auto snap-x snap-mandatory gap-4 pb-4 -mx-6 px-6 no-scrollbar"
            >
              {avisos.map((aviso) => (
                <div
                  key={aviso.id}
                  className="snap-center shrink-0 w-[85%] bg-white p-6 rounded-[32px] border border-black/5 shadow-sm space-y-3 flex flex-col min-h-[140px]"
                >
                  <div className="flex items-center gap-3">
                    <div className="p-2 bg-neutral-100 rounded-full text-neutral-500 shrink-0">
                      <Bell size={16} />
                    </div>
                    <h3 className="font-bold text-neutral-900 text-sm line-clamp-1">
                      {aviso.titulo}
                    </h3>
                  </div>
                  <p className="text-xs text-neutral-500 line-clamp-3 leading-relaxed">
                    {aviso.contenido}
                  </p>
                  <p className="text-[9px] text-neutral-400 font-bold uppercase tracking-wider pt-2 border-t border-neutral-100">
                    {formatDateDefault(aviso.created_at)}
                  </p>
                </div>
              ))}
            </div>

            {/* Interactive Dots Indicator */}
            <div className="flex justify-center gap-1.5">
              {avisos.map((_, idx) => (
                <div
                  key={idx}
                  className={cn(
                    'h-1.5 w-1.5 rounded-full transition-all duration-300',
                    idx === activeAvisoIndex ? 'bg-primary w-4' : 'bg-neutral-200'
                  )}
                />
              ))}
            </div>
          </div>
        ) : (
          <EmptyState icon={Bell} title="Tablón de anuncios vacío" variant="muted" />
        )}
      </div>

      {/* Estadísticas */}
      <div className="space-y-4">
        <SectionHeader title="Estadísticas" />
        <div className="grid grid-cols-2 gap-3">
          {/* Eventos Card: compacta, misma escala que los bloques de asistencia */}
          <div className="bg-amber-50/50 p-3 rounded-2xl border border-amber-100 shadow-sm flex items-center gap-2.5">
            <div className="p-1.5 rounded-xl bg-white shadow-sm text-amber-600 shrink-0">
              <Calendar size={18} />
            </div>
            <div className="min-w-0 text-left">
              <p className="text-2xl font-black text-neutral-900 leading-none">
                {stats.eventosPendientes}
              </p>
              <p className="text-[10px] font-black text-neutral-400 uppercase tracking-tight leading-tight">
                Eventos
              </p>
              <p className="text-[8px] text-amber-700 font-black uppercase tracking-tighter leading-tight">
                Pendientes
              </p>
            </div>
          </div>

          {/* Cuadrilla Card: compacta, misma escala que los bloques de asistencia */}
          <div className="bg-primary/5 p-3 rounded-2xl border border-primary/10 shadow-sm flex items-center gap-2.5">
            <div className="p-1.5 rounded-xl bg-white shadow-sm text-primary shrink-0">
              <Users size={18} />
            </div>
            <div className="min-w-0 text-left">
              <p className="text-2xl font-black text-neutral-900 leading-none">
                {stats.cuadrilla.total}
              </p>
              <p className="text-[10px] font-black text-neutral-400 uppercase tracking-tight leading-tight">
                Cuadrilla
              </p>
              <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                <span className="px-1.5 py-0.5 rounded-lg bg-white/80 border border-emerald-100 text-[8px] font-black text-emerald-700 uppercase tracking-tighter leading-none">
                  {stats.cuadrilla.altas} Altas
                </span>
                <span className="px-1.5 py-0.5 rounded-lg bg-white/80 border border-red-100 text-[8px] font-black text-red-600 uppercase tracking-tighter leading-none">
                  {stats.cuadrilla.bajas} Bajas
                </span>
              </div>
            </div>
          </div>

          {/* Asistencia Card: bloque general + un bloque por evento.
              La grilla interior crece sola a medida que la temporada
              acumula eventos con asistencia. */}
          <div className="col-span-2 bg-emerald-50/50 p-3 rounded-[24px] border border-emerald-100 shadow-sm space-y-2">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-xl bg-white shadow-sm text-emerald-600">
                <CheckCircle2 size={16} />
              </div>
              <div className="flex items-baseline gap-2">
                <p className="text-[10px] font-black text-neutral-400 uppercase tracking-widest">
                  Asistencia
                </p>
                <p className="text-[9px] text-emerald-700 font-black uppercase tracking-tighter">
                  Por evento
                </p>
              </div>
            </div>
            {/* General: solo, a todo el ancho de la tarjeta. */}
            <AttendanceBlock
              label="General"
              porcentaje={stats.asistencias.porcentaje}
              presentes={stats.asistencias.presentes}
              registrados={stats.asistencias.registrados}
              highlight
            />
            {/* Eventos: se acomodan solos en filas de dos (tres en pantallas
                anchas). Si en la última fila sobra uno, `grow` lo estira hasta
                llenar el ancho, igual de grande que el general. */}
            {stats.asistencias.porEvento.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {stats.asistencias.porEvento.map((evento) => (
                  <AttendanceBlock
                    key={evento.eventoId}
                    label={formatDateShort(evento.fechaInicio)}
                    name={evento.titulo}
                    porcentaje={evento.porcentaje}
                    presentes={evento.presentes}
                    registrados={evento.registrados}
                    className="grow basis-[calc(50%-0.25rem)] sm:basis-[calc(33.333%-0.34rem)]"
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Bloque cuadrado de la tarjeta de asistencia: % grande + presentes/registrados
 * chico (S5). Helper de módulo sin hooks/estado, según las convenciones.
 */
function AttendanceBlock({
  label,
  name,
  porcentaje,
  presentes,
  registrados,
  highlight = false,
  className,
}: {
  /** Fecha corta del evento, o "General". */
  label: string;
  /** Nombre del evento. Se muestra arriba de la fecha. */
  name?: string;
  porcentaje: number;
  presentes: number;
  registrados: number;
  highlight?: boolean;
  /** Ancho/crecimiento: lo decide quien lo coloca (general a todo el ancho,
   *  eventos en filas que se estiran para llenar la última). */
  className?: string;
}) {
  return (
    <div
      title={name ? `${name} · ${label}` : label}
      className={cn(
        'rounded-2xl border px-2 py-2.5 flex flex-col items-center justify-center text-center gap-0.5 shadow-sm',
        highlight
          ? 'bg-emerald-600 border-emerald-600 text-white'
          : 'bg-white/70 border-emerald-100',
        className
      )}
    >
      {name && (
        <p className="text-[9px] font-black uppercase tracking-tight leading-tight line-clamp-2 w-full text-neutral-700">
          {name}
        </p>
      )}
      <p
        className={cn(
          'text-[8px] font-black uppercase tracking-widest line-clamp-1 w-full',
          highlight ? 'text-emerald-50' : 'text-neutral-400'
        )}
      >
        {label}
      </p>
      <p
        className={cn(
          'text-xl font-black leading-none',
          highlight ? 'text-white' : 'text-neutral-900'
        )}
      >
        {porcentaje}%
      </p>
      <p
        className={cn(
          'text-[9px] font-bold',
          highlight ? 'text-emerald-100' : 'text-emerald-700'
        )}
      >
        {presentes}/{registrados}
      </p>
    </div>
  );
}
