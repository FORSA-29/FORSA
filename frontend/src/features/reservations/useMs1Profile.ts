// frontend/src/features/reservations/useMs1Profile.ts
// Synchronisation de l'en-tête (localisation + photo de profil) avec le vrai
// profil MS1 : amorce depuis le profil stocké au login, puis rafraîchissement
// via GET /api/users/me (le même appel que les pages profil MS1). L'événement
// `forsa_user_updated` (émis par setStoredUser) garde l'en-tête aligné quand
// le profil change ailleurs dans l'app (édition profil, localisation, photo).
import { useEffect, useState } from 'react';
import {
  getCurrentUser,
  getStoredUser,
  type AuthUser,
} from '../auth/services/authService';

export function useMs1Profile(enabled = true): AuthUser | null {
  const [user, setUser] = useState<AuthUser | null>(() => getStoredUser());

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const syncFromStore = () => {
      if (!cancelled) setUser(getStoredUser());
    };
    window.addEventListener('forsa_user_updated', syncFromStore);
    getCurrentUser()
      .then((fresh) => {
        if (!cancelled) setUser(fresh);
      })
      .catch(() => {
        // Hors-ligne / session expirée : garder le profil stocké au login.
      });
    return () => {
      cancelled = true;
      window.removeEventListener('forsa_user_updated', syncFromStore);
    };
  }, [enabled]);

  return user;
}

/** Localisation affichée dans l'en-tête : préférence MS1 du profil réel.
 *  Retourne '' si le profil n'en a pas : l'appelant complète alors avec la
 *  localisation courante du LocationContext (jamais de ville fictive). */
export function headerLocationLabel(user: AuthUser | null): string {
  const anyUser = user as (AuthUser & { preferredLocation?: string | null }) | null;
  return user?.preferences?.preferredLocation || anyUser?.preferredLocation || '';
}

/** Initiales de secours (aucune photo dans MS1) dérivées du nom réel. */
export function headerInitials(user: AuthUser | null): string {
  const name =
    user?.fullName?.trim() || user?.email?.split('@')[0]?.trim() || '';
  const initials = name
    .split(' ')
    .filter(Boolean)
    .map((word) => word[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  return initials || 'MC';
}
