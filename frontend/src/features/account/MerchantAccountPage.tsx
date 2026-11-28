import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  getCurrentUser,
  getMyShop,
  updateUserProfile,
  AuthUser,
} from '../auth/services/authService';

// Exact Figma Assets
import badgeProfil from '../../assets/figma/merchant-badge-profil.svg';
import storefrontCircle from '../../assets/figma/merchant-storefront-circle.svg';
import vectorCheck from '../../assets/figma/merchant-vector-check.svg';
import badgeVerified from '../../assets/figma/merchant-badge-verified.svg';
import iconMail from '../../assets/figma/merchant-icon-mail.svg';
import iconCall from '../../assets/figma/merchant-icon-call.svg';
import iconPin from '../../assets/figma/merchant-icon-pin.svg';
import iconEditPencil from '../../assets/figma/merchant-icon-edit-pencil.svg';
import badgeCommerce from '../../assets/figma/merchant-badge-commerce.svg';
import badgePreferences from '../../assets/figma/merchant-badge-preferences.svg';
import badgeSecurite from '../../assets/figma/merchant-badge-securite.svg';
import iconCheckCircle from '../../assets/figma/merchant-icon-check-circle.svg';
import iconLock from '../../assets/figma/merchant-icon-lock.svg';
import iconMailSec from '../../assets/figma/merchant-icon-mail-sec.svg';
import badgeAide from '../../assets/figma/merchant-badge-aide.svg';
import supportIllustration from '../../assets/figma/merchant-support-help.png';
import iconeBell from '../../assets/icons/figma/icone-bell.svg';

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

