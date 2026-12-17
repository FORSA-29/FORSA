/**
 * Service d'authentification Telegram et gestion des tokens (MS1)
 *
 * Sécurité des tokens :
 * - **Aucun jeton n'est écrit dans `localStorage`** : un script injecté (XSS)
 *   ne peut donc plus lire ni rejouer la session.
 * - L'access token vit uniquement en mémoire (`authTokenStore`), partagé avec
 *   MS4 (`adminAuth`) pour les guards inter-features.
 * - La session durable est un cookie `HttpOnly` + `SameSite` posé par MS1 :
 *   `forsa_access` (15 min) et `forsa_refresh` (rotatif, `Path=/api/auth`).
 * - `authFetch` intercepte automatiquement les requêtes et renouvelle l'access
 *   token sur erreur 401 via `POST /api/auth/refresh` (le cookie fait foi).
 */

import {
  getAuthToken,
  purgeLegacyStoredTokens,
  setAuthToken,
  subscribeAuthToken,
} from '../../../services/authTokenStore';

export interface UserRole {
  name: string;
}

export interface ShopInfo {
  id: string;
  name: string;
  verificationStatus: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  address?: string;
  category?: string;
  phone?: string;
  openingHours?: any;
  rejectReason?: string | null;
}

export interface UserPreferences {
  preferredLocation?: string | null;
  preferredLatitude?: number | null;
  preferredLongitude?: number | null;
  searchRadiusKm?: number;
  pushEnabled?: boolean;
  telegramNotifications?: boolean;
  emailNotifications?: boolean;
}

export interface AuthUser {
  id: string;
  phoneE164: string;
  roles: string[];
  activeMode: 'customer' | 'merchant';
  status: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED' | 'DELETED';
  fullName?: string | null;
  email?: string | null;
  pendingEmail?: string | null;
  emailVerified?: boolean;
  email_verified?: boolean;
  hasPassword?: boolean;
  avatarUrl?: string | null;
  shop?: ShopInfo | null;
  preferences?: UserPreferences | null;
  twoFactorEnabled?: boolean;
}

export interface TelegramStartResponse {
  challengeId: string;
  deepLink: string;
  expiresAt: string;
}

export interface TelegramChallengeStatusResponse {
  id: string;
  status: 'PENDING' | 'VERIFIED' | 'EXPIRED' | 'FAILED';
  codeSent: boolean;
}

export interface TelegramVerifyResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

// Access token en mémoire (jamais persisté — cf. `authTokenStore`).
let inMemoryAccessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;

// Ancienne clé `localStorage` : conservée uniquement pour purger les sessions
// créées avant le passage aux cookies `HttpOnly`.
export const ACCESS_TOKEN_STORAGE_KEY = 'forsa_access_token';

purgeLegacyStoredTokens();

/**
 * Payload du JWT (décodage local uniquement — la vérification de signature
 * reste côté MS1/MS2/MS3/MS4), ou null si indécodable.
 */
