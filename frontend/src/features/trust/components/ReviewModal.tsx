import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2, Loader2, MessageSquarePlus, ShieldCheck, Star, X } from 'lucide-react';

import { TrustApi, hasAuthSession } from '../services/trustApi';
import type { EligibilityState, ReviewSummary } from '../types';

interface ReviewModalProps {
  isOpen: boolean;
  onClose: () => void;
  shopId: string;
  offerId?: string;
  reservationId?: string;
  shopName?: string;
  offerName?: string;
  onSubmitted?: (summary: ReviewSummary) => void;
}

const LIKE_CHIPS = [
  'Produit frais',
  'Accueil chaleureux',
  'Rapport qualité/prix',
  'Retrait rapide',
  'Portion généreuse',
] as const;

/**
 * Petite modale flottante « Donner un avis », ouverte depuis une réservation
 * retirée. Reprend le formulaire d'avis vérifié MS4 (note + commentaire) dans
 * un format compact : feuille du bas sur téléphone, carte centrée sur PC.
 */
export const ReviewModal: React.FC<ReviewModalProps> = ({
  isOpen,
  onClose,
  shopId,
  offerId,
  reservationId,
  shopName,
  offerName,
  onSubmitted,
}) => {
  const navigate = useNavigate();
  const [rating, setRating] = useState(0);
  const [hoverRating, setHoverRating] = useState(0);
  const [comment, setComment] = useState('');
  const [selectedLikes, setSelectedLikes] = useState<string[]>([]);
  const [eligibility, setEligibility] = useState<EligibilityState | null>(null);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const isAuthenticated = hasAuthSession();

  const loadEligibility = useCallback(async () => {
    if (!isAuthenticated) {
      setEligibility(null);
      setEligibilityError(null);
      return;
    }
    setEligibilityLoading(true);
    setEligibilityError(null);
    try {
      // Éligibilité de CET article (réservation), pas de toute la boutique :
      // un commentaire par article pris.
      setEligibility(await TrustApi.checkEligibility(shopId, reservationId));
    } catch (err: any) {
      setEligibility(null);
      setEligibilityError(err?.message || 'Impossible de vérifier votre éligibilité.');
    } finally {
      setEligibilityLoading(false);
    }
  }, [isAuthenticated, shopId, reservationId]);

  // Remise à zéro à chaque ouverture (une modale fermée ne garde ni note ni
  // message de succès d'un retrait précédent).
  useEffect(() => {
    if (!isOpen) return;
    setRating(0);
    setHoverRating(0);
    setComment('');
    setSelectedLikes([]);
    setSubmitError(null);
    setSuccess(false);
    void loadEligibility();
  }, [isOpen, loadEligibility]);

  // Blocage du scroll de fond + fermeture par Échap, comme les autres modales.
  useEffect(() => {
    if (!isOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const canReview = eligibility?.canReview ?? false;
  const alreadyReviewed = Boolean(eligibility?.hasPickedUp) && !canReview;
  const eligibleReservationId = reservationId || eligibility?.eligibleReservationIds[0];

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitError(null);

    if (!isAuthenticated) {
      navigate(`/login?redirect=${encodeURIComponent(window.location.pathname)}`);
      return;
    }
    if (rating === 0) {
      setSubmitError('Choisissez une note de 1 à 5 étoiles.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await TrustApi.createReview({
        shopId,
        offerId,
        reservationId: eligibleReservationId,
        rating,
        comment:
          [...selectedLikes, comment.trim()].filter(Boolean).join(' · ') || undefined,
      });
      setSuccess(true);
      onSubmitted?.(res.summary);
    } catch (err: any) {
      setSubmitError(err?.message || 'Impossible de publier votre avis.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-[#0B2C25]/55 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={submitting ? undefined : onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="review-modal-title"
    >
      <div
        className="relative max-h-[92dvh] w-full overflow-y-auto rounded-t-[28px] border border-[#DBF0DD] bg-[#FFFAF0] px-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 font-poppins shadow-[0_16px_40px_rgba(0,0,0,0.25)] sm:max-w-[460px] sm:rounded-[28px] sm:p-7"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Poignée de feuille (mobile uniquement) */}
        <span
          aria-hidden="true"
          className="mx-auto mb-3 block h-1.5 w-12 rounded-full bg-[#0B2C25]/15 sm:hidden"
        />

        <button
          type="button"
          onClick={onClose}
          disabled={submitting}
          className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full text-[#0B2C25]/70 transition hover:bg-black/5 hover:text-[#0B2C25] disabled:opacity-40 sm:right-5 sm:top-5"
          aria-label="Fermer"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="mb-4 flex items-center gap-3 pr-10 sm:mb-5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#EEF7EC] text-[#17664E]">
            <MessageSquarePlus className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h3
              id="review-modal-title"
              className="text-[18px] font-bold leading-tight text-[#0B2C25] sm:text-xl"
            >
              Donner mon avis
            </h3>
            <p className="truncate text-xs text-[#78847F]">
              {[shopName || 'Boutique partenaire', offerName].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>

        {success ? (
          <div className="space-y-4 py-2 text-center">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#17664E]/10">
              <CheckCircle2 className="h-9 w-9 text-[#17664E]" />
            </span>
            <div>
              <h4 className="text-base font-bold text-[#0B2C25]">Merci pour votre avis !</h4>
              <p className="mt-1 text-sm text-[#78847F]">
                Votre avis vérifié est publié sur la fiche de la boutique.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="h-12 w-full rounded-[14px] bg-[#0B2C25] text-sm font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
            >
              Fermer
            </button>
          </div>
        ) : !isAuthenticated ? (
          <div className="space-y-4">
            <p className="text-sm text-[#0B2C25]/80">
              Connectez-vous avec le compte client qui a retiré cette réservation pour laisser un
              avis vérifié.
            </p>
            <button
              type="button"
              onClick={() =>
                navigate(`/login?redirect=${encodeURIComponent(window.location.pathname)}`)
              }
              className="h-12 w-full rounded-[14px] bg-[#0B2C25] text-sm font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
            >
              Se connecter
            </button>
          </div>
        ) : eligibilityLoading ? (
          <p
            role="status"
            className="flex items-center justify-center gap-2 rounded-2xl border border-[#DBF0DD] bg-white px-4 py-6 text-sm text-[#78847F]"
          >
            <Loader2 className="h-4 w-4 animate-spin text-[#17664E]" />
            Vérification de votre retrait…
          </p>
        ) : eligibilityError ? (
          <div className="space-y-3">
            <p className="rounded-2xl border border-[#EDBD4D]/40 bg-[#EDBD4D]/15 px-4 py-3 text-sm text-[#0B2C25]">
              {eligibilityError}
            </p>
            <button
              type="button"
              onClick={() => void loadEligibility()}
              className="h-11 w-full rounded-[14px] border border-[#0B2C25]/15 bg-white text-sm font-semibold text-[#0B2C25] transition hover:bg-[#EEF7EC]"
            >
              Réessayer
            </button>
          </div>
        ) : !canReview ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-2xl border border-[#DBF0DD] bg-white px-4 py-3.5">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#17664E]" />
              <p className="text-sm leading-relaxed text-[#0B2C25]/80">
                {alreadyReviewed
                  ? 'Vous avez déjà publié un avis pour cet article. Merci !'
                  : 'Les avis sont réservés aux clients ayant retiré leur panier : le formulaire se débloque dès que le retrait est confirmé en boutique.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="h-12 w-full rounded-[14px] bg-[#0B2C25] text-sm font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
            >
              Fermer
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <p className="mb-2 text-xs font-semibold text-[#0B2C25]">Votre note</p>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((star) => {
                  const active = star <= (hoverRating || rating);
                  return (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      onMouseEnter={() => setHoverRating(star)}
                      onMouseLeave={() => setHoverRating(0)}
                      aria-label={`${star} étoile${star > 1 ? 's' : ''}`}
                      aria-pressed={rating === star}
                      className="p-1 transition-transform hover:scale-110 active:scale-95"
                    >
                      <Star
                        className={`h-7 w-7 ${
                          active ? 'fill-[#EDBD4D] text-[#EDBD4D]' : 'text-[#C0B49B]'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
              <span className="mt-1 block text-xs font-medium text-[#78847F]">
                {rating > 0 ? `${rating}/5` : 'Touchez une étoile'}
              </span>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[#0B2C25]">
                Qu’avez-vous aimé ?{' '}
                <span className="font-normal text-[#78847F]">(facultatif)</span>
              </p>
              <div className="flex flex-wrap gap-2">
                {LIKE_CHIPS.map((chip) => {
                  const active = selectedLikes.includes(chip);
                  return (
                    <button
                      key={chip}
                      type="button"
                      onClick={() =>
                        setSelectedLikes((prev) =>
                          active ? prev.filter((item) => item !== chip) : [...prev, chip],
                        )
                      }
                      className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                        active
                          ? 'border-[#17664E] bg-[#17664E]/10 text-[#17664E]'
                          : 'border-[#0B2C25]/15 bg-white text-[#0B2C25]/70 hover:border-[#17664E]/50'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold text-[#0B2C25]">
                Votre commentaire{' '}
                <span className="font-normal text-[#78847F]">(facultatif)</span>
              </p>
              <textarea
                rows={3}
                maxLength={300}
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                placeholder="Qualité des produits, accueil en boutique, respect des créneaux…"
                className="w-full rounded-2xl border border-[#0B2C25]/15 bg-white p-3 text-sm text-[#0B2C25] placeholder:text-[#78847F] focus:border-[#17664E] focus:outline-none"
              />
              <p className="mt-1 text-right text-[11px] text-[#78847F]">{comment.length}/300</p>
            </div>

            {submitError && (
              <p
                role="alert"
                className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
              >
                {submitError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || rating === 0}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-[14px] bg-[#0B2C25] text-sm font-semibold text-[#FFFAF0] transition hover:bg-[#17664E] disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              {submitting ? 'Publication…' : 'Publier mon avis'}
            </button>
            <p className="text-center text-[11px] text-[#78847F]">
              Avis 100 % vérifié · lié à votre retrait
            </p>
          </form>
        )}
      </div>
    </div>
  );
};
