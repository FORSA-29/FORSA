import fs from 'fs';
import axios from 'axios';
import jwt from 'jsonwebtoken';
import { Request, Response, NextFunction } from 'express';
import { requireAuth, requireRole, UnauthorizedError, UserPayload, logger } from '@forsa/common';
import { config } from '../config/env';

interface CachedKeyEntry {
  key: string;
  fetchedAt: number;
  manualOverride: boolean;
}

let cachedEntry: CachedKeyEntry | null = null;

async function fetchKeyFromMs1(): Promise<string | null> {
  try {
    const response = await axios.get<{ publicKey?: string }>(config.ms1PublicKeyUrl, {
      timeout: 3000,
    });
    if (response.data?.publicKey) {
      logger.info('[MS4-Auth] Clé publique RS256 récupérée depuis MS1.');
      return response.data.publicKey;
    }
  } catch (err: any) {
    logger.warn(
      `[MS4-Auth] Impossible de récupérer la clé publique depuis MS1 (${config.ms1PublicKeyUrl}): ${err?.message || err}`
    );
  }
  return null;
}

/**
 * Loads the RS256 public key from static env/file or MS1 endpoint with TTL caching.
 */
export async function resolvePublicKey(forceRefresh = false): Promise<string> {
  if (cachedEntry?.manualOverride && !forceRefresh) {
    return cachedEntry.key;
  }

  const now = Date.now();
  if (
    cachedEntry &&
    !forceRefresh &&
    now - cachedEntry.fetchedAt < config.jwtPublicKeyTtlMs
  ) {
    return cachedEntry.key;
  }

  if (config.ms1JwtPublicKey && config.ms1JwtPublicKey.includes('BEGIN PUBLIC KEY')) {
    cachedEntry = { key: config.ms1JwtPublicKey, fetchedAt: now, manualOverride: false };
    return cachedEntry.key;
  }

  if (config.jwtPublicKeyPath && fs.existsSync(config.jwtPublicKeyPath)) {
    const keyFromFile = fs.readFileSync(config.jwtPublicKeyPath, 'utf8');
    cachedEntry = { key: keyFromFile, fetchedAt: now, manualOverride: false };
    return cachedEntry.key;
  }

  const remoteKey = await fetchKeyFromMs1();
  if (remoteKey) {
    cachedEntry = { key: remoteKey, fetchedAt: now, manualOverride: false };
    return cachedEntry.key;
  }

  // Serve stale key only if MS1 temporarily unreachable and not forcing refresh
  if (cachedEntry && !forceRefresh) {
    return cachedEntry.key;
  }

  throw new UnauthorizedError(
    'Clé publique JWT indisponible pour vérifier l’authentification.'
  );
}

/**
 * Allows tests or startup hooks to inject or reset the cached RS256 public key.
 */
export function setCachedPublicKey(key: string | null): void {
  if (!key) {
    cachedEntry = null;
    return;
  }
  cachedEntry = { key, fetchedAt: Date.now(), manualOverride: true };
}

export const authenticate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const key = await resolvePublicKey(false);
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      next(new UnauthorizedError("Token d'authentification manquant."));
      return;
    }

    const token = authHeader.split(' ')[1];
    try {
      const decoded = jwt.verify(token, key, {
        algorithms: ['RS256'],
      }) as UserPayload;
      req.user = decoded;
      next();
    } catch (verifyErr: any) {
      // Retry once after refreshing public key from MS1 in case MS1 rotated keys
      if (verifyErr?.name === 'JsonWebTokenError' && !cachedEntry?.manualOverride) {
        const refreshedKey = await resolvePublicKey(true).catch(() => null);
        if (refreshedKey && refreshedKey !== key) {
          requireAuth(refreshedKey)(req, res, next);
          return;
        }
      }
      requireAuth(key)(req, res, next);
    }
  } catch (err) {
    next(err);
  }
};

export { requireRole };