export function getTokenPayload(
  token: string | null = getAccessToken()
): Record<string, unknown> | null {
  if (!token) return null;
  try {
    const segment = token.split('.')[1];
    if (!segment) return null;
    const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/**
 * Rôle effectif du token courant (claim `role` MS1, aligné sur le mode
 * actif). Un commerçant en session « client » a `CUSTOMER` ici alors que
 * `roles[]` contient MERCHANT : les gardes MS2/MS4 strictes exigent le
 * basculement (`switch-mode`) avant les appels marchands.
 */
export function getEffectiveRole(): string | null {
  const role = getTokenPayload()?.role;
  return typeof role === 'string' && role.length > 0 ? role.toUpperCase() : null;
}

/**
 * Expiration (ms) du JWT, ou null si indécodable. Sert au refresh proactif
 * et à l'adoption inter-onglets d'un token frais déjà stocké.
 */
export function getTokenExpiryMs(token: string | null): number | null {
  const payload = getTokenPayload(token);
  return typeof payload?.exp === 'number' ? (payload.exp as number) * 1000 : null;
}

/** Token prouvé frais : décodable et valide encore au-delà de la marge. */
export function isTokenFresh(token: string | null, skewMs = 15_000): boolean {
  const expMs = getTokenExpiryMs(token);
  return expMs !== null && expMs > Date.now() + skewMs;
}

/** Token présent mais expirant dans la marge (ou déjà expiré). */
export function isTokenExpiringSoon(token: string | null, skewMs = 15_000): boolean {
  const expMs = getTokenExpiryMs(token);
  return expMs !== null && expMs <= Date.now() + skewMs;
}

export const getAccessToken = (): string | null => {
  // Source unique : la mémoire de l'onglet (`authTokenStore`), partagée avec
  // MS4. Après un F5 la mémoire est vide : `restoreAuthSession()` renouvelle le
  // jeton depuis le cookie `HttpOnly` avant que les écrans protégés s'affichent.
  inMemoryAccessToken = getAuthToken();
  return inMemoryAccessToken;
};

export const getStoredAccessToken = (): string | null => getAccessToken();

export const setAccessToken = (token: string | null): void => {
  inMemoryAccessToken = token;
  setAuthToken(token);
  // Nettoyage des anciennes sessions persistées (XSS) — jamais réécrites.
  try {
    localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
  } catch {
    // stockage indisponible : sans objet, le token n'y est plus écrit
  }
};

// Synchronisation inter-onglets (logout, bascule de mode) via le canal mémoire.
if (typeof window !== 'undefined') {
  subscribeAuthToken((token) => {
    inMemoryAccessToken = token;
  });
}

export const getStoredRefreshToken = (): string | null => {
  // Le refresh token n'est plus lisible par JavaScript : il vit dans le cookie
  // `HttpOnly` `forsa_refresh`. On purge les restes éventuels.
  try {
    localStorage.removeItem('forsa_refresh_token');
  } catch {
    // ignore
  }
  return null;
};

export const setStoredRefreshToken = (_token: string | null): void => {
  // No-op volontaire : le backend pose/renouvelle le cookie lui-même.
  // On supprime l'ancienne valeur persistée pour fermer la faille XSS.
  try {
    localStorage.removeItem('forsa_refresh_token');
  } catch {
    // ignore
  }
};

export const getStoredUser = (): AuthUser | null => {
  try {
    const raw = localStorage.getItem('forsa_user');
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const setStoredUser = (user: AuthUser | null): void => {
  try {
    if (user) {
      // Préserver avatar local existant si l'objet n'en a pas
      const localAvatar = localStorage.getItem('forsa_user_avatar');
      if (!user.avatarUrl && localAvatar) {
        user.avatarUrl = localAvatar;
      } else if (user.avatarUrl) {
        localStorage.setItem('forsa_user_avatar', user.avatarUrl);
      }
      localStorage.setItem('forsa_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('forsa_user');
      localStorage.removeItem('forsa_user_avatar');
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('forsa_user_updated'));
    }
  } catch (e) {
    console.error('Erreur stockage user:', e);
  }
};

/**
 * Parse une réponse HTTP en JSON sans lever d'exception sur un corps vide ou non-JSON
 * (ex: erreur proxy 500/502 lorsque le microservice MS1 est arrêté).
 */
export async function parseJsonSafe<T = any>(res: Response): Promise<T | null> {
  try {
    if (typeof res.text === 'function') {
      const text = await res.text();
      if (!text) return null;
      return JSON.parse(text) as T;
    }
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function buildApiError(
  res: Response,
  data: any,
  fallbackMessage: string,
  extra?: Record<string, unknown>
): Error {
  const unavailableMessage =
    res.status >= 500 && !data
      ? 'Le serveur d’authentification (MS1) est inaccessible. Vérifiez qu’il est bien démarré.'
      : fallbackMessage;
  const errorMsg = data?.error?.message || data?.message || unavailableMessage;
  const err: any = new Error(errorMsg);
  err.status = res.status;
  if (data?.error?.code || data?.code) {
    err.code = data?.error?.code || data?.code;
  }
  if (extra) {
    Object.assign(err, extra);
  }
  return err;
}

/**
 * Appel API avec rafraîchissement transparent du token sur 401
 */
export async function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  let token = getAccessToken();

  // Refresh proactif : token absent ou sur le point d'expirer → on renouvelle
  // AVANT le premier envoi, au lieu d'échouer puis réessayer.
  if (!token || isTokenExpiringSoon(token)) {
    const refreshed = await refreshAuthSession();
    if (refreshed) token = refreshed;
  }

  const headers = new Headers(options.headers || {});

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response = await fetch(url, { ...options, headers, credentials: 'include' });

  if (response.status === 401) {
    // Tenter de renouveler le token
    const newToken = await refreshAuthSession();
    if (newToken && newToken !== token) {
      headers.set('Authorization', `Bearer ${newToken}`);
      response = await fetch(url, { ...options, headers, credentials: 'include' });
    }
  }

  return response;
}

/**
 * Verrou inter-onglets du refresh (Web Locks API).
 *
 * Cause racine du bug « Authentication token required » : chaque onglet
 * rafraîchissait le MÊME refresh token rotatif (polling notifications 60 s).
 * Le second onglet présentait alors un token déjà révoqué → MS1 détectait un
 * « rejeu », révoquait toute la famille de session, et plus aucun appel ne
 * pouvait être authentifié. Le verrou sérialise les rotations entre onglets ;
 * à l'entrée du verrou, l'onglet adopte le token frais déjà stocké par celui
 * qui vient de passer, et ne fait tourner le refresh token que si besoin.
 *
 * Le nom du verrou est PARTAGÉ avec `adminAuth` (MS4) : bootstrap MS1 et
 * restauration admin ne doivent jamais tourner en parallèle.
 */
const REFRESH_LOCK_NAME = 'forsa-auth-refresh';

async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks: any =
    typeof navigator !== 'undefined' ? (navigator as any).locks : undefined;
  if (locks?.request) {
    return locks.request(REFRESH_LOCK_NAME, fn);
  }
  return fn();
}

/**
 * Renouvelle la session via POST /api/auth/refresh
 */
export async function refreshAuthSession(): Promise<string | null> {
  // Éviter les appels multiples concurrents de refresh dans cet onglet
  if (refreshPromise) {
    return refreshPromise;
  }

  refreshPromise = (async () => {
    try {
      return await withRefreshLock(async () => {
        // Un autre onglet vient peut-être de rafraîchir la session partagée.
        const stored = getStoredAccessToken();
        if (stored && isTokenFresh(stored)) {
          inMemoryAccessToken = stored;
          return stored;
        }

        // Le refresh token n'est plus lisible en JS : le cookie `HttpOnly`
        // `forsa_refresh` est envoyé automatiquement (même origine / proxy).
        try {
          const res = await fetch('/api/auth/refresh', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({}),
          });

          if (!res.ok) {
            // 401/403 = rejet définitif (révoqué / rejeu détecté) : purger.
            // 5xx/429 = panne transitoire : NE PAS purger la session, un
            // MS1 brièvement arrêté ne doit pas déconnecter l'utilisateur.
            if (res.status === 401 || res.status === 403) {
              logoutLocally();
            }
            return getStoredAccessToken();
          }

          const data = await res.json().catch(() => null);
          if (!data?.accessToken) {
            return getStoredAccessToken();
          }
          setAccessToken(data.accessToken);
          if (data.refreshToken) {
            setStoredRefreshToken(data.refreshToken);
          }
          return data.accessToken as string;
        } catch {
          // Erreur réseau (MS1 arrêté, coupure…) : on garde la session
          // locale intacte, le prochain appel retentera le refresh.
          return getStoredAccessToken();
        }
      });
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

/**
 * Restaure la session au démarrage (F5 / nouvel onglet).
 *
 * L'access token est conservé en mémoire pour la session courante et copié
 * dans `localStorage` (`forsa_access_token`) pour les guards inter-features
 * (MS4 `RequireRole`). Après un rechargement, on utilise le refresh token
 * persistant pour obtenir un access token valide, puis on recharge le profil
 * réel depuis MS1.
 */
export async function restoreAuthSession(): Promise<AuthUser | null> {
  const currentToken = getAccessToken();
  if (currentToken && isTokenFresh(currentToken) && getStoredUser()) {
    return getStoredUser();
  }

  // Après un F5 la mémoire est vide : on restaure via le cookie `HttpOnly`.
  // Un visiteur non connecté reçoit simplement un refus (pas de session).
  const accessToken = await refreshAuthSession();
  if (!accessToken) {
    return null;
  }

  try {
    return await getCurrentUser();
  } catch (error: any) {
    // 401/403 : compte suspendu, token révoqué... La session locale est purgée.
    if (error?.status === 401 || error?.status === 403) {
      logoutLocally();
      return null;
    }
    // Erreur réseau : on garde le profil en cache pour ne pas déconnecter l'UI.
    return getStoredUser();
  }
}

export function logoutLocally(): void {
  setAccessToken(null);
  setStoredRefreshToken(null);
  setStoredUser(null);
  purgeLegacyStoredTokens();
  try {
    localStorage.removeItem('forsa_active_mode');
  } catch {}
}

/**
 * POST /api/auth/telegram/start
 */
export async function startTelegramAuth(
  phone: string,
  options?: { isRegistration?: boolean; email?: string }
): Promise<TelegramStartResponse> {
  const res = await fetch('/api/auth/telegram/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, ...(options || {}) }),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data) {
    throw buildApiError(res, data, 'Erreur lors de l’initialisation Telegram.', {
      retryAfter: data?.retryAfter || 60,
    });
  }

  return data;
}

/**
 * GET /api/auth/telegram/challenges/:id
 */
export async function getTelegramChallengeStatus(challengeId: string): Promise<TelegramChallengeStatusResponse> {
  const res = await fetch(`/api/auth/telegram/challenges/${challengeId}`, {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data) {
    throw buildApiError(res, data, 'Erreur lors de la récupération du statut.');
  }

  return data;
}

/**
 * POST /api/auth/telegram/verify
 */
export async function verifyTelegramAuth(
  challengeId: string,
  code: string,
  role?: 'CUSTOMER' | 'MERCHANT',
  extras?: {
    email?: string;
    fullName?: string;
    password?: string;
    isRegistration?: boolean;
  }
): Promise<TelegramVerifyResponse> {
  const res = await fetch('/api/auth/telegram/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId, code, role, ...(extras || {}) }),
  });

  const data = await parseJsonSafe(res);
  if (!res.ok || !data) {
    throw buildApiError(res, data, 'Code de vérification invalide.', {
      attemptsLeft: data?.attemptsLeft,
    });
  }

  // Stockage
  setAccessToken(data.accessToken);
  if (data.refreshToken) {
    setStoredRefreshToken(data.refreshToken);
  }
  if (data.user) {
    setStoredUser(data.user);
  }

  return data;
}

export interface GoogleAuthResponse {
  user?: AuthUser;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
  code?: string;
  email?: string;
  fullName?: string;
  avatarUrl?: string;
  googleId?: string;
  message?: string;
}

/**
 * POST /api/auth/google
 * Authentifie l'utilisateur via le jeton Google idToken émis par GIS.
 * Stocke l'accessToken en mémoire et le refreshToken dans le stockage local de manière
 * strictement identique au flux Telegram.
 * L'idToken n'est jamais stocké ni consigné dans les logs.
 */
export async function loginWithGoogle(
  idToken: string,
  role?: 'CUSTOMER' | 'MERCHANT'
): Promise<GoogleAuthResponse> {
  const res = await fetch('/api/auth/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(role ? { idToken, role } : { idToken }),
  });

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // Réponse non-JSON (ex: 502/504 ou 404 HTML)
  }

  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || 'Connexion Google indisponible.';
    const err: any = new Error(errorMsg);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
    err.email = data?.email;
    throw err;
  }

  if (data?.accessToken) {
    setAccessToken(data.accessToken);
  }
  if (data?.refreshToken) {
    setStoredRefreshToken(data.refreshToken);
  }
  if (data?.user) {
    setStoredUser(data.user);
  }

  return data;
}

/**
 * POST /api/auth/login
 * Authentifie l'utilisateur via son adresse e-mail et son mot de passe.
 */
export async function loginWithEmailPassword(email: string, password: string): Promise<any> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }

  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || 'Identifiants invalides';
    const err: any = new Error(errorMsg);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
    throw err;
  }

  setAccessToken(data.accessToken);
  if (data.refreshToken) {
    setStoredRefreshToken(data.refreshToken);
  }
  if (data.user) {
    setStoredUser(data.user);
  }

  return data;
}

/**
 * POST /api/auth/register
 * Inscription via adresse e-mail et mot de passe.
 */
export async function registerWithEmailPassword(
  email: string,
  password: string,
  fullName: string,
  role?: 'CUSTOMER' | 'MERCHANT'
): Promise<any> {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, fullName, role }),
  });

  let data: any = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }

  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || 'Impossible de créer le compte';
    const err: any = new Error(errorMsg);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
    throw err;
  }

  setAccessToken(data.accessToken);
  if (data.refreshToken) {
    setStoredRefreshToken(data.refreshToken);
  }
  if (data.user) {
    setStoredUser(data.user);
  }

  return data;
}

