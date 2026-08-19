'use client';

import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useState } from 'react';
import { CheckCircle2, UserCog, X, ArrowRight, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';

const formSchema = z.object({
  nombre: z.string().min(2, 'El nombre es obligatorio'),
  apellidos: z.string().min(2, 'Los apellidos son obligatorios'),
  apodo: z.string().optional(),
  email: z.string().email('Email inválido').optional().or(z.literal('')),
  telefono: z.string().optional(),
  cargo: z.enum(['capataz', 'auxiliar', 'superadmin']),
  fecha_nombramiento: z.string().optional(),
  observaciones: z.string().optional(),
});

type CargoFormValues = z.infer<typeof formSchema>;

export default function AltaCargo() {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [newCargoName, setNewCargoName] = useState('');

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<CargoFormValues>({
    resolver: zodResolver(formSchema),
  });

  const onSubmit = async (values: CargoFormValues) => {
    setLoading(true);
    setMessage('');

    try {
      const { data: newCargo, error } = await supabase
        .from('cargos')
        .insert([
          {
            nombre: values.nombre,
            apellidos: values.apellidos,
            apodo: values.apodo || null,
            email: values.email ? values.email.toLowerCase() : null,
            telefono: values.telefono || null,
            cargo: values.cargo,
            fecha_nombramiento: values.fecha_nombramiento || null,
            observaciones: values.observaciones || null,
            estado: 'activo',
          },
        ])
        .select()
        .single();

      if (error) throw error;

      setNewCargoName(`${values.nombre} ${values.apellidos} (${values.cargo})`);
      setShowSuccessModal(true);
      reset();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Error desconocido';
      console.error(error);
      setMessage(`Error: ${message}`);
    }
    setLoading(false);
  };

  return (
    <div className="max-w-2xl mx-auto p-6 space-y-8 bg-background min-h-screen pb-32">
      <PageHeader
        title="Alta de Cargo"
        subtitle="Nuevo Miembro de Dirección"
        back={{ href: '/ajustes/roles' }}
      />

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <label className="text-sm font-medium text-neutral-400">Nombre</label>
            <Input
              {...register('nombre')}
              className="bg-white border-black/10 text-neutral-900 placeholder:text-neutral-400 h-12 rounded-xl"
            />
            {errors.nombre && <p className="text-xs text-red-500">{errors.nombre.message}</p>}
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-neutral-400">Apellidos</label>
            <Input
              {...register('apellidos')}
              className="bg-white border-black/10 text-neutral-900 placeholder:text-neutral-400 h-12 rounded-xl"
            />
            {errors.apellidos && (
              <p className="text-xs text-red-500">{errors.apellidos.message}</p>
            )}
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-neutral-400">Apodo (Opcional)</label>
            <Input
              {...register('apodo')}
              placeholder="Ej: El Rubio, Pepe..."
              className="bg-white border-black/10 text-neutral-900 placeholder:text-neutral-400 h-12 rounded-xl"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-neutral-400">Email (Opcional)</label>
            <Input
              {...register('email')}
              type="email"
              className="bg-white border-black/10 text-neutral-900 placeholder:text-neutral-400 h-12 rounded-xl"
            />
            {errors.email && <p className="text-xs text-red-500">{errors.email.message}</p>}
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-neutral-400">Teléfono (Opcional)</label>
            <Input
              {...register('telefono')}
              type="tel"
              className="bg-white border-black/10 text-neutral-900 placeholder:text-neutral-400 h-12 rounded-xl"
            />
          </div>
          <div className="space-y-2">
            <label className="text-xs font-black uppercase tracking-widest text-neutral-500">
              Cargo
            </label>
            <select
              {...register('cargo')}
              className="w-full bg-white border border-black/10 h-12 rounded-xl px-3 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-primary/20 appearance-none"
            >
              <option value="" className="text-black bg-white">
                Selecciona...
              </option>
              <option value="capataz" className="text-black bg-white">
                Capataz
              </option>
              <option value="auxiliar" className="text-black bg-white">
                Auxiliar
              </option>
              <option value="superadmin" className="text-black bg-white">
                Superadmin
              </option>
            </select>
            {errors.cargo && <p className="text-xs text-red-500">{errors.cargo.message}</p>}
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-neutral-400">
              Fecha de Nombramiento (Opcional)
            </label>
            <Input
              {...register('fecha_nombramiento')}
              type="date"
              className="bg-white border-black/10 text-neutral-900 placeholder:text-neutral-400 h-12 rounded-xl"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="text-sm font-medium text-neutral-400">Observaciones (Opcional)</label>
          <textarea
            {...register('observaciones')}
            rows={3}
            className="w-full bg-white border border-black/10 rounded-xl px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-primary/20"
            placeholder="Notas internas sobre este cargo..."
          />
        </div>

        <Button
          type="submit"
          disabled={loading}
          className="w-full bg-primary text-white font-black h-14 rounded-2xl shadow-lg shadow-primary/20 uppercase tracking-widest text-xs"
        >
          {loading ? 'Registrando...' : 'DAR DE ALTA CARGO'}
        </Button>
      </form>

      {message && (
        <p
          className={`text-center font-medium ${message.includes('Error') ? 'text-red-400' : 'text-green-400'}`}
        >
          {message}
        </p>
      )}

      {/* Modal de Éxito */}
      {showSuccessModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-300">
          <div className="bg-white w-full max-w-sm rounded-[40px] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-300 relative">
            <button
              onClick={() => setShowSuccessModal(false)}
              className="absolute top-6 right-6 p-2 text-neutral-300 hover:text-neutral-900 transition-colors"
            >
              <X size={20} />
            </button>

            <div className="p-8 pt-12 text-center space-y-6">
              <div className="relative inline-block">
                <div className="absolute inset-0 bg-emerald-500 rounded-full blur-2xl opacity-20 animate-pulse" />
                <div className="relative w-20 h-20 bg-emerald-500 rounded-3xl flex items-center justify-center mx-auto shadow-lg shadow-emerald-500/20 rotate-3">
                  <CheckCircle2 size={40} className="text-white -rotate-3" />
                </div>
              </div>

              <div className="space-y-2">
                <h3 className="text-xl font-black uppercase tracking-tight text-neutral-900">
                  ¡Alta Completada!
                </h3>
                <p className="text-sm text-neutral-500 font-medium">
                  <span className="text-primary font-bold">{newCargoName}</span> ya forma parte
                  del equipo de dirección.
                </p>
              </div>

              <div className="space-y-3 pt-2">
                <button
                  onClick={() => setShowSuccessModal(false)}
                  className="w-full bg-primary text-white font-black h-14 rounded-2xl shadow-lg shadow-primary/20 flex items-center justify-center gap-2 group transition-all active:scale-95"
                >
                  <UserCog size={18} />
                  <span>DAR OTRA ALTA</span>
                  <ArrowRight
                    size={16}
                    className="group-hover:translate-x-1 transition-transform"
                  />
                </button>

                <Link href="/ajustes/roles" className="block w-full">
                  <button className="w-full bg-white border border-black/5 text-neutral-900 font-black h-14 rounded-2xl flex items-center justify-center gap-2 hover:bg-neutral-50 transition-all active:scale-95">
                    <ExternalLink size={18} className="text-neutral-400" />
                    <span>VER GESTIÓN DE CARGOS</span>
                  </button>
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
