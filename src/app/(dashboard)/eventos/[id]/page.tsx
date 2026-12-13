'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import {
  Pencil,
  Trash2,
  QrCode,
  LayoutGrid,
  Share2,
  Repeat,
  Ruler,
  Users,
  Hourglass,
  ChevronRight,
  Activity,
  CheckCircle2,
  Timer,
  AlertCircle,
  X,
  Send,
  BarChart3,
  MoreVertical,
  Trophy,
} from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useUserRole } from '@/hooks/useUserRole';
import { Spinner } from '@/components/ui/spinner';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { resolveEventTemporadaId } from '../_lib/temporada';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from '@/components/ui/dropdown-menu';

interface Evento {
  id: string;
  titulo: string;
  fecha_inicio: string;
  fecha_fin: string;
  ubicacion: string;
  tipo: string;
  descripcion?: string;
  estado: string;
}

function calculateStatus(
  inicio: string,
  fin: string | null
): 'pendiente' | 'en-curso' | 'finalizado' {
  const now = new Date();
  const start = new Date(inicio);
  const end = fin ? new Date(fin) : new Date(start.getTime() + 3 * 60 * 60 * 1000);
  if (now < start) return 'pendiente';
  if (now >= start && now <= end) return 'en-curso';
  return 'finalizado';
}

