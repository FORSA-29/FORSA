import React, { createContext, useContext, useRef, useState, useEffect } from 'react';
import { getCurrentPositionRobust } from '../utils/geolocation';
import {
  getAccessToken,
  getCurrentUser,
  getStoredUser,
} from '../features/auth/services/authService';

export interface UserLocation {
  lat: number;
  lng: number;
  label: string;
  radiusKm?: number;
}

interface LocationContextType {
  location: UserLocation;
  setLocation: (loc: UserLocation) => void;
  requestCurrentPosition: () => Promise<void>;
  isModalOpen: boolean;
  openModal: () => void;
  closeModal: () => void;
  permissionRequested: boolean;
}

// Libellé affiché quand l'utilisateur n'a encore défini aucune localisation.
// Aucune ville n'est jamais inventée : sans préférence réelle (MS1/stockage),
// le libellé reste vide et l'interface invite à définir la localisation.
export const LOCATION_UNSET_LABEL = 'Ma localisation à définir';

/** Libellé des positions de repli IP (jamais poussé comme localisation choisie
 *  par-dessus une localisation précise déjà enregistrée côté serveur). */
export const APPROXIMATE_LOCATION_LABEL = 'Position approximative (réseau)';

// Centre initial de la vue carte quand l'utilisateur n'a encore défini
// aucune localisation. Jamais présenté comme sa position (label '' ->
// l'interface affiche « Ma localisation à définir ») et jamais combiné à un
// libellé de ville inventé : aucune coordonnée codée en dur ne doit
// prétendre localiser l'utilisateur.
const DEFAULT_LOCATION: UserLocation = {
  lat: 36.7186,
  lng: 3.0034,
  label: '',
  radiusKm: 10,
};

