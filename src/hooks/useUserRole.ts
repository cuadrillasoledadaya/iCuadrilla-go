import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { checkIsMaster } from '@/app/actions';
import type { User } from '@supabase/supabase-js';

/**
 * Role of a costalero in the ACTIVE season, read from `costalero_temporada`.
 * Returns null when there is no active season or no membership row (the
 * caller falls back to 'costalero'). Never reads `costaleros.rol`, which the
 * database pins to 'costalero' by CHECK constraint.
 */
async function fetchActiveSeasonRol(costaleroId: string): Promise<string | null> {
  const { data: temporadaActiva } = await supabase
    .from('temporadas')
    .select('id')
    .eq('activa', true)
    .limit(1)
    .maybeSingle();

  if (!temporadaActiva) return null;

  const { data: pertenencia } = await supabase
    .from('costalero_temporada')
    .select('rol')
    .eq('costalero_id', costaleroId)
    .eq('temporada_id', temporadaActiva.id)
    .maybeSingle();

  return pertenencia?.rol ?? null;
}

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
            .select('id')
            .eq('user_id', user.id)
            .maybeSingle();

          if (!mounted) return;

          if (costaleroData) {
            foundCostaleroRow = true;
            setIsCostalero(true);
            setCostaleroId(costaleroData.id);
            // v1.7 phase 1.5: el rol real de la temporada vive en
            // `costalero_temporada.rol` de la temporada ACTIVA. Nunca leer
            // `costaleros.rol`: la BD lo congela a 'costalero' (CHECK).
            const rol = await fetchActiveSeasonRol(costaleroData.id);
            if (!mounted) return;
            currentRol = rol || 'costalero';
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