export default function DetalleEvento() {
  const params = useParams();
  const router = useRouter();
  const { isCostalero, userId, canManageEvents, rol } = useUserRole();
  const toast = useToast();
  const [evento, setEvento] = useState<Evento | null>(null);
  const [stats, setStats] = useState({
    presentes: 0,
    justificados: 0,
    ausentes: 0,
    pendientes: 0,
    total: 0,
  });
  const [loading, setLoading] = useState(true);

  const [showAbsenceModal, setShowAbsenceModal] = useState(false);
  const [absenceReason, setAbsenceReason] = useState('');
  const [costaleroId, setCostaleroId] = useState<string | null>(null);
  const [costaleroNombre, setCostaleroNombre] = useState('');
  const [alreadyNotified, setAlreadyNotified] = useState(false);
  const [isNotificationRead, setIsNotificationRead] = useState(false);
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  const fetchData = useCallback(async () => {
    const { data: eventData } = await supabase
      .from('eventos')
      .select('*')
      .eq('id', params.id)
      .single();

    if (eventData) {
      const realStatus = calculateStatus(eventData.fecha_inicio, eventData.fecha_fin);
      if (realStatus !== eventData.estado) {
        await supabase.from('eventos').update({ estado: realStatus }).eq('id', params.id);
        eventData.estado = realStatus;
      }
      setEvento(eventData);

      // The denominator is the membership count of the EVENT's season (not
      // the active-season mirror on `costaleros`), so a past event reports
      // that season's roster size.
      const temporadaId = await resolveEventTemporadaId(eventData.temporada_id);
      const [costalerosRes, asistenciasRes] = await Promise.all([
        temporadaId
          ? supabase
              .from('costalero_temporada')
              .select('id', { count: 'exact', head: true })
              .eq('temporada_id', temporadaId)
          : Promise.resolve({ count: 0 }),
        supabase.from('asistencias').select('estado, costalero_id').eq('evento_id', params.id),
      ]);

      const totalCostaleros = costalerosRes.count || 0;
      const asistencias = asistenciasRes.data || [];

      const presentes = asistencias.filter((a) => a.estado === 'presente').length;
      const justificados = asistencias.filter(
        (a) => a.estado === 'justificado' || a.estado === 'justificada'
      ).length;
      const ausentes = asistencias.filter((a) => a.estado === 'ausente').length;
      const pendientes = totalCostaleros - (presentes + justificados + ausentes);

      setStats({ presentes, justificados, ausentes, pendientes, total: totalCostaleros });
    }
    setLoading(false);
  }, [params.id]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    const fetchCostaleroInfo = async () => {
      if (isCostalero && userId && evento) {
        const { data: costaleroData } = await supabase
          .from('costaleros')
          .select('id, nombre, apellidos')
          .eq('user_id', userId)
          .single();
        if (costaleroData) {
          setCostaleroId(costaleroData.id);
          setCostaleroNombre(`${costaleroData.nombre} ${costaleroData.apellidos}`);
          const { data: asistenciaData } = await supabase
            .from('asistencias')
            .select('estado')
            .eq('evento_id', evento.id)
            .eq('costalero_id', costaleroData.id)
            .single();
          if (asistenciaData) {
            setAlreadyNotified(true);
            // Verificar si la notificación ha sido leída
            const { data: notifData } = await supabase
              .from('notificaciones')
              .select('leido')
              .eq('evento_id', evento.id)
              .eq('costalero_id', costaleroData.id)
              .eq('tipo', 'ausencia')
              .maybeSingle();

            if (notifData) {
              setIsNotificationRead(notifData.leido);
            }
          }
        }
      }
    };
    fetchCostaleroInfo();
  }, [isCostalero, userId, evento]);

  const handleConfirmAbsence = async () => {
    if (!costaleroId || !evento || !absenceReason.trim()) return;
    setLoading(true);
    try {
      const dateObj = new Date(evento.fecha_inicio);
      const eventDate = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
      await supabase.from('asistencias').upsert({
        evento_id: evento.id,
        costalero_id: costaleroId,
        fecha: eventDate,
        estado: 'ausente',
        motivo_ausencia: absenceReason,
        validada_por_capataz: false,
      });
      await supabase.from('notificaciones').insert({
        titulo: `Ausencia: ${costaleroNombre} - ${evento.titulo}`,
        mensaje: `Motivo: ${absenceReason}`,
        tipo: 'ausencia',
        evento_id: evento.id,
        costalero_id: costaleroId,
        leido: false,
        destinatario: 'admin',
      });
      toast.success('Ausencia notificada.');
      setAlreadyNotified(true);
      setShowAbsenceModal(false);
      fetchData();
    } catch (error: unknown) {
      toast.error('Error: ' + (error instanceof Error ? error.message : 'Error desconocido'));
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = () => {
    if (!evento) return;
    setShowDeleteDialog(true);
  };

  const confirmDelete = async () => {
    if (!evento) return;
    const eventoId = evento.id;
    setShowDeleteDialog(false);
    setLoading(true);
    try {
      // The DB RPC `delete_event` does the delete + CASCADE + score recalc
      // atomically in a single transaction (see
      // supabase/migrations/20260724_rpc_delete_event.sql). The
      // `recalculate_costalero_score` call inside the RPC fixes the
      // stale-score bug where the AFTER DELETE trigger on `asistencias`
      // looked up `temporada_id` from an already-deleted evento row.
      const { error } = await supabase.rpc('delete_event', {
        p_evento_id: eventoId,
      });
      if (error) throw error;
      toast.success('Evento eliminado');
      router.push('/eventos');
    } catch (e: unknown) {
      toast.error(
        'Error al eliminar el evento: ' +
          (e instanceof Error ? e.message : 'Error desconocido')
      );
    } finally {
      setLoading(false);
    }
  };

  const actionButtons = [
    ...(canManageEvents
      ? [
          {
            label: 'ESTADÍSTICAS DETALLADAS',
            icon: BarChart3,
            color: 'bg-neutral-900 shadow-neutral-200',
            href: `/eventos/${params.id}/estadisticas`,
          },
          {
            label: 'ESCANEAR ASISTENCIA',
            icon: QrCode,
            color: 'bg-blue-600 shadow-blue-200',
            href: `/asistencia/scanner?evento=${params.id}`,
          },
        ]
      : []),
    {
      label: 'ASISTENCIA MANUAL',
      icon: LayoutGrid,
      color: 'bg-emerald-600 shadow-emerald-200',
      href: `/eventos/${params.id}/trabajaderas`,
    },
    ...(canManageEvents && evento
      ? [
          {
            label: 'GESTIONAR IGUALA',
            icon: Repeat,
            color: 'bg-amber-600 shadow-amber-200',
            href: `/eventos/${params.id}/iguala`,
          },
          {
            label: 'PUNTUACIÓN',
            icon: Trophy,
            color: 'bg-violet-600 shadow-violet-200',
            href: `/eventos/${params.id}/puntuacion`,
          },
          {
            label: 'MEDICIONES',
            icon: Ruler,
            color: 'bg-indigo-600 shadow-indigo-200',
            href: `/eventos/${params.id}/mediciones`,
          },
          {
            label: 'COMPARTIR WHATSAPP',
            icon: Share2,
            color: 'bg-green-500 shadow-green-200',
            href: `https://wa.me/?text=${encodeURIComponent(
              `📋 *${evento.titulo.toUpperCase()}*\n\n` +
                `📅 Fecha: ${new Date(evento.fecha_inicio).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}\n` +
                `🕐 Hora: ${new Date(evento.fecha_inicio).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })} - ${new Date(evento.fecha_fin).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}\n` +
                `📍 Lugar: ${evento.ubicacion}\n` +
                `📝 Tipo: ${evento.tipo}\n` +
                `🎯 Estado: ${evento.estado.toUpperCase()}\n\n` +
                `💬 ${evento.descripcion || 'Sin descripción adicional'}\n\n` +
                `_Mensaje enviado desde iCuadrilla_`
            )}`,
          },
        ]
      : []),
    ...(rol === 'costalero' && !alreadyNotified && evento?.estado === 'pendiente'
      ? [
          {
            label: 'NOTIFICAR AUSENCIA',
            icon: AlertCircle,
            color: 'bg-red-500 shadow-red-200',
            action: () => setShowAbsenceModal(true),
          },
        ]
      : []),
  ];

  if (loading && !evento)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Spinner size="lg" />
      </div>
    );

  if (!evento)
    return (
      <div className="p-6 text-center bg-background min-h-screen">
        <Button onClick={() => router.back()}>Volver</Button>
      </div>
    );

  return (
    <div className="p-6 space-y-8 pb-32 animate-in fade-in duration-700 bg-background min-h-screen relative">
      <PageHeader
        title={evento.titulo}
        back={{ onClick: () => router.back() }}
        rightSlot={
          canManageEvents ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label="Acciones"
                  className="p-2 bg-white shadow-sm border border-black/5 rounded-xl text-neutral-600 hover:bg-neutral-50 transition-colors"
                >
                  <MoreVertical size={22} />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => router.push(`/eventos/${params.id}/editar`)}>
                  <Pencil size={16} className="mr-3 text-neutral-500" />
                  Editar
                </DropdownMenuItem>
                <DropdownMenuItem onClick={handleDelete} className="text-red-600 focus:text-red-600 focus:bg-red-50">
                  <Trash2 size={16} className="mr-3 text-red-400" />
                  Eliminar
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : undefined
        }
      />

      {/* Info Central Reverted to clean style */}
      <div
        className={cn(
          'text-center space-y-3 py-10 rounded-[48px] border shadow-md transition-all duration-500',
          evento.estado === 'en-curso'
            ? 'bg-emerald-100/60 border-emerald-200'
            : evento.estado === 'finalizado'
              ? 'bg-red-100/60 border-red-200'
              : 'bg-orange-100/60 border-orange-200'
        )}
      >
        <Badge
          variant={
            evento.estado === 'en-curso'
              ? 'en-curso'
              : evento.estado === 'finalizado'
                ? 'finalizado'
                : 'pendiente'
          }
          size="md"
          className="px-6 py-2 mb-2 shadow-sm"
        >
          {evento.estado === 'en-curso' ? (
            <Activity size={14} className="animate-pulse" />
          ) : evento.estado === 'finalizado' ? (
            <CheckCircle2 size={14} />
          ) : (
            <Timer size={14} />
          )}
          {evento.estado.replace('-', ' ')}
        </Badge>
        <h2 className="text-4xl font-black text-neutral-900 uppercase tracking-tight leading-snug px-6">
          {evento.titulo}
        </h2>
        <p className="text-neutral-600 font-bold capitalize text-sm">
          {new Date(evento.fecha_inicio).toLocaleDateString('es-ES', {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          })}
          ,{' '}
          {new Date(evento.fecha_inicio).toLocaleTimeString('es-ES', {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </p>
        {isCostalero && alreadyNotified && (
          <div
            className={cn(
              'mt-4 inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-bold uppercase tracking-widest shadow-lg transition-all duration-500',
              isNotificationRead ? 'bg-emerald-600 text-white' : 'bg-neutral-900 text-white'
            )}
          >
            <CheckCircle2
              size={14}
              className={cn(
                'transition-colors',
                isNotificationRead ? 'text-white' : 'text-emerald-400'
              )}
            />
            <span>{isNotificationRead ? 'Respuesta Leída' : 'Respuesta Enviada'}</span>
          </div>
        )}
      </div>

      {/* Simple Stats Grid */}
      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white p-5 rounded-[24px] border border-black/5 shadow-sm flex flex-col items-center justify-center text-center space-y-1">
          <span className="text-3xl font-black text-emerald-600">{stats.presentes}</span>
          <span className="text-[10px] font-black text-neutral-400 uppercase tracking-tighter">
            Presentes
          </span>
        </div>
        <div className="bg-white p-5 rounded-[24px] border border-black/5 shadow-sm flex flex-col items-center justify-center text-center space-y-1">
          <span className="text-3xl font-black text-amber-500">{stats.justificados}</span>
          <span className="text-[10px] font-black text-neutral-400 uppercase tracking-tighter">
            Justif.
          </span>
        </div>
        <div className="bg-white p-5 rounded-[24px] border border-black/5 shadow-sm flex flex-col items-center justify-center text-center space-y-1">
          <span className="text-3xl font-black text-red-500">{stats.ausentes}</span>
          <span className="text-[10px] font-black text-neutral-400 uppercase tracking-tighter">
            Ausentes
          </span>
        </div>
      </div>

      {/* Action Buttons Grid */}
      <div className="grid grid-cols-2 gap-3">
        {actionButtons.map((btn) => (
          <button
            key={btn.label}
            onClick={'action' in btn ? btn.action : () => router.push(btn.href!)}
            className={cn(
              'h-16 rounded-2xl flex flex-col items-center justify-center gap-2 text-white font-black text-[9px] uppercase tracking-widest shadow-md active:scale-[0.98] transition-all',
              btn.color
            )}
          >
            <btn.icon size={20} />
            {btn.label.split(' ').slice(0, 2).join(' ')}
          </button>
        ))}
      </div>

      {/* Lists Section */}
      {!isCostalero && (
        <div className="space-y-4 pt-4">
          <h3 className="text-xl font-black text-neutral-900 tracking-tight">
            Listas de Asistencia
          </h3>
          <div className="space-y-3">
            <button
              onClick={() => router.push(`/eventos/${params.id}/asistentes`)}
              className="w-full bg-white p-5 rounded-[24px] border border-black/5 shadow-sm flex items-center justify-between group active:scale-[0.98] transition-all"
            >
              <div className="flex items-center gap-4">
                <div className="p-3 rounded-2xl bg-blue-50 text-blue-600 shadow-inner">
                  <Users size={24} />
                </div>
                <div className="text-left">
                  <p className="font-extrabold text-neutral-900 text-sm italic">Ver Asistentes</p>
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-tight">
                    {stats.presentes + stats.justificados} registrados
                  </p>
                </div>
              </div>
              <ChevronRight
                className="text-neutral-300 group-hover:text-primary transition-colors"
                size={20}
              />
            </button>
            <button
              onClick={() => router.push(`/eventos/${params.id}/pendientes`)}
              className="w-full bg-white p-5 rounded-[24px] border border-black/5 shadow-sm flex items-center justify-between group active:scale-[0.98] transition-all"
            >
              <div className="flex items-center gap-4">
                <div className="p-3 rounded-2xl bg-amber-50 text-amber-600 shadow-inner">
                  <Hourglass size={24} />
                </div>
                <div className="text-left">
                  <p className="font-extrabold text-neutral-900 text-sm italic">Ver Pendientes</p>
                  <p className="text-[10px] text-neutral-400 font-bold uppercase tracking-tight">
                    {stats.pendientes} sin registrar
                  </p>
                </div>
              </div>
              <ChevronRight
                className="text-neutral-300 group-hover:text-primary transition-colors"
                size={20}
              />
            </button>
          </div>
        </div>
      )}

      {/* Absence Modal */}
      {showAbsenceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white w-full max-w-md rounded-[32px] p-6 space-y-6 shadow-2xl animate-in zoom-in-95">
            <div className="flex justify-between items-center text-neutral-900">
              <h3 className="text-lg font-black uppercase italic">Motivo de Ausencia</h3>
              <button
                onClick={() => setShowAbsenceModal(false)}
                className="p-2 bg-neutral-100 rounded-full hover:bg-neutral-200"
              >
                <X size={20} className="text-neutral-500" />
              </button>
            </div>
            <textarea
              value={absenceReason}
              onChange={(e) => setAbsenceReason(e.target.value)}
              placeholder="Escribe tu motivo aquí..."
              className="w-full h-32 p-4 rounded-2xl bg-neutral-50 border border-neutral-200 text-neutral-900 font-medium text-sm focus:ring-2 focus:ring-primary/50 outline-none transition-all resize-none"
            />
            <Button
              onClick={handleConfirmAbsence}
              disabled={!absenceReason.trim() || loading}
              className="w-full h-14 rounded-xl bg-primary text-white font-black uppercase tracking-widest text-xs flex items-center justify-center gap-2"
            >
              {loading ? (
                'Enviando...'
              ) : (
                <>
                  <Send size={18} /> Enviar Notificación
                </>
              )}
            </Button>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        onConfirm={confirmDelete}
        title={evento ? `¿Borrar "${evento.titulo}"?` : '¿Borrar evento?'}
        description="Se eliminarán también las asistencias asociadas."
        confirmLabel="Borrar evento"
        variant="danger"
      />
    </div>
  );
}
