'use client';

import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Save, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { PuestoSelect } from '@/components/ui/puesto-select';
import { Spinner } from '@/components/ui/spinner';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';

const formSchema = z
  .object({
    nombre: z.string().min(2, 'El nombre es obligatorio'),
    apellidos: z.string().min(2, 'Los apellidos son obligatorios'),
    apodo: z.string().optional(),
    email: z.string().email('Email inválido').optional().or(z.literal('')).nullable(),
    telefono: z.string().optional().nullable(),
    altura: z.string().optional(),
    trabajadera: z.string().regex(/^[1-7]$/, 'Debe ser del 1 al 7'),
    puesto: z.string().min(2, 'El puesto es obligatorio'),
    puesto_secundario: z.string().optional(),
    suplemento: z.string().optional(),
    ano_ingreso: z.string().optional(),
  })
  .refine((data) => !data.puesto_secundario || data.puesto_secundario !== data.puesto, {
    message: 'El puesto secundario no puede ser igual al puesto principal',
    path: ['puesto_secundario'],
  });

type ActiveTemporada = { id: string };

/** Resolve the season with activa=true, or null when none is configured. */
async function getActiveTemporada(): Promise<ActiveTemporada | null> {
  const { data } = await supabase
    .from('temporadas')
    .select('id')
    .eq('activa', true)
    .limit(1)
    .maybeSingle();
  return data ?? null;
}

/** Extract a human message from a PostgrestError or a plain Error. */
function errorDetail(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return 'Error desconocido';
}