/**
 * PUT /api/users/me/password
 * Mise à jour du mot de passe de l'utilisateur connecté
 */
export async function updateUserPassword(payload: { currentPassword?: string; newPassword: string }): Promise<any> {
  const res = await authFetch('/api/users/me/password', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    throw new Error(errorData?.error?.message || errorData?.message || 'Impossible de mettre à jour le mot de passe.');
  }

  return res.json();
}

/**
 * POST /api/auth/logout
 */
export async function logout(): Promise<void> {
  try {
    // Le cookie `HttpOnly` est révoqué côté MS1 ; aucun jeton en clair à lire.
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({}),
    });
  } catch (e) {
    console.warn('Erreur lors de l’appel logout backend:', e);
  } finally {
    logoutLocally();
  }
}

/**
 * DELETE /api/users/me (MS1 Suppression définitive du compte)
 */
export async function deleteMyAccount(password?: string): Promise<void> {
  const res = await authFetch('/api/users/me', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(password ? { password } : {}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      'Impossible de supprimer votre compte.';
    const err: any = new Error(msg);
    err.status = res.status;
    throw err;
  }
  logoutLocally();
}

/**
 * POST /api/users/me/deactivate (MS1 Désactivation temporaire du compte)
 */
export async function deactivateMyAccount(): Promise<void> {
  const res = await authFetch('/api/users/me/deactivate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg =
      data?.error?.message ||
      data?.message ||
      'Impossible de désactiver votre compte.';
    const err: any = new Error(msg);
    err.status = res.status;
    throw err;
  }
  logoutLocally();
}

/**
 * POST /api/users/me/phone/change/start
 */
export async function startPhoneChange(): Promise<{ challengeId: string; expiresAt: string; message: string }> {
  const res = await authFetch('/api/users/me/phone/change/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || 'Impossible d’initier le changement de numéro.';
    const err: any = new Error(errorMsg);
    err.status = res.status;
    throw err;
  }

  return data;
}

/**
 * POST /api/users/me/phone/change/verify
 */
export async function verifyPhoneChange(
  challengeId: string,
  code: string,
  newPhone: string
): Promise<{ status: string; step2ChallengeId: string; deepLink: string; expiresAt: string; message: string }> {
  const res = await authFetch('/api/users/me/phone/change/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId, code, newPhone }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || 'Erreur lors de la confirmation du nouveau numéro.';
    const err: any = new Error(errorMsg);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
    throw err;
  }

  return data;
}

/**
 * POST /api/users/me/phone/add
 * Ajout d'un numéro à un compte qui n'en a pas (aucune confirmation sur un
 * « Telegram actuel » : la personne écrit son numéro puis le confirme sur
 * Telegram). Retourne le défi de liaison (step2) à ouvrir/polling.
 */
export async function startAddPhone(
  newPhone: string
): Promise<{ status: string; requiresCurrentConfirmation: boolean; step2ChallengeId: string; challengeId: string; deepLink: string; expiresAt: string; message: string }> {
  const res = await authFetch('/api/users/me/phone/add', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ newPhone }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || "Impossible d'ajouter ce numéro.";
    const err: any = new Error(errorMsg);
    err.status = res.status;
    err.code = data?.error?.code || data?.code;
    throw err;
  }

  return data;
}

