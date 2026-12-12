// frontend/src/features/catalogue/components/OfferFilterDrawer.tsx
// Panneau Filtres partage entre l'accueil (HomeSearchControls) et la page de
// resultats de recherche (ExploreOffersPage). Avant, seul l'accueil avait ce
// panneau : le bouton Filtres des resultats naviguait vers l'accueil au lieu
// de l'ouvrir. Le tri est une liste d'options cochables (pas de <select> natif,
// dont la liste deroulante Windows est bleue et impossible a styler).
import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock3,
  MapPin,
  Percent,
  RotateCcw,
  Tag,
  X,
} from 'lucide-react';

import { Category, OfferFilterParams } from '../types';

export const SORT_OPTIONS = [
  { value: 'distance', label: 'Plus proches', Icon: MapPin },
  { value: 'price', label: 'Prix croissant', Icon: Tag },
  { value: 'discount', label: 'Meilleures réductions', Icon: Percent },
  { value: 'deadline', label: 'Expiration la plus proche', Icon: Clock3 },
] as const;

export type SortValue = (typeof SORT_OPTIONS)[number]['value'];

interface OfferFilterDrawerProps {
  open: boolean;
  onClose: () => void;
  categories: Category[];
  filters: OfferFilterParams;
  selectedCategory?: string;
  onApply: (filters: OfferFilterParams, category?: string) => void;
}

