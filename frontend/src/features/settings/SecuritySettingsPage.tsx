// frontend/src/features/settings/SecuritySettingsPage.tsx
import React, { useState, useEffect } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import {
  getCurrentUser,
  updateUserProfile,
  updateUserPassword,
  getActiveSessions,
  revokeUserSession,
  AuthUser,
  UserSession,
} from '../auth/services/authService';
import { formatAlgerianMobileDisplay } from '../profile/phoneUtils';
import { useUserProfile } from '../profile/useUserProfile';

// Figma Icons (exact from Figma 994:20855)
import figmaHeaderLocation from '../../assets/figma/7090d04e-8d41-40c8-b456-e05a52238850.svg';
import figmaHeaderBell from '../../assets/figma/f89c7e84-9e83-48fb-b4ac-fd06f441e9e7.svg';
import figmaUnreadIndicator from '../../assets/figma/b3aca0f1-5226-4b0d-89ed-70ecc5b0568d.svg';
import figmaShieldHeader from '../../assets/figma/77248eb1-eeba-4eec-a424-b3ffbf22693a.svg';
import figmaLockIcon from '../../assets/figma/85235bb1-a3d2-41d9-bdd2-d6be3745813f.svg';
import figmaSecurityShield from '../../assets/figma/8c8ce27c-9fc6-4174-89e1-8b8b160363f6.svg';
import figmaEnvelopeHeader from '../../assets/figma/708e1aed-0580-4bff-bb8d-1d8fcb49aa59.svg';
import figmaEmailRow from '../../assets/figma/96e8353b-1123-43b9-8a7b-d9f1bfa1d66f.svg';
import figmaCallIcon from '../../assets/figma/927abb3c-3481-4740-bee0-32c8dc6940a4.svg';
import figmaDevicesHeader from '../../assets/figma/2a4e6961-ceb3-4975-93f8-629006ab1cf3.svg';
import figmaLaptopPhone from '../../assets/figma/6057a61c-b6c4-4b0a-9b6f-0395c89f73ea.svg';
import figmaZoneSensibleHeader from '../../assets/figma/1876d889-44a6-4495-8c43-ddf42ccaa3bc.svg';
import figmaUserRemove from '../../assets/figma/02e85fba-af30-4a8e-8407-9aa41e66a518.svg';
import figmaTickVerified from '../../assets/figma/463a968a-1f45-4468-8998-a9aa9f91b46f.svg';
import figmaArrowRight from '../../assets/figma/33bfa0fe-2191-49a5-89f7-d59a83ba5a50.svg';
import figmaLogoutIcon from '../../assets/figma/d54f100c-1589-411e-be23-dc4a7b045ba0.svg';

// Modales Mot de passe & Déconnexion (Figma 994:21066, 994:21184, 994:21332, 994:21491, 994:21654)
import figmaModalCloseX from '../../assets/figma/9772985f-89cc-4f1a-b8a8-46bde42fdd05.svg';
import figmaPasswordPastille from '../../assets/figma/256652af-f895-4d31-a115-4bca87a1d4c6.svg';
import figmaInputLock from '../../assets/figma/9f9820ec-10c6-4109-937c-81ee8d3cb36a.svg';
import figmaEyeView from '../../assets/figma/38811ec5-82bf-46cc-a253-3863f6e9d247.svg';
import figmaEyeViewOff from '../../assets/figma/6055dbc6-5dd2-4e04-84d3-3c9d48db6cca.svg';
import figmaCaseVide from '../../assets/figma/658d8676-0041-4a9b-8c9a-986ad752ea6a.svg';
import figmaRuleCheck from '../../assets/figma/d130b454-02ef-4bf0-b333-3a3a452581ea.svg';
import figmaTickButton from '../../assets/figma/d8719aad-27ba-405c-93a4-21dad00ea9e6.svg';
import figmaAlertError from '../../assets/figma/421221dd-194f-4211-8695-d51932148639.svg';
import figmaSuccessPastille from '../../assets/figma/eed3d9bd-51ae-4014-b85e-4b1902d7e34b.svg';
import figmaLogoutModalPastille from '../../assets/figma/19a28585-b8ce-45d5-8026-09c9fe2b8043.svg';
import figmaLogoutModalRedBtn from '../../assets/figma/1b7306e8-16fc-4825-ae5e-b84984ecba7d.svg';

