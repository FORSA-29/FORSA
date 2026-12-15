import { beforeEach, describe, expect, it } from 'vitest';
import { getAccessToken } from './adminAuth';

/**
 * Régression : la bascule en mode commerçant (`switchUserMode`, module
 * authService MS1) remplace le token dans `localStorage` mais ne connaît pas
 * le cache mémoire du module `adminAuth` de MS4. Les appels MS4 partaient
 * alors avec l'ancien token `role=CUSTOMER` (403 « Role 'CUSTOMER' cannot
 * access this resource. » sur /merchant/reviews) jusqu'au rechargement.
 */
describe('adminAuth.getAccessToken', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('adopte un token remplacé par un autre module sans rechargement', () => {
    localStorage.setItem('forsa_access_token', 'token-client');
    expect(getAccessToken()).toBe('token-client');

    localStorage.setItem('forsa_access_token', 'token-commercant');
    expect(getAccessToken()).toBe('token-commercant');
  });

  it('renvoie null après une déconnexion locale', () => {
    localStorage.setItem('forsa_access_token', 'token-client');
    expect(getAccessToken()).toBe('token-client');

    localStorage.removeItem('forsa_access_token');
    expect(getAccessToken()).toBeNull();
  });
});
