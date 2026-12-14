const AUTH_API_BASE = (
  import.meta.env.VITE_MS1_API_URL || 'http://localhost:3001'
).replace(/\/$/, '');

const REFRESH_TOKEN_KEY = 'forsa_refresh_token';
const USER_KEY = 'forsa_user';
const LEGACY_ACCESS_TOKEN_KEYS = ['accessToken'] as const;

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

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function getStoredToken(): string | null {
  return getAccessToken();
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token;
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

export async function refreshAuthSession(): Promise<string | null> {
  const refreshToken = getStoredRefreshToken();
  if (!refreshToken) {
    logoutLocally();
    return null;
  }

  const epoch = authEpoch;
  if (refreshAttempt?.epoch === epoch) {
    return refreshAttempt.promise;
  }

  const promise = (async () => {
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
        logoutLocally();
        return null;
      }

      const data = (await res.json().catch(() => null)) as
        | RefreshResponse
        | null;

      if (epoch !== authEpoch) {
        return null;
      }

      if (!data?.accessToken) {
        logoutLocally();
        return null;
      }

      setAccessToken(data.accessToken);
      if (data.refreshToken) {
        setStoredRefreshToken(data.refreshToken);
      }

      return data.accessToken;
    } catch {
      if (epoch === authEpoch) {
        logoutLocally();
      }
      return null;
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

  let response = await send(getAccessToken());

  if (response.status === 401) {
    const newToken = await refreshAuthSession();
    if (newToken) {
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