function hasValidCoords(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

const LocationContext = createContext<LocationContextType | undefined>(undefined);

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [location, setLocationState] = useState<UserLocation>(() => {
    const saved = localStorage.getItem('forsa_user_location');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        const lat = Number(parsed.lat);
        const lng = Number(parsed.lng);
        // Un libellé sans coordonnées valides ne doit jamais être « réparé »
        // avec des coordonnées codées en dur : on ignore cette entrée et
        // l'utilisateur est invité à définir sa localisation.
        if (parsed.label && hasValidCoords(lat, lng)) {
          return {
            lat,
            lng,
            label: parsed.label,
            radiusKm: parsed.radiusKm || 10,
          };
        }
      } catch {
        // fallback : aucune localisation définie
      }
    }
    return DEFAULT_LOCATION;
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [permissionRequested, setPermissionRequested] = useState(false);

  // --- Adoption de la localisation serveur (même compte, autre navigateur) ---
  // Le libellé + les coordonnées préférés sont stockés côté MS1
  // (PUT /api/users/me). Sans adoption, un second navigateur garde son
  // `forsa_user_location` local — typiquement « Position approximative
  // (réseau) » — alors que le premier a enregistré « Draria, Alger ».
  const lastAdoptedRef = useRef('');
  const adoptInFlightRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    let cancelled = false;

    const adopt = async (): Promise<void> => {
      if (adoptInFlightRef.current) return adoptInFlightRef.current;
      const run = (async () => {
        const stored = getStoredUser() as
          | (ReturnType<typeof getStoredUser> & { preferredLocation?: string | null })
          | null;
        let userId = stored?.id || '';
        let prefs = stored?.preferences || undefined;
        let label = prefs?.preferredLocation || stored?.preferredLocation || '';
        let lat = Number(prefs?.preferredLatitude);
        let lng = Number(prefs?.preferredLongitude);

        if ((!label || !hasValidCoords(lat, lng)) && getAccessToken()) {
          try {
            const fresh = await getCurrentUser();
            if (cancelled) return;
            userId = fresh.id || userId;
            prefs = fresh.preferences || undefined;
            label = prefs?.preferredLocation || label;
            lat = Number(prefs?.preferredLatitude);
            lng = Number(prefs?.preferredLongitude);
          } catch {
            return; // session pas encore restaurée : l'événement réessaiera
          }
        }

        // Serveur sans localisation précise : on ne touche pas au local
        // (le repli IP local reste ce qu'il est, sans écraser d'adresse réelle).
        if (!label || label === APPROXIMATE_LOCATION_LABEL) return;

        const signature = `${userId}|${label}|${lat}|${lng}|${prefs?.searchRadiusKm || 10}`;

        let localLabel = '';
        let localLat = NaN;
        let localLng = NaN;
        try {
          const parsed = JSON.parse(localStorage.getItem('forsa_user_location') || '{}');
          localLabel = parsed.label || '';
          localLat = Number(parsed.lat);
          localLng = Number(parsed.lng);
        } catch {
          localLabel = '';
        }

        if (!hasValidCoords(lat, lng)) {
          // Ancien compte : libellé serveur sans coordonnées. N'écraser le
          // label local que s'il est vide/approximatif.
          if (localLabel === label) {
            lastAdoptedRef.current = signature;
            return;
          }
          if (localLabel && localLabel !== APPROXIMATE_LOCATION_LABEL) return;
          lastAdoptedRef.current = signature;
          setLocationState((prev) => {
            const next = { ...prev, label };
            localStorage.setItem('forsa_user_location', JSON.stringify(next));
            return next;
          });
          return;
        }

        if (localLabel === label && localLat === lat && localLng === lng) {
          lastAdoptedRef.current = signature;
          return;
        }
        lastAdoptedRef.current = signature;
        const adopted: UserLocation = {
          lat,
          lng,
          label,
          radiusKm: prefs?.searchRadiusKm || 10,
        };
        setLocationState(adopted);
        localStorage.setItem('forsa_user_location', JSON.stringify(adopted));
      })();
      adoptInFlightRef.current = run;
      try {
        await run;
      } finally {
        if (adoptInFlightRef.current === run) adoptInFlightRef.current = null;
      }
    };

    void adopt();
    const onUserUpdated = () => {
      void adopt();
    };
    window.addEventListener('forsa_user_updated', onUserUpdated);
    return () => {
      cancelled = true;
      window.removeEventListener('forsa_user_updated', onUserUpdated);
    };
  }, []);

  const setLocation = (loc: UserLocation) => {
    // Coordonnées invalides : on conserve la position courante plutôt que
    // d'inventer des coordonnées codées en dur.
    const fullLoc: UserLocation = {
      lat: hasValidCoords(loc.lat, loc.lng) ? loc.lat : location.lat,
      lng: hasValidCoords(loc.lat, loc.lng) ? loc.lng : location.lng,
      label: loc.label || '',
      radiusKm: loc.radiusKm || 10,
    };
    setLocationState(fullLoc);
    localStorage.setItem('forsa_user_location', JSON.stringify(fullLoc));

    // Synchronisation automatique dans forsa_user
    const userSaved = localStorage.getItem('forsa_user');
    if (userSaved) {
      try {
        const u = JSON.parse(userSaved);
        u.preferences = {
          ...(u.preferences || {}),
          preferredLocation: fullLoc.label,
          searchRadiusKm: fullLoc.radiusKm,
        };
        u.preferredLocation = fullLoc.label;
        localStorage.setItem('forsa_user', JSON.stringify(u));
      } catch {}
    }
  };

  const requestCurrentPosition = async (): Promise<void> => {
    setPermissionRequested(true);
    // Accès robuste : timeout réaliste + réessai (voir utils/geolocation).
    // En cas d'échec, GeoPositionError remonte à l'appelant (modale) qui
    // affiche le message adapté — plus d'alert() ni d'échec silencieux.
    const pos = await getCurrentPositionRobust();
    const approximate = pos.source === 'ip';
    const newLoc = {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      label: approximate ? APPROXIMATE_LOCATION_LABEL : 'Ma position actuelle',
    };
    setLocation(newLoc);
    setIsModalOpen(false);
  };

  return (
    <LocationContext.Provider
      value={{
        location,
        setLocation,
        requestCurrentPosition,
        isModalOpen,
        openModal: () => setIsModalOpen(true),
        closeModal: () => setIsModalOpen(false),
        permissionRequested,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};

export const useLocation = () => {
  const ctx = useContext(LocationContext);
  if (!ctx) throw new Error('useLocation must be used within LocationProvider');
  return ctx;
};
