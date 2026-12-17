// frontend/src/features/settings/AccountDangerPage.tsx
import React, { useState, useEffect } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import {
  AuthUser,
  deactivateMyAccount,
  deleteMyAccount,
  getCurrentUser,
} from '../auth/services/authService';
import { useUserProfile } from '../profile/useUserProfile';

// Official Figma SVGs (from 1:2263, 1:2319)
import figmaBell from '../../assets/figma/9c2f9949-a296-44e8-9697-25437fc8d013.svg';
import figmaPauseBadge from '../../assets/figma/b90f4f79-7244-4fb1-945e-ed078cc47107.svg';
import figmaPauseBtn from '../../assets/figma/f1e4ef56-1bcc-411c-a1ce-1b07bd2714ba.svg';
import figmaTrashBadgeRed from '../../assets/figma/2eea3609-3a8c-4347-880c-5c1b61278ff1.svg';
import figmaTrashBtnRed from '../../assets/figma/8159cd91-6643-43b5-a95c-46dfb5affcf5.svg';
import figmaInfoIcon from '../../assets/figma/67487f84-609b-4957-abb8-d81a9378bc31.svg';
import figmaModalClose from '../../assets/figma/0a3b1c18-9835-460d-bfdd-74511b4832d2.svg';
import figmaModalAlertIcon from '../../assets/figma/a242038e-956b-43ea-ad70-85bce35baade.svg';
import figmaModalLockIcon from '../../assets/figma/86618de6-deff-43d3-9dea-60488f437e3d.svg';
import figmaModalTickIcon from '../../assets/figma/845d55cc-d40d-4bf4-bdff-0479fbcee714.svg';
import figmaModalTrashDelete from '../../assets/figma/8c3b66b5-35e1-4b1b-9a27-5ac5e4e84a4a.svg';

