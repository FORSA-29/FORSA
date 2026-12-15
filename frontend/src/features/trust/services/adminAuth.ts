// Base relative par défaut (proxy Vite -> MS1) : sur téléphone,
// `localhost:3001` désignerait le téléphone, pas le PC qui héberge MS1.
const AUTH_API_BASE = (
  import.meta.env.VITE_MS1_API_URL || ''
).replace(/\/$/, '');

const REFRESH_TOKEN_KEY = 'forsa_refresh_token';
const USER_KEY = 'forsa_user';
const LEGACY_ACCESS_TOKEN_KEYS = ['accessToken'] as const;
// Même clé partagée que le service d'auth MS1 (`authService.ts`) : le token
// stocké par le bootstrap au démarrage doit être visible ici après un F5,
// sinon la session admin partait sans Authorization.
const ACCESS_TOKEN_STORAGE_KEY = 'forsa_access_token';

let inMemoryAccessToken: string | null = null;
// Refreshes started before a login/logout belong to an obsolete session.
let authEpoch = 0;
let refreshAttempt: {
  epoch: number;
  promise: Promise<string | null>;
} | null = null;

export interface AdminTokenPayload {
  sub?: string;
  email?: string;
  fullName?: string;
  role?: string;
  roles?: string[];
  exp?: number;
  iat?: number;
  shopId?: string;
  shopStatus?: string;
  [key: string]: unknown;
}

export interface AuthSession {
  token: string;
  payload: AdminTokenPayload;
}

export type AdminSession = AuthSession;

export interface AuthUser {
  id?: string;
  email?: string;
  fullName?: string;
  role?: string;
  roles?: string[];
  status?: string;
  shopId?: string;
  shopStatus?: string;
  shop?: {
    id?: string;
    status?: string;
    [key: string]: unknown;
  } | null;
  [key: string]: unknown;
}

interface LoginResponse {
  user?: AuthUser;
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
}

interface RefreshResponse {
  accessToken?: string;
  refreshToken?: string;
  expiresIn?: number;
}

function hasAdminRole(
  identity: { role?: string; roles?: string[] } | null | undefined
): boolean {
  if (!identity) return false;

  const roles = [identity.role, ...(identity.roles ?? [])]
    .filter((role): role is string => typeof role === 'string')
    .map((role) => role.toUpperCase());

  return roles.includes('ADMIN');
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function decodeJwtPayload(token: string): AdminTokenPayload | null {
  try {
    const segment = token.split('.')[1];
    if (!segment) return null;
    const parsed = JSON.parse(decodeBase64Url(segment));
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as AdminTokenPayload)
      : null;
  } catch {
    return null;
  }
}

function sessionFromToken(token: string): AuthSession | null {
  const payload = decodeJwtPayload(token);
  if (!payload) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) {
    return null;
  }
  return { token, payload };
}

function clearLegacyAccessTokens(): void {
  for (const key of LEGACY_ACCESS_TOKEN_KEYS) {
    localStorage.removeItem(key);
  }
}

function readStoredAccessToken(): string | null {
  try {
    return localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function getAccessToken(): string | null {
  // `localStorage` est la source de vérité partagée entre les modules : après
  // un F5 la mémoire de ce module est vide, et surtout `switchUserMode`
  // (authService MS1) ou le refresh admin peuvent remplacer le token sans
  // passer par `setAccessToken` d'ici. Avant, le cache mémoire gardait
  // l'ancien token client : la bascule en mode commerçant réussissait côté
  // MS1 mais les appels MS4 partaient avec `role=CUSTOMER` (403 « Role
  // 'CUSTOMER' cannot access this resource. ») jusqu'au rechargement.
  try {
    const stored = localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY);
    inMemoryAccessToken = stored;
    return stored;
  } catch {
    // Stockage indisponible (navigation privée stricte) : la mémoire reste la
    // seule source de ce module.
    return inMemoryAccessToken;
  }
}

export function getStoredToken(): string | null {
  return getAccessToken();
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
  try {
    if (token) {
      localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(ACCESS_TOKEN_STORAGE_KEY);
    }
  } catch {
    // stockage indisponible : la mémoire reste la source de cet onglet
  }
}

// Synchronisation inter-onglets via l'événement `storage` (autres onglets).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === ACCESS_TOKEN_STORAGE_KEY) {
      inMemoryAccessToken = event.newValue;
    }
  });
}

