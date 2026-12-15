import React, { useState } from 'react';
import { Package, Search, SlidersHorizontal, X } from '../../../components/ui/DsIcons';

import { Category, Offer, OfferFilterParams } from '../types';
import OfferFilterDrawer from './OfferFilterDrawer';

interface HomeSearchControlsProps {
  categories: Category[];
  offers: Offer[];
  searchInput: string;
  onSearchInputChange: (value: string) => void;
  onSearch: (value: string) => void;
  selectedCategory?: string;
  onCategoryChange: (category?: string) => void;
  filters: OfferFilterParams;
  onApplyFilters: (filters: OfferFilterParams, category?: string) => void;
}

const HomeSearchControls: React.FC<HomeSearchControlsProps> = ({
  categories,
  offers,
  searchInput,
  onSearchInputChange,
  onSearch,
  selectedCategory,
  filters,
  onApplyFilters,
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

  const activeFilterCount = [
    selectedCategory,
    filters.minPrice !== undefined,
    filters.maxPrice !== undefined,
    (filters.minDiscount ?? 0) > 0,
    filters.available === false,
  ].filter(Boolean).length;

  const matchingOffers = searchInput.trim()
    ? offers
        .filter((offer) => {
          const query = searchInput.toLowerCase();

          return (
            offer.name.toLowerCase().includes(query) ||
            offer.description.toLowerCase().includes(query) ||
            offer.shop?.name?.toLowerCase().includes(query) ||
            offer.category?.nameFr?.toLowerCase().includes(query)
          );
        })
        .slice(0, 4)
    : offers.slice(0, 3);

  const submitSearch = (value = searchInput) => {
    onSearch(value.trim());
    setSearchOpen(false);
  };

  return (
    <>
      {/* SEARCH BAR */}
      <div className="relative mb-4 flex max-w-[666px] gap-2 sm:mb-6 sm:gap-3">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submitSearch();
          }}
          className="relative flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[13px] border border-[#E6E4DD] bg-white px-3 sm:h-[46px] sm:gap-3 sm:px-4"
        >
          <Search size={18} className="shrink-0 text-[#0B2C25]" />

          <input
            type="search"
            value={searchInput}
            onChange={(event) => onSearchInputChange(event.target.value)}
            onFocus={() => setSearchOpen(true)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setSearchOpen(false);
            }}
            placeholder="Rechercher une offre, un produit..."
            className="h-full w-full bg-transparent text-[13px] text-[#0B2C25] outline-none placeholder:text-[#8A9088] sm:text-sm"
          />

          {searchInput && (
            <button
              type="button"
              aria-label="Effacer la recherche"
              onClick={() => {
                onSearchInputChange('');
                onSearch('');
              }}
              className="shrink-0 text-[#858B82] hover:text-[#0B2C25]"
            >
              <X size={16} />
            </button>
          )}
        </form>

        <button
          type="button"
          onClick={() => {
            setSearchOpen(false);
            setFilterOpen(true);
          }}
          aria-label="Ouvrir les filtres"
          className="flex h-11 shrink-0 items-center gap-2 rounded-[13px] border border-[#E6E4DD] bg-white px-3 text-[12px] font-semibold text-[#0B2C25] transition hover:border-[#A8C6AD] hover:bg-[#F4F7EF] sm:h-[46px] sm:px-4"
        >
          <SlidersHorizontal size={18} />
          <span className="hidden sm:inline">Filtres</span>

          {activeFilterCount > 0 && (
            <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#17664E] px-1 text-[10px] font-bold text-white">
              {activeFilterCount}
            </span>
          )}
        </button>

        {/* SEARCH SUGGESTIONS */}
        {searchOpen && (
          <>
            <button
              type="button"
              aria-label="Fermer les suggestions"
              className="fixed inset-0 z-20 cursor-default"
              onClick={() => setSearchOpen(false)}
            />

            <div className="absolute left-0 right-[59px] top-[54px] z-30 overflow-hidden rounded-[16px] border border-[#E8E6DF] bg-[#FFFAF0] p-4 shadow-[0px_12px_32px_rgba(11,44,37,0.13)]">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="font-poppins text-[13px] font-semibold text-[#0B2C25]">
                  {searchInput.trim()
                    ? 'Résultats correspondants'
                    : 'Offres disponibles'}
                </h3>

                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="text-[#78847F]"
                  aria-label="Fermer"
                >
                  <X size={16} />
                </button>
              </div>

              {matchingOffers.length > 0 ? (
                <div className="flex flex-col">
                  {matchingOffers.map((offer) => (
                    <button
                      type="button"
                      key={offer.id}
                      onClick={() => {
                        onSearchInputChange(offer.name);
                        submitSearch(offer.name);
                      }}
                      className="flex items-center gap-3 rounded-[11px] px-2 py-2 text-left transition hover:bg-[#EBEEE1]"
                    >
                      {offer.photos?.[0]?.url ? (
                        <img
                          src={offer.photos[0].url}
                          alt=""
                          className="h-10 w-10 shrink-0 rounded-[9px] object-cover"
                        />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[9px] bg-[#EBEEE1] text-[#78847F]">
                          <Package size={18} />
                        </span>
                      )}

                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-semibold text-[#0B2C25]">
                          {offer.name}
                        </span>
                        <span className="mt-1 block truncate text-[10px] text-[#78847F]">
                          {offer.shop?.name || offer.category?.nameFr}
                        </span>
                      </span>

                      <span className="shrink-0 text-[11px] font-semibold text-[#17664E]">
                        {new Intl.NumberFormat('fr-FR').format(
                          offer.discountedPrice,
                        )}{' '}
                        DA
                      </span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="py-4 text-center text-[12px] text-[#78847F]">
                  Aucun résultat parmi les offres actuellement chargées.
                  Essayez de lancer la recherche.
                </p>
              )}

              <button
                type="button"
                onClick={() => submitSearch()}
                className="mt-3 flex w-full items-center justify-center rounded-[10px] bg-[#0B2C25] px-4 py-3 text-[12px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
              >
                Rechercher {searchInput.trim() ? `"${searchInput}"` : 'des offres'}
              </button>
            </div>
          </>
        )}
      </div>

      {/* FILTER DRAWER (shared with the search-results page) */}
      <OfferFilterDrawer
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        categories={categories}
        filters={filters}
        selectedCategory={selectedCategory}
        onApply={onApplyFilters}
      />
    </>
  );
};

export default HomeSearchControls;
