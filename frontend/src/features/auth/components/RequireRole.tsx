import React from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import { getAccessToken, getStoredRefreshToken, getStoredUser } from '../services/authService';

export interface RequireRoleProps {
  /** Rôles acceptés (au moins un). ADMIN passe toujours. */
  roles?: string[];
  /** Contenu protégé ; par défaut le <Outlet /> du routeur. */
  children?: React.ReactNode;
}

/**
 * Garde de route partagée MS1 / MS3 / MS4.
 *
 * - redirige vers /login si aucune session n'est disponible ;
 * - redirige vers /account/suspended pour un compte suspendu/supprimé ;
 * - redirige vers /403 si le rôle requis manque.
 *
 * La session est restaurée en amont par `restoreAuthSession()` (voir App.tsx),
 * ce qui permet de survivre à un rechargement de navigateur.
 */
export const RequireRole: React.FC<RequireRoleProps> = ({ roles, children }) => {
  const location = useLocation();
  const token = getAccessToken();
  const user = getStoredUser();

  // Le bootstrap de session tourne au niveau de l'App : si un refresh token
  // existe encore, on laisse un instant l'écran de chargement plutôt que de
  // déconnecter l'utilisateur à tort.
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

  const userRoles = user.roles || [];
  if (
    roles &&
    roles.length > 0 &&
    !roles.some((role) => userRoles.includes(role)) &&
    !userRoles.includes('ADMIN')
  ) {
    return <Navigate to="/403" replace />;
  }

  return <>{children ?? <Outlet />}</>;
};

export default RequireRole;