/**
 * GET /api/users/me
 */
export async function getCurrentUser(): Promise<AuthUser> {
  const res = await authFetch('/api/users/me', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' },
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const errorMsg = data?.error?.message || data?.message || 'Impossible de récupérer le profil.';
    const err: any = new Error(errorMsg);
    err.status = res.status;
    throw err;
  }

  const user = data.user || data;
  const localAvatar = localStorage.getItem('forsa_user_avatar');
  if (!user.avatarUrl && localAvatar) {
    user.avatarUrl = localAvatar;
  }
  setStoredUser(user);
  return user;
}

/**
 * Helper de redirection post-connexion selon le profil et statut
 */
export function getPostLoginRedirect(user: AuthUser, requestedRole?: 'CUSTOMER' | 'MERCHANT'): string {
  if (user.status === 'SUSPENDED') {
    return '/account/suspended';
  }

  // 1. Si le rôle demandé est explicitement CLIENT : toujours l'Accueil client
  if (requestedRole === 'CUSTOMER') {
    return '/home';
  }

  // 2. Si le rôle demandé est explicitement COMMERÇANT
  if (requestedRole === 'MERCHANT') {
    const shopStatus = user.shop?.verificationStatus;
    if (shopStatus === 'APPROVED') {
      return '/merchant/dashboard';
    }
    return '/merchant/status';
  }

  // 3. Si aucun rôle n'a été spécifié, se baser sur le mode actif de l'utilisateur
  if (user.activeMode === 'merchant' && user.roles?.includes('MERCHANT')) {
    const shopStatus = user.shop?.verificationStatus;
    if (shopStatus === 'APPROVED') {
      return '/merchant/dashboard';
    }
    return '/merchant/status';
  }

  // Client (ou mode client actif) : Accueil, jamais le profil.
  return '/home';
}