export default function EditarCostalero() {
  const params = useParams();
  const router = useRouter();
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [showDeleteDialog, setShowDeleteDialog] = useState(false);

  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
    reset,
  } = useForm<z.infer<typeof formSchema>>({
    resolver: zodResolver(formSchema),
  });

  useEffect(() => {
    const fetchCostalero = async () => {
      // Identity fields (nombre/apellidos/apodo/email/telefono) always come
      // from `costaleros`; per-season fields come from `costalero_temporada`
      // of the ACTIVE season. The legacy per-season columns are still present
      // until phase 2 and are kept in sync by the TODO(phase2) mirrors below,
      // so they double as the fallback when no membership row exists.
      const { data: persona } = await supabase
        .from('costaleros')
        .select('*')
        .eq('id', params.id)
        .single();

      if (persona) {
        const { data: temporadaActiva } = await supabase
          .from('temporadas')
          .select('id')
          .eq('activa', true)
          .limit(1)
          .maybeSingle();

        let pertenencia: Record<string, unknown> | null = null;
        if (temporadaActiva) {
          const { data } = await supabase
            .from('costalero_temporada')
            .select(
              'trabajadera, puesto, puesto_secundario, suplemento, altura, ano_ingreso, estado, rol, puntuacion_total'
            )
            .eq('costalero_id', params.id)
            .eq('temporada_id', temporadaActiva.id)
            .maybeSingle();
          pertenencia = data;
        }

        const merged = { ...persona, ...(pertenencia ?? {}) };
        reset({
          ...merged,
          apodo: merged.apodo || '',
          altura: merged.altura?.toString(),
          trabajadera: merged.trabajadera?.toString(),
          suplemento: merged.suplemento != null ? Number(merged.suplemento).toFixed(1) : '',
          ano_ingreso: merged.ano_ingreso?.toString(),
          email: merged.email || '',
          telefono: merged.telefono || '',
          puesto_secundario: merged.puesto_secundario || '',
        });
      }
      setLoading(false);
    };
    fetchCostalero();
  }, [params.id, reset]);

  const onSubmit = async (values: z.infer<typeof formSchema>) => {
    setSaving(true);
    setMessage('');

    try {
      const temporadaActiva = await getActiveTemporada();

      // Identity fields stay on `costaleros` (v1.7 split).
      const { error: identityError } = await supabase
        .from('costaleros')
        .update({
          nombre: values.nombre,
          apellidos: values.apellidos,
          apodo: values.apodo || null,
          email: values.email ? values.email.toLowerCase() : null,
          telefono: values.telefono || null,
        })
        .eq('id', params.id);

      if (identityError) throw identityError;

      const seasonFields = {
        trabajadera: parseInt(values.trabajadera),
        puesto: values.puesto,
        puesto_secundario: values.puesto_secundario || null,
        suplemento: values.suplemento ? parseFloat(values.suplemento) : null,
        altura: values.altura ? parseFloat(values.altura) : null,
        ano_ingreso: values.ano_ingreso ? parseInt(values.ano_ingreso) : null,
        updated_at: new Date().toISOString(),
      };

      if (temporadaActiva) {
        // Per-season fields belong to the ACTIVE season's membership row.
        // Upsert: the backfill created one row per member per season, but an
        // alta made before this code shipped may still lack it.
        const { error: pertenenciaError } = await supabase
          .from('costalero_temporada')
          .upsert(
            {
              costalero_id: params.id as string,
              temporada_id: temporadaActiva.id,
              // estado/rol are NOT written here: the edit form does not expose
              // them, and overwriting them would silently reactivate a baja
              // (or reset a season role). They are owned by the alta/baja
              // flows and the season clone.
              ...seasonFields,
            },
            { onConflict: 'costalero_id,temporada_id' }
          );

        if (pertenenciaError) throw pertenenciaError;

        // TODO(phase2): mirror per-season values onto `costaleros` so the
        // screens not yet migrated (eventos, puntuación, iguala) keep showing
        // coherent data. Remove together with the legacy columns.
        const { error: mirrorError } = await supabase
          .from('costaleros')
          .update(seasonFields)
          .eq('id', params.id);

        if (mirrorError) throw mirrorError;
      } else {
        // TODO(phase2): no active season configured; writing the legacy
        // columns is the only option left. Remove once membership is
        // mandatory.
        const { error: legacyError } = await supabase
          .from('costaleros')
          .update(seasonFields)
          .eq('id', params.id);

        if (legacyError) throw legacyError;
      }

      setMessage('¡Datos actualizados con éxito!');
      setTimeout(() => router.push('/cuadrilla'), 1500);
    } catch (error: unknown) {
      setMessage(`Error: ${errorDetail(error)}`);
    }
    setSaving(false);
  };

  const requestDelete = () => {
    setShowDeleteDialog(true);
  };

  const confirmDelete = async () => {
    setShowDeleteDialog(false);

    setSaving(true);
    const { error } = await supabase.from('costaleros').delete().eq('id', params.id);

    if (error) {
      toast.error('Error al eliminar: ' + error.message);
    } else {
      router.push('/cuadrilla');
    }
    setSaving(false);
  };

  if (loading)
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner size="lg" color="accent" />
      </div>
    );

  return (
    <div className="p-6 space-y-8 pb-32 animate-in fade-in duration-700 max-w-2xl mx-auto">
      <PageHeader title="Editar Datos" subtitle="Actualización de Expediente" back />

      <form
        onSubmit={handleSubmit(onSubmit)}
        className="bg-white p-6 space-y-6 rounded-[2rem] border border-black/5 shadow-sm"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Nombre
            </label>
            <Input
              {...register('nombre')}
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
            />
            {errors.nombre && <p className="text-xs text-red-500">{errors.nombre.message}</p>}
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Apellidos
            </label>
            <Input
              {...register('apellidos')}
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
            />
            {errors.apellidos && <p className="text-xs text-red-500">{errors.apellidos.message}</p>}
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Apodo (Opcional)
            </label>
            <Input
              {...register('apodo')}
              placeholder="Ej: El Rubio, Pepe..."
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
            />
            <p className="text-[10px] text-neutral-500 italic">
              Si se especifica, se mostrará en lugar del nombre completo
            </p>
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Email
            </label>
            <Input
              {...register('email')}
              type="email"
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
            />
            {errors.email && <p className="text-xs text-red-500">{errors.email.message}</p>}
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Teléfono
            </label>
            <Input
              {...register('telefono')}
              type="tel"
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Altura (m)
            </label>
            <Input
              {...register('altura')}
              type="number"
              step="0.01"
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Trabajadera (1-7)
            </label>
            <select
              {...register('trabajadera')}
              className="w-full bg-white border border-black/10 h-12 rounded-xl px-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
            >
              {Array.from({ length: 7 }, (_, i) => i + 1).map((val) => (
                <option key={val} value={val} className="text-black bg-white">
                  Trabajadera {val}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Puesto
            </label>
            <Controller
              name="puesto"
              control={control}
              render={({ field }) => (
                <PuestoSelect
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  includeEmpty={true}
                  className="w-full bg-white border border-black/10 h-12 rounded-xl px-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
                />
              )}
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Puesto Secundario
            </label>
            <Controller
              name="puesto_secundario"
              control={control}
              render={({ field }) => (
                <PuestoSelect
                  value={field.value ?? ''}
                  onChange={field.onChange}
                  includeEmpty={true}
                  placeholder="Sin puesto secundario"
                  className="w-full bg-white border border-black/10 h-12 rounded-xl px-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
                />
              )}
            />
            {errors.puesto_secundario && (
              <p className="text-xs text-red-500">{errors.puesto_secundario.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Suplemento (cm)
            </label>
            <select
              {...register('suplemento')}
              className="w-full bg-white border border-black/10 h-12 rounded-xl px-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
            >
              <option value="" className="text-black bg-white">
                Sin suplemento
              </option>
              {Array.from({ length: 12 }, (_, i) => (0.5 * (i + 1)).toFixed(1)).map((val) => (
                <option key={val} value={val} className="text-black bg-white">
                  {val} cm
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Año de Ingreso
            </label>
            <Input
              {...register('ano_ingreso')}
              type="number"
              className="bg-white border-black/10 h-12 rounded-xl text-neutral-900 placeholder:text-neutral-400"
              placeholder="Ej. 2018"
            />
          </div>
        </div>

        <div className="flex flex-col gap-3 pt-4">
          <Button
            type="submit"
            disabled={saving}
            className="w-full bg-primary hover:bg-primary/90 text-white font-black h-14 rounded-2xl gap-2 shadow-lg shadow-primary/20 tracking-widest text-xs"
          >
            <Save size={20} />
            {saving ? 'GUARDANDO...' : 'GUARDAR CAMBIOS'}
          </Button>

          <Button
            type="button"
            onClick={requestDelete}
            disabled={saving}
            className="w-full bg-red-600/10 border border-red-600/30 text-red-500 hover:bg-red-600/20 font-bold h-14 rounded-2xl gap-2"
          >
            <Trash2 size={18} />
            ELIMINAR COSTALERO
          </Button>
        </div>
      </form>

      {message && (
        <div
          className={cn(
            'p-4 rounded-2xl text-center font-bold animate-in fade-in zoom-in-95 duration-300',
            message.includes('Error')
              ? 'bg-red-500/10 text-red-500 border border-red-500/20'
              : 'bg-green-500/10 text-green-500 border border-green-500/20'
          )}
        >
          {message}
        </div>
      )}

      <ConfirmDialog
        isOpen={showDeleteDialog}
        onClose={() => setShowDeleteDialog(false)}
        onConfirm={confirmDelete}
        title="¿Eliminar este costalero?"
        description="Esta acción no se puede deshacer."
        confirmLabel="Borrar"
        variant="danger"
      />
    </div>
  );
}
