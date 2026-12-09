import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  getSession,
  getStoredRefreshToken,
  restoreSession,
} from '../services/adminAuth';
import type { AuthSession } from '../services/adminAuth';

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
  const [session, setSession] = useState<AuthSession | null>(() => getSession());
  const [checking, setChecking] = useState<boolean>(
    () => !getSession() && Boolean(getStoredRefreshToken())
  );

  useEffect(() => {
    if (!checking) return;

    let cancelled = false;

    void restoreSession().then(() => {
      if (cancelled) return;
      // Read the live in-memory session so a concurrent logout or login
      // cannot be overwritten by a stale restoration result.
      setSession(getSession());
      setChecking(false);
    });

    return () => {
      cancelled = true;
    };
  }, [checking]);

  useEffect(() => {
    if (!session || typeof session.payload.exp !== 'number') return;

    let cancelled = false;
    const msUntilExpiry = session.payload.exp * 1000 - Date.now();
    const timeout = window.setTimeout(() => {
      void restoreSession().then(() => {
        if (cancelled) return;
        setSession(getSession());
      });
    }, Math.max(msUntilExpiry + 500, 0));

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [session]);

  useEffect(() => {
    const syncSession = () => {
      const current = getSession();
      setSession(current);
      if (current || !getStoredRefreshToken()) {
        setChecking(false);
      }
    };

    window.addEventListener('forsa_user_updated', syncSession);
    return () => {
      window.removeEventListener('forsa_user_updated', syncSession);
    };
  }, []);

  if (checking) {
    return (
      <div className="min-h-screen bg-[#FFFAF0] flex items-center justify-center px-4 text-sm text-[#0B2C25]">
        Vérification de la session…
      </div>
    );
  }

  if (!session) {
    const redirect = `${location.pathname}${location.search}`;
    return (
      <Navigate
        to={`/login?redirect=${encodeURIComponent(redirect)}`}
        replace
      />
    );
  }

  if (!hasAllowedRole(session.payload, allowedRoles)) {
    return <Navigate to="/" replace />;
  }

  return <>{children}</>;
};

export default RequireRole;
