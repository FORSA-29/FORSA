import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  getAdminSession,
  restoreAdminSession,
} from '../services/adminAuth';
import type { AdminSession } from '../services/adminAuth';

interface RequireAdminProps {
  children: React.ReactNode;
}

export const RequireAdmin: React.FC<RequireAdminProps> = ({ children }) => {
  const [session, setSession] = useState<AdminSession | null>(() =>
    getAdminSession()
  );
  const [checking, setChecking] = useState<boolean>(() => !getAdminSession());

  useEffect(() => {
    if (!checking) return;

    let cancelled = false;

    void restoreAdminSession().then((restored) => {
      if (cancelled) return;
      setSession(restored);
      setChecking(false);
    });

    return () => {
      cancelled = true;
    };
  }, [checking]);

  useEffect(() => {
    if (!session || typeof session.payload.exp !== 'number') return;

    const msUntilExpiry = session.payload.exp * 1000 - Date.now();
    const timeout = window.setTimeout(() => {
      void restoreAdminSession().then(setSession);
    }, Math.max(msUntilExpiry + 500, 0));

    return () => window.clearTimeout(timeout);
  }, [session]);

  if (checking) {
    return (
      <div className="min-h-screen bg-[#FFFAF0] flex items-center justify-center px-4 text-sm text-[#0B2C25]">
        Vérification de la session administrateur…
      </div>
    );
  }

  if (!session) {
    return <Navigate to="/admin/login" replace />;
  }

  return <>{children}</>;
};

export default RequireAdmin;
