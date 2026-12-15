import React, { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import {
  fetchCurrentUser,
  getSession,
  getStoredUser,
  getUserShopStatus,
  restoreSession,
} from '../services/adminAuth';
import type { AuthSession, AuthUser } from '../services/adminAuth';

type TrustRole = 'CUSTOMER' | 'MERCHANT' | 'ADMIN';

interface RequireRoleProps {
  allowedRoles: TrustRole[];
  requiredShopStatus?: string;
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
  requiredShopStatus,
  children,
}) => {
  const location = useLocation();
  const [session, setSession] = useState<AuthSession | null>(() => getSession());
  const [storedUser, setStoredUser] = useState<AuthUser | null>(() =>
    getStoredUser()
  );
  const [checking, setChecking] = useState<boolean>(() => {
    const current = getSession();
    if (!current) return true;
    return Boolean(requiredShopStatus) && hasAllowedRole(current.payload, allowedRoles);
  });

  useEffect(() => {
    if (!checking) return;

    let cancelled = false;

    void (async () => {
      let activeSession = getSession();
      if (!activeSession) {
        // Le refresh token est dans un cookie `HttpOnly` : illisible ici, on
        // tente systématiquement la restauration (un anonyme reçoit un 401).
        await restoreSession();
        activeSession = getSession();
      }

      if (activeSession && requiredShopStatus) {
        await fetchCurrentUser();
      }

      if (cancelled) return;
      // Read the live in-memory session so a concurrent logout or login
      // cannot be overwritten by a stale restoration result.
      setSession(getSession());
      setStoredUser(getStoredUser());
      setChecking(false);
    })();

    return () => {
      cancelled = true;
    };
  }, [checking, requiredShopStatus]);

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
      setStoredUser(getStoredUser());
      if (current) {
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

  if (requiredShopStatus) {
    const shopStatus = getUserShopStatus(storedUser, session.payload);
    if (shopStatus !== requiredShopStatus.toUpperCase()) {
      return <Navigate to="/merchant/dashboard" replace />;
    }
  }

  return <>{children}</>;
};

export default RequireRole;