export const OfferFilterDrawer: React.FC<OfferFilterDrawerProps> = ({
  open,
  onClose,
  categories,
  filters,
  selectedCategory,
  onApply,
}) => {
  const [draftCategory, setDraftCategory] = useState(selectedCategory || '');
  const [minPrice, setMinPrice] = useState(filters.minPrice?.toString() || '');
  const [maxPrice, setMaxPrice] = useState(filters.maxPrice?.toString() || '');
  const [minDiscount, setMinDiscount] = useState(filters.minDiscount ?? 0);
  const [available, setAvailable] = useState(filters.available ?? true);
  const [sort, setSort] = useState<OfferFilterParams['sort']>(
    filters.sort || 'distance',
  );

  useEffect(() => {
    if (!open) return;

    setDraftCategory(selectedCategory || '');
    setMinPrice(filters.minPrice?.toString() || '');
    setMaxPrice(filters.maxPrice?.toString() || '');
    setMinDiscount(filters.minDiscount ?? 0);
    setAvailable(filters.available ?? true);
    setSort(filters.sort || 'distance');
  }, [open, selectedCategory, filters]);

  useEffect(() => {
    if (!open) return;

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [open, onClose]);

  if (!open) return null;

  const applyFilters = () => {
    const nextFilters: OfferFilterParams = {
      minPrice: minPrice.trim() ? Number(minPrice) : undefined,
      maxPrice: maxPrice.trim() ? Number(maxPrice) : undefined,
      minDiscount: minDiscount > 0 ? minDiscount : undefined,
      available,
      sort,
    };

    onApply(nextFilters, draftCategory || undefined);
    onClose();
  };

  const resetFilters = () => {
    setDraftCategory('');
    setMinPrice('');
    setMaxPrice('');
    setMinDiscount(0);
    setAvailable(true);
    setSort('distance');
  };

  return (
    <div className="fixed inset-0 z-[120]">
      <button
        type="button"
        aria-label="Fermer les filtres"
        onClick={onClose}
        className="absolute inset-0 bg-[rgba(55,58,55,0.38)] backdrop-blur-[2px]"
      />

      <aside className="absolute bottom-0 right-0 top-0 flex w-full max-w-[440px] flex-col overflow-hidden rounded-l-[24px] bg-[#FFFAF0] shadow-[-12px_0px_40px_rgba(11,44,37,0.14)]">
        {/* DRAWER HEADER */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#EAE7DD] px-7 py-6">
          <div>
            <h2 className="font-poppins text-[21px] font-semibold text-[#0B2C25]">
              Filtres
            </h2>
            <p className="mt-1 text-[11px] text-[#78847F]">
              Affinez votre recherche
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EBEEE1] text-[#0B2C25] transition hover:bg-[#DBF0DD]"
          >
            <X size={18} />
          </button>
        </div>

        {/* DRAWER CONTENT */}
        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-7 py-6">
          {/* CATEGORY */}
          <section>
            <h3 className="mb-4 text-[14px] font-semibold text-[#0B2C25]">
              Catégorie
            </h3>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDraftCategory('')}
                className={`rounded-full border px-4 py-[9px] text-[11px] font-medium transition ${
                  !draftCategory
                    ? 'border-[#17664E] bg-[#DBF0DD] text-[#17664E]'
                    : 'border-[#E2E1D8] bg-white text-[#536159] hover:border-[#A8C6AD]'
                }`}
              >
                Tout
              </button>

              {categories.map((category) => (
                <button
                  type="button"
                  key={category.id}
                  onClick={() => setDraftCategory(category.slug)}
                  className={`rounded-full border px-4 py-[9px] text-[11px] font-medium transition ${
                    draftCategory === category.slug
                      ? 'border-[#17664E] bg-[#DBF0DD] text-[#17664E]'
                      : 'border-[#E2E1D8] bg-white text-[#536159] hover:border-[#A8C6AD]'
                  }`}
                >
                  {category.nameFr}
                </button>
              ))}
            </div>
          </section>

          {/* PRICE RANGE */}
          <section>
            <h3 className="mb-4 text-[14px] font-semibold text-[#0B2C25]">
              Prix (DA)
            </h3>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-2">
                <span className="text-[10px] text-[#78847F]">
                  Prix minimum
                </span>
                <input
                  type="number"
                  min="0"
                  value={minPrice}
                  onChange={(event) => setMinPrice(event.target.value)}
                  placeholder="0"
                  className="h-[43px] w-full rounded-[10px] border border-[#E2E1D8] bg-white px-3 text-[12px] text-[#0B2C25] outline-none focus:border-[#17664E]"
                />
              </label>

              <label className="flex flex-col gap-2">
                <span className="text-[10px] text-[#78847F]">
                  Prix maximum
                </span>
                <input
                  type="number"
                  min="0"
                  value={maxPrice}
                  onChange={(event) => setMaxPrice(event.target.value)}
                  placeholder="Sans limite"
                  className="h-[43px] w-full rounded-[10px] border border-[#E2E1D8] bg-white px-3 text-[12px] text-[#0B2C25] outline-none focus:border-[#17664E]"
                />
              </label>
            </div>
          </section>

          {/* MINIMUM DISCOUNT */}
          <section>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-[14px] font-semibold text-[#0B2C25]">
                Réduction minimale
              </h3>
              <span className="rounded-full bg-[#DBF0DD] px-3 py-1 text-[11px] font-semibold text-[#17664E]">
                {minDiscount}%
              </span>
            </div>

            <input
              type="range"
              min="0"
              max="90"
              step="5"
              value={minDiscount}
              onChange={(event) =>
                setMinDiscount(Number(event.target.value))
              }
              className="h-[5px] w-full cursor-pointer accent-[#17664E]"
            />

            <div className="mt-2 flex justify-between text-[10px] text-[#78847F]">
              <span>0%</span>
              <span>45%</span>
              <span>90%</span>
            </div>
          </section>

          {/* AVAILABILITY */}
          <section className="flex items-center justify-between rounded-[13px] bg-[#EBEEE1] px-4 py-4">
            <div>
              <h3 className="text-[13px] font-semibold text-[#0B2C25]">
                Offres disponibles
              </h3>
              <p className="mt-1 text-[10px] text-[#78847F]">
                Masquer les offres indisponibles
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={available}
              onClick={() => setAvailable((current) => !current)}
              className={`relative h-[24px] w-[43px] shrink-0 rounded-full transition ${
                available ? 'bg-[#17664E]' : 'bg-[#B8BDB4]'
              }`}
            >
              <span
                className={`absolute top-[3px] flex h-[18px] w-[18px] items-center justify-center rounded-full bg-white transition ${
                  available ? 'left-[22px]' : 'left-[3px]'
                }`}
              >
                {available && <Check size={11} className="text-[#17664E]" />}
              </span>
            </button>
          </section>

          {/* SORT — custom option list (no native <select>) */}
          <section>
            <h3 className="mb-3 text-[14px] font-semibold text-[#0B2C25]">
              Trier par
            </h3>

            <div className="space-y-2" role="radiogroup" aria-label="Trier par">
              {SORT_OPTIONS.map(({ value, label, Icon }) => {
                const selected = sort === value;

                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setSort(value)}
                    className={`flex w-full items-center gap-3 rounded-[12px] border px-4 py-3 text-left transition ${
                      selected
                        ? 'border-[#17664E] bg-[#DBF0DD]'
                        : 'border-[#E2E1D8] bg-white hover:border-[#A8C6AD]'
                    }`}
                  >
                    <span
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                        selected
                          ? 'bg-[#17664E] text-white'
                          : 'bg-[#EBEEE1] text-[#536159]'
                      }`}
                    >
                      <Icon size={15} />
                    </span>

                    <span
                      className={`flex-1 text-[12px] font-medium ${
                        selected ? 'text-[#0B2C25]' : 'text-[#536159]'
                      }`}
                    >
                      {label}
                    </span>

                    {selected && (
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#17664E] text-white">
                        <Check size={12} strokeWidth={3} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* FIXED DRAWER FOOTER */}
        <div className="flex shrink-0 items-center gap-3 border-t border-[#EAE7DD] bg-[#FFFAF0] px-7 py-5">
          <button
            type="button"
            onClick={resetFilters}
            className="flex h-[48px] flex-1 items-center justify-center gap-2 rounded-[12px] border border-[#DADDD2] bg-white text-[12px] font-semibold text-[#0B2C25] transition hover:bg-[#EBEEE1]"
          >
            <RotateCcw size={15} />
            Réinitialiser
          </button>

          <button
            type="button"
            onClick={applyFilters}
            className="h-[48px] flex-[1.25] rounded-[12px] bg-[#0B2C25] px-4 text-[12px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
          >
            Afficher les offres
          </button>
        </div>
      </aside>
    </div>
  );
};

export default OfferFilterDrawer;
