import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import phoneIcon from '../../assets/icons/input-phone.svg';
import arrowRightIcon from '../../assets/icons/arrow-right.svg';
import checkmarkIcon from '../../assets/icons/checkmark-circle-02.svg';
import {
  startPhoneChange,
  verifyPhoneChange,
  startAddPhone,
  getTelegramChallengeStatus,
  getStoredUser,
} from '../auth/services/authService';

type Step = 'SEND_CODE' | 'OTP' | 'NEW_PHONE' | 'INPUT' | 'TELEGRAM_LINK' | 'SUCCESS';

export const ChangePhonePage: React.FC = () => {
  const navigate = useNavigate();
  const user = getStoredUser();
  // Sans numéro actuel : ajout direct (aucun code sur un « Telegram actuel »).
  // Avec numéro : changement dans l'ordre demandé —
  // 1) elle écrit le code reçu sur son Telegram actuel,
  // 2) elle modifie/écrit le nouveau numéro,
  // 3) elle confirme le nouveau numéro sur Telegram (nouveau code/partage).
  const hasCurrentPhone = Boolean(user?.phoneE164?.trim());
  const initialStep: Step = hasCurrentPhone ? 'SEND_CODE' : 'INPUT';

  const [step, setStep] = useState<Step>(initialStep);
  const [newPhone, setNewPhone] = useState('');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [step2ChallengeId, setStep2ChallengeId] = useState<string | null>(null);
  const [deepLink, setDeepLink] = useState<string | null>(null);
  const [otp, setOtp] = useState(['', '', '', '', '', '']);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetToStart = () => {
    setOtp(['', '', '', '', '', '']);
    setChallengeId(null);
    setStep2ChallengeId(null);
    setDeepLink(null);
    setStep(initialStep);
  };

  // Polling de la liaison Telegram du (nouveau) numéro : VERIFIED = terminé.
  useEffect(() => {
    if (step !== 'TELEGRAM_LINK' || !step2ChallengeId) return;
    const timer = setInterval(async () => {
      try {
        const res = await getTelegramChallengeStatus(step2ChallengeId);
        if (res.status === 'VERIFIED') {
          clearInterval(timer);
          setStep('SUCCESS');
          setTimeout(() => navigate('/profile'), 2000);
        } else if (res.status === 'FAILED' || res.status === 'EXPIRED') {
          clearInterval(timer);
          setError('La confirmation Telegram a échoué ou expiré. Veuillez recommencer.');
          resetToStart();
        }
      } catch {
        // erreur réseau temporaire : continuer le polling
      }
    }, 2000);
    return () => clearInterval(timer);
    // resetToStart/initialStep sont stables pour cette page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, step2ChallengeId, navigate]);

  const normalizePhone = (raw: string): string | null => {
    const match = raw.replace(/[\s.\-()]/g, '').match(/^(?:\+213|00213|0)?([567]\d{8})$/);
    return match ? `+213${match[1]}` : null;
  };

  // Étape 1 (changement) : envoyer le code sur le Telegram ACTUEL uniquement.
  const handleSendCurrentCode = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await startPhoneChange();
      setChallengeId(res.challengeId);
      setStep('OTP');
    } catch (err: any) {
      setError(err?.message || "Impossible d'envoyer le code sur votre Telegram actuel.");
    } finally {
      setLoading(false);
    }
  };

  // Ajout (aucun numéro) : elle écrit son numéro, puis le vérifie sur Telegram.
  const handleAddPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizePhone(newPhone);
    if (!normalized) {
      setError('Numéro de mobile algérien invalide (05/06/07 XX XX XX XX, +213…).');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await startAddPhone(normalized);
      setNewPhone(normalized);
      setStep2ChallengeId(res.step2ChallengeId);
      setDeepLink(res.deepLink);
      setStep('TELEGRAM_LINK');
    } catch (err: any) {
      setError(
        err.code === 'PHONE_ALREADY_EXISTS' || err.status === 409
          ? 'Ce numéro est déjà associé à un autre compte (1 personne = 1 numéro).'
          : err?.message || 'Numéro invalide ou déjà utilisé.'
      );
    } finally {
      setLoading(false);
    }
  };

  // Étape 2+3 (changement) : nouveau numéro saisi APRÈS le code actuel,
  // vérification code+nouveau numéro, puis confirmation du nouveau numéro.
  const handleConfirmNewPhone = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = otp.join('');
    if (code.length !== 6 || !challengeId) {
      setError('Session expirée. Veuillez recommencer.');
      resetToStart();
      return;
    }
    const normalized = normalizePhone(newPhone);
    if (!normalized) {
      setError('Nouveau numéro de mobile algérien invalide (05/06/07 XX XX XX XX, +213…).');
      return;
    }
    if (normalized === user?.phoneE164) {
      setError('Le nouveau numéro doit être différent de votre numéro actuel.');
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await verifyPhoneChange(challengeId, code, normalized);
      setNewPhone(normalized);
      setStep2ChallengeId(data.step2ChallengeId);
      setDeepLink(data.deepLink);
      setStep('TELEGRAM_LINK');
    } catch (err: any) {
      if (err.code === 'PHONE_ALREADY_EXISTS' || err.code === 'PHONE_ALREADY_IN_USE' || err.status === 409) {
        // 1 personne = 1 numéro : rester sur la saisie du nouveau numéro.
        setError('Ce numéro est déjà associé à un autre compte (1 personne = 1 numéro).');
      } else {
        // Code actuel invalide/expiré : revenir à l'étape du code.
        setError(err?.message || 'Code erroné ou expiré. Veuillez réessayer.');
        setStep('OTP');
      }
    } finally {
      setLoading(false);
    }
  };

  // Le code actuel est seulement SAISI ici ; il n'est vérifié qu'avec le
  // nouveau numéro (étape suivante), conformément à l'ordre du flux.
  const goToNewPhoneStep = (code: string) => {
    if (code.length === 6) {
      setError(null);
      setStep('NEW_PHONE');
    }
  };

  const handleOtpChange = (index: number, val: string) => {
    const multiDigits = val.replace(/\D/g, '');
    if (val.length > 1 && multiDigits.length > 1) {
      const sliced = multiDigits.slice(0, 6);
      const updated = ['', '', '', '', '', ''];
      sliced.split('').forEach((d, i) => {
        updated[i] = d;
      });
      setOtp(updated);
      document.getElementById(`change-phone-otp-${Math.min(sliced.length - 1, 5)}`)?.focus();
      goToNewPhoneStep(sliced);
      return;
    }

    const clean = multiDigits.slice(-1);
    const updated = [...otp];
    updated[index] = clean;
    setOtp(updated);

    if (clean && index < 5) {
      document.getElementById(`change-phone-otp-${index + 1}`)?.focus();
    }
    const joined = updated.join('');
    if (clean && joined.length === 6) {
      goToNewPhoneStep(joined);
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const updated = ['', '', '', '', '', ''];
    pasted.split('').forEach((d, i) => {
      updated[i] = d;
    });
    setOtp(updated);
    document.getElementById(`change-phone-otp-${Math.min(pasted.length - 1, 5)}`)?.focus();
    goToNewPhoneStep(pasted);
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      document.getElementById(`change-phone-otp-${index - 1}`)?.focus();
    }
  };

  return (
    <div className="bg-[#fffaf0] min-h-screen flex flex-col items-center justify-start font-poppins selection:bg-[#17664e] selection:text-white">
      <div className="w-full max-w-lg bg-white border border-[#dbf0dd] rounded-[24px] p-6 sm:p-8 shadow-sm flex flex-col gap-6 mt-4 sm:mt-10">
        {step === 'SEND_CODE' && (
          <>
            <div className="flex flex-col gap-1 text-center">
              <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]">
                Changer de numéro de téléphone
              </h1>
              <p className="text-sm text-[rgba(11,44,37,0.65)]">
                Numéro actuel : <strong className="text-[#0b2c25]">{user?.phoneE164}</strong>
              </p>
              <p className="text-sm text-[rgba(11,44,37,0.65)]">
                1. Écrivez le code reçu sur votre Telegram actuel.
                <br />
                2. Modifiez le numéro : écrivez votre nouveau numéro.
                <br />
                3. Confirmez le nouveau numéro sur Telegram.
              </p>
            </div>

            {error && (
              <div className="bg-[#fdecea] border border-[#b22222]/20 text-[#b22222] text-xs sm:text-sm rounded-xl p-3 w-full text-center">
                {error}
              </div>
            )}

            <button
              type="button"
              onClick={handleSendCurrentCode}
              disabled={loading}
              className="bg-[#0b2c25] hover:bg-[#17664e] text-white font-medium text-sm rounded-xl h-12 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
            >
              <span>{loading ? 'Envoi...' : 'Envoyer le code sur mon Telegram actuel'}</span>
              <img src={arrowRightIcon} alt="" className="size-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/profile')}
              className="w-full h-12 rounded-xl border border-[rgba(11,44,37,0.3)] text-[#0b2c25] font-medium text-sm hover:bg-stone-50 transition cursor-pointer"
            >
              Annuler
            </button>
          </>
        )}

        {step === 'INPUT' && (
          <>
            <div className="flex flex-col gap-1 text-center">
              <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]">
                Ajouter un numéro de téléphone
              </h1>
              <p className="text-sm text-[rgba(11,44,37,0.65)]">
                Aucun numéro associé à votre compte : écrivez votre numéro, puis vérifiez-le sur Telegram.
              </p>
            </div>

            {error && (
              <div className="bg-[#fdecea] border border-[#b22222]/20 text-[#b22222] text-xs sm:text-sm rounded-xl p-3 w-full text-center">
                {error}
              </div>
            )}

            <form onSubmit={handleAddPhone} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#0b2c25]">
                  Numéro de téléphone (+213)
                </label>
                <div className="flex items-center gap-3 border border-[rgba(11,44,37,0.22)] focus-within:border-[#17664e] rounded-xl px-4 h-12 bg-white transition">
                  <img src={phoneIcon} alt="" className="size-5 opacity-60" />
                  <input
                    type="tel"
                    required
                    placeholder="05 50 12 34 56"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    className="flex-1 bg-transparent border-none outline-none text-sm text-[#0b2c25]"
                  />
                </div>
                <p className="text-xs text-[rgba(11,44,37,0.6)]">
                  Unique : 1 personne = 1 numéro. Vous le confirmerez ensuite dans Telegram.
                </p>
              </div>

              <div className="flex flex-col gap-3 pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="bg-[#0b2c25] hover:bg-[#17664e] text-white font-medium text-sm rounded-xl h-12 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <span>{loading ? 'Envoi...' : 'Vérifier ce numéro sur Telegram'}</span>
                  <img src={arrowRightIcon} alt="" className="size-4" />
                </button>

                <button
                  type="button"
                  onClick={() => navigate('/profile')}
                  className="w-full h-12 rounded-xl border border-[rgba(11,44,37,0.3)] text-[#0b2c25] font-medium text-sm hover:bg-stone-50 transition cursor-pointer"
                >
                  Annuler
                </button>
              </div>
            </form>
          </>
        )}

        {step === 'OTP' && (
          <div className="flex flex-col gap-5 items-center text-center">
            <h2 className="font-semibold text-[#0b2c25] text-2xl">
              Étape 1 — Code de confirmation
            </h2>
            <p className="text-sm text-[rgba(11,44,37,0.65)]">
              Écrivez le code à 6 chiffres envoyé sur votre compte Telegram actuel
              (celui lié au <strong className="text-[#0b2c25]">{user?.phoneE164}</strong>).
              Ensuite, vous modifierez le numéro.
            </p>

            {error && (
              <div className="bg-[#fdecea] border border-[#b22222]/20 text-[#b22222] text-xs sm:text-sm rounded-xl p-3 w-full text-center">
                {error}
              </div>
            )}

            <div className="flex gap-2 justify-center w-full">
              {otp.map((d, idx) => (
                <input
                  key={idx}
                  id={`change-phone-otp-${idx}`}
                  type="text"
                  inputMode="numeric"
                  autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                  value={d}
                  onChange={(e) => handleOtpChange(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  onPaste={handleOtpPaste}
                  className="size-11 sm:size-12 text-center text-xl font-bold bg-white border border-[rgba(11,44,37,0.22)] focus:border-2 focus:border-[#17664e] rounded-xl text-[#0b2c25] focus:outline-none transition"
                />
              ))}
            </div>

            <button
              type="button"
              onClick={() => goToNewPhoneStep(otp.join(''))}
              disabled={otp.join('').length !== 6}
              className="w-full bg-[#0b2c25] hover:bg-[#17664e] text-white font-medium text-sm rounded-xl h-12 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50 mt-2"
            >
              <span>Continuer : écrire le nouveau numéro</span>
            </button>
          </div>
        )}

        {step === 'NEW_PHONE' && (
          <>
            <div className="flex flex-col gap-1 text-center">
              <h1 className="text-[26px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0b2c25]">
                Étape 2 — Votre nouveau mobile
              </h1>
              <p className="text-sm text-[rgba(11,44,37,0.65)]">
                Modifiez le numéro : écrivez votre nouveau numéro algérien.
                Ensuite, vous le confirmerez sur Telegram avec le nouveau code/partage.
              </p>
            </div>

            {error && (
              <div className="bg-[#fdecea] border border-[#b22222]/20 text-[#b22222] text-xs sm:text-sm rounded-xl p-3 w-full text-center">
                {error}
              </div>
            )}

            <form onSubmit={handleConfirmNewPhone} className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold text-[#0b2c25]">
                  Nouveau numéro (+213)
                </label>
                <div className="flex items-center gap-3 border border-[rgba(11,44,37,0.22)] focus-within:border-[#17664e] rounded-xl px-4 h-12 bg-white transition">
                  <img src={phoneIcon} alt="" className="size-5 opacity-60" />
                  <input
                    type="tel"
                    required
                    placeholder="05 50 12 34 56"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    className="flex-1 bg-transparent border-none outline-none text-sm text-[#0b2c25]"
                  />
                </div>
              </div>

              <div className="flex flex-col gap-3 pt-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="bg-[#0b2c25] hover:bg-[#17664e] text-white font-medium text-sm rounded-xl h-12 flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
                >
                  <span>{loading ? 'Vérification...' : 'Étape 3 : confirmer sur Telegram'}</span>
                  <img src={arrowRightIcon} alt="" className="size-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setStep('OTP');
                  }}
                  className="w-full h-12 rounded-xl border border-[rgba(11,44,37,0.3)] text-[#0b2c25] font-medium text-sm hover:bg-stone-50 transition cursor-pointer"
                >
                  Retour au code
                </button>
              </div>
            </form>
          </>
        )}

        {step === 'TELEGRAM_LINK' && (
          <div className="flex flex-col gap-5 items-center text-center">
            <h2 className="font-semibold text-[#0b2c25] text-2xl">
              Étape 3 — Confirmez le nouveau numéro sur Telegram
            </h2>
            <p className="text-sm text-[rgba(11,44,37,0.65)]">
              Ouvrez le lien ci-dessous avec le compte Telegram associé au numéro{' '}
              <strong className="text-[#0b2c25]">{newPhone}</strong> et partagez ce numéro
              avec le bot FORSA pour terminer.
            </p>

            {error && (
              <div className="bg-[#fdecea] border border-[#b22222]/20 text-[#b22222] text-xs sm:text-sm rounded-xl p-3 w-full text-center">
                {error}
              </div>
            )}

            {deepLink && (
              <a
                href={deepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full bg-[#229ED9] hover:bg-[#1E88BE] text-white font-medium text-sm rounded-xl h-12 flex items-center justify-center transition"
              >
                Ouvrir dans Telegram
              </a>
            )}

            <p className="text-xs text-[rgba(11,44,37,0.6)]">
              En attente de votre confirmation dans Telegram…
            </p>
          </div>
        )}

        {step === 'SUCCESS' && (
          <div className="flex flex-col items-center text-center gap-4 py-4">
            <div className="size-20 rounded-full bg-[#eaf6eb] flex items-center justify-center">
              <img src={checkmarkIcon} alt="" className="size-10" />
            </div>
            <h2 className="font-semibold text-[#0b2c25] text-2xl">
              {hasCurrentPhone ? 'Numéro mis à jour !' : 'Numéro ajouté !'}
            </h2>
            <p className="text-sm text-[rgba(11,44,37,0.65)]">
              Votre numéro a été {hasCurrentPhone ? 'mis à jour' : 'enregistré'} avec succès. Redirection vers votre profil...
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
