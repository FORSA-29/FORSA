// frontend/src/features/catalogue/pages/PendingOffersPage.tsx
//
// Page commerçant « Articles non confirmés » : offres soumises mais pas
// encore publiées (PENDING_VERIFICATION) ou refusées (REJECTED).
// La date sur l'emballage est lue par l'OCR MS4 ; quand la lecture échoue
// (image illisible, OCR indisponible…), la vérification part en confirmation
// manuelle par un administrateur (file OCR du panneau admin). Cette page
// donne au commerçant la liste exacte de ce qui est bloqué — avant, il ne
// voyait qu'un onglet discret dans « Mes offres » et aucune explication.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CatalogueApi } from '../services/api';
import { Offer } from '../types';
import {
  AlertCircle,
  Check,
  Clock,
  Edit,
  Package,
  RefreshCw,
} from '../../../components/ui/DsIcons';

const formatDate = (iso?: string) => {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
};

const formatPrice = (value: number) =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value)} DA`;

interface PendingCardProps {
  offer: Offer;
}

const PendingCard: React.FC<PendingCardProps> = ({ offer }) => {
  const [photoError, setPhotoError] = useState(false);
  const [datePhotoError, setDatePhotoError] = useState(false);
  const isRejected = offer.status === 'REJECTED';
  const photoUrl = offer.photos?.[0]?.url;

  return (
    <li className="flex flex-wrap gap-4 rounded-[20px] border border-[#E7E0CC] bg-white p-4 sm:p-5">
      <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-4">
        <div className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[16px] bg-[#EAF3E4] sm:size-[72px]">
          {photoUrl && !photoError ? (
            <img
              src={photoUrl}
              alt={offer.name}
              className="size-full object-cover"
              onError={() => setPhotoError(true)}
            />
          ) : (
            <Package size={28} className="text-[#17664E]/50" />
          )}
        </div>

        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-semibold text-[#0B2C25]">
            {offer.name}
          </p>
          {offer.category?.nameFr && (
            <p className="mt-0.5 text-[12px] text-[#68756E]">
              {offer.category.nameFr}
            </p>
          )}

          <p
            className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
              isRejected
                ? 'bg-[#FDECEA] text-[#9B2C2C]'
                : 'bg-[#FBF3DE] text-[#9A6B14]'
            }`}
          >
            <Clock size={12} />
            {isRejected
              ? 'Refusée — non publiée'
              : 'En attente de confirmation — non publiée'}
          </p>

          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[12px] sm:max-w-[420px] sm:text-[13px]">
            <dt className="text-[#68756E]">Prix réduit</dt>
            <dd className="font-semibold text-[#0B2C25]">
              {formatPrice(offer.discountedPrice)}
            </dd>
            <dt className="text-[#68756E]">Quantité</dt>
            <dd className="font-semibold text-[#0B2C25]">
              {offer.quantityAvailable} / {offer.quantityInitial}
            </dd>
            <dt className="text-[#68756E]">Date de péremption saisie</dt>
            <dd className="font-semibold text-[#0B2C25]">
              {formatDate(offer.productExpiryDate)}
            </dd>
            <dt className="text-[#68756E]">Envoyée le</dt>
            <dd className="font-semibold text-[#0B2C25]">
              {formatDate(offer.createdAt)}
            </dd>
          </dl>

          {isRejected && offer.rejectionReason && (
            <p className="mt-3 max-w-[520px] rounded-xl bg-[#FDECEA] px-3 py-2 text-[12px] leading-relaxed text-[#9B2C2C]">
              Motif du refus : {offer.rejectionReason}
            </p>
          )}
          {!isRejected && (
            <p className="mt-3 max-w-[520px] text-[12px] leading-relaxed text-[#68756E]">
              La date sur l’emballage est vérifiée automatiquement (OCR sous 5 s).
              Si la lecture prend plus de 5 s ou reste incertaine, un
              administrateur la confirme manuellement : l’article sera alors
              publié automatiquement.
            </p>
          )}
        </div>
      </div>

      {/* Photo de la date envoyée (celle que l'admin/OCR examine) */}
      <div className="w-full shrink-0 sm:w-[180px]">
        {offer.datePhotoUrl && !datePhotoError ? (
          <a
            href={offer.datePhotoUrl}
            target="_blank"
            rel="noreferrer"
            className="block overflow-hidden rounded-[16px] border border-[#0B2C25]/10 bg-[#FFFAF0]"
            title="Voir la photo de la date envoyée"
          >
            <img
              src={offer.datePhotoUrl}
              alt="Photo de la date sur l’emballage"
              className="h-[110px] w-full object-contain sm:h-[120px]"
              onError={() => setDatePhotoError(true)}
            />
          </a>
        ) : (
          <div className="flex h-[110px] items-center justify-center rounded-[16px] border border-dashed border-[#0B2C25]/20 bg-[#FFFAF0] px-3 text-center text-[11px] leading-relaxed text-[#68756E] sm:h-[120px]">
            {offer.productType === 'PACKAGED'
              ? 'Aucune photo de date reçue'
              : 'Produit frais : pas de photo de date'}
          </div>
        )}
        <p className="mt-1.5 text-center text-[11px] text-[#68756E]">
          Photo de la date envoyée
        </p>
        <Link
          to={`/merchant/edit-offer/${offer.id}`}
          className="mt-2 flex h-[36px] items-center justify-center gap-1.5 rounded-full border border-[#0B2C25]/25 px-4 text-[12px] font-semibold text-[#0B2C25] transition hover:bg-[#0B2C25] hover:text-white"
        >
          <Edit size={13} />
          {isRejected ? 'Corriger et renvoyer' : 'Modifier l’offre'}
        </Link>
      </div>
    </li>
  );
};

