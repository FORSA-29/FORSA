// frontend/src/features/catalogue/pages/MyOffersPage.tsx
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CatalogueApi } from '../services/api';
import { Offer, OfferStatus } from '../types';
import { Plus, Edit, Trash2, Eye, Clock, Package, Check } from '../../../components/ui/DsIcons';

// ---------------------------------------------------------------------------
// Présentation FORSA (même langage que la page Réservations commerçant :
// fond crème plat, filets chauds, onglets soulignés, pastille de statut)
// ---------------------------------------------------------------------------

const STATUS_META: Record<OfferStatus, { label: string; dot: string; text: string }> = {
  ACTIVE: { label: 'En ligne', dot: 'bg-[#17664E]', text: 'text-[#17664E]' },
  DRAFT: { label: 'Brouillon', dot: 'bg-[#A9B3A5]', text: 'text-[#68756E]' },
  PENDING_VERIFICATION: { label: 'En vérification', dot: 'bg-[#D9A441]', text: 'text-[#9A6B14]' },
  SOLD_OUT: { label: 'Épuisée', dot: 'bg-[#C0574F]', text: 'text-[#9B2C2C]' },
  EXPIRED: { label: 'Expirée', dot: 'bg-[#A9B3A5]', text: 'text-[#68756E]' },
  REJECTED: { label: 'Refusée', dot: 'bg-[#C0574F]', text: 'text-[#9B2C2C]' },
  HIDDEN: { label: 'Masquée', dot: 'bg-[#A9B3A5]', text: 'text-[#68756E]' },
  WITHDRAWN: { label: 'Retirée', dot: 'bg-[#A9B3A5]', text: 'text-[#68756E]' },
};

const formatPrice = (value: number) =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value)} DA`;

const formatExpiry = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const time = date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (isToday) return `Aujourd'hui · ${time}`;
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  return `${day}/${month} · ${time}`;
};

const ROW_GRID = 'xl:grid-cols-[minmax(0,1fr)_150px_170px_145px_135px_108px]';

interface OfferRowProps {
  offer: Offer;
  onDelete: (id: string, name: string) => void;
}

