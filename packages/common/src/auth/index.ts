import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UnauthorizedError, ForbiddenError } from '../errors';

export type UserRole = 'CUSTOMER' | 'MERCHANT' | 'ADMIN';

export interface UserPayload {
  sub: string;             // userId
  email: string;
  role: UserRole;          // legacy primary role (roles[0]) — NOT the active mode
  roles?: UserRole[];      // all roles granted by MS1
  mode?: string;           // active mode: 'customer' | 'merchant' | 'admin'
  emailVerified: boolean;
  phoneVerified: boolean;
  shopId?: string | null;
  shopStatus?: string | null;
  merchantStatus?: string | null;
}

/**
 * Resolve the *effective* role for authorization.
 *
 * MS1 issues ``role = roles[0]`` (primary account role) which does NOT change
 * on switch-mode. The active role must be derived from ``mode`` + ``roles``:
 *   mode='merchant' + roles contains MERCHANT  -> MERCHANT
 *   mode='customer' + roles contains CUSTOMER  -> CUSTOMER
 *   mode='admin'    + roles contains ADMIN     -> ADMIN
 * Legacy single-role tokens (no roles/mode) fall back to ``role``.
 */
export function resolveEffectiveRole(payload: UserPayload): UserRole {
  const roles = Array.isArray(payload.roles) ? payload.roles : undefined;
  const mode = typeof payload.mode === 'string' ? payload.mode.toLowerCase() : undefined;

  // ADMIN first (MS1 contract v1.1): an admin navigates in customer mode on
  // the frontend but must still pass requireRole('ADMIN').
  // e.g. { role:'ADMIN', roles:['ADMIN'], mode:'customer' } -> ADMIN
  if (payload.role === 'ADMIN' || roles?.includes('ADMIN')) return 'ADMIN';

  if (mode === 'merchant') {
    if (roles ? roles.includes('MERCHANT') : payload.role === 'MERCHANT') return 'MERCHANT';
    throw new Error('mode=merchant without MERCHANT role');
  }
  if (mode === 'admin') {
    // Unreachable after the ADMIN-first check above; kept for explicitness.
    return 'ADMIN';
  }
  if (mode === 'customer') {
    if (roles && !roles.includes('CUSTOMER') && payload.role !== 'CUSTOMER') {
      throw new Error('mode=customer without CUSTOMER role');
    }
    return 'CUSTOMER';
  }

  // No mode claim: MS1 array tokens must carry mode, except pure CUSTOMER.
  if (roles) {
    if (roles.length === 1 && roles[0] === 'CUSTOMER' && (!payload.role || payload.role === 'CUSTOMER')) {
      return 'CUSTOMER';
    }
    throw new Error('roles array without mode claim');
  }
  return payload.role;
}

declare global {
  namespace Express {
    interface Request {
      user?: UserPayload;
    }
  }
}

/**
 * Middleware qui vérifie le JWT signé par MS1 en utilisant la clé publique RS256.
 * Zéro appel réseau vers MS1 ! Vérification 100% locale ultra-rapide.
 */
export const requireAuth = (publicKey: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return next(new UnauthorizedError('Token d\'authentification manquant.'));
    }

    const token = authHeader.split(' ')[1];

    try {
      const decoded = jwt.verify(token, publicKey, {
        algorithms: ['RS256'],
      }) as UserPayload;

      // Normalise: req.user.role becomes the *effective* (active-mode) role,
      // so downstream requireRole('MERCHANT') works after switch-mode.
      // roles/mode claims are preserved for finer guards (shopStatus checks).
      try {
        decoded.role = resolveEffectiveRole(decoded);
      } catch {
        return next(new UnauthorizedError('Token d\'authentification invalide.'));
      }

      req.user = decoded;
      next();
    } catch (err: any) {
      if (err.name === 'TokenExpiredError') {
        return next(new UnauthorizedError('Session expirée. Veuillez vous reconnecter.'));
      }
      return next(new UnauthorizedError('Token d\'authentification invalide.'));
    }
  };
};

/**
 * Middleware pour restreindre l'accès à un ou plusieurs rôles (ex: requireRole('ADMIN', 'MERCHANT'))
 */
export const requireRole = (...allowedRoles: UserRole[]) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      return next(new UnauthorizedError());
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(new ForbiddenError(`Accès réservé aux rôles : ${allowedRoles.join(', ')}`));
    }

    next();
  };
};

/**
 * Middleware pour sécuriser les routes /internal/* appelées entre services (ex: MS3 -> MS2)
 */
export const requireInternalKey = (expectedApiKey: string) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const key = req.headers['x-internal-api-key'];
    if (!key || key !== expectedApiKey) {
      return next(new ForbiddenError('Appel interne non autorisé.'));
    }
    next();
  };
};
