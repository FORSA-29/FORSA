import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { getAccessToken, getStoredRefreshToken, getStoredUser } from '../services/authService';

export interface RequireRoleProps {
  /** Rôles acceptés (au moins un). ADMIN passe toujours. */
  roles?: string[];
  /** Alias compatible avec MS4 (`allowedRoles`). */
  allowedRoles?: string[];
  /** Exige que la boutique du commerçant ait le statut `APPROVED`. */
  requireApprovedShop?: boolean;
  /** Contenu protégé ; par défaut le <Outlet /> du routeur. */
  children?: React.ReactNode;
}

/**
 * Garde de route partagée MS1 / MS2 / MS3 / MS4 / MS5.
 *
 * - redirige vers /login si aucune session n'est disponible ;
 * - redirige vers /account/suspended pour un compte suspendu/supprimé ;
 * - redirige vers /403 si le rôle requis manque ;
 * - redirige vers /merchant/status si `requireApprovedShop` est actif et que
 *   la boutique n'est pas `APPROVED`.
 */
export const RequireRole: React.FC<RequireRoleProps> = ({
  roles,
  allowedRoles,
  requireApprovedShop = false,
  children,
}) => {
  const location = useLocation();
  const token = getAccessToken();
  const user = getStoredUser();

  if (!token && getStoredRefreshToken()) {
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#0b2c25]">
        Chargement de votre session…
      </div>
    );
  }

  if (!token || !user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (user.status === 'SUSPENDED' || user.status === 'DELETED') {
    return <Navigate to="/account/suspended" replace />;
  }

  if (user.pendingEmail && !user.email && location.pathname !== '/verify-email') {
    return <Navigate to="/verify-email" replace />;
  }

  const requiredRoles = roles ?? allowedRoles;
  const userRoles = (user.roles || []).map((r) => r.toUpperCase());
  if (
    requiredRoles &&
    requiredRoles.length > 0 &&
    !requiredRoles.some((role) => userRoles.includes(role.toUpperCase())) &&
    !userRoles.includes('ADMIN')
  ) {
    return <Navigate to="/403" replace />;
  }

  if (
    requireApprovedShop &&
    !userRoles.includes('ADMIN') &&
    user.shop?.verificationStatus !== 'APPROVED'
  ) {
    return <Navigate to="/merchant/status" replace />;
  }

  return <>{children ?? <Outlet />}</>;
};

export default RequireRole;
