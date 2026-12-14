
import React, { useEffect, useState } from 'react';
import {
  Link,
  useLocation as useRouterLocation,
  useNavigate,
  useParams,
} from 'react-router-dom';
import {
  X,
  ChevronRight,
  Clock,
  MapPin,
  Star,
  Store,
  ShoppingBag,
  Minus,
  Plus,
  ShoppingCart,
  Check,
  Package,
} from '../../../components/ui/DsIcons';

import { CatalogueApi } from '../services/api';
import { Offer } from '../types';
import { addToCart, useCartItems } from '../../reservations/cart';

const formatPrice = (price: number) =>
  `${new Intl.NumberFormat('fr-FR').format(price)} DA`;

const formatDate = (dateString?: string) => {
  if (!dateString) return 'Non précisée';

  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) return 'Non précisée';

  return date.toLocaleDateString('fr-FR', {
    day: '2-digit',
    month: '2-digit',
  });
};

const formatPickupTime = (dateString?: string) => {
  if (!dateString) return 'Horaire non précisé';

  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) return 'Horaire non précisé';

  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
};

export interface OfferTrustPanelProps {
  offerId: string;
  shopId: string;
}

/**
 * Slot MS4 : `features/trust` peut fournir `<OfferTrustPanel offerId shopId />`
 * (avis + signalement) sans que MS2 importe ni modifie `features/trust`.
 * L'intégrateur le passe via `createCatalogueClientRoutes({ OfferTrustPanel })`
 * ou directement à la route `<OfferDetailsPage TrustPanel={...} />`.
 */
export type OfferTrustPanelComponent =
  React.ComponentType<OfferTrustPanelProps>;

export interface OfferDetailsPageProps {
  TrustPanel?: OfferTrustPanelComponent;
}

