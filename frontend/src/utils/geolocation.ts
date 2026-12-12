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
//     avec 20 s, sans cache ;
//  3) refus explicite (PERMISSION_DENIED) : aucun réessai, message clair
//     avec la marche à suivre dans le navigateur ;
//  4) contexte non sécurisé (HTTP hors localhost) : l'API est absente,
//     on l'explique plutôt que d'échouer silencieusement.

export type GeoErrorKind = 'unsupported' | 'denied' | 'unavailable' | 'timeout';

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

export async function getCurrentPositionRobust(): Promise<GeolocationPosition> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new GeoPositionError('unsupported', geoErrorMessage('unsupported'));
  }

  // 1) Basse précision d'abord : rapide sur PC (Wi-Fi/IP), long timeout.
  try {
    return await attempt({
      enableHighAccuracy: false,
      timeout: 15000,
      maximumAge: 120000,
    });
  } catch (err) {
    const code = (err as GeolocationPositionError | undefined)?.code;
    // Refus explicite : réessayer ne changera rien, on remonte tout de suite.
    if (code === 1) {
      throw new GeoPositionError('denied', geoErrorMessage('denied'));
    }
    // Timeout / indisponible : second essai en haute précision (GPS réel
    // sur téléphone), sans position en cache.
    try {
      return await attempt({
        enableHighAccuracy: true,
        timeout: 20000,
        maximumAge: 0,
      });
    } catch (err2) {
      const kind = kindFromCode((err2 as GeolocationPositionError | undefined)?.code ?? 2);
      throw new GeoPositionError(kind, geoErrorMessage(kind));
    }
  }
}
