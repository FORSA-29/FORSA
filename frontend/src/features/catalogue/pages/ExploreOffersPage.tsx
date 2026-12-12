
import React, { useEffect, useMemo, useState } from 'react';
import {
  Link,
  useLocation as useRouterLocation,
  useSearchParams,
} from 'react-router-dom';

import {
  Search,
  SlidersHorizontal,
  X,
  MapPin,
  ChevronDown,
  ArrowRight,
  Check,
  PackageSearch,
  RotateCcw,
  Bell,
} from 'lucide-react';

import OfferFilterDrawer, { SORT_OPTIONS } from '../components/OfferFilterDrawer';
import { CatalogueApi } from '../services/api';
import { Category, Offer, OfferFilterParams } from '../types';
import { useLocation } from '../../../context/LocationContext';

const SUGGESTED_SEARCHES = [
  'Pain complet',
  'Pâtisserie',
  'Épicerie',
];

const formatPrice = (price: number) =>
  `${new Intl.NumberFormat('fr-FR').format(price)} DA`;

const formatTime = (dateString: string) => {
  const date = new Date(dateString);

  if (Number.isNaN(date.getTime())) {
    return 'Horaire non précisé';
  }

  return date.toLocaleTimeString('fr-FR', {
    hour: '2-digit',
    minute: '2-digit',
  });
};

const getDistance = (
  lat1: number,
  lng1: number,
  lat2?: number,
  lng2?: number,
) => {
  if (
    typeof lat2 !== 'number' ||
    typeof lng2 !== 'number' ||
    !Number.isFinite(lat2) ||
    !Number.isFinite(lng2) ||
    (lat2 === 0 && lng2 === 0)
  ) {
    return null;
  }

  const toRadians = (value: number) => (value * Math.PI) / 180;
  const earthRadius = 6371;

  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) ** 2;

  const distance =
    earthRadius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  if (distance < 1) {
    return `${Math.round(distance * 1000)} m`;
  }

  return `${distance.toFixed(1)} km`;
};

const readFilters = (params: URLSearchParams): OfferFilterParams => ({
  q: params.get('q') || undefined,
  category: params.get('category') || undefined,
  minPrice: params.has('minPrice')
    ? Number(params.get('minPrice'))
    : undefined,
  maxPrice: params.has('maxPrice')
    ? Number(params.get('maxPrice'))
    : undefined,
  minDiscount: params.has('minDiscount')
    ? Number(params.get('minDiscount'))
    : undefined,
  available: params.has('available')
    ? params.get('available') === 'true'
    : true,
  sort:
    (params.get('sort') as OfferFilterParams['sort']) || 'distance',
  page: 1,
  limit: 12,
});

interface FilterChip {
  key: string;
  label: string;
  remove: () => void;
}

interface ResultOfferCardProps {
  offer: Offer;
  latitude: number;
  longitude: number;
}

const ResultOfferCard: React.FC<ResultOfferCardProps> = ({
  offer,
  latitude,
  longitude,
}) => {
  const backgroundLocation = useRouterLocation();

  const photo =
    offer.photos?.[0]?.url ||
    'https://images.unsplash.com/photo-1509440159596-0249088772ff?auto=format&fit=crop&w=800&q=80';

  const distance = getDistance(
    latitude,
    longitude,
    offer.shop?.latitude,
    offer.shop?.longitude,
  );

  return (
    <Link
      to={`/offers/${offer.id}`}
      state={{ backgroundLocation }}
      className="group flex min-w-0 flex-col overflow-hidden rounded-[20px] bg-white shadow-[0px_4px_16px_rgba(11,44,37,0.04)] transition hover:-translate-y-1 hover:shadow-lg"
    >
      <div className="relative h-[164px] w-full overflow-hidden bg-[#EBEEE1]">
        <img
          src={photo}
          alt={offer.name}
          loading="lazy"
          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
        />

        <span className="absolute left-[10px] top-[10px] rounded-full bg-[#0B2C25] px-[9px] py-[4px] text-[10px] font-medium text-[#FFFAF0]">
          -{offer.discountPercent}%
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-[8px] p-[18px]">
        <p className="text-[11px] text-[rgba(11,44,37,0.71)]">
          {offer.category?.nameFr || 'Offre'} ·{' '}
          {offer.shop?.address || 'Adresse non précisée'}
        </p>

        <h2 className="line-clamp-2 text-[18px] font-semibold leading-[1.4] text-[#0B2C25]">
          {offer.name}
        </h2>

        <div className="flex flex-wrap items-center gap-[7px]">
          <span className="text-[21px] font-semibold text-[#17664E]">
            {formatPrice(offer.discountedPrice)}
          </span>

          <span className="text-[12px] text-[rgba(11,44,37,0.71)] line-through">
            {formatPrice(offer.originalPrice)}
          </span>
        </div>

        <p className="text-[12px] text-[rgba(11,44,37,0.71)]">
          Retrait avant {formatTime(offer.expiresAt)}
          {distance ? ` · ${distance}` : ''}
        </p>

        <div className="mt-auto flex h-[32px] items-center justify-between pt-1">
          <span className="text-[12px] font-semibold text-[#17664E]">
            Voir l’offre
          </span>

          <ArrowRight
            size={18}
            className="text-[#17664E] transition group-hover:translate-x-1"
          />
        </div>
      </div>
    </Link>
  );
};

