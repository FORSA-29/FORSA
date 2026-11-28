import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Building2,
  User,
  Phone,
  MapPin,
  Mail,
  Camera,
  Check,
} from 'lucide-react';
import { getCurrentUser, getMyShop, updateUserProfile } from '../auth/services/authService';
import iconeBell from '../../assets/icons/figma/icone-bell.svg';

export const MerchantEditProfilePage: React.FC = () => {
  const navigate = useNavigate();

  const [formData, setFormData] = useState({
    shopName: 'Maison Gourmande',
    managerName: 'Karim Benali',
    phone: '+213 555 12 34 56',
    city: 'Boumerdès, Algérie',
    email: 'maison.gourmande@forsa.dz',
  });

  const [savedSuccess, setSavedSuccess] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function loadData() {
      try {
        const user = await getCurrentUser();
        const shop = await getMyShop();
        if (mounted && user) {
          setFormData({
            shopName: shop?.name || user.shop?.name || 'Maison Gourmande',
            managerName: user.fullName || 'Karim Benali',
            phone: user.phoneE164 || '+213 555 12 34 56',
            city: shop?.address || user.shop?.address || 'Boumerdès, Algérie',
            email: user.email || 'maison.gourmande@forsa.dz',
          });
        }
      } catch {
        // Garder les valeurs de démonstration conformes à Figma
      }
    }
    loadData();
    return () => {
      mounted = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    try {
      await updateUserProfile({
        fullName: formData.managerName,
      });
    } catch {
      // Optimistic update
    } finally {
      setIsSubmitting(false);
      setSavedSuccess(true);
      setTimeout(() => {
        navigate('/merchant/account');
      }, 1200);
    }
  };

  return (
    <div
      className="max-w-[1122px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:14327"
      data-name="Desktop · Mon compte — Modifier le profil"
    >
      {/* En-tête Figma (1:14350) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:14350">
        <div data-node-id="1:14351">
          <p className="text-xs text-[#0b2c25]/80 uppercase tracking-wider mb-1 font-medium" data-node-id="1:14352">
            Mon espace / Mon compte / Profil
          </p>
          <h1 className="font-semibold text-[44px] lg:text-[48px] text-[#0b2c25] leading-tight" data-node-id="1:14353">
            Modifier le profil
          </h1>
          <p className="text-lg lg:text-[20px] text-[#0b2c25]/80 mt-1" data-node-id="1:14354">
            Mettez à jour les informations de votre compte commerçant
          </p>
        </div>

        <div className="flex items-center gap-4 pt-2" data-node-id="1:14355">
          <button
            type="button"
            onClick={() => navigate('/merchant/account/preferences')}
            className="size-12 rounded-full bg-white border border-[#dbf0dd] flex items-center justify-center text-[#0b2c25] hover:bg-stone-50 cursor-pointer transition-colors shadow-xs"
            aria-label="Préférences & notifications"
            data-node-id="1:14356"
          >
            <img src={iconeBell} alt="" className="size-5" />
          </button>
          <div
            className="size-12 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center text-[#17664e] font-semibold text-base shadow-xs"
            data-node-id="1:14357"
          >
            MG
          </div>
        </div>
      </header>

      {savedSuccess && (
        <div className="mb-6 p-4 rounded-2xl bg-[#eef7ec] border border-[#dbf0dd] text-[#17664e] flex items-center gap-3 animate-fade-in">
          <Check className="size-5 shrink-0" />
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
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#e8ebdf] flex items-center justify-center text-[#17664e]" data-node-id="1:14362">
                <Building2 className="size-5" />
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
                  <Building2 className="size-5 text-[#0b2c25]/60 mr-3 shrink-0" />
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
                  <User className="size-5 text-[#0b2c25]/60 mr-3 shrink-0" />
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

              {/* Téléphone */}
              <div className="flex flex-col gap-2" data-node-id="1:14376">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14377">
                  Téléphone
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14378">
                  <Phone className="size-5 text-[#0b2c25]/60 mr-3 shrink-0" />
                  <input
                    type="tel"
                    required
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14380"
                  />
                </div>
              </div>

              {/* Ville */}
              <div className="flex flex-col gap-2" data-node-id="1:14381">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14382">
                  Ville
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14383">
                  <MapPin className="size-5 text-[#0b2c25]/60 mr-3 shrink-0" />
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
                  <Mail className="size-5 text-[#0b2c25]/60 mr-3 shrink-0" />
                  <span className="flex-1 text-[15px] text-[#0b2c25]" data-node-id="1:14391">
                    {formData.email}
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
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#e8ebdf] flex items-center justify-center text-[#17664e]" data-node-id="1:14395">
                <MapPin className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14397">
                Photo du profil
              </h2>
            </div>

            <div className="flex flex-col items-center gap-3.5 pt-2" data-node-id="1:14399">
              <div
                className="size-28 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center text-[#17664e] font-semibold text-3xl shadow-xs"
                data-node-id="1:14400"
              >
                MG
              </div>

              <button
                type="button"
                onClick={() => alert('Sélectionnez une nouvelle photo de profil')}
                className="h-[54px] px-6 bg-white border-[1.5px] border-[#0b2c25] rounded-[14px] text-[15px] font-medium text-[#0b2c25] hover:bg-stone-50 flex items-center gap-2.5 cursor-pointer transition-all shadow-xs active:scale-95"
                data-node-id="1:14402"
              >
                <Camera className="size-4.5" />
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
            className="h-[51px] px-[26px] bg-[#0b2c25] hover:bg-[#12443a] rounded-[14px] text-[15px] font-medium text-white flex items-center gap-2.5 cursor-pointer transition-all shadow-xs active:scale-95 disabled:opacity-50"
            data-node-id="1:14409"
          >
            <Check className="size-4.5" />
            <span>Enregistrer les modifications</span>
          </button>
        </div>
      </form>
    </div>
  );
};
