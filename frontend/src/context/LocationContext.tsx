import React, { createContext, useContext, useState, useEffect } from 'react';
import { getCurrentPositionRobust } from '../utils/geolocation';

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
      label: approximate ? 'Position approximative (réseau)' : 'Ma position actuelle',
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
