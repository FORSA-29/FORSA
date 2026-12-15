import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { getStoredAccessToken } from '../services/authFetch';

/**
 * Garde de route MS3 — copie locale (mêmes props) du garde partagé MS1
 * `src/features/auth/components/RequireRole.tsx` (branche d'intégration
 * `origin/devops`), absent de cette branche.
 *
 * TODO intégration DevOps : remplacer l'import dans `routes.tsx` par
 *   import { RequireRole } from '../auth/components/RequireRole';
 * `requireApprovedShop` exige le statut de boutique APPROVED.
 */
export interface RequireRoleProps {
  /** Rôles acceptés (au moins un). ADMIN passe toujours. */
  roles?: string[];
  /** Alias compatible (`allowedRoles`). */
  allowedRoles?: string[];
  /** Exige que la boutique du commerçant ait le statut `APPROVED`. */
  requireApprovedShop?: boolean;
  /** Contenu protégé ; par défaut le <Outlet /> du routeur. */
  children?: React.ReactNode;
}

interface TokenClaims {
  roles?: string[];
  role?: string;
  shopStatus?: string;
  merchantStatus?: string;
}

function decodeTokenClaims(token: string): TokenClaims | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = payload.padEnd(Math.ceil(payload.length / 4) * 4, '=');
    return JSON.parse(atob(padded)) as TokenClaims;
  } catch {
    return null;
  }
}

function hasRefreshToken(): boolean {
  try {
    return Boolean(localStorage.getItem('forsa_refresh_token'));
  } catch {
    return false;
  }
}

export const RequireRole: React.FC<RequireRoleProps> = ({
  roles,
  allowedRoles,
  requireApprovedShop = false,
  children,
}) => {
  const location = useLocation();
  const token = getStoredAccessToken();

  if (!token && hasRefreshToken()) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#0b2c25]">
        Chargement de votre session…
      </div>
    );
  }

  if (!token) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  const claims = decodeTokenClaims(token);
  const userRoles = (claims?.roles ?? (claims?.role ? [claims.role] : [])).map((r) =>
    String(r).toUpperCase(),
  );
  const isAdmin = userRoles.includes('ADMIN');

  const requiredRoles = roles ?? allowedRoles;
  if (
    requiredRoles &&
    requiredRoles.length > 0 &&
    !requiredRoles.some((role) => userRoles.includes(role.toUpperCase())) &&
    !isAdmin
  ) {
    return <Navigate to="/403" replace />;
  }

  const shopStatus = (claims?.shopStatus ?? claims?.merchantStatus ?? '').toUpperCase();
  if (requireApprovedShop && !isAdmin && shopStatus !== 'APPROVED') {
    return <Navigate to="/merchant/status" replace />;
  }

  return <>{children ?? <Outlet />}</>;
};

export default RequireRole;
