import React, { useState, useEffect } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import {
  getCurrentUser,
  getStoredUser,
  updateUserProfile,
  AuthUser,
} from '../auth/services/authService';

// Exact Figma Assets
import storefrontCircle from '../../assets/figma/merchant-storefront-circle.svg';
import vectorCheck from '../../assets/figma/merchant-vector-check.svg';
import badgeVerified from '../../assets/figma/merchant-badge-verified.svg';
import iconMail from '../../assets/figma/merchant-icon-mail.svg';
import iconCall from '../../assets/figma/merchant-icon-call.svg';
import iconPin from '../../assets/figma/merchant-icon-pin.svg';
import iconCheckCircle from '../../assets/figma/merchant-icon-check-circle.svg';
import supportIllustration from '../../assets/figma/merchant-support-help.png';
import {
  figmaHeaderBell,
  figmaUnreadIndicator,
  figmaEditBtn,
  figmaUserCircle,
  figmaCardBell,
  figmaSecurityCheck,
  figmaSecurityLock,
  figmaSecurityMail,
  figmaHeadsetHelp,
} from '../profile/figmaAssets';
import iconBuilding from '../../assets/icons/figma/boutique-building.svg';

function formatHours(hours: any): string {
  if (!hours) return '8h00 – 20h00';
  if (typeof hours === 'string') return hours;
  if (typeof hours === 'object') {
    if (typeof hours.open === 'string' && typeof hours.close === 'string') {
      return `${hours.open} – ${hours.close}`;
    }
    for (const day of ['monday', 'tuesday', 'saturday', 'sunday', 'wednesday', 'thursday']) {
      if (hours[day] && hours[day].open && hours[day].close) {
        return `${hours[day].open} – ${hours[day].close}`;
      }
    }
  }
  return '8h00 – 20h00';
}

function getInitials(label: string): string {
  const parts = (label || 'FORSA').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'FR').toUpperCase();
}

function buildProfileState(user: AuthUser | null) {
  const shop: any = user?.shop || null;
  const shopAddr = shop?.address || '';
  const vStatus = shop?.verificationStatus;
  return {
    fullName: user?.fullName || '',
    email: user?.email || '',
    phone: user?.phoneE164 || shop?.phone || '',
    shopName: shop?.name || user?.fullName || 'Mon commerce',
    activityType: shop?.category || 'Commerce partenaire',
    address: shopAddr || 'Adresse non renseignée',
    city: shopAddr || user?.preferences?.preferredLocation || 'Algérie',
    openingHours: formatHours(shop?.openingHours),
    avatarUrl: user?.avatarUrl || '',
    isVerified: vStatus === 'APPROVED',
    emailVerified: Boolean((user as any)?.emailVerified ?? (user as any)?.emailVerifiedAt),
  };
}

