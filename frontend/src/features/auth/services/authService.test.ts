import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ACCESS_TOKEN_STORAGE_KEY,
  getAccessToken,
  getStoredAccessToken,
  getTelegramChallengeStatus,
  logoutLocally,
  parseJsonSafe,
  setAccessToken,
  startTelegramAuth,
  verifyTelegramAuth,
} from './authService';

describe('access token storage (security)', () => {
  beforeEach(() => {
    localStorage.clear();
    setAccessToken(null);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the access token in memory only, never in localStorage', () => {
    setAccessToken('jwt-access-token');

    expect(getAccessToken()).toBe('jwt-access-token');
    expect(getStoredAccessToken()).toBe('jwt-access-token');
    // Faille XSS historique : le token ne doit plus être lisible par un script.
    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
  });

  it('purges legacy persisted tokens on logout', () => {
    localStorage.setItem(ACCESS_TOKEN_STORAGE_KEY, 'legacy-access');
    localStorage.setItem('forsa_refresh_token', 'legacy-refresh');
    setAccessToken('jwt-access-token');
    logoutLocally();

    expect(getAccessToken()).toBeNull();
    expect(getStoredAccessToken()).toBeNull();
    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem('forsa_refresh_token')).toBeNull();
  });
});

describe('authService JSON parsing resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parseJsonSafe returns null on empty or invalid JSON body', async () => {
    await expect(parseJsonSafe(new Response('', { status: 500 }))).resolves.toBeNull();
    await expect(parseJsonSafe(new Response('<html>502</html>', { status: 502 }))).resolves.toBeNull();
  });

  it('surfaces a clear error on empty 500/502 proxy responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 }));
    await expect(startTelegramAuth('+213555000000')).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining('serveur d’authentification'),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 502 }));
    await expect(getTelegramChallengeStatus('chal-1')).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('serveur d’authentification'),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 }));
    await expect(verifyTelegramAuth('chal-1', '123456')).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining('serveur d’authentification'),
    });
  });
});