/**
 * GET /api/auth/sessions (MS1 Settings)
 */
export interface UserSession {
  id: string;
  device?: string;
  ipAddress?: string;
  userAgent?: string;
  lastActiveAt?: string;
  createdAt?: string;
  current?: boolean;
}

export async function getActiveSessions(): Promise<UserSession[]> {
  try {
    const res = await authFetch('/api/auth/sessions');
    if (!res.ok) return [];
    const data = await res.json();
    return data?.sessions || (Array.isArray(data) ? data : []);
  } catch {
    return [];
  }
}

/**
 * POST /api/auth/switch-mode (MS1 Settings Mode)
 */
export async function switchUserMode(targetRole: 'CUSTOMER' | 'MERCHANT'): Promise<any> {
  const mode = targetRole === 'MERCHANT' ? 'merchant' : 'customer';
  const res = await authFetch('/api/auth/switch-mode', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ targetRole, mode }),
  });

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || 'Impossible de changer de mode.';
    const err: any = new Error(msg);
    err.status = res.status;
    throw err;
  }
  if (data?.accessToken) {
    setAccessToken(data.accessToken);
  }
  if (data?.user) {
    setStoredUser(data.user);
  }
  return data;
}

/**
 * DELETE /api/auth/sessions/:id
 */
export async function revokeUserSession(sessionId: string): Promise<boolean> {
  try {
    const res = await authFetch(`/api/auth/sessions/${sessionId}`, { method: 'DELETE' });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * POST /api/auth/email/verify
 */
export async function verifyEmailCode(code: string): Promise<any> {
  const res = await authFetch('/api/auth/email/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || 'Code de vérification e-mail invalide.');
  }
  return data;
}

/**
 * POST /api/auth/email/resend
 */
export async function resendEmailCode(): Promise<any> {
  const res = await authFetch('/api/auth/email/resend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || 'Erreur lors du renvoi du code.');
  }
  return data;
}

/**
 * PUT /api/users/me
 */
export async function updateUserProfile(payload: {
  fullName?: string;
  email?: string;
  preferredLocation?: string | null;
  preferredLatitude?: number | null;
  preferredLongitude?: number | null;
  searchRadiusKm?: number;
  pushEnabled?: boolean;
  telegramNotifications?: boolean;
  emailNotifications?: boolean;
  twoFactorEnabled?: boolean;
  password?: string;
  currentPassword?: string;
}): Promise<any> {
  const res = await authFetch('/api/users/me', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || 'Erreur lors de la mise à jour du profil.');
  }
  if (data?.accessToken) {
    setAccessToken(data.accessToken);
  }
  if (data?.user) {
    setStoredUser(data.user);
  }
  return data?.user || data;
}

/**
 * GET /api/shops/me
 */
export async function getMyShop(): Promise<any> {
  try {
    const res = await authFetch('/api/shops/me');
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.shop || data;
  } catch {
    return null;
  }
}

/**
 * PUT /api/shops/me
 */
export async function updateMyShop(payload: {
  name?: string;
  category?: string;
  address?: string;
  openingHours?: string;
  phone?: string;
  description?: string;
}): Promise<any> {
  const res = await authFetch('/api/shops/me', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || 'Erreur lors de la mise à jour du commerce.');
  }
  return data?.shop || data;
}