export const PendingOffersPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const ocrReason = searchParams.get('ocr');
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [justPublishedNotice, setJustPublishedNotice] = useState(false);
  const prevPendingIdsRef = useRef<string[]>([]);

  const loadOffers = useCallback((silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    CatalogueApi.getMyOffers()
      .then((res) => {
        const nextOffers = res.data.filter(
          (offer) =>
            offer.status === 'PENDING_VERIFICATION' ||
            offer.status === 'REJECTED',
        );
        const publishedFromPending = res.data.some(
          (offer) =>
            offer.status === 'ACTIVE' &&
            prevPendingIdsRef.current.includes(offer.id),
        );
        if (publishedFromPending) {
          setJustPublishedNotice(true);
        }
        prevPendingIdsRef.current = nextOffers
          .filter((offer) => offer.status === 'PENDING_VERIFICATION')
          .map((offer) => offer.id);
        setOffers(nextOffers);
      })
      .catch((err: unknown) => {
        console.error('Unable to load unconfirmed offers:', err);
        if (!silent) {
          setError(
            err instanceof Error
              ? err.message
              : 'Impossible de charger vos articles non confirmés.',
          );
          setOffers([]);
        }
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadOffers(false);
  }, [loadOffers]);

  const pendingCount = offers.filter(
    (o) => o.status === 'PENDING_VERIFICATION',
  ).length;
  const rejectedCount = offers.filter((o) => o.status === 'REJECTED').length;

  useEffect(() => {
    if (pendingCount === 0) return;
    const timer = window.setInterval(() => {
      loadOffers(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [pendingCount, loadOffers]);

  return (
    <div className="mx-auto w-full max-w-[1120px] font-poppins text-[#0B2C25]">
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
            Articles non confirmés
          </h1>
          <p className="mt-1 max-w-[560px] text-[12px] leading-relaxed text-[#68756E] sm:mt-1.5 sm:text-[14px]">
            Vos offres en attente de vérification de la date ou refusées. Elles
            ne sont pas encore visibles par les clients.
          </p>
        </div>
        <button
          type="button"
          onClick={() => loadOffers(false)}
          disabled={loading}
          className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#0B2C25]/25 bg-white px-3 text-[11px] font-semibold text-[#0B2C25] transition hover:bg-[#0B2C25] hover:text-white disabled:opacity-50 sm:h-[42px] sm:gap-2 sm:px-5 sm:text-[13px]"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Actualiser
        </button>
      </div>

      {justPublishedNotice && (
        <div className="mt-4 flex items-center justify-between gap-3 rounded-[16px] border border-[#17664E]/30 bg-[#E4F0E8] px-4 py-3 text-[13px] font-medium text-[#0B2C25]">
          <span>Votre article a été confirmé par l’administration et publié en ligne !</span>
          <Link to="/merchant/my-offers" className="shrink-0 font-bold text-[#17664E] underline">
            Voir mes offres
          </Link>
        </div>
      )}

      {ocrReason === 'manual' && !justPublishedNotice && (
        <div className="mt-4 flex items-start gap-2.5 rounded-[16px] border border-[#D9A441]/40 bg-[#FBF3DE] px-4 py-3 text-[13px] leading-relaxed text-[#9A6B14]">
          <Clock size={16} className="mt-0.5 shrink-0" />
          <span>
            L’analyse OCR a dépassé 5 s ou est restée incertaine : votre article
            est en attente de confirmation par un administrateur. Dès qu’il sera
            validé, il passera automatiquement en ligne.
          </span>
        </div>
      )}

      {ocrReason === 'rejected' && (
        <div className="mt-4 flex items-start gap-2.5 rounded-[16px] border border-[#C0574F]/30 bg-[#FDECEA] px-4 py-3 text-[13px] leading-relaxed text-[#9B2C2C]">
          <AlertCircle size={16} className="mt-0.5 shrink-0" />
          <span>
            La date n’a pas pu être validée automatiquement : consultez le motif
            ci-dessous pour corriger l’offre.
          </span>
        </div>
      )}

      <div className="mt-4 flex items-start gap-2.5 rounded-[16px] border border-[#E7E0CC] bg-[#FFFAF0] p-4 text-[12px] leading-relaxed text-[#0B2C25]/80 sm:text-[13px]">
        <AlertCircle size={16} className="mt-0.5 shrink-0 text-[#9A6B14]" />
        <p>
          La date imprimée sur l’emballage est lue automatiquement (OCR sous 5 s).
          Si la lecture dépasse 5 s ou reste incertaine, un{' '}
          <strong>administrateur confirme manuellement</strong> : dès sa
          confirmation, l’article est publié automatiquement. En cas de refus,
          corrigez le prix ou la date depuis « Modifier l’offre ».
        </p>
      </div>

      {error && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-[16px] border border-[#C0574F]/30 bg-[#FDECEA] p-4 text-[13px] text-[#9B2C2C]">
          <AlertCircle size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => loadOffers(false)}
            className="rounded-full bg-[#9B2C2C] px-4 py-1.5 text-[12px] font-semibold text-white transition hover:opacity-90"
          >
            Réessayer
          </button>
        </div>
      )}

      {loading ? (
        <div
          className="mt-6 space-y-3"
          aria-label="Chargement des articles non confirmés"
        >
          {[0, 1].map((index) => (
            <div
              key={index}
              className="flex animate-pulse items-center gap-4 rounded-[20px] border border-[#E7E0CC] bg-white p-5"
            >
              <div className="size-[72px] shrink-0 rounded-[16px] bg-[#EDE6D2]" />
              <div className="flex-1 space-y-2.5">
                <div className="h-3.5 w-1/3 rounded-full bg-[#EDE6D2]" />
                <div className="h-3 w-1/2 rounded-full bg-[#EDE6D2]" />
                <div className="h-3 w-2/5 rounded-full bg-[#EDE6D2]" />
              </div>
            </div>
          ))}
        </div>
      ) : !error && offers.length > 0 ? (
        <>
          <p className="mt-5 text-[12px] font-semibold uppercase tracking-[0.08em] text-[#A9B3A5]">
            {pendingCount} en attente de confirmation
            {rejectedCount > 0 && ` · ${rejectedCount} refusée${rejectedCount > 1 ? 's' : ''}`}
          </p>
          <ul className="forsa-fade-up mt-3 space-y-3">
            {offers.map((offer) => (
              <PendingCard key={offer.id} offer={offer} />
            ))}
          </ul>
        </>
      ) : (
        !error && (
          <div className="flex flex-col items-center px-6 py-10 text-center sm:py-14">
            <div className="mb-4 flex size-11 items-center justify-center rounded-full bg-[#E4F0E8] text-[#17664E] sm:size-[56px]">
              <Check size={26} />
            </div>
            <p className="text-[15px] font-semibold">
              Aucun article en attente de confirmation
            </p>
            <p className="mt-1.5 max-w-[420px] text-[13px] leading-relaxed text-[#68756E]">
              Toutes vos offres soumises sont confirmées et visibles par les
              clients, ou encore au brouillon dans « Mes offres ».
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <Link
                to="/merchant/my-offers"
                className="flex h-[40px] items-center rounded-full border border-[#0B2C25]/25 bg-white px-5 text-[13px] font-semibold text-[#0B2C25] transition hover:bg-[#0B2C25] hover:text-white"
              >
                Voir mes offres
              </Link>
              <Link
                to="/merchant/create-offer"
                className="flex h-[40px] items-center rounded-full bg-[#0B2C25] px-5 text-[13px] font-semibold text-white transition hover:bg-[#17664E]"
              >
                Publier une offre
              </Link>
            </div>
          </div>
        )
      )}
    </div>
  );
};
