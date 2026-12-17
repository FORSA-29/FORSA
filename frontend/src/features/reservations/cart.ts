// frontend/src/features/reservations/cart.ts
// Panier client partage : « Ajouter au panier » (page detail de l'offre MS2)
// range l'article ici SANS créer de réservation. La confirmation se fait
// dans la page Panier, qui appelle alors MS3 (POST /api/reservations) pour
// chaque article.
//
// Persistance : le panier est lié au COMPTE, pas au navigateur. Il est
// stocké côté MS3 (GET/PUT /api/reservations/cart, clé = id utilisateur MS1
// du JWT) ; le localStorage n'est qu'un cache d'affichage réactif
// (useSyncExternalStore : badge sidebar, page panier, page detail).
// Sans session, le panier reste local (invité) puis fusionne au serveur à
// la connexion. Avant cette synchro, le même compte avait un panier
// différent par navigateur.
import { useEffect, useSyncExternalStore } from 'react';
import { authFetch, getAccessToken, getStoredUser } from '../auth/services/authService';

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
const API_BASE = (import.meta.env.VITE_MS3_API_BASE_URL ?? '').replace(/\/+$/, '');
const CART_PATH = `${API_BASE}/api/reservations/cart`;

function isValidCartEntry(item: unknown): item is CartItem {
  if (!item || typeof item !== 'object') return false;
  const entry = item as Partial<CartItem>;
  return (
    typeof entry.offerId === 'string' &&
    typeof entry.shopId === 'string' &&
    typeof entry.quantity === 'number' &&
    typeof entry.unitPrice === 'number'
  );
}

function loadCart(): CartItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidCartEntry);
  } catch {
    return [];
  }
}

let items: CartItem[] = loadCart();
const listeners = new Set<() => void>();

let applyingRemote = false;
let pushTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<void> | null = null;
let lastSyncedUserId = '';
let lastSyncAt = 0;

function currentUserId(): string {
  try {
    return getStoredUser()?.id || '';
  } catch {
    return '';
  }
}

function canSyncCustomerCart(): boolean {
  if (!getAccessToken()) return false;
  try {
    const user = getStoredUser() as { role?: string; activeMode?: string; roles?: string[] } | null;
    if (!user) return false;
    const role = (user.role || '').toUpperCase();
    const roles = Array.isArray(user.roles) ? user.roles.map((r) => String(r).toUpperCase()) : [];
    if (role === 'ADMIN' || roles.includes('ADMIN')) return false;
    const activeMode = (localStorage.getItem('forsa_active_mode') || user.activeMode || '').toLowerCase();
    if (activeMode === 'merchant' || activeMode === 'admin') return false;
    if (typeof window !== 'undefined' && (window.location.pathname.startsWith('/merchant') || window.location.pathname.startsWith('/admin'))) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function schedulePush(): void {
  if (applyingRemote || !canSyncCustomerCart()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushCart(items);
  }, 400);
}

function emit(next: CartItem[]): void {
  items = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Stockage plein/indisponible : le panier reste en mémoire.
  }
  listeners.forEach((listener) => listener());
  schedulePush();
}

async function pushCart(snapshot: CartItem[]): Promise<void> {
  if (!canSyncCustomerCart()) return;
  try {
    const res = await authFetch(CART_PATH, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: snapshot }),
    });
    if (!res.ok) return; // le cache local reste ; la prochaine synchro réessaiera
  } catch {
    // Hors-ligne : pareil, mutation conservée localement.
  }
}

async function fetchServerCart(): Promise<CartItem[] | null> {
  try {
    const res = await authFetch(CART_PATH, { method: 'GET' });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as Record<string, any> | null;
    if (!json) return null;
    const rawItems = Array.isArray(json.items)
      ? json.items
      : Array.isArray(json.data?.items)
        ? json.data.items
        : Array.isArray(json.data)
          ? json.data
          : null;
    if (!rawItems) return null;
    return rawItems.filter(isValidCartEntry);
  } catch {
    return null;
  }
}

/** Union serveur ∪ local : le serveur fait foi pour les articles connus,
 *  les articles locaux inconnus du serveur (visiteur devenu connecté) sont
 *  conservés puis poussés. */
function mergeCartItems(serverItems: CartItem[], localItems: CartItem[]): CartItem[] {
  const merged = [...serverItems];
  const known = new Set(serverItems.map((item) => item.offerId));
  for (const local of localItems) {
    if (!known.has(local.offerId)) merged.push(local);
  }
  return merged;
}

/**
 * Charge le panier du compte depuis MS3 et le fusionne avec le cache local.
 * Appelé au montage des composants panier et à chaque événement de session
 * (`forsa_user_updated` : login, restauration, changement de profil).
 * Neutralisé (throttle 10 s) sur les montages répétés, forcé sur événement.
 */
export async function syncCartFromServer(options?: { force?: boolean }): Promise<void> {
  if (!canSyncCustomerCart()) return;
  const userId = currentUserId();
  if (!options?.force && syncInFlight) return syncInFlight;
  if (!options?.force && Date.now() - lastSyncAt < 10_000 && lastSyncedUserId === userId && userId) {
    return;
  }
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      const serverItems = await fetchServerCart();
      if (serverItems === null) return;
      // Changement de compte depuis la dernière synchro : le cache local
      // appartenait à l'ancien utilisateur, on adopte le panier serveur tel quel.
      const accountChanged =
        lastSyncedUserId !== '' && userId !== '' && lastSyncedUserId !== userId;
      const merged = accountChanged ? serverItems : mergeCartItems(serverItems, items);
      const differsFromServer = JSON.stringify(merged) !== JSON.stringify(serverItems);
      applyingRemote = true;
      emit(merged);
      applyingRemote = false;
      lastSyncedUserId = userId;
      lastSyncAt = Date.now();
      if (differsFromServer) void pushCart(merged);
    } catch {
      // Réseau : on garde le cache local affiché.
    } finally {
      syncInFlight = null;
    }
  })();
  return syncInFlight;
}

if (typeof window !== 'undefined') {
  window.addEventListener('forsa_user_updated', () => {
    void syncCartFromServer({ force: true });
  });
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
  useEffect(() => {
    void syncCartFromServer();
  }, []);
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
