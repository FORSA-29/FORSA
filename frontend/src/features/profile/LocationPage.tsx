// frontend/src/features/profile/LocationPage.tsx
// Refait à 100% à partir de Figma (Figma file: 6Slu8bHRqAS15EwIYASlLv)
// Frames: 1:17298 (Ma localisation), 1:17692 (Consentement), 1:18096 (Consentement refusé),
// 1:18507 (Saisir adresse / Lieu introuvable), 1:18936 (Service de cartes indisponible)

import React, { useState, useEffect } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Circle, ZoomControl, useMap, useMapEvents } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

import { useLocation, UserLocation, APPROXIMATE_LOCATION_LABEL } from '../../context/LocationContext';
import { updateUserProfile } from '../auth/services/authService';
import { useUserProfile, updateSharedUser } from './useUserProfile';
import { getCurrentPositionRobust, geoErrorMessage } from '../../utils/geolocation';

// ==========================================
// ASSETS FIGMA OFFICIELS (Figma 6Slu8bHRqAS15EwIYASlLv)
// ==========================================
// Main Location Page (1:17298)
import figmaHeaderLocation from '../../assets/figma/75308a51-17d2-48ed-b073-0380d0d8c1a1.svg';
import figmaHeaderBell from '../../assets/figma/d3610344-953a-4a06-98d9-bfb74eaec46e.svg';
import figmaUnreadIndicator from '../../assets/figma/38f5dbde-2af6-4355-87fa-fdc7979fddfd.svg';
import figmaFondDeCarte from '../../assets/figma/e51efcf6-9fea-46a5-b87e-322bae2b19c1.svg';
import figmaRayon from '../../assets/figma/23a69f27-79e3-4500-abc6-e2f458600e3d.svg';
import figmaMaPosition from '../../assets/figma/2886e062-bec0-4677-aad9-bbb528bd883c.svg';
import figmaSearch from '../../assets/figma/de9ac998-8508-4334-83dc-3331579bbc6b.svg';
import figmaFloatingLocate from '../../assets/figma/57678dbb-51b0-41a5-90e2-b7fb4bcdcfde.svg';

// Panneau (Figma 1:17625)
import figmaSavedLocPastille from '../../assets/figma/99638bd6-f8e7-4d2f-9614-99aa4edebeac.svg';
import figmaSavedLocTilePin from '../../assets/figma/c01d9b2c-601b-45ce-81f5-0cce95204547.svg';
import figmaOtherLocPastille from '../../assets/figma/b7702e0a-aadc-4001-8a29-792c835643f1.svg';
import figmaRowGpsPin from '../../assets/figma/f6aba1cf-8c67-4c8d-8fce-54f31b50ea9f.svg';
import figmaArrowRight from '../../assets/figma/33bfa0fe-2191-49a5-89f7-d59a83ba5a50.svg';
import figmaRowEditPen from '../../assets/figma/01ecf330-d1d7-4de3-ad38-d45c71b6924c.svg';
import figmaRowBuilding from '../../assets/figma/064f6d04-667f-4aad-971c-1b9d8022570f.svg';
import figmaRadiusCityIcon from '../../assets/figma/ea06b398-3eda-42c6-9a99-9c481615e7a3.svg';
import figmaRadiusSliderThumb from '../../assets/figma/e2bc59bc-f7a5-4a8d-ada7-f990b52e6829.svg';
import figmaBannerInfoCircle from '../../assets/figma/d5cfc653-543f-48c2-9a10-4933adc2c554.svg';

// Modales (1:17692, 1:18096, 1:18507, 1:18936)
// Icône pin exacte de la modale de consentement (Figma 1:18088 -> 56336806...)
import figmaConsentBigPin from '../../assets/figma/56336806-8df2-42ca-b250-c7b1839bc12f.svg';
import figmaDeniedCloseX from '../../assets/figma/868bf6c3-b1a5-44b4-a474-92fd5d31b470.svg';
import figmaDeniedWarningPin from '../../assets/figma/822863c7-4861-4dc8-a493-9c9761b56eea.svg';
import figmaDeniedEditPen from '../../assets/figma/a50a0757-415c-4e87-94d3-c9dc611b8531.svg';
import figmaDeniedRefresh from '../../assets/figma/07c730e8-a964-4dd2-89d6-1e3eb4b154bf.svg';

import figmaAddressModalHeaderPin from '../../assets/figma/b4332e68-e808-4b66-8bd7-ea755e88b78a.svg';
import figmaAddressCloseX from '../../assets/figma/e5ad1c4e-51e3-46c0-8384-c7a2f3ffb379.svg';
import figmaAddressInputPin from '../../assets/figma/373b3132-75a6-4e8c-a6f8-b9e1c97b4511.svg';
import figmaAddressAlertError from '../../assets/figma/15dd4365-ec93-4c78-9ec9-5e2d937618c1.svg';
import figmaAddressSuggestionPin from '../../assets/figma/f58ca621-c48a-4731-a890-6b2ebe4db960.svg';
import figmaAddressTickSave from '../../assets/figma/8a8b7bc6-3070-45fa-a777-2e3f332ee4de.svg';

import figmaUnavailCloseX from '../../assets/figma/26e34421-35bf-4671-92e7-f42c3550de26.svg';
import figmaUnavailDangerPastille from '../../assets/figma/fd916315-7561-4c21-81e7-b50666efa188.svg';
import figmaUnavailRefresh from '../../assets/figma/d4cd5ba9-2835-4714-bf98-8c91838f0177.svg';

// ==========================================
// 58 WILAYAS D'ALGÉRIE & COMMUNES DU GRAND ALGER
// ==========================================
const ALGERIAN_WILAYAS = [
  { code: '01', name: 'Adrar', lat: 27.8742, lng: -0.2939 },
  { code: '02', name: 'Chlef', lat: 36.1654, lng: 1.3345 },
  { code: '03', name: 'Laghouat', lat: 33.8000, lng: 2.8651 },
  { code: '04', name: 'Oum El Bouaghi', lat: 35.8755, lng: 7.1135 },
  { code: '05', name: 'Batna', lat: 35.5559, lng: 6.1741 },
  { code: '06', name: 'Béjaïa', lat: 36.7559, lng: 5.0843 },
  { code: '07', name: 'Biskra', lat: 34.8504, lng: 5.7281 },
  { code: '08', name: 'Béchar', lat: 31.6167, lng: -2.2167 },
  { code: '09', name: 'Blida', lat: 36.4706, lng: 2.8275 },
  { code: '10', name: 'Bouira', lat: 36.3749, lng: 3.9020 },
  { code: '11', name: 'Tamanrasset', lat: 22.7850, lng: 5.5228 },
  { code: '12', name: 'Tébessa', lat: 35.4042, lng: 8.1242 },
  { code: '13', name: 'Tlemcen', lat: 34.8783, lng: -1.3150 },
  { code: '14', name: 'Tiaret', lat: 35.3710, lng: 1.3170 },
  { code: '15', name: 'Tizi Ouzou', lat: 36.7118, lng: 4.0459 },
  { code: '16', name: 'Alger', lat: 36.7538, lng: 3.0588 },
  { code: '17', name: 'Djelfa', lat: 34.6728, lng: 3.2530 },
  { code: '18', name: 'Jijel', lat: 36.8206, lng: 5.7667 },
  { code: '19', name: 'Sétif', lat: 36.1911, lng: 5.4137 },
  { code: '20', name: 'Saïda', lat: 34.8303, lng: 0.1517 },
  { code: '21', name: 'Skikda', lat: 36.8762, lng: 6.9092 },
  { code: '22', name: 'Sidi Bel Abbès', lat: 35.1899, lng: -0.6308 },
  { code: '23', name: 'Annaba', lat: 36.9000, lng: 7.7667 },
  { code: '24', name: 'Guelma', lat: 36.4621, lng: 7.4261 },
  { code: '25', name: 'Constantine', lat: 36.3650, lng: 6.6147 },
  { code: '26', name: 'Médéa', lat: 36.2642, lng: 2.7539 },
  { code: '27', name: 'Mostaganem', lat: 35.9312, lng: 0.0892 },
  { code: '28', name: 'M\'Sila', lat: 35.7058, lng: 4.5419 },
  { code: '29', name: 'Mascara', lat: 35.3948, lng: 0.1403 },
  { code: '30', name: 'Ouargla', lat: 31.9493, lng: 5.3250 },
  { code: '31', name: 'Oran', lat: 35.6987, lng: -0.6349 },
  { code: '32', name: 'El Bayadh', lat: 33.6832, lng: 1.0193 },
  { code: '33', name: 'Illizi', lat: 26.4833, lng: 8.4667 },
  { code: '34', name: 'Bordj Bou Arreridj', lat: 36.0732, lng: 4.7611 },
  { code: '35', name: 'Boumerdès', lat: 36.7664, lng: 3.4772 },
  { code: '36', name: 'El Tarf', lat: 36.7672, lng: 8.3138 },
  { code: '37', name: 'Tindouf', lat: 27.6711, lng: -8.1478 },
  { code: '38', name: 'Tissemsilt', lat: 35.6072, lng: 1.8108 },
  { code: '39', name: 'El Oued', lat: 33.3683, lng: 6.8674 },
  { code: '40', name: 'Khenchela', lat: 35.4358, lng: 7.1433 },
  { code: '41', name: 'Souk Ahras', lat: 36.2864, lng: 7.9511 },
  { code: '42', name: 'Tipaza', lat: 36.5897, lng: 2.4475 },
  { code: '43', name: 'Mila', lat: 36.4503, lng: 6.2644 },
  { code: '44', name: 'Aïn Defla', lat: 36.2641, lng: 1.9679 },
  { code: '45', name: 'Naâma', lat: 33.2667, lng: -0.3167 },
  { code: '46', name: 'Aïn Témouchent', lat: 35.2975, lng: -1.1404 },
  { code: '47', name: 'Ghardaïa', lat: 32.4909, lng: 3.6736 },
  { code: '48', name: 'Relizane', lat: 35.7373, lng: 0.5559 },
  { code: '49', name: 'Timimoun', lat: 29.2639, lng: 0.2310 },
  { code: '50', name: 'Bordj Badji Mokhtar', lat: 21.3283, lng: 0.9547 },
  { code: '51', name: 'Ouled Djellal', lat: 34.4333, lng: 5.0667 },
  { code: '52', name: 'Béni Abbès', lat: 30.1333, lng: -2.1667 },
  { code: '53', name: 'In Salah', lat: 27.1935, lng: 2.4607 },
  { code: '54', name: 'In Guezzam', lat: 19.5683, lng: 5.7686 },
  { code: '55', name: 'Touggourt', lat: 33.1053, lng: 6.0578 },
  { code: '56', name: 'Djanet', lat: 24.5534, lng: 9.4844 },
  { code: '57', name: 'El M\'Ghair', lat: 33.9500, lng: 5.9167 },
  { code: '58', name: 'El Meniaa', lat: 30.5833, lng: 2.8833 }
];

