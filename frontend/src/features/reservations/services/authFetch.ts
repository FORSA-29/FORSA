/**
 * Adaptateur local MS3 au contrat `authFetch` partagé (MS1).
 *
 * TODO intégration DevOps : remplacer ce fichier par l'import partagé
 *   import { authFetch } from '../../auth/services/authService';
 * Le module partagé existe sur la branche d'intégration (`origin/devops`),
 * pas sur cette branche — et le dossier `src/features/auth/*` est interdit
 * en modification (consignes responsable front partagé). Signature
 * strictement identique : `authFetch(url, options?) -> Promise<Response>`,
 * jeton Bearer automatique + renouvellement transparent sur 401.
 */

const ACCESS_TOKEN_KEYS = [
  'forsa_access_token',
  'token',
  'accessToken',
  'access_token',
  'forsa_token',
];
const REFRESH_TOKEN_KEY = 'forsa_refresh_token';

function readStoredToken(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function getStoredAccessToken(): string | null {
  for (const key of ACCESS_TOKEN_KEYS) {
    const value = readStoredToken(key);
    if (value) return value;
  }
  return null;
}

let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const refreshToken = readStoredToken(REFRESH_TOKEN_KEY);
  if (!refreshToken) return null;
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data?.accessToken) return null;
      try {
        localStorage.setItem('forsa_access_token', data.accessToken);
        if (data.refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, data.refreshToken);
      } catch {
        /* stockage indisponible : le jeton reste utilisable via l'en-tête */
      }
      return data.accessToken as string;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function authFetch(url: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers || {});
  const token = getStoredAccessToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  let response = await fetch(url, { ...options, headers });

  if (response.status === 401) {
    const newToken = await refreshAccessToken();
    if (newToken) {
      headers.set('Authorization', `Bearer ${newToken}`);
      response = await fetch(url, { ...options, headers });
    }
  }

  return response;
}

export default authFetch;
