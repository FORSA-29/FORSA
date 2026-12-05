import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { decodeJwtPayload, getStoredToken } from '../services/adminAuth';

type TrustRole = 'CUSTOMER' | 'MERCHANT' | 'ADMIN';

interface RequireRoleProps {
  allowedRoles: TrustRole[];
  children: React.ReactNode;
}

function hasAllowedRole(
  payload: { role?: string; roles?: string[] },
  allowedRoles: TrustRole[]
): boolean {
  const roles = new Set(
    [payload.role, ...(payload.roles ?? [])]
      .filter((role): role is string => typeof role === 'string')
      .map((role) => role.toUpperCase())
  );

  return allowedRoles.some((role) => roles.has(role));
}

export const RequireRole: React.FC<RequireRoleProps> = ({
  allowedRoles,
  children,
}) => {
  const location = useLocation();
  const token = getStoredToken();
  const payload = token ? decodeJwtPayload(token) : null;

  if (!payload || typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) {
    const redirect = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={`/login?redirect=${encodeURIComponent(redirect)}`}
        replace
      />
    );
  }

  if (!hasAllowedRole(payload, allowedRoles)) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};

export default RequireRole;