function formatDeviceName(rawDevice?: string, userAgent?: string): string {
  if (rawDevice && rawDevice !== 'Appareil Web' && rawDevice.trim().length > 0) {
    return rawDevice;
  }
  const ua = userAgent || (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  let browser = 'Navigateur Web';
  if (ua.includes('Edg/')) browser = 'Edge';
  else if (ua.includes('Chrome/')) browser = 'Chrome';
  else if (ua.includes('Firefox/')) browser = 'Firefox';
  else if (ua.includes('Safari/')) browser = 'Safari';

  let os = '';
  if (ua.includes('Windows')) os = 'Windows';
  else if (ua.includes('Macintosh') || ua.includes('Mac OS')) os = 'macOS';
  else if (ua.includes('Android')) os = 'Android';
  else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
  else if (ua.includes('Linux')) os = 'Linux';

  if (browser && os) return `${browser} sur ${os}`;
  return browser;
}

export const SecuritySettingsPage: React.FC = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessions, setSessions] = useState<UserSession[]>([]);
  const [loading, setLoading] = useState(true);

  // 2FA state
  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [twoFactorUpdating, setTwoFactorUpdating] = useState(false);

  // Password Modal (Figma 994:21184, 994:21332, 994:21491, 994:21654)
  const [showPasswordModal, setShowPasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [pwdUnlocked, setPwdUnlocked] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [currentPasswordError, setCurrentPasswordError] = useState<string | null>(null);
  const [confirmPasswordError, setConfirmPasswordError] = useState<string | null>(null);
  const [passwordSaving, setPasswordSaving] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);

  // Logout everywhere modal (Figma 994:21066)
  const [showLogoutEverywhereModal, setShowLogoutEverywhereModal] = useState(false);

  // Sessions Modal
  const [showSessionsModal, setShowSessionsModal] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const u = await getCurrentUser();
        if (mounted) {
          setUser(u);
          setTwoFactorEnabled(Boolean(u.twoFactorEnabled));
        }
      } catch {
        const cached = localStorage.getItem('forsa_user');
        if (cached && mounted) {
          try {
            const u = JSON.parse(cached);
            setUser(u);
            setTwoFactorEnabled(Boolean(u.twoFactorEnabled));
          } catch {}
        }
      }

      try {
        const rawSessions = await getActiveSessions();
        if (mounted) {
          // Déduplication stricte par appareil web : si connecté 5 fois avec le même navigateur/appareil, n'affiche qu'1 entrée
          const seenDevices = new Set<string>();
          const deduped: UserSession[] = [];
          let hasCurrent = false;

          for (const s of rawSessions) {
            const cleanDevice = formatDeviceName(s.device, s.userAgent);
            const key = cleanDevice.toLowerCase();

            if (!seenDevices.has(key)) {
              seenDevices.add(key);
              const isCurrent = !hasCurrent || Boolean(s.current);
              if (isCurrent) hasCurrent = true;
              deduped.push({
                ...s,
                device: cleanDevice,
                current: isCurrent,
              });
            }
          }

          if (deduped.length === 0) {
            deduped.push({
              id: 'current-session',
              device: formatDeviceName(undefined, navigator.userAgent),
              current: true,
              lastActiveAt: new Date().toISOString(),
            });
          }

          setSessions(deduped);
        }
      } catch {}

      if (mounted) setLoading(false);
    }

    loadData();
    return () => {
      mounted = false;
    };
  }, []);

  const handleToggle2FA = async () => {
    const nextVal = !twoFactorEnabled;
    setTwoFactorEnabled(nextVal);
    setTwoFactorUpdating(true);
    try {
      await updateUserProfile({
        twoFactorEnabled: nextVal,
      });
    } catch {
      setTwoFactorEnabled(!nextVal);
    } finally {
      setTwoFactorUpdating(false);
    }
  };

  const handleRevokeSession = async (id: string) => {
    setRevokingId(id);
    try {
      await revokeUserSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
    } catch (err) {
      console.warn('Revoke error:', err);
    } finally {
      setRevokingId(null);
    }
  };

  const handleRevokeOtherSessions = async () => {
    setRevokingAll(true);
    const otherSessions = sessions.filter((s) => !s.current && s.id);
    for (const sess of otherSessions) {
      if (sess.id) {
        await revokeUserSession(sess.id).catch(() => {});
      }
    }
    setSessions((prev) => prev.filter((s) => s.current));
    setRevokingAll(false);
    setShowSessionsModal(false);
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCurrentPasswordError(null);
    setConfirmPasswordError(null);

    if (!currentPassword.trim()) {
      setCurrentPasswordError('Veuillez saisir votre mot de passe actuel.');
      return;
    }
    if (newPassword.length < 8) {
      return;
    }
    if (newPassword !== confirmPassword) {
      setConfirmPasswordError('Les mots de passe ne correspondent pas.');
      return;
    }

    setPasswordSaving(true);
    try {
      await updateUserPassword({
        currentPassword,
        newPassword,
      });
      setShowPasswordModal(false);
      setShowSuccessModal(true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: any) {
      const msg = err.message || '';
      if (msg.toLowerCase().includes('actuel') || msg.toLowerCase().includes('current') || msg.toLowerCase().includes('incorrect')) {
        setCurrentPasswordError('Mot de passe actuel incorrect.');
      } else {
        setConfirmPasswordError(msg || 'Impossible de mettre à jour le mot de passe.');
      }
    } finally {
      setPasswordSaving(false);
    }
  };

  const shared = useUserProfile();
  const displayName = user?.fullName || shared.displayName;
  const initials = shared.initials;
  const displayEmail = user?.email || shared.displayEmail;
  const userAvatar = shared.userAvatar;
  const userPhone = (user as any)?.phone || user?.phoneE164 || shared.phone;
  const displayPhone = userPhone ? (userPhone.startsWith('+213') ? userPhone : `+213 ${formatAlgerianMobileDisplay(userPhone)}`) : '+213 663 488 312';
  const preferredLocation = shared.preferredLocation;

  const deviceCountText = `${sessions.length} appareil${sessions.length > 1 ? 's' : ''}`;

  return (
    <div
      className="w-full min-h-screen bg-[#fffaf0] font-poppins text-[#0B2C25] pb-[28px] select-none"
      data-node-id="994:20853"
      data-name="Desktop · Paramètres — Sécurité du compte"
    >
      <div className="mx-auto flex max-w-[1120px] flex-col gap-3 sm:gap-[24px]">
        {/* ── EN-TÊTE DE PAGE (Figma 994:20856) ── */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-[24px] w-full" data-node-id="994:20856" data-name="Page header">
          {/* Introduction (994:20857) */}
          <div className="flex flex-col gap-[3px] text-[#0b2c25]" data-node-id="994:20857">
            <BackButton label="Retour aux paramètres" to="/settings" className="mb-3" />
            <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="994:20859">
              Sécurité du compte
            </h1>
            <p className="text-[12px] font-normal leading-snug text-[#0b2c25]/85 sm:text-[20px]" data-node-id="994:20860">
              Protégez votre compte et vos réservations.
            </p>
          </div>

          {/* Account actions (994:20861) */}
          <div className="flex items-center gap-[14px] shrink-0 self-start md:self-center" data-node-id="994:20861">
            {/* Position actuelle dans le header (994:20862) */}
            <div
              onClick={() => navigate('/profile/location')}
              className="hidden sm:flex items-center gap-[7px] pr-[12px] cursor-pointer hover:opacity-80 transition"
              data-node-id="994:20862"
              title="Modifier ma localisation"
            >
              <img src={figmaHeaderLocation} alt="" className="size-[18px] shrink-0" />
              <span className="font-normal text-[12px] text-[#0b2c25] leading-[1.5] max-w-[150px] truncate">
                {preferredLocation || 'Ma localisation à définir'}
              </span>
            </div>

            {/* Notifications entry (994:20865) */}
            <div
              onClick={() => navigate('/notifications')}
              className="relative hidden size-[42px] rounded-full flex items-center justify-center cursor-pointer hover:bg-white/60 transition bg-white/40 sm:flex"
              data-node-id="994:20865"
              title="Notifications"
            >
              <img src={figmaHeaderBell} alt="" className="size-[22px] shrink-0" />
              <img
                src={figmaUnreadIndicator}
                alt=""
                className="absolute top-[8px] left-[27px] size-[7px]"
              />
            </div>

            {/* Circular User Avatar Photo (994:20868) */}
            <div
              onClick={() => navigate('/profile')}
              className="relative hidden size-[48px] rounded-full overflow-hidden shrink-0 bg-[#0B2C25] text-white border border-black/5 shadow-xs cursor-pointer hover:opacity-90 transition sm:flex items-center justify-center font-bold text-sm"
              data-node-id="994:20868"
              title="Mon profil"
            >
              {userAvatar ? (
                <img
                  src={userAvatar}
                  alt={displayName}
                  className="size-full object-cover rounded-full"
                />
              ) : (
                <span>{initials}</span>
              )}
            </div>
          </div>
        </div>

        {/* ── COLONNES (Figma 994:20869) ── */}
        <div className="flex w-full flex-col items-start gap-3 sm:gap-[24px] lg:flex-row" data-node-id="994:20869" data-name="Colonnes">
          {/* ── COLONNE GAUCHE (549px - 994:20870) ── */}
          <div className="flex w-full flex-col gap-3 sm:gap-[24px] lg:max-w-[549px] lg:flex-1" data-node-id="994:20870" data-name="Colonne gauche">
            {/* CARTE 1 : CONNEXION (994:20871) */}
            <div
              className="flex w-full flex-col gap-1.5 rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-sm sm:gap-[8px] sm:rounded-[24px] sm:p-[24px]"
              data-node-id="994:20871"
              data-name="Carte sécurité"
            >
              <div className="flex items-center gap-[12px] w-full" data-node-id="994:20872" data-name="En-tête de carte">
                <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-[#235347] bg-[#eef7ec] sm:size-[44px]" data-node-id="994:20873">
                  <img src={figmaShieldHeader} alt="" className="size-[16px] sm:size-[22px]" />
                </div>
                <h2 className="font-medium text-[15px] text-[#0b2c25] sm:text-[20px]" data-node-id="994:20875">
                  Connexion
                </h2>
              </div>

              <div className="h-px bg-[#ebeee1] w-full my-1" data-node-id="994:20876" />

              {/* Ligne Mot de passe (994:20877) */}
              <div className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fffaf0] rounded-[12px] transition sm:rounded-[16px] w-full" data-node-id="994:20877">
                <div className="size-[30px] rounded-full bg-[#ebeee1] sm:size-[40px] flex items-center justify-center shrink-0" data-node-id="994:20878">
                  <img src={figmaLockIcon} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20880">
                  <p className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]" data-node-id="994:20881">
                    Mot de passe
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[11px]" data-node-id="994:20882">
                    Modifié il y a 2 mois
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(true)}
                  className="h-7 shrink-0 cursor-pointer rounded-full border border-[#0b2c25] px-2.5 text-[10px] font-semibold text-[#0b2c25] transition hover:bg-[#ebeee1] sm:h-auto sm:px-[14px] sm:py-[6px] sm:text-[11px]"
                  data-node-id="994:20883"
                >
                  Modifier
                </button>
              </div>

              <div className="h-px bg-[#ebeee1] w-full" data-node-id="994:20885" />

              {/* Ligne Double authentification (994:20886) */}
              <div className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fffaf0] rounded-[12px] transition sm:rounded-[16px] w-full" data-node-id="994:20886">
                <div className="size-[30px] rounded-full bg-[#ebeee1] sm:size-[40px] flex items-center justify-center shrink-0" data-node-id="994:20887">
                  <img src={figmaSecurityShield} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20889">
                  <p className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]" data-node-id="994:20890">
                    Double authentification
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[12px]" data-node-id="994:20891">
                    Code de sécurité à chaque connexion
                  </p>
                </div>

                {/* Interrupteur Figma (994:20892) */}
                <button
                  type="button"
                  onClick={handleToggle2FA}
                  disabled={twoFactorUpdating}
                  className={`relative h-[22px] w-[38px] shrink-0 cursor-pointer rounded-full transition-colors sm:h-[28px] sm:w-[48px] ${
                    twoFactorEnabled ? 'bg-[#0b2c25]' : 'bg-[#e2e8f0]'
                  }`}
                  data-node-id="994:20892"
                >
                  <span
                    className={`absolute left-[2px] top-[2px] size-[18px] rounded-full bg-white shadow-xs transition-transform sm:size-[24px] ${
                      twoFactorEnabled ? 'translate-x-4 sm:translate-x-[20px]' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* CARTE 2 : VÉRIFICATIONS (994:20894) */}
            <div
              className="flex w-full flex-col gap-1.5 rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-sm sm:gap-[8px] sm:rounded-[24px] sm:p-[24px]"
              data-node-id="994:20894"
              data-name="Carte sécurité"
            >
              <div className="flex items-center gap-[12px] w-full" data-node-id="994:20895" data-name="En-tête de carte">
                <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-[#235347] bg-[#eef7ec] sm:size-[44px]" data-node-id="994:20896">
                  <img src={figmaEnvelopeHeader} alt="" className="size-[16px] sm:size-[22px]" />
                </div>
                <h2 className="font-medium text-[15px] text-[#0b2c25] sm:text-[20px]" data-node-id="994:20898">
                  Vérifications
                </h2>
              </div>

              <div className="h-px bg-[#ebeee1] w-full my-1" data-node-id="994:20899" />

              {/* Ligne E-mail (994:20900) */}
              <div
                onClick={() => navigate('/profile/email')}
                className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fffaf0] rounded-[12px] transition sm:rounded-[16px] cursor-pointer group w-full"
                data-node-id="994:20900"
              >
                <div className="size-[30px] rounded-full bg-[#ebeee1] sm:size-[40px] flex items-center justify-center shrink-0 group-hover:bg-[#dbf0dd] transition-colors" data-node-id="994:20901">
                  <img src={figmaEmailRow} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20903">
                  <p className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]" data-node-id="994:20904">
                    E-mail
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[11px] truncate" data-node-id="994:20905">
                    {displayEmail}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-[3px] rounded-full bg-[#dbf0dd] px-1.5 py-0.5 sm:px-[8px] sm:py-[3px]" data-node-id="994:20906">
                  <img src={figmaTickVerified} alt="" className="size-[10px] sm:size-[12px]" />
                  <span className="text-[9px] font-semibold text-[#17664e] sm:text-[10px]" data-node-id="994:20908">
                    Vérifié
                  </span>
                </div>
              </div>

              <div className="h-px bg-[#ebeee1] w-full" data-node-id="994:20909" />

              {/* Ligne Téléphone (994:20910) */}
              <div
                onClick={() => navigate('/profile/phone')}
                className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fffaf0] rounded-[12px] transition sm:rounded-[16px] cursor-pointer group w-full"
                data-node-id="994:20910"
              >
                <div className="size-[30px] rounded-full bg-[#ebeee1] sm:size-[40px] flex items-center justify-center shrink-0 group-hover:bg-[#dbf0dd] transition-colors" data-node-id="994:20911">
                  <img src={figmaCallIcon} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20913">
                  <p className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]" data-node-id="994:20914">
                    Téléphone
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[11px] truncate" data-node-id="994:20915">
                    {displayPhone}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-[3px] rounded-full bg-[#dbf0dd] px-1.5 py-0.5 sm:px-[8px] sm:py-[3px]" data-node-id="994:20916">
                  <img src={figmaTickVerified} alt="" className="size-[10px] sm:size-[12px]" />
                  <span className="text-[9px] font-semibold text-[#17664e] sm:text-[10px]" data-node-id="994:20918">
                    Vérifié
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* ── COLONNE DROITE (549px - 994:20919) ── */}
          <div className="flex w-full flex-col gap-3 sm:gap-[24px] lg:max-w-[549px] lg:flex-1" data-node-id="994:20919" data-name="Colonne droite">
            {/* CARTE 1 : APPAREILS (994:20920) */}
            <div
              className="flex w-full flex-col gap-1.5 rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-sm sm:gap-[8px] sm:rounded-[24px] sm:p-[24px]"
              data-node-id="994:20920"
              data-name="Carte sécurité"
            >
              <div className="flex items-center gap-[12px] w-full" data-node-id="994:20921" data-name="En-tête de carte">
                <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-[#235347] bg-[#eef7ec] sm:size-[44px]" data-node-id="994:20922">
                  <img src={figmaDevicesHeader} alt="" className="size-[16px] sm:size-[22px]" />
                </div>
                <h2 className="font-medium text-[15px] text-[#0b2c25] sm:text-[20px]" data-node-id="994:20924">
                  Appareils
                </h2>
              </div>

              <div className="h-px bg-[#ebeee1] w-full my-1" data-node-id="994:20925" />

              {/* Ligne Sessions actives (994:20926) */}
              <div
                onClick={() => setShowSessionsModal(true)}
                className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fffaf0] rounded-[12px] transition sm:rounded-[16px] cursor-pointer group w-full"
                data-node-id="994:20926"
              >
                <div className="size-[30px] rounded-full bg-[#ebeee1] sm:size-[40px] flex items-center justify-center shrink-0 group-hover:bg-[#dbf0dd] transition-colors" data-node-id="994:20927">
                  <img src={figmaLaptopPhone} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20929">
                  <p className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]" data-node-id="994:20930">
                    Sessions actives
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[11px]" data-node-id="994:20931">
                    Appareils connectés à votre compte
                  </p>
                </div>
                <span className="font-normal text-[12px] text-[#0b2c25]/70" data-node-id="994:20932">
                  {deviceCountText}
                </span>
                <div className="size-[18px] flex items-center justify-center shrink-0">
                  <img src={figmaArrowRight} alt="" className="w-[6px] h-[11px] opacity-70 group-hover:opacity-100 transition" />
                </div>
              </div>

              <div className="h-px bg-[#ebeee1] w-full" data-node-id="994:20934" />

              {/* Ligne Se déconnecter partout (994:20935) */}
              <div
                onClick={() => setShowLogoutEverywhereModal(true)}
                className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fffaf0] rounded-[12px] transition sm:rounded-[16px] cursor-pointer group w-full"
                data-node-id="994:20935"
              >
                <div className="size-[30px] rounded-full bg-[#ebeee1] sm:size-[40px] flex items-center justify-center shrink-0 group-hover:bg-[#fad4cf] transition-colors" data-node-id="994:20936">
                  <img src={figmaLogoutIcon} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20938">
                  <p className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]" data-node-id="994:20939">
                    Se déconnecter partout
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[11px]" data-node-id="994:20940">
                    Fermer toutes les sessions ouvertes
                  </p>
                </div>
                <div className="size-[18px] flex items-center justify-center shrink-0">
                  <img src={figmaArrowRight} alt="" className="w-[6px] h-[11px] opacity-70 group-hover:opacity-100 transition" />
                </div>
              </div>
            </div>

            {/* CARTE 2 : ZONE SENSIBLE (994:20942) */}
            <div
              className="flex w-full flex-col gap-1.5 rounded-[18px] border-[1.5px] border-[#dbf0dd] bg-white p-3 shadow-sm sm:gap-[8px] sm:rounded-[24px] sm:p-[24px]"
              data-node-id="994:20942"
              data-name="Carte sécurité"
            >
              <div className="flex items-center gap-[12px] w-full" data-node-id="994:20943" data-name="En-tête de carte">
                <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full border border-[#235347] bg-[#eef7ec] sm:size-[44px]" data-node-id="994:20944">
                  <img src={figmaZoneSensibleHeader} alt="" className="size-[16px] sm:size-[22px]" />
                </div>
                <h2 className="font-medium text-[15px] text-[#0b2c25] sm:text-[20px]" data-node-id="994:20946">
                  Zone sensible
                </h2>
              </div>

              <div className="h-px bg-[#ebeee1] w-full my-1" data-node-id="994:20947" />

              {/* Ligne Supprimer mon compte (994:20948) */}
              <div
                onClick={() => navigate('/settings/danger')}
                className="flex items-center gap-2 py-2 px-1.5 sm:gap-[12px] sm:py-[12px] sm:px-2 hover:bg-[#fdecea] rounded-[12px] transition sm:rounded-[16px] cursor-pointer group w-full"
                data-node-id="994:20948"
              >
                <div className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-[#f7dcd8] transition-colors group-hover:bg-[#fad4cf] sm:size-[40px]" data-node-id="994:20949">
                  <img src={figmaUserRemove} alt="" className="size-[16px] sm:size-[20px]" />
                </div>
                <div className="flex flex-col gap-px flex-1 min-w-0" data-node-id="994:20951">
                  <p className="font-semibold text-[12.5px] text-[#b13b3b] sm:text-[14px]" data-node-id="994:20952">
                    Supprimer mon compte
                  </p>
                  <p className="font-normal text-[10.5px] text-[#0b2c25] sm:text-[11px]" data-node-id="994:20953">
                    Action définitive, vos données seront effacées
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── MODALE 1 : CHANGER LE MOT DE PASSE (Figma 994:21184, 994:21332, 994:21491) ── */}
      {showPasswordModal && (() => {
        const hasMinLen = newPassword.length >= 8;
        const hasUpperLower = /[A-Z]/.test(newPassword) && /[a-z]/.test(newPassword);
        const hasDigit = /[0-9]/.test(newPassword);
        const hasSpecial = /[!@#$%^&*(),.?":{}|<>]/.test(newPassword);
        const rulesPassed = [hasMinLen, hasUpperLower, hasDigit, hasSpecial].filter(Boolean).length;
        const strengthLabel =
          rulesPassed === 0
            ? ''
            : rulesPassed === 1
            ? 'Faible'
            : rulesPassed === 2
            ? 'Moyen'
            : rulesPassed === 3
            ? 'Bon'
            : 'Fort';

        const canSubmit = hasMinLen && hasUpperLower && hasDigit && hasSpecial && Boolean(currentPassword) && Boolean(confirmPassword) && newPassword === confirmPassword;

        return (
          <div
            onClick={() => setShowPasswordModal(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-200"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[520px] w-full flex flex-col gap-[20px] shadow-[0px_8px_10px_rgba(10,43,36,0.12)] relative"
              data-node-id="994:21184"
              data-name="Modale Changer le mot de passe"
            >
              {/* En-tête (994:21185) */}
              <div className="flex gap-[14px] items-start w-full">
                <div className="size-[48px] rounded-full bg-[#eef7ec] border border-[#235347] flex items-center justify-center shrink-0" data-node-id="994:21186">
                  <img src={figmaPasswordPastille} alt="" className="size-[24px]" />
                </div>
                <div className="flex flex-col gap-[3px] flex-1 min-w-0" data-node-id="994:21188">
                  <h3 className="font-semibold text-[18px] text-[#0b2c25]" data-node-id="994:21189">
                    Changer le mot de passe
                  </h3>
                  <p className="font-normal text-[10.5px] text-[#0b2c25]/75 sm:text-[12px]" data-node-id="994:21190">
                    Choisissez un mot de passe que vous n’utilisez nulle part ailleurs.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center shrink-0 transition cursor-pointer"
                  data-node-id="994:21191"
                  title="Fermer"
                >
                  <img src={figmaModalCloseX} alt="" className="size-[16px]" />
                </button>
              </div>

              {/* Champ Mot de passe actuel (994:21193) */}
              <div className="flex flex-col gap-[6px] w-full" data-node-id="994:21193">
                <label className="font-semibold text-[12px] text-[#0b2c25]" data-node-id="994:21194">
                  Mot de passe actuel
                </label>
                <div
                  className={`bg-white border-[1.5px] ${
                    currentPasswordError ? 'border-[#b13b3b]' : 'border-[#17664e]'
                  } rounded-[12px] h-[48px] px-[14px] flex items-center gap-[10px] w-full transition-colors`}
                  data-node-id="994:21195"
                >
                  <img src={figmaInputLock} alt="" className="size-[18px] shrink-0" />
                  <input
                    type={showCurrentPassword ? 'text' : 'password'}
                    name="forsa_security_pwd_current"
                    autoComplete="new-password"
                    readOnly={!pwdUnlocked}
                    onFocus={() => setPwdUnlocked(true)}
                    onPointerDown={() => setPwdUnlocked(true)}
                    value={currentPassword}
                    onChange={(e) => {
                      setCurrentPassword(e.target.value);
                      if (currentPasswordError) setCurrentPasswordError(null);
                    }}
                    placeholder="Votre mot de passe actuel"
                    className="flex-1 h-full bg-transparent font-medium text-[12.5px] text-[#0b2c25] sm:text-[14px] placeholder:text-[#0b2c25]/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="size-[18px] shrink-0 opacity-70 hover:opacity-100 transition cursor-pointer"
                    title={showCurrentPassword ? 'Masquer' : 'Afficher'}
                  >
                    <img src={showCurrentPassword ? figmaEyeViewOff : figmaEyeView} alt="" className="size-full" />
                  </button>
                </div>
                {currentPasswordError && (
                  <div className="flex items-center gap-[6px] pt-1" data-node-id="994:21506">
                    <img src={figmaAlertError} alt="" className="size-[14px] shrink-0" />
                    <p className="font-normal text-[11px] text-[#b13b3b]" data-node-id="994:21508">
                      {currentPasswordError}
                    </p>
                  </div>
                )}
              </div>

              {/* Champ Nouveau mot de passe (994:21199) */}
              <div className="flex flex-col gap-[6px] w-full" data-node-id="994:21199">
                <label className="font-semibold text-[12px] text-[#0b2c25]" data-node-id="994:21200">
                  Nouveau mot de passe
                </label>
                <div
                  className="bg-white border-[1.5px] border-[#78847f] focus-within:border-[#17664e] rounded-[12px] h-[48px] px-[14px] flex items-center gap-[10px] w-full transition-colors"
                  data-node-id="994:21201"
                >
                  <img src={figmaInputLock} alt="" className="size-[18px] shrink-0" />
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    name="forsa_security_pwd_new"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (confirmPasswordError) setConfirmPasswordError(null);
                    }}
                    placeholder="Au moins 8 caractères"
                    className="flex-1 h-full bg-transparent font-medium text-[12.5px] text-[#0b2c25] sm:text-[14px] placeholder:text-[#0b2c25]/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="size-[18px] shrink-0 opacity-70 hover:opacity-100 transition cursor-pointer"
                    title={showNewPassword ? 'Masquer' : 'Afficher'}
                  >
                    <img src={showNewPassword ? figmaEyeViewOff : figmaEyeView} alt="" className="size-full" />
                  </button>
                </div>
              </div>

              {/* Barre de Force du mot de passe (Figma 994:21353) */}
              {newPassword.length > 0 && (
                <div className="flex items-center gap-[10px] w-full" data-node-id="994:21353">
                  <div className="flex-1 flex gap-[6px] items-center" data-node-id="994:21354">
                    <div
                      className={`h-[6px] flex-1 rounded-full transition-colors ${
                        rulesPassed >= 1 ? (rulesPassed === 1 ? 'bg-[#b13b3b]' : rulesPassed === 2 ? 'bg-[#e07a2c]' : 'bg-[#17664e]') : 'bg-[#d9d9d9]'
                      }`}
                      data-node-id="994:21355"
                    />
                    <div
                      className={`h-[6px] flex-1 rounded-full transition-colors ${
                        rulesPassed >= 2 ? (rulesPassed === 2 ? 'bg-[#e07a2c]' : 'bg-[#17664e]') : 'bg-[#d9d9d9]'
                      }`}
                      data-node-id="994:21356"
                    />
                    <div
                      className={`h-[6px] flex-1 rounded-full transition-colors ${
                        rulesPassed >= 3 ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'
                      }`}
                      data-node-id="994:21357"
                    />
                    <div
                      className={`h-[6px] flex-1 rounded-full transition-colors ${
                        rulesPassed >= 4 ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'
                      }`}
                      data-node-id="994:21358"
                    />
                  </div>
                  <span
                    className={`font-semibold text-[11px] whitespace-nowrap ${
                      rulesPassed <= 1 ? 'text-[#b13b3b]' : rulesPassed === 2 ? 'text-[#e07a2c]' : 'text-[#17664e]'
                    }`}
                    data-node-id="994:21359"
                  >
                    {strengthLabel}
                  </span>
                </div>
              )}

              {/* Champ Confirmer le nouveau mot de passe (994:21205) */}
              <div className="flex flex-col gap-[6px] w-full" data-node-id="994:21205">
                <label className="font-semibold text-[12px] text-[#0b2c25]" data-node-id="994:21206">
                  Confirmer le nouveau mot de passe
                </label>
                <div
                  className={`bg-white border-[1.5px] ${
                    confirmPasswordError ? 'border-[#b13b3b]' : 'border-[#78847f] focus-within:border-[#17664e]'
                  } rounded-[12px] h-[48px] px-[14px] flex items-center gap-[10px] w-full transition-colors`}
                  data-node-id="994:21207"
                >
                  <img src={figmaInputLock} alt="" className="size-[18px] shrink-0" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (confirmPasswordError) setConfirmPasswordError(null);
                    }}
                    placeholder="Saisissez-le à nouveau"
                    className="flex-1 h-full bg-transparent font-medium text-[12.5px] text-[#0b2c25] sm:text-[14px] placeholder:text-[#0b2c25]/40 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="size-[18px] shrink-0 opacity-70 hover:opacity-100 transition cursor-pointer"
                    title={showConfirmPassword ? 'Masquer' : 'Afficher'}
                  >
                    <img src={showConfirmPassword ? figmaEyeViewOff : figmaEyeView} alt="" className="size-full" />
                  </button>
                </div>
                {confirmPasswordError && (
                  <div className="flex items-center gap-[6px] pt-1">
                    <img src={figmaAlertError} alt="" className="size-[14px] shrink-0" />
                    <p className="font-normal text-[11px] text-[#b13b3b]">
                      {confirmPasswordError}
                    </p>
                  </div>
                )}
              </div>

              {/* Règles du mot de passe (Figma 994:21211, 994:21366) */}
              <div
                className="bg-[#fffaf0] border border-[#e8ebdf] rounded-[16px] px-[16px] py-[14px] flex flex-col gap-[8px] w-full"
                data-node-id="994:21211"
              >
                {/* Règle 1 : 8 caractères */}
                <div className="flex items-center gap-[10px]" data-node-id="994:21212">
                  {hasMinLen ? (
                    <div className="size-[20px] rounded-full bg-[#dbf0dd] flex items-center justify-center shrink-0">
                      <img src={figmaRuleCheck} alt="" className="size-[10px]" />
                    </div>
                  ) : (
                    <img src={figmaCaseVide} alt="" className="size-[20px] shrink-0" />
                  )}
                  <span className={`font-medium text-[12px] ${hasMinLen ? 'text-[#17664e]' : 'text-[#0b2c25]'}`}>
                    8 caractères minimum
                  </span>
                </div>

                {/* Règle 2 : Majuscule et minuscule */}
                <div className="flex items-center gap-[10px]" data-node-id="994:21215">
                  {hasUpperLower ? (
                    <div className="size-[20px] rounded-full bg-[#dbf0dd] flex items-center justify-center shrink-0">
                      <img src={figmaRuleCheck} alt="" className="size-[10px]" />
                    </div>
                  ) : (
                    <img src={figmaCaseVide} alt="" className="size-[20px] shrink-0" />
                  )}
                  <span className={`font-medium text-[12px] ${hasUpperLower ? 'text-[#17664e]' : 'text-[#0b2c25]'}`}>
                    Une majuscule et une minuscule
                  </span>
                </div>

                {/* Règle 3 : Un chiffre */}
                <div className="flex items-center gap-[10px]" data-node-id="994:21218">
                  {hasDigit ? (
                    <div className="size-[20px] rounded-full bg-[#dbf0dd] flex items-center justify-center shrink-0">
                      <img src={figmaRuleCheck} alt="" className="size-[10px]" />
                    </div>
                  ) : (
                    <img src={figmaCaseVide} alt="" className="size-[20px] shrink-0" />
                  )}
                  <span className={`font-medium text-[12px] ${hasDigit ? 'text-[#17664e]' : 'text-[#0b2c25]'}`}>
                    Au moins un chiffre
                  </span>
                </div>

                {/* Règle 4 : Un caractère spécial */}
                <div className="flex items-center gap-[10px]" data-node-id="994:21221">
                  {hasSpecial ? (
                    <div className="size-[20px] rounded-full bg-[#dbf0dd] flex items-center justify-center shrink-0">
                      <img src={figmaRuleCheck} alt="" className="size-[10px]" />
                    </div>
                  ) : (
                    <img src={figmaCaseVide} alt="" className="size-[20px] shrink-0" />
                  )}
                  <span className={`font-medium text-[12px] ${hasSpecial ? 'text-[#17664e]' : 'text-[#0b2c25]'}`}>
                    Un caractère spécial (! @ # …)
                  </span>
                </div>
              </div>

              {/* Actions (Figma 994:21224) */}
              <div className="flex items-center justify-end gap-[12px] w-full pt-1" data-node-id="994:21224">
                <button
                  type="button"
                  onClick={() => setShowPasswordModal(false)}
                  className="h-[45px] px-[20px] rounded-[12px] border border-[#0b2c25] hover:bg-stone-50 font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px] flex items-center justify-center transition cursor-pointer"
                  data-node-id="994:21225"
                >
                  Annuler
                </button>

                <button
                  type="button"
                  onClick={handlePasswordSubmit}
                  disabled={passwordSaving || !canSubmit}
                  className={`h-[45px] px-[20px] rounded-[12px] bg-[#0b2c25] text-white font-semibold text-[14px] flex items-center justify-center gap-2 transition cursor-pointer shadow-xs ${
                    !canSubmit ? 'opacity-40 cursor-not-allowed' : 'hover:bg-[#17664e]'
                  }`}
                  data-node-id="994:21227"
                >
                  <img src={figmaTickButton} alt="" className="size-[18px]" />
                  <span>{passwordSaving ? 'Enregistrement...' : 'Modifier le mot de passe'}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── MODALE 2 : MOT DE PASSE MODIFIÉ / SUCCÈS (Figma 994:21654) ── */}
      {showSuccessModal && (
        <div
          onClick={() => setShowSuccessModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[520px] w-full flex flex-col gap-[14px] shadow-[0px_8px_10px_rgba(10,43,36,0.12)] relative"
            data-node-id="994:21654"
            data-name="Modale x"
          >
            {/* Ligne fermer (994:21655) */}
            <div className="flex items-center justify-end w-full">
              <button
                type="button"
                onClick={() => setShowSuccessModal(false)}
                className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
                title="Fermer"
              >
                <img src={figmaModalCloseX} alt="" className="size-[16px]" />
              </button>
            </div>

            {/* Contenu résultat (994:21658) */}
            <div className="flex flex-col gap-[14px] items-center text-center w-full">
              {/* Pastille icône tick-02 (994:21659) */}
              <div className="size-[72px] rounded-full bg-[#dbf0dd] flex items-center justify-center shrink-0" data-node-id="994:21659">
                <img src={figmaSuccessPastille} alt="" className="size-[36px]" />
              </div>

              {/* Titre (994:21661) */}
              <h3 className="font-semibold text-[18px] text-[#0b2c25]" data-node-id="994:21661">
                Mot de passe modifié
              </h3>

              {/* Description (994:21662) */}
              <p className="font-medium text-[12.5px] text-[#0b2c25] sm:text-[14px]/85 leading-relaxed" data-node-id="994:21662">
                Par sécurité, vous avez été déconnecté de vos autres appareils.
              </p>

              {/* Actions (994:21663) */}
              <div className="flex flex-col gap-[10px] w-full pt-2">
                <button
                  type="button"
                  onClick={() => setShowSuccessModal(false)}
                  className="w-full h-[48px] rounded-[12px] bg-[#0b2c25] hover:bg-[#17664e] text-white font-semibold text-[14px] flex items-center justify-center cursor-pointer transition shadow-xs"
                  data-node-id="994:21664"
                >
                  Terminer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODALE 3 : SE DÉCONNECTER PARTOUT / DÉCONNEXION (Figma 994:21066) ── */}
      {showLogoutEverywhereModal && (
        <div
          onClick={() => setShowLogoutEverywhereModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-[28px] max-w-[440px] w-full flex flex-col gap-[14px] shadow-[0px_8px_10px_rgba(10,43,36,0.12)] relative"
            data-node-id="994:21066"
            data-name="Modale x"
          >
            {/* Ligne fermer */}
            <div className="flex items-center justify-end w-full">
              <button
                type="button"
                onClick={() => setShowLogoutEverywhereModal(false)}
                className="size-[36px] rounded-full border-[1.5px] border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
                title="Fermer"
              >
                <img src={figmaModalCloseX} alt="" className="size-[16px]" />
              </button>
            </div>

            {/* Contenu résultat */}
            <div className="flex flex-col gap-[14px] items-center text-center w-full">
              <div className="size-[72px] rounded-full bg-[#eef7ec] flex items-center justify-center shrink-0">
                <img src={figmaLogoutModalPastille} alt="" className="size-[36px]" />
              </div>

              <h3 className="font-semibold text-[18px] text-[#0b2c25]">
                Se déconnecter ?
              </h3>

              <p className="font-medium text-[12.5px] text-[#0b2c25] sm:text-[14px]/85 leading-relaxed">
                Vous devrez vous reconnecter pour réserver ou consulter vos réservations.
              </p>

              <div className="flex flex-col gap-[10px] w-full pt-2">
                <button
                  type="button"
                  onClick={async () => {
                    await handleRevokeOtherSessions();
                    setShowLogoutEverywhereModal(false);
                  }}
                  disabled={revokingAll}
                  className="w-full h-[48px] rounded-[12px] bg-[#f7dcd8] border border-[#b13b3b] hover:bg-[#fad4cf] flex items-center justify-center gap-[8px] cursor-pointer transition shadow-xs disabled:opacity-50"
                >
                  <img src={figmaLogoutModalRedBtn} alt="" className="size-[18px]" />
                  <span className="font-semibold text-[14px] text-[#b13b3b]">
                    {revokingAll ? 'Déconnexion...' : 'Se déconnecter'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowLogoutEverywhereModal(false)}
                  className="w-full h-[48px] rounded-[12px] border border-[#0b2c25] hover:bg-stone-50 flex items-center justify-center cursor-pointer transition"
                >
                  <span className="font-semibold text-[12.5px] text-[#0b2c25] sm:text-[14px]">
                    Annuler
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── MODALE 4 : SESSIONS ACTIVES (Figma 994:20926) ── */}
      {showSessionsModal && (
        <div
          onClick={() => setShowSessionsModal(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs p-4 animate-in fade-in duration-200"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-[24px] border-[1.5px] border-[#dbf0dd] p-6 max-w-lg w-full space-y-4 shadow-xl max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-lg text-[#0B2C25]">
                Sessions actives ({sessions.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowSessionsModal(false)}
                className="size-[32px] rounded-full border border-[#e8ebdf] hover:bg-stone-50 flex items-center justify-center transition cursor-pointer"
              >
                <img src={figmaModalCloseX} alt="" className="size-[14px]" />
              </button>
            </div>
            <p className="font-normal text-xs text-[#0B2C25]/75">
              Voici les appareils actuellement connectés à votre compte FORSA.
            </p>

            <div className="divide-y divide-[#ebeee1] border border-[#ebeee1] rounded-2xl overflow-hidden">
              {sessions.map((sess) => (
                <div key={sess.id || sess.device} className="p-3.5 flex items-center justify-between gap-3 bg-[#fffaf0]">
                  <div className="flex items-center gap-3 min-w-0">
                    <img src={figmaDevicesHeader} alt="" className="size-5 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-semibold text-xs text-[#0B2C25] truncate">
                        {sess.device || 'Appareil Web'}
                      </p>
                      <p className="text-[11px] text-[#0B2C25]/60">
                        {sess.current ? 'Session actuelle (Cet appareil)' : 'Connecté récemment'}
                      </p>
                    </div>
                  </div>
                  {!sess.current && (
                    <button
                      type="button"
                      onClick={() => sess.id && handleRevokeSession(sess.id)}
                      disabled={revokingId === sess.id}
                      className="text-xs text-[#b13b3b] hover:underline font-semibold shrink-0 cursor-pointer"
                    >
                      {revokingId === sess.id ? 'Fermeture...' : 'Déconnecter'}
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowSessionsModal(false)}
                className="flex-1 py-2.5 rounded-xl border border-[#0B2C25]/40 text-[#0B2C25] font-semibold text-xs hover:bg-stone-50 transition"
              >
                Fermer
              </button>
              {sessions.some((s) => !s.current) && (
                <button
                  type="button"
                  onClick={handleRevokeOtherSessions}
                  disabled={revokingAll}
                  className="flex-1 py-2.5 rounded-xl bg-[#b13b3b] text-white font-semibold text-xs hover:bg-[#922a2a] transition"
                >
                  {revokingAll ? 'Déconnexion...' : 'Se déconnecter partout'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default SecuritySettingsPage;
