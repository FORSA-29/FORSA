import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { getAdminSession } from '../services/adminAuth';
import type { AdminSession } from '../services/adminAuth';

interface RequireAdminProps {
  children: React.ReactNode;
}

export const RequireAdmin: React.FC<RequireAdminProps> = ({ children }) => {
  const [session, setSession] = useState<AdminSession | null>(() =>
    getAdminSession()
  );

  useEffect(() => {
    if (!session || typeof session.payload.exp !== 'number') return;
    const msUntilExpiry = session.payload.exp * 1000 - Date.now();
    const timeout = window.setTimeout(
      () => setSession(getAdminSession()),
      Math.max(msUntilExpiry + 500, 0)
    );
    return () => window.clearTimeout(timeout);
  }, [session]);

  if (!session) {
    return <Navigate to="/admin/login" replace />;
  }

  return <>{children}</>;
};

export default RequireAdmin;