export const MerchantAccountPage: React.FC = () => {
  const navigate = useNavigate();

  // État du profil commerçant initialisé immédiatement depuis le cache local (0 ms)
  const [profile, setProfile] = useState(() => buildProfileState(getStoredUser()));

  // Toggles de préférences
  const [emailNotifs, setEmailNotifs] = useState(
    () => getStoredUser()?.preferences?.pushEnabled !== false
  );
  const [reminderAlerts, setReminderAlerts] = useState(
    () => getStoredUser()?.preferences?.telegramNotifications !== false
  );

  // Rafraîchissement en arrière-plan via un seul appel /api/users/me (qui inclut user.shop)
  useEffect(() => {
    let mounted = true;

    async function loadData() {
      try {
        const user: AuthUser = await getCurrentUser();
        if (mounted && user) {
          setProfile(buildProfileState(user));
          if (user.preferences) {
            setEmailNotifs(user.preferences.pushEnabled !== false);
            setReminderAlerts(user.preferences.telegramNotifications !== false);
          }
        }
      } catch {
        // Ignorer si hors-ligne
      }
    }

    loadData();
    return () => {
      mounted = false;
    };
  }, []);

  const handleToggleEmailNotifs = async () => {
    const nextVal = !emailNotifs;
    setEmailNotifs(nextVal);
    try {
      await updateUserProfile({ pushEnabled: nextVal });
    } catch {
      // Optimistic
    }
  };

  const handleToggleReminderAlerts = async () => {
    const nextVal = !reminderAlerts;
    setReminderAlerts(nextVal);
    try {
      await updateUserProfile({ telegramNotifications: nextVal });
    } catch {
      // Optimistic
    }
  };

  const handleSupport = () => {
    window.location.href = 'mailto:support@forsa.dz?subject=FORSA%20-%20Assistance%20Commer%C3%A7ant';
  };

  return (
    <div
      className="mx-auto max-w-[1120px] pb-4 font-poppins text-[#0B2C25] sm:pb-16"
      data-node-id="1:1015"
      data-name="Desktop · MS1 — Mon compte commerçant"
    >
      {/* En-tête Figma (1:1037) */}
      <header className="mb-3 flex items-start justify-between sm:mb-8" data-node-id="1:1037">
        <div data-node-id="1:1038">
          <div className="mb-3 hidden md:block">
            <BackButton label="Retour" />
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate(-1)}
              aria-label="Retour"
              className="flex size-9 shrink-0 items-center justify-center rounded-full border border-[#0b2c25]/20 bg-white text-[#0b2c25] shadow-xs transition active:scale-95 md:hidden"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
            </button>
            <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:1040">
              Mon compte
            </h1>
          </div>
          <p className="mt-1 text-[11px] font-normal leading-snug text-[#0b2c25]/80 sm:text-[18px] lg:text-[20px]" data-node-id="1:1041">
            Gérez vos informations et vos préférences
          </p>
        </div>

        <div className="flex items-center gap-2 pt-4 shrink-0 sm:gap-[14px]" data-node-id="1:1042">
          <button
            type="button"
            onClick={() => navigate('/merchant/mode')}
            className="flex h-8 cursor-pointer items-center gap-[6px] whitespace-nowrap rounded-[10px] border border-[#78847f] bg-transparent px-2.5 text-[10.5px] font-semibold text-[#0b2c25] transition hover:bg-white sm:h-[42px] sm:gap-[8px] sm:rounded-[12px] sm:px-[16px] sm:text-[13px]"
          >
            <span>Changer de mode</span>
          </button>
          <div className="hidden items-center gap-[14px] md:flex">
          <button
            type="button"
            onClick={() => navigate('/merchant/notifications')}
            className="relative size-[42px] rounded-full flex items-center justify-center cursor-pointer hover:bg-white/60 transition"
            aria-label="Notifications"
            title="Notifications"
            data-node-id="1:1043"
          >
            <img src={figmaHeaderBell} alt="" className="size-[22px] shrink-0" />
            <img
              src={figmaUnreadIndicator}
              alt=""
              className="absolute top-[8px] left-[27px] size-[7px]"
            />
          </button>
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            aria-label="Mon compte"
            title="Mon compte"
            className="flex size-[48px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-[#0B2C25] border border-black/5 text-white font-bold text-sm shadow-xs transition hover:opacity-90"
            data-node-id="1:1044"
          >
            {profile.avatarUrl ? (
              <img src={profile.avatarUrl} alt="" className="size-full object-cover" />
            ) : (
              getInitials(profile.shopName || profile.fullName)
            )}
          </button>
          </div>
        </div>
      </header>

      {/* Grille des Cartes (2 colonnes Figma fluides sans débordement droite) */}
      <div className="flex w-full flex-col items-start gap-3 xl:flex-row sm:gap-6">
        {/* Colonne Gauche */}
        <div className="flex w-full min-w-0 flex-col gap-3 sm:gap-6 xl:flex-1">
          {/* CARTE 1 : Informations du profil (1:1047) */}
          <section
            className="relative rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-xs transition-all duration-200 hover:border-[#bce2c0] hover:shadow-md sm:rounded-[24px] sm:p-7"
            data-node-id="1:1047"
          >
            {/* Header de la carte : Logo profil + Titre (AUCUN bouton Modifier en haut) */}
            <div className="flex items-center gap-2 sm:gap-3.5 mb-3 sm:mb-6">
              <div className="size-8 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center shrink-0" data-node-id="1:1049">
                <img src={figmaUserCircle} alt="" className="size-5" />
              </div>
              <h2 className="font-semibold text-[14px] text-[#0b2c25] sm:text-[20px]" data-node-id="1:1048">
                Informations du profil
              </h2>
            </div>

            {/* Corps de la carte */}
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 lg:gap-5 pt-0.5">
              {/* Logo circulaire Figma avec micro-interaction */}
              <div className="size-16 sm:size-[115px] lg:size-[125px] shrink-0 transition-transform duration-300 hover:scale-[1.03] rounded-full overflow-hidden" data-node-id="1:1051">
                <img
                  src={profile.avatarUrl || storefrontCircle}
                  alt="Avatar Commerce"
                  className={profile.avatarUrl ? 'size-full object-cover' : 'size-full object-contain filter drop-shadow-2xs'}
                />
              </div>

              {/* Bloc d'informations à droite */}
              <div className="flex-1 min-w-0 w-full pt-0.5">
                {/* Ligne 1 : Nom du commerce + Coche verte + Bouton Modifier */}
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <h3 className="whitespace-nowrap text-[13px] font-semibold text-[#0b2c25] sm:text-[18px]" data-node-id="1:1054">
                      {profile.shopName || 'Mon commerce'}
                    </h3>
                    {profile.isVerified && (
                      <img src={vectorCheck} alt="Vérifié" className="size-4 shrink-0 transition-transform duration-200 hover:scale-110" data-node-id="1:1055" />
                    )}
                  </div>

                  {/* Bouton Modifier style client */}
                  <button
                    type="button"
                    onClick={() => navigate('/merchant/account/edit-profile')}
                    className="h-7 px-2.5 rounded-[8px] sm:h-8 sm:px-3.5 sm:rounded-[10px] border border-[#78847f] bg-white text-[10.5px] font-semibold text-[#0b2c25] sm:text-xs flex items-center gap-1.5 hover:bg-[#eef7ec] hover:border-[#17664e] cursor-pointer transition-all duration-150 shadow-2xs shrink-0"
                    data-node-id="1:1070"
                  >
                    <img src={figmaEditBtn} alt="" className="size-3.5" data-node-id="1:1072" />
                    <span>Modifier</span>
                  </button>
                </div>

                {/* Ligne 2 : Pastille Commerçant vérifié */}
                <div className="mb-4">
                  <div
                    className="inline-flex items-center gap-1 rounded-full border border-[#dbf0dd] bg-[#eef7ec] px-2 py-0.5 text-[10px] font-medium text-[#17664e] shadow-2xs sm:gap-1.5 sm:px-3 sm:py-1 sm:text-xs"
                    data-node-id="1:1056"
                  >
                    <img src={badgeVerified} alt="" className="size-[13px] shrink-0" data-node-id="1:1057" />
                    <span data-node-id="1:1059">
                      {profile.isVerified ? 'Commerçant vérifié' : 'En attente de validation'}
                    </span>
                  </div>
                </div>

                {/* Lignes Coordonnées cliquables : Email, Tel, Ville */}
                <div className="flex flex-col gap-1.5 text-[11px] text-[#0b2c25]/85 sm:gap-2.5 sm:text-[13.5px]" data-node-id="1:1060">
                  <a
                    href={`mailto:${profile.email}`}
                    className="flex items-center gap-2.5 hover:text-[#17664e] transition-colors group/item"
                    data-node-id="1:1061"
                  >
                    <img src={iconMail} alt="" className="w-4 h-3 shrink-0 group-hover/item:scale-110 transition-transform" data-node-id="1:1062" />
                    <span className="group-hover/item:underline" data-node-id="1:1063">{profile.email}</span>
                  </a>
                  <a
                    href={`tel:${profile.phone}`}
                    className="flex items-center gap-2.5 hover:text-[#17664e] transition-colors group/item"
                    data-node-id="1:1064"
                  >
                    <img src={iconCall} alt="" className="w-3.5 h-4 shrink-0 group-hover/item:scale-110 transition-transform" data-node-id="1:1065" />
                    <span className="group-hover/item:underline" data-node-id="1:1066">{profile.phone}</span>
                  </a>
                  <div className="flex items-center gap-2.5" data-node-id="1:1067">
                    <img src={iconPin} alt="" className="w-3.5 h-4 shrink-0" data-node-id="1:1068" />
                    <span data-node-id="1:1069">{profile.city}</span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* CARTE 2 : Informations du commerce (1:1073) */}
          <section
            className="relative rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-xs transition-all duration-200 hover:border-[#bce2c0] hover:shadow-md sm:rounded-[24px] sm:p-7"
            data-node-id="1:1073"
          >
            <div className="flex items-center justify-between mb-3 sm:mb-5">
              <div className="flex items-center gap-2 sm:gap-3.5">
                <div className="size-8 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center shrink-0" data-node-id="1:1075">
                  <img src={iconBuilding} alt="" className="size-5" />
                </div>
                <h2 className="font-semibold text-[14px] text-[#0b2c25] sm:text-[20px]" data-node-id="1:1074">
                  Informations du commerce
                </h2>
              </div>

              <button
                type="button"
                onClick={() => navigate('/merchant/shop/edit')}
                className="h-7 px-2.5 rounded-[8px] sm:h-8 sm:px-3.5 sm:rounded-[10px] border border-[#78847f] bg-white text-[10.5px] font-semibold text-[#0b2c25] sm:text-xs flex items-center gap-1.5 hover:bg-[#eef7ec] hover:border-[#17664e] cursor-pointer transition-all duration-150 shadow-2xs"
                data-node-id="1:1077"
              >
                <img src={figmaEditBtn} alt="" className="size-3.5" data-node-id="1:1079" />
                <span>Modifier</span>
              </button>
            </div>

            <div className="flex flex-col gap-2 sm:gap-3.5 pt-1 text-[#0b2c25]" data-node-id="1:1080">
              <div className="flex items-center justify-between gap-3 text-[12px] sm:text-[15px]" data-node-id="1:1081">
                <span className="w-auto shrink-0 font-medium text-[#0b2c25] sm:w-48" data-node-id="1:1082">Nom du commerce :</span>
                <span className="truncate text-right font-semibold text-[#0b2c25]" data-node-id="1:1083">{profile.shopName}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[12px] sm:text-[15px]" data-node-id="1:1084">
                <span className="w-auto shrink-0 font-medium text-[#0b2c25] sm:w-48" data-node-id="1:1085">Type d’activité :</span>
                <span className="inline-flex shrink-0 items-center rounded-full bg-[#eef7ec] px-2 py-0.5 text-[10.5px] font-medium text-[#17664e] sm:px-2.5 sm:text-[13px]" data-node-id="1:1086">{profile.activityType}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[12px] sm:text-[15px]" data-node-id="1:1087">
                <span className="w-auto shrink-0 font-medium text-[#0b2c25] sm:w-48" data-node-id="1:1088">Adresse :</span>
                <span className="truncate text-right font-normal text-[#0b2c25]/85" data-node-id="1:1089">{profile.address}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[12px] sm:text-[15px]" data-node-id="1:1090">
                <span className="w-auto shrink-0 font-medium text-[#0b2c25] sm:w-48" data-node-id="1:1091">Horaire :</span>
                <span className="inline-flex shrink-0 items-center gap-1.5 font-medium text-[#0b2c25]/90 sm:gap-2" data-node-id="1:1092">
                  <span className="size-2 rounded-full bg-[#17664e] animate-pulse" />
                  <span>{profile.openingHours}</span>
                </span>
              </div>
            </div>
          </section>

          {/* CARTE 3 : Préférences & Notifications (1:1093) */}
          <section
            className="relative rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-xs transition-all duration-200 hover:border-[#bce2c0] hover:shadow-md sm:rounded-[24px] sm:p-7"
            data-node-id="1:1093"
          >
            <div className="flex items-center justify-between mb-3 sm:mb-5">
              <div className="flex items-center gap-2 sm:gap-3.5">
                <div className="size-8 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center shrink-0" data-node-id="1:1095">
                  <img src={figmaCardBell} alt="" className="size-5" />
                </div>
                <h2 className="font-semibold text-[14px] text-[#0b2c25] sm:text-[20px]" data-node-id="1:1094">
                  Préférences &amp; Notifications
                </h2>
              </div>

              <button
                type="button"
                onClick={() => navigate('/merchant/account/preferences')}
                className="h-7 px-2.5 rounded-[8px] sm:h-8 sm:px-3.5 sm:rounded-[10px] border border-[#78847f] bg-white text-[10.5px] font-semibold text-[#0b2c25] sm:text-xs flex items-center gap-1.5 hover:bg-[#eef7ec] hover:border-[#17664e] cursor-pointer transition-all duration-150 shadow-2xs"
                data-node-id="1:1097"
              >
                <img src={figmaEditBtn} alt="" className="size-3.5" data-node-id="1:1099" />
                <span>Modifier</span>
              </button>
            </div>

            <div className="flex flex-col gap-2.5 pt-1 sm:gap-4">
              {/* Ligne Notifications Email */}
              <div className="flex items-center justify-between py-1 hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 transition-colors" data-node-id="1:1100">
                <div data-node-id="1:1101">
                  <p className="font-medium text-[12px] text-[#0b2c25] sm:text-[15px]" data-node-id="1:1102">
                    Recevoir des notifications par e-mail
                  </p>
                  <p className="text-[10.5px] text-[#0b2c25]/70 font-normal mt-0.5 sm:text-[13px]" data-node-id="1:1103">
                    Restez informé de vos réservations et nouveaux avis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleEmailNotifs}
                  className={`relative h-[22px] w-10 rounded-full transition-all duration-200 cursor-pointer p-0.5 sm:h-[26px] sm:w-12 ${
                    emailNotifs ? 'bg-[#17664e] shadow-[0_0_10px_rgba(23,102,78,0.25)]' : 'bg-stone-300'
                  }`}
                  data-node-id="1:1104"
                  aria-label="Toggle notifications email"
                >
                  <div
                    className={`size-[18px] rounded-full bg-white shadow-xs transition-transform duration-200 sm:size-[22px] ${
                      emailNotifs ? 'translate-x-[18px] sm:translate-x-5.5' : 'translate-x-0'
                    }`}
                    data-node-id="1:1105"
                  />
                </button>
              </div>

              {/* Ligne Alertes Rappel */}
              <div className="flex items-center justify-between py-1 hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 transition-colors" data-node-id="1:1106">
                <div data-node-id="1:1107">
                  <p className="font-medium text-[12px] text-[#0b2c25] sm:text-[15px]" data-node-id="1:1108">
                    Recevoir des alertes de rappel
                  </p>
                  <p className="text-[10.5px] text-[#0b2c25]/70 font-normal mt-0.5 sm:text-[13px]" data-node-id="1:1109">
                    Rappel sur les dates de retrait de vos réservations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleReminderAlerts}
                  className={`relative h-[22px] w-10 rounded-full transition-all duration-200 cursor-pointer p-0.5 sm:h-[26px] sm:w-12 ${
                    reminderAlerts ? 'bg-[#17664e] shadow-[0_0_10px_rgba(23,102,78,0.25)]' : 'bg-stone-300'
                  }`}
                  data-node-id="1:1110"
                  aria-label="Toggle alertes rappel"
                >
                  <div
                    className={`size-[18px] rounded-full bg-white shadow-xs transition-transform duration-200 sm:size-[22px] ${
                      reminderAlerts ? 'translate-x-[18px] sm:translate-x-5.5' : 'translate-x-0'
                    }`}
                    data-node-id="1:1111"
                  />
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Colonne Droite */}
        <div className="flex w-full min-w-0 shrink-0 flex-col gap-3 sm:gap-6 xl:w-[390px] 2xl:w-[440px]">
          {/* CARTE 4 : Sécurité (1:1113) */}
          <section
            className="relative rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-xs transition-all duration-200 hover:border-[#bce2c0] hover:shadow-md sm:rounded-[24px] sm:p-7"
            data-node-id="1:1113"
          >
            <div className="flex items-center gap-2 sm:gap-3.5 mb-3 sm:mb-6">
              <div className="size-8 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center shrink-0" data-node-id="1:1115">
                <img src={figmaSecurityCheck} alt="" className="size-5" />
              </div>
              <h2 className="font-semibold text-[14px] text-[#0b2c25] sm:text-[20px]" data-node-id="1:1114">
                Sécurité
              </h2>
            </div>

            <div className="flex flex-col gap-2.5 sm:gap-5">
              {/* Row Mot de passe (1:1118) */}
              <div className="flex items-center justify-between hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 py-1 transition-colors" data-node-id="1:1118">
                <div className="flex items-start gap-3" data-node-id="1:1119">
                  <img src={figmaSecurityLock} alt="" className="mt-0.5 size-[18px] shrink-0" data-node-id="1:1120" />
                  <div data-node-id="1:1121">
                    <p className="font-semibold text-[12px] text-[#0b2c25] sm:text-[15px]" data-node-id="1:1122">
                      Mot de passe
                    </p>
                    <p className="mt-0.5 whitespace-nowrap text-[10.5px] font-normal text-[#0b2c25]/70 sm:text-[12px]" data-node-id="1:1123">
                      Mettre à jour votre mot de passe
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/merchant/account/password')}
                  className="h-7 px-2.5 rounded-[8px] sm:h-8 sm:px-3.5 sm:rounded-[10px] border border-[#78847f] bg-white text-[10.5px] font-semibold text-[#0b2c25] sm:text-xs flex items-center gap-1.5 hover:bg-[#eef7ec] hover:border-[#17664e] cursor-pointer transition-all duration-150 shadow-2xs shrink-0"
                  data-node-id="1:1124"
                >
                  <img src={figmaEditBtn} alt="" className="size-3.5" data-node-id="1:1126" />
                  <span>Modifier</span>
                </button>
              </div>

              {/* Row Adresse e-mail (1:1127) */}
              <div className="flex items-center justify-between hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 py-1 transition-colors" data-node-id="1:1127">
                <div className="flex items-start gap-3" data-node-id="1:1128">
                  <img src={figmaSecurityMail} alt="" className="mt-0.5 size-[18px] shrink-0" data-node-id="1:1129" />
                  <div data-node-id="1:1130">
                    <p className="font-semibold text-[12px] text-[#0b2c25] sm:text-[15px]" data-node-id="1:1131">
                      Adresse e-mail
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <p className="text-[10.5px] font-semibold text-[#17664e] sm:text-[12px]" data-node-id="1:1132">
                        {profile.emailVerified ? 'Vérifiée' : 'Non vérifiée'}
                      </p>
                      {profile.emailVerified && (
                        <img src={iconCheckCircle} alt="" className="size-3.5" data-node-id="1:1117" />
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/merchant/account/change-email')}
                  className="h-7 px-2.5 rounded-[8px] sm:h-8 sm:px-3.5 sm:rounded-[10px] border border-[#78847f] bg-white text-[10.5px] font-semibold text-[#0b2c25] sm:text-xs flex items-center gap-1.5 hover:bg-[#eef7ec] hover:border-[#17664e] cursor-pointer transition-all duration-150 shadow-2xs shrink-0"
                  data-node-id="1:1133"
                >
                  <img src={figmaEditBtn} alt="" className="size-3.5" data-node-id="1:1135" />
                  <span>Modifier</span>
                </button>
              </div>
            </div>
          </section>

          {/* CARTE 5 : Besoin d'aide ? (1:1136) */}
          <section
            className="relative min-h-[140px] overflow-hidden rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-gradient-to-br from-[#eef7ec] via-[#f3faf1] to-[#e4f4e2] p-4 shadow-xs transition-all duration-200 hover:border-[#bce2c0] hover:shadow-md sm:min-h-[200px] sm:rounded-[24px] sm:p-7"
            data-node-id="1:1136"
          >
            <div className="relative z-10 max-w-[55%]">
              <div className="flex items-center gap-3 mb-2">
                <div className="size-9 rounded-full bg-white border border-[#dbf0dd] flex items-center justify-center shrink-0" data-node-id="1:1138">
                  <img src={figmaHeadsetHelp} alt="" className="size-5" />
                </div>
                <h2 className="whitespace-nowrap text-[14px] font-semibold text-[#0b2c25] sm:text-[20px]" data-node-id="1:1137">
                  Besoin d’aide ?
                </h2>
              </div>

              <p className="mb-3 text-[11px] font-normal leading-snug text-[#0b2c25]/80 sm:mb-4 sm:text-[13px]" data-node-id="1:1139">
                Notre équipe est là pour vous aider.
              </p>

              <button
                type="button"
                onClick={handleSupport}
                className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0b2c25] px-3 py-1.5 text-[11px] font-semibold text-white shadow-xs transition-all hover:gap-2.5 hover:bg-[#165a48] active:scale-95 sm:rounded-xl sm:px-4 sm:py-2 sm:text-[13px]"
                data-node-id="1:1140"
              >
                <span data-node-id="1:1141">Contacter le support →</span>
              </button>
            </div>

            {/* Illustration Figma 146x134px */}
            <div className="absolute right-0 bottom-0 pointer-events-none select-none transition-transform duration-300 hover:scale-105" data-node-id="1:1142">
              <img
                src={supportIllustration}
                alt="Assistance FORSA"
                className="h-24 w-auto object-contain filter drop-shadow-xs sm:h-38"
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
