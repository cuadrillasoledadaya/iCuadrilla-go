'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Evento } from '@/hooks/useEventos';
import { CheckCircle2, XCircle, FileText, MoreVertical, Clock } from 'lucide-react';
import { useParams, useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { addToSyncQueue } from '@/lib/offline-utils';
import { resolveEventTemporadaId, fetchSeasonMembers } from '../../_lib/temporada';

interface Costalero {
  id: string;
  nombre: string;
  apellidos: string;
  trabajadera: number;
  puesto: string;
  estado?: string | 'justificada' | null;
}

export default function PendientesPage() {
  const params = useParams();
  const router = useRouter();
  const toast = useToast();
  const [evento, setEvento] = useState<Evento | null>(null);
  const [pendientes, setPendientes] = useState<Costalero[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedCostalero, setSelectedCostalero] = useState<Costalero | null>(null);

  useEffect(() => {
    const fetchData = async () => {
      setLoading(true);
      // 1. Fetch Evento
      const { data: eventData } = await supabase
        .from('eventos')
        .select('*')
        .eq('id', params.id)
        .single();
      if (!eventData) return;
      setEvento(eventData);

      // 2. Membership of the EVENT's season & Asistencias. The season comes
      //    from the event itself so a past event lists the roster as it was
      //    that season, not the current `costaleros` mirror.
      const temporadaId = await resolveEventTemporadaId(eventData.temporada_id);
      if (!temporadaId) {
        setPendientes([]);
        setLoading(false);
        return;
      }

      const [allCostaleros, asistenciasRes] = await Promise.all([
        // The page has no try/catch (mirrors the legacy no-throw queries):
        // a failed membership read degrades to an empty list instead of an
        // unhandled rejection.
        fetchSeasonMembers(temporadaId).catch(() => []),
        supabase.from('asistencias').select('*').eq('evento_id', params.id),
      ]);

      const allAsistencias = asistenciasRes.data || [];

      // 3. Filter Pendientes (NO tiene registro en asistencias)
      const filtered = allCostaleros.filter((c) => {
        const asistencia = allAsistencias.find((a: { costalero_id: string }) => a.costalero_id === c.id);
        return !asistencia; // Si NO tiene asistencia, es pendiente.
      });

      setPendientes(filtered);
      setLoading(false);
    };

    fetchData();

    // Re-fetch when window regains focus (e.g., navigating back from Asistentes)
    const handleFocus = () => fetchData();
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [params.id]);

  const updateStatus = async (newStatus: 'presente' | 'justificado' | 'ausente') => {
    if (!selectedCostalero || !evento) return;
    // setLoading(true); // Removed to rely on optimistic UI and prevent hanging

    const dateObj = new Date(evento.fecha_inicio);
    const eventDate = `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;

    if (newStatus === 'presente' || newStatus === 'justificado' || newStatus === 'ausente') {
      // Optimistic Update: Remove from list immediately
      setPendientes((prev) => prev.filter((p) => p.id !== selectedCostalero.id));
      setSelectedCostalero(null);

      const dbStatus = newStatus === 'justificado' ? 'justificada' : newStatus;

      // Sync queue payload (matches AttendancePayload in offline-utils.ts)
      const actionPayload = {
        costalero_id: selectedCostalero.id,
        evento_id: params.id as string,
        estado: dbStatus,
        isDelete: false,
      };

      if (!navigator.onLine) {
        addToSyncQueue({
          type: 'attendance_update',
          payload: actionPayload,
        });
        toast.info('Sin conexión: registrado en cola, se sincronizará cuando vuelvas a tener señal.');
        return;
      }

      try {
        const { error } = await supabase.from('asistencias').upsert(
          {
            costalero_id: selectedCostalero.id,
            evento_id: params.id,
            estado: dbStatus,
          },
          {
            onConflict: 'costalero_id,evento_id',
          }
        );

        if (error) throw error;
      } catch (error) {
        console.error('Error updating:', error);
        addToSyncQueue({
          type: 'attendance_update',
          payload: actionPayload,
        });
        toast.info('No se pudo registrar ahora; lo guardamos para sincronizar después.');
      }
    }
  };

  if (loading && !pendientes.length)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Spinner size="lg" />
      </div>
    );

  return (
    <div className="p-6 space-y-8 pb-32 animate-in fade-in duration-700 bg-background min-h-screen">
      {/* Header */}
      <PageHeader title="Pendientes" subtitle={`${pendientes.length} por llegar`} back />

      <div className="space-y-3">
        {pendientes.length === 0 ? (
          <div className="text-center py-10">
            <p className="font-bold text-emerald-500">¡Todos han fichado! 🎉</p>
          </div>
        ) : (
          pendientes.map((m) => (
            <button
              key={m.id}
              onClick={() => setSelectedCostalero(m)}
              className="w-full bg-white p-4 rounded-[20px] flex justify-between items-center transition-all border border-black/5 shadow-sm active:scale-[0.98]"
            >
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-full flex items-center justify-center bg-neutral-100 text-neutral-500 font-bold">
                  <Clock size={16} />
                </div>
                <div className="text-left">
                  <h3 className="font-bold text-neutral-900 text-sm italic">
                    {m.nombre} {m.apellidos}
                  </h3>
                  <div className="flex items-center gap-2 mt-0.5">
                    <span className="px-1.5 py-0.5 bg-neutral-100 text-neutral-500 text-[8px] font-black uppercase rounded-md border border-black/5">
                      T-{m.trabajadera}
                    </span>
                    <span className="text-[8px] text-neutral-400 font-bold uppercase tracking-wider">
                      Sin registrar
                    </span>
                  </div>
                </div>
              </div>
              <MoreVertical size={20} className="text-neutral-300" />
            </button>
          ))
        )}
      </div>

      {/* Modal de Cambio de Estado */}
      {selectedCostalero && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setSelectedCostalero(null)}
        >
          <div
            className="w-full max-w-md bg-white rounded-t-[32px] p-8 pb-32 space-y-6 animate-in slide-in-from-bottom duration-300"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="text-center space-y-2">
              <h3 className="text-2xl font-black text-neutral-900 uppercase tracking-tight">
                {selectedCostalero.nombre} {selectedCostalero.apellidos}
              </h3>
              <p className="text-sm font-medium text-neutral-400">
                ¿Qué ha pasado con este costalero?
              </p>
            </div>

            <div className="grid grid-cols-1 gap-3">
              <Button
                className="h-14 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-lg rounded-2xl"
                onClick={() => updateStatus('presente')}
              >
                <CheckCircle2 className="mr-2" /> HA LLEGADO (PRESENTE)
              </Button>
              <Button
                className="h-14 bg-amber-500 hover:bg-amber-600 text-white font-black text-lg rounded-2xl"
                onClick={() => updateStatus('justificado')}
              >
                <FileText className="mr-2" /> JUSTIFICAR FALTA
              </Button>
              <Button
                className="h-14 bg-red-500 hover:bg-red-600 text-white font-black text-lg rounded-2xl"
                onClick={() => updateStatus('ausente')}
              >
                <XCircle className="mr-2" /> MARCAR AUSENTE
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
