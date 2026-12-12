// frontend/src/utils/geolocation.ts
// Accès robuste à la position courante du navigateur.
//
// Pourquoi l'ancien code échouait : `getCurrentPosition` était appelé avec
// `enableHighAccuracy: true` et un timeout de 4 s. Sur un PC sans récepteur
// GPS, la position est calculée via le Wi-Fi/l'adresse IP par le navigateur
// et Windows : la première demande prend souvent 5 à 20 s, surtout si le
// service de localisation Windows est lent à répondre. 4 s ne suffisaient
// donc presque jamais -> échec « Position non partagée » même quand
// l'utilisateur avait autorisé l'accès.
//
// Stratégie robuste :
//  1) tentative basse précision (rapide, Wi-Fi/IP) avec un timeout réaliste
//     de 15 s et réutilisation d'une position récente (maximumAge) ;
//  2) si elle expire ou est indisponible, réessai haute précision (GPS)
//     avec 20 s, sans cache — sur PC comme sur mobile : un clic explicite
//     « Me géolocaliser » vaut mieux qu'une ville IP fausse ;
//  3) refus explicite (PERMISSION_DENIED, pré-détecté via Permissions API
//     quand disponible) : bascule immédiate sur la position approximative
//     par IP — proxy MS1 même-origine d'abord, fournisseurs publics ensuite ;
//  4) contexte non sécurisé (HTTP hors localhost) : repli IP également ;
//  5) si tout échoue : GeoPositionError explicite (jamais de position fictive).

export type GeoErrorKind = 'unsupported' | 'denied' | 'unavailable' | 'timeout';

export type PositionSource = 'browser' | 'ip';

export type RobustPosition = GeolocationPosition & {
  source: PositionSource;
  /**
   * Vrai quand la position renvoyée est le repli IP parce que le navigateur
   * a BLOQUÉ la permission GPS pour ce site (Permissions API = denied, ou
   * PERMISSION_DENIED). Permet à l'UI d'expliquer comment débloquer
   * (cadenas → Position → Autoriser) au lieu de présenter l'approximatif
   * comme un GPS qui « marche ».
   */
  gpsBlocked?: boolean;
};

export class GeoPositionError extends Error {
  readonly kind: GeoErrorKind;

  constructor(kind: GeoErrorKind, message: string) {
    super(message);
    this.name = 'GeoPositionError';
    this.kind = kind;
  }
}

function kindFromCode(code: number): GeoErrorKind {
  if (code === 1) return 'denied'; // PERMISSION_DENIED
  if (code === 3) return 'timeout'; // TIMEOUT
  return 'unavailable'; // POSITION_UNAVAILABLE
}

export function geoErrorMessage(kind: GeoErrorKind, fallback?: string): string {
  switch (kind) {
    case 'denied':
      return (
        'La localisation est refusée pour ce site dans votre navigateur. ' +
        'Cliquez sur le cadenas (ou l’icône à gauche de l’adresse), ' +
        'ouvrez « Position » et choisissez « Autoriser », vérifiez aussi que ' +
        'la localisation Windows est activée, puis réessayez.'
      );
    case 'timeout':
      return 'Le navigateur n’a pas réussi à déterminer votre position à temps (signal Wi-Fi/GPS trop faible). Rapprochez-vous d’une fenêtre, réessayez, ou saisissez votre adresse à la main.';
    case 'unavailable':
      return 'Position indisponible : aucun signal GPS ou Wi-Fi détecté. Vérifiez que la localisation est activée sur cet appareil, ou saisissez votre adresse à la main.';
    case 'unsupported':
      return typeof window !== 'undefined' && !window.isSecureContext
        ? 'La géolocalisation exige une connexion sécurisée (HTTPS) ou localhost. Ouvrez FORSA via localhost ou HTTPS, ou saisissez votre adresse à la main.'
        : 'Votre navigateur ne propose pas la géolocalisation. Saisissez votre adresse à la main.';
    default:
      return fallback || 'Impossible de récupérer votre position. Vous pouvez saisir une adresse manuellement.';
  }
}