interface CommuneInfo {
  name: string;
  wilaya: string;
  lat: number;
  lng: number;
}

const ALGERIA_COMMUNES: CommuneInfo[] = [
  { name: 'Draria', wilaya: 'Alger', lat: 36.7186, lng: 3.0034 },
  { name: 'Bab Ezzouar', wilaya: 'Alger', lat: 36.7118, lng: 3.1818 },
  { name: 'Alger Centre', wilaya: 'Alger', lat: 36.7755, lng: 3.0588 },
  { name: 'Hussein Dey', wilaya: 'Alger', lat: 36.7450, lng: 3.0900 },
  { name: 'El Biar', wilaya: 'Alger', lat: 36.7686, lng: 3.0315 },
  { name: 'Kouba', wilaya: 'Alger', lat: 36.7267, lng: 3.0864 },
  { name: 'Hydra', wilaya: 'Alger', lat: 36.7431, lng: 3.0428 },
  { name: 'Dely Ibrahim', wilaya: 'Alger', lat: 36.7533, lng: 2.9833 },
  { name: 'Cheraga', wilaya: 'Alger', lat: 36.7667, lng: 2.9500 },
  { name: 'Ben Aknoun', wilaya: 'Alger', lat: 36.7531, lng: 3.0169 },
  { name: 'Birkhadem', wilaya: 'Alger', lat: 36.7167, lng: 3.0500 },
  { name: 'Saoula', wilaya: 'Alger', lat: 36.7050, lng: 3.0233 },
  { name: 'Douera', wilaya: 'Alger', lat: 36.6711, lng: 2.9442 },
  { name: 'Ouled Fayet', wilaya: 'Alger', lat: 36.7333, lng: 2.9500 },
  { name: 'Bordj El Kiffan', wilaya: 'Alger', lat: 36.7500, lng: 3.1833 },
  { name: 'Bordj El Bahri', wilaya: 'Alger', lat: 36.7833, lng: 3.2333 },
  { name: 'Rouiba', wilaya: 'Alger', lat: 36.7333, lng: 3.2833 },
  { name: 'Reghaïa', wilaya: 'Alger', lat: 36.7333, lng: 3.3333 },
  { name: 'El Harrach', wilaya: 'Alger', lat: 36.7167, lng: 3.1333 },
  { name: 'Birtouta', wilaya: 'Alger', lat: 36.6500, lng: 3.0000 },
  { name: 'Zeralda', wilaya: 'Alger', lat: 36.7167, lng: 2.8500 },
  { name: 'Staoueli', wilaya: 'Alger', lat: 36.7500, lng: 2.8833 },
  { name: 'Ain Benian', wilaya: 'Alger', lat: 36.8000, lng: 2.9167 },
  { name: 'Bouzareah', wilaya: 'Alger', lat: 36.7833, lng: 3.0167 },
  { name: 'Casbah', wilaya: 'Alger', lat: 36.7850, lng: 3.0600 },
  { name: 'Sidi M\'Hamed', wilaya: 'Alger', lat: 36.7600, lng: 3.0550 },
  { name: 'Belouizdad', wilaya: 'Alger', lat: 36.7500, lng: 3.0700 },
  { name: 'Bachdjerrah', wilaya: 'Alger', lat: 36.7200, lng: 3.1100 },
  { name: 'Bourouba', wilaya: 'Alger', lat: 36.7150, lng: 3.1250 },
  { name: 'El Madania', wilaya: 'Alger', lat: 36.7400, lng: 3.0600 },
  { name: 'El Mouradia', wilaya: 'Alger', lat: 36.7450, lng: 3.0500 },
  { name: 'Baraki', wilaya: 'Alger', lat: 36.6667, lng: 3.1000 },
  { name: 'Les Eucalyptus', wilaya: 'Alger', lat: 36.6667, lng: 3.1500 },
  { name: 'Dar El Beïda', wilaya: 'Alger', lat: 36.7133, lng: 3.2125 },
  { name: 'Mohammadia', wilaya: 'Alger', lat: 36.7333, lng: 3.1500 },
  { name: 'Oued Smar', wilaya: 'Alger', lat: 36.7000, lng: 3.1667 },
];

function getNearestCommuneOrWilaya(lat: number, lng: number): { address: string; city: string } {
  let bestDist = Infinity;
  let bestName = '';
  let bestWilaya = '';

  for (const c of ALGERIA_COMMUNES) {
    const d = Math.hypot(c.lat - lat, c.lng - lng);
    if (d < bestDist) {
      bestDist = d;
      bestName = c.name;
      bestWilaya = c.wilaya;
    }
  }

  if (bestDist < 0.25) {
    return { address: `${bestName}, ${bestWilaya}`, city: bestWilaya };
  }

  for (const w of ALGERIAN_WILAYAS) {
    const d = Math.hypot(w.lat - lat, w.lng - lng);
    if (d < bestDist) {
      bestDist = d;
      bestName = w.name;
      bestWilaya = w.name;
    }
  }

  return { address: `${bestName}, ${bestWilaya}`, city: bestWilaya };
}

