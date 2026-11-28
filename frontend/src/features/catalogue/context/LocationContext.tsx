// frontend/src/features/catalogue/context/LocationContext.tsx
import React, { createContext, useContext, useState, useEffect } from 'react';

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

const DEFAULT_LOCATION: UserLocation = {
  lat: 36.7186,
  lng: 3.0034,
  label: 'Draria, Alger',
  radiusKm: 10,
};

const LocationContext = createContext<LocationContextType | undefined>(undefined);

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [location, setLocationState] = useState<UserLocation>(() => {
    const saved = localStorage.getItem('forsa_user_location');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (parsed.label) {
          return {
            lat: parsed.lat || 36.7186,
            lng: parsed.lng || 3.0034,
            label: parsed.label,
            radiusKm: parsed.radiusKm || 10,
          };
        }
      } catch {
        // fallback
      }
    }
    const userSaved = localStorage.getItem('forsa_user');
    if (userSaved) {
      try {
        const u = JSON.parse(userSaved);
        const pref = u.preferences?.preferredLocation || u.preferredLocation;
        if (pref) {
          return {
            lat: 36.7186,
            lng: 3.0034,
            label: pref,
            radiusKm: u.preferences?.searchRadiusKm || 10,
          };
        }
      } catch {}
    }
    return DEFAULT_LOCATION;
  });

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [permissionRequested, setPermissionRequested] = useState(false);

  const setLocation = (loc: UserLocation) => {
    const fullLoc: UserLocation = {
      lat: loc.lat || 36.7186,
      lng: loc.lng || 3.0034,
      label: loc.label || 'Draria, Alger',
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
    if (!navigator.geolocation) {
      alert('La géolocalisation n’est pas supportée par votre navigateur.');
      return;
    }

    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const newLoc = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            label: 'Ma position actuelle',
          };
          setLocation(newLoc);
          setIsModalOpen(false);
          resolve();
        },
        (err) => {
          console.warn('Geolocation denied or failed', err);
          alert('Impossible de récupérer votre position. Vous pouvez saisir une adresse manuellement.');
          reject(err);
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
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
