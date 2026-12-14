// frontend/src/features/reservations/CartPage.tsx
// Page « Mon panier » : les articles ajoutés depuis les pages détail des
// offres (MS2) sont récapitulés ici. La confirmation crée une réservation
// MS3 par article (POST /api/reservations) ; les articles confirmés
// apparaissent ensuite dans « Mes réservations » avec leur code de retrait.
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Check,
  Minus,
  Plus,
  Package,
  ShoppingCart,
  Trash2,
  X,
} from '../../components/ui/DsIcons';

import {
  cartTotalPrice,
  clearCart,
  removeFromCart,
  updateCartQuantity,
  useCartItems,
  type CartItem,
} from './cart';
import { ReservationsApi } from './services/reservationsApi';

const formatPrice = (price: number) =>
  `${new Intl.NumberFormat('fr-FR').format(price)} DA`;

interface ConfirmedItem {
  offerId: string;
  offerTitle: string;
  quantity: number;
  totalPrice: number;
  pickupCode?: string | null;
}

export const CartPage: React.FC = () => {
  const navigate = useNavigate();
  const items = useCartItems();
  const [confirming, setConfirming] = useState(false);
  const [confirmed, setConfirmed] = useState<ConfirmedItem[] | null>(null);
  const [errorsByOffer, setErrorsByOffer] = useState<Record<string, string>>(
    {},
  );
  const [confirmingClear, setConfirmingClear] = useState(false);

  const total = cartTotalPrice(items);

  const handleConfirm = async () => {
    if (items.length === 0 || confirming) return;

    setConfirming(true);
    setErrorsByOffer({});

    const succeeded: ConfirmedItem[] = [];
    const failed: Record<string, string> = {};

    // Une réservation MS3 par article (l'API réserve une offre à la fois).
    for (const item of [...items]) {
      const result = await ReservationsApi.createReservation({
        shopId: item.shopId,
        offerId: item.offerId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        offerTitle: item.offerTitle,
        shopName: item.shopName,
        shopAddress: item.shopAddress,
        photoUrl: item.photoUrl,
      });

      if (result.success && result.data) {
        succeeded.push({
          offerId: item.offerId,
          offerTitle: item.offerTitle,
          quantity: item.quantity,
          totalPrice: item.unitPrice * item.quantity,
          pickupCode: result.data.pickupCode,
        });
        removeFromCart(item.offerId);
      } else {
        failed[item.offerId] =
          result.error || 'La réservation de cet article a échoué.';
      }
    }

    setConfirming(false);
    setErrorsByOffer(failed);

    if (succeeded.length > 0) {
      setConfirmed(succeeded);
    }
  };

  // ---------- Écran de confirmation ----------
  if (confirmed) {
    return (
      <div className="min-h-screen bg-[#FFFAF0] pb-32 font-poppins text-[#0B2C25]">
        <div className="mx-auto max-w-[1120px]">
          <p className="mb-2 text-xs font-medium text-[#7B8178]">
            Mon espace / Panier
          </p>
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
            Réservation confirmée
          </h1>

          <div className="mt-6 rounded-[16px] border border-[#DBF0DD] bg-white p-4 shadow-sm sm:p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#17664E] text-white">
                <Check size={22} strokeWidth={3} />
              </span>
              <div>
                <p className="text-[13px] font-semibold">
                  Vos articles sont réservés.
                </p>
                <p className="text-[12px] text-[#78847F]">
                  Présentez votre code de retrait au commerçant. Paiement sur
                  place au retrait.
                </p>
              </div>
            </div>

            <ul className="mt-5 divide-y divide-[#EAE7DD]">
              {confirmed.map((item) => (
                <li
                  key={item.offerId}
                  className="flex flex-wrap items-center gap-3 py-3"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">
                      {item.offerTitle}
                    </span>
                    <span className="text-[11px] text-[#78847F]">
                      {item.quantity} × · {formatPrice(item.totalPrice)}
                    </span>
                  </span>
                  <span className="rounded-full bg-[#DBF0DD] px-3 py-1 text-[12px] font-bold text-[#17664E]">
                    Code : {item.pickupCode || '—'}
                  </span>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => {
                clearCart();
                navigate('/reservations');
              }}
              className="mt-6 flex h-12 w-full items-center justify-center rounded-[14px] bg-[#0B2C25] text-[14px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E]"
            >
              Voir mes réservations
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Panier vide ----------
  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-[#FFFAF0] pb-32 font-poppins text-[#0B2C25]">
        <div className="mx-auto max-w-[1120px]">
          <p className="mb-2 text-xs font-medium text-[#7B8178]">
            Mon espace / Panier
          </p>
          <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
            Mon panier
          </h1>

          <div className="mt-6 flex flex-col items-center rounded-[20px] border border-[#DBF0DD] bg-white px-4 py-8 text-center shadow-sm sm:px-6 sm:py-14">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EBEEE1] text-[#17664E] sm:h-16 sm:w-16">
              <ShoppingCart size={28} className="h-6 w-6 sm:h-7 sm:w-7" />
            </span>
            <p className="mt-4 text-[14px] font-semibold">
              Votre panier est vide
            </p>
            <p className="mt-1 max-w-[380px] text-[12px] text-[#78847F]">
              Ajoutez des offres depuis leur page détail avec « Ajouter au
              panier », puis revenez ici pour confirmer votre réservation.
            </p>
            <Link
              to="/home"
              className="mt-4 flex h-11 items-center justify-center rounded-[14px] bg-[#0B2C25] px-5 text-[13px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E] sm:mt-6 sm:h-12 sm:px-6"
            >
              Découvrir les offres
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Panier ----------
  return (
    <div className="min-h-screen bg-[#FFFAF0] pb-32 font-poppins text-[#0B2C25]">
      <div className="mx-auto max-w-[1120px]">
        <p className="mb-2 text-xs font-medium text-[#7B8178]">
          Mon espace / Panier
        </p>
        <h1 className="text-[19px] font-bold leading-tight tracking-tight sm:text-[30px]">
          Mon panier
        </h1>
        <p className="mt-1 text-sm text-[#73796F]">
          Vérifiez vos articles, puis confirmez : chacun devient une
          réservation chez son commerçant.
        </p>

        <div className="mt-6 space-y-3">
          {items.map((item) => (
            <CartRow
              key={item.offerId}
              item={item}
              error={errorsByOffer[item.offerId]}
              disabled={confirming}
            />
          ))}
        </div>

        {/* Vider tout le panier (confirmation en deux temps) */}
        <div className="mt-4 flex justify-end">
          {confirmingClear ? (
            <span className="flex items-center gap-2 text-[12px]">
              <span className="font-medium text-[#A3362B]">
                Retirer tous les articles ?
              </span>
              <button
                type="button"
                onClick={() => {
                  clearCart();
                  setConfirmingClear(false);
                }}
                className="flex h-[34px] items-center rounded-[10px] bg-[#A3362B] px-3 font-semibold text-white transition hover:opacity-90"
              >
                Vider le panier
              </button>
              <button
                type="button"
                onClick={() => setConfirmingClear(false)}
                className="flex h-[34px] items-center rounded-[10px] border border-[rgba(11,44,37,0.15)] bg-white px-3 font-semibold text-[#0B2C25] transition hover:bg-[#EBEEE1]"
              >
                Annuler
              </button>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingClear(true)}
              disabled={confirming}
              className="flex items-center gap-1.5 text-[12px] font-medium text-[#A3362B] transition hover:underline disabled:opacity-50"
            >
              <Trash2 size={14} />
              Vider le panier
            </button>
          )}
        </div>

        <div className="mt-4 rounded-[20px] border border-[#DBF0DD] bg-white p-4 shadow-sm sm:p-6">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-medium text-[#536159]">
              Total ({items.length} article{items.length > 1 ? 's' : ''})
            </span>
            <span className="text-[15px] font-bold text-[#17664E] sm:text-[20px]">
              {formatPrice(total)}
            </span>
          </div>

          <p className="mt-2 text-[11px] text-[#78847F]">
            Paiement sur place au retrait, directement chez le commerçant.
          </p>

          <button
            type="button"
            onClick={handleConfirm}
            disabled={confirming}
            className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-[#0B2C25] text-[13px] font-semibold text-[#FFFAF0] transition hover:bg-[#17664E] disabled:cursor-wait disabled:opacity-60 sm:h-12 sm:text-[14px]"
          >
            {confirming ? (
              <>
                <span className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />
                Confirmation en cours…
              </>
            ) : (
              <>Confirmer la réservation · {formatPrice(total)}</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};

interface CartRowProps {
  item: CartItem;
  error?: string;
  disabled: boolean;
}

const CartRow: React.FC<CartRowProps> = ({ item, error, disabled }) => (
  <div className="rounded-[18px] border border-[#DBF0DD] bg-white p-3 shadow-sm sm:p-4">
    <div className="flex items-center gap-3 sm:gap-4">
      {item.photoUrl ? (
        <img
          src={item.photoUrl}
          alt=""
          className="h-[52px] w-[52px] shrink-0 rounded-[12px] object-cover sm:h-[64px] sm:w-[64px]"
        />
      ) : (
        <span className="flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-[12px] bg-[#EBEEE1] text-[#17664E] sm:h-[64px] sm:w-[64px]">
          <Package size={28} className="h-6 w-6 sm:h-7 sm:w-7" />
        </span>
      )}

      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold sm:text-[15px]">{item.offerTitle}</p>
        <p className="mt-0.5 truncate text-[11px] text-[#78847F]">
          {item.shopName}
          {item.shopAddress ? ` · ${item.shopAddress}` : ''}
        </p>
        <p className="mt-1 text-[12px] text-[#536159]">
          {formatPrice(item.unitPrice)} l'unité
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <div className="flex h-[40px] w-[92px] items-center justify-between rounded-[12px] border border-[rgba(11,44,37,0.12)] bg-white px-2 sm:w-[104px]">
          <button
            type="button"
            aria-label="Diminuer la quantité"
            disabled={disabled || item.quantity <= 1}
            onClick={() => updateCartQuantity(item.offerId, item.quantity - 1)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#0B2C25] transition hover:bg-black/5 disabled:opacity-30"
          >
            <Minus size={15} />
          </button>
          <span className="text-[13px] font-semibold">{item.quantity}</span>
          <button
            type="button"
            aria-label="Augmenter la quantité"
            disabled={disabled || item.quantity >= item.quantityAvailable}
            onClick={() => updateCartQuantity(item.offerId, item.quantity + 1)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[#0B2C25] transition hover:bg-black/5 disabled:opacity-30"
          >
            <Plus size={15} />
          </button>
        </div>

        <button
          type="button"
          aria-label="Retirer du panier"
          disabled={disabled}
          onClick={() => removeFromCart(item.offerId)}
          className="flex h-[40px] w-[40px] items-center justify-center rounded-[12px] border border-[rgba(11,44,37,0.12)] text-[#A3362B] transition hover:bg-[#FBE4E1] disabled:opacity-50"
        >
          <Trash2 size={17} />
        </button>
      </div>

      <span className="hidden w-[90px] shrink-0 text-right text-[14px] font-bold text-[#17664E] sm:block">
        {formatPrice(item.unitPrice * item.quantity)}
      </span>
    </div>

    {error && (
      <p className="mt-3 flex items-start gap-2 rounded-[10px] border border-[#A3362B]/20 bg-[#FBE4E1] px-3 py-2 text-[12px] text-[#A3362B]">
        <X size={14} className="mt-[1px] shrink-0" />
        <span>{error} L'article reste dans votre panier.</span>
      </p>
    )}
  </div>
);

export default CartPage;