async function reverseGeocodeCoords(lat: number, lng: number): Promise<{ address: string; city: string }> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1`,
      {
        signal: controller.signal,
        headers: { 'Accept-Language': 'fr' },
      }
    );
    clearTimeout(timeout);
    if (res.ok) {
      const data = await res.json();
      const a = data.address || {};
      const suburb = a.suburb || a.neighbourhood || a.quarter || a.city_district || a.town || a.village;
      const city =
        a.city || a.county || a.state || getNearestCommuneOrWilaya(lat, lng).city;
      if (suburb) {
        return { address: `${suburb}, ${city}`, city };
      }
      if (city) {
        return { address: `${city}, Algérie`, city };
      }
    }
  } catch {
    // fallback
  }
  return getNearestCommuneOrWilaya(lat, lng);
}

// Helper to recenter map
function ChangeView({ center }: { center: [number, number] }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, map.getZoom());
  }, [center, map]);
  return null;
}

// Map Click Listener
function MapClickHandler({ onClick }: { onClick: (lat: number, lng: number) => void }) {
  useMapEvents({
    click(e) {
      onClick(e.latlng.lat, e.latlng.lng);
    },
  });
  return null;
}

// User location icon (Figma imgMaPosition: 2886e062...)
const userPinIcon = L.icon({
  iconUrl: figmaMaPosition,
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

export const LocationPage: React.FC = () => {
  const navigate = useNavigate();
  const { location, setLocation, openModal } = useLocation();

  // State coordinates & address (localisation réelle du contexte par défaut)
  const [coordinates, setCoordinates] = useState<[number, number]>([36.7118, 3.1818]);
  const [address, setAddress] = useState(location.label || '');
  const [cityName, setCityName] = useState('');
  const [radiusKm, setRadiusKm] = useState<number>(10);

  // Authenticated user identity (synchronisé avec Mon Profil)
  const { displayName: userName, initials: userInitials, userAvatar } = useUserProfile();

  // Search input state on the map
  const [mapSearchQuery, setMapSearchQuery] = useState('');

  // Modals state (exact Figma nodes)
  const [showConsentModal, setShowConsentModal] = useState(false);       // 1:17692 / 1:18086
  const [showDeniedModal, setShowDeniedModal] = useState(false);         // 1:18096 / 1:18490
  // Message d'échec de géolocalisation adapté à la cause réelle
  // (refus navigateur / timeout / contexte non sécurisé) — voir utils/geolocation.
  const [geoDeniedMessage, setGeoDeniedMessage] = useState(
    'Aucune position n’a été collectée. Saisissez une adresse, ou autorisez la localisation dans les réglages de votre navigateur.'
  );
  const [locatingNow, setLocatingNow] = useState(false);
  const [geoApproximate, setGeoApproximate] = useState(false); // position déduite de l'IP
  const [showAddressModal, setShowAddressModal] = useState(false);       // 1:18507 / 1:18901
  const [showWilayaModal, setShowWilayaModal] = useState(false);         // 58 Wilayas Selector
  const [showMapUnavailableModal, setShowMapUnavailableModal] = useState(false); // 1:18936 / 1:19330

  // State inside Address Modal
  const [modalAddressInput, setModalAddressInput] = useState('');
  const [modalAddressError, setModalAddressError] = useState(false);

  // State inside Wilaya Modal
  const [wilayaSearch, setWilayaSearch] = useState('');

  // Saving state & alert feedback
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);

  // Map tile loading error fallback
  const [tileError, setTileError] = useState(false);

  // Sync user profile and location on mount
  useEffect(() => {
    try {
      const stored = localStorage.getItem('forsa_user') || localStorage.getItem('user');
      if (stored) {
        const u = JSON.parse(stored);
        const prefLoc = u.preferences?.preferredLocation || u.preferredLocation;
        if (prefLoc) {
          setAddress(prefLoc);
          const cityPart = prefLoc.split(',').pop()?.trim();
          if (cityPart) setCityName(cityPart);
        }
        if (u.preferences?.searchRadiusKm) setRadiusKm(u.preferences.searchRadiusKm);
        if (u.city) setCityName(u.city);
      }
    } catch {
      // ignore
    }

    if (location) {
      if (location.lat && location.lng) {
        setCoordinates([location.lat, location.lng]);
      }
      if (location.label) {
        setAddress(location.label);
        const cityPart = location.label.split(',').pop()?.trim();
        if (cityPart) setCityName(cityPart);
      }
      if (location.radiusKm) {
        setRadiusKm(location.radiusKm);
      }
    }
  }, [location]);

  // Synchronisation globale et complète de la localisation et du rayon
  const syncLocationEverywhere = (newAddr: string, newRadius: number, newCoords: [number, number]) => {
    setAddress(newAddr);
    setCoordinates(newCoords);
    setRadiusKm(newRadius);

    // Contexte catalogue / position
    setLocation({
      lat: newCoords[0],
      lng: newCoords[1],
      label: newAddr,
      radiusKm: newRadius,
    });

    // LocalStorage dédié zone de recherche
    localStorage.setItem(
      'forsa_user_location',
      JSON.stringify({
        lat: newCoords[0],
        lng: newCoords[1],
        label: newAddr,
        radiusKm: newRadius,
      })
    );

    // Profil utilisateur local
    const storedUser = localStorage.getItem('forsa_user');
    if (storedUser) {
      try {
        const u = JSON.parse(storedUser);
        u.preferences = {
          ...(u.preferences || {}),
          preferredLocation: newAddr,
          searchRadiusKm: newRadius,
        };
        u.preferredLocation = newAddr;
        localStorage.setItem('forsa_user', JSON.stringify(u));
      } catch {}
    }

    // Synchronisation en temps réel de tous les composants de profil
    updateSharedUser({
      preferredLocation: newAddr,
      searchRadiusKm: newRadius,
    });
    window.dispatchEvent(new Event('forsa_user_updated'));

    // Backend : libellé + coordonnées (multi-navigateurs). Un repli IP
    // n'écrase jamais une localisation précise déjà enregistrée (sinon le
    // navigateur B renverrait « Position approximative (réseau) » à la place
    // du « Draria, Alger » enregistré dans le navigateur A) : seul le rayon
    // est alors poussé, le serveur conserve l'adresse précise.
    const storedLabel = (() => {
      try {
        const u = JSON.parse(localStorage.getItem('forsa_user') || '{}');
        return u.preferences?.preferredLocation || u.preferredLocation || '';
      } catch {
        return '';
      }
    })();
    if (
      newAddr === APPROXIMATE_LOCATION_LABEL &&
      storedLabel &&
      storedLabel !== APPROXIMATE_LOCATION_LABEL
    ) {
      return updateUserProfile({ searchRadiusKm: newRadius }).catch(() => {});
    }
    return updateUserProfile({
      preferredLocation: newAddr,
      preferredLatitude: newCoords[0],
      preferredLongitude: newCoords[1],
      searchRadiusKm: newRadius,
    }).catch(() => {});
  };

  // Handle map click to reposition center
  const handleMapClick = async (lat: number, lng: number) => {
    setCoordinates([lat, lng]);
    const resolved = await reverseGeocodeCoords(lat, lng);
    setCityName(resolved.city);
    syncLocationEverywhere(resolved.address, radiusKm, [lat, lng]);
  };

  // Trigger browser geolocation with reverse geocoding
  // Accès robuste : l'ancien appel (haute précision + timeout 4 s) expirait
  // presque toujours sur PC sans GPS. Voir utils/geolocation.ts.
  const handleExecuteGeolocation = async () => {
    setShowConsentModal(false);
    setShowDeniedModal(false);
    setLocatingNow(true);
    try {
      const pos = await getCurrentPositionRobust();
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      // `source === 'ip'` : le navigateur a refusé/expiré, la position vient
      // du réseau (précision ~10-25 km mesurée). On n'affirme alors aucune
      // commune : le reverse-geocode nommerait le point estimé, pas
      // l'utilisateur (incident réel : « Kouba »/« Bougara » affichés comme
      // sa position). Libellé générique + repère déplaçable. Le nom du lieu
      // n'est utilisé que pour le vrai GPS du navigateur.
      const approximate = pos.source === 'ip';
      setGeoApproximate(approximate);
      if (approximate) {
        setCityName('');
        syncLocationEverywhere('Position approximative (réseau)', radiusKm, [lat, lng]);
        // GPS bloqué par le navigateur pour ce site : la position réseau
        // appliquée ci-dessus n'est PAS la position de l'utilisateur.
        // On l'explique explicitement (marche à suivre + Réessayer) au lieu
        // de laisser croire que « le GPS ne marche pas ».
        if (pos.gpsBlocked) {
          setGeoDeniedMessage(
            `${geoErrorMessage('denied')} En attendant, une position approximative (réseau) a été appliquée sur la carte : ce n’est pas votre position exacte — déplacez le repère pour ajuster, ou saisissez votre adresse.`
          );
          setShowDeniedModal(true);
        }
      } else {
        const resolved = await reverseGeocodeCoords(lat, lng);
        setCityName(resolved.city);
        syncLocationEverywhere(resolved.address, radiusKm, [lat, lng]);
      }
    } catch (err) {
      setGeoApproximate(false);
      // Aucune adresse fictive n'est enregistrée : message adapté à la cause
      // réelle (refus / timeout / indisponible / contexte non sécurisé).
      const kind = (err as { kind?: string })?.kind;
      setGeoDeniedMessage(
        kind === 'denied' || kind === 'timeout' || kind === 'unavailable' || kind === 'unsupported'
          ? geoErrorMessage(kind)
          : 'Aucune position n’a été collectée. Saisissez une adresse, ou autorisez la localisation dans les réglages de votre navigateur.'
      );
      setShowDeniedModal(true);
    } finally {
      setLocatingNow(false);
    }
  };

  // Submit address search in modal (Figma 1:18507)
  const handleModalAddressSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const query = modalAddressInput.trim().toLowerCase();
    if (!query) return;

    // Check against Grand Alger communes
    const foundCommune = ALGERIA_COMMUNES.find(
      (c) => c.name.toLowerCase() === query || query.includes(c.name.toLowerCase())
    );

    if (foundCommune) {
      const fullAddr = `${foundCommune.name}, ${foundCommune.wilaya}`;
      setCoordinates([foundCommune.lat, foundCommune.lng]);
      setAddress(fullAddr);
      setCityName(foundCommune.wilaya);
      setModalAddressError(false);
      setShowAddressModal(false);
      setModalAddressInput('');
      return;
    }

    // Check against 58 Wilayas
    const foundWilaya = ALGERIAN_WILAYAS.find(
      (w) => w.name.toLowerCase().includes(query) || query.includes(w.name.toLowerCase())
    );

    if (foundWilaya) {
      const fullAddr = `${foundWilaya.name}, Algérie`;
      setCityName(foundWilaya.name);
      syncLocationEverywhere(fullAddr, radiusKm, [foundWilaya.lat, foundWilaya.lng]);
      setModalAddressError(false);
      setShowAddressModal(false);
      setModalAddressInput('');
    } else {
      // Show Figma error message: "Aucun lieu ne correspond à votre saisie. Vérifiez l’orthographe."
      setModalAddressError(true);
    }
  };

  // Click on a suggested city inside the address modal
  const handleSelectSuggestedCity = (name: string, lat: number, lng: number) => {
    const fullAddr = `${name}, Alger`;
    setCityName('Alger');
    syncLocationEverywhere(fullAddr, radiusKm, [lat, lng]);
    setModalAddressError(false);
    setShowAddressModal(false);
    setModalAddressInput('');
  };

  // Select a wilaya from the 58 Wilayas modal
  const handleSelectWilaya = (w: typeof ALGERIAN_WILAYAS[0]) => {
    const fullAddr = `${w.name}, Algérie`;
    setCityName(w.name);
    syncLocationEverywhere(fullAddr, radiusKm, [w.lat, w.lng]);
    setShowWilayaModal(false);
  };

  // Submit search query from map top searchbar
  const handleMapSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = mapSearchQuery.trim().toLowerCase();
    if (!query) return;

    const foundCommune = ALGERIA_COMMUNES.find(
      (c) => c.name.toLowerCase() === query || query.includes(c.name.toLowerCase())
    );

    if (foundCommune) {
      const fullAddr = `${foundCommune.name}, ${foundCommune.wilaya}`;
      setCityName(foundCommune.wilaya);
      syncLocationEverywhere(fullAddr, radiusKm, [foundCommune.lat, foundCommune.lng]);
      setMapSearchQuery('');
      return;
    }

    const foundWilaya = ALGERIAN_WILAYAS.find(
      (w) => w.name.toLowerCase().includes(query) || query.includes(w.name.toLowerCase())
    );

    if (foundWilaya) {
      const fullAddr = `${foundWilaya.name}, Algérie`;
      setCityName(foundWilaya.name);
      syncLocationEverywhere(fullAddr, radiusKm, [foundWilaya.lat, foundWilaya.lng]);
      setMapSearchQuery('');
    } else {
      // Open address modal with query prefilled
      setModalAddressInput(mapSearchQuery);
      setModalAddressError(true);
      setShowAddressModal(true);
    }
  };

  // Enregistrer : pousse la localisation au serveur (libellé + coordonnées,
  // via syncLocationEverywhere) PUIS retourne au profil, où la localisation
  // enregistrée est affichée. Avant : le bouton sauvegardait en silence et
  // restait sur la page — l'utilisateur ne voyait jamais la confirmation.
  const handleSaveLocation = async () => {
    setIsSaving(true);
    setSaveSuccessMsg(null);
    try {
      await syncLocationEverywhere(address, radiusKm, coordinates);
      navigate('/profile');
    } catch {
      setSaveSuccessMsg('Modifications enregistrées localement.');
      setTimeout(() => setSaveSuccessMsg(null), 3500);
    } finally {
      setIsSaving(false);
    }
  };

  // Filtered wilayas
  const filteredWilayas = ALGERIAN_WILAYAS.filter((w) =>
    w.name.toLowerCase().includes(wilayaSearch.toLowerCase()) ||
    w.code.includes(wilayaSearch)
  );

  return (
    <div
      className="bg-[#fffaf0] min-h-screen w-full flex flex-col font-['Poppins'] text-[#0b2c25]"
      data-node-id="1:17298"
      data-name="Desktop · Localisation — Ma localisation"
    >
      {/* ========================================== */}
      {/* CONTENEUR PRINCIPAL DE LA PAGE (1202px de large) */}
      {/* ========================================== */}
      <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-[24px]">

        {/* ========================================== */}
        {/* PAGE HEADER (Figma 1:17301) */}
        {/* ========================================== */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-4 w-full" data-node-id="1:17301">
          {/* Introduction & Titres (1:17302) */}
          <div className="flex flex-col gap-[3px]">
            <BackButton label="Retour à mon profil" to="/profile" className="mb-3" />
            {/* Titre (1:17304) */}
            <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:17304">
              Ma localisation
            </h1>
            {/* Description (1:17305) */}
            <p className="text-[18px] md:text-[20px] font-normal text-[#0b2c25]/85" data-node-id="1:17305">
              Choisissez la zone où trouver les offres près de vous.
            </p>
          </div>

          {/* Actions utilisateur (1:17306) */}
          <div className="flex items-center gap-[14px] shrink-0 self-start md:self-center" data-node-id="1:17306">
            {/* Current location pill (1:17307) : localisation réelle, clic ->
                popup « Choisir votre localisation » (cette page reste la page
                complète « Ma localisation » /profile/location) */}
            <button
              type="button"
              onClick={openModal}
              className="flex cursor-pointer items-center gap-[7px] pr-[12px]"
              data-node-id="1:17307"
              title="Modifier ma localisation"
              aria-label="Modifier ma localisation"
            >
              <img src={figmaHeaderLocation} alt="" className="size-[18px]" data-node-id="1:17308" />
              <span className="text-[12px] font-normal text-[#0b2c25] whitespace-nowrap" data-node-id="1:17309">
                {address || 'Ma localisation à définir'}
              </span>
            </button>

            {/* Notifications entry (1:17310) : cloche -> page Notifications */}
            <button
              type="button"
              onClick={() => navigate('/notifications')}
              className="relative flex size-[42px] cursor-pointer items-center justify-center rounded-full hover:bg-black/5 transition"
              data-node-id="1:17310"
              title="Notifications"
              aria-label="Notifications"
            >
              <img src={figmaHeaderBell} alt="Notifications" className="size-[22px]" data-node-id="1:17311" />
              <img src={figmaUnreadIndicator} alt="" className="absolute top-[8px] right-[10px] size-[7px]" data-node-id="1:17312" />
            </button>

            {/* Profile Avatar (1:17313) : Affichage réel du compte connecté */}
            <div
              onClick={() => navigate('/profile')}
              className="size-[48px] rounded-full overflow-hidden cursor-pointer border border-[#dbf0dd] shadow-xs flex items-center justify-center bg-[#0b2c25]"
              data-node-id="1:17313"
              title={`Voir mon profil (${userName})`}
            >
              {userAvatar ? (
                <img
                  src={userAvatar}
                  alt={userName}
                  className="size-full object-cover"
                />
              ) : (
                <span className="font-semibold text-[15px] text-white select-none">
                  {userInitials}
                </span>
              )}
            </div>
          </div>
        </header>

        {/* Feedback message */}
        {saveSuccessMsg && (
          <div className="bg-[#eef7ec] border border-[#235347] text-[#17664e] px-4 py-3 rounded-[14px] text-sm font-medium animate-in fade-in duration-200">
            {saveSuccessMsg}
          </div>
        )}

        {/* ========================================== */}
        {/* COLONNES CARTE + PANNEAU (Figma 1:17314) */}
        {/* ========================================== */}
        <div className="flex flex-col lg:flex-row items-start gap-[28px] w-full" data-node-id="1:17314">

          {/* ========================================== */}
          {/* COLONNE GAUCHE : CARTE CARTE (Figma 1:17315) */}
          {/* ========================================== */}
          <div
            className="flex-1 w-full bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] overflow-hidden relative shadow-xs"
            data-node-id="1:17315"
            data-name="Carte carte"
          >
            {/* Conteneur de la carte (816px de hauteur comme dans Figma 1:17316) */}
            <div className="h-[210px] sm:h-[420px] lg:h-[816px] w-full relative rounded-[18px] sm:rounded-[22px] overflow-hidden bg-[#ebeee1]" data-node-id="1:17316">
              
              {/* Carte Leaflet Interactive */}
              {!tileError ? (
                <MapContainer
                  center={coordinates}
                  zoom={13}
                  scrollWheelZoom={true}
                  zoomControl={false}
                  className="size-full z-0"
                >
                  <TileLayer
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    eventHandlers={{
                      tileerror: () => {
                        setShowMapUnavailableModal(true);
                      }
                    }}
                  />

                  {/* Zoom en bas à gauche : en haut à gauche (défaut Leaflet),
                      il était caché sous la barre de recherche de la carte. */}
                  <ZoomControl position="bottomleft" />

                  {/* Mise à jour dynamique de la vue */}
                  <ChangeView center={coordinates} />
                  <MapClickHandler onClick={handleMapClick} />

                  {/* Cercle du Rayon (Figma imgRayon 1:17617) */}
                  <Circle
                    center={coordinates}
                    radius={radiusKm * 1000}
                    pathOptions={{
                      color: '#17664e',
                      fillColor: '#17664e',
                      fillOpacity: 0.12,
                      weight: 1.5,
                      dashArray: '4, 4',
                    }}
                  />

                  {/* Repère Position Actuelle (Figma imgMaPosition 1:17618) */}
                  <Marker position={coordinates} icon={userPinIcon} />

                  {/* Aucun repère commerce fictif : seuls la zone de recherche
                      et la position de l'utilisateur (réelle) sont affichés.
                      Les vrais commerces sont sur la page Carte (MS2). */}
                </MapContainer>
              ) : (
                /* Fallback Plan du quartier si indisponible (Figma 1:17317 - 1:17318) */
                <div className="size-full relative" data-node-id="1:17317">
                  <img src={figmaFondDeCarte} alt="Plan du quartier" className="size-full object-cover" />
                  <div className="absolute top-[92px] left-[197px] text-[12px] font-medium text-[#6c7a6e]/85">Jardin public</div>
                  <div className="absolute top-[275px] left-[425px] text-[12px] font-medium text-[#6c7a6e]/85">Square des Oliviers</div>
                  <div className="absolute top-[488px] left-[282px] text-[12px] font-medium text-[#6c7a6e]/85">{address || 'Ma position'}</div>
                  <div className="absolute top-[618px] left-[83px] text-[12px] font-medium text-[#6c7a6e]/85">Parc central</div>
                </div>
              )}

              {/* Champ Recherche sur la carte (Figma 1:17619) */}
              <form
                onSubmit={handleMapSearchSubmit}
                className="absolute top-[20px] left-[20px] right-[20px] max-w-[671px] z-10 bg-white border border-[#0b2c25] rounded-[14px] h-[48px] px-[16px] flex items-center gap-[10px] shadow-sm"
                data-node-id="1:17619"
              >
                <img src={figmaSearch} alt="" className="size-[17px] shrink-0" data-node-id="1:17620" />
                <input
                  type="text"
                  value={mapSearchQuery}
                  onChange={(e) => setMapSearchQuery(e.target.value)}
                  placeholder="Rechercher une ville, une adresse…"
                  className="flex-1 bg-transparent border-none outline-hidden text-[13px] font-normal text-[#0b2c25] placeholder:text-[#0b2c25]/70"
                  data-node-id="1:17622"
                />
              </form>

              {/* Bouton Flottant Me localiser (Figma 1:17623) */}
              <button
                type="button"
                onClick={() => setShowConsentModal(true)}
                className="absolute bottom-[20px] right-[20px] z-10 size-[48px] rounded-[24px] bg-white border border-[#0b2c25] flex items-center justify-center shadow-md hover:bg-stone-50 transition cursor-pointer"
                data-node-id="1:17623"
                title="Me localiser par GPS"
              >
                <img src={figmaFloatingLocate} alt="Me localiser" className="size-[20px]" data-node-id="1:17624" />
              </button>
            </div>
          </div>

          {/* ========================================== */}
          {/* COLONNE DROITE : PANNEAU (Figma 1:17625, 380px) */}
          {/* ========================================== */}
          <div className="w-full lg:w-[380px] flex flex-col gap-[12px] shrink-0" data-node-id="1:17625" data-name="Panneau">

            {/* SECTION 1 : Position enregistrée (Figma 1:17626) */}
            <div
              className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[18px] flex flex-col gap-[14px] shadow-xs"
              data-node-id="1:17626"
              data-name="Section Position enregistrée"
            >
              {/* En-tête de carte (1:17627) */}
              <div className="flex items-center gap-[12px] w-full" data-node-id="1:17627">
                <div className="size-[40px] rounded-full bg-[#eef7ec] border border-[#235347] flex items-center justify-center shrink-0" data-node-id="1:17628">
                  <img src={figmaSavedLocPastille} alt="" className="size-[20px]" data-node-id="1:17629" />
                </div>
                <h3 className="text-[15px] font-semibold text-[#0b2c25]" data-node-id="1:17630">
                  Position enregistrée
                </h3>
              </div>

              {/* Ligne Position enregistrée (1:17631) */}
              <div className="flex items-center gap-[14px] py-[4px] w-full" data-node-id="1:17631">
                <div className="size-[40px] rounded-[14px] bg-[#0b2c25] flex items-center justify-center shrink-0" data-node-id="1:17632">
                  <img src={figmaSavedLocTilePin} alt="" className="size-[18px]" data-node-id="1:17633" />
                </div>
                <div className="flex-1 flex flex-col gap-[2px] min-w-0" data-node-id="1:17634">
                  <p
                    className="text-[15px] font-semibold text-[#0b2c25] truncate"
                    data-node-id="1:17635"
                    title={address || undefined}
                  >
                    {address || 'Ma localisation à définir'}
                  </p>
                  <p className="text-[12px] font-normal text-[#0b2c25]/80 truncate" data-node-id="1:17636">
                    Localisation préférée actuelle
                  </p>
                </div>
                <div className="bg-[#dbf0dd] px-[10px] py-[4px] rounded-full shrink-0" data-node-id="1:17637">
                  <span className="text-[12px] font-medium text-[#17664e]" data-node-id="1:17638">
                    Active
                  </span>
                </div>
              </div>
            </div>

            {/* SECTION 2 : Choisir une autre localisation (Figma 1:17639) */}
            <div
              className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[18px] flex flex-col gap-[14px] shadow-xs"
              data-node-id="1:17639"
              data-name="Section Choisir une autre localisation"
            >
              {/* En-tête (1:17640) */}
              <div className="flex items-center gap-[12px] w-full" data-node-id="1:17640">
                <div className="size-[40px] rounded-full bg-[#eef7ec] border border-[#235347] flex items-center justify-center shrink-0" data-node-id="1:17641">
                  <img src={figmaOtherLocPastille} alt="" className="size-[20px]" data-node-id="1:17642" />
                </div>
                <h3 className="text-[15px] font-semibold text-[#0b2c25]" data-node-id="1:17643">
                  Autre localisation
                </h3>
              </div>

              {/* Lignes d'options (1:17644) */}
              <div className="flex flex-col w-full py-[6px]" data-node-id="1:17644">

                {/* Option 1 : Utiliser ma position (GPS) (1:17645) */}
                <button
                  type="button"
                  onClick={() => setShowConsentModal(true)}
                  className="flex items-center gap-[14px] px-[14px] py-[12px] w-full rounded-[14px] hover:bg-stone-50 transition text-left cursor-pointer"
                  data-node-id="1:17645"
                >
                  <div className="size-[40px] rounded-[14px] bg-[#ebeee1] flex items-center justify-center shrink-0" data-node-id="1:17646">
                    <img src={figmaRowGpsPin} alt="" className="size-[18px]" data-node-id="1:17647" />
                  </div>
                  <div className="flex-1 min-w-0" data-node-id="1:17648">
                    <p className="text-[15px] font-medium text-[#0b2c25] truncate" data-node-id="1:17649">
                      Utiliser ma position
                    </p>
                  </div>
                  <span className="text-[13px] font-normal text-[#0b2c25] shrink-0 mr-1" data-node-id="1:17650">
                    GPS
                  </span>
                  <div className="size-[18px] flex items-center justify-center shrink-0">
                    <img src={figmaArrowRight} alt="" className="w-[6px] h-[11px]" data-node-id="1:17651" />
                  </div>
                </button>

                {/* Séparateur (1:17652) */}
                <div className="h-px bg-[#0b2c25]/20 w-full my-1" data-node-id="1:17652" />

                {/* Option 2 : Saisir une adresse (1:17653) */}
                <button
                  type="button"
                  onClick={() => {
                    setModalAddressInput('');
                    setModalAddressError(false);
                    setShowAddressModal(true);
                  }}
                  className="flex items-center gap-[14px] px-[14px] py-[12px] w-full rounded-[14px] hover:bg-stone-50 transition text-left cursor-pointer"
                  data-node-id="1:17653"
                >
                  <div className="size-[40px] rounded-[14px] bg-[#ebeee1] flex items-center justify-center shrink-0" data-node-id="1:17654">
                    <img src={figmaRowEditPen} alt="" className="size-[18px]" data-node-id="1:17655" />
                  </div>
                  <div className="flex-1 min-w-0" data-node-id="1:17656">
                    <p className="text-[15px] font-medium text-[#0b2c25] truncate" data-node-id="1:17657">
                      Saisir une adresse
                    </p>
                  </div>
                  <div className="size-[18px] flex items-center justify-center shrink-0">
                    <img src={figmaArrowRight} alt="" className="w-[6px] h-[11px]" data-node-id="1:17658" />
                  </div>
                </button>

                {/* Séparateur (1:17659) */}
                <div className="h-px bg-[#0b2c25]/20 w-full my-1" data-node-id="1:17659" />

                {/* Option 3 : Choisir une ville (1:17660) */}
                <button
                  type="button"
                  onClick={() => setShowWilayaModal(true)}
                  className="flex items-center gap-[14px] px-[14px] py-[12px] w-full rounded-[14px] hover:bg-stone-50 transition text-left cursor-pointer"
                  data-node-id="1:17660"
                >
                  <div className="size-[40px] rounded-[14px] bg-[#ebeee1] flex items-center justify-center shrink-0" data-node-id="1:17661">
                    <img src={figmaRowBuilding} alt="" className="size-[18px]" data-node-id="1:17662" />
                  </div>
                  <div className="flex-1 min-w-0" data-node-id="1:17663">
                    <p className="text-[15px] font-medium text-[#0b2c25] truncate" data-node-id="1:17664">
                      Choisir une ville
                    </p>
                  </div>
                  <span
                    className="min-w-0 max-w-[46%] truncate text-right text-[13px] font-normal text-[#0b2c25] mr-1"
                    data-node-id="1:17665"
                    title={cityName || undefined}
                  >
                    {cityName}
                  </span>
                  <div className="size-[18px] flex items-center justify-center shrink-0">
                    <img src={figmaArrowRight} alt="" className="w-[6px] h-[11px]" data-node-id="1:17666" />
                  </div>
                </button>
              </div>
            </div>

            {/* SECTION 3 : Rayon de recherche (Figma 1:17667) */}
            <div
              className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[18px] flex flex-col gap-[14px] shadow-xs"
              data-node-id="1:17667"
              data-name="Section Rayon"
            >
              {/* En-tête (1:17668) */}
              <div className="flex items-center gap-[12px] w-full" data-node-id="1:17668">
                <div className="size-[40px] rounded-full bg-[#eef7ec] border border-[#235347] flex items-center justify-center shrink-0" data-node-id="1:17669">
                  <img src={figmaRadiusCityIcon} alt="" className="size-[20px]" data-node-id="1:17670" />
                </div>
                <h3 className="text-[15px] font-semibold text-[#0b2c25]" data-node-id="1:17671">
                  Rayon de recherche
                </h3>
              </div>

              {/* Contrôle Distance (1:17672) */}
              <div className="flex flex-col gap-[12px] w-full" data-node-id="1:17672">
                <div className="flex items-center justify-between w-full text-[14px]" data-node-id="1:17673">
                  <span className="font-medium text-[#0b2c25]" data-node-id="1:17674">
                    Distance de recherche
                  </span>
                  <span className="font-semibold text-[#0b2c25]" data-node-id="1:17675">
                    {radiusKm} km
                  </span>
                </div>

                {/* Slider interactif stylisé Figma (1:17676) */}
                <div className="relative w-full h-[20px] flex items-center" data-node-id="1:17676">
                  <input
                    type="range"
                    min="1"
                    max="50"
                    value={radiusKm}
                    onChange={(e) => {
                      const r = Number(e.target.value);
                      setRadiusKm(r);
                      setLocation({
                        lat: coordinates[0],
                        lng: coordinates[1],
                        label: address,
                        radiusKm: r,
                      });
                    }}
                    className="w-full accent-[#0b2c25] h-[6px] bg-[#ebeee1] rounded-[3px] appearance-none cursor-pointer"
                  />
                </div>

                {/* Bornes 1 km / 50 km (1:17680) */}
                <div className="flex items-center justify-between w-full text-[12px] font-normal text-[#0b2c25]" data-node-id="1:17680">
                  <span data-node-id="1:17681">1 km</span>
                  <span data-node-id="1:17683">50 km</span>
                </div>
              </div>
            </div>

            {/* BANNIÈRE D'INFORMATION (Figma 1:17684) */}
            <div
              className="bg-[#eef7ec] border-[1.5px] border-[#dbf0dd] rounded-[20px] px-[16px] py-[14px] flex items-center gap-[12px]"
              data-node-id="1:17684"
              data-name="Information"
            >
              <img src={figmaBannerInfoCircle} alt="" className="size-[22px] shrink-0" data-node-id="1:17685" />
              <div className="flex flex-col gap-[4px]">
                <p className="text-[12px] font-normal text-[#17664e] leading-snug" data-node-id="1:17686">
                  Votre localisation nous aide à vous proposer des offres proches de chez vous. Elle n’est jamais partagée.
                </p>
                {geoApproximate && (
                  <p className="text-[12px] font-normal text-[#17664e] leading-snug" data-name="Position approximative">
                    Position approximative (réseau) : le navigateur n’a pas partagé le GPS — ce n’est pas votre position exacte. Déplacez le repère sur la carte pour ajuster, ou autorisez la position pour ce site.
                  </p>
                )}
              </div>
            </div>

            {/* ACTIONS : Annuler / Enregistrer (Figma 1:17687) */}
            <div className="flex items-center gap-[12px] w-full pt-1" data-node-id="1:17687">
              <button
                type="button"
                onClick={() => navigate(-1)}
                className="flex-1 h-[44px] rounded-[12px] border border-[rgba(0,0,0,0.44)] text-[#0b2c25] text-[13px] font-semibold hover:bg-stone-50 transition cursor-pointer"
                data-node-id="1:17688"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={handleSaveLocation}
                disabled={isSaving}
                className="flex-1 h-[44px] rounded-[12px] bg-[#0b2c25] text-white text-[13px] font-semibold hover:bg-[#17664e] transition disabled:opacity-50 cursor-pointer shadow-xs"
                data-node-id="1:17690"
              >
                {isSaving ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>

          </div>
        </div>
      </main>

      {/* ========================================================================= */}
      {/* MODALE 1 : Consentement géolocalisation (Figma 1:17692 / 1:18086)          */}
      {/* ========================================================================= */}
      {showConsentModal && (
        <div
          onClick={() => setShowConsentModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-200"
          data-node-id="1:18085"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-[#fffaf0] rounded-[28px] drop-shadow-[0px_16px_20px_rgba(0,0,0,0.25)] p-[40px] pb-[32px] max-w-[480px] w-full flex flex-col items-center text-center gap-[16px] relative"
            data-node-id="1:18086"
            data-name="Modale consentement"
          >
            {/* Pastille Icône (1:18087) : Icône pin officielle Figma 56336806... */}
            <div className="size-[80px] rounded-full bg-[#ebeee1] flex items-center justify-center" data-node-id="1:18087">
              <img src={figmaConsentBigPin} alt="" className="size-[32px]" data-node-id="1:18088" />
            </div>

            {/* Titre (1:18089) */}
            <h3 className="text-[22px] font-semibold text-[#0b2c25]" data-node-id="1:18089">
              Autoriser FORSA à utiliser votre position ?
            </h3>

            {/* Description (1:18090) */}
            <p className="text-[14px] font-normal text-[#0b2c25] leading-relaxed" data-node-id="1:18090">
              Pour vous montrer les offres près de vous. Votre position n’est jamais partagée avec d’autres utilisateurs.
            </p>

            {/* Boutons (1:18091 - 1:18093) */}
            <div className="flex flex-col gap-[12px] w-full pt-2">
              <button
                type="button"
                onClick={handleExecuteGeolocation}
                className="w-full h-[48px] rounded-[10px] bg-[#0b2c25] text-white font-semibold text-[13px] hover:bg-[#17664e] transition cursor-pointer shadow-xs"
                data-node-id="1:18091"
              >
                Autoriser
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowConsentModal(false);
                  setShowAddressModal(true);
                }}
                className="w-full h-[48px] rounded-[10px] border border-[rgba(0,0,0,0.44)] text-[#0b2c25] font-semibold text-[13px] hover:bg-white transition cursor-pointer"
                data-node-id="1:18093"
              >
                Saisir une adresse
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODALE 2 : Position non partagée / Consentement refusé (Figma 1:18096 / 1:18490) */}
      {/* ========================================================================= */}
      {showDeniedModal && (
        <div
          onClick={() => setShowDeniedModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[520px] w-full flex flex-col gap-[14px] drop-shadow-[0px_8px_10px_rgba(10,43,36,0.12)] relative"
            data-node-id="1:18490"
            data-name="Modale x"
          >
            {/* Ligne fermer (1:18491) */}
            <div className="flex items-center justify-end w-full" data-node-id="1:18491">
              <button
                type="button"
                onClick={() => setShowDeniedModal(false)}
                className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
                data-node-id="1:18492"
                title="Fermer"
              >
                <img src={figmaDeniedCloseX} alt="" className="size-[16px]" data-node-id="1:18493" />
              </button>
            </div>

            {/* Contenu résultat (1:18494) */}
            <div className="flex flex-col gap-[14px] items-center text-center w-full" data-node-id="1:18494">
              {/* Pastille warning (1:18495) */}
              <div className="size-[72px] rounded-full bg-[#fdf3d8] flex items-center justify-center shrink-0" data-node-id="1:18495">
                <img src={figmaDeniedWarningPin} alt="" className="size-[36px]" data-node-id="1:18496" />
              </div>

              {/* Titre (1:18497) */}
              <h3 className="text-[18px] font-semibold text-[#0b2c25]" data-node-id="1:18497">
                Position non partagée
              </h3>

              {/* Description (1:18498) */}
              <p className="text-[14px] font-medium text-[#0b2c25] leading-relaxed" data-node-id="1:18498">
                {geoDeniedMessage}
              </p>

              {/* Actions (1:18499) */}
              <div className="flex flex-col gap-[10px] w-full pt-[8px]" data-node-id="1:18499">
                <button
                  type="button"
                  onClick={() => {
                    setShowDeniedModal(false);
                    setShowAddressModal(true);
                  }}
                  className="w-full h-[48px] rounded-[12px] bg-[#0b2c25] text-white flex items-center justify-center gap-[8px] hover:bg-[#17664e] transition cursor-pointer shadow-xs"
                  data-node-id="1:18500"
                >
                  <img src={figmaDeniedEditPen} alt="" className="size-[18px]" data-node-id="1:18501" />
                  <span className="text-[14px] font-semibold" data-node-id="1:18502">
                    Saisir une adresse
                  </span>
                </button>

                <button
                  type="button"
                  onClick={handleExecuteGeolocation}
                  className="w-full h-[48px] rounded-[12px] border border-[#0b2c25] text-[#0b2c25] flex items-center justify-center gap-[8px] hover:bg-stone-50 transition cursor-pointer"
                  data-node-id="1:18503"
                >
                  <img src={figmaDeniedRefresh} alt="" className="size-[18px]" data-node-id="1:18504" />
                  <span className="text-[14px] font-semibold" data-node-id="1:18505">
                    {locatingNow ? 'Localisation en cours…' : 'Réessayer'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODALE 3 : Saisir une adresse / Lieu introuvable (Figma 1:18507 / 1:18901) */}
      {/* ========================================================================= */}
      {showAddressModal && (
        <div
          onClick={() => setShowAddressModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[520px] w-full flex flex-col gap-[20px] drop-shadow-[0px_8px_10px_rgba(10,43,36,0.12)] relative"
            data-node-id="1:18901"
            data-name="Modale Saisir une adresse"
          >
            {/* En-tête (1:18902) */}
            <div className="flex items-start gap-[14px] w-full" data-node-id="1:18902">
              <div className="size-[48px] rounded-full bg-[#eef7ec] border border-[#235347] flex items-center justify-center shrink-0" data-node-id="1:18903">
                <img src={figmaAddressModalHeaderPin} alt="" className="size-[24px]" data-node-id="1:18904" />
              </div>
              <div className="flex-1 flex flex-col gap-[3px]" data-node-id="1:18905">
                <h3 className="text-[18px] font-semibold text-[#0b2c25]" data-node-id="1:18906">
                  Saisir une adresse
                </h3>
                <p className="text-[12px] font-normal text-[#0b2c25]" data-node-id="1:18907">
                  Indiquez une ville ou une adresse.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddressModal(false)}
                className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
                data-node-id="1:18908"
                title="Fermer"
              >
                <img src={figmaAddressCloseX} alt="" className="size-[16px]" data-node-id="1:18909" />
              </button>
            </div>

            {/* Champ Ville ou adresse (1:18910) */}
            <form onSubmit={handleModalAddressSubmit} className="flex flex-col gap-[6px] w-full" data-node-id="1:18910">
              <label className="text-[12px] font-semibold text-[#0b2c25]" data-node-id="1:18911">
                Ville ou adresse
              </label>

              {/* Zone de saisie (1:18912) */}
              <div
                className={`h-[48px] rounded-[12px] border-[1.5px] px-[14px] flex items-center gap-[10px] bg-white transition ${
                  modalAddressError ? 'border-[#b13b3b]' : 'border-[#dbf0dd] focus-within:border-[#0b2c25]'
                }`}
                data-node-id="1:18912"
              >
                <img src={figmaAddressInputPin} alt="" className="size-[18px] shrink-0" data-node-id="1:18913" />
                <input
                  type="text"
                  autoFocus
                  value={modalAddressInput}
                  onChange={(e) => {
                    setModalAddressInput(e.target.value);
                    if (modalAddressError) setModalAddressError(false);
                  }}
                  placeholder="Ex : votre quartier, votre wilaya..."
                  className="flex-1 bg-transparent border-none outline-hidden text-[14px] font-medium text-[#0b2c25] placeholder:text-[#0b2c25]/50"
                  data-node-id="1:18914"
                />
              </div>

              {/* Message d'aide / erreur (Figma 1:18915) */}
              {modalAddressError && (
                <div className="flex items-center gap-[6px] pt-1" data-node-id="1:18915">
                  <img src={figmaAddressAlertError} alt="" className="size-[14px] shrink-0" data-node-id="1:18916" />
                  <p className="text-[11px] font-normal text-[#b13b3b]" data-node-id="1:18917">
                    Aucun lieu ne correspond à votre saisie. Vérifiez l’orthographe.
                  </p>
                </div>
              )}
            </form>

            {/* Suggestions Villes proches (Figma 1:18918) */}
            <div className="bg-[#fffaf0] border border-[#e8ebdf] rounded-[16px] px-[16px] py-[8px] flex flex-col w-full" data-node-id="1:18918">
              <p className="text-[11px] font-semibold text-[#0b2c25] pb-1" data-node-id="1:18919">
                Villes proches
              </p>

              {/* Suggestion Draria */}
              <div
                onClick={() => handleSelectSuggestedCity('Draria', 36.7186, 3.0034)}
                className="flex items-center gap-[10px] py-[10px] cursor-pointer hover:bg-stone-200/50 rounded-lg px-2 transition"
              >
                <img src={figmaAddressSuggestionPin} alt="" className="size-[16px] shrink-0" />
                <span className="text-[14px] font-medium text-[#0b2c25]">
                  Draria
                </span>
              </div>

              {/* Suggestion Alger Centre (1:18920) */}
              <div
                onClick={() => handleSelectSuggestedCity('Alger Centre', 36.7755, 3.0588)}
                className="flex items-center gap-[10px] py-[10px] cursor-pointer hover:bg-stone-200/50 rounded-lg px-2 transition"
                data-node-id="1:18920"
              >
                <img src={figmaAddressSuggestionPin} alt="" className="size-[16px] shrink-0" data-node-id="1:18921" />
                <span className="text-[14px] font-medium text-[#0b2c25]" data-node-id="1:18922">
                  Alger Centre
                </span>
              </div>

              {/* Suggestion Bab Ezzouar (1:18923) */}
              <div
                onClick={() => handleSelectSuggestedCity('Bab Ezzouar', 36.7118, 3.1818)}
                className="flex items-center gap-[10px] py-[10px] cursor-pointer hover:bg-stone-200/50 rounded-lg px-2 transition"
                data-node-id="1:18923"
              >
                <img src={figmaAddressSuggestionPin} alt="" className="size-[16px] shrink-0" data-node-id="1:18924" />
                <span className="text-[14px] font-medium text-[#0b2c25]" data-node-id="1:18925">
                  Bab Ezzouar
                </span>
              </div>
            </div>

            {/* Actions (1:18929) */}
            <div className="flex items-center justify-end gap-[12px] w-full pt-1" data-node-id="1:18929">
              <button
                type="button"
                onClick={() => setShowAddressModal(false)}
                className="h-[44px] rounded-[12px] border border-[#0b2c25] px-[20px] text-[14px] font-semibold text-[#0b2c25] hover:bg-stone-50 transition cursor-pointer"
                data-node-id="1:18930"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={() => handleModalAddressSubmit()}
                disabled={!modalAddressInput.trim()}
                className={`h-[44px] rounded-[12px] bg-[#0b2c25] text-white px-[20px] text-[14px] font-semibold flex items-center gap-[8px] transition cursor-pointer shadow-xs ${
                  !modalAddressInput.trim() ? 'opacity-40 cursor-not-allowed' : 'hover:bg-[#17664e]'
                }`}
                data-node-id="1:18932"
              >
                <img src={figmaAddressTickSave} alt="" className="size-[18px]" data-node-id="1:18933" />
                <span data-node-id="1:18934">Enregistrer</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODALE 4 : Service de cartes indisponible (Figma 1:18936 / 1:19330)       */}
      {/* ========================================================================= */}
      {showMapUnavailableModal && (
        <div
          onClick={() => setShowMapUnavailableModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[520px] w-full flex flex-col gap-[14px] drop-shadow-[0px_8px_10px_rgba(10,43,36,0.12)] relative"
            data-node-id="1:19330"
            data-name="Modale x"
          >
            {/* Ligne fermer (1:19331) */}
            <div className="flex items-center justify-end w-full" data-node-id="1:19331">
              <button
                type="button"
                onClick={() => setShowMapUnavailableModal(false)}
                className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
                data-node-id="1:19332"
                title="Fermer"
              >
                <img src={figmaUnavailCloseX} alt="" className="size-[16px]" data-node-id="1:19333" />
              </button>
            </div>

            {/* Contenu résultat (1:19334) */}
            <div className="flex flex-col gap-[14px] items-center text-center w-full" data-node-id="1:19334">
              {/* Pastille danger (1:19335) */}
              <div className="size-[72px] rounded-full bg-[#f7dcd8] flex items-center justify-center shrink-0" data-node-id="1:19335">
                <img src={figmaUnavailDangerPastille} alt="" className="size-[36px]" data-node-id="1:19336" />
              </div>

              {/* Titre (1:19337) */}
              <h3 className="text-[18px] font-semibold text-[#0b2c25]" data-node-id="1:19337">
                Service de cartes indisponible
              </h3>

              {/* Description (1:19338) */}
              <p className="text-[14px] font-medium text-[#0b2c25] leading-relaxed" data-node-id="1:19338">
                Le service est momentanément indisponible ou sa limite d’utilisation est atteinte. Les offres restent consultables sans la carte.
              </p>

              {/* Actions (1:19339) */}
              <div className="flex flex-col gap-[10px] w-full pt-[8px]" data-node-id="1:19339">
                <button
                  type="button"
                  onClick={() => {
                    setTileError(false);
                    setShowMapUnavailableModal(false);
                  }}
                  className="w-full h-[48px] rounded-[12px] bg-[#0b2c25] text-white flex items-center justify-center gap-[8px] hover:bg-[#17664e] transition cursor-pointer shadow-xs"
                  data-node-id="1:19340"
                >
                  <img src={figmaUnavailRefresh} alt="" className="size-[18px]" data-node-id="1:19341" />
                  <span className="text-[14px] font-semibold" data-node-id="1:19342">
                    Réessayer plus tard
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowMapUnavailableModal(false)}
                  className="w-full h-[48px] rounded-[12px] border border-[#0b2c25] text-[#0b2c25] flex items-center justify-center hover:bg-stone-50 transition cursor-pointer text-[14px] font-semibold"
                  data-node-id="1:19343"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MODALE 5 : Sélection des 58 Wilayas d'Algérie                             */}
      {/* ========================================================================= */}
      {showWilayaModal && (
        <div
          onClick={() => setShowWilayaModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[520px] w-full flex flex-col gap-[18px] drop-shadow-[0px_8px_10px_rgba(10,43,36,0.12)] max-h-[85vh] relative"
          >
            {/* Header */}
            <div className="flex items-start justify-between w-full">
              <div className="flex items-center gap-[12px]">
                <div className="size-[40px] rounded-full bg-[#eef7ec] border border-[#235347] flex items-center justify-center shrink-0">
                  <img src={figmaRowBuilding} alt="" className="size-[20px]" />
                </div>
                <div>
                  <h3 className="text-[18px] font-semibold text-[#0b2c25]">Choisir une wilaya</h3>
                  <p className="text-[12px] font-normal text-[#0b2c25]/80">Sélectionnez parmi les 58 wilayas d’Algérie</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowWilayaModal(false)}
                className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
                title="Fermer"
              >
                <img src={figmaAddressCloseX} alt="" className="size-[16px]" />
              </button>
            </div>

            {/* Barre de recherche Wilaya */}
            <div className="w-full bg-[#fffaf0] border border-[#dbf0dd] rounded-[12px] h-[44px] px-[14px] flex items-center gap-[10px]">
              <img src={figmaSearch} alt="" className="size-[16px] shrink-0 opacity-70" />
              <input
                type="text"
                value={wilayaSearch}
                onChange={(e) => setWilayaSearch(e.target.value)}
                placeholder="Rechercher par nom ou numéro de wilaya..."
                className="w-full bg-transparent border-none outline-hidden text-[13px] font-medium text-[#0b2c25] placeholder:text-[#0b2c25]/50"
              />
            </div>

            {/* Liste scrollable des wilayas */}
            <div className="flex-1 overflow-y-auto max-h-[360px] divide-y divide-[#ebeee1] pr-1">
              {filteredWilayas.length > 0 ? (
                filteredWilayas.map((w) => (
                  <button
                    key={w.code}
                    type="button"
                    onClick={() => handleSelectWilaya(w)}
                    className="w-full py-3 px-2 flex items-center justify-between text-left hover:bg-[#eef7ec]/60 rounded-lg transition cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <span className="text-[12px] font-semibold text-[#17664e] bg-[#dbf0dd] px-2 py-0.5 rounded-md min-w-[28px] text-center">
                        {w.code}
                      </span>
                      <span className="text-[14px] font-medium text-[#0b2c25]">{w.name}</span>
                    </div>
                    {cityName === w.name && (
                      <span className="text-xs font-semibold text-[#17664e] bg-[#eef7ec] px-2 py-1 rounded-full">
                        Sélectionnée
                      </span>
                    )}
                  </button>
                ))
              ) : (
                <div className="py-8 text-center text-sm text-[#0b2c25]/70">
                  Aucune wilaya ne correspond à "{wilayaSearch}".
                </div>
              )}
            </div>

            {/* Actions */}
            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setShowWilayaModal(false)}
                className="h-[44px] rounded-[12px] border border-[#0b2c25] px-[20px] text-[14px] font-semibold text-[#0b2c25] hover:bg-stone-50 transition cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
};

export default LocationPage;
