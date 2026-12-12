import React, { useEffect, useState } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import { getCurrentUser, getStoredUser, updateUserPassword } from '../auth/services/authService';
import {
  Check,
  Eye,
  EyeOff,
} from '../../components/ui/DsIcons';
import {
  figmaHeaderBell,
  figmaUnreadIndicator,
  figmaLockInput,
  figmaSecurityCheck,
  figmaTickSave,
  figmaTickPill,
} from '../profile/figmaAssets';
import iconBuilding from '../../assets/icons/figma/boutique-building.svg';

function getInitials(label: string): string {
  const parts = (label || 'FR').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'FR').toUpperCase();
}

export const MerchantPasswordPage: React.FC = () => {
  const navigate = useNavigate();

  const cachedUser = getStoredUser();
  const [currentPassword, setCurrentPassword] = useState('');
  const [pwdUnlocked, setPwdUnlocked] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [userMeta, setUserMeta] = useState(() => ({
    avatarUrl: cachedUser?.avatarUrl || '',
    label: cachedUser?.shop?.name || cachedUser?.fullName || '',
  }));

  useEffect(() => {
    let mounted = true;
    getCurrentUser()
      .then((user) => {
        if (!mounted || !user) return;
        setUserMeta({
          avatarUrl: user.avatarUrl || '',
          label: user.shop?.name || user.fullName || '',
        });
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  // Validation rules
  const hasMinLength = newPassword.length >= 8;
  const hasUpperAndLower = /[a-z]/.test(newPassword) && /[A-Z]/.test(newPassword);
  const hasDigit = /\d/.test(newPassword);
  const hasSpecial = /[^A-Za-z0-9]/.test(newPassword);

  const passedCount = [hasMinLength, hasUpperAndLower, hasDigit, hasSpecial].filter(Boolean).length;

  let strengthLabel = 'Faible';
  let strengthColor = 'text-red-500';
  if (passedCount >= 4) {
    strengthLabel = 'Fort';
    strengthColor = 'text-[#17664e]';
  } else if (passedCount >= 2) {
    strengthLabel = 'Moyen';
    strengthColor = 'text-amber-600';
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!currentPassword) {
      setError('Veuillez saisir votre mot de passe actuel.');
      return;
    }
    if (passedCount < 3) {
      setError('Le nouveau mot de passe ne respecte pas les critères de sécurité requis.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Les mots de passe ne correspondent pas.');
      return;
    }

    setLoading(true);
    try {
      await updateUserPassword({ currentPassword, newPassword });
      setSuccess(true);
      setTimeout(() => {
        navigate('/merchant/account');
      }, 1500);
    } catch (err: any) {
      setError(err.message || 'Impossible de mettre à jour le mot de passe.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="max-w-[1120px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:14493"
      data-name="Desktop · Mon compte — Mot de passe"
    >
      {/* En-tête Figma (1:14516) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:14516">
        <div data-node-id="1:14517">
          <BackButton label="Retour à mon compte" to="/merchant/account" className="mb-3" />
          <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:14519">
            Changer le mot de passe
          </h1>
          <p className="text-lg lg:text-[20px] text-[#0b2c25]/80 mt-1" data-node-id="1:14520">
            Choisissez un mot de passe que vous n’utilisez nulle part ailleurs
          </p>
        </div>

        <div className="flex items-center gap-4 pt-2" data-node-id="1:14521">
          <button
            type="button"
            onClick={() => navigate('/merchant/notifications')}
            className="relative size-[42px] rounded-full flex items-center justify-center cursor-pointer hover:bg-white/60 transition"
            aria-label="Notifications"
            title="Notifications"
            data-node-id="1:14522"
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
            data-node-id="1:14523"
          >
            {userMeta.avatarUrl ? (
              <img src={userMeta.avatarUrl} alt="" className="size-full object-cover" />
            ) : (
              getInitials(userMeta.label)
            )}
          </button>
        </div>
      </header>

      {success && (
        <div className="mb-6 p-4 rounded-2xl bg-[#17664e] text-white flex items-center gap-3">
          <img src={figmaTickPill} alt="" className="size-5 shrink-0" />
          <p className="font-medium text-sm">
            Votre mot de passe a été modifié avec succès ! Redirection en cours...
          </p>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 rounded-2xl bg-[#fdecea] border border-[#f2b8b3] text-[#b3261e] text-sm">
          {error}
        </div>
      )}

      {/* Grille des 2 colonnes (1:14525) */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start" data-node-id="1:14525">
          {/* Colonne Gauche (7 cols) : Carte Mot de passe (1:14526) */}
          <div
            className="lg:col-span-7 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14526"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14527">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center">
                <img src={iconBuilding} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14530">
                Mot de passe
              </h2>
            </div>

            <div className="flex flex-col gap-4.5" data-node-id="1:14531">
              {/* Mot de passe actuel */}
              <div className="flex flex-col gap-2" data-node-id="1:14532">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14533">
                  Mot de passe actuel
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14534">
                  <img src={figmaLockInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type={showCurrent ? 'text' : 'password'}
                    name="forsa_merchant_pwd_current"
                    required
                    autoComplete="new-password"
                    readOnly={!pwdUnlocked}
                    onFocus={() => setPwdUnlocked(true)}
                    onPointerDown={() => setPwdUnlocked(true)}
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Saisissez votre mot de passe actuel"
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14536"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrent(!showCurrent)}
                    className="text-[#0b2c25]/60 hover:text-[#0b2c25] cursor-pointer"
                    aria-label="Afficher le mot de passe"
                  >
                    {showCurrent ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                  </button>
                </div>
              </div>

              {/* Nouveau mot de passe */}
              <div className="flex flex-col gap-2" data-node-id="1:14538">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14539">
                  Nouveau mot de passe
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14540">
                  <img src={figmaLockInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type={showNew ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Nouveau mot de passe"
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14542"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNew(!showNew)}
                    className="text-[#0b2c25]/60 hover:text-[#0b2c25] cursor-pointer"
                    aria-label="Afficher le nouveau mot de passe"
                  >
                    {showNew ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                  </button>
                </div>
              </div>

              {/* Force du mot de passe (1:14544) */}
              <div className="flex items-center gap-2.5 pt-0.5" data-node-id="1:14544">
                <div className="flex flex-1 gap-1.5 items-center" data-node-id="1:14545">
                  <div className={`flex-1 h-1.5 rounded-full transition-colors ${passedCount >= 1 ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'}`} />
                  <div className={`flex-1 h-1.5 rounded-full transition-colors ${passedCount >= 2 ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'}`} />
                  <div className={`flex-1 h-1.5 rounded-full transition-colors ${passedCount >= 3 ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'}`} />
                  <div className={`flex-1 h-1.5 rounded-full transition-colors ${passedCount >= 4 ? 'bg-[#17664e]' : 'bg-[#d9d9d9]'}`} />
                </div>
                <span className={`text-[11px] font-semibold ${strengthColor} min-w-[36px] text-right`} data-node-id="1:14550">
                  {strengthLabel}
                </span>
              </div>

              {/* Confirmer le nouveau mot de passe */}
              <div className="flex flex-col gap-2" data-node-id="1:14551">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14552">
                  Confirmer le nouveau mot de passe
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14553">
                  <img src={figmaLockInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type={showConfirm ? 'text' : 'password'}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Confirmer le mot de passe"
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14555"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm(!showConfirm)}
                    className="text-[#0b2c25]/60 hover:text-[#0b2c25] cursor-pointer"
                    aria-label="Afficher la confirmation du mot de passe"
                  >
                    {showConfirm ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Colonne Droite (5 cols) : Carte Règles de sécurité (1:14557) */}
          <div
            className="lg:col-span-5 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14557"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14558">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center">
                <img src={figmaSecurityCheck} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14561">
                Règles de sécurité
              </h2>
            </div>

            <div className="bg-[#fffaf0] border border-[#e8ebdf] rounded-[16px] px-4 py-3.5 flex flex-col gap-2" data-node-id="1:14563">
              {/* Règle 1 */}
              <div className="flex items-center gap-2.5 py-1" data-node-id="1:14564">
                <div className={`size-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${hasMinLength ? 'bg-[#dbf0dd] text-[#17664e]' : 'bg-stone-200 text-stone-400'}`}>
                  <Check className="size-3" strokeWidth={3} />
                </div>
                <span className="text-xs font-medium text-[#0b2c25]" data-node-id="1:14567">
                  8 caractères minimum
                </span>
              </div>

              {/* Règle 2 */}
              <div className="flex items-center gap-2.5 py-1" data-node-id="1:14568">
                <div className={`size-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${hasUpperAndLower ? 'bg-[#dbf0dd] text-[#17664e]' : 'bg-stone-200 text-stone-400'}`}>
                  <Check className="size-3" strokeWidth={3} />
                </div>
                <span className="text-xs font-medium text-[#0b2c25]" data-node-id="1:14571">
                  Une majuscule et une minuscule
                </span>
              </div>

              {/* Règle 3 */}
              <div className="flex items-center gap-2.5 py-1" data-node-id="1:14572">
                <div className={`size-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${hasDigit ? 'bg-[#dbf0dd] text-[#17664e]' : 'bg-stone-200 text-stone-400'}`}>
                  <Check className="size-3" strokeWidth={3} />
                </div>
                <span className="text-xs font-medium text-[#0b2c25]" data-node-id="1:14575">
                  Au moins un chiffre
                </span>
              </div>

              {/* Règle 4 */}
              <div className="flex items-center gap-2.5 py-1" data-node-id="1:14576">
                <div className={`size-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${hasSpecial ? 'bg-[#dbf0dd] text-[#17664e]' : 'bg-stone-200 text-stone-400'}`}>
                  <Check className="size-3" strokeWidth={3} />
                </div>
                <span className="text-xs font-medium text-[#0b2c25]" data-node-id="1:14579">
                  Un caractère spécial (! @ # …)
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Actions Figma (1:14580) */}
        <div className="flex items-center justify-end gap-3.5 pt-2" data-node-id="1:14580">
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            className="h-[54px] px-[26px] bg-white border-[1.5px] border-[#0b2c25] rounded-[14px] text-[15px] font-medium text-[#0b2c25] hover:bg-stone-50 cursor-pointer transition-all"
            data-node-id="1:14581"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={loading}
            className="h-[51px] px-[26px] bg-[#0b2c25] hover:bg-[#17664e] rounded-[14px] text-[15px] font-medium text-white flex items-center gap-2.5 cursor-pointer transition-all shadow-xs disabled:opacity-50"
            data-node-id="1:14583"
          >
            <img src={figmaTickSave} alt="" className="size-4.5" />
            <span>Modifier le mot de passe</span>
          </button>
        </div>
      </form>
    </div>
  );
};
