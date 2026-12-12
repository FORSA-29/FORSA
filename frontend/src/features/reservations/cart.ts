// frontend/src/features/reservations/cart.ts
// Panier client partage : « Ajouter au panier » (page detail de l'offre MS2)
// range l'article ici SANS créer de réservation. La confirmation se fait
// dans la page Panier, qui appelle alors MS3 (POST /api/reservations) pour
// chaque article. Le panier est persiste en localStorage et reactivity via
// useSyncExternalStore (badge sidebar, page panier, page detail).
import { useSyncExternalStore } from 'react';

export interface CartItem {
  offerId: string;
  shopId: string;
  offerTitle: string;
  shopName?: string;
  shopAddress?: string;
  photoUrl?: string;
  unitPrice: number;
  /** Stock connu au moment de l'ajout : plafond de la quantité. */
  quantityAvailable: number;
  quantity: number;
}

const STORAGE_KEY = 'forsa_cart';

function loadCart(): CartItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CartItem =>
        Boolean(item) &&
        typeof item.offerId === 'string' &&
        typeof item.shopId === 'string' &&
        typeof item.quantity === 'number' &&
        typeof item.unitPrice === 'number',
    );
  } catch {
    return [];
  }
}

let items: CartItem[] = loadCart();
const listeners = new Set<() => void>();

function emit(next: CartItem[]) {
  items = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Stockage plein/indisponible : le panier reste en mémoire.
  }
  listeners.forEach((listener) => listener());
}

function subscribeCart(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getCartSnapshot(): CartItem[] {
  return items;
}

/** Composants réactifs : sidebar (badge), page panier, page détail. */
export function useCartItems(): CartItem[] {
  return useSyncExternalStore(subscribeCart, getCartSnapshot, getCartSnapshot);
}

/** Ajoute (ou fusionne) un article dans le panier, plafond = stock connu. */
export function addToCart(
  item: Omit<CartItem, 'quantity'> & { quantity?: number },
): void {
  const quantity = Math.max(1, item.quantity ?? 1);
  const existing = items.find((entry) => entry.offerId === item.offerId);

  if (existing) {
    const mergedQuantity = Math.min(
      existing.quantity + quantity,
      Math.max(1, item.quantityAvailable || existing.quantityAvailable),
    );
    emit(
      items.map((entry) =>
        entry.offerId === item.offerId
          ? {
              ...entry,
              ...item,
              quantity: mergedQuantity,
            }
          : entry,
      ),
    );
    return;
  }

  emit([
    ...items,
    {
      ...item,
      quantity: Math.min(
        quantity,
        Math.max(1, item.quantityAvailable || quantity),
      ),
    },
  ]);
}

/** Quantité 0 (ou retrait explicite) = suppression de l'article. */
export function updateCartQuantity(offerId: string, quantity: number): void {
  if (quantity <= 0) {
    removeFromCart(offerId);
    return;
  }

  emit(
    items.map((entry) =>
      entry.offerId === offerId
        ? {
            ...entry,
            quantity: Math.min(
              Math.max(1, quantity),
              Math.max(1, entry.quantityAvailable || quantity),
            ),
          }
        : entry,
    ),
  );
}

export function removeFromCart(offerId: string): void {
  emit(items.filter((entry) => entry.offerId !== offerId));
}

export function clearCart(): void {
  emit([]);
}

export function cartTotalQuantity(cartItems: CartItem[]): number {
  return cartItems.reduce((sum, item) => sum + item.quantity, 0);
}

export function cartTotalPrice(cartItems: CartItem[]): number {
  return cartItems.reduce(
    (sum, item) => sum + item.unitPrice * item.quantity,
    0,
  );
}