export const AccountDangerPage: React.FC = () => {
  const navigate = useNavigate();
  const isMerchantSpace =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/merchant');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [showDeactivateModal, setShowDeactivateModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [confirmCheckbox, setConfirmCheckbox] = useState(false);
  const [passwordInput, setPasswordInput] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [deactivateError, setDeactivateError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadUser() {
      try {
        const u = await getCurrentUser();
        if (mounted) setUser(u);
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

  const shared = useUserProfile();
  const displayName = user?.fullName || shared.displayName;
  const initials = shared.initials;
  const userAvatar = shared.userAvatar;

  const requiresPassword = user?.hasPassword !== false;

  const handleDeactivate = async () => {
    setSubmitting(true);
    setDeactivateError(null);
    try {
      await deactivateMyAccount();
      navigate('/login');
    } catch (err: any) {
      setDeactivateError(err?.message || 'Impossible de désactiver votre compte.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (!confirmCheckbox) return;
    if (requiresPassword && !passwordInput.trim()) {
      setPasswordError('Veuillez saisir votre mot de passe pour confirmer la suppression.');
      return;
    }
    setSubmitting(true);
    setPasswordError(null);
    try {
      await deleteMyAccount(requiresPassword ? passwordInput : undefined);
      navigate('/login');
    } catch (err: any) {
      setPasswordError(err?.message || 'Impossible de supprimer votre compte.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="w-full min-h-screen bg-[#fffaf0] font-poppins text-[#0B2C25] pb-[28px] select-none"
      data-node-id="1:2263"
      data-name="Desktop · Compte — Zone sensible"
    >
      <div className="max-w-[1120px] mx-auto flex flex-col gap-[28px]">
        {/* ── EN-TÊTE FIGMA (1:2286) ── */}
        <div className="flex flex-col sm:flex-row items-start justify-between gap-[20px] w-full" data-node-id="1:2286" data-name="En-tête">
          <div className="flex flex-col gap-[4px] items-start" data-node-id="1:2287">
            <div className="flex items-center gap-3">
              <BackButton label="Retour aux paramètres" to="/settings" />
              <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:2289">
                Gérer mon compte
              </h1>
            </div>
            <p className="font-normal text-[16px] sm:text-[20px] text-[rgba(11,44,37,0.8)]" data-node-id="1:2290">
              Désactivez ou supprimez votre compte FORSA
            </p>
          </div>

          <div className="flex items-center gap-[14px] shrink-0 self-start sm:self-center" data-node-id="1:2291">
            {/* Cloche notification (1:2292) */}
            <div
              onClick={() => navigate(isMerchantSpace ? '/merchant/notifications' : '/notifications')}
              className="size-[28px] flex items-center justify-center cursor-pointer hover:opacity-80 transition"
              data-node-id="1:2292"
              title="Notifications"
              role="button"
              aria-label="Notifications"
            >
              <img src={figmaBell} alt="" className="size-full" />
            </div>

            {/* Avatar utilisateur Figma (1:2293) */}
            <div
              onClick={() => navigate(isMerchantSpace ? '/merchant/account' : '/profile')}
              className="size-11 rounded-full bg-[#0b2c25] text-white border border-[#dbf0dd] flex items-center justify-center overflow-hidden shrink-0 cursor-pointer hover:opacity-90 transition font-semibold text-[15px]"
              data-node-id="1:2293"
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

        {/* ── CARTES PRINCIPALES (1:2295) ── */}
        <div className="flex flex-col md:flex-row gap-[28px] items-stretch w-full" data-node-id="1:2295" data-name="Options">
          {/* CARTE 1 : DÉSACTIVER MON COMPTE (1:2296) */}
          <div
            className="flex-1 bg-white border-[#dbf0dd] border-[1.5px] rounded-[24px] p-[28px] flex flex-col justify-between gap-[20px] shadow-xs"
            data-node-id="1:2296"
            data-name="Carte — Désactiver mon compte"
          >
            <div className="flex flex-col gap-[20px]">
              <div className="flex items-center gap-[14px]" data-node-id="1:2297">
                <div className="size-[44px] rounded-full bg-[#eef7ec] border border-[#e8ebdf] flex items-center justify-center shrink-0" data-node-id="1:2298">
                  <img src={figmaPauseBadge} alt="" className="size-[20px]" />
                </div>
                <h2 className="font-medium text-[20px] text-[#0b2c25]" data-node-id="1:2300">
                  Désactiver mon compte
                </h2>
              </div>

              <p className="font-normal text-[14px] leading-[22px] text-[rgba(11,44,37,0.7)]" data-node-id="1:2301">
                Votre profil, vos offres et vos réservations ne sont plus visibles. Vous pouvez réactiver votre compte à tout moment en vous reconnectant.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setShowDeactivateModal(true)}
              className="bg-white border-[#0b2c25] border-[1.5px] hover:bg-[#ebeee1] text-[#0b2c25] font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] w-fit cursor-pointer transition shadow-xs"
              data-node-id="1:2302"
            >
              <img src={figmaPauseBtn} alt="" className="size-[18px]" />
              <span data-node-id="1:2304">Désactiver temporairement</span>
            </button>
          </div>

          {/* CARTE 2 : SUPPRIMER MON COMPTE (1:2305) */}
          <div
            className="flex-1 bg-[#fffafa] border-[#f2b8b3] border-[1.5px] rounded-[24px] p-[28px] flex flex-col justify-between gap-[20px] shadow-xs"
            data-node-id="1:2305"
            data-name="Carte — Supprimer mon compte"
          >
            <div className="flex flex-col gap-[20px]">
              <div className="flex items-center gap-[14px]" data-node-id="1:2306">
                <div className="size-[44px] rounded-full bg-[#fdecea] border border-[#e8ebdf] flex items-center justify-center shrink-0" data-node-id="1:2307">
                  <img src={figmaTrashBadgeRed} alt="" className="size-[20px]" />
                </div>
                <h2 className="font-medium text-[20px] text-[#b3261e]" data-node-id="1:2309">
                  Supprimer mon compte
                </h2>
              </div>

              <p className="font-normal text-[14px] leading-[22px] text-[rgba(11,44,37,0.7)]" data-node-id="1:2310">
                Vos données personnelles, vos réservations et vos avis sont supprimés définitivement. Cette action est irréversible.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setPasswordInput('');
                setPasswordError(null);
                setConfirmCheckbox(false);
                setShowDeleteModal(true);
              }}
              className="bg-white border-[#b3261e] border-[1.5px] hover:bg-[#fdecea] text-[#b3261e] font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] w-fit cursor-pointer transition shadow-xs"
              data-node-id="1:2311"
            >
              <img src={figmaTrashBtnRed} alt="" className="size-[18px]" />
              <span data-node-id="1:2313">Supprimer mon compte</span>
            </button>
          </div>
        </div>

        {/* ── BANNIÈRE INFO FIGMA (1:2314) ── */}
        <div
          className="bg-[#eef7ec] border border-[#e8ebdf] rounded-[16px] p-[18px] flex items-start gap-[14px] w-full shadow-xs"
          data-node-id="1:2314"
          data-name="Bannière — info"
        >
          <img src={figmaInfoIcon} alt="" className="size-[22px] shrink-0 mt-0.5" data-node-id="1:2315" />
          <div className="flex flex-col gap-[4px] items-start" data-node-id="1:2316">
            <p className="font-semibold text-[15px] text-[#17664e]" data-node-id="1:2317">
              Un souci avec votre compte ?
            </p>
            <p className="font-normal text-[13px] text-[rgba(11,44,37,0.7)]" data-node-id="1:2318">
              Contactez le support avant de supprimer votre compte : nous pouvons peut-être vous aider.
            </p>
          </div>
        </div>
      </div>

      {/* ── MODALE DE CONFIRMATION DE SUPPRESSION FIGMA (1:2376) ── */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/50 transition-opacity animate-fade-in"
            onClick={() => !submitting && setShowDeleteModal(false)}
            data-node-id="1:2375"
          />

          <div
            className="relative bg-white rounded-[24px] p-[32px] w-full max-w-[580px] shadow-[0px_12px_20px_rgba(0,0,0,0.18)] flex flex-col gap-[18px] z-10 animate-scale-up"
            data-node-id="1:2376"
            data-name="Modale"
          >
            {/* En-tête */}
            <div className="flex items-start justify-between w-full" data-node-id="1:2377">
              <div className="size-[56px] rounded-full bg-[#fdecea] flex items-center justify-center p-[14px] shrink-0" data-node-id="1:2378">
                <img src={figmaTrashBadgeRed} alt="" className="size-[28px]" />
              </div>

              <button
                type="button"
                onClick={() => !submitting && setShowDeleteModal(false)}
                className="size-[38px] rounded-full border border-[#e8ebdf] hover:bg-stone-100 flex items-center justify-center transition cursor-pointer"
                data-node-id="1:2380"
                title="Fermer"
              >
                <img src={figmaModalClose} alt="" className="size-[16px]" />
              </button>
            </div>

            {/* Titre & Description */}
            <h3 className="font-semibold text-[24px] text-[#0b2c25]" data-node-id="1:2382">
              Supprimer définitivement votre compte ?
            </h3>

            <p className="font-normal text-[15px] leading-[24px] text-[rgba(11,44,37,0.7)]" data-node-id="1:2383">
              Cette action est irréversible. Vérifiez ce qui sera supprimé avant de continuer.
            </p>

            {/* Encadré Conséquences (1:2384) */}
            <div className="bg-[#fffaf0] rounded-[14px] p-[16px] flex flex-col gap-[10px] w-full" data-node-id="1:2384">
              <div className="flex items-center gap-[10px]" data-node-id="1:2385">
                <img src={figmaModalAlertIcon} alt="" className="size-[18px] shrink-0" />
                <p className="font-normal text-[14px] text-[#0b2c25]">
                  Vos données personnelles et votre profil seront supprimés.
                </p>
              </div>

              <div className="flex items-center gap-[10px]" data-node-id="1:2388">
                <img src={figmaModalAlertIcon} alt="" className="size-[18px] shrink-0" />
                <p className="font-normal text-[14px] text-[#0b2c25]">
                  Vos réservations en cours seront annulées.
                </p>
              </div>

              <div className="flex items-center gap-[10px]" data-node-id="1:2391">
                <img src={figmaModalAlertIcon} alt="" className="size-[18px] shrink-0" />
                <p className="font-normal text-[14px] text-[#0b2c25]">
                  Vos avis et signalements seront supprimés.
                </p>
              </div>
            </div>

            {/* Champ Mot de passe actuel (1:2394) */}
            {requiresPassword ? (
              <div className="flex flex-col gap-[8px] w-full" data-node-id="1:2394">
                <label className="font-medium text-[14px] text-[#0b2c25]" data-node-id="1:2395">
                  Mot de passe actuel
                </label>

                <div className="bg-white border-2 border-[#17664e] rounded-[14px] px-[16px] py-[12px] flex items-center gap-[12px] w-full" data-node-id="1:2396">
                  <img src={figmaModalLockIcon} alt="" className="size-[20px] shrink-0" />
                  <input
                    type="password"
                    value={passwordInput}
                    onChange={(e) => {
                      setPasswordInput(e.target.value);
                      if (passwordError) setPasswordError(null);
                    }}
                    placeholder="••••••••"
                    className="w-full bg-transparent border-none outline-hidden font-normal text-[15px] text-[#0b2c25] placeholder:text-[#0b2c25]/40"
                    data-node-id="1:2398"
                  />
                </div>

                {passwordError && (
                  <p className="text-[12px] text-[#b3261e] font-medium">{passwordError}</p>
                )}
              </div>
            ) : (
              passwordError && (
                <p className="text-[12px] text-[#b3261e] font-medium">{passwordError}</p>
              )
            )}

            {/* Case à cocher (1:2399) */}
            <label
              onClick={() => setConfirmCheckbox(!confirmCheckbox)}
              className="flex items-center gap-[12px] cursor-pointer select-none w-full"
              data-node-id="1:2399"
            >
              <div
                className={`size-[22px] rounded-[6px] border-[1.5px] border-[#0b2c25] flex items-center justify-center shrink-0 transition-colors ${
                  confirmCheckbox ? 'bg-[#0b2c25]' : 'bg-white'
                }`}
                data-node-id="1:2400"
              >
                {confirmCheckbox && (
                  <img src={figmaModalTickIcon} alt="" className="size-[14px]" />
                )}
              </div>

              <p className="font-normal text-[14px] text-[#0b2c25]" data-node-id="1:2402">
                Je comprends que cette action est irréversible.
              </p>
            </label>

            {/* Actions (1:2403) */}
            <div className="flex items-center justify-end gap-[12px] w-full pt-2" data-node-id="1:2403">
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                disabled={submitting}
                className="bg-white border-[#0b2c25] border-[1.5px] hover:bg-[#ebeee1] text-[#0b2c25] font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] transition cursor-pointer"
                data-node-id="1:2404"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={handleDeleteAccount}
                disabled={!confirmCheckbox || submitting}
                className="bg-[#b3261e] hover:bg-[#8f1e17] text-white font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] transition cursor-pointer shadow-xs disabled:opacity-40"
                data-node-id="1:2406"
              >
                <img src={figmaModalTrashDelete} alt="" className="size-[18px]" />
                <span>{submitting ? 'Suppression...' : 'Supprimer mon compte'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODALE DE DÉSACTIVATION TEMPORAIRE ── */}
      {showDeactivateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div
            className="fixed inset-0 bg-black/50 transition-opacity animate-fade-in"
            onClick={() => !submitting && setShowDeactivateModal(false)}
          />

          <div className="relative bg-white rounded-[24px] p-[32px] w-full max-w-[560px] shadow-[0px_12px_20px_rgba(0,0,0,0.18)] flex flex-col gap-[18px] z-10 animate-scale-up">
            <div className="flex items-start justify-between w-full">
              <div className="size-[56px] rounded-full bg-[#eef7ec] flex items-center justify-center p-[14px] shrink-0">
                <img src={figmaPauseBadge} alt="" className="size-[28px]" />
              </div>

              <button
                type="button"
                onClick={() => !submitting && setShowDeactivateModal(false)}
                className="size-[38px] rounded-full border border-[#e8ebdf] hover:bg-stone-100 flex items-center justify-center transition cursor-pointer"
                title="Fermer"
              >
                <img src={figmaModalClose} alt="" className="size-[16px]" />
              </button>
            </div>

            <h3 className="font-semibold text-[24px] text-[#0b2c25]">
              Désactiver temporairement votre compte ?
            </h3>

            <p className="font-normal text-[15px] leading-[24px] text-[rgba(11,44,37,0.7)]">
              Votre compte sera immédiatement masqué. Vous pourrez le réactiver à tout moment simplement en vous reconnectant avec vos identifiants habituels.
            </p>

            {deactivateError && (
              <p className="text-[12px] text-[#b3261e] font-medium">{deactivateError}</p>
            )}

            <div className="flex items-center justify-end gap-[12px] w-full pt-2">
              <button
                type="button"
                onClick={() => setShowDeactivateModal(false)}
                disabled={submitting}
                className="bg-white border-[#0b2c25] border-[1.5px] hover:bg-[#ebeee1] text-[#0b2c25] font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] transition cursor-pointer"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={handleDeactivate}
                disabled={submitting}
                className="bg-[#0b2c25] hover:bg-[#17664e] text-white font-medium text-[15px] px-[26px] py-[14px] rounded-[14px] flex items-center justify-center gap-[10px] transition cursor-pointer shadow-xs disabled:opacity-50"
              >
                <img src={figmaPauseBtn} alt="" className="size-[18px] filter invert" />
                <span>{submitting ? 'Désactivation...' : 'Désactiver le compte'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default AccountDangerPage;
