// frontend/src/features/settings/ModeSwitchPage.tsx
import React, { useState, useEffect } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import {
  getCurrentUser,
  switchUserMode,
  AuthUser,
} from '../auth/services/authService';
import { useUserProfile } from '../profile/useUserProfile';

// Official Figma SVGs (from 1:1876, 1:1933, 1:2069)
import figmaBell from '../../assets/figma/9c2f9949-a296-44e8-9697-25437fc8d013.svg';
import figmaUserIcon from '../../assets/figma/87780feb-713b-4dcc-bd85-afade5bac15c.svg';
import figmaCheckIcon from '../../assets/figma/37420908-5c2a-4b22-ae0d-0a30c57a492f.svg';
import figmaBuildingIcon from '../../assets/figma/76ce1147-d180-4ca7-a97f-6ddb3693f2b9.svg';
import figmaSwapIcon from '../../assets/figma/98f8775f-b10b-456e-8a8f-acc34b68e3c4.svg';
import figmaInfoIcon from '../../assets/figma/ba72f795-e986-49f5-be19-64a0ae9da1bc.svg';
import figmaModalSwitchIcon from '../../assets/figma/6a155065-c0dd-4f46-87b7-3b8a2a652728.svg';
import figmaModalCloseIcon from '../../assets/figma/0a3b1c18-9835-460d-bfdd-74511b4832d2.svg';