function isTokenFresh(token: string | null, skewMs = 15_000): boolean {
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  return typeof payload?.exp === 'number' && payload.exp * 1000 > Date.now() + skewMs;
}

export function getStoredRefreshToken(): string | null {
  try {
    return localStorage.getItem(REFRESH_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredRefreshToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(REFRESH_TOKEN_KEY, token);
    } else {
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    }
  } catch (error) {
    console.error('Erreur stockage refresh token:', error);
  }
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function setStoredUser(user: AuthUser | null): void {
  try {
    if (user) {
      localStorage.setItem(USER_KEY, JSON.stringify(user));
    } else {
      localStorage.removeItem(USER_KEY);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('forsa_user_updated'));
    }
  } catch (error) {
    console.error('Erreur stockage user:', error);
  }
}

export function hasAuthSession(): boolean {
  return Boolean(getAccessToken() || getStoredRefreshToken());
}

export function getSession(): AuthSession | null {
  const token = getAccessToken();
  return token ? sessionFromToken(token) : null;
}

export function getAdminSession(): AdminSession | null {
  const session = getSession();
  if (!session || !hasAdminRole(session.payload)) return null;
  return session;
}

async function readErrorMessage(res: Response): Promise<string> {
  let message = `Erreur HTTP ${res.status}`;
  try {
    const payload = await res.json();
    message = payload?.error?.message || message;
  } catch {
    // ignore non-JSON body
  }
  return message;
}

function startNewAuthGeneration(): void {
  authEpoch += 1;
  refreshAttempt = null;
}