const OfferRow: React.FC<OfferRowProps> = ({ offer, onDelete }) => {
  const [photoError, setPhotoError] = useState(false);
  const meta = STATUS_META[offer.status] ?? STATUS_META.DRAFT;
  const photoUrl = offer.photos?.[0]?.url;
  const stockRatio =
    offer.quantityInitial > 0
      ? Math.max(0, Math.min(100, (offer.quantityAvailable / offer.quantityInitial) * 100))
      : 0;

  return (
    <li className={`-mx-3 flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[18px] px-3 py-3 transition-colors hover:bg-white/60 sm:py-5 xl:grid ${ROW_GRID}`}>
      {/* Offre */}
      <div className="flex min-w-0 flex-1 items-center gap-3 sm:min-w-[200px] sm:gap-3.5 xl:min-w-0">
        <div className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-[14px] bg-[#EAF3E4] sm:size-[56px]">
          {photoUrl && !photoError ? (
            <img
              src={photoUrl}
              alt={offer.name}
              className="size-full object-cover"
              onError={() => setPhotoError(true)}
            />
          ) : (
            <Package size={24} className="text-[#17664E]/50" />
          )}
        </div>
        <div className="min-w-0">
          <p className="truncate text-[13px] font-semibold leading-snug sm:text-[15px]">{offer.name}</p>
          {offer.category?.nameFr && (
            <p className="mt-0.5 truncate text-[12px] text-[#68756E]">{offer.category.nameFr}</p>
          )}
        </div>
      </div>

      {/* Prix */}
      <div className="min-w-[120px] xl:min-w-0">
        <p className="text-[13px] font-bold leading-snug sm:text-[15px]">{formatPrice(offer.discountedPrice)}</p>
        {offer.discountPercent > 0 && (
          <p className="mt-0.5 text-[12px] text-[#68756E]">
            <span className="line-through">{formatPrice(offer.originalPrice)}</span>
            {' · '}-{offer.discountPercent} %
          </p>
        )}
      </div>

      {/* Stock */}
      <div className="min-w-[130px] xl:min-w-0">
        <p className="text-[13px] leading-snug">
          <span className="text-[15px] font-bold">{offer.quantityAvailable}</span>
          <span className="text-[#68756E]"> / {offer.quantityInitial} restants</span>
        </p>
        <div
          className="mt-1.5 h-1.5 w-[110px] overflow-hidden rounded-full bg-[#EDE6D2]"
          role="img"
          aria-label={`${offer.quantityAvailable} sur ${offer.quantityInitial} restants`}
        >
          <div
            className={`h-full rounded-full ${offer.quantityAvailable === 0 ? 'bg-[#C0574F]' : 'bg-[#17664E]'}`}
            style={{ width: `${stockRatio}%` }}
          />
        </div>
      </div>

      {/* Statut */}
      <p className={`flex items-center gap-1.5 text-[13px] font-semibold ${meta.text}`}>
        <span className={`size-[7px] shrink-0 rounded-full ${meta.dot}`} />
        {meta.label}
      </p>

      {/* Échéance */}
      <p className="flex items-center gap-1.5 whitespace-nowrap text-[13px] text-[#68756E]">
        <Clock size={14} className="shrink-0 text-[#A9B3A5]" />
        {formatExpiry(offer.expiresAt)}
      </p>

      {/* Actions */}
      <div className="ml-auto flex items-center justify-end gap-1 md:ml-0">
        <Link
          to={`/offers/${offer.id}`}
          title="Voir la page client"
          aria-label="Voir la page client"
          className="flex size-9 items-center justify-center rounded-full text-[#68756E] transition hover:bg-[#EAF3E4] hover:text-[#17664E]"
        >
          <Eye size={17} />
        </Link>
        <Link
          to={`/merchant/edit-offer/${offer.id}`}
          title="Modifier"
          aria-label="Modifier"
          className="flex size-9 items-center justify-center rounded-full text-[#68756E] transition hover:bg-[#EAF3E4] hover:text-[#17664E]"
        >
          <Edit size={16} />
        </Link>
        <button
          type="button"
          onClick={() => onDelete(offer.id, offer.name)}
          title="Supprimer"
          aria-label="Supprimer"
          className="flex size-9 cursor-pointer items-center justify-center rounded-full text-[#68756E] transition hover:bg-[#FDECEA] hover:text-[#9B2C2C]"
        >
          <Trash2 size={16} />
        </button>
      </div>
    </li>
  );
};

export const MyOffersPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const ocrStatus = searchParams.get('ocr');
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<string>('ALL');

  const loadOffers = useCallback((silent = false) => {
    if (!silent) setLoading(true);
    CatalogueApi.getMyOffers()
      .then((res) => setOffers(res.data))
      .catch((err: unknown) => {
        console.error('Unable to load merchant offers:', err);
        if (!silent) setOffers([]);
      })
      .finally(() => {
        if (!silent) setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadOffers(false);
  }, [loadOffers]);

  const hasPendingVerification = offers.some(
    (o) => o.status === 'PENDING_VERIFICATION',
  );

  useEffect(() => {
    if (!hasPendingVerification) return;
    const timer = window.setInterval(() => {
      loadOffers(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasPendingVerification, loadOffers]);

  const handleDelete = async (id: string, name: string) => {
    if (!window.confirm(`Êtes-vous sûr de vouloir supprimer l'offre "${name}" ?`)) return;
    try {
      await CatalogueApi.deleteOffer(id);
      setOffers((prev) => prev.filter((o) => o.id !== id));
      alert('Offre supprimée avec succès.');
    } catch (err: any) {
      alert(`Impossible de supprimer l'offre : ${err.message || 'Des réservations sont peut-être en cours.'}`);
    }
  };

  const tabs = [
    { key: 'ALL', label: 'Toutes', count: offers.length },
    { key: 'ACTIVE', label: 'Actives', count: offers.filter((o) => o.status === 'ACTIVE').length },
    { key: 'DRAFT', label: 'Brouillons', count: offers.filter((o) => o.status === 'DRAFT').length },
    {
      key: 'PENDING_VERIFICATION',
      label: 'En vérification',
      count: offers.filter((o) => o.status === 'PENDING_VERIFICATION').length,
    },
    { key: 'SOLD_OUT', label: 'Épuisées', count: offers.filter((o) => o.status === 'SOLD_OUT').length },
    { key: 'EXPIRED', label: 'Expirées', count: offers.filter((o) => o.status === 'EXPIRED').length },
  ];

  const filteredOffers = offers.filter((o) => {
    if (activeTab === 'ALL') return true;
    return o.status === activeTab;
  });

  return (
    <div className="mx-auto w-full max-w-[1120px] font-poppins text-[#0B2C25]">
      {/* ── En-tête ─────────────────────────────────────────────────────── */}
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
            Mes offres de paniers
          </h1>
          <p className="mt-1 max-w-[520px] text-[12px] leading-relaxed text-[#68756E] sm:mt-1.5 sm:text-[14px]">
            Gérez vos annonces, consultez le stock disponible et modifiez les prix.
          </p>
        </div>
        <Link
          to="/merchant/create-offer"
          className="flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-[#0B2C25] px-3 text-[11px] font-semibold text-white shadow-sm transition hover:bg-[#17664E] sm:h-[42px] sm:gap-2 sm:px-5 sm:text-[13px]"
        >
          <Plus size={14} />
          Créer une offre
        </Link>
      </div>

      {/* ── Retour publication OCR immédiate ─────────────────────────────── */}
      {ocrStatus === 'published' && (
        <div className="mt-4 flex items-center gap-2 rounded-[16px] border border-[#17664E]/30 bg-[#E4F0E8] px-4 py-3 text-[13px] font-semibold text-[#17664E] sm:mt-5">
          <Check size={16} className="shrink-0" />
          <span>Votre offre a été vérifiée par OCR et publiée en ligne !</span>
        </div>
      )}

      {/* ── Articles non confirmés (OCR / validation manuelle admin) ─────── */}
      {(offers.some((o) => o.status === 'PENDING_VERIFICATION') ||
        offers.some((o) => o.status === 'REJECTED')) && (
        <Link
          to="/merchant/pending-offers"
          className="mt-4 flex flex-wrap items-center gap-2 rounded-[16px] border border-[#D9A441]/40 bg-[#FBF3DE] px-4 py-3 text-[13px] font-semibold text-[#9A6B14] transition hover:bg-[#FBF3DE]/70 sm:mt-5"
        >
          <Clock size={16} className="shrink-0" />
          <span className="min-w-0 flex-1">
            {offers.filter((o) => o.status === 'PENDING_VERIFICATION').length > 0 &&
              `${offers.filter((o) => o.status === 'PENDING_VERIFICATION').length} article(s) en attente de confirmation de la date`}
            {offers.filter((o) => o.status === 'PENDING_VERIFICATION').length > 0 &&
            offers.filter((o) => o.status === 'REJECTED').length > 0
              ? ' · '
              : ''}
            {offers.filter((o) => o.status === 'REJECTED').length > 0 &&
              `${offers.filter((o) => o.status === 'REJECTED').length} refusée(s)`}
            {' '}— voir les articles non confirmés
          </span>
          <span aria-hidden="true">→</span>
        </Link>
      )}

      {/* ── Onglets soulignés (avec compteurs réels MS2) ────────────────── */}
      <div
        role="tablist"
        aria-label="Filtrer les offres par statut"
        className="mt-5 flex gap-5 overflow-x-auto border-b border-[#E7E0CC] [scrollbar-width:none] sm:mt-8 sm:gap-6 [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const isActive = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => setActiveTab(tab.key)}
              className={`-mb-px flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 pb-2 text-[13px] transition sm:pb-2.5 sm:text-[14px] ${
                isActive
                  ? 'border-[#17664E] font-semibold text-[#0B2C25]'
                  : 'border-transparent font-medium text-[#78847F] hover:text-[#0B2C25]'
              }`}
            >
              {tab.label}
              <span className={`text-[12px] font-semibold ${isActive ? 'text-[#17664E]' : 'text-[#A9B3A5]'}`}>
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── Liste ───────────────────────────────────────────────────────── */}
      {loading ? (
        <div className="divide-y divide-[#EDE6D2]" aria-label="Chargement des offres">
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex animate-pulse items-center gap-4 py-5">
              <div className="size-[56px] shrink-0 rounded-[14px] bg-[#EDE6D2]" />
              <div className="flex-1 space-y-2.5">
                <div className="h-3.5 w-1/3 rounded-full bg-[#EDE6D2]" />
                <div className="h-3 w-1/2 rounded-full bg-[#EDE6D2]" />
              </div>
              <div className="hidden h-3.5 w-24 rounded-full bg-[#EDE6D2] sm:block" />
              <div className="hidden h-3.5 w-24 rounded-full bg-[#EDE6D2] sm:block" />
            </div>
          ))}
        </div>
      ) : filteredOffers.length > 0 ? (
        <>
          <div
            aria-hidden="true"
            className={`mt-2 hidden items-center gap-4 px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#A9B3A5] xl:grid ${ROW_GRID}`}
          >
            <span>Offre</span>
            <span>Prix</span>
            <span>Stock restant</span>
            <span>Statut</span>
            <span>Échéance</span>
            <span className="text-right">Actions</span>
          </div>
          <ul key={activeTab} className="forsa-fade-up divide-y divide-[#EDE6D2]">
            {filteredOffers.map((offer) => (
              <OfferRow key={offer.id} offer={offer} onDelete={handleDelete} />
            ))}
          </ul>
        </>
      ) : (
        <div className="flex flex-col items-center px-6 py-8 text-center sm:py-14">
          <div className="mb-4 flex size-11 items-center justify-center rounded-full bg-[#F1ECDB] text-[#68756E] sm:size-[56px]">
            <Package size={24} />
          </div>
          <p className="text-[15px] font-semibold">Aucune offre dans cette catégorie</p>
          <p className="mt-1.5 max-w-[400px] text-[13px] leading-relaxed text-[#68756E]">
            Créez une annonce pour mettre vos invendus à disposition des clients dès aujourd'hui.
          </p>
          <Link
            to="/merchant/create-offer"
            className="mt-5 flex h-[40px] items-center gap-2 rounded-full bg-[#0B2C25] px-5 text-[13px] font-semibold text-white transition hover:bg-[#17664E]"
          >
            <Plus size={15} />
            Publier une offre
          </Link>
        </div>
      )}
    </div>
  );
};
