import { useState, useEffect } from 'react';
import { AuthUser } from '../auth/services/authService';

export interface SharedProfile {
  user: AuthUser | null;
  displayName: string;
  displayEmail: string;
  userAvatar: string | null;
  initials: string;
  phone: string;
  preferredLocation: string;
}

export function getSharedUser(): SharedProfile {
  try {
    const raw = localStorage.getItem('forsa_user');
    let u: any = null;
    if (raw) {
      const parsed = JSON.parse(raw);
      u = parsed.user || parsed;
    }

    const localAvatar = localStorage.getItem('forsa_user_avatar');
    const rawAvatar = u?.avatarUrl || u?.profile_picture_url || u?.avatar || localAvatar || null;

    // Filtrer strictement toutes les photos de démonstration / mock Figma d'inconnues
    const cleanAvatar =
      rawAvatar &&
      !rawAvatar.includes('07bc5241') &&
      !rawAvatar.includes('35776968') &&
      !rawAvatar.includes('d40ed88d') &&
      !rawAvatar.includes('811_img') &&
      !rawAvatar.includes('825_img') &&
      !rawAvatar.includes('default-avatar')
        ? rawAvatar
        : null;

    const name = u?.fullName || u?.name || (u?.phone ? u.phone : 'Mon Compte');
    const email = u?.email || '';
    const phone = u?.phone || u?.phoneE164 || '';
    // Localisation réelle uniquement (préférence MS1 ou choix stocké) ;
    // aucune ville par défaut codée en dur : chaîne vide si non définie.
    const preferredLocation =
      u?.preferences?.preferredLocation ||
      u?.preferredLocation ||
      (() => {
        try {
          const loc = localStorage.getItem('forsa_user_location');
          if (loc) return JSON.parse(loc).label || '';
        } catch {}
        return '';
      })() ||
      '';

    const parts = name.trim().split(/\s+/).filter(Boolean);
    const initials =
      parts.length >= 2
        ? (parts[0][0] + parts[1][0]).toUpperCase()
        : name.slice(0, 2).toUpperCase() || 'MC';

    return {
      user: u,
      displayName: name,
      displayEmail: email,
      userAvatar: cleanAvatar,
      initials: initials || 'MC',
      phone,
      preferredLocation,
    };
  } catch {
    return {
      user: null,
      displayName: 'Mon Compte',
      displayEmail: '',
      userAvatar: null,
      initials: 'MC',
      phone: '',
      preferredLocation: '',
    };
  }
}

/**
 * Met à jour le profil partagé dans le localStorage et déclenche un événement
 * pour notifier tous les composants de l'application en temps réel.
 */
export function updateSharedUser(updates: Record<string, any>) {
  try {
    const raw = localStorage.getItem('forsa_user');
    let u: any = {};
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        u = parsed.user || parsed;
      } catch {}
    }

    const updated = { ...u, ...updates };
    localStorage.setItem('forsa_user', JSON.stringify(updated));

    if (updates.avatarUrl !== undefined) {
      if (updates.avatarUrl) {
        localStorage.setItem('forsa_user_avatar', updates.avatarUrl);
      } else {
        localStorage.removeItem('forsa_user_avatar');
      }
    }

    window.dispatchEvent(new Event('forsa_user_updated'));
  } catch (e) {
    console.error('Erreur updateSharedUser:', e);
  }
}

/**
 * Hook React garantissant que chaque page (Header, Profile, Settings, Location...)
 * utilise STRICTEMENT la même photo de profil et le même nom utilisateur en temps réel.
 */
export function useUserProfile(): SharedProfile {
  const [profile, setProfile] = useState<SharedProfile>(getSharedUser);

  useEffect(() => {
    const sync = () => {
      setProfile(getSharedUser());
    };

    window.addEventListener('forsa_user_updated', sync);
    window.addEventListener('storage', sync);

    return () => {
      window.removeEventListener('forsa_user_updated', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return profile;
}