export const OfferDetailsPage: React.FC<OfferDetailsPageProps> = ({
  TrustPanel,
}) => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const routerLocation = useRouterLocation();

  const hasBackground = Boolean(
    (routerLocation.state as { backgroundLocation?: unknown } | null)
      ?.backgroundLocation,
  );

  const [offer, setOffer] = useState<Offer | null>(null);
  const [loading, setLoading] = useState(true);
  const [quantity, setQuantity] = useState(1);
  const [justAdded, setJustAdded] = useState(false);
  const cartItems = useCartItems();

  const closePopup = () => {
    if (hasBackground) {
      navigate(-1);
    } else {
      navigate('/');
    }
  };

  useEffect(() => {
    if (!id) {
      setLoading(false);
      setOffer(null);
      return;
    }

    let cancelled = false;

    setLoading(true);
    setOffer(null);
    setQuantity(1);

    CatalogueApi.getOfferById(id)
      .then((result) => {
        if (!cancelled) {
          setOffer(result);
        }
      })
      .catch((error) => {
        console.error('Unable to load offer details:', error);

        if (!cancelled) {
          setOffer(null);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closePopup();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [hasBackground, navigate]);

  const quantityAvailable = offer?.quantityAvailable ?? 0;

  const isExpiredByDate = offer?.expiresAt
    ? new Date(offer.expiresAt).getTime() <= Date.now()
    : false;

  const isUnavailable = Boolean(
    offer &&
      (
        offer.status === 'EXPIRED' ||
        offer.status === 'SOLD_OUT' ||
        quantityAvailable <= 0 ||
        isExpiredByDate
      ),
  );

  // Photos réelles MS2 uniquement ; aucune photo stock de substitution.
  const photos = offer?.photos ?? [];

  const savings = offer
    ? offer.originalPrice - offer.discountedPrice
    : 0;

  const discountPercent = offer?.discountPercent ?? 0;
  const shopRating = offer?.shop?.averageRating;

  const handleQuantityChange = (direction: 'minus' | 'plus') => {
    setQuantity((current) => {
      if (direction === 'minus') {
        return Math.max(1, current - 1);
      }

      return Math.min(quantityAvailable, current + 1);
    });
  };

  // « Ajouter au panier » : range l'article (avec la quantité choisie) dans
  // le panier, puis l'utilisateur peut continuer ses achats et ajouter
  // d'autres articles. Rien n'est réservé tant qu'il n'a pas confirmé dans
  // la page Panier — la confirmation y crée les réservations MS3.
  const cartQuantityForOffer =
    cartItems.find((item) => item.offerId === offer?.id)?.quantity ?? 0;

  const handleAddToCart = () => {
    if (!offer || isUnavailable) return;

    addToCart({
      offerId: offer.id,
      shopId: offer.shopId,
      offerTitle: offer.name,
      shopName: offer.shop?.name,
      shopAddress: offer.shop?.address,
      photoUrl: photos[0]?.url,
      unitPrice: offer.discountedPrice,
      quantityAvailable,
      quantity,
    });

    setJustAdded(true);
    window.setTimeout(() => setJustAdded(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[rgba(65,65,65,0.42)] p-0 backdrop-blur-[3px] sm:p-4 lg:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closePopup();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Détails de l'offre"
        className="relative flex h-full max-h-[760px] w-full max-w-[1000px] overflow-hidden rounded-none bg-[#FFFAF0] shadow-[0px_24px_64px_rgba(11,44,37,0.30)] sm:rounded-[28px]"
      >
        {/* LEFT: PHOTO GALLERY */}
        <section className="relative hidden h-full w-[400px] shrink-0 overflow-hidden bg-[#EBEEE1] sm:block">
          {loading ? (
            <div className="h-full w-full animate-pulse bg-[#EBEEE1]" />
          ) : (
            <>
              {photos[0]?.url ? (
                <img
                  src={photos[0].url}
                  alt={offer?.name || 'Photo du produit'}
                  className="absolute inset-0 h-full w-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-[#78847F]">
                  <Package size={40} />
                  <span className="text-[12px]">Aucune photo fournie par la boutique</span>
                </div>
              )}

              {offer && (
                <div
                  className={`absolute left-5 top-5 rounded-full px-[14px] py-[6px] text-[12px] font-semibold ${
                    isUnavailable
                      ? 'bg-[#EDBD4D] text-[#0B2C25]'
                      : 'bg-[#0B2C25] text-[#FFFAF0]'
                  }`}
                >
                  {isUnavailable
                    ? 'Offre expirée'
                    : `${quantityAvailable} ${
                        quantityAvailable > 1 ? 'restants' : 'restant'
                      }`}
                </div>
              )}

              {photos.length > 0 && (
                <div className="absolute bottom-[20px] left-1/2 -translate-x-1/2 rounded-full bg-[#FFFAF0] px-3 py-[5px] text-[12px] font-medium text-[#0B2C25]">
                  1 / {photos.length}
                </div>
              )}
            </>
          )}
        </section>

        {/* RIGHT: DETAILS COLUMN */}
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* MOBILE IMAGE */}
          <div className="relative h-[150px] shrink-0 overflow-hidden bg-[#EBEEE1] sm:hidden">
            {!loading && (
              <>
                {photos[0]?.url ? (
                  <img
                    src={photos[0].url}
                    alt={offer?.name || 'Photo du produit'}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-[#78847F]">
                    <Package size={36} />
                    <span className="text-[12px]">Aucune photo fournie par la boutique</span>
                  </div>
                )}

                {offer && (
                  <div
                    className={`absolute left-2.5 top-2.5 rounded-full px-2 py-1 text-[10px] font-semibold ${
                      isUnavailable
                        ? 'bg-[#EDBD4D] text-[#0B2C25]'
                        : 'bg-[#0B2C25] text-[#FFFAF0]'
                    }`}
                  >
                    {isUnavailable
                      ? 'Offre expirée'
                      : `${quantityAvailable} ${
                          quantityAvailable > 1 ? 'restants' : 'restant'
                        }`}
                  </div>
                )}

                {photos.length > 0 && (
                  <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-[#FFFAF0] px-2 py-0.5 text-[10px] text-[#0B2C25]">
                    1 / {photos.length}
                  </div>
                )}
              </>
            )}
          </div>

          {/* SCROLLABLE CONTENT */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {loading ? (
              <div className="space-y-5 p-7">
                <div className="h-6 w-28 animate-pulse rounded-full bg-[#EBEEE1]" />
                <div className="h-9 w-3/4 animate-pulse rounded-lg bg-[#EBEEE1]" />
                <div className="h-20 animate-pulse rounded-[14px] bg-[#EBEEE1]" />
                <div className="h-16 animate-pulse rounded-[14px] bg-[#EBEEE1]" />
                <div className="h-24 animate-pulse rounded-[14px] bg-[#EBEEE1]" />
              </div>
            ) : !offer ? (
              <div className="flex min-h-[500px] flex-col items-center justify-center px-8 text-center">
                <h2 className="font-poppins text-lg font-semibold text-[#0B2C25]">
                  Offre introuvable
                </h2>

                <p className="mt-2 max-w-xs text-sm leading-relaxed text-[rgba(11,44,37,0.71)]">
                  Cette offre a peut-être été retirée ou n'est plus disponible.
                </p>

                <button
                  type="button"
                  onClick={closePopup}
                  className="mt-5 rounded-[14px] bg-[#0B2C25] px-5 py-3 text-sm font-medium text-[#FFFAF0]"
                >
                  Fermer
                </button>
              </div>
            ) : isUnavailable ? (
              /* =====================================
                 EXPIRED / SOLD OUT OFFER
              ====================================== */
              <div className="flex flex-col gap-2 px-3 pb-3 pt-2 sm:gap-4 sm:p-7">
                {/* CATEGORY */}
                <div className="flex items-center">
                  <span className="rounded-full bg-[#DBF0DD] px-[10px] py-1 text-[11px] font-medium text-[#17664E]">
                    {offer.category?.nameFr || 'Offre anti-gaspi'}
                  </span>
                </div>

                {/* TITLE */}
                <h1 className="text-[16px] font-bold leading-tight tracking-tight text-[#0B2C25] font-poppins sm:text-[30px]">
                  {offer.name}
                </h1>

                {/* EXPIRED DESCRIPTION */}
                <p className="text-[11px] text-[#526C63] sm:text-[12px]">
                  Cette offre n’est plus réservable.
                </p>

                {/* HISTORICAL PRICE */}
                <div className="flex flex-wrap items-center gap-2 sm:gap-[10px]">
                  <span className="font-poppins text-[20px] font-semibold leading-none text-[#758B82] sm:text-[25px]">
                    {formatPrice(offer.discountedPrice)}
                  </span>

                  <span className="text-[11px] text-[#526C63] line-through sm:text-[13px]">
                    {formatPrice(offer.originalPrice)}
                  </span>

                  <span className="rounded-full bg-[#EBEEE1] px-2 py-0.5 text-[10px] font-semibold text-[#0B2C25] sm:px-[9px] sm:py-[4px] sm:text-[11px]">
                    −{discountPercent} %
                  </span>
                </div>

                {/* PICKUP FINISHED */}
                <div className="flex flex-col gap-1 rounded-[12px] bg-[#EBEEE1] px-2.5 py-2 sm:gap-[5px] sm:rounded-[14px] sm:px-3 sm:py-[10px]">
                  <div className="flex items-center gap-1.5 sm:gap-2">
                    <Clock size={15} className="shrink-0 text-[#526C63] sm:hidden" />
                    <Clock size={17} className="hidden shrink-0 text-[#526C63] sm:block" />

                    <p className="text-[11px] font-semibold text-[#0B2C25] sm:text-[12px]">
                      Retrait terminé · {formatPickupTime(offer.expiresAt)}
                    </p>
                  </div>

                  <p className="text-[10px] text-[#0B2C25] sm:text-[11px]">
                    {offer.shop?.address || 'Adresse non précisée'}
                  </p>
                </div>

                {/* MERCHANT */}
                <Link
                  to="/map"
                  className="flex items-center gap-2 rounded-[12px] border border-[rgba(11,44,37,0.10)] bg-white p-2 transition hover:bg-[#EBEEE1] sm:gap-[10px] sm:rounded-[14px] sm:p-[10px]"
                >
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-[#EBEEE1] text-[#17664E] sm:h-[38px] sm:w-[38px] sm:rounded-[10px]">
                    <Store size={16} className="sm:hidden" />
                    <Store size={20} className="hidden sm:block" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-semibold text-[#0B2C25]">
                      {offer.shop?.name || 'Commerce partenaire'}
                    </p>

                    <p className="truncate text-[11px] text-[#526C63]">
                      Commerçant partenaire FORSA
                    </p>
                  </div>

                  <div className="flex shrink-0 flex-col items-end">
                    {typeof shopRating === 'number' && (
                      <div className="flex items-center gap-1">
                        <Star
                          size={13}
                          fill="#EDBD4D"
                          stroke="#EDBD4D"
                        />
                        <span className="text-[12px] font-semibold text-[#0B2C25]">
                          {shopRating.toFixed(1)}
                        </span>
                      </div>
                    )}

                    {typeof offer.shop?.salesCount === 'number' && (
                      <span className="text-[10px] text-[#526C63]">
                        {offer.shop.salesCount} ventes
                      </span>
                    )}
                  </div>

                  <ChevronRight
                    size={17}
                    className="shrink-0 text-[#0B2C25]"
                  />
                </Link>

                {/* HISTORICAL PRODUCT INFORMATION */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="flex min-w-0 flex-col rounded-[10px] bg-white px-[10px] py-[9px]">
                    <p className="text-[10px] text-[#526C63]">
                      Date de consommation
                    </p>

                    <p className="text-[11px] font-medium text-[#0B2C25]">
                      {offer.productExpiryDate
                        ? `Avant le ${formatDate(offer.productExpiryDate)}`
                        : 'Non précisée'}
                    </p>
                  </div>

                  <div className="flex min-w-0 flex-col rounded-[10px] bg-white px-[10px] py-[9px]">
                    <p className="text-[10px] text-[#526C63]">
                      Quantité initiale
                    </p>

                    <p className="text-[11px] font-medium text-[#0B2C25]">
                      {offer.quantityInitial}
                    </p>
                  </div>
                </div>

                {/* DESCRIPTION */}
                {offer.description && (
                  <div className="flex flex-col gap-1">
                    <h2 className="text-[13px] font-semibold text-[#0B2C25]">
                      À propos de cette offre
                    </h2>

                    <p className="text-[12px] leading-[19px] text-[#526C63]">
                      {offer.description}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              /* =====================================
                 ACTIVE OFFER — EXISTING DESIGN
              ====================================== */
              <div className="flex flex-col gap-2.5 p-3 sm:gap-4 sm:p-7">
                {/* CATEGORY */}
                <div className="flex items-center">
                  <span className="rounded-full bg-[#DBF0DD] px-[10px] py-1 text-[11px] font-medium text-[#17664E]">
                    {offer.category?.nameFr || 'Offre anti-gaspi'}
                  </span>
                </div>

                {/* TITLE */}
                <h1 className="text-[16px] font-bold leading-tight tracking-tight text-[#0B2C25] font-poppins sm:text-[30px]">
                  {offer.name}
                </h1>

                {/* PRICE */}
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-3 sm:gap-y-2">
                  <span className="font-poppins text-[22px] font-semibold leading-none text-[#17664E] sm:text-[32px]">
                    {formatPrice(offer.discountedPrice)}
                  </span>

                  <span className="text-[12px] text-[rgba(11,44,37,0.71)] line-through sm:text-[16px]">
                    {formatPrice(offer.originalPrice)}
                  </span>

                  <span className="rounded-full bg-[#EDBD4D] px-2 py-0.5 text-[10px] font-semibold text-[#0B2C25] sm:px-3 sm:py-[6px] sm:text-[13px]">
                    -{discountPercent}%
                  </span>

                  <span className="text-[10px] font-medium text-[#17664E] sm:ml-auto sm:text-[12px]">
                    Vous économisez {formatPrice(savings)}
                  </span>
                </div>

                {/* DESCRIPTION */}
                <p className="text-[11px] leading-[17px] text-[rgba(11,44,37,0.71)] sm:text-[13px] sm:leading-[21px]">
                  {offer.description}
                </p>

                {/* PICKUP TIME */}
                <div className="flex items-center gap-2.5 rounded-[12px] bg-[#DBF0DD] px-3 py-2.5 sm:gap-[14px] sm:rounded-[14px] sm:px-[18px] sm:py-4">
                  <Clock size={18} className="shrink-0 text-[#17664E] sm:hidden" />
                  <Clock size={25} className="hidden shrink-0 text-[#17664E] sm:block" />

                  <div className="flex flex-col gap-[1px] sm:gap-[2px]">
                    <p className="text-[10px] text-[#17664E] sm:text-[12px]">
                      À récupérer avant
                    </p>

                    <p className="text-[13px] font-semibold text-[#0B2C25] font-poppins sm:text-[18px]">
                      {formatPickupTime(offer.expiresAt)}
                    </p>
                  </div>
                </div>

                {/* MERCHANT CARD */}
                <Link
                  to="/map"
                  className="flex items-center gap-2 rounded-[12px] border border-[rgba(11,44,37,0.30)] bg-transparent px-3 py-2 transition hover:bg-white/60 sm:gap-3 sm:rounded-[14px] sm:px-4 sm:py-[14px]"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[8px] bg-[#EBEEE1] text-[#17664E] sm:h-12 sm:w-12 sm:rounded-[10px]">
                    <Store size={17} className="sm:hidden" />
                    <Store size={23} className="hidden sm:block" />
                  </div>

                  <div className="min-w-0">
                    <p className="truncate text-[12px] font-semibold text-[#0B2C25] sm:text-[14px]">
                      {offer.shop?.name || 'Commerce partenaire'}
                    </p>

                    <p className="truncate text-[10px] text-[rgba(11,44,37,0.71)] sm:text-[12px]">
                      Commerçant partenaire FORSA
                    </p>
                  </div>

                  <div className="ml-auto flex shrink-0 flex-col items-end gap-px">
                    {typeof shopRating === 'number' && (
                      <div className="flex items-center gap-0.5 sm:gap-1">
                        <Star
                          size={12}
                          fill="#EDBD4D"
                          stroke="#EDBD4D"
                          className="sm:hidden"
                        />
                        <Star
                          size={14}
                          fill="#EDBD4D"
                          stroke="#EDBD4D"
                          className="hidden sm:block"
                        />
                        <span className="text-[11px] font-semibold text-[#0B2C25] sm:text-[14px]">
                          {shopRating.toFixed(1)}
                        </span>
                      </div>
                    )}

                    {typeof offer.shop?.salesCount === 'number' && (
                      <span className="text-[9px] text-[rgba(11,44,37,0.71)] sm:text-[11px]">
                        {offer.shop.salesCount} ventes
                      </span>
                    )}
                  </div>

                  <ChevronRight
                    size={15}
                    className="shrink-0 text-[#0B2C25] sm:hidden"
                  />
                  <ChevronRight
                    size={18}
                    className="hidden shrink-0 text-[#0B2C25] sm:block"
                  />
                </Link>

                {/* PICKUP ADDRESS */}
                <Link
                  to="/map"
                  className="flex items-center gap-2 rounded-[12px] border border-[rgba(11,44,37,0.31)] bg-transparent px-3 py-2 transition hover:bg-white/60 sm:gap-[14px] sm:rounded-[14px] sm:px-4 sm:py-[14px]"
                >
                  <MapPin
                    size={17}
                    className="shrink-0 text-[#17664E] sm:hidden"
                  />
                  <MapPin
                    size={22}
                    className="hidden shrink-0 text-[#17664E] sm:block"
                  />

                  <div className="min-w-0">
                    <p className="text-[12px] font-medium text-[#0B2C25] sm:text-[14px]">
                      Adresse du retrait
                    </p>

                    <p className="text-[10px] text-[rgba(11,44,37,0.71)] sm:text-[12px]">
                      {offer.shop?.address || 'Adresse non précisée'}
                    </p>
                  </div>

                  <ChevronRight
                    size={15}
                    className="ml-auto shrink-0 text-[#0B2C25] sm:hidden"
                  />
                  <ChevronRight
                    size={18}
                    className="ml-auto hidden shrink-0 text-[#0B2C25] sm:block"
                  />
                </Link>

                {/* PRODUCT INFORMATION */}
                <div className="grid grid-cols-2 gap-2 sm:gap-3">
                  <div className="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-[#EBEEE1] p-2.5 sm:gap-[2px] sm:rounded-[14px] sm:p-[14px]">
                    <p className="truncate text-[11px] font-medium text-[#0B2C25] sm:text-[14px]">
                      {offer.productExpiryDate
                        ? `Avant le ${formatDate(offer.productExpiryDate)}`
                        : 'Non précisée'}
                    </p>

                    <p className="text-[9.5px] text-[rgba(11,44,37,0.71)] sm:text-[11px]">
                      Date de consommation
                    </p>
                  </div>

                  <div className="flex min-w-0 flex-col gap-0.5 rounded-[10px] bg-[#EBEEE1] p-2.5 sm:gap-[2px] sm:rounded-[14px] sm:p-[14px]">
                    <p className="truncate text-[11px] font-medium text-[#0B2C25] sm:text-[14px]">
                      {quantityAvailable} restants
                    </p>

                    <p className="text-[9.5px] text-[rgba(11,44,37,0.71)] sm:text-[11px]">
                      Quantité disponible
                    </p>
                  </div>
                </div>

                {/* MERCHANT DESCRIPTION */}
                <div className="flex flex-col gap-1 sm:gap-2">
                  <h2 className="text-[12.5px] font-semibold text-[#0B2C25] sm:text-[15px]">
                    Le bon goût de l’anti-gaspillage
                  </h2>

                  <p className="text-[11px] leading-[17px] text-[rgba(11,44,37,0.71)] sm:text-[13px] sm:leading-[21px]">
                    {offer.shop?.name || 'Ce commerce partenaire'} propose
                    cette offre afin de donner une seconde chance à ses
                    invendus à prix réduit.
                  </p>
                </div>

                {/*
                  SLOT MS4 — avis + signalement.
                  Tant que `features/trust` n'est pas branché, on conserve le
                  rendu statique existant. Dès que MS4 fournit
                  `<OfferTrustPanel offerId shopId />`, l'intégrateur passe le
                  composant via `createCatalogueClientRoutes({ OfferTrustPanel })`.
                */}
                {TrustPanel ? (
                  <TrustPanel offerId={offer.id} shopId={offer.shopId} />
                ) : (
                  <>
                    {/* CUSTOMER REVIEWS */}
                    <div className="flex items-center gap-2">
                      <h2 className="shrink-0 text-[12.5px] font-semibold text-[#0B2C25] sm:text-[15px]">
                        Avis des clients
                      </h2>

                      <div className="h-px flex-1 bg-[rgba(11,44,37,0.15)]" />

                      {/* Note réelle de la boutique (MS2) uniquement :
                          aucune étoile ni avis fictifs. Les avis vérifiés
                          arriveront via le panneau MS4 (OfferTrustPanel). */}
                      {typeof shopRating === 'number' && (
                        <>
                          <div className="flex shrink-0 items-center gap-[2px]">
                            {Array.from({ length: 5 }).map((_, index) => {
                              const filled = Math.round(shopRating) > index;
                              return (
                                <Star
                                  key={index}
                                  size={13}
                                  fill={filled ? '#EDBD4D' : 'none'}
                                  stroke="#EDBD4D"
                                />
                              );
                            })}
                          </div>
                          <span className="shrink-0 text-[12px] text-[rgba(11,44,37,0.71)]">
                            {shopRating.toFixed(1)}
                          </span>
                        </>
                      )}
                    </div>

                    <p className="rounded-[12px] border border-[rgba(11,44,37,0.10)] bg-white p-2.5 text-[10.5px] leading-snug text-[rgba(11,44,37,0.71)] sm:rounded-[14px] sm:p-[14px] sm:text-[12px] sm:leading-relaxed">
                      Aucun avis client publié pour le moment. Les avis des
                      clients ayant retiré cette offre apparaîtront ici dès
                      qu’ils seront disponibles.
                    </p>
                  </>
                )}

                {/* BRING YOUR BAG REMINDER */}
                <div className="flex items-center gap-2 rounded-[12px] bg-[#DBF0DD] p-2.5 sm:gap-3 sm:rounded-[14px] sm:p-4">
                  <ShoppingBag
                    size={17}
                    className="shrink-0 text-[#17664E] sm:hidden"
                  />
                  <ShoppingBag
                    size={22}
                    className="hidden shrink-0 text-[#17664E] sm:block"
                  />

                  <p className="text-[10.5px] leading-snug text-[#17664E] sm:text-[12px] sm:leading-[1.5]">
                    Apportez votre sac ou cabas pour le retrait. Ensemble,
                    limitons nos déchets !
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* FIXED FOOTER */}
          {!loading && offer && (
            isUnavailable ? (
              /* EXPIRED FOOTER */
              <div className="shrink-0 border-t border-[rgba(11,44,37,0.10)] bg-[#FFFAF0] px-3 pb-3 pt-2.5 sm:px-7 sm:pb-[22px] sm:pt-3">
                <button
                  type="button"
                  disabled
                  className="flex h-10 w-full cursor-not-allowed items-center justify-center rounded-[12px] bg-[#D3D6CC] px-3 text-[11px] font-semibold text-[#758B82] sm:h-12 sm:rounded-[14px] sm:px-4 sm:text-[13px]"
                >
                  Offre expirée · Réservation indisponible
                </button>

                <Link
                  to="/home"
                  className="mt-2 flex h-10 w-full items-center justify-center rounded-[12px] bg-[#0B2C25] px-3 text-[11px] font-semibold text-white transition hover:bg-[#17664E] sm:h-12 sm:rounded-[14px] sm:px-4 sm:text-[13px]"
                >
                  Voir les offres disponibles
                </Link>
              </div>
            ) : (
              /* ACTIVE FOOTER */
              <div className="shrink-0 border-t border-[rgba(11,44,37,0.10)] bg-[#FFFAF0] px-3 pb-3 pt-2.5 sm:px-7 sm:pb-[22px] sm:pt-4">
                <div className="flex items-center gap-2 sm:gap-[14px]">
                  {/* QUANTITY SELECTOR */}
                  <div className="flex h-10 w-[92px] shrink-0 items-center justify-between rounded-[12px] border border-[rgba(11,44,37,0.10)] bg-white px-2.5 sm:h-12 sm:w-[112px] sm:rounded-[14px] sm:px-3">
                    <button
                      type="button"
                      aria-label="Diminuer la quantité"
                      disabled={quantity <= 1}
                      onClick={() => handleQuantityChange('minus')}
                      className="text-[#0B2C25] disabled:opacity-30"
                    >
                      <Minus size={16} className="sm:hidden" />
                      <Minus size={19} className="hidden sm:block" />
                    </button>

                    <span className="text-[12px] font-medium text-[#0B2C25] sm:text-[14px]">
                      {quantity}
                    </span>

                    <button
                      type="button"
                      aria-label="Augmenter la quantité"
                      disabled={quantity >= quantityAvailable}
                      onClick={() => handleQuantityChange('plus')}
                      className="text-[#0B2C25] disabled:opacity-30"
                    >
                      <Plus size={16} className="sm:hidden" />
                      <Plus size={19} className="hidden sm:block" />
                    </button>
                  </div>

                  {/* ADD TO CART */}
                  <button
                    type="button"
                    onClick={handleAddToCart}
                    disabled={quantityAvailable === 0}
                    className="flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#0B2C25] px-3 text-[12px] font-medium text-[#FFFAF0] transition hover:bg-[#17664E] disabled:cursor-not-allowed disabled:opacity-40 sm:h-12 sm:gap-[10px] sm:rounded-[14px] sm:px-4 sm:text-[14px]"
                  >
                    {justAdded ? (
                      <>
                        <Check size={16} className="sm:hidden" />
                        <Check size={19} className="hidden sm:block" />
                        Ajouté au panier
                      </>
                    ) : (
                      <>
                        <ShoppingCart size={16} className="sm:hidden" />
                        <ShoppingCart size={19} className="hidden sm:block" />
                        Ajouter au panier
                      </>
                    )}
                  </button>
                </div>

                <p className="mt-1.5 text-center text-[10px] text-[rgba(11,44,37,0.71)] sm:mt-[10px] sm:text-[11px]">
                  Paiement sur place au retrait · {quantityAvailable} restants
                  {cartQuantityForOffer > 0 && (
                    <>
                      {' · '}
                      {cartQuantityForOffer} dans votre panier —{' '}
                      <Link
                        to="/panier"
                        className="font-semibold text-[#17664E] underline"
                      >
                        confirmer
                      </Link>
                    </>
                  )}
                </p>
              </div>
            )
          )}
        </section>

        {/* CLOSE BUTTON */}
        <button
          type="button"
          onClick={closePopup}
          aria-label="Fermer"
          className="absolute right-3 top-3 z-20 flex h-8 w-8 items-center justify-center rounded-full border border-[rgba(11,44,37,0.10)] bg-white text-[#0B2C25] shadow-[0px_4px_8px_rgba(11,44,37,0.12)] transition hover:bg-[#DBF0DD] sm:right-5 sm:top-5 sm:h-10 sm:w-10"
        >
          <X size={16} className="sm:hidden" />
          <X size={18} className="hidden sm:block" />
        </button>
      </div>
    </div>
  );
};

export default OfferDetailsPage;
