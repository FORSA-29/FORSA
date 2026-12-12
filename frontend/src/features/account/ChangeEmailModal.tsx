import React, { useState } from 'react';
import { Mail, CheckCircle2, X, Send, Loader2 } from '../../components/ui/DsIcons';
import {
  authFetch,
  verifyEmailCode,
  resendEmailCode,
} from '../auth/services/authService';

interface ChangeEmailModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentEmail: string;
  onSuccess: (newEmail: string) => void;
}

export const ChangeEmailModal: React.FC<ChangeEmailModalProps> = ({
  isOpen,
  onClose,
  currentEmail,
  onSuccess,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [newEmail, setNewEmail] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [pwdUnlocked, setPwdUnlocked] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendStatus, setResendStatus] = useState('');

  if (!isOpen) return null;

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail || !newEmail.includes('@')) {
      setError('Veuillez renseigner une adresse e-mail valide.');
      return;
    }
    if (!currentPassword) {
      setError('Veuillez saisir votre mot de passe actuel.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      const res = await authFetch('/api/users/me/email/change', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: newEmail.trim(), currentPassword }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const errCode = data?.error?.code || data?.code;
        if (res.status === 409 || errCode === 'EMAIL_ALREADY_EXISTS') {
          throw new Error('Cette adresse e-mail est déjà associée à un autre compte.');
        }
        throw new Error(data?.error?.message || data?.message || 'Erreur lors de l’envoi de la demande.');
      }
      setStep(2);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors de l’envoi de la demande.');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (otpCode.length < 6) {
      setError('Le code de confirmation doit comporter 6 chiffres.');
      return;
    }
    setError('');
    setLoading(true);
    try {
      await verifyEmailCode(otpCode);
      setStep(3);
      setTimeout(() => {
        onSuccess(newEmail);
        handleClose();
      }, 1500);
    } catch (err: any) {
      setError(err?.message || 'Code de vérification invalide ou expiré.');
    } finally {
      setLoading(false);
    }
  };

  const handleResendCode = async () => {
    setError('');
    try {
      await resendEmailCode();
      setResendStatus('Nouveau code envoyé par e-mail.');
      setTimeout(() => setResendStatus(''), 4000);
    } catch (err: any) {
      setError(err?.message || 'Erreur lors du renvoi du code.');
    }
  };

  const handleClose = () => {
    setStep(1);
    setNewEmail('');
    setCurrentPassword('');
    setPwdUnlocked(false);
    setOtpCode('');
    setError('');
    setResendStatus('');
    setLoading(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs font-poppins"
      data-node-id="994:15622"
      data-name="Desktop · Modal — Changer d’e-mail"
    >
      <div className="bg-white border-[1.5px] border-[#dbf0dd] rounded-[24px] p-6 sm:p-8 max-w-md w-full shadow-xl relative animate-scale-in">
        {/* Close button */}
        <button
          type="button"
          onClick={handleClose}
          className="absolute top-5 right-5 text-stone-400 hover:text-stone-700 cursor-pointer p-1"
          aria-label="Fermer"
        >
          <X className="size-5" />
        </button>

        {/* Header */}
        <div className="flex items-center gap-3 mb-6">
          <div className="size-11 rounded-full bg-[#eef7ec] border border-[#dbf0dd] flex items-center justify-center text-[#17664e]">
            <Mail className="size-5" />
          </div>
          <div>
            <h3 className="font-semibold text-xl text-[#0b2c25]">
              Changer d’adresse e-mail
            </h3>
            <p className="text-xs text-[#0b2c25]/70">
              Étape {step} sur 2 · Vérification sécurisée
            </p>
          </div>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-[#fdecea] border border-[#f2b8b3] text-[#b3261e] text-xs">
            {error}
          </div>
        )}

        {resendStatus && (
          <div className="mb-4 p-3 rounded-xl bg-[#eef7ec] border border-[#dbf0dd] text-[#17664e] text-xs">
            {resendStatus}
          </div>
        )}

        {/* Step 1: Input new email */}
        {step === 1 && (
          <form onSubmit={handleSendOtp} className="flex flex-col gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#0b2c25] mb-1">
                Adresse e-mail actuelle
              </label>
              <div className="px-3.5 py-2.5 rounded-xl bg-[#ebeee1] text-xs text-[#0b2c25] font-medium">
                {currentEmail || 'Aucune adresse e-mail'}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#0b2c25] mb-1">
                Nouvelle adresse e-mail *
              </label>              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="nouvelle.adresse@exemple.dz"
                className="w-full h-11 px-3.5 rounded-xl border border-[#dbf0dd] focus:border-[#17664e] focus:ring-2 focus:ring-[#17664e]/20 outline-none text-sm transition-all text-[#0b2c25]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#0b2c25] mb-1">
                Mot de passe actuel *
              </label>
              <input
                type="password"
                name="forsa_modal_email_secret"
                required
                autoComplete="new-password"
                readOnly={!pwdUnlocked}
                onFocus={() => setPwdUnlocked(true)}
                onPointerDown={() => setPwdUnlocked(true)}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Votre mot de passe actuel"
                className="w-full h-11 px-3.5 rounded-xl border border-[#dbf0dd] focus:border-[#17664e] focus:ring-2 focus:ring-[#17664e]/20 outline-none text-sm transition-all text-[#0b2c25]"
              />
            </div>

            <p className="text-xs text-[#0b2c25]/65">
              Un code de vérification à 6 chiffres vous sera envoyé par e-mail pour valider la propriété de cette adresse.
            </p>

            <div className="flex items-center justify-end gap-3 mt-4 pt-3 border-t border-stone-100">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl text-xs font-medium text-[#0b2c25] hover:bg-stone-50 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-5 py-2.5 rounded-xl bg-[#0b2c25] hover:bg-[#12443a] text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                {loading ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                <span>Envoyer le code</span>
              </button>
            </div>
          </form>
        )}

        {/* Step 2: Input OTP */}
        {step === 2 && (
          <form onSubmit={handleVerifyOtp} className="flex flex-col gap-4">
            <div className="p-3 rounded-xl bg-[#eef7ec] border border-[#dbf0dd] text-xs text-[#17664e]">
              Code envoyé à <strong>{newEmail}</strong>. Veuillez saisir le code à 6 chiffres.
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-[#0b2c25] mb-1">
                Code de vérification (6 chiffres) *
              </label>
              <input
                type="text"
                maxLength={6}
                required
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                placeholder="123456"
                className="w-full h-12 px-3.5 rounded-xl border border-[#dbf0dd] focus:border-[#17664e] focus:ring-2 focus:ring-[#17664e]/20 outline-none text-center font-mono text-xl tracking-widest transition-all text-[#0b2c25]"
              />
            </div>

            <div className="flex items-center justify-between text-xs text-[#0b2c25]/75">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="hover:underline cursor-pointer"
              >
                Modifier l’adresse
              </button>
              <button
                type="button"
                onClick={handleResendCode}
                className="text-[#17664e] font-semibold hover:underline cursor-pointer"
              >
                Renvoyer le code
              </button>
            </div>

            <div className="flex items-center justify-end gap-3 mt-4 pt-3 border-t border-stone-100">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl text-xs font-medium text-[#0b2c25] hover:bg-stone-50 cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={loading}
                className="px-5 py-2.5 rounded-xl bg-[#0b2c25] hover:bg-[#12443a] text-white text-xs font-medium flex items-center gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
              >
                {loading ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                <span>Valider le changement</span>
              </button>
            </div>
          </form>
        )}

        {/* Step 3: Success */}
        {step === 3 && (
          <div className="flex flex-col items-center py-6 text-center">
            <CheckCircle2 className="size-14 text-[#17664e] mb-3 animate-bounce" />
            <h4 className="font-semibold text-lg text-[#0b2c25] mb-1">
              Adresse e-mail mise à jour !
            </h4>
            <p className="text-xs text-[#0b2c25]/70">
              Votre nouvelle adresse <strong>{newEmail}</strong> est maintenant vérifiée et active.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
