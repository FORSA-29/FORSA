
import React, { useEffect, useState } from 'react';
import { Link, useLocation as useRouterLocation } from 'react-router-dom';

import {
  MapPin,
  Bell,
  ArrowRight,
  Clock,
  ChevronRight,
  Sparkles,
  Package,
  CalendarCheck,
} from '../../../components/ui/DsIcons';

import { CatalogueApi } from '../services/api';
import { Category, Offer, OfferFilterParams } from '../types';
import { useLocation, LOCATION_UNSET_LABEL } from '../../../context/LocationContext';
import { useMs1Profile, headerInitials } from '../../reservations/useMs1Profile';
import HomeSearchControls from '../components/HomeSearchControls';
import { CategoryIcon } from '../components/CategoryIcon';

// Aucune image de catégorie codée en dur : on affiche l'icône réelle
// renvoyée par MS2 (category.icon), sinon les initiales de la catégorie.

const formatPrice = (price: number) =>
  `${new Intl.NumberFormat('fr-FR').format(price)} DA`;

const formatPickupTime = (dateString: string) => {
  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) return 'À confirmer';

  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
};

interface HomeOfferCardProps {
  offer: Offer;
}

const HomeOfferCard: React.FC<HomeOfferCardProps> = ({ offer }) => {
  const backgroundLocation = useRouterLocation();

  // Photo réelle MS2 uniquement ; aucune photo stock de substitution.
  const photo = offer.photos?.[0]?.url;

  const quantityAvailable = offer.quantityAvailable;
  const quantityInitial =
    offer.quantityInitial || offer.quantityAvailable || 1;

  const stockPercentage = Math.min(
    100,
    Math.max(0, (quantityAvailable / quantityInitial) * 100),
  );

  const isLowStock = quantityAvailable <= 3;

  return (
    <Link
      to={`/offers/${offer.id}`}
      state={{ backgroundLocation }}
      className="group flex min-w-0 items-stretch gap-2.5 rounded-[14px] bg-white p-2 shadow-[0px_4px_7px_rgba(0,0,0,0.06)] transition hover:-translate-y-1 hover:shadow-lg sm:flex-col sm:gap-0 sm:rounded-[16px] sm:p-[12px]"
    >
      <div className="relative h-[84px] w-[84px] shrink-0 overflow-hidden rounded-[11px] bg-[#F0EEE8] sm:h-[125px] sm:w-full sm:rounded-[12px]">
        {photo ? (
          <img
            src={photo}
            alt={offer.name}
            className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
            loading="lazy"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[#78847F]">
            <Package size={22} />
            <span className="hidden font-poppins text-[10px] sm:block">Aucune photo</span>
          </div>
        )}

        <span className="absolute left-[6px] top-[6px] rounded-[7px] bg-[#0B2C25] px-1.5 py-0.5 font-poppins text-[8px] font-bold text-white sm:left-[9px] sm:top-[9px] sm:px-[10px] sm:py-[6px] sm:text-[10px]">
          -{offer.discountPercent}%
        </span>

        {offer.category && (
          <span className="absolute right-[9px] top-[9px] hidden max-w-[58%] truncate rounded-[7px] bg-white/90 px-2 py-1 font-poppins text-[8px] font-semibold text-[#0B2C25] sm:block sm:px-[9px] sm:py-[6px] sm:text-[10px]">
            {offer.category.nameFr}
          </span>
        )}
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-center sm:contents">
        <div className="hidden items-center gap-[6px] sm:mt-[9px] sm:flex">
          <Clock size={12} className="shrink-0 text-[#78847F]" />
          <p className="font-poppins text-[9px] text-[#78847F]">
            Retrait avant {formatPickupTime(offer.expiresAt)}
          </p>
        </div>

        <div className="min-w-0 sm:mt-[9px] sm:min-h-[65px]">
          <h3 className="line-clamp-2 font-poppins text-[13px] font-semibold leading-[17px] text-[#0B2C25] sm:line-clamp-1 sm:text-[16px] sm:leading-[24px]">
            {offer.name}
          </h3>

          <p className="mt-[1px] truncate font-poppins text-[10px] text-[rgba(11,44,37,0.66)]">
            {offer.shop?.name || 'Commerce partenaire'}
          </p>
        </div>

        <div className="mt-[4px] flex flex-wrap items-baseline gap-[6px] sm:mt-[8px] sm:gap-[7px]">
          <span className="font-poppins text-[14px] font-bold text-[#17664E] sm:text-[17px]">
            {formatPrice(offer.discountedPrice)}
          </span>

          <span className="font-poppins text-[10px] text-[#78847F] line-through">
            {formatPrice(offer.originalPrice)}
          </span>
        </div>

        <div className="hidden sm:mt-[13px] sm:block">
          <div className="mb-[5px] flex items-center justify-between gap-2">
            <p className="font-poppins text-[9px] text-[rgba(11,44,37,0.65)]">
              {quantityAvailable}{' '}
              {quantityAvailable > 1 ? 'pièces restantes' : 'pièce restante'}
            </p>

            {isLowStock && (
              <span className="font-poppins text-[8px] font-semibold text-[#A34A42]">
                Bientôt épuisé
              </span>
            )}
          </div>

          <div className="h-[6px] w-full overflow-hidden rounded-[3px] bg-[#D9D9D9]">
            <div
              className="h-full rounded-[3px] bg-[#0B2C25] transition-all"
              style={{ width: `${stockPercentage}%` }}
            />
          </div>
        </div>

        <div className="hidden border-t border-[#F0F0F0] sm:mt-[13px] sm:block sm:pt-[11px]">
          <span className="flex w-full items-center justify-center gap-2 rounded-[8px] bg-[#0B2C25] px-3 py-2 font-poppins text-[10px] font-bold text-white transition-colors group-hover:bg-[#17664E] sm:py-[9px] sm:text-[11px]">
            Voir l'offre
            <ArrowRight size={14} />
          </span>
        </div>
      </div>
    </Link>
  );
};

export const HomePage: React.FC = () => {
  const { location, openModal } = useLocation();
  // En-tête synchronisé avec le vrai profil MS1 (photo réelle, initiales en secours)
  const profileUser = useMs1Profile();
  const [avatarError, setAvatarError] = useState(false);
  useEffect(() => {
    setAvatarError(false);
  }, [profileUser?.avatarUrl]);

  const [categories, setCategories] = useState<Category[]>([]);
  const [nearbyOffers, setNearbyOffers] = useState<Offer[]>([]);

  const [selectedCategory, setSelectedCategory] = useState<string>();
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [appliedFilters, setAppliedFilters] = useState<OfferFilterParams>({
    available: true,
    sort: 'distance',
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retryCount, setRetryCount] = useState(0);
  const [mapLoaded, setMapLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    CatalogueApi.getCategories()
      .then((result) => {
        if (!cancelled) {
          setCategories(result);
        }
      })
      .catch((err) => {
        console.error('Unable to load categories:', err);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadOffers = async () => {
      setLoading(true);
      setError('');

      try {
        const result = await CatalogueApi.getOffers({
          ...appliedFilters,
          lat: location.lat,
          lng: location.lng,
          category: selectedCategory,
          q: searchQuery || undefined,
          limit: 8,
        });

        if (!cancelled) {
          setNearbyOffers(result.data || []);
        }
      } catch (err) {
        console.error('Unable to load nearby offers:', err);

        if (!cancelled) {
          setError('Impossible de charger les offres pour le moment.');
          setNearbyOffers([]);
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    loadOffers();

    return () => {
      cancelled = true;
    };
  }, [
    location,
    selectedCategory,
    searchQuery,
    retryCount,
    appliedFilters,
  ]);

  const displayedCategories = categories.slice(0, 4);

  const mapBox = [
    location.lng - 0.012,
    location.lat - 0.008,
    location.lng + 0.012,
    location.lat + 0.008,
  ].join('%2C');

  const mapUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${mapBox}&layer=mapnik&marker=${location.lat}%2C${location.lng}`;

  useEffect(() => {
    setMapLoaded(false);
  }, [mapUrl]);

  // La page de résultats de recherche a été supprimée : les filtres du
  // panneau s'appliquent sur place sur l'accueil (rechargement des offres
  // via appliedFilters/selectedCategory dans l'effet de chargement).
  const handleApplyFilters = (
    nextFilters: OfferFilterParams,
    category?: string,
  ) => {
    setAppliedFilters(nextFilters);
    setSelectedCategory(category);
  };

  return (
    <div className="min-h-screen bg-[#FFFAF0] pb-44 md:pb-32">
      <div className="mx-auto max-w-[1120px]">
        {/* HEADING */}
        <section className="mb-6 flex flex-wrap items-center justify-between gap-5">
          <div>
            <p className="mb-1.5 text-[11px] font-medium text-[#7B8178] sm:mb-2 sm:text-xs">
              Mon espace / Accueil
            </p>

            <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px] text-[#0B2C25]">
              Bonjour !
            </h1>

            <p className="mt-0.5 text-[12px] text-[#73796F] sm:mt-1 sm:text-sm">
              Que souhaitez-vous acheter aujourd'hui ?
            </p>
          </div>

          {/* Sur mobile, l'en-tête du ClientLayout affiche déjà localisation,
              cloche et avatar : on masque ce bloc pour ne pas les répéter. */}
          <div className="hidden items-center gap-4 sm:flex">
            {/* Localisation réelle -> page « Ma localisation » (/profile/location) */}
            <Link
              to="/profile/location"
              title="Modifier ma localisation"
              aria-label="Modifier ma localisation"
              className="hidden items-center gap-2 text-xs font-medium text-[#0B2C25] sm:flex"
            >
              <MapPin size={18} />
              <span className="max-w-[160px] truncate">
                {location.label || LOCATION_UNSET_LABEL}
              </span>
            </Link>

            {/* Cloche -> page Notifications */}
            <Link
              to="/notifications"
              aria-label="Notifications"
              title="Notifications"
              className="flex h-[45px] w-[45px] items-center justify-center rounded-full text-[#0B2C25] transition hover:bg-black/5"
            >
              <Bell size={22} />
            </Link>

            {/* Avatar réel MS1 -> profil */}
            <Link
              to="/profile"
              aria-label="Mon profil"
              title="Mon profil"
              className="flex h-[45px] w-[45px] items-center justify-center overflow-hidden rounded-full bg-[#E8E9DF] text-xs font-bold text-[#0B2C25] transition hover:opacity-85"
            >
              {profileUser?.avatarUrl && !avatarError ? (
                <img
                  src={profileUser.avatarUrl}
                  alt={profileUser.fullName || 'Mon profil'}
                  className="size-full object-cover"
                  onError={() => setAvatarError(true)}
                />
              ) : (
                headerInitials(profileUser)
              )}
            </Link>
          </div>
        </section>

        {/* MOBILE LOCATION -> page « Ma localisation » */}
        <Link
          to="/profile/location"
          aria-label="Modifier ma localisation"
          className="mb-4 flex w-full items-center gap-2 rounded-xl border border-[#EAE8E1] bg-white px-3 py-2.5 text-left text-[12px] text-[#0B2C25] sm:hidden"
        >
          <MapPin size={15} /><span className="truncate">{location.label || LOCATION_UNSET_LABEL}</span>
        </Link>

        {/* SEARCH AND FILTERS */}
        <HomeSearchControls
          categories={categories}
          offers={nearbyOffers}
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          onSearch={setSearchQuery}
          selectedCategory={selectedCategory}
          onCategoryChange={setSelectedCategory}
          filters={appliedFilters}
          onApplyFilters={handleApplyFilters}
        />

        {/* MAP */}
        <section className="relative mb-5 h-[140px] overflow-hidden rounded-[22px] border border-[#E8E5DC] bg-gradient-to-br from-[#E9EFE0] via-[#DFE8D2] to-[#CFE0CE] sm:mb-6 sm:h-[234px]">
          {!mapLoaded && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center">
              <span className="flex h-11 w-11 animate-pulse items-center justify-center rounded-full bg-white/80 text-[#17664E] shadow-sm">
                <MapPin size={20} />
              </span>
              <p className="text-[11px] font-medium text-[#536159]">
                Chargement de la carte…
              </p>
            </div>
          )}

          <iframe
            title="Carte des commerces à proximité"
            src={mapUrl}
            onLoad={() => setMapLoaded(true)}
            className={`relative h-full w-full border-0 transition-opacity duration-500 ${
              mapLoaded ? 'opacity-100' : 'opacity-0'
            }`}
            loading="lazy"
            referrerPolicy="no-referrer"
          />

          <div className="pointer-events-none absolute bottom-7 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#0B2C25] px-4 py-2 text-xs font-semibold text-white shadow-lg">
            {nearbyOffers.length > 0
              ? `${nearbyOffers.length} offres disponibles près de vous`
              : 'Découvrez les commerces près de vous'}
          </div>
        </section>

        {/* CATEGORIES */}
        <section className="mb-5 grid grid-cols-3 gap-2 sm:mb-7 sm:grid-cols-3 sm:gap-3 lg:grid-cols-5">
          <button
            type="button"
            onClick={() => setSelectedCategory(undefined)}
            className={`flex h-[74px] min-w-0 flex-col items-center justify-center gap-1 rounded-[16px] border px-1.5 text-center transition sm:h-[64px] sm:flex-row sm:justify-start sm:gap-3 sm:px-3 sm:text-left ${
              !selectedCategory
                ? 'border-[#0B5B43] bg-[#DCEEDD]'
                : 'border-[#E8E6DF] bg-white hover:border-[#A8C6AD]'
            }`}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-[#F0EDE2] text-[#17664E] sm:h-10 sm:w-10 sm:rounded-xl">
              <Sparkles size={18} />
            </span>

            <span className="line-clamp-2 text-[10px] font-medium leading-tight text-[#0B2C25] sm:truncate sm:text-xs">
              Tout
            </span>
          </button>

          {displayedCategories.map((category) => (
            <button
              type="button"
              key={category.id}
              onClick={() =>
                setSelectedCategory(
                  selectedCategory === category.slug
                    ? undefined
                    : category.slug,
                )
              }
              className={`flex h-[74px] min-w-0 flex-col items-center justify-center gap-1 rounded-[16px] border px-1.5 text-center transition sm:h-[64px] sm:flex-row sm:justify-start sm:gap-3 sm:px-3 sm:text-left ${
                selectedCategory === category.slug
                  ? 'border-[#0B5B43] bg-[#DCEEDD]'
                  : 'border-[#E8E6DF] bg-white hover:border-[#A8C6AD]'
              }`}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-[#EBEEE1] sm:h-10 sm:w-10 sm:rounded-xl">
                <CategoryIcon icon={category.icon} name={category.nameFr} size={18} />
              </span>

              <span className="line-clamp-2 text-[10px] font-medium leading-tight text-[#0B2C25] sm:truncate sm:text-xs">
                {category.nameFr}
              </span>
            </button>
          ))}
        </section>

        {/* OFFERS */}
        <section>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-[16px] font-semibold text-[#0B2C25] sm:text-[20px]">
              Offres à proximité
            </h2>

            <Link
              to="/map"
              className="flex items-center gap-2 text-xs font-medium text-[#0B5B43]"
            >
              <MapPin size={16} />
              Voir sur la carte
              <ArrowRight size={14} />
            </Link>
          </div>

          {loading ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-5 xl:grid-cols-4">
              {[1, 2, 3, 4].map((item) => (
                <div
                  key={item}
                  className="h-[104px] animate-pulse rounded-[14px] bg-[#EEECE4] sm:h-[320px] sm:rounded-[16px]"
                />
              ))}
            </div>
          ) : error ? (
            <div className="rounded-2xl border border-[#E8E6DF] bg-white p-10 text-center">
              <p className="text-sm text-[#73796F]">{error}</p>

              <button
                type="button"
                onClick={() => setRetryCount((count) => count + 1)}
                className="mt-4 text-sm font-semibold text-[#0B5B43]"
              >
                Réessayer
              </button>
            </div>
          ) : nearbyOffers.length > 0 ? (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4">
              {nearbyOffers.map((offer) => (
                <HomeOfferCard key={offer.id} offer={offer} />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-[#DCD9CF] bg-white p-10 text-center">
              <Package
                size={32}
                className="mx-auto mb-3 text-[#8A9088]"
              />

              <h3 className="text-sm font-semibold text-[#0B2C25]">
                Aucune offre disponible pour le moment
              </h3>

              <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-[#777C74]">
                Essayez une autre catégorie ou modifiez votre localisation
                pour découvrir davantage de commerces.
              </p>

              <button
                type="button"
                onClick={openModal}
                className="mt-4 rounded-xl bg-[#0B2C25] px-5 py-3 text-xs font-semibold text-white"
              >
                Modifier ma localisation
              </button>
            </div>
          )}
        </section>

        {/* BOTTOM RESERVATION BAR — sur mobile elle se place AU-DESSUS de la
            barre de navigation du bas (jamais dessous), hauteur compacte pour
            ne pas écraser le texte sur petit écran. */}
        <section className="hidden md:fixed md:bottom-3 md:left-[258px] md:right-10 md:z-30 md:flex md:min-h-[70px] md:items-center md:gap-3 md:rounded-[16px] md:bg-[#0B2C25] md:px-5 md:py-3 md:text-white md:shadow-xl">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FFFAF0] text-[#0B2C25] md:h-9 md:w-9 md:rounded-xl">
            <CalendarCheck size={18} />
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold md:text-sm">Mes réservations</p>

            <p className="mt-0.5 truncate text-[10px] text-white/70 md:mt-1 md:text-[11px]">
              Retrouvez ici les offres que vous avez réservées.
            </p>
          </div>

          <Link
            to="/reservations"
            className="flex shrink-0 items-center gap-1 text-xs font-semibold text-white md:gap-2"
          >
            <span className="max-[380px]:hidden">Voir mes réservations</span>
            <span className="min-[381px]:hidden">Voir</span>
            <ChevronRight size={16} className="shrink-0" />
          </Link>
        </section>
      </div>
    </div>
  );
};

export default HomePage;