export const MerchantAccountPage: React.FC = () => {
  const navigate = useNavigate();

  // État du profil commerçant
  const [profile, setProfile] = useState({
    shopName: 'Maison Gourmande',
    fullName: 'Maison Gourmande',
    email: 'maison.gourmande@forsa.dz',
    phone: '+213 555 12 34 56',
    address: '12 Rue des Fleurs, Boumerdès',
    city: 'Boumerdès, Algérie',
    activityType: 'Boulangerie – Pâtisserie',
    openingHours: '8h00 – 20h00',
    isVerified: true,
  });

  // Toggles de préférences
  const [emailNotifs, setEmailNotifs] = useState(true);
  const [reminderAlerts, setReminderAlerts] = useState(true);

  // Initialisation avec les données réelles du backend
  useEffect(() => {
    let mounted = true;

    async function loadData() {
      try {
        const user: AuthUser = await getCurrentUser();
        const shop = await getMyShop();

        if (mounted && user) {
          setProfile((prev) => ({
            ...prev,
            fullName: user.fullName || prev.fullName,
            email: user.email || prev.email,
            phone: user.phoneE164 || prev.phone,
            shopName: shop?.name || user.shop?.name || prev.shopName,
            activityType: shop?.category || user.shop?.category || prev.activityType,
            address: shop?.address || user.shop?.address || prev.address,
            openingHours: formatHours(shop?.openingHours) || prev.openingHours,
            isVerified: (shop?.verificationStatus || user.shop?.verificationStatus) !== 'REJECTED',
          }));

          if (user.preferences) {
            setEmailNotifs(user.preferences.pushEnabled !== false);
            setReminderAlerts(user.preferences.telegramNotifications !== false);
          }
        }
      } catch {
        // Fallback démo Figma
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
      className="max-w-[1148px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:1015"
      data-name="Desktop · MS1 — Mon compte commerçant"
    >
      {/* En-tête Figma (1:1037) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:1037">
        <div data-node-id="1:1038">
          <p className="text-[11px] text-[#0b2c25] uppercase tracking-wider mb-1 font-normal" data-node-id="1:1039">
            Mon espace / Mon compte
          </p>
          <h1 className="font-semibold text-[44px] lg:text-[48px] text-[#0b2c25] leading-tight" data-node-id="1:1040">
            Mon compte
          </h1>
          <p className="text-[18px] lg:text-[20px] text-[#0b2c25]/80 mt-1 font-normal" data-node-id="1:1041">
            Gérez vos informations et vos préférences
          </p>
        </div>

        <div className="flex items-center gap-[14px] pt-4" data-node-id="1:1042">
          <button
            type="button"
            onClick={() => navigate('/merchant/account/preferences')}
            className="size-7 flex items-center justify-center cursor-pointer hover:opacity-80 transition-opacity"
            aria-label="Préférences & notifications"
            data-node-id="1:1043"
          >
            <img src={iconeBell} alt="" className="size-7" />
          </button>
          <div
            className="size-12 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center text-[#17664e] font-semibold text-[15px] shadow-xs"
            data-node-id="1:1044"
          >
            MG
          </div>
        </div>
      </header>

      {/* Grille des Cartes (2 colonnes Figma : ~633px et ~491px) */}
      <div className="flex flex-col xl:flex-row gap-7 items-start w-full">
        {/* Colonne Gauche (~633px Figma) */}
        <div className="w-full xl:flex-[1.28] xl:max-w-[633px] min-w-0 flex flex-col gap-6">
          {/* CARTE 1 : Informations du profil (1:1047) */}
          <section
            className="bg-white border-[#dbf0dd] border-[1.5px] rounded-[24px] p-7 shadow-xs relative transition-all duration-200 hover:shadow-md hover:border-[#bce2c0]"
            data-node-id="1:1047"
          >
            {/* Header de la carte : Logo profil + Titre (AUCUN bouton Modifier en haut) */}
            <div className="flex items-center gap-3.5 mb-6">
              <img src={badgeProfil} alt="" className="size-10 transition-transform duration-200 hover:scale-105" data-node-id="1:1049" />
              <h2 className="font-semibold text-[20px] text-[#0b2c25]" data-node-id="1:1048">
                Informations du profil
              </h2>
            </div>

            {/* Corps de la carte */}
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-4 lg:gap-5 pt-0.5">
              {/* Logo circulaire Figma avec micro-interaction */}
              <div className="size-[100px] sm:size-[115px] lg:size-[125px] shrink-0 transition-transform duration-300 hover:scale-[1.03]" data-node-id="1:1051">
                <img
                  src={storefrontCircle}
                  alt="Avatar Commerce"
                  className="size-full object-contain filter drop-shadow-2xs"
                />
              </div>

              {/* Bloc d'informations à droite */}
              <div className="flex-1 min-w-0 w-full pt-0.5">
                {/* Ligne 1 : Nom du commerce + Coche verte + Bouton Modifier */}
                <div className="flex items-center justify-between gap-3 mb-2">
                  <div className="flex items-center gap-1.5 shrink-0">
                    <h3 className="font-semibold text-[16px] sm:text-[18px] text-[#0b2c25] whitespace-nowrap" data-node-id="1:1054">
                      {profile.shopName}
                    </h3>
                    <img src={vectorCheck} alt="Vérifié" className="size-4 shrink-0 transition-transform duration-200 hover:scale-110" data-node-id="1:1055" />
                  </div>

                  {/* Bouton Modifier interactif */}
                  <button
                    type="button"
                    onClick={() => navigate('/merchant/account/edit-profile')}
                    className="h-7 px-2.5 rounded-full border border-[#0b2c25] bg-white text-[11px] font-medium text-[#0b2c25] flex items-center gap-1 hover:bg-[#0b2c25] hover:text-white cursor-pointer transition-all duration-150 active:scale-95 shadow-2xs shrink-0 group/btn"
                    data-node-id="1:1070"
                  >
                    <span>Modifier</span>
                    <img src={iconEditPencil} alt="" className="size-2.5 group-hover/btn:brightness-0 group-hover/btn:invert transition-all" data-node-id="1:1072" />
                  </button>
                </div>

                {/* Ligne 2 : Pastille Commerçant vérifié */}
                <div className="mb-4">
                  <div
                    className="inline-flex items-center gap-1.5 bg-[#eef7ec] text-[#17664e] border border-[#dbf0dd] rounded-full px-3 py-1 text-xs font-medium shadow-2xs"
                    data-node-id="1:1056"
                  >
                    <img src={badgeVerified} alt="" className="size-[13px] shrink-0" data-node-id="1:1057" />
                    <span data-node-id="1:1059">Commerçant vérifié</span>
                  </div>
                </div>

                {/* Lignes Coordonnées cliquables : Email, Tel, Ville */}
                <div className="flex flex-col gap-2.5 text-[13.5px] text-[#0b2c25]/85" data-node-id="1:1060">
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
            className="bg-white border-[#dbf0dd] border-[1.5px] rounded-[24px] p-7 shadow-xs relative transition-all duration-200 hover:shadow-md hover:border-[#bce2c0]"
            data-node-id="1:1073"
          >
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3.5">
                <img src={badgeCommerce} alt="" className="size-10 transition-transform duration-200 hover:scale-105" data-node-id="1:1075" />
                <h2 className="font-semibold text-[20px] text-[#0b2c25]" data-node-id="1:1074">
                  Informations du commerce
                </h2>
              </div>

              <button
                type="button"
                onClick={() => navigate('/merchant/shop/edit')}
                className="h-8 px-3.5 rounded-full border border-[#0b2c25] bg-white text-xs font-medium text-[#0b2c25] flex items-center gap-1.5 hover:bg-[#0b2c25] hover:text-white cursor-pointer transition-all duration-150 active:scale-95 shadow-2xs group/btn"
                data-node-id="1:1077"
              >
                <span>Modifier</span>
                <img src={iconEditPencil} alt="" className="size-3 group-hover/btn:brightness-0 group-hover/btn:invert transition-all" data-node-id="1:1079" />
              </button>
            </div>

            <div className="flex flex-col gap-3.5 pt-1 text-[#0b2c25]" data-node-id="1:1080">
              <div className="flex items-center text-[15px]" data-node-id="1:1081">
                <span className="font-medium w-48 text-[#0b2c25]" data-node-id="1:1082">Nom du commerce :</span>
                <span className="text-[#0b2c25] font-semibold" data-node-id="1:1083">{profile.shopName}</span>
              </div>
              <div className="flex items-center text-[15px]" data-node-id="1:1084">
                <span className="font-medium w-48 text-[#0b2c25]" data-node-id="1:1085">Type d’activité :</span>
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#eef7ec] text-[#17664e] text-[13px] font-medium" data-node-id="1:1086">{profile.activityType}</span>
              </div>
              <div className="flex items-center text-[15px]" data-node-id="1:1087">
                <span className="font-medium w-48 text-[#0b2c25]" data-node-id="1:1088">Adresse :</span>
                <span className="text-[#0b2c25]/85 font-normal" data-node-id="1:1089">{profile.address}</span>
              </div>
              <div className="flex items-center text-[15px]" data-node-id="1:1090">
                <span className="font-medium w-48 text-[#0b2c25]" data-node-id="1:1091">Horaire :</span>
                <span className="inline-flex items-center gap-2 text-[#0b2c25]/90 font-medium" data-node-id="1:1092">
                  <span className="size-2 rounded-full bg-[#17664e] animate-pulse" />
                  <span>{profile.openingHours}</span>
                </span>
              </div>
            </div>
          </section>

          {/* CARTE 3 : Préférences & Notifications (1:1093) */}
          <section
            className="bg-white border-[#dbf0dd] border-[1.5px] rounded-[24px] p-7 shadow-xs relative transition-all duration-200 hover:shadow-md hover:border-[#bce2c0]"
            data-node-id="1:1093"
          >
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3.5">
                <img src={badgePreferences} alt="" className="size-10 transition-transform duration-200 hover:scale-105" data-node-id="1:1095" />
                <h2 className="font-semibold text-[20px] text-[#0b2c25]" data-node-id="1:1094">
                  Préférences &amp; Notifications
                </h2>
              </div>

              <button
                type="button"
                onClick={() => navigate('/merchant/account/preferences')}
                className="h-8 px-3.5 rounded-full border border-[#0b2c25] bg-white text-xs font-medium text-[#0b2c25] flex items-center gap-1.5 hover:bg-[#0b2c25] hover:text-white cursor-pointer transition-all duration-150 active:scale-95 shadow-2xs group/btn"
                data-node-id="1:1097"
              >
                <span>Modifier</span>
                <img src={iconEditPencil} alt="" className="size-3 group-hover/btn:brightness-0 group-hover/btn:invert transition-all" data-node-id="1:1099" />
              </button>
            </div>

            <div className="flex flex-col gap-4 pt-1">
              {/* Ligne Notifications Email */}
              <div className="flex items-center justify-between py-1 hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 transition-colors" data-node-id="1:1100">
                <div data-node-id="1:1101">
                  <p className="font-medium text-[15px] text-[#0b2c25]" data-node-id="1:1102">
                    Recevoir des notifications par e-mail
                  </p>
                  <p className="text-[13px] text-[#0b2c25]/70 font-normal mt-0.5" data-node-id="1:1103">
                    Restez informé de vos réservations et nouveaux avis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleEmailNotifs}
                  className={`w-12 h-6.5 rounded-full transition-all duration-200 relative cursor-pointer p-0.5 ${
                    emailNotifs ? 'bg-[#17664e] shadow-[0_0_10px_rgba(23,102,78,0.25)]' : 'bg-stone-300'
                  }`}
                  data-node-id="1:1104"
                  aria-label="Toggle notifications email"
                >
                  <div
                    className={`size-5.5 rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      emailNotifs ? 'translate-x-5.5' : 'translate-x-0'
                    }`}
                    data-node-id="1:1105"
                  />
                </button>
              </div>

              {/* Ligne Alertes Rappel */}
              <div className="flex items-center justify-between py-1 hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 transition-colors" data-node-id="1:1106">
                <div data-node-id="1:1107">
                  <p className="font-medium text-[15px] text-[#0b2c25]" data-node-id="1:1108">
                    Recevoir des alertes de rappel
                  </p>
                  <p className="text-[13px] text-[#0b2c25]/70 font-normal mt-0.5" data-node-id="1:1109">
                    Rappel sur les dates de retrait de vos réservations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleReminderAlerts}
                  className={`w-12 h-6.5 rounded-full transition-all duration-200 relative cursor-pointer p-0.5 ${
                    reminderAlerts ? 'bg-[#17664e] shadow-[0_0_10px_rgba(23,102,78,0.25)]' : 'bg-stone-300'
                  }`}
                  data-node-id="1:1110"
                  aria-label="Toggle alertes rappel"
                >
                  <div
                    className={`size-5.5 rounded-full bg-white shadow-xs transition-transform duration-200 ${
                      reminderAlerts ? 'translate-x-5.5' : 'translate-x-0'
                    }`}
                    data-node-id="1:1111"
                  />
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Colonne Droite (~491px Figma) */}
        <div className="w-full xl:flex-1 xl:max-w-[491px] min-w-0 flex flex-col gap-6">
          {/* CARTE 4 : Sécurité (1:1113) */}
          <section
            className="bg-white border-[#dbf0dd] border-[1.5px] rounded-[24px] p-7 shadow-xs relative transition-all duration-200 hover:shadow-md hover:border-[#bce2c0]"
            data-node-id="1:1113"
          >
            <div className="flex items-center gap-3.5 mb-6">
              <img src={badgeSecurite} alt="" className="size-10 transition-transform duration-200 hover:scale-105" data-node-id="1:1115" />
              <h2 className="font-semibold text-[20px] text-[#0b2c25]" data-node-id="1:1114">
                Sécurité
              </h2>
            </div>

            <div className="flex flex-col gap-5">
              {/* Row Mot de passe (1:1118) */}
              <div className="flex items-center justify-between hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 py-1 transition-colors" data-node-id="1:1118">
                <div className="flex items-start gap-3" data-node-id="1:1119">
                  <img src={iconLock} alt="" className="w-3.5 h-4 mt-0.5 shrink-0" data-node-id="1:1120" />
                  <div data-node-id="1:1121">
                    <p className="font-semibold text-[15px] text-[#0b2c25]" data-node-id="1:1122">
                      Mot de passe
                    </p>
                    <p className="text-[12px] text-[#0b2c25]/70 font-normal whitespace-nowrap mt-0.5" data-node-id="1:1123">
                      Dernière modification : il y a 3 mois
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/merchant/account/password')}
                  className="h-8 px-3.5 rounded-full border border-[#0b2c25] bg-white text-xs font-medium text-[#0b2c25] flex items-center gap-1.5 hover:bg-[#0b2c25] hover:text-white cursor-pointer transition-all duration-150 active:scale-95 shadow-2xs shrink-0 group/btn"
                  data-node-id="1:1124"
                >
                  <span>Modifier</span>
                  <img src={iconEditPencil} alt="" className="size-3 group-hover/btn:brightness-0 group-hover/btn:invert transition-all" data-node-id="1:1126" />
                </button>
              </div>

              {/* Row Adresse e-mail (1:1127) */}
              <div className="flex items-center justify-between hover:bg-[#fffaf0]/60 rounded-xl px-2 -mx-2 py-1 transition-colors" data-node-id="1:1127">
                <div className="flex items-start gap-3" data-node-id="1:1128">
                  <img src={iconMailSec} alt="" className="w-4 h-3.5 mt-0.5 shrink-0" data-node-id="1:1129" />
                  <div data-node-id="1:1130">
                    <p className="font-semibold text-[15px] text-[#0b2c25]" data-node-id="1:1131">
                      Adresse e-mail
                    </p>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <p className="text-[12px] text-[#17664e] font-semibold" data-node-id="1:1132">
                        Vérifiée
                      </p>
                      <img src={iconCheckCircle} alt="" className="size-3.5" data-node-id="1:1117" />
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => navigate('/merchant/account/change-email')}
                  className="h-8 px-3.5 rounded-full border border-[#0b2c25] bg-white text-xs font-medium text-[#0b2c25] flex items-center gap-1.5 hover:bg-[#0b2c25] hover:text-white cursor-pointer transition-all duration-150 active:scale-95 shadow-2xs shrink-0 group/btn"
                  data-node-id="1:1133"
                >
                  <span>Modifier</span>
                  <img src={iconEditPencil} alt="" className="size-3 group-hover/btn:brightness-0 group-hover/btn:invert transition-all" data-node-id="1:1135" />
                </button>
              </div>
            </div>
          </section>

          {/* CARTE 5 : Besoin d'aide ? (1:1136) */}
          <section
            className="bg-gradient-to-br from-[#eef7ec] via-[#f3faf1] to-[#e4f4e2] border-[#dbf0dd] border-[1.5px] rounded-[24px] p-6 sm:p-7 shadow-xs relative overflow-hidden min-h-[200px] transition-all duration-200 hover:shadow-md hover:border-[#bce2c0]"
            data-node-id="1:1136"
          >
            <div className="relative z-10 max-w-[55%]">
              <div className="flex items-center gap-3 mb-2">
                <img src={badgeAide} alt="" className="size-9 transition-transform duration-200 hover:scale-105" data-node-id="1:1138" />
                <h2 className="font-semibold text-[18px] sm:text-[20px] text-[#0b2c25] whitespace-nowrap" data-node-id="1:1137">
                  Besoin d’aide ?
                </h2>
              </div>

              <p className="text-[13px] text-[#0b2c25]/80 mb-4 font-normal leading-relaxed" data-node-id="1:1139">
                Notre équipe est là pour vous aider.
              </p>

              <button
                type="button"
                onClick={handleSupport}
                className="bg-[#0b2c25] hover:bg-[#165a48] text-white rounded-xl px-4 py-2 text-[13px] font-semibold inline-flex items-center gap-1.5 hover:gap-2.5 transition-all cursor-pointer shadow-xs active:scale-95 whitespace-nowrap group/support"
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
                className="h-36 sm:h-38 w-auto object-contain filter drop-shadow-xs"
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