function attempt(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

// ---------------------------------------------------------------------------
// Repli par adresse IP
// ---------------------------------------------------------------------------
// Pourquoi : sur PC, Windows peut très bien localiser la machine alors que le
// navigateur refuse la permission pour le site (permission bloquée, profil
// géré, aperçu intégré sans prompt, etc.). Dans ce cas `getCurrentPosition`
// échoue en PERMISSION_DENIED et l'utilisateur reste bloqué.
//
// Solution : si le navigateur refuse (ou expire), on demande une position
// approximative à un service d'IP réelle (aucune coordonnée codée en dur).
// La précision est celle de la ville (quelques km), affichée honnêtement
// comme « Position approximative (IP) ». Résultat mis en cache 1 h pour
// éviter de solliciter les fournisseurs à chaque clic.
//
// ATTENTION (bug corrigé) : les fournisseurs IP gratuits se contredisent
// couramment de 10 à 30 km sur les IP algériennes (ex. même IP vue à
// Cheraga, El Harrach et Blida). Prendre « le premier qui répond » peut
// donc enregistrer une commune complètement fausse (incident réel :
// Bougara, dans la wilaya de Blida, pour un utilisateur à Alger), et le
// cache 6 h la figeait. Désormais : consensus médian de tous les
// fournisseurs (MS1 inclus) — un fournisseur aberrant ne peut plus
// imposer sa position — et clé de cache versionnée pour invalider les
// anciennes positions empoisonnées.
const IP_GEO_CACHE_KEY = 'forsa_ip_geo_cache_v2';
const IP_GEO_CACHE_TTL_MS = 60 * 60 * 1000;
const IP_GEO_TIMEOUT_MS = 4500;

type IpCoordinates = { lat: number; lng: number; city?: string; accuracy?: number };

type IpProvider = {
  url: string;
  parse: (payload: any) => IpCoordinates | null;
};

const IP_PROVIDERS: IpProvider[] = [
  {
    url: 'https://get.geojs.io/v1/ip/geo.json',
    parse: (j) => ({
      lat: Number(j?.latitude),
      lng: Number(j?.longitude),
      city: typeof j?.city === 'string' ? j.city : undefined,
    }),
  },
  {
    url: 'https://api.ip.sb/geoip',
    parse: (j) => ({
      lat: Number(j?.latitude),
      lng: Number(j?.longitude),
      city: typeof j?.city === 'string' ? j.city : undefined,
    }),
  },
  {
    url: 'https://ipwho.is/',
    parse: (j) =>
      j?.success === false
        ? null
        : {
            lat: Number(j?.latitude),
            lng: Number(j?.longitude),
            city: typeof j?.city === 'string' ? j.city : undefined,
          },
  },
  {
    // Secours supplémentaire (sans clé). En HTTP (dev local) il répond ;
    // en HTTPS de production le navigateur peut le bloquer (mixed content),
    // les autres fournisseurs prennent alors le relais.
    url: 'http://ip-api.com/json/',
    parse: (j) =>
      j?.status === 'fail'
        ? null
        : {
            lat: Number(j?.lat),
            lng: Number(j?.lon),
            city: typeof j?.city === 'string' ? j.city : undefined,
          },
  },
];

function isValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function readCachedIpCoordinates(): IpCoordinates | null {
  try {
    const raw = localStorage.getItem(IP_GEO_CACHE_KEY);
    if (!raw) return null;
    const cached = JSON.parse(raw) as IpCoordinates & { savedAt?: number };
    if (!cached?.savedAt || Date.now() - cached.savedAt > IP_GEO_CACHE_TTL_MS) {
      return null;
    }
    if (!isValidCoordinates(cached.lat, cached.lng)) return null;
    return { lat: cached.lat, lng: cached.lng, city: cached.city, accuracy: cached.accuracy };
  } catch {
    return null;
  }
}

function writeCachedIpCoordinates(coords: IpCoordinates): void {
  try {
    localStorage.setItem(
      IP_GEO_CACHE_KEY,
      JSON.stringify({ ...coords, savedAt: Date.now() })
    );
  } catch {
    // Stockage indisponible (navigation privée) : on continue sans cache.
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = IP_GEO_TIMEOUT_MS): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function ipCoordinatesToPosition(coords: IpCoordinates): RobustPosition {
  return {
    coords: {
      latitude: coords.lat,
      longitude: coords.lng,
      accuracy: coords.accuracy ?? 25000,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
    source: 'ip',
  } as RobustPosition;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Consensus médian d'un ensemble de positions IP : rejette de fait un
 * fournisseur aberrant (médiane par axe), et estime une précision honnête
 * à partir de la dispersion des avis restants.
 */
function ipConsensus(points: IpCoordinates[]): IpCoordinates {
  if (points.length === 1) {
    return { ...points[0], accuracy: 25000 };
  }
  const lat = median(points.map((p) => p.lat));
  const lng = median(points.map((p) => p.lng));
  const closest = points.reduce((best, p) =>
    distanceMeters(lat, lng, p.lat, p.lng) < distanceMeters(lat, lng, best.lat, best.lng)
      ? p
      : best
  );
  const spread = Math.max(
    ...points.map((p) => distanceMeters(lat, lng, p.lat, p.lng))
  );
  return {
    lat,
    lng,
    city: closest.city,
    accuracy: Math.min(50000, Math.max(5000, Math.round(spread))),
  };
}

/**
 * Position approximative déduite de l'adresse IP publique (ville).
 * Interroge MS1 (même-origine, insensible aux adblocks) ET les fournisseurs
 * publics en parallèle, puis prend le consensus médian — jamais le premier
 * fournisseur venu. Retourne `null` si toutes les sources échouent.
 */
export async function getApproximatePositionFromIp(): Promise<RobustPosition | null> {
  const cached = readCachedIpCoordinates();
  if (cached) return ipCoordinatesToPosition(cached);

  const attempts: Promise<IpCoordinates>[] = [];

  // Proxy même-origine MS1 (/api/geolocation/ip via le proxy Vite/Traefik).
  attempts.push(
    (async () => {
      const payload = await fetchJsonWithTimeout('/api/geolocation/ip');
      const coords: IpCoordinates = {
        lat: Number(payload?.lat),
        lng: Number(payload?.lng),
        city: typeof payload?.city === 'string' ? payload.city : undefined,
        accuracy:
          typeof payload?.accuracyMeters === 'number' ? payload.accuracyMeters : undefined,
      };
      if (!isValidCoordinates(coords.lat, coords.lng)) {
        throw new Error('Coordonnées MS1 invalides');
      }
      return coords;
    })()
  );

  for (const provider of IP_PROVIDERS) {
    attempts.push(
      (async () => {
        const payload = await fetchJsonWithTimeout(provider.url);
        const coords = provider.parse(payload);
        if (!coords || !isValidCoordinates(coords.lat, coords.lng)) {
          throw new Error(`Coordonnées invalides pour ${provider.url}`);
        }
        return coords;
      })()
    );
  }

  const results = await Promise.allSettled(attempts);
  const points = results
    .filter((r): r is PromiseFulfilledResult<IpCoordinates> => r.status === 'fulfilled')
    .map((r) => r.value);

  if (points.length === 0) return null; // Toutes les sources ont échoué.

  const coords = ipConsensus(points);
  writeCachedIpCoordinates(coords);
  return ipCoordinatesToPosition(coords);
}

function withSource(
  pos: GeolocationPosition,
  source: PositionSource
): RobustPosition {
  return {
    coords: pos.coords,
    timestamp: pos.timestamp,
    source,
  } as RobustPosition;
}

export async function getBrowserPermissionState(): Promise<PermissionState | 'unknown'> {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return 'unknown';
    }
    const status = await navigator.permissions.query({
      name: 'geolocation' as PermissionName,
    });
    return status.state;
  } catch {
    return 'unknown';
  }
}

export async function getCurrentPositionRobust(): Promise<RobustPosition> {
  const fallbackToIp = async (kind: GeoErrorKind): Promise<RobustPosition> => {
    const approximate = await getApproximatePositionFromIp();
    if (approximate) {
      return { ...approximate, gpsBlocked: kind === 'denied' };
    }
    throw new GeoPositionError(kind, geoErrorMessage(kind));
  };

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return fallbackToIp('unsupported');
  }

  // Permission déjà refusée pour ce site : inutile d'attendre 15 à 20 s,
  // on bascule tout de suite sur la position approximative (IP).
  if ((await getBrowserPermissionState()) === 'denied') {
    return fallbackToIp('denied');
  }

  // 1) Basse précision d'abord : rapide sur PC (Wi-Fi/IP via Windows).
  try {
    return withSource(
      await attempt({
        enableHighAccuracy: false,
        timeout: 15000,
        maximumAge: 60000,
      }),
      'browser'
    );
  } catch (err) {
    const code = (err as GeolocationPositionError | undefined)?.code;
    // Refus explicite : inutile de réessayer côté navigateur, on tente l'IP.
    if (code === 1) {
      return fallbackToIp('denied');
    }
    // Timeout / indisponible : second essai haute précision (GPS/Wi-Fi via
    // Windows ou le capteur mobile), sur PC comme sur mobile. Avant, sur
    // PC on basculait immédiatement sur l'IP : le premier fournisseur venu
    // pouvait alors enregistrer une commune à des dizaines de km (incident
    // réel : Bougara au lieu d'Alger). Un clic explicite « Me géolocaliser »
    // mérite d'attendre la vraie position du navigateur.
    try {
      return withSource(
        await attempt({
          enableHighAccuracy: true,
          timeout: 20000,
          maximumAge: 0,
        }),
        'browser'
      );
    } catch (err2) {
      const kind = kindFromCode((err2 as GeolocationPositionError | undefined)?.code ?? 2);
      return fallbackToIp(kind);
    }
  }
}
