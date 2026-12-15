import { EventEnvelope } from '@forsa/common';
import { rabbitMQ } from './rabbitmqClient';
import { ReservationService } from './reservation.service';
import {
  markShopReactivated,
  markShopSuspended,
} from './shopSuspension.service';

export { rabbitMQ };

function getPayload<T>(event: EventEnvelope<any>): T {
  return (event.payload ?? event.data) as T;
}

interface MerchantEventPayload {
  shopId?: string;
  userId?: string;
  reason?: string;
  suspendedAt?: string;
  reactivatedAt?: string;
}

interface OfferEventPayload {
  offerId?: string;
  shopId?: string;
  reason?: string;
}

export async function initRabbitMQ(): Promise<void> {
  try {
    await rabbitMQ.connect();
    console.log('[MS3-RabbitMQ] Connected to broker');

    // ── Merchant suspension / reactivation ──────────────────────────────────
    await rabbitMQ.subscribe(
      ['merchant.suspended', 'merchant.reactivated'],
      async (event) => {
        const payload = getPayload<MerchantEventPayload>(event);
        if (!payload.shopId) return;

        if (event.type === 'merchant.suspended') {
          await markShopSuspended({
            shopId: payload.shopId,
            reason: payload.reason ?? 'MERCHANT_SUSPENDED',
            suspendedAt: payload.suspendedAt,
            sourceEventId: event.eventId,
          });
          // Existing PENDING reservations cannot be honoured → cancel them.
          // ACCEPTED reservations stay valid and may still be picked up.
          await ReservationService.cancelShopReservations(payload.shopId, 'MERCHANT_SUSPENDED', ['PENDING']);
        } else {
          await markShopReactivated({
            shopId: payload.shopId,
            reactivatedAt: payload.reactivatedAt,
            sourceEventId: event.eventId,
          });
        }
      },
      'ms3.shop.events'
    );

    // ── Offer lifecycle (published by MS2, which owns offer status) ──────────
    await rabbitMQ.subscribe(
      ['offer.expired', 'offer.hidden', 'offer.rejected'],
      async (event) => {
        const payload = getPayload<OfferEventPayload>(event);
        if (!payload.offerId) return;

        if (event.type === 'offer.expired') {
          // PENDING reservations are no longer feasible → cancel.
          // ACCEPTED ones follow the normal pickup-window expiry.
          await ReservationService.cancelOfferReservations(payload.offerId, 'OFFER_EXPIRED', ['PENDING']);
        } else {
          // Offer hidden/rejected → cannot be fulfilled at all.
          await ReservationService.cancelOfferReservations(payload.offerId, 'OFFER_WITHDRAWN', [
            'PENDING',
            'ACCEPTED',
          ]);
        }
      },
      'ms3.offer.events'
    );
  } catch (err) {
    console.warn('[MS3-RabbitMQ] Could not connect – service will continue without async events.');
  }
}
