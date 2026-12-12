import React, { useEffect, useState } from 'react';
import { BackButton } from '../../components/ui';
import { useNavigate } from 'react-router-dom';
import { Eye, EyeOff } from '../../components/ui/DsIcons';
import { authFetch, getCurrentUser, getStoredUser } from '../auth/services/authService';
import {
  figmaHeaderBell,
  figmaUnreadIndicator,
  figmaMailInput,
  figmaLockInput,
  figmaTickSave,
  figmaTickPill,
} from '../profile/figmaAssets';
import iconInfo from '../../assets/icons/information-circle.svg';

function getInitials(label: string): string {
  const parts = (label || 'FR').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return (parts[0]?.slice(0, 2) || 'FR').toUpperCase();
}

export const MerchantChangeEmailPage: React.FC = () => {
  const navigate = useNavigate();

  const cachedUser = getStoredUser();
  const [currentEmail, setCurrentEmail] = useState(() => cachedUser?.email || '');
  const [userMeta, setUserMeta] = useState(() => ({
    avatarUrl: cachedUser?.avatarUrl || '',
    label: cachedUser?.shop?.name || cachedUser?.fullName || '',
  }));
  const [newEmail, setNewEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pwdUnlocked, setPwdUnlocked] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const [linkSent, setLinkSent] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    getCurrentUser()
      .then((user) => {
        if (!mounted || !user) return;
        if (user.email) setCurrentEmail(user.email);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail || !newEmail.includes('@')) {
      setError('Veuillez saisir une adresse e-mail valide.');
      return;
    }
    if (!password) {
      setError('Veuillez saisir votre mot de passe actuel.');
      return;
    }
    setError('');
    try {
      const res = await authFetch('/api/users/me/email/change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newEmail.trim(), currentPassword: password }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const errCode = data?.error?.code || data?.code;
        if (res.status === 409 || errCode === 'EMAIL_ALREADY_EXISTS') {
          throw new Error('Cette adresse e-mail est déjà associée à un autre compte.');
        }
        throw new Error(data?.error?.message || data?.message || 'Impossible de mettre à jour l’adresse e-mail.');
      }
      setLinkSent(true);
    } catch (err: any) {
      setError(err?.message || 'Impossible de mettre à jour l’adresse e-mail.');
    }
  };

  return (
    <div
      className="max-w-[1120px] mx-auto pb-16 font-poppins text-[#0B2C25]"
      data-node-id="1:14586"
      data-name="Desktop · Mon compte — Modifier l’e-mail"
    >
      {/* En-tête Figma (1:14609) */}
      <header className="flex items-start justify-between mb-8" data-node-id="1:14609">
        <div data-node-id="1:14610">
          <BackButton label="Retour à mon compte" to="/merchant/account" className="mb-3" />
          <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]" data-node-id="1:14612">
            Modifier l’adresse e-mail
          </h1>
          <p className="text-lg lg:text-[20px] text-[#0b2c25]/80 mt-1" data-node-id="1:14613">
            Nous vous enverrons un lien pour confirmer la nouvelle adresse
          </p>
        </div>

        <div className="flex items-center gap-4 pt-2" data-node-id="1:14614">
          <button
            type="button"
            onClick={() => navigate('/merchant/notifications')}
            className="relative size-[42px] rounded-full flex items-center justify-center cursor-pointer hover:bg-white/60 transition"
            aria-label="Notifications"
            title="Notifications"
            data-node-id="1:14615"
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
            data-node-id="1:14616"
          >
            {userMeta.avatarUrl ? (
              <img src={userMeta.avatarUrl} alt="" className="size-full object-cover" />
            ) : (
              getInitials(userMeta.label)
            )}
          </button>
        </div>
      </header>

      {linkSent && (
        <div className="mb-6 p-4 rounded-2xl bg-[#17664e] text-white flex items-center gap-3 animate-fade-in">
          <img src={figmaTickPill} alt="" className="size-5 shrink-0" />
          <p className="font-medium text-sm">
            Un code de confirmation a été envoyé à <strong>{newEmail}</strong>.
          </p>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 rounded-2xl bg-[#fdecea] border border-[#f2b8b3] text-[#b3261e] text-sm">
          {error}
        </div>
      )}

      {/* Grille des Colonnes (1:14618) */}
      <form onSubmit={handleSubmit} className="flex flex-col gap-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start" data-node-id="1:14618">
          {/* Colonne Gauche (7 cols) : Adresse e-mail (1:14619) */}
          <div
            className="lg:col-span-7 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14619"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14620">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center" data-node-id="1:14621">
                <img src={figmaMailInput} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14623">
                Adresse e-mail
              </h2>
            </div>

            <div className="flex flex-col gap-4.5" data-node-id="1:14624">
              {/* Adresse actuelle */}
              <div className="flex flex-col gap-2" data-node-id="1:14625">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14627">
                  Adresse actuelle
                </label>
                <div className="bg-[#ebeee1] border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 justify-between" data-node-id="1:14628">
                  <div className="flex items-center gap-3">
                    <img src={figmaMailInput} alt="" className="size-5 shrink-0" />
                    <span className="text-[15px] text-[#0b2c25]" data-node-id="1:14630">
                      {currentEmail || 'Non renseignée'}
                    </span>
                  </div>
                  <span className="bg-[#dbf0dd] text-[#17664e] font-semibold text-xs px-2.5 py-0.5 rounded-full" data-node-id="1:14631">
                    Active
                  </span>
                </div>
              </div>

              {/* Nouvelle adresse e-mail */}
              <div className="flex flex-col gap-2" data-node-id="1:14633">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14634">
                  Nouvelle adresse e-mail
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14635">
                  <img src={figmaMailInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="nouvelle.adresse@exemple.dz"
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14637"
                  />
                </div>
              </div>

              {/* Mot de passe actuel */}
              <div className="flex flex-col gap-2" data-node-id="1:14638">
                <label className="text-sm font-medium text-[#0b2c25]" data-node-id="1:14639">
                  Mot de passe actuel
                </label>
                <div className="bg-white border border-[#e8ebdf] rounded-[14px] flex items-center px-4 py-3.5 focus-within:border-[#17664e] focus-within:ring-2 focus-within:ring-[#17664e]/20 transition-all" data-node-id="1:14640">
                  <img src={figmaLockInput} alt="" className="size-5 mr-3 shrink-0" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="forsa_merchant_email_secret"
                    required
                    autoComplete="new-password"
                    readOnly={!pwdUnlocked}
                    onFocus={() => setPwdUnlocked(true)}
                    onPointerDown={() => setPwdUnlocked(true)}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Saisissez votre mot de passe actuel"
                    className="flex-1 outline-none text-[15px] text-[#0b2c25] bg-transparent"
                    data-node-id="1:14642"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-[#0b2c25]/60 hover:text-[#0b2c25] cursor-pointer"
                    aria-label="Afficher le mot de passe"
                  >
                    {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Colonne Droite (5 cols) : Comment ça marche ? (1:14645) */}
          <div
            className="lg:col-span-5 bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-7 shadow-xs flex flex-col gap-5.5"
            data-node-id="1:14645"
          >
            <div className="flex items-center gap-3.5 pb-2" data-node-id="1:14646">
              <div className="size-10 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center" data-node-id="1:14647">
                <img src={iconInfo} alt="" className="size-5" />
              </div>
              <h2 className="font-medium text-xl text-[#0b2c25]" data-node-id="1:14649">
                Comment ça marche ?
              </h2>
            </div>

            <div className="flex flex-col gap-3.5" data-node-id="1:14650">
              {/* Étape 1 */}
              <div className="flex items-start gap-3" data-node-id="1:14651">
                <div className="size-6 rounded-full bg-[#eef7ec] text-[#17664e] border border-[#dbf0dd] flex items-center justify-center font-semibold text-xs shrink-0 mt-0.5" data-node-id="1:14652">
                  1
                </div>
                <p className="text-xs text-[#0b2c25]/80 leading-relaxed" data-node-id="1:14654">
                  Saisissez la nouvelle adresse et votre mot de passe.
                </p>
              </div>

              {/* Étape 2 */}
              <div className="flex items-start gap-3" data-node-id="1:14655">
                <div className="size-6 rounded-full bg-[#eef7ec] text-[#17664e] border border-[#dbf0dd] flex items-center justify-center font-semibold text-xs shrink-0 mt-0.5" data-node-id="1:14656">
                  2
                </div>
                <p className="text-xs text-[#0b2c25]/80 leading-relaxed" data-node-id="1:14658">
                  Ouvrez le lien reçu sur la nouvelle adresse e-mail.
                </p>
              </div>

              {/* Étape 3 */}
              <div className="flex items-start gap-3" data-node-id="1:14659">
                <div className="size-6 rounded-full bg-[#eef7ec] text-[#17664e] border border-[#dbf0dd] flex items-center justify-center font-semibold text-xs shrink-0 mt-0.5" data-node-id="1:14660">
                  3
                </div>
                <p className="text-xs text-[#0b2c25]/80 leading-relaxed" data-node-id="1:14662">
                  Votre adresse est mise à jour. Le lien expire après 24 h.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Actions Figma (1:14663) */}
        <div className="flex items-center justify-end gap-3.5 pt-2" data-node-id="1:14663">
          <button
            type="button"
            onClick={() => navigate('/merchant/account')}
            className="h-[54px] px-[26px] bg-white border-[1.5px] border-[#0b2c25] rounded-[14px] text-[15px] font-medium text-[#0b2c25] hover:bg-stone-50 cursor-pointer transition-all"
            data-node-id="1:14664"
          >
            Annuler
          </button>
          <button
            type="submit"
            className="h-[51px] px-[26px] bg-[#0b2c25] hover:bg-[#17664e] rounded-[14px] text-[15px] font-medium text-white flex items-center gap-2.5 cursor-pointer transition-all shadow-xs"
            data-node-id="1:14666"
          >
            <img src={figmaTickSave} alt="" className="size-4.5" />
            <span>Envoyer le lien de confirmation</span>
          </button>
        </div>
      </form>
    </div>
  );
};
