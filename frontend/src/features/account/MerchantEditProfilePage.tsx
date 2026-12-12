import React, { useState, useEffect, useRef } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import {
  authFetch,
  getCurrentUser,
  getStoredUser,
  updateMyShop,
  updateUserProfile,
} from '../auth/services/authService';
import {
  figmaHeaderBell,
  figmaUnreadIndicator,
  figmaUserCircleInput,
  figmaPhoneInput,
  figmaLocationInput,
  figmaMailInput,
  figmaCameraEdit,
  figmaTickSave,
  figmaTickPill,
  figmaEditBtn,
} from '../profile/figmaAssets';
import { ChangePhoneModal } from './ChangePhoneModal';
import iconBuilding from '../../assets/icons/figma/boutique-building.svg';

function getInitials(label: string): string {
  const parts = (label || 'FR').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'FR').toUpperCase();
}

export const MerchantEditProfilePage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cachedUser = getStoredUser();
  const [formData, setFormData] = useState(() => ({
    shopName: cachedUser?.shop?.name || cachedUser?.fullName || '',
    managerName: cachedUser?.fullName || '',
    phone: cachedUser?.shop?.phone || cachedUser?.phoneE164 || '',
    city: cachedUser?.shop?.address || cachedUser?.preferences?.preferredLocation || '',
    email: cachedUser?.email || '',
  }));
  const [hasShop, setHasShop] = useState(() => Boolean(cachedUser?.shop));
  const [avatarUrl, setAvatarUrl] = useState(() => cachedUser?.avatarUrl || '');
  const [errorMessage, setErrorMessage] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPhoneModal, setShowPhoneModal] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const user = await getCurrentUser();
        if (mounted && user) {
          setHasShop(Boolean(user.shop));
          setAvatarUrl(user.avatarUrl || '');
          setFormData({
            shopName: user.shop?.name || user.fullName || '',
            managerName: user.fullName || '',
            phone: user.shop?.phone || user.phoneE164 || '',
            city: user.shop?.address || user.preferences?.preferredLocation || '',
            email: user.email || '',
          });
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

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMessage('');
    const body = new FormData();
    body.append('avatar', file);
    try {
      const res = await authFetch('/api/users/me/avatar', { method: 'POST', body });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message || data?.message || 'Impossible de téléverser la photo.');
      }
      if (data?.avatarUrl) {
        setAvatarUrl(data.avatarUrl);
      }
    } catch (err: any) {
      setErrorMessage(err?.message || 'Erreur lors du changement de photo.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMessage('');
    try {
      await updateUserProfile({ fullName: formData.managerName });
      if (hasShop) {
        await updateMyShop({
          name: formData.shopName,
          address: formData.city,
        });
      }
      setSavedSuccess(true);
      setTimeout(() => navigate('/merchant/account'), 1000);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Impossible d’enregistrer les modifications.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="max-w-[1120px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:14327"
      data-name="Desktop · Mon compte — Modifier le profil"
    >
      {/* En-tête Figma (1:14350) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:14350">
        <div data-node-id="1:14351">
          <BackButton label="Retour à mon compte" to="/merchant/account" className="mb-3" />
          <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:14353">
            Modifier le profil
          </h1>
          <p className="text-lg lg:text-[20px] text-[#0b2c25]/80 mt-1" data-node-id="1:14354">
            Mettez à jour les informations de votre compte commerçant
          </p>
        </div>

        <div className="flex items-center gap-4 pt-2" data-node-id="1:14355">
          <button
            type="button"
            onClick={() => navigate('/merchant/notifications')}
            className="relative size-[42px] rounded-full flex items-center justify-center cursor-pointer hover:bg-white/60 transition"
            aria-label="Notifications"
            title="Notifications"
            data-node-id="1:14356"
          >
            <img src={figmaHeaderBell} alt="" className="size-[22px] shrink-0" />
            <img src={figmaUnreadIndicator} alt="" className="absolute top-[8px] left-[27px] size-[7px]" />
          </button>
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            aria-label="Mon compte"
            title="Mon compte"
            className="flex size-[48px] shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full bg-[#0B2C25] border border-black/5 text-white font-bold text-sm shadow-xs transition hover:opacity-90"
            data-node-id="1:14357"
          >
            {avatarUrl ? (
              <img src={avatarUrl} alt="" className="size-full object-cover" />
            ) : (
              getInitials(formData.shopName || formData.managerName)
            )}
          </button>
        </div>
      </header>

      {errorMessage && (
        <div className="mb-6 p-4 rounded-2xl bg-[#fdecea] border border-[#f2b8b3] text-[#b3261e] text-sm">
          {errorMessage}
        </div>
      )}

      {savedSuccess && (
        <div className="mb-6 p-4 rounded-2xl bg-[#17664e] text-white flex items-center gap-3 animate-fade-in">
          <img src={figmaTickPill} alt="" className="size-5 shrink-0" />
          <p className="font-medium text-sm">Modifications enregistrées avec succès ! Redirection en cours...</p>
        </div>
      )}

      {/* Colonnes (1:14359) */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start" data-node-id="1:14359">
          {/* Colonne Gauche (7 cols) : Informations du profil (1:14360) */}
          <div
            className="lg:col-span-7 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14360"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14361">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center" data-node-id="1:14362">
                <img src={iconBuilding} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14364">
                Informations du profil
              </h2>
            </div>

            <div className="flex flex-col gap-4.5" data-node-id="1:14365">
              {/* Nom du commerce */}
              <div className="flex flex-col gap-2" data-node-id="1:14366">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14367">
                  Nom du commerce
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14368">
                  <img src={iconBuilding} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type="text"
                    required
                    value={formData.shopName}
                    onChange={(e) => setFormData({ ...formData, shopName: e.target.value })}
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14370"
                  />
                </div>
              </div>

              {/* Nom du responsable */}
              <div className="flex flex-col gap-2" data-node-id="1:14371">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14372">
                  Nom du responsable
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14373">
                  <img src={figmaUserCircleInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type="text"
                    required
                    value={formData.managerName}
                    onChange={(e) => setFormData({ ...formData, managerName: e.target.value })}
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14375"
                  />
                </div>
              </div>

              {/* Téléphone (vérifié via OTP Telegram) */}
              <div className="flex flex-col gap-2" data-node-id="1:14376">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14377">
                  Téléphone
                </label>
                <div className="bg-[#ebeee1] border border-[#e8ebdf] rounded-[14px] flex items-center justify-between px-4 py-3 gap-3" data-node-id="1:14378">
                  <div className="flex items-center min-w-0">
                    <img src={figmaPhoneInput} alt="" className="size-5 mr-3 shrink-0" />
                    <span className="text-[15px] text-[#0b2c25] truncate" data-node-id="1:14380">
                      {formData.phone || 'Non renseigné'}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPhoneModal(true)}
                    className="h-8 px-3.5 rounded-[10px] border border-[#78847f] bg-white text-xs font-semibold text-[#0b2c25] flex items-center gap-1.5 hover:bg-[#eef7ec] hover:border-[#17664e] cursor-pointer transition shrink-0"
                  >
                    <img src={figmaEditBtn} alt="" className="size-3.5" />
                    <span>Vérifier &amp; modifier</span>
                  </button>
                </div>
                <p className="text-xs text-[#0b2c25]/70 leading-normal">
                  Tout changement de numéro nécessite une vérification par code Telegram.
                </p>
              </div>

              {/* Ville */}
              <div className="flex flex-col gap-2" data-node-id="1:14381">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14382">
                  Ville / Adresse
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14383">
                  <img src={figmaLocationInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type="text"
                    required
                    value={formData.city}
                    onChange={(e) => setFormData({ ...formData, city: e.target.value })}
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14385"
                  />
                </div>
              </div>

              {/* Adresse e-mail (disabled avec caption) */}
              <div className="flex flex-col gap-2" data-node-id="1:14386">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14388">
                  Adresse e-mail
                </label>
                <div className="bg-[#ebeee1] border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 cursor-not-allowed opacity-90" data-node-id="1:14389">
                  <img src={figmaMailInput} alt="" className="size-5 mr-3 shrink-0" />
                  <span className="flex-1 text-[15px] text-[#0b2c25]" data-node-id="1:14391">
                    {formData.email || 'Non renseignée'}
                  </span>
                </div>
                <p className="text-xs text-[#0b2c25]/70 mt-1 leading-normal" data-node-id="1:14392">
                  Pour modifier votre adresse e-mail, utilisez « Modifier » dans la section Sécurité.
                </p>
              </div>
            </div>
          </div>

          {/* Colonne Droite (5 cols) : Photo du profil (1:14393) */}
          <div
            className="lg:col-span-5 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14393"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14394">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center" data-node-id="1:14395">
                <img src={figmaCameraEdit} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14397">
                Photo du profil
              </h2>
            </div>

            <div className="flex flex-col items-center gap-3.5 pt-2" data-node-id="1:14399">
              <div
                className="size-28 rounded-full bg-[#0B2C25] border-3 border-white flex items-center justify-center text-white font-bold text-3xl shadow-md overflow-hidden"
                data-node-id="1:14400"
              >
                {avatarUrl ? (
                  <img src={avatarUrl} alt="" className="size-full object-cover" />
                ) : (
                  getInitials(formData.shopName || formData.managerName)
                )}
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-[54px] px-6 bg-white border-[1.5px] border-[#0b2c25] rounded-[14px] text-[15px] font-medium text-[#0b2c25] hover:bg-[#eef7ec] flex items-center gap-2.5 cursor-pointer transition-all shadow-xs active:scale-95"
                data-node-id="1:14402"
              >
                <img src={figmaCameraEdit} alt="" className="size-4.5" />
                <span>Changer la photo</span>
              </button>

              <p className="text-xs text-[#0b2c25]/70" data-node-id="1:14405">
                JPG ou PNG · 2 Mo maximum
              </p>
            </div>
          </div>
        </div>

        {/* Actions Figma (1:14406) */}
        <div className="flex items-center justify-end gap-3.5 pt-2" data-node-id="1:14406">
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            className="h-[54px] px-[26px] bg-white border-[1.5px] border-[#0b2c25] rounded-[14px] text-[15px] font-medium text-[#0b2c25] hover:bg-stone-50 cursor-pointer transition-all"
            data-node-id="1:14407"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="h-[51px] px-[26px] bg-[#0b2c25] hover:bg-[#17664e] rounded-[14px] text-[15px] font-medium text-white flex items-center gap-2.5 cursor-pointer transition-all shadow-xs active:scale-95 disabled:opacity-50"
            data-node-id="1:14409"
          >
            <img src={figmaTickSave} alt="" className="size-4.5" />
            <span>Enregistrer les modifications</span>
          </button>
        </div>
      </form>

      <ChangePhoneModal
        isOpen={showPhoneModal}
        onClose={() => setShowPhoneModal(false)}
        currentPhone={formData.phone}
        onSuccess={async (verifiedPhone) => {
          setFormData((prev) => ({ ...prev, phone: verifiedPhone }));
          if (hasShop) {
            await updateMyShop({ phone: verifiedPhone }).catch(() => {});
          }
          await getCurrentUser().catch(() => {});
        }}
      />
    </div>
  );
};
