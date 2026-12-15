import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Flag,
  PackageCheck,
  Star,
} from 'lucide-react';
import { BackButton } from '../../../components/ui/BackButton';
import { TrustApi } from '../services/trustApi';
import { ReportItem, ReportReason, ReportStatus, ReviewItem } from '../types';

// Libellés FR des motifs de signalement (mêmes textes que la modale de
// signalement ReportModal, en version courte pour les pastilles).
const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  EXPIRED_PRODUCT: 'Produit périmé / DLC dépassée',
  SPOILED_FOOD: 'Aliment avarié',
  SHOP_CLOSED: 'Boutique fermée',
  WRONG_QUANTITY: 'Quantité non conforme',
  HYGIENE_ISSUE: 'Problème d’hygiène',
  MISLEADING_OFFER: 'Offre trompeuse',
  OTHER: 'Autre anomalie',
};

const REPORT_STATUS_LABELS: Record<ReportStatus, string> = {
  OPEN: 'En cours d’examen',
  RESOLVED: 'Résolu',
  DISMISSED: 'Classé sans suite',
  ARCHIVED: 'Archivé',
};

const REPORT_STATUS_STYLES: Record<ReportStatus, string> = {
  OPEN: 'bg-[#FBF3DC] text-[#8A6D1F]',
  RESOLVED: 'bg-[#E4F0E8] text-[#2F5D46]',
  DISMISSED: 'bg-[#0B2C25]/8 text-[#0B2C25]/70',
  ARCHIVED: 'bg-[#0B2C25]/8 text-[#0B2C25]/70',
};

/** UUID raccourci pour l'affichage (« 73da991a… »), comme les notifications. */
function shortId(id?: string | null): string {
  if (!id) return 'Boutique';
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

function StarsRow({ rating }: { rating: number }) {
  return (
    <span
      className="inline-flex items-center gap-0.5"
      role="img"
      aria-label={`Note ${rating} sur 5`}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={
            n <= rating
              ? 'size-3.5 fill-[#C99A2B] text-[#C99A2B]'
              : 'size-3.5 fill-[#0B2C25]/10 text-[#0B2C25]/20'
          }
        />
      ))}
    </span>
  );
}

const HOW_IT_WORKS = [
  {
    icon: PackageCheck,
    title: '1 · Retirez votre commande',
    text: 'Présentez votre QR code à la boutique et récupérez votre panier sur place.',
  },
  {
    icon: Star,
    title: '2 · Notez la boutique',
    text: 'Après le retrait, laissez un avis depuis vos réservations : il aide les autres clients.',
  },
  {
    icon: Flag,
    title: '3 · Signalez un problème',
    text: 'Produit périmé, boutique fermée… signalez depuis la fiche de l’offre, notre équipe vérifie.',
  },
] as const;