export const ExploreOffersPage: React.FC = () => {
  const { location } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  const [categories, setCategories] = useState<Category[]>([]);
  const [offers, setOffers] = useState<Offer[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [totalCount, setTotalCount] = useState(0);
  const [searchInput, setSearchInput] = useState(
    searchParams.get('q') || '',
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [sortOpen, setSortOpen] = useState(false);

  useEffect(() => {
    if (!sortOpen) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSortOpen(false);
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [sortOpen]);

  const filters = useMemo(
    () => readFilters(searchParams),
    [searchParams],
  );

  useEffect(() => {
    setSearchInput(searchParams.get('q') || '');
  }, [searchParams]);

  // Load real categories from the existing catalogue API.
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

  // Load offers using the existing supported filter parameters.
  useEffect(() => {
    let cancelled = false;

    const fetchFilteredOffers = async () => {
      setLoading(true);
      setError('');

      try {
        const result = await CatalogueApi.getOffers({
          ...filters,
          lat: location.lat,
          lng: location.lng,
        });

        if (!cancelled) {
          const receivedOffers = result.data || [];

          setOffers(receivedOffers);
          setTotalCount(
            result.pagination?.total ?? receivedOffers.length,
          );
        }
      } catch (err) {
        console.error('Unable to load filtered offers:', err);

        if (!cancelled) {
          setOffers([]);
          setTotalCount(0);
          setError(
            'Impossible de charger les résultats pour le moment.',
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    fetchFilteredOffers();

    return () => {
      cancelled = true;
    };
  }, [filters, location.lat, location.lng, reloadKey]);

  const selectedCategory = categories.find(
    (category) => category.slug === filters.category,
  );

  const activeFilterCount = [
    filters.category,
    filters.minPrice !== undefined,
    filters.maxPrice !== undefined,
    filters.minDiscount !== undefined,
    filters.available === false,
  ].filter(Boolean).length;

  const sortLabel: Record<string, string> = {
    distance: 'Plus proches',
    price: 'Prix croissant',
    discount: 'Meilleures réductions',
    deadline: 'Expiration la plus proche',
  };

  const updateParams = (nextFilters: OfferFilterParams) => {
    const params = new URLSearchParams();

    if (nextFilters.q) {
      params.set('q', nextFilters.q);
    }

    if (nextFilters.category) {
      params.set('category', nextFilters.category);
    }

    if (nextFilters.minPrice !== undefined) {
      params.set('minPrice', String(nextFilters.minPrice));
    }

    if (nextFilters.maxPrice !== undefined) {
      params.set('maxPrice', String(nextFilters.maxPrice));
    }

    if (nextFilters.minDiscount !== undefined) {
      params.set('minDiscount', String(nextFilters.minDiscount));
    }

    if (nextFilters.available === false) {
      params.set('available', 'false');
    }

    if (nextFilters.sort) {
      params.set('sort', nextFilters.sort);
    }

    setSearchParams(params);
  };

  const removeFilter = (key: string) => {
    const nextFilters = { ...filters };

    if (key === 'category') {
      nextFilters.category = undefined;
    }

    if (key === 'minPrice') {
      nextFilters.minPrice = undefined;
    }

    if (key === 'maxPrice') {
      nextFilters.maxPrice = undefined;
    }

    if (key === 'minDiscount') {
      nextFilters.minDiscount = undefined;
    }

    if (key === 'available') {
      nextFilters.available = true;
    }

    updateParams(nextFilters);
  };

  const clearFilters = () => {
    setSearchInput('');

    updateParams({
      available: true,
      sort: 'distance',
      page: 1,
      limit: 12,
    });
  };

  const handleSearch = (event: React.FormEvent) => {
    event.preventDefault();

    updateParams({
      ...filters,
      q: searchInput.trim() || undefined,
      page: 1,
    });
  };

  const handleSuggestedSearch = (term: string) => {
    setSearchInput(term);

    updateParams({
      ...filters,
      q: term,
      page: 1,
    });
  };

  const chips: FilterChip[] = [];

  if (filters.category) {
    chips.push({
      key: 'category',
      label: selectedCategory?.nameFr || filters.category,
      remove: () => removeFilter('category'),
    });
  }

  if (filters.minPrice !== undefined) {
    chips.push({
      key: 'minPrice',
      label: `Dès ${formatPrice(filters.minPrice)}`,
      remove: () => removeFilter('minPrice'),
    });
  }

  if (filters.maxPrice !== undefined) {
    chips.push({
      key: 'maxPrice',
      label: `Jusqu'à ${formatPrice(filters.maxPrice)}`,
      remove: () => removeFilter('maxPrice'),
    });
  }

  if (filters.minDiscount !== undefined) {
    chips.push({
      key: 'minDiscount',
      label: `Réduction ≥ ${filters.minDiscount}%`,
      remove: () => removeFilter('minDiscount'),
    });
  }

  if (filters.available === false) {
    chips.push({
      key: 'available',
      label: 'Toutes les disponibilités',
      remove: () => removeFilter('available'),
    });
  }

  const hasNoResults =
    !loading && !error && offers.length === 0;

  return (
    <div className="min-h-screen bg-[#FFFAF0] px-5 pb-12 pt-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-[1440px] space-y-6">

        {/* PAGE HEADER */}
        <section className="flex flex-wrap items-center justify-between gap-5">
          <div>
            <p className="mb-2 text-[11px] text-[rgba(11,44,37,0.71)]">
              Mon espace / Accueil / Recherche
            </p>

            <h1 className="font-poppins text-[27px] font-semibold tracking-[-0.8px] text-[#0B2C25] sm:text-[30px]">
              {filters.q
                ? `Résultats pour « ${filters.q} »`
                : 'Résultats de recherche'}
            </h1>

            <p className="mt-1 text-[13px] text-[rgba(11,44,37,0.71)]">
              {hasNoResults
                ? 'Aucune offre trouvée'
                : `${totalCount} offre${totalCount > 1 ? 's' : ''}`}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden items-center gap-2 text-[12px] text-[#0B2C25] sm:flex">
              <MapPin size={17} />
              {location.label}
            </div>

            <button
              type="button"
              aria-label="Notifications"
              className="relative flex h-[42px] w-[42px] items-center justify-center rounded-full border border-[rgba(11,44,37,0.10)] bg-white text-[#0B2C25]"
            >
              <Bell size={19} />
              <span className="absolute right-[7px] top-[7px] h-[7px] w-[7px] rounded-full bg-[#17664E]" />
            </button>
          </div>
        </section>

        {/* SEARCH BAR */}
        <form
          onSubmit={handleSearch}
          className="flex w-full items-center gap-[10px]"
        >
          <div className="flex h-[46px] min-w-0 flex-1 items-center gap-[10px] rounded-[14px] border border-[rgba(11,44,37,0.10)] bg-white px-[14px]">
            <Search
              size={20}
              className="shrink-0 text-[#0B2C25]"
            />

            <input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Rechercher une offre, un produit..."
              className="h-full min-w-0 flex-1 bg-transparent text-[12px] text-[#0B2C25] outline-none placeholder:text-[#8A9088]"
            />

            {searchInput && (
              <button
                type="button"
                aria-label="Effacer la recherche"
                onClick={() => setSearchInput('')}
                className="text-[#78847F]"
              >
                <X size={16} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setSortOpen(false);
              setFilterOpen(true);
            }}
            aria-label="Ouvrir les filtres"
            className="relative flex h-[46px] shrink-0 items-center gap-2 rounded-[14px] border border-[rgba(11,44,37,0.10)] bg-white px-4 text-[12px] font-semibold text-[#0B2C25] transition hover:border-[#A8C6AD] hover:bg-[#F4F7EF]"
          >
            <SlidersHorizontal size={18} />
            <span className="hidden sm:inline">Filtres</span>

            {activeFilterCount > 0 && (
              <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#17664E] px-1 text-[10px] font-bold text-white">
                {activeFilterCount}
              </span>
            )}
          </button>

          <button type="submit" className="sr-only">
            Rechercher
          </button>
        </form>

        {/* ACTIVE FILTER CHIPS */}
        {chips.length > 0 && (
          <section className="flex flex-wrap items-center gap-2">
            {chips.map((chip) => (
              <button
                type="button"
                key={chip.key}
                onClick={chip.remove}
                className="flex items-center gap-[6px] rounded-full bg-[#0B2C25] px-[14px] py-[8px] text-[12px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
              >
                {chip.label}
                <X size={14} />
              </button>
            ))}

            <button
              type="button"
              onClick={clearFilters}
              className="text-[12px] font-semibold text-[#17664E] underline underline-offset-2"
            >
              Tout effacer
            </button>
          </section>
        )}

        {/* LOADING STATE */}
        {loading && (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((item) => (
              <div
                key={item}
                className="h-[360px] animate-pulse rounded-[20px] bg-[#EBEEE1]"
              />
            ))}
          </div>
        )}

        {/* ERROR STATE */}
        {!loading && error && (
          <div className="rounded-[20px] border border-[#E8E6DF] bg-white p-12 text-center">
            <p className="text-sm text-[#526C63]">{error}</p>

            <button
              type="button"
              onClick={() => setReloadKey((value) => value + 1)}
              className="mt-4 rounded-[12px] bg-[#0B2C25] px-5 py-3 text-xs font-semibold text-white transition hover:bg-[#17664E]"
            >
              Réessayer
            </button>
          </div>
        )}

        {/* RESULTS HEADER AND SORTING */}
        {!loading && !error && offers.length > 0 && (
          <>
            <section className="flex flex-wrap items-center gap-3">
              <div className="flex items-end gap-2">
                <h2 className="text-[18px] font-semibold text-[#0B2C25]">
                  {totalCount} offre{totalCount > 1 ? 's' : ''}
                </h2>

                <p className="pb-[2px] text-[12px] text-[rgba(11,44,37,0.71)]">
                  · triées par {sortLabel[filters.sort || 'distance']}
                </p>
              </div>

              <div className="flex-1" />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setSortOpen((current) => !current)}
                  aria-haspopup="listbox"
                  aria-expanded={sortOpen}
                  aria-label="Trier les résultats"
                  className={`flex h-[38px] items-center gap-[6px] rounded-full border bg-white px-[14px] text-[12px] text-[#0B2C25] transition hover:border-[#17664E]/40 ${
                    sortOpen
                      ? 'border-[#17664E] ring-2 ring-[#17664E]/10'
                      : 'border-[rgba(11,44,37,0.10)]'
                  }`}
                >
                  <span className="whitespace-nowrap font-medium text-[#78847F]">
                    Trier :
                  </span>
                  <span className="max-w-[170px] truncate font-semibold">
                    {sortLabel[filters.sort || 'distance']}
                  </span>
                  <ChevronDown
                    size={14}
                    className={`shrink-0 text-[#78847F] transition-transform ${
                      sortOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {sortOpen && (
                  <>
                    <button
                      type="button"
                      aria-label="Fermer le tri"
                      onClick={() => setSortOpen(false)}
                      className="fixed inset-0 z-30 cursor-default"
                    />

                    <div
                      role="listbox"
                      aria-label="Trier par"
                      className="absolute right-0 top-[calc(100%+8px)] z-40 w-[240px] overflow-hidden rounded-[14px] border border-[#E8E6DF] bg-white p-1.5 shadow-[0px_16px_40px_rgba(11,44,37,0.16)]"
                    >
                      {SORT_OPTIONS.map(({ value, label, Icon }) => {
                        const selected = (filters.sort || 'distance') === value;

                        return (
                          <button
                            key={value}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => {
                              updateParams({
                                ...filters,
                                sort: value,
                                page: 1,
                              });
                              setSortOpen(false);
                            }}
                            className={`flex w-full items-center gap-2.5 rounded-[10px] px-3 py-2.5 text-left text-[12px] transition hover:bg-[#F4F7EF] ${
                              selected
                                ? 'bg-[#DBF0DD] font-semibold text-[#0B2C25]'
                                : 'font-medium text-[#536159]'
                            }`}
                          >
                            <Icon
                              size={15}
                              className={
                                selected ? 'text-[#17664E]' : 'text-[#78847F]'
                              }
                            />
                            <span className="flex-1">{label}</span>
                            {selected && (
                              <Check
                                size={14}
                                strokeWidth={3}
                                className="text-[#17664E]"
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              <Link
                to="/map"
                className="flex h-[38px] items-center justify-center gap-[6px] rounded-full border border-[rgba(11,44,37,0.10)] bg-white px-[14px] text-[12px] font-medium text-[#0B2C25] transition hover:bg-[#DBF0DD]"
              >
                <MapPin size={16} />
                Voir sur la carte
              </Link>
            </section>

            {/* OFFER CARDS */}
            <div className="grid grid-cols-1 items-stretch gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {offers.map((offer) => (
                <ResultOfferCard
                  key={offer.id}
                  offer={offer}
                  latitude={location.lat}
                  longitude={location.lng}
                />
              ))}

              {chips.length > 0 && (
                <div className="flex min-h-[330px] flex-col items-center justify-center gap-[14px] rounded-[20px] bg-[#DBF0DD] p-8 text-center">
                  <div className="flex h-[48px] w-[48px] items-center justify-center rounded-full bg-white text-[#17664E]">
                    <RotateCcw size={22} />
                  </div>

                  <h3 className="text-[15px] font-semibold text-[#0B2C25]">
                    Pas assez de choix ?
                  </h3>

                  <p className="max-w-[240px] text-[12px] leading-relaxed text-[rgba(11,44,37,0.71)]">
                    Retirez un filtre pour voir plus d’offres près de vous.
                  </p>

                  <button
                    type="button"
                    onClick={clearFilters}
                    className="rounded-full bg-[#0B2C25] px-[18px] py-[9px] text-[12px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
                  >
                    Effacer les filtres
                  </button>
                </div>
              )}
            </div>

            {totalCount > offers.length && (
              <p className="text-center text-[11px] text-[#526C63]">
                Affichage de {offers.length} offres sur {totalCount}.
              </p>
            )}
          </>
        )}

        {/* FIGMA EMPTY SEARCH STATE */}
        {hasNoResults && (
          <section className="flex w-full flex-col items-center rounded-[20px] border border-[rgba(11,44,37,0.10)] bg-white px-5 py-12 text-center sm:px-8 sm:py-[56px]">
            <div className="flex h-[84px] w-[84px] shrink-0 items-center justify-center rounded-full bg-[#DBF0DD] text-[#17664E]">
              <PackageSearch size={36} strokeWidth={1.7} />
            </div>

            <h2 className="mt-[14px] text-[20px] font-semibold leading-tight text-[#0B2C25] sm:text-[22px]">
              {filters.q
                ? `Aucune offre pour « ${filters.q} »`
                : 'Aucune offre ne correspond à vos filtres'}
            </h2>

            <p className="mt-[10px] max-w-[420px] text-[13px] leading-[21px] text-[rgba(11,44,37,0.71)]">
              Nous n’avons rien trouvé avec ces filtres. Essayez un autre
              mot-clé ou retirez un filtre.
            </p>

            <div className="mt-[22px] flex w-full flex-col items-center justify-center gap-3 sm:w-auto sm:flex-row">
              <button
                type="button"
                onClick={clearFilters}
                className="flex h-[46px] w-full items-center justify-center rounded-[14px] bg-[#0B2C25] px-6 text-[13px] font-medium text-[#FFFAF0] transition hover:bg-[#17664E] sm:w-auto"
              >
                Effacer les filtres
              </button>

              <Link
                to="/map"
                className="flex h-[46px] w-full items-center justify-center gap-2 rounded-[14px] border border-[rgba(11,44,37,0.10)] bg-white px-6 text-[13px] font-medium text-[#0B2C25] transition hover:bg-[#FFFAF0] sm:w-auto"
              >
                <MapPin size={18} />
                Voir la carte
              </Link>
            </div>

            <div className="mt-[26px] flex flex-wrap items-center justify-center gap-2">
              <span className="mr-1 text-[12px] text-[rgba(11,44,37,0.71)]">
                Essayez plutôt :
              </span>

              {SUGGESTED_SEARCHES.map((term) => (
                <button
                  type="button"
                  key={term}
                  onClick={() => handleSuggestedSearch(term)}
                  className="rounded-full border border-[rgba(11,44,37,0.10)] bg-white px-[14px] py-[8px] text-[12px] font-medium text-[#0B2C25] transition hover:border-[#17664E] hover:bg-[#DBF0DD]"
                >
                  {term}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* FILTER DRAWER — same panel as on the home page */}
        <OfferFilterDrawer
          open={filterOpen}
          onClose={() => setFilterOpen(false)}
          categories={categories}
          filters={filters}
          selectedCategory={filters.category}
          onApply={(nextFilters, category) => {
            updateParams({
              ...filters,
              ...nextFilters,
              category,
              page: 1,
            });
          }}
        />
      </div>
    </div>
  );
};

export default ExploreOffersPage;
