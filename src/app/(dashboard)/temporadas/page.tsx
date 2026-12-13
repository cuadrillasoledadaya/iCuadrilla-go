'use client';

import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Calendar, Check, Plus, Trophy } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useUserRole } from '@/hooks/useUserRole';
import { useTemporadas } from '@/hooks/useTemporadas';
import { PageHeader } from '@/components/ui/page-header';
import { SectionHeader } from '@/components/ui/section-header';
import { useToast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

export default function GestionTemporadas() {
  const router = useRouter();
  const { isAdmin, isMaster, loading: roleLoading } = useUserRole();
  const toast = useToast();
  const { temporadas, loading, refetch } = useTemporadas();
  const [nuevaTemporada, setNuevaTemporada] = useState('');
  const [creating, setCreating] = useState(false);
  const [showChangeSeasonDialog, setShowChangeSeasonDialog] = useState(false);
  const [pendingSeasonId, setPendingSeasonId] = useState<string | null>(null);

  const handleActivar = (id: string) => {
    if (!isAdmin && !isMaster) {
      toast.warning('No tienes permisos para realizar esta acción.');
      return;
    }
    setPendingSeasonId(id);
    setShowChangeSeasonDialog(true);
  };

  const confirmChangeSeason = async () => {
    if (!pendingSeasonId) return;
    const id = pendingSeasonId;
    setShowChangeSeasonDialog(false);
    setPendingSeasonId(null);

    // Cada update se verifica: antes se ignoraba el resultado y un fallo de
    // RLS o del trigger quedaba invisible (la pantalla se redibujaba igual).
    const { error: deactivateError } = await supabase
      .from('temporadas')
      .update({ activa: false })
      .neq('id', '00000000-0000-0000-0000-000000000000');

    if (deactivateError) {
      toast.error(`No se pudo desactivar la temporada actual: ${deactivateError.message}`);
      return;
    }

    const { error: activateError } = await supabase
      .from('temporadas')
      .update({ activa: true })
      .eq('id', id);

    if (activateError) {
      toast.error(`No se pudo activar la temporada: ${activateError.message}`);
      return;
    }

    toast.success('Temporada activada. Las puntuaciones se reiniciaron.');
    refetch();
  };

  const crearYClonar = async () => {
    if (!isAdmin && !isMaster) return;
    if (!nuevaTemporada.trim()) return;
    setCreating(true);

    try {
      // 1. Obtener la temporada activa ACTUAL (antes de desactivar)
      // Esto servirá de base para clonar datos
      const { data: oldSeason } = await supabase
        .from('temporadas')
        .select('id')
        .eq('activa', true)
        .single();

      // 2. Desactivar resto
      const { error: resetError } = await supabase
        .from('temporadas')
        .update({ activa: false })
        .neq('id', '00000000-0000-0000-0000-000000000000');

      if (resetError) throw resetError;

      // 3. Crear nueva temporada
      const { data: newSeason, error: tempError } = await supabase
        .from('temporadas')
        .insert([{ nombre: nuevaTemporada, activa: true }])
        .select()
        .single();

      if (tempError) throw tempError;

      // 4. CLONAR DATOS
      // A. Perfil de seccion (Datos Palio)
      if (oldSeason) {
        const { data: oldProfile } = await supabase
          .from('perfil_trabajaderas')
          .select('trabajadera, altura_cm')
          .eq('temporada_id', oldSeason.id);

        if (oldProfile && oldProfile.length > 0) {
          const newProfileRows = oldProfile.map((p) => ({
            temporada_id: newSeason.id,
            trabajadera: p.trabajadera,
            altura_cm: p.altura_cm,
          }));

          const { error: cloneError } = await supabase
            .from('perfil_trabajaderas')
            .insert(newProfileRows);

          if (cloneError) {
            console.error('Error clonando perfil:', cloneError);
            toast.error('Error al clonar el perfil de trabajaderas');
          }
        }
      }

      // B. Pertenencia de costaleros (v1.7 fase 1.5, T6)
      // La pertenencia vive en `costalero_temporada`: la nueva temporada nace
      // como copia INDEPENDIENTE de la temporada previa (S3). Se copian
      // trabajadera/puesto/puesto_secundario/suplemento/altura/ano_ingreso/rol/
      // estado; la puntuación SIEMPRE arranca en 0 porque se rellena con la
      // asistencia a los eventos de cada temporada (S4).
      if (oldSeason) {
        const { data: oldMembership, error: membershipReadError } = await supabase
          .from('costalero_temporada')
          .select(
            'costalero_id, trabajadera, puesto, puesto_secundario, suplemento, altura, ano_ingreso, rol, estado'
          )
          .eq('temporada_id', oldSeason.id);

        if (membershipReadError) {
          console.error('Error leyendo la pertenencia anterior:', membershipReadError);
          toast.error('Error al clonar la cuadrilla de la temporada anterior');
        } else if (oldMembership && oldMembership.length > 0) {
          const newMembershipRows = oldMembership.map((m) => ({
            costalero_id: m.costalero_id,
            temporada_id: newSeason.id,
            trabajadera: m.trabajadera,
            puesto: m.puesto,
            puesto_secundario: m.puesto_secundario,
            suplemento: m.suplemento,
            altura: m.altura,
            ano_ingreso: m.ano_ingreso,
            rol: m.rol,
            estado: m.estado,
            puntuacion_total: 0,
          }));

          const { error: cloneError } = await supabase
            .from('costalero_temporada')
            .insert(newMembershipRows);

          if (cloneError) {
            console.error('Error clonando pertenencia:', cloneError);
            toast.error('Error al clonar la cuadrilla de la temporada anterior');
          }
        }
      }

      toast.success(
        `Temporada ${nuevaTemporada} creada y activada correctamente.\n\nDatos del palio migrados desde la temporada anterior.`
      );
      setNuevaTemporada('');
      refetch();
    } catch (e: unknown) {
      toast.error('Error al crear la temporada: ' + (e instanceof Error ? e.message : 'Error desconocido'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="min-h-screen bg-background pb-32 animate-in fade-in duration-500">
      {/* Header */}
      <PageHeader variant="sticky" title="Control de Temporadas" back={{ onClick: () => router.back() }} />

      <div className="p-6 space-y-8">
        {/* Crear Nueva */}
        {(isAdmin || isMaster) && (
          <div className="bg-white p-6 rounded-[32px] shadow-sm border border-black/5 space-y-4">
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 bg-primary/10 rounded-xl text-primary">
                <Plus size={20} />
              </div>
              <h2 className="text-lg font-black uppercase tracking-tight text-neutral-900">
                Nueva Temporada
              </h2>
            </div>

            <div className="flex gap-3">
              <Input
                placeholder="Ej: 2026, 2027..."
                value={nuevaTemporada}
                onChange={(e) => setNuevaTemporada(e.target.value)}
                className="h-12 rounded-xl border-black/10 bg-neutral-50 font-bold uppercase tracking-wider text-neutral-900"
              />
              <Button
                onClick={crearYClonar}
                disabled={!nuevaTemporada.trim() || creating}
                className="h-12 px-6 rounded-xl bg-neutral-900 text-white font-black uppercase tracking-widest hover:bg-black transition-colors"
              >
                {creating ? 'Creando...' : 'Crear'}
              </Button>
            </div>
          </div>
        )}

        {/* History Section */}
        <div>
          <SectionHeader title="Historial" className="mb-4 px-2" />
          <div className="space-y-3">
            {loading ? (
              <div className="text-center py-10">
                <div className="animate-spin h-8 w-8 border-2 border-primary border-t-transparent rounded-full mx-auto"></div>
              </div>
            ) : (
              (temporadas ?? []).map((t) => (
                <div
                  key={t.id}
                  className={cn(
                    'relative p-5 rounded-[24px] border transition-all duration-300 flex items-center justify-between group',
                    t.activa
                      ? 'bg-white border-primary shadow-lg scale-[1.02] z-10'
                      : 'bg-white/50 border-black/5 hover:bg-white hover:border-black/10 hover:shadow-md'
                  )}
                >
                  <div className="flex items-center gap-4">
                    <div
                      className={cn(
                        'p-3 rounded-2xl flex items-center justify-center transition-colors',
                        t.activa
                          ? 'bg-primary text-white shadow-md'
                          : 'bg-neutral-100 text-neutral-400'
                      )}
                    >
                      {t.activa ? <Trophy size={20} /> : <Calendar size={20} />}
                    </div>
                    <div>
                      <h4
                        className={cn(
                          'text-lg font-black uppercase tracking-tight',
                          t.activa ? 'text-neutral-900' : 'text-neutral-500'
                        )}
                      >
                        {t.nombre}
                      </h4>
                      <span
                        className={cn(
                          'text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full inline-block mt-1',
                          t.activa
                            ? 'bg-green-100 text-green-700'
                            : 'bg-neutral-100 text-neutral-400'
                        )}
                      >
                        {t.activa ? 'Temporada Activa' : 'Finalizada'}
                      </span>
                    </div>
                  </div>

                  {!t.activa && (
                    <button
                      onClick={() => handleActivar(t.id)}
                      className="opacity-0 group-hover:opacity-100 p-2 bg-neutral-900 text-white rounded-xl text-[10px] font-bold uppercase tracking-widest hover:bg-neutral-800 transition-all transform translate-x-4 group-hover:translate-x-0"
                    >
                      Activar
                    </button>
                  )}

                  {t.activa && (
                    <div className="absolute top-0 right-0 p-3">
                      <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse shadow-[0_0_10px_rgba(34,197,94,0.5)]"></div>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={showChangeSeasonDialog}
        onClose={() => {
          setShowChangeSeasonDialog(false);
          setPendingSeasonId(null);
        }}
        onConfirm={confirmChangeSeason}
        title="¿Cambiar la temporada activa?"
        description="Se desactivará la temporada activa actual."
        confirmLabel="Cambiar temporada"
        variant="default"
      />
    </div>
  );
}
