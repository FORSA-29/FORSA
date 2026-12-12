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
      className="w-full min-h-screen bg-[#fffaf0] font-poppins text-[#0B2C25] pb-[28px] pt-[30px] px-4 sm:px-[40px] select-none"
      data-node-id="1:1876"
      data-name="Desktop · Mode — Passer en mode commerçant"
    >
      <div className="max-w-[1122px] mx-auto flex flex-col gap-[28px]">
        {/* ── EN-TÊTE FIGMA (1:1899) ── */}
        <div className="flex flex-col sm:flex-row items-start justify-between gap-[20px] w-full" data-node-id="1:1899" data-name="En-tête">
          <div className="flex flex-col gap-[4px] items-start" data-node-id="1:1900">
            <BackButton
              label={isMerchantSpace ? 'Retour à mon compte' : 'Retour aux paramètres'}
              to={isMerchantSpace ? '/merchant/account' : '/settings'}
              className="mb-3"
            />
            <h1 className="font-semibold text-[36px] sm:text-[48px] text-[#0b2c25] leading-tight" data-node-id="1:1902">
              Mode d’utilisation
            </h1>
            <p className="font-normal text-[16px] sm:text-[20px] text-[rgba(11,44,37,0.8)]" data-node-id="1:1903">
              Choisissez l’espace que vous souhaitez utiliser
            </p>
          </div>

          <div className="flex items-center gap-[14px] shrink-0 self-start sm:self-center" data-node-id="1:1904">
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
        <div className="flex flex-col md:flex-row gap-[28px] items-stretch w-full" data-node-id="1:1908" data-name="Options">
          {/* OPTION 1 : MODE CLIENT (1:1909) */}
          <div
            className={`flex-1 rounded-[24px] p-[28px] flex flex-col justify-between gap-[16px] transition-all shadow-xs ${
              !isCurrentlyMerchant
                ? 'bg-[#eef7ec] border-2 border-[#17664e]'
                : 'bg-white border-[1.5px] border-[#dbf0dd]'
            }`}
            data-node-id="1:1909"
            data-name="Option — client"
          >
            <div className="flex flex-col gap-[16px]">
              <div className="flex items-center justify-between w-full" data-node-id="1:1910">
                <div className={`p-[12px] rounded-full border border-[#e8ebdf] flex items-center justify-center shrink-0 ${!isCurrentlyMerchant ? 'bg-white' : 'bg-[#eef7ec]'}`} data-node-id="1:1911">
                  <img src={figmaUserIcon} alt="" className="size-[24px]" />
                </div>
                {!isCurrentlyMerchant && (
                  <div className="bg-[#17664e] px-[12px] py-[5px] rounded-full shrink-0" data-node-id="1:1913">
                    <p className="font-medium text-[12px] text-white whitespace-nowrap" data-node-id="1:1914">
                      Mode actuel
                    </p>
                  </div>
                )}
              </div>

              <h2 className="font-medium text-[20px] text-[#0b2c25]" data-node-id="1:1915">
                Mode client
              </h2>

              <p className="font-normal text-[14px] leading-[22px] text-[rgba(11,44,37,0.7)]" data-node-id="1:1916">
                Trouvez des invendus près de vous, réservez en ligne et retirez en magasin.
              </p>
            </div>

            <div className="pt-2">
              {!isCurrentlyMerchant ? (
                <div className="flex items-center gap-[8px] w-full" data-node-id="1:1917">
                  <img src={figmaCheckIcon} alt="" className="size-[18px] shrink-0" />
                  <p className="font-medium text-[13px] text-[#17664e] whitespace-nowrap" data-node-id="1:1919">
                    Vous utilisez actuellement cet espace
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => handleRequestSwitch('CUSTOMER')}
                  className="bg-[#0b2c25] hover:bg-[#17664e] transition-colors text-white font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] w-fit cursor-pointer shadow-xs"
                >
                  <img src={figmaSwapIcon} alt="" className="size-[18px]" />
                  <span>Revenir en mode client</span>
                </button>
              )}
            </div>
          </div>

          {/* OPTION 2 : MODE COMMERÇANT (1:1920) */}
          <div
            className={`flex-1 rounded-[24px] p-[28px] flex flex-col justify-between gap-[16px] transition-all shadow-xs ${
              isCurrentlyMerchant
                ? 'bg-[#eef7ec] border-2 border-[#17664e]'
                : 'bg-white border-[1.5px] border-[#dbf0dd]'
            }`}
            data-node-id="1:1920"
            data-name="Option — commerçant"
          >
            <div className="flex flex-col gap-[16px]">
              <div className="flex items-center justify-between w-full" data-node-id="1:1921">
                <div className={`p-[12px] rounded-full border border-[#e8ebdf] flex items-center justify-center shrink-0 ${isCurrentlyMerchant ? 'bg-white' : 'bg-[#eef7ec]'}`} data-node-id="1:1922">
                  <img src={figmaBuildingIcon} alt="" className="size-[24px]" />
                </div>
                {isCurrentlyMerchant && (
                  <div className="bg-[#17664e] px-[12px] py-[5px] rounded-full shrink-0">
                    <p className="font-medium text-[12px] text-white whitespace-nowrap">
                      Mode actuel
                    </p>
                  </div>
                )}
              </div>

              <h2 className="font-medium text-[20px] text-[#0b2c25]" data-node-id="1:1924">
                Mode commerçant
              </h2>

              <p className="font-normal text-[14px] leading-[22px] text-[rgba(11,44,37,0.7)]" data-node-id="1:1925">
                Publiez vos invendus, suivez vos réservations et consultez vos avis.
              </p>
            </div>

            <div className="pt-2">
              {isCurrentlyMerchant ? (
                <div className="flex items-center gap-[8px] w-full">
                  <img src={figmaCheckIcon} alt="" className="size-[18px] shrink-0" />
                  <p className="font-medium text-[13px] text-[#17664e] whitespace-nowrap">
                    Vous utilisez actuellement cet espace
                  </p>
                </div>
              ) : hasPendingOrRejectedShop ? (
                <button
                  type="button"
                  onClick={() => navigate('/merchant/status')}
                  className="bg-[#fef9c3] hover:bg-[#fef08a] border border-[#fde047] text-[#854d0e] px-[18px] py-[12px] rounded-[14px] text-[13px] font-medium flex items-center gap-2 cursor-pointer transition-colors"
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
                  className="bg-[#0b2c25] hover:bg-[#17664e] transition-colors text-white font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] w-fit cursor-pointer shadow-xs"
                  data-node-id="1:1926"
                >
                  <img src={figmaSwapIcon} alt="" className="size-[18px]" data-node-id="1:1927" />
                  <span data-node-id="1:1928">Passer en mode commerçant</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* ── BANNIÈRE INFO FIGMA (1:1929) ── */}
        <div
          className="bg-[#eef7ec] border border-[#e8ebdf] rounded-[16px] p-[18px] flex items-center gap-[14px] w-full shadow-xs"
          data-node-id="1:1929"
          data-name="Bannière — info"
        >
          <img src={figmaInfoIcon} alt="" className="size-[22px] shrink-0" data-node-id="1:1930" />
          <p className="font-semibold text-[15px] text-[#17664e]" data-node-id="1:1932">
            Vos informations de profil et votre historique sont conservés quand vous changez de mode.
          </p>
        </div>
      </div>

      {/* ── MODALE DE CONFIRMATION FIGMA (1:1991 / 1:2069) ── */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/50 transition-opacity animate-fade-in"
            onClick={() => !switching && setShowConfirmModal(false)}
            data-node-id="1:1990"
          />

          <div
            className="relative bg-white rounded-[24px] p-[32px] w-full max-w-[560px] shadow-[0px_12px_20px_rgba(0,0,0,0.18)] flex flex-col gap-[18px] z-10 animate-scale-up"
            data-node-id="1:1991"
            data-name="Modale"
          >
            {/* En-tête modale */}
            <div className="flex items-start justify-between w-full" data-node-id="1:1992">
              <div className="size-[56px] rounded-full bg-[#eef7ec] flex items-center justify-center p-[14px] shrink-0" data-node-id="1:1993">
                <img src={figmaModalSwitchIcon} alt="" className="size-[28px]" />
              </div>

              <button
                type="button"
                onClick={() => !switching && setShowConfirmModal(false)}
                className="size-[38px] rounded-full border border-[#e8ebdf] hover:bg-stone-100 flex items-center justify-center transition cursor-pointer"
                data-node-id="1:1995"
                title="Fermer"
              >
                <img src={figmaModalCloseIcon} alt="" className="size-[16px]" />
              </button>
            </div>

            {/* Titre & Description */}
            <h3 className="font-semibold text-[24px] text-[#0b2c25]" data-node-id="1:1997">
              {targetRole === 'MERCHANT' ? 'Passer en mode commerçant ?' : 'Revenir en mode client ?'}
            </h3>

            <p className="font-normal text-[15px] leading-[24px] text-[rgba(11,44,37,0.7)]" data-node-id="1:1998">
              {targetRole === 'MERCHANT'
                ? 'Vous accéderez à votre tableau de bord commerçant : offres, réservations et avis. Vous pourrez revenir en mode client à tout moment.'
                : 'Vous accéderez à votre espace client : recherche d’offres, réservations et commerces favoris. Vous pourrez repasser en mode commerçant à tout moment.'}
            </p>

            {/* Actions */}
            <div className="flex items-center justify-end gap-[12px] w-full pt-2" data-node-id="1:1999">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                disabled={switching}
                className="border border-[#0b2c25] hover:bg-[#ebeee1] text-[#0b2c25] font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] transition cursor-pointer"
                data-node-id="1:2000"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={handleConfirmSwitch}
                disabled={switching}
                className="bg-[#0b2c25] hover:bg-[#17664e] text-white font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] transition cursor-pointer shadow-xs disabled:opacity-50"
                data-node-id="1:2002"
              >
                <img src={figmaSwapIcon} alt="" className="size-[18px]" />
                <span>
                  {switching
                    ? 'Basculement...'
                    : targetRole === 'MERCHANT'
                    ? 'Passer en mode commerçant'
                    : 'Revenir en mode client'}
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