export const MyTrustActivityPage: React.FC = () => {
  const [reviews, setReviews] = useState<ReviewItem[]>([]);
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [revRes, repRes] = await Promise.all([
        TrustApi.getMyReviews(),
        TrustApi.getMyReports(),
      ]);
      setReviews(revRes.reviews);
      setReports(repRes.reports);
      setError(null);
    } catch (err: any) {
      setReviews([]);
      setReports([]);
      setError(
        err?.message || 'Impossible de charger votre historique pour le moment.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div
      className="mx-auto w-full max-w-[1120px] font-poppins text-[#0B2C25]"
      data-name="Mes avis et signalements"
    >
      {/* En-tête : titre + sous-titre, bouton retour à droite (pas de fil d'Ariane) */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
            Mes avis &amp; signalements
          </h1>
          <p className="mt-1 text-[13px] text-[#73796F] sm:text-sm">
            Vos avis publiés après retrait et vos signalements, en un seul endroit.
          </p>
        </div>
        <BackButton label="Retour au profil" to="/profile" size="sm" className="shrink-0" />
      </div>

      {loading ? (
        <div
          role="status"
          aria-label="Chargement de votre historique"
          className="mt-6 animate-pulse rounded-[24px] border border-[#0B2C25]/10 bg-white p-6 shadow-xs"
        >
          <div className="h-5 w-48 rounded-full bg-[#0B2C25]/10" />
          <div className="mt-4 space-y-3">
            <div className="h-16 rounded-2xl bg-[#0B2C25]/5" />
            <div className="h-16 rounded-2xl bg-[#0B2C25]/5" />
          </div>
          <div className="mt-8 h-5 w-56 rounded-full bg-[#0B2C25]/10" />
          <div className="mt-4 h-16 rounded-2xl bg-[#0B2C25]/5" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="mt-6 flex flex-col justify-between gap-3 rounded-[24px] border border-[#E5C4BC] bg-[#FAE9E5] p-5 sm:flex-row sm:items-center"
        >
          <p className="text-sm text-[#94483A]">
            Impossible de charger votre historique : {error}
          </p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              setError(null);
              void load();
            }}
            className="shrink-0 rounded-full border border-[#94483A]/40 px-4 py-2 text-xs font-semibold text-[#94483A] transition hover:bg-white/60"
          >
            Réessayer
          </button>
        </div>
      ) : (
        <>
          {/* Carte unique : avis + signalements séparés par un filet fin */}
          <div className="mt-6 divide-y divide-[#0B2C25]/8 overflow-hidden rounded-[24px] border border-[#0B2C25]/10 bg-white shadow-xs">
            {/* — Mes avis publiés — */}
            <section className="p-5 sm:p-7" aria-label="Mes avis publiés">
              <div className="flex items-center gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#FBF3DC]">
                  <Star className="size-5 fill-[#C99A2B] text-[#C99A2B]" />
                </span>
                <h2 className="text-base font-bold sm:text-lg">Mes avis publiés</h2>
                <span className="rounded-full bg-[#0B2C25]/5 px-2.5 py-0.5 text-[11px] font-semibold text-[#0B2C25]/70">
                  {reviews.length}
                </span>
              </div>

              {reviews.length === 0 ? (
                <div className="flex flex-col items-center px-2 py-8 text-center sm:py-10">
                  <Star className="size-8 fill-[#0B2C25]/10 text-[#0B2C25]/20" aria-hidden />
                  <p className="mt-3 max-w-md text-sm font-semibold">
                    Vous n’avez pas encore publié d’avis
                  </p>
                  <p className="mt-1 max-w-md text-[13px] leading-relaxed text-[#73796F]">
                    Après avoir récupéré une commande, vous pourrez noter la
                    boutique depuis vos réservations.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
                    <Link
                      to="/reservations"
                      className="inline-flex items-center gap-2 rounded-full bg-[#0B2C25] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#0B2C25]/90"
                    >
                      Voir mes réservations
                      <ArrowRight className="size-4" />
                    </Link>
                    <Link
                      to="/home"
                      className="inline-flex items-center gap-2 rounded-full border border-[#0B2C25]/15 bg-white px-5 py-2.5 text-sm font-semibold text-[#0B2C25] transition hover:bg-[#0B2C25]/5"
                    >
                      Découvrir les offres
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="mt-5 space-y-3">
                  {reviews.map((rev) => (
                    <article
                      key={rev.id}
                      className="rounded-2xl border border-[#0B2C25]/8 bg-[#FFFAF0] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#17664E]">
                          Boutique {shortId(rev.shopId)}
                        </span>
                        <span className="inline-flex items-center gap-2">
                          <StarsRow rating={rev.rating} />
                          <span className="text-xs font-bold">{rev.rating} / 5</span>
                        </span>
                      </div>
                      {rev.comment && (
                        <p className="mt-2 text-sm leading-relaxed text-[#0B2C25]/85">
                          {rev.comment}
                        </p>
                      )}
                      <p className="mt-2 text-[11px] text-[#73796F]">
                        {new Date(rev.createdAt).toLocaleDateString('fr-FR')}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* — Mes signalements — */}
            <section className="p-5 sm:p-7" aria-label="Mes signalements">
              <div className="flex items-center gap-3">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#FAE9E5]">
                  <AlertTriangle className="size-5 text-[#94483A]" />
                </span>
                <h2 className="text-base font-bold sm:text-lg">Mes signalements</h2>
                <span className="rounded-full bg-[#0B2C25]/5 px-2.5 py-0.5 text-[11px] font-semibold text-[#0B2C25]/70">
                  {reports.length}
                </span>
              </div>

              {reports.length === 0 ? (
                <div className="flex flex-col items-center px-2 py-8 text-center sm:py-10">
                  <span className="flex size-16 items-center justify-center rounded-full bg-[#E4F0E8]">
                    <PackageCheck className="size-8 text-[#2F5D46]" aria-hidden />
                  </span>
                  <p className="mt-3 max-w-md text-sm font-semibold">
                    Aucun signalement pour le moment — c’est bon signe
                  </p>
                  <p className="mt-1 max-w-md text-[13px] leading-relaxed text-[#73796F]">
                    Si un produit est périmé ou une boutique fermée, vous pouvez
                    le signaler depuis la fiche de l’offre : notre équipe
                    vérifie chaque signalement.
                  </p>
                  <Link
                    to="/home"
                    className="mt-5 inline-flex items-center gap-2 rounded-full border border-[#0B2C25]/15 bg-white px-5 py-2.5 text-sm font-semibold text-[#0B2C25] transition hover:bg-[#0B2C25]/5"
                  >
                    Voir les offres près de chez vous
                    <ArrowRight className="size-4" />
                  </Link>
                </div>
              ) : (
                <div className="mt-5 space-y-3">
                  {reports.map((rep) => (
                    <article
                      key={rep.id}
                      className="rounded-2xl border border-[#0B2C25]/8 bg-[#FFFAF0] p-4"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="rounded-full bg-[#FAE9E5] px-2.5 py-0.5 text-[11px] font-bold text-[#94483A]">
                          {REPORT_REASON_LABELS[rep.reason] ?? rep.reason}
                        </span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${REPORT_STATUS_STYLES[rep.status]}`}
                        >
                          {REPORT_STATUS_LABELS[rep.status] ?? rep.status}
                        </span>
                      </div>
                      <p className="mt-2.5 text-xs font-semibold text-[#17664E]">
                        {rep.shopName ? rep.shopName : `Boutique ${shortId(rep.shopId)}`}
                      </p>
                      {rep.description && (
                        <p className="mt-1 text-sm leading-relaxed text-[#0B2C25]/85">
                          {rep.description}
                        </p>
                      )}
                      <p className="mt-2 text-[11px] text-[#73796F]">
                        {new Date(rep.createdAt).toLocaleDateString('fr-FR')}
                      </p>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Comment ça marche */}
          <section
            className="mt-6 rounded-[24px] border border-[#0B2C25]/10 bg-white p-5 shadow-xs sm:p-7"
            aria-label="Comment ça marche"
          >
            <h2 className="text-base font-bold sm:text-lg">Comment ça marche ?</h2>
            <div className="mt-5 grid gap-5 sm:grid-cols-3">
              {HOW_IT_WORKS.map((step) => (
                <div key={step.title} className="flex gap-3 sm:flex-col sm:gap-2.5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-[#0B2C25]/5">
                    <step.icon className="size-5 text-[#17664E]" />
                  </span>
                  <div>
                    <p className="text-sm font-bold">{step.title}</p>
                    <p className="mt-1 text-[13px] leading-relaxed text-[#73796F]">
                      {step.text}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
};

export default MyTrustActivityPage;
