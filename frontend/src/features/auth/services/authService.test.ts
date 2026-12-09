import { beforeEach, describe, expect, it } from 'vitest';

import {
  ACCESS_TOKEN_STORAGE_KEY,
  getAccessToken,
  getStoredAccessToken,
  logoutLocally,
  setAccessToken,
} from './authService';

describe('access token persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    setAccessToken(null);
  });

  it('persists the access token in localStorage for cross-feature guards', () => {
    setAccessToken('jwt-access-token');

    expect(getAccessToken()).toBe('jwt-access-token');
    expect(getStoredAccessToken()).toBe('jwt-access-token');
    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBe('jwt-access-token');
  });

  it('removes the stored access token on logout', () => {
    setAccessToken('jwt-access-token');
    logoutLocally();

    expect(getAccessToken()).toBeNull();
    expect(getStoredAccessToken()).toBeNull();
    expect(localStorage.getItem(ACCESS_TOKEN_STORAGE_KEY)).toBeNull();
  });
});
