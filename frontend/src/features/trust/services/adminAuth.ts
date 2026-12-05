const AUTH_API_BASE =
  import.meta.env.VITE_MS1_API_URL || 'http://localhost:3001';

const TOKEN_KEYS = ['accessToken', 'forsa_access_token', 'token'] as const;

export interface AdminTokenPayload {
  sub?: string;
  email?: string;
  fullName?: string;
  role?: string;
  roles?: string[];
  exp?: number;
  iat?: number;
  shopId?: string;
  [key: string]: unknown;
}

export interface AdminSession {
  token: string;
  payload: AdminTokenPayload;
}

interface LoginResponse {
  user?: {
    id?: string;
    email?: string;
    fullName?: string;
    role?: string;
    roles?: string[];
  };
  accessToken?: string;
}

function hasAdminRole(
  identity: { role?: string; roles?: string[] } | null | undefined
): boolean {
  if (!identity) return false;
  return (
    identity.role === 'ADMIN' ||
    (Array.isArray(identity.roles) && identity.roles.includes('ADMIN'))
  );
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

export function getStoredToken(): string | null {
  for (const key of TOKEN_KEYS) {
    const value = localStorage.getItem(key);
    if (value) return value;
  }
  return null;
}

export function getAdminSession(): AdminSession | null {
  const token = getStoredToken();
  if (!token) return null;

  const payload = decodeJwtPayload(token);
  if (!payload || !hasAdminRole(payload)) return null;
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) {
    return null;
  }

  return { token, payload };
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

export async function loginAdmin(
  email: string,
  password: string
): Promise<AdminSession> {
  let res: Response;
  try {
    res = await fetch(`${AUTH_API_BASE}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    throw new Error(
      'Impossible de contacter le service d’authentification (MS1).'
    );
  }

  if (!res.ok) {
    throw new Error(await readErrorMessage(res));
  }

  const data = (await res.json()) as LoginResponse;

  if (!hasAdminRole(data.user)) {
    throw new Error('Accès réservé aux comptes administrateurs.');
  }

  if (!data.accessToken) {
    throw new Error('Réponse d’authentification invalide.');
  }

  const payload = decodeJwtPayload(data.accessToken);
  if (!payload || !hasAdminRole(payload)) {
    throw new Error('Le jeton retourné n’est pas un jeton administrateur.');
  }
  if (typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) {
    throw new Error('Jeton administrateur expiré.');
  }

  localStorage.setItem(TOKEN_KEYS[0], data.accessToken);

  return { token: data.accessToken, payload };
}

export function logoutAdmin(): void {
  for (const key of TOKEN_KEYS) {
    localStorage.removeItem(key);
  }
}
