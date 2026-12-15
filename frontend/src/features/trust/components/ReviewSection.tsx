import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Star, ShieldCheck, MessageSquarePlus, Lock } from 'lucide-react';
import { TrustApi, hasAuthSession } from '../services/trustApi';
import { EligibilityState, ReviewItem, ReviewSummary } from '../types';

interface ReviewSectionProps {
  shopId: string;
  offerId?: string;
  shopName?: string;
}

const LIKE_CHIPS = [
  'Produit frais',
  'Accueil chaleureux',
  'Rapport qualité/prix',
  'Retrait rapide',
  'Portion généreuse',
] as const;

export const ReviewSection: React.FC<ReviewSectionProps> = ({
  shopId,
  offerId,
  shopName,
}) => {
  const navigate = useNavigate();
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [summary, setSummary] = useState<ReviewSummary>({
    shopId,
    averageRating: 0,
    totalReviews: 0,
  });
  const [eligibility, setEligibility] = useState<EligibilityState | null>(null);
  const [rating, setRating] = useState<number>(0);
  const [hoverRating, setHoverRating] = useState<number>(0);
  const [comment, setComment] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [eligibilityError, setEligibilityError] = useState<string | null>(null);
  const [eligibilityLoading, setEligibilityLoading] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [selectedLikes, setSelectedLikes] = useState<string[]>([]);

  const isAuthenticated = hasAuthSession();
  // Sur une page article, les avis concernent CE produit uniquement — pas
  // les autres articles du même commerçant.
  const isPerOffer = Boolean(offerId);

  const loadReviews = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setSuccessMsg(null);
    try {
      const reviewsRes = await TrustApi.getShopReviews(shopId, offerId);
      setReviews(reviewsRes.reviews);
      setSummary(reviewsRes.summary);
    } catch (err: any) {
      setReviews([]);
      setSummary({ shopId, offerId, averageRating: 0, totalReviews: 0 });
      setLoadError(
        err?.message || 'Impossible de charger les avis pour le moment.'
      );
    } finally {
      setLoading(false);
    }
  }, [shopId, offerId]);

  const loadEligibility = useCallback(async () => {
    setEligibilityLoading(true);
    setEligibilityError(null);
    try {
      setEligibility(await TrustApi.checkEligibility(shopId, undefined, offerId));
    } catch (err: any) {
      setEligibility(null);
      setEligibilityError(
        err?.message || 'Impossible de vérifier votre éligibilité.'
      );
    } finally {
      setEligibilityLoading(false);
    }
  }, [shopId, offerId]);

  const loadData = useCallback(async () => {
    await Promise.all([loadReviews(), loadEligibility()]);
  }, [loadReviews, loadEligibility]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);

    if (!isAuthenticated) {
      navigate(`/login?redirect=${encodeURIComponent(offerId ? `/offers/${offerId}` : '/')}`);
      return;
    }

    if (rating === 0) {
      setError('Choisissez une note avant de publier.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await TrustApi.createReview({
        shopId,
        offerId,
        reservationId: eligibility?.eligibleReservationIds[0],
        rating,
        comment:
          [...selectedLikes, comment.trim()].filter(Boolean).join(' · ') ||
          undefined,
      });
      setReviews((prev) => [res.review, ...prev]);
      setSummary(res.summary);
      setComment('');
      setSelectedLikes([]);
      setRating(0);
      setSuccessMsg('Merci ! Votre avis vérifié a été publié.');
      setEligibility((prev) =>
        prev ? { ...prev, canReview: false } : prev
      );
    } catch (err: any) {
      setError(err?.message || 'Impossible de publier votre avis.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-3xl bg-white/80 border border-[#0B2C25]/10 p-6 sm:p-8 shadow-sm space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#0B2C25]/10 pb-5">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#17664E] bg-[#17664E]/10 px-3 py-1 rounded-full mb-2">
            <ShieldCheck className="w-3.5 h-3.5" />
            Avis 100% vérifiés après retrait
          </div>
          <h3 className="text-xl font-bold text-[#0B2C25]">
            Avis clients {shopName ? `— ${shopName}` : ''}
          </h3>
        </div>

        <div className="flex items-center gap-3 bg-[#FFFAF0] px-4 py-2.5 rounded-2xl border border-[#C0B49B]/40">
          <div className="flex items-center gap-1 text-[#EDBD4D]">
            <Star className="w-5 h-5 fill-[#EDBD4D] text-[#EDBD4D]" />
            <span className="text-2xl font-extrabold text-[#0B2C25]">
              {loading ? '—' : summary.averageRating.toFixed(1)}
            </span>
          </div>
          <div className="text-xs text-[#78847F]">
            {loading ? (
              'Chargement des avis...'
            ) : (
              <>
                <span className="font-semibold text-[#0B2C25]">
                  {summary.totalReviews}
                </span>{' '}
                avis vérifié{summary.totalReviews > 1 ? 's' : ''}
              </>
            )}
          </div>
        </div>
      </div>

      {loadError && (
        <div
          role="alert"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-red-50 border border-red-200 p-4"
        >
          <p className="text-sm text-red-700">
            Impossible de charger les avis : {loadError}
          </p>
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-4 py-2 rounded-xl border border-red-300 text-xs font-semibold text-red-700 hover:bg-red-100 transition shrink-0"
          >
            Réessayer
          </button>
        </div>
      )}

      {loading && (
        <div
          role="status"
          className="rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4 text-sm text-[#78847F]"
        >
          Chargement des avis...
        </div>
      )}

      {successMsg && !loading && !loadError && (
        <div
          role="status"
          className="rounded-2xl bg-[#17664E]/10 border border-[#17664E]/20 p-4 text-sm font-medium text-[#17664E]"
        >
          {successMsg}
        </div>
      )}

      {/* Review Submission Form */}
      {loading || loadError ? null : !isAuthenticated ? (
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4">
          <div className="flex items-center gap-3 text-sm text-[#0B2C25]/80">
            <Lock className="w-4 h-4 text-[#17664E] shrink-0" />
            <span>
              Connectez-vous après avoir retiré votre panier pour laisser un avis vérifié.
            </span>
          </div>
          <button
            type="button"
            onClick={() =>
              navigate(`/login?redirect=${encodeURIComponent(offerId ? `/offers/${offerId}` : '/')}`)
            }
            className="px-4 py-2 rounded-xl bg-[#0B2C25] text-white text-xs font-semibold hover:opacity-90 transition shrink-0"
          >
            Se connecter
          </button>
        </div>
      ) : eligibilityLoading ? (
        <div
          role="status"
          className="rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4 text-sm text-[#78847F]"
        >
          Vérification de votre éligibilité...
        </div>
      ) : eligibilityError ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[#EDBD4D]/15 border border-[#EDBD4D]/40 p-4">
          <p className="text-sm text-[#0B2C25]">
            Impossible de vérifier votre éligibilité : {eligibilityError}
          </p>
          <button
            type="button"
            onClick={() => void loadEligibility()}
            className="px-4 py-2 rounded-xl border border-[#EDBD4D]/60 text-xs font-semibold text-[#0B2C25] hover:bg-[#EDBD4D]/25 transition shrink-0"
          >
            Réessayer
          </button>
        </div>
      ) : eligibility?.canReview ? (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl bg-[#FFFAF0] border border-[#17664E]/20 p-5 space-y-4"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0B2C25]">
            <MessageSquarePlus className="w-4 h-4 text-[#17664E]" />
            Partagez votre expérience suite à votre retrait
          </div>

          <div className="flex items-center gap-1.5">
            {[1, 2, 3, 4, 5].map((star) => {
              const active = star <= (hoverRating || rating);
              return (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  onMouseEnter={() => setHoverRating(star)}
                  onMouseLeave={() => setHoverRating(0)}
                  aria-label={`${star} étoiles`}
                  className="p-1 transition-transform hover:scale-110"
                >
                  <Star
                    className={`w-6 h-6 ${
                      active
                        ? 'fill-[#EDBD4D] text-[#EDBD4D]'
                        : 'text-[#C0B49B]'
                    }`}
                  />
                </button>
              );
            })}
            <span className="ml-2 text-xs font-medium text-[#78847F]">
              {rating > 0 ? `${rating} / 5` : 'Sélectionnez une note'}
            </span>
          </div>

          <div>
            <p className="text-xs font-semibold text-[#0B2C25] mb-2">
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
                        active ? prev.filter((c) => c !== chip) : [...prev, chip]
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

          <textarea
            rows={3}
            maxLength={300}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="Qualité des produits, accueil en boutique, respect des créneaux..."
            className="w-full rounded-xl bg-white border border-[#0B2C25]/15 p-3 text-sm text-[#0B2C25] placeholder:text-[#78847F] focus:outline-none focus:border-[#17664E]"
          />
          <p className="text-right text-[11px] text-[#78847F]">{comment.length} / 300</p>

          {error && (
            <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>
          )}

          <button
            type="submit"
            disabled={submitting || rating === 0}
            className="forsa-btn-primary px-5 py-2.5 text-sm disabled:opacity-60"
          >
            {submitting ? 'Publication...' : 'Publier mon avis'}
          </button>
        </form>
      ) : (
        <div className="rounded-2xl bg-[#FFFAF0] border border-[#0B2C25]/10 p-4 text-xs text-[#78847F]">
          {eligibility?.hasPickedUp
            ? isPerOffer
              ? 'Vous avez déjà évalué ce produit. Merci !'
              : 'Vous avez déjà évalué vos retraits effectués dans cette boutique.'
            : isPerOffer
              ? 'Le dépôt d’avis sur ce produit est débloqué dès que votre retrait est validé en boutique.'
              : 'Le dépôt d’avis est débloqué automatiquement dès que votre retrait est validé en boutique.'}
        </div>
      )}

      {/* Reviews List */}
      {loading || loadError ? null : reviews.length === 0 ? (
        <p className="text-sm text-[#78847F] text-center py-6">
          {isPerOffer
            ? 'Aucun avis publié pour ce produit pour le moment.'
            : 'Aucun avis publié pour cette boutique pour le moment.'}
        </p>
      ) : (
        <div className="space-y-4">
          {reviews.map((rev) => (
            <div
              key={rev.id}
              className="rounded-2xl bg-[#FFFAF0]/60 border border-[#0B2C25]/10 p-4 space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#0B2C25] text-white text-xs font-bold flex items-center justify-center">
                    {(rev.displayName || rev.customerName || 'C').charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-[#0B2C25]">
                      {rev.displayName || rev.customerName || 'Client FORSA'}
                    </p>
                    <p className="text-[11px] text-[#78847F]">
                      {new Date(rev.createdAt).toLocaleDateString('fr-FR')} · Achat vérifié
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={`w-4 h-4 ${
                        s <= rev.rating
                          ? 'fill-[#EDBD4D] text-[#EDBD4D]'
                          : 'text-[#0B2C25]/25'
                      }`}
                    />
                  ))}
                </div>
              </div>

              {rev.comment && (
                <p className="text-sm text-[#0B2C25]/85 leading-relaxed">
                  {rev.comment}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
