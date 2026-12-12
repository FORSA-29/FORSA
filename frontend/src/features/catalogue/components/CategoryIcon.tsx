// frontend/src/features/catalogue/components/CategoryIcon.tsx
// MS2 stocke `category.icon` sous forme de clé texte (« croissant », « apple »…)
// ou d'émoji selon les données. On traduit clés ET émojis connus en icônes du
// design system FORSA (DsIcons), et sinon on affiche l'initiale du nom de la
// catégorie renvoyée par l'API — jamais de texte technique (« croissant »
// affiché tel quel), jamais d'émoji hors DS, ni d'image codée en dur.
import React from 'react';
import {
  Apple,
  Beef,
  CakeSlice,
  Carrot,
  Coffee,
  Croissant,
  Fish,
  Milk,
  Package,
  Pizza,
  ShoppingBasket,
  Store,
  UtensilsCrossed,
  type LucideIcon,
} from '../../../components/ui/DsIcons';

const ICON_BY_KEY: Record<string, LucideIcon> = {
  croissant: Croissant,
  bread: Croissant,
  bakery: Croissant,
  boulangerie: Croissant,
  apple: Apple,
  fruit: Apple,
  fruits: Apple,
  utensils: UtensilsCrossed,
  'utensils-crossed': UtensilsCrossed,
  restaurant: UtensilsCrossed,
  repas: UtensilsCrossed,
  shopping: ShoppingBasket,
  epicerie: ShoppingBasket,
  grocery: ShoppingBasket,
  milk: Milk,
  dairy: Milk,
  laitier: Milk,
  cake: CakeSlice,
  patisserie: CakeSlice,
  dessert: CakeSlice,
  carrot: Carrot,
  vegetable: Carrot,
  vegetables: Carrot,
  legumes: Carrot,
  beef: Beef,
  meat: Beef,
  viande: Beef,
  fish: Fish,
  poisson: Fish,
  coffee: Coffee,
  pizza: Pizza,
};

// Émojis éventuellement renvoyés par l'API/mocks : traduits en icônes DS,
// jamais affichés tels quels (hors design system).
const ICON_BY_EMOJI: Record<string, LucideIcon> = {
  '🥐': Croissant,
  '🍞': Croissant,
  '🥖': Croissant,
  '🍎': Apple,
  '🍏': Apple,
  '🍐': Apple,
  '🍊': Apple,
  '🥕': Carrot,
  '🥦': Carrot,
  '🥬': Carrot,
  '🥩': Beef,
  '🍗': UtensilsCrossed,
  '🐟': Fish,
  '🦐': Fish,
  '🥛': Milk,
  '🧀': Milk,
  '☕': Coffee,
  '🍰': CakeSlice,
  '🎂': CakeSlice,
  '🍕': Pizza,
  '🛒': ShoppingBasket,
  '🧺': ShoppingBasket,
  '🏪': Store,
  '📦': Package,
};

interface CategoryIconProps {
  icon?: string;
  name?: string;
  size?: number;
}

export const CategoryIcon: React.FC<CategoryIconProps> = ({ icon, name, size = 18 }) => {
  const keyIcon = icon ? ICON_BY_KEY[icon.trim().toLowerCase()] : undefined;
  if (keyIcon) {
    const Icon = keyIcon;
    return <Icon size={size} className="shrink-0 text-[#17664E]" aria-hidden="true" />;
  }

  // Émoji renvoyé par l'API : traduit en icône DS si connu, sinon initiale
  // du nom (aucun émoji brut hors design system).
  const emojiIcon = icon ? ICON_BY_EMOJI[icon.trim()] : undefined;
  if (emojiIcon) {
    const Icon = emojiIcon;
    return <Icon size={size} className="shrink-0 text-[#17664E]" aria-hidden="true" />;
  }

  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-full bg-[#DBF0DD] font-poppins font-semibold text-[#17664E]"
      style={{ width: size + 8, height: size + 8, fontSize: size - 4 }}
    >
      {(name?.trim().charAt(0) || '?').toUpperCase()}
    </span>
  );
};

export default CategoryIcon;
