import { beforeEach, describe, expect, it } from 'vitest';
import { getAccessToken, logoutLocally, setAccessToken } from './adminAuth';

/**
 * Régression historique : la bascule en mode commerçant (`switchUserMode`,
 * authService MS1) remplaçait le token dans `localStorage`, que `adminAuth`
 * relisait pour éviter d'envoyer l'ancien rôle `CUSTOMER` à MS4.
 *
 * Désormais le jeton vit dans un store mémoire partagé (`authTokenStore`) :
 * il est toujours à jour entre MS1 et MS4, sans jamais être persisté.
 */
describe('adminAuth.getAccessToken', () => {
  beforeEach(() => {
    localStorage.clear();
    logoutLocally();
  });

  it('adopte le token partagé par un autre module, sans localStorage', () => {
    setAccessToken('token-commercant');

    expect(getAccessToken()).toBe('token-commercant');
    expect(localStorage.getItem('forsa_access_token')).toBeNull();
  });

  it('ignore (et purge) un ancien token laissé dans localStorage', () => {
    localStorage.setItem('forsa_access_token', 'token-client');

    expect(getAccessToken()).toBeNull();
  });

  it('renvoie null après une déconnexion locale', () => {
    setAccessToken('token-client');
    expect(getAccessToken()).toBe('token-client');

    logoutLocally();
    expect(getAccessToken()).toBeNull();
  });
});