/**
 * Verrou inter-onglets du refresh — MÊME nom que dans `authService.ts` (MS1).
 * Avant ce verrou, le bootstrap MS1 et la restauration admin faisaient tourner
 * le refresh token rotatif en parallèle (y compris entre onglets) : MS1
 * détectait un rejeu et révoquait la session, d'où la page admin inutilisable
 * après quelques minutes. À l'entrée du verrou, on adopte le token frais déjà
 * stocké par l'autre onglet/module au lieu de re-rotater.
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

export async function refreshAuthSession(): Promise<string | null> {
  const epoch = authEpoch;
  if (refreshAttempt?.epoch === epoch) {
    return refreshAttempt.promise;
  }

  const promise = (async () => {
    try {
      return await withRefreshLock(async () => {
        if (epoch !== authEpoch) {
          return null;
        }

        // Token frais déjà partagé (bootstrap MS1 ou autre onglet) : adopter.
        const stored = readStoredAccessToken();
        if (stored && isTokenFresh(stored)) {
          inMemoryAccessToken = stored;
          return stored;
        }

        // Relire le refresh token après l'attente du verrou (rotation possible).
        const refreshToken = getStoredRefreshToken();
        if (!refreshToken) {
          logoutLocally();
          return null;
        }

        try {
          const res = await fetch(`${AUTH_API_BASE}/api/auth/refresh`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ refreshToken }),
          });

          if (epoch !== authEpoch) {
            return null;
          }

          if (!res.ok) {
            // 401/403 définitif → purger. 5xx/429/contexte transitoire : garder
            // la session locale, le prochain appel retentera.
            if (res.status === 401 || res.status === 403) {
              logoutLocally();
            }
            return readStoredAccessToken();
          }

          const data = (await res.json().catch(() => null)) as
            | RefreshResponse
            | null;

          if (epoch !== authEpoch) {
            return null;
          }

          if (!data?.accessToken) {
            return readStoredAccessToken();
          }

          setAccessToken(data.accessToken);
          if (data.refreshToken) {
            setStoredRefreshToken(data.refreshToken);
          }

          return data.accessToken;
        } catch {
          // Erreur réseau : NE PAS déconnecter (avant, un MS1 brièvement
          // arrêté vidait la session admin et merchant).
          return readStoredAccessToken();
        }
      });
    } finally {
      if (refreshAttempt?.epoch === epoch) {
        refreshAttempt = null;
      }
    }
  })();

  refreshAttempt = { epoch, promise };
  return promise;
}

export async function restoreSession(): Promise<AuthSession | null> {
  const current = getSession();
  if (current) return current;

  const token = await refreshAuthSession();
  return token ? sessionFromToken(token) : null;
}

export function getUserShopStatus(
  user?: AuthUser | null,
  payload?: AdminTokenPayload | null
): string | null {
  const candidates = [payload?.shopStatus, user?.shopStatus, user?.shop?.status];
  for (const raw of candidates) {
    if (typeof raw === 'string' && raw.trim()) {
      return raw.trim().toUpperCase();
    }
  }
  return null;
}

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  if (!hasAuthSession()) return null;

  const epoch = authEpoch;
  try {
    const res = await authFetch(`${AUTH_API_BASE}/api/users/me`);
    if (!res.ok || epoch !== authEpoch) return null;

    const data = (await res.json().catch(() => null)) as
      | { user?: AuthUser }
      | null;
    if (!data?.user || epoch !== authEpoch) return null;

    const normalized: AuthUser = {
      ...data.user,
      shopId: data.user.shopId ?? data.user.shop?.id,
      shopStatus: data.user.shopStatus ?? data.user.shop?.status,
    };
    setStoredUser(normalized);
    return normalized;
  } catch {
    return null;
  }
}

export async function restoreAdminSession(): Promise<AdminSession | null> {
  const session = await restoreSession();
  if (!session || !hasAdminRole(session.payload)) return null;
  return session;
}

export async function authFetch(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const send = (token: string | null): Promise<Response> => {
    const headers = new Headers(options.headers || {});
    if (token) {
      headers.set('Authorization', `Bearer ${token}`);
    }
    return fetch(url, { ...options, headers });
  };

  let token = getAccessToken();
  const exp = token ? decodeJwtPayload(token)?.exp : undefined;
  if (!token || (typeof exp === 'number' && exp * 1000 <= Date.now() + 15_000)) {
    // Refresh proactif avant le premier envoi (token absent/expirant).
    const refreshed = await refreshAuthSession();
    if (refreshed) token = refreshed;
  }

  let response = await send(token);

  if (response.status === 401) {
    const newToken = await refreshAuthSession();
    if (newToken && newToken !== token) {
      response = await send(newToken);
    }
  }

  return response;
}

export async function loginAdmin(
  email: string,
  password: string
): Promise<AdminSession> {
  let res: Response;
  try {
    res = await fetch(`${AUTH_API_BASE}/api/auth/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    if (res.status === 404) {
      // MS1 sans endpoint admin dédié : repli sur le login classique,
      // le rôle ADMIN est alors vérifié ci-dessous.
      res = await fetch(`${AUTH_API_BASE}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
    }
  } catch {
    throw new Error(
      'Impossible de contacter le service d’authentification (MS1).'
    );
  }

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  const data = (await res.json().catch(() => null)) as LoginResponse | null;

  if (!hasAdminRole(data?.user)) {
    throw new Error('Accès réservé aux comptes administrateurs.');
  }

  if (!data?.accessToken || !data.refreshToken) {
    throw new Error('Réponse d’authentification invalide.');
  }

  const session = sessionFromToken(data.accessToken);
  if (!session || !hasAdminRole(session.payload)) {
    throw new Error('Le jeton retourné n’est pas un jeton administrateur.');
  }

  startNewAuthGeneration();

  setAccessToken(data.accessToken);
  setStoredRefreshToken(data.refreshToken);
  setStoredUser(data.user ?? null);
  clearLegacyAccessTokens();

  return session;
}

export function logoutLocally(): void {
  startNewAuthGeneration();
  setAccessToken(null);
  setStoredRefreshToken(null);
  setStoredUser(null);
  clearLegacyAccessTokens();
  try {
    localStorage.removeItem('forsa_active_mode');
  } catch {
    // ignore storage errors
  }
}

export async function logoutAdmin(): Promise<void> {
  const refreshToken = getStoredRefreshToken();

  try {
    await fetch(`${AUTH_API_BASE}/api/auth/logout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
  } catch {
    // Local logout must still succeed when MS1 is unreachable.
  } finally {
    logoutLocally();
  }
}
