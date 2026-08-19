import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { checkIsMaster } from '@/app/actions';
import type { User } from '@supabase/supabase-js';

export function useUserRole() {
  const [isCostalero, setIsCostalero] = useState<boolean | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [isMaster, setIsMaster] = useState<boolean | null>(null);
  const [rol, setRol] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [userId, setUserId] = useState<string | null>(null);
  const [costaleroId, setCostaleroId] = useState<string | null>(null);

  // Permission flags
  const [canManageEvents, setCanManageEvents] = useState(false);
  const [canManageAnnouncements, setCanManageAnnouncements] = useState(false);
  const [canManageSeasons, setCanManageSeasons] = useState(false);
  const [canManageRoles, setCanManageRoles] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    const checkRole = async (sessionUser?: User | null) => {
      try {
        // Si nos pasan un usuario (desde el evento), usamos ese. Si no, fetch.
        let user = sessionUser;

        if (!user) {
          const { data } = await supabase.auth.getUser();
          user = data.user;
        }

        if (!mounted) return;

        if (!user) {
          setIsCostalero(false);
          setIsAdmin(false);
          setIsMaster(false);
          setRol(null);
          setUserId(null);
          setCostaleroId(null);
          setUserEmail(null);

          // Reset permissions
          setCanManageEvents(false);
          setCanManageAnnouncements(false);
          setCanManageSeasons(false);
          setCanManageRoles(false);

          setLoading(false);
          return;
        }

        setUserId(user.id);
        setUserEmail(user.email ?? null);

        // 1. Identificar por Email Maestro (SUPERADMIN) - Validación segura servidor
        const isMasterEmail = user.email ? await checkIsMaster(user.email) : false;

        setIsMaster(isMasterEmail);

        // 2. Resolver rol: prioriza `cargos` (staff) sobre `costaleros` (porters).
        //    Antes del split v1.7.0, los roles capataz/auxiliar/superadmin vivían
        //    en `costaleros.rol`. Ahora viven en su propia tabla `cargos`.
        const { data: cargoData } = await supabase
          .from('cargos')
          .select('id, cargo')
          .eq('user_id', user.id)
          .maybeSingle();

        if (!mounted) return;

        let currentRol = 'costalero';
        let foundCostaleroRow = false;

        if (cargoData) {
          // El usuario es staff (capataz/auxiliar/superadmin)
          setIsCostalero(false);
          setCostaleroId(null);
          currentRol = cargoData.cargo;
        } else {
          // No es staff: buscar en costaleros (porter)
          const { data: costaleroData } = await supabase
            .from('costaleros')
            .select('id, rol')
            .eq('user_id', user.id)
            .maybeSingle();

          if (!mounted) return;

          if (costaleroData) {
            foundCostaleroRow = true;
            setIsCostalero(true);
            setCostaleroId(costaleroData.id);
            currentRol = costaleroData.rol || 'costalero';
          } else {
            setIsCostalero(false);
            setCostaleroId(null);
          }
        }

        // Si es Master Email, forzamos el rol a superadmin visualmente
        if (isMasterEmail) {
          currentRol = 'superadmin';
        }

        setRol(currentRol);

        // 3. Determinar permisos de Admin
        const isEffectiveAdmin =
          isMasterEmail ||
          !foundCostaleroRow ||
          currentRol === 'capataz' ||
          currentRol === 'auxiliar';
        setIsAdmin(isEffectiveAdmin);

        // 4. Configurar Flags de Permisos
        setCanManageEvents(isMasterEmail || currentRol === 'capataz' || currentRol === 'auxiliar');
        setCanManageAnnouncements(
          isMasterEmail || currentRol === 'capataz' || currentRol === 'auxiliar'
        );
        setCanManageSeasons(isMasterEmail);
        setCanManageRoles(isMasterEmail);
      } catch (error) {
        console.error('Error checking role:', error);
        if (mounted) {
          setIsCostalero(false);
          setIsAdmin(false);
          setIsMaster(false);
          setUserEmail(null);
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    // Escuchar cambios de autenticación
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'TOKEN_REFRESHED') {
        checkRole(session?.user);
      } else if (event === 'SIGNED_OUT') {
        checkRole(null);
      }
    });

    // Ejecutar check inicial
    checkRole();

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  return {
    isCostalero,
    isAdmin,
    isMaster,
    rol,
    loading,
    userId,
    costaleroId,
    canManageEvents,
    canManageAnnouncements,
    canManageSeasons,
    canManageRoles,
    userEmail,
  };
}