export const ModeSwitchPage: React.FC = () => {
  const navigate = useNavigate();
  const isMerchantSpace =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/merchant');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [targetRole, setTargetRole] = useState<'CUSTOMER' | 'MERCHANT' | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    async function loadUser() {
      try {
        const u = await getCurrentUser();
        if (mounted) {
          setUser(u);
          if (u?.activeMode) {
            const next = localStorage.getItem('forsa_active_mode') || u.activeMode;
            setActiveMode(next);
          }
        }
      } catch {
        const cached = localStorage.getItem('forsa_user');
        if (cached && mounted) {
          try {
            setUser(JSON.parse(cached));
          } catch {}
        }
      }
    }
    loadUser();
    return () => {
      mounted = false;
    };
  }, []);

  const roles = user?.roles || [];
  // Détermination précise du mode actif : basé sur localStorage ou activeMode (par défaut 'customer' dans l'espace client)
  const [activeMode, setActiveMode] = useState<string>(() => {
    return localStorage.getItem('forsa_active_mode') || 'customer';
  });
  const isCurrentlyMerchant = activeMode === 'merchant';
  const shopStatus =
    user?.shop?.verificationStatus ||
    (user as any)?.shop?.status ||
    (user as any)?.shopStatus ||
    null;
  const isShopApproved = shopStatus === 'APPROVED';
  const hasPendingOrRejectedShop =
    Boolean(user?.shop) && !isShopApproved;

  const shared = useUserProfile();
  const displayName = user?.fullName || shared.displayName;
  const initials = shared.initials;
  const userAvatar = shared.userAvatar;

  const handleRequestSwitch = (role: 'CUSTOMER' | 'MERCHANT') => {
    setError(null);
    if (role === 'MERCHANT') {
      if (hasPendingOrRejectedShop || (roles.includes('MERCHANT') && !isShopApproved)) {
        navigate('/merchant/status');
        return;
      }
      if (!isShopApproved && !roles.includes('MERCHANT')) {
        navigate('/register/merchant/shop');
        return;
      }
    }
    setTargetRole(role);
    setShowConfirmModal(true);
  };

  const handleConfirmSwitch = async () => {
    if (!targetRole) return;
    setSwitching(true);
    setError(null);
    try {
      await switchUserMode(targetRole);
      const newMode = targetRole === 'MERCHANT' ? 'merchant' : 'customer';
      setActiveMode(newMode);
      localStorage.setItem('forsa_active_mode', newMode);

      if (user) {
        const updatedUser: AuthUser = {
          ...user,
          activeMode: newMode,
        };
        setUser(updatedUser);
        localStorage.setItem('forsa_user', JSON.stringify(updatedUser));
      }

      setShowConfirmModal(false);

      if (targetRole === 'MERCHANT') {
        navigate('/merchant/dashboard');
      } else {
        navigate('/');
      }
    } catch (err: any) {
      setError(err.message || 'Impossible de basculer de mode actuellement.');
      setShowConfirmModal(false);
    } finally {
      setSwitching(false);
    }
  };

  return (
    <div
      className="w-full min-h-screen bg-[#fffaf0] font-poppins text-[#0B2C25] pb-[28px] select-none"
      data-node-id="1:1876"
      data-name="Desktop · Mode — Passer en mode commerçant"
    >
      <div className="max-w-[1120px] mx-auto flex flex-col gap-4 sm:gap-[28px]">
        {/* ── EN-TÊTE FIGMA (1:1899) ── */}
        <div className="flex flex-col sm:flex-row items-start justify-between gap-[20px] w-full" data-node-id="1:1899" data-name="En-tête">
          <div className="flex flex-col gap-[4px] items-start" data-node-id="1:1900">
            <div className="mb-3 hidden md:block">
              <BackButton
                label={isMerchantSpace ? 'Retour à mon compte' : 'Retour aux paramètres'}
                to={isMerchantSpace ? '/merchant/account' : '/settings'}
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => navigate(isMerchantSpace ? '/merchant/account' : '/settings')}
                aria-label={isMerchantSpace ? 'Retour à mon compte' : 'Retour aux paramètres'}
                className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#0b2c25]/20 bg-white text-[#0b2c25] shadow-xs transition active:scale-95 md:hidden"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M19 12H5M12 19l-7-7 7-7" />
                </svg>
              </button>
              <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:1902">
                Mode d’utilisation
              </h1>
            </div>
            <p className="font-normal text-[14px] sm:text-[20px] text-[rgba(11,44,37,0.8)]" data-node-id="1:1903">
              Choisissez l’espace que vous souhaitez utiliser
            </p>
          </div>

          <div className="hidden items-center gap-[14px] shrink-0 self-start sm:self-center md:flex" data-node-id="1:1904">
            {/* Cloche notification (1:1905) */}
            <div
              onClick={() => navigate(isMerchantSpace ? '/merchant/notifications' : '/notifications')}
              className="size-[28px] flex items-center justify-center cursor-pointer hover:opacity-80 transition"
              data-node-id="1:1905"
              title="Notifications"
              role="button"
              aria-label="Notifications"
            >
              <img src={figmaBell} alt="" className="size-full" />
            </div>

            {/* Avatar utilisateur Figma (1:1906) */}
            <div
              onClick={() => navigate(isMerchantSpace ? '/merchant/account' : '/profile')}
              className="size-[48px] rounded-full bg-[#0b2c25] text-white border border-[#dbf0dd] flex items-center justify-center overflow-hidden shrink-0 cursor-pointer hover:opacity-90 transition font-semibold text-[15px]"
              data-node-id="1:1906"
              title="Mon profil"
              role="button"
              aria-label="Mon profil"
            >
              {userAvatar ? (
                <img src={userAvatar} alt={displayName} className="size-full object-cover" />
              ) : (
                <span>{initials}</span>
              )}
            </div>
          </div>
        </div>

        {/* Message d'erreur éventuel */}
        {error && (
          <div className="bg-[#fdecea] border border-[#f2b8b3] text-[#b3261e] p-4 rounded-[16px] text-sm font-medium">
            {error}
          </div>
        )}

        {/* ── OPTIONS DE MODE FIGMA (1:1908) ── */}
        <div className="grid grid-cols-2 items-stretch gap-3 w-full md:flex md:gap-[28px]" data-node-id="1:1908" data-name="Options">
          {/* OPTION 1 : MODE CLIENT (1:1909) */}
          <div
            className={`flex flex-col justify-between gap-2 rounded-[16px] p-2.5 transition-all shadow-xs sm:gap-[16px] md:flex-1 md:rounded-[24px] md:p-[28px] ${
              !isCurrentlyMerchant
                ? 'bg-[#eef7ec] border-2 border-[#17664e]'
                : 'bg-white border-[1.5px] border-[#dbf0dd]'
            }`}
            data-node-id="1:1909"
            data-name="Option — client"
          >
            <div className="flex flex-col gap-2.5 sm:gap-[16px]">
              <div className="flex items-center justify-between w-full" data-node-id="1:1910">
                <div className={`p-1.5 rounded-full border border-[#e8ebdf] flex items-center justify-center shrink-0 sm:p-[12px] ${!isCurrentlyMerchant ? 'bg-white' : 'bg-[#eef7ec]'}`} data-node-id="1:1911">
                  <img src={figmaUserIcon} alt="" className="size-4 md:size-[24px]" />
                </div>
                {!isCurrentlyMerchant && (
                  <div className="bg-[#17664e] px-1.5 py-[2px] rounded-full shrink-0 md:px-[12px] md:py-[5px]" data-node-id="1:1913">
                    <p className="font-medium text-[8.5px] text-white whitespace-nowrap md:text-[12px]" data-node-id="1:1914">
                      Mode actuel
                    </p>
                  </div>
                )}
              </div>

              <h2 className="font-medium text-[13px] leading-tight text-[#0b2c25] md:text-[20px]" data-node-id="1:1915">
                Mode client
              </h2>

              <p className="font-normal text-[10.5px] leading-[15px] text-[rgba(11,44,37,0.7)] md:text-[14px] md:leading-[22px]" data-node-id="1:1916">
                Trouvez des invendus près de vous, réservez en ligne et retirez en magasin.
              </p>
            </div>

            <div className="pt-2">
              {!isCurrentlyMerchant ? (
                <div className="flex items-center gap-[8px] w-full" data-node-id="1:1917">
                  <img src={figmaCheckIcon} alt="" className="size-4 shrink-0 md:size-[18px]" />
                  <p className="font-medium text-[10px] leading-tight text-[#17664e] md:text-[13px] md:whitespace-nowrap" data-node-id="1:1919">
                    Vous utilisez actuellement cet espace
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleRequestSwitch('CUSTOMER')}
                  className="bg-[#0b2c25] hover:bg-[#17664e] transition-colors text-white font-medium text-[10.5px] leading-tight px-2 py-2 rounded-[12px] flex items-center justify-center gap-1 w-full cursor-pointer shadow-xs md:w-fit md:gap-[10px] md:px-[26px] md:py-[14px] md:text-[15px]"
                >
                  <img src={figmaSwapIcon} alt="" className="size-[14px] md:size-[18px]" />
                  <span>Revenir en mode client</span>
                </button>
              )}
            </div>
          </div>

          {/* OPTION 2 : MODE COMMERÇANT (1:1920) */}
          <div
            className={`flex flex-col justify-between gap-2 rounded-[16px] p-2.5 transition-all shadow-xs sm:gap-[16px] md:flex-1 md:rounded-[24px] md:p-[28px] ${
              isCurrentlyMerchant
                ? 'bg-[#eef7ec] border-2 border-[#17664e]'
                : 'bg-white border-[1.5px] border-[#dbf0dd]'
            }`}
            data-node-id="1:1920"
            data-name="Option — commerçant"
          >
            <div className="flex flex-col gap-2.5 sm:gap-[16px]">
              <div className="flex items-center justify-between w-full" data-node-id="1:1921">
                <div className={`p-1.5 rounded-full border border-[#e8ebdf] flex items-center justify-center shrink-0 sm:p-[12px] ${isCurrentlyMerchant ? 'bg-white' : 'bg-[#eef7ec]'}`} data-node-id="1:1922">
                  <img src={figmaBuildingIcon} alt="" className="size-4 md:size-[24px]" />
                </div>
                {isCurrentlyMerchant && (
                  <div className="bg-[#17664e] px-1.5 py-[2px] rounded-full shrink-0 md:px-[12px] md:py-[5px]">
                    <p className="font-medium text-[8.5px] text-white whitespace-nowrap md:text-[12px]">
                      Mode actuel
                    </p>
                  </div>
                )}
              </div>

              <h2 className="font-medium text-[13px] leading-tight text-[#0b2c25] md:text-[20px]" data-node-id="1:1924">
                Mode commerçant
              </h2>

              <p className="font-normal text-[10.5px] leading-[15px] text-[rgba(11,44,37,0.7)] md:text-[14px] md:leading-[22px]" data-node-id="1:1925">
                Publiez vos invendus, suivez vos réservations et consultez vos avis.
              </p>
            </div>

            <div className="pt-2">
              {isCurrentlyMerchant ? (
                <div className="flex items-center gap-[8px] w-full">
                  <img src={figmaCheckIcon} alt="" className="size-4 shrink-0 md:size-[18px]" />
                  <p className="font-medium text-[10px] leading-tight text-[#17664e] md:text-[13px] md:whitespace-nowrap">
                    Vous utilisez actuellement cet espace
                  </p>
                </div>
              ) : hasPendingOrRejectedShop ? (
                <button
                  type="button"
                  onClick={() => navigate('/merchant/status')}
                  className="bg-[#fef9c3] hover:bg-[#fef08a] border border-[#fde047] text-[#854d0e] px-3 py-2.5 rounded-[14px] text-[11px] font-medium flex items-center gap-2 cursor-pointer transition-colors md:px-[18px] md:py-[12px] md:text-[13px]"
                >
                  <span>
                    {shopStatus === 'REJECTED'
                      ? 'Dossier refusé · Voir les détails'
                      : 'Boutique en attente de validation · Voir le suivi'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => handleRequestSwitch('MERCHANT')}
                  className="bg-[#0b2c25] hover:bg-[#17664e] transition-colors text-white font-medium text-[10.5px] leading-tight px-2 py-2 rounded-[12px] flex items-center justify-center gap-1 w-full cursor-pointer shadow-xs md:w-fit md:gap-[10px] md:px-[26px] md:py-[14px] md:text-[15px]"
                  data-node-id="1:1926"
                >
                  <img src={figmaSwapIcon} alt="" className="size-[14px] md:size-[18px]" data-node-id="1:1927" />
                  <span data-node-id="1:1928">Passer en mode commerçant</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── BANNIÈRE INFO FIGMA (1:1929) ── */}
        <div
          className="bg-[#eef7ec] border border-[#e8ebdf] rounded-[16px] p-3 flex items-center gap-2.5 w-full shadow-xs sm:gap-[14px] sm:p-[18px]"
          data-node-id="1:1929"
          data-name="Bannière — info"
        >
          <img src={figmaInfoIcon} alt="" className="size-5 shrink-0 sm:size-[22px]" data-node-id="1:1930" />
          <p className="font-semibold text-[13px] text-[#17664e] sm:text-[15px]" data-node-id="1:1932">
            Vos informations de profil et votre historique sont conservés quand vous changez de mode.
          </p>
        </div>
      </div>

      {/* ── MODALE DE CONFIRMATION FIGMA (1:1991 / 1:2069) ── */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/45 transition-opacity animate-fade-in"
            onClick={() => !switching && setShowConfirmModal(false)}
            data-node-id="1:1990"
          />

          <div
            className="relative z-10 flex w-full max-w-[330px] animate-scale-up flex-col gap-3 rounded-[22px] bg-white p-4 shadow-[0px_16px_40px_rgba(11,44,37,0.25)]"
            data-node-id="1:1991"
            data-name="Modale"
          >
            {/* En-tête modale */}
            <div className="flex w-full items-start justify-between" data-node-id="1:1992">
              <div className="flex size-[38px] shrink-0 items-center justify-center rounded-full bg-[#eef7ec] p-[9px]" data-node-id="1:1993">
                <img src={figmaModalSwitchIcon} alt="" className="size-[20px]" />
              </div>

              <button
                type="button"
                onClick={() => !switching && setShowConfirmModal(false)}
                className="flex size-[28px] cursor-pointer items-center justify-center rounded-full border border-[#e8ebdf] transition hover:bg-stone-100"
                data-node-id="1:1995"
                title="Fermer"
              >
                <img src={figmaModalCloseIcon} alt="" className="size-[12px]" />
              </button>
            </div>

            {/* Titre & Description */}
            <div className="flex flex-col gap-1">
              <h3 className="text-[15px] font-semibold leading-tight text-[#0b2c25]" data-node-id="1:1997">
                {targetRole === 'MERCHANT' ? 'Passer en mode commerçant ?' : 'Revenir en mode client ?'}
              </h3>

              <p className="text-[11px] font-normal leading-snug text-[rgba(11,44,37,0.7)]" data-node-id="1:1998">
                {targetRole === 'MERCHANT'
                  ? 'Vous accéderez à votre tableau de bord commerçant : offres, réservations et avis. Vous pourrez revenir en mode client à tout moment.'
                  : 'Vous accéderez à votre espace client : recherche d’offres, réservations et commerces favoris. Vous pourrez repasser en mode commerçant à tout moment.'}
              </p>
            </div>

            {/* Actions */}
            <div className="flex w-full items-center gap-2 border-t border-stone-100 pt-3" data-node-id="1:1999">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={switching}
                className="flex h-9 flex-1 items-center justify-center rounded-lg border border-[#0b2c25]/20 px-2 text-[12px] font-medium text-[#0b2c25] transition hover:bg-[#ebeee1] cursor-pointer"
                data-node-id="1:2000"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={handleConfirmSwitch}
                disabled={switching}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0b2c25] px-2 text-[11px] font-medium text-white shadow-xs transition hover:bg-[#17664e] cursor-pointer disabled:opacity-50"
                data-node-id="1:2002"
              >
                <img src={figmaSwapIcon} alt="" className="size-[12px] shrink-0" />
                <span className="truncate">
                  {switching
                    ? 'Basculement...'
                    : targetRole === 'MERCHANT'
                    ? 'Passer en commerçant'
                    : 'Revenir en client'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ModeSwitchPage;