/**
 * POST /api/auth/password-reset/start — envoie un LIEN de réinitialisation
 * (/reset-password?token=...) par e-mail. Réponse générique côté serveur.
 */
export async function startPasswordReset(email: string): Promise<any> {
  const res = await fetch('/api/auth/password-reset/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.message || 'Erreur lors de l’envoi du lien de réinitialisation.');
  }
  return data;
}

/**
 * POST /api/auth/recovery/start (récupération du numéro par code e-mail —
 * utilisé par la modale « mot de passe / numéro oublié » du compte)
 */
export async function startEmailRecovery(email: string): Promise<any> {
  const res = await fetch('/api/auth/recovery/start', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || 'Erreur lors de l’envoi du code de récupération.');
  }
  return data;
}

/**
 * POST /api/auth/recovery/verify
 */
export async function verifyEmailRecovery(email: string, code: string): Promise<any> {
  const res = await fetch('/api/auth/recovery/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.message || data?.error?.message || 'Code de récupération incorrect ou expiré.');
  }
  return data;
}

export interface ShopVerificationStatus {
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'SUSPENDED';
  rejectReason?: string | null;
  submittedAt?: string;
  reviewedAt?: string | null;
}

export interface ShopDocumentItem {
  id: string;
  type: 'commercial_register' | 'tax_id' | 'storefront' | string;
  status: 'VALIDATED' | 'REJECTED' | 'PENDING';
  reason?: string | null;
  uploadedAt: string;
  url?: string;
  originalName?: string;
  size?: number;
}

/**
 * GET /api/shops/me/verification
 * Récupère le statut officiel de vérification et le motif de rejet éventuel
 */
export async function getShopVerification(): Promise<ShopVerificationStatus> {
  const res = await authFetch('/api/shops/me/verification', { method: 'GET' });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.message || 'Impossible de récupérer le statut de vérification.');
  }
  return data;
}

/**
 * GET /api/shops/me/documents
 * Récupère la liste des pièces justificatives téléversées
 */
export async function getShopDocuments(): Promise<{ documents: ShopDocumentItem[] }> {
  const res = await authFetch('/api/shops/me/documents', { method: 'GET' });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.message || 'Impossible de récupérer les documents.');
  }
  return data?.documents ? data : { documents: Array.isArray(data) ? data : [] };
}

/**
 * POST /api/shops/me/documents
 * Envoi multipart des pièces justificatives
 */
export async function uploadShopDocuments(formData: FormData): Promise<any> {
  const res = await authFetch('/api/shops/me/documents', {
    method: 'POST',
    body: formData,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(data?.error?.message || data?.message || 'Erreur lors de l’envoi des documents.');
  }
  return data;
}
