import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  parseJsonSafe,
  startTelegramAuth,
  getTelegramChallengeStatus,
  verifyTelegramAuth,
} from './authService';

describe('authService JSON parsing resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parseJsonSafe returns null on empty body without throwing', async () => {
    const res = new Response('', { status: 500 });
    await expect(parseJsonSafe(res)).resolves.toBeNull();
  });

  it('parseJsonSafe returns null on invalid JSON body without throwing', async () => {
    const res = new Response('<html>Bad Gateway</html>', { status: 502 });
    await expect(parseJsonSafe(res)).resolves.toBeNull();
  });

  it('startTelegramAuth surfaces a clear error instead of SyntaxError when proxy returns empty 500', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 }));

    await expect(startTelegramAuth('+213555000000')).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining('serveur d’authentification'),
    });
  });

  it('getTelegramChallengeStatus handles empty 502 response gracefully', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 502 }));

    await expect(getTelegramChallengeStatus('chal-1')).rejects.toMatchObject({
      status: 502,
      message: expect.stringContaining('serveur d’authentification'),
    });
  });

  it('verifyTelegramAuth handles empty 500 response gracefully and preserves JSON API errors', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 }));

    await expect(verifyTelegramAuth('chal-1', '123456')).rejects.toMatchObject({
      status: 500,
      message: expect.stringContaining('serveur d’authentification'),
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: 'INVALID_OTP', message: 'Code expiré' }, attemptsLeft: 2 }),
        { status: 400, headers: { 'Content-Type': 'application/json' } }
      )
    );

    await expect(verifyTelegramAuth('chal-1', '000000')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_OTP',
      message: 'Code expiré',
      attemptsLeft: 2,
    });
  });
});
