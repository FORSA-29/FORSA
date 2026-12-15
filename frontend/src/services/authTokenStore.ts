/**
 * Jeton d'accès partagé **en mémoire** entre les modules d'authentification
 * (MS1 `authService` et MS4 `adminAuth`).
 *
 * Avant, ce jeton était dupliqué dans `localStorage` (`forsa_access_token`),
 * où n'importe quel script injecté (XSS) pouvait le lire et rejouer la
 * session. Il vit désormais uniquement dans la mémoire de l'onglet ; la
 * session durable est portée par un cookie `HttpOnly` posé par MS1, illisible
 * en JavaScript.
 *
 * Conséquence assumée : après un F5 la mémoire est vide, et le SPA restaure
 * la session en appelant `/api/auth/refresh` (le cookie fait foi).
 */

let accessToken: string | null = null;
type Listener = (token: string | null) => void;
const listeners = new Set<Listener>();

const CHANNEL_NAME = 'forsa-auth-token';
let channel: BroadcastChannel | null = null;

function channelInstance(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!channel) {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent) => {
      const next = event.data?.token;
      if (typeof next === 'string' || next === null) {
        applyToken(next, false);
      }
    };
  }
  return channel;
}

function applyToken(token: string | null, broadcast: boolean): void {
  accessToken = token;
  for (const listener of listeners) {
    try {
      listener(token);
    } catch {
      // un abonné défaillant ne doit pas casser les autres
    }
  }
  if (broadcast) {
    channelInstance()?.postMessage({ token });
  }
}

/** Jeton courant de l'onglet, ou `null` tant que la session n'est pas restaurée. */
export function getAuthToken(): string | null {
  return accessToken;
}

/** Remplace le jeton (connexion, refresh, bascule de mode, déconnexion). */
export function setAuthToken(token: string | null): void {
  if (token === accessToken) return;
  applyToken(token, true);
}

/** Abonnement aux changements (logout dans un autre onglet, refresh…). */
export function subscribeAuthToken(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Efface les anciens jetons laissés dans `localStorage` par les versions précédentes. */
export function purgeLegacyStoredTokens(): void {
  try {
    localStorage.removeItem('forsa_access_token');
    localStorage.removeItem('forsa_refresh_token');
    localStorage.removeItem('accessToken');
    localStorage.removeItem('forsa_auth_token');
  } catch {
    // stockage indisponible (navigation privée stricte)
  }
}
