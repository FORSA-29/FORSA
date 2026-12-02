import fs from 'fs';
import axios from 'axios';
import { Request, Response, NextFunction } from 'express';
import { requireAuth, requireRole, UnauthorizedError, logger } from '@forsa/common';
import { config } from '../config/env';

let cachedPublicKey: string | null = null;

/**
 * Loads the RS256 public key from env, local file, or MS1's public-key endpoint.
 */
export async function resolvePublicKey(): Promise<string> {
  if (cachedPublicKey) return cachedPublicKey;

  if (config.ms1JwtPublicKey && config.ms1JwtPublicKey.includes('BEGIN PUBLIC KEY')) {
    cachedPublicKey = config.ms1JwtPublicKey;
    return cachedPublicKey;
  }

  if (config.jwtPublicKeyPath && fs.existsSync(config.jwtPublicKeyPath)) {
    cachedPublicKey = fs.readFileSync(config.jwtPublicKeyPath, 'utf8');
    return cachedPublicKey;
  }

  try {
    const response = await axios.get<{ publicKey?: string }>(config.ms1PublicKeyUrl, {
      timeout: 3000,
    });
    if (response.data?.publicKey) {
      cachedPublicKey = response.data.publicKey;
      logger.info('[MS4-Auth] Clé publique RS256 récupérée depuis MS1.');
      return cachedPublicKey;
    }
  } catch (err: any) {
    logger.warn(
      `[MS4-Auth] Impossible de récupérer la clé publique depuis MS1 (${config.ms1PublicKeyUrl}): ${err?.message || err}`
    );
  }

  throw new UnauthorizedError(
    'Clé publique JWT indisponible pour vérifier l’authentification.'
  );
}

/**
 * Allows tests or startup hooks to inject or reset the cached RS256 public key.
 */
export function setCachedPublicKey(key: string | null): void {
  cachedPublicKey = key;
}

export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const key = await resolvePublicKey();
    requireAuth(key)(req, res, next);
  } catch (err) {
    next(err);
  }
};

export { requireRole };
