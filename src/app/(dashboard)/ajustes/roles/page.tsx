'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import { UserCog, Search, ShieldCheck, ShieldAlert, UserCircle, UserPlus } from 'lucide-react';
import { useUserRole } from '@/hooks/useUserRole';
import { cn } from '@/lib/utils';
import { Spinner } from '@/components/ui/spinner';
import { PageHeader } from '@/components/ui/page-header';
import { useToast } from '@/components/ui/toast';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import Link from 'next/link';

interface Cargo {
  id: string;
  nombre: string;
  apellidos: string;
  cargo: 'capataz' | 'auxiliar' | 'superadmin';
  email: string | null;
  estado: 'activo' | 'baja';
}

export default function RolesPage() {
  const router = useRouter();
  const { isMaster, loading: roleLoading, canManageRoles, userEmail } = useUserRole();
  const toast = useToast();
  const [cargos, setCargos] = useState<Cargo[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [pendingRoleChange, setPendingRoleChange] = useState<{
    id: string;
    newCargo: 'capataz' | 'auxiliar' | 'superadmin';
    nombre: string;
  } | null>(null);
  const [pendingBaja, setPendingBaja] = useState<{ id: string; nombre: string } | null>(null);

  useEffect(() => {
    if (!roleLoading && !canManageRoles) {
      router.push('/dashboard');
      return;
    }
    fetchCargos();
  }, [roleLoading, canManageRoles]);

  const fetchCargos = async () => {
    const { data, error } = await supabase
      .from('cargos')
      .select('id, nombre, apellidos, cargo, email, estado')
      .order('apellidos', { ascending: true });

    if (!error && data) {
      setCargos(data as Cargo[]);
    }
    setLoading(false);
  };

  const handleRoleChange = (
    id: string,
    newCargo: 'capataz' | 'auxiliar' | 'superadmin',
    nombre: string
  ) => {
    setPendingRoleChange({ id, newCargo, nombre });
  };

  const confirmRoleChange = async () => {
    if (!pendingRoleChange) return;
    const { id, newCargo } = pendingRoleChange;
    setPendingRoleChange(null);

    setUpdatingId(id);
    const { error } = await supabase.from('cargos').update({ cargo: newCargo }).eq('id', id);

    if (!error) {
      setCargos((prev) =>
        prev.map((c) => (c.id === id ? { ...c, cargo: newCargo } : c))
      );
      toast.success('Cargo actualizado');
    } else {
      toast.error('Error al actualizar el cargo: ' + error.message);
    }
    setUpdatingId(null);
  };

  const handleBaja = (id: string, nombre: string) => {
    setPendingBaja({ id, nombre });
  };

  const confirmBaja = async () => {
    if (!pendingBaja) return;
    const { id } = pendingBaja;
    setPendingBaja(null);

    setUpdatingId(id);
    const { error } = await supabase.from('cargos').update({ estado: 'baja' }).eq('id', id);

    if (!error) {
      setCargos((prev) =>
        prev.map((c) => (c.id === id ? { ...c, estado: 'baja' } : c))
      );
      toast.success('Cargo dado de baja');
    } else {
      toast.error('Error al dar de baja: ' + error.message);
    }
    setUpdatingId(null);
  };

  // Filter: exclude master account + search query + exclude already-baja cargos
  const filteredCargos = cargos.filter((c) => {
    const matchesSearch = `${c.nombre} ${c.apellidos}`
      .toLowerCase()
      .includes(searchQuery.toLowerCase());
    const isMasterSelf =
      isMaster && userEmail && c.email?.toLowerCase() === userEmail.toLowerCase();
    return matchesSearch && !isMasterSelf && c.estado === 'activo';
  });

  if (roleLoading || loading)
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Spinner size="lg" />
      </div>
    );

  return (
    <div className="p-6 space-y-8 pb-32 animate-in fade-in duration-700 bg-background min-h-screen">
      {/* Header */}
      <PageHeader title="Gestión de Cargos" eyebrow="SUPERADMIN PANEL" back />

      {/* Acciones */}
      <div className="flex gap-3">
        <Link href="/cargos/nuevo" className="flex-1">
          <button className="w-full bg-primary text-white font-black h-14 rounded-2xl shadow-lg shadow-primary/20 uppercase tracking-widest text-xs flex items-center justify-center gap-2 transition-all active:scale-95">
            <UserPlus size={18} />
            NUEVO CARGO
          </button>
        </Link>
      </div>

      {/* Search */}
      <div className="relative group">
        <Search
          className="absolute left-4 top-1/2 -translate-y-1/2 text-neutral-400 group-focus-within:text-primary transition-colors"
          size={20}
        />
        <input
          type="text"
          placeholder="Buscar por nombre..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full h-14 pl-12 pr-6 bg-white border border-black/5 rounded-[20px] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-primary/20 transition-all shadow-sm"
        />
      </div>

      {/* List */}
      <div className="space-y-4">
        <div className="flex items-center gap-2 px-2">
          <UserCog size={16} className="text-neutral-400" />
          <p className="text-xs font-bold text-neutral-500 uppercase tracking-widest">
            {filteredCargos.length} cargos activos
          </p>
        </div>

        {filteredCargos.length === 0 ? (
          <div className="bg-white p-8 rounded-[28px] border border-black/5 text-center space-y-2">
            <UserCog size={32} className="text-neutral-300 mx-auto" />
            <p className="text-sm text-neutral-500 font-medium">No hay cargos activos registrados.</p>
            <p className="text-xs text-neutral-400">
              Usa el botón superior para dar de alta un nuevo cargo.
            </p>
          </div>
        ) : (
          <div className="grid gap-3">
            {filteredCargos.map((cargo) => (
              <div
                key={cargo.id}
                className="bg-white p-5 rounded-[28px] border border-black/5 shadow-sm space-y-4 group hover:border-primary/20 transition-all duration-300"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <div
                      className={cn(
                        'p-3 rounded-2xl transition-colors',
                        cargo.cargo === 'capataz'
                          ? 'bg-primary/10 text-primary'
                          : cargo.cargo === 'auxiliar'
                            ? 'bg-amber-100 text-amber-600'
                            : 'bg-purple-100 text-purple-600'
                      )}
                    >
                      {cargo.cargo === 'capataz' ? (
                        <ShieldCheck size={24} />
                      ) : cargo.cargo === 'auxiliar' ? (
                        <ShieldAlert size={24} />
                      ) : (
                        <UserCircle size={24} />
                      )}
                    </div>
                    <div>
                      <h3 className="font-bold text-neutral-900 leading-tight">
                        {cargo.nombre} {cargo.apellidos}
                      </h3>
                      <p className="text-[10px] font-bold text-neutral-400 uppercase tracking-widest mt-0.5">
                        {cargo.email || 'Sin email'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    disabled={updatingId === cargo.id}
                    onClick={() =>
                      handleRoleChange(
                        cargo.id,
                        'auxiliar',
                        `${cargo.nombre} ${cargo.apellidos}`
                      )
                    }
                    className={cn(
                      'flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all',
                      cargo.cargo === 'auxiliar'
                        ? 'bg-amber-500 text-white shadow-lg shadow-amber-100'
                        : 'bg-neutral-50 text-neutral-400 hover:bg-neutral-100'
                    )}
                  >
                    Auxiliar
                  </button>
                  <button
                    disabled={updatingId === cargo.id}
                    onClick={() =>
                      handleRoleChange(
                        cargo.id,
                        'capataz',
                        `${cargo.nombre} ${cargo.apellidos}`
                      )
                    }
                    className={cn(
                      'flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all',
                      cargo.cargo === 'capataz'
                        ? 'bg-primary text-white shadow-lg shadow-primary/20'
                        : 'bg-neutral-50 text-neutral-400 hover:bg-neutral-100'
                    )}
                  >
                    Capataz
                  </button>
                  <button
                    disabled={updatingId === cargo.id}
                    onClick={() =>
                      handleRoleChange(
                        cargo.id,
                        'superadmin',
                        `${cargo.nombre} ${cargo.apellidos}`
                      )
                    }
                    className={cn(
                      'flex-1 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all',
                      cargo.cargo === 'superadmin'
                        ? 'bg-purple-500 text-white shadow-lg shadow-purple-100'
                        : 'bg-neutral-50 text-neutral-400 hover:bg-neutral-100'
                    )}
                  >
                    Superadmin
                  </button>
                </div>

                <div className="pt-2 border-t border-black/5">
                  <button
                    disabled={updatingId === cargo.id}
                    onClick={() =>
                      handleBaja(cargo.id, `${cargo.nombre} ${cargo.apellidos}`)
                    }
                    className="w-full py-2 rounded-xl text-[10px] font-bold uppercase tracking-widest text-red-500 hover:bg-red-50 transition-colors"
                  >
                    Dar de baja este cargo
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={!!pendingRoleChange}
        onClose={() => setPendingRoleChange(null)}
        onConfirm={confirmRoleChange}
        title={
          pendingRoleChange
            ? `¿Cambiar el cargo de ${pendingRoleChange.nombre} a ${pendingRoleChange.newCargo.toUpperCase()}?`
            : ''
        }
        confirmLabel="Cambiar cargo"
        variant="default"
      />

      <ConfirmDialog
        isOpen={!!pendingBaja}
        onClose={() => setPendingBaja(null)}
        onConfirm={confirmBaja}
        title={pendingBaja ? `¿Dar de baja a ${pendingBaja.nombre}?` : ''}
        description="El cargo quedará inactivo pero el registro se conservará para historial."
        confirmLabel="Dar de baja"
        variant="danger"
      />
    </div>
  );
}
