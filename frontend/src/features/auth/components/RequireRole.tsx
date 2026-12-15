import React, { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';

import {
  getAccessToken,
  getEffectiveRole,
  getStoredRefreshToken,
  getStoredUser,
  setStoredUser,
  switchUserMode,
} from '../services/authService';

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

// Bascule « switch-mode » partagée entre montages du garde (StrictMode,
// double rendu) : un seul POST à la fois, le token frais est stocké par
// `switchUserMode` lui-même.
let merchantSwitchInFlight: Promise<void> | null = null;

function ensureMerchantModeSwitch(): Promise<void> {
  if (!merchantSwitchInFlight) {
    merchantSwitchInFlight = switchUserMode('MERCHANT')
      .then((data) => {
        localStorage.setItem('forsa_active_mode', 'merchant');
        if (data?.user) {
          setStoredUser(data.user);
        }
      })
      .finally(() => {
        merchantSwitchInFlight = null;
      });
  }
  return merchantSwitchInFlight;
}

/**
 * Garde de route partagée MS1 / MS2 / MS3 / MS4 / MS5.
 *
 * - redirige vers /login si aucune session n'est disponible ;
 * - redirige vers /account/suspended pour un compte suspendu/supprimé ;
 * - redirige vers /403 si le rôle requis manque ;
 * - redirige vers /merchant/status si `requireApprovedShop` est actif et que
 *   la boutique n'est pas `APPROVED`.
 * - ENTRÉE DANS L'ESPACE MARCHAND : MS2/MS3/MS4 exigent un token dont le
 *   rôle effectif est MERCHANT (claim `role`, aligné sur le mode actif MS1).
 *   Or l'utilisateur peut arriver ici avec un token « client » (lien
 *   « Espace Commerçant », retour arrière, autre appareil…) alors que son
 *   compte possède bien le rôle MERCHANT : les pages marchandes partaient
 *   avec `role=CUSTOMER` et MS4 répondait
 *   « Role 'CUSTOMER' cannot access this resource. » (403). Le garde bascule
 *   donc automatiquement la session en mode commerçant (`switch-mode`)
 *   avant de laisser monter les enfants ; si la bascule est refusée
 *   (boutique non approuvée), redirection vers /merchant/status.
 *
 * Un e-mail non vérifié ne bloque jamais l'accès (voir commentaire inline) :
 * la vérification e-mail n'est exigée qu'à l'inscription et via le profil.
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
  const [, setMerchantTick] = useState(0);
  const [merchantSwitchFailed, setMerchantSwitchFailed] = useState(false);

  const requiredRoles = roles ?? allowedRoles;
  const userRoles = (user?.roles || []).map((r) => r.toUpperCase());
  const wantsMerchantArea = (requiredRoles ?? []).some(
    (role) => role.toUpperCase() === 'MERCHANT'
  );
  const effectiveRole = getEffectiveRole();
  const needsMerchantMode =
    wantsMerchantArea &&
    !userRoles.includes('ADMIN') &&
    effectiveRole !== null &&
    effectiveRole !== 'MERCHANT' &&
    effectiveRole !== 'ADMIN';

  useEffect(() => {
    if (!needsMerchantMode || merchantSwitchFailed) return;
    let cancelled = false;
    void ensureMerchantModeSwitch()
      .then(() => {
        if (!cancelled) setMerchantTick((tick) => tick + 1);
      })
      .catch(() => {
        if (!cancelled) setMerchantSwitchFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [needsMerchantMode, merchantSwitchFailed]);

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

  // E-mail non vérifié (`pendingEmail` ou `emailVerified === false`) :
  // ne JAMAIS bloquer/rediriger au login. Connexion téléphone/Telegram =
  // numéro déjà vérifié par OTP, donc pas de vérification e-mail exigée ici.
  // La vérification se fait à la création de compte (RegisterPage), via
  // Google (revendication `email_verified` vérifiée côté backend), ou
  // sereinement depuis le profil (bannière « Vérifiez votre adresse e-mail »).
  // Cf. ProfilePage : les anciens comptes sans e-mail vérifié y sont invités
  // à l'ajouter/confirmer, sans être piégés sur /verify-email.

  if (
    requiredRoles &&
    requiredRoles.length > 0 &&
    !requiredRoles.some((role) => userRoles.includes(role.toUpperCase())) &&
    !userRoles.includes('ADMIN')
  ) {
    return <Navigate to="/403" replace />;
  }

  // Espace marchand avec un token encore en rôle effectif client : bascule
  // de session en mode commerçant AVANT de rendre les pages (sinon 403 MS4
  // « Role 'CUSTOMER' cannot access this resource. » sur les avis reçus,
  // les offres, le tableau de bord…). Échec (ex. boutique non approuvée) :
  // la page de statut explique la situation plutôt qu'un écran d'erreur.
  if (needsMerchantMode) {
    if (merchantSwitchFailed) {
      return <Navigate to="/merchant/status" replace />;
    }
    return (
      <div className="flex min-h-screen items-center justify-center text-sm text-[#0b2c25]">
        Basculement en mode commerçant…
      </div>
    );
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
