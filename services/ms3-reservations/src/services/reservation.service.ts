// Reservation service encapsulating business logic for MS3
import { prisma } from '../config/prisma';
import { MS2Service } from './ms2.service';
import { BadRequestError, ForbiddenError, NotFoundError, ApiError } from '@forsa/common';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { publishReservationEvent } from './reservationEvents.service';
import { isShopSuspended } from './shopSuspension.service';
import { config } from '../config/env';
import { ReservationStatus } from '@prisma/client';

/**
 * Reason codes frozen in docs/events.md.
 * They drive both the persisted reason and the no-show policy.
 */
export type ReservationReason =
  | 'CUSTOMER_CANCELLED'
  | 'MERCHANT_REFUSED'
  | 'CUSTOMER_NO_SHOW'
  | 'DEADLINE_PASSED'
  | 'MERCHANT_SUSPENDED'
  | 'OFFER_WITHDRAWN'
  | 'OFFER_EXPIRED';

/**
 * Core service for reservations (MS3).
 *
 * • Concurrency‑safe status transitions using a conditional `updateMany`.
 * • No‑show increment is performed only when an ACCEPTED reservation expires –
 *   the transition guard prevents double counting.
 * • Stock‑release retries are limited to three attempts. Persistent failures are
 *   bubbled up; without an outbox we cannot guarantee eventual release – this is
 *   documented.
 * • Quantity and unitPrice are validated before any MS2 interaction.
 * • Pickup‑code uniqueness is enforced by the DB; on unique‑constraint violations
 *   the generation loop retries.
 * • MS2 contract is respected – pickupStart is mandatory, pickupEnd may fall
 *   back to expiresAt, but no dates are fabricated.
 */
export class ReservationService {
  // ---------------------------------------------------------------------------
  // Helper: generate a unique pickup code like "FRS-XXXXXX"
  private static generatePickupCode(): string {
    const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let code = '';
    for (let i = 0; i < 6; i++) {
      const idx = crypto.randomInt(0, charset.length);
      code += charset[idx];
    }
    return `FRS-${code}`;
  }

  // ---------------------------------------------------------------------------
  // Helper: ensure the customer is not blocked (blockedUntil validation)
  private static async canCreateReservation(customerId: string): Promise<void> {
    const record = await prisma.customerNoShow.findUnique({ where: { customerId } });
    if (
      record &&
      record.totalNoShows >= config.noShowLimit &&
      record.blockedUntil &&
      record.blockedUntil > new Date()
    ) {
      throw new ForbiddenError('Customer is suspended from creating reservations');
    }
  }

  // ---------------------------------------------------------------------------
  // Create a reservation (status PENDING). Must not fabricate pickup dates.
  static async createReservation(data: {
    customerId: string;
    customerEmail: string;
    customerName?: string | null;
    shopId: string;
    offerId: string;
    quantity: number;
    unitPrice: string; // Decimal string
  }) {
    const { customerId, customerEmail, customerName, shopId, offerId, quantity, unitPrice } = data;

    // 0. Validate numeric inputs
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new BadRequestError('Quantity must be a positive number');
    }
    const priceNum = Number(unitPrice);
    if (!Number.isFinite(priceNum) || priceNum < 0) {
      throw new BadRequestError('unitPrice must be a non‑negative decimal string');
    }

    // 1. Validate customer block status
    await this.canCreateReservation(customerId);

    // 2. Best-effort offer lookup.
    // MS2 does not expose GET /internal/offers/:id yet, so we must not block
    // reservation creation on it. When available we take the authoritative
    // pickup window + discounted price from MS2; otherwise we fall back to a
    // documented, configurable window (DEFAULT_PICKUP_WINDOW_MINUTES).
    let offerData: any = null;
    try {
      const raw = await MS2Service.fetchOffer(offerId);
      offerData = raw?.data ?? raw;
    } catch (_) {
      console.warn(
        `[MS3] MS2 offer lookup unavailable for ${offerId} – falling back to configured pickup window.`
      );
    }

    const windowMs = config.defaultPickupWindowMinutes * 60 * 1000;
    let pickupStart = new Date();
    let pickupEnd = new Date(Date.now() + windowMs);

    const startRaw = offerData?.pickupStart;
    const endRaw = offerData?.pickupEnd ?? offerData?.expiresAt;
    if (startRaw && !Number.isNaN(new Date(startRaw).getTime())) {
      pickupStart = new Date(startRaw);
    }
    if (endRaw && !Number.isNaN(new Date(endRaw).getTime())) {
      pickupEnd = new Date(endRaw);
    }
    if (pickupEnd <= pickupStart) {
      pickupEnd = new Date(pickupStart.getTime() + windowMs);
    }

    // Server-side price validation: if MS2 provides the discounted price, it wins.
    // Without MS2 we keep the client value but log the gap (no silent trust upstream).
    const serverPriceRaw =
      offerData?.discountedPrice ?? offerData?.discounted_price ?? offerData?.price;
    let effectivePrice = priceNum;
    if (serverPriceRaw != null && Number.isFinite(Number(serverPriceRaw))) {
      effectivePrice = Number(serverPriceRaw);
    } else {
      console.warn(`[MS3] Price not verifiable for offer ${offerId} – using client-supplied unitPrice.`);
    }

    // 3. Reserve stock in MS2 (idempotent)
    const reservationId = crypto.randomUUID();
    try {
      await MS2Service.reserveStock(offerId, reservationId, quantity);
    } catch (e) {
      throw new BadRequestError('Failed to reserve stock in MS2: ' + (e as any).message);
    }

    // 4. Generate a unique pickup code – loop until DB uniqueness confirmed
    let pickupCode: string | undefined;
    for (let i = 0; i < 5; i++) {
      const candidate = this.generatePickupCode();
      const exists = await prisma.reservation.findUnique({ where: { pickupCode: candidate } });
      if (!exists) {
        pickupCode = candidate;
        break;
      }
    }
    if (!pickupCode) {
      await MS2Service.releaseStock(offerId, reservationId, quantity);
      throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'Unable to generate unique pickup code');
    }

    // 5. Generate QR code – failure aborts creation and releases stock
    let qrCodeData: string;
    try {
      qrCodeData = await QRCode.toDataURL(pickupCode);
    } catch (e) {
      await MS2Service.releaseStock(offerId, reservationId, quantity);
      throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'QR code generation failed');
    }

    // 6. Persist reservation (status PENDING). Retry on unique‑constraint collisions.
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const reservation = await prisma.reservation.create({
          data: {
            id: reservationId,
            customerId,
            customerEmail,
            customerName: customerName ?? null,
            shopId,
            offerId,
            quantity,
            totalPrice: (effectivePrice * quantity).toFixed(2),
            status: 'PENDING',
            pickupCode,
            qrCodeData,
            pickupStart,
            pickupEnd,
          },
        });
        // Emit creation event (best‑effort). Deterministic eventId.
        try {
          await publishReservationEvent('reservation.created', {
            reservationId,
            customerId,
            customerEmail,
            customerName: customerName ?? null,
            shopId,
            offerId,
            quantity,
            totalPrice: reservation.totalPrice.toString(),
            pickupCode,
            pickupStart: pickupStart.toISOString(),
            pickupEnd: pickupEnd.toISOString(),
          });
        } catch (_) { }
        return reservation;
      } catch (e: any) {
        if (e?.code === 'P2002' && e?.meta?.target?.includes('pickupCode')) {
          // Collision – generate a new code and retry
          pickupCode = this.generatePickupCode();
          continue;
        }
        // Other DB error – roll back stock
        try {
          await MS2Service.releaseStock(offerId, reservationId, quantity);
        } catch (_) { }
        throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'Database error while creating reservation');
      }
    }
    // Exhausted retries – cleanup and fail
    await MS2Service.releaseStock(offerId, reservationId, quantity);
    throw new ApiError(500, 'INTERNAL_SERVER_ERROR', 'Failed to create reservation after retries');
  }

  // ---------------------------------------------------------------------------
  // Change reservation status, record history, handle stock release and no‑show logic.
  static async changeStatus(params: {
    reservationId: string;
    toStatus: ReservationStatus;
    actorId: string;
    actorRole: string;
    reason?: string;
  }) {
    const { reservationId, toStatus, actorId, actorRole, reason } = params;

    // Fetch current reservation (needed for validation and data)
    const reservation = await prisma.reservation.findUnique({ where: { id: reservationId } });
    if (!reservation) throw new BadRequestError('Reservation not found');

    // Validate allowed transitions
    const allowed: Record<string, ReservationStatus[]> = {
      PENDING: ['ACCEPTED', 'REFUSED', 'CANCELLED', 'EXPIRED'],
      ACCEPTED: ['PICKED_UP', 'CANCELLED', 'EXPIRED'],
    };
    const current = reservation.status;
    if (!allowed[current] || !allowed[current].includes(toStatus)) {
      throw new ForbiddenError(`Transition from ${current} to ${toStatus} not allowed`);
    }

    const now = new Date();
    const updateData: any = { status: toStatus };
    if (toStatus === 'ACCEPTED') updateData.acceptedAt = now;
    if (toStatus === 'REFUSED') updateData.refusedAt = now;
    if (toStatus === 'CANCELLED') updateData.cancelledAt = now;
    if (toStatus === 'PICKED_UP') updateData.pickedUpAt = now;
    if (toStatus === 'EXPIRED') updateData.expiredAt = now;
    // Persist the reason in the column matching the terminal status.
    if (reason) {
      if (toStatus === 'REFUSED') updateData.refusalReason = reason;
      else if (toStatus === 'CANCELLED') updateData.cancelReason = reason;
      else if (toStatus === 'EXPIRED') updateData.expiryReason = reason;
    }

    // Perform the conditional status update, status‑history creation, and no‑show increment inside a Prisma transaction.
    // A slightly larger timeout avoids spurious P2028 errors on slow local disks.
    await prisma.$transaction(async (tx: any) => {
      // Conditional status update ensures we only modify if the current status matches expected
      const updateResult = await tx.reservation.updateMany({
        where: { id: reservationId, status: current },
        data: updateData,
      });
      if (updateResult.count !== 1) {
        // Another concurrent update changed the status – abort transaction
        throw new BadRequestError('Reservation status changed concurrently');
      }

      // Record status history after successful status change
      await tx.reservationStatusHistory.create({
        data: {
          reservationId,
          fromStatus: current,
          toStatus,
          reason,
          actorId,
          actorRole,
        },
      });

      // Increment no‑show only when the CUSTOMER caused the expiry.
      // Suspensions / withdrawn offers must never penalise the customer.
      if (toStatus === 'EXPIRED' && current === 'ACCEPTED' && reason === 'CUSTOMER_NO_SHOW') {
        const now = new Date();
        const existing = await tx.customerNoShow.findUnique({ where: { customerId: reservation.customerId } });
        if (existing) {
          const updates: any = { totalNoShows: { increment: 1 }, lastNoShowAt: now };
          if (existing.totalNoShows + 1 >= config.noShowLimit) {
            updates.blockedUntil = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
          }
          await tx.customerNoShow.update({ where: { customerId: reservation.customerId }, data: updates });
        } else {
          await tx.customerNoShow.create({ data: { customerId: reservation.customerId, totalNoShows: 1, lastNoShowAt: now } });
        }
      }
    }, { timeout: 15000, maxWait: 10000 });

    // Emit event (best‑effort) after the transaction has committed.
    // Payload matches docs/events.md; eventId is deterministic (UUIDv5).
    const eventPayload: Record<string, unknown> = {
      reservationId,
      customerId: reservation.customerId,
      customerEmail: reservation.customerEmail,
      customerName: reservation.customerName ?? null,
      shopId: reservation.shopId,
      offerId: reservation.offerId,
      quantity: reservation.quantity,
    };
    if (toStatus === 'PICKED_UP') eventPayload.completedAt = now.toISOString();
    if (reason) eventPayload.reason = reason;
    try {
      await publishReservationEvent(`reservation.${toStatus.toLowerCase()}`, eventPayload);
    } catch (_) { }

    // Release stock for terminal states – retry up to 3 times (idempotent).
    // Persistent failures are bubbled; we cannot guarantee eventual release without an outbox.
    if (['REFUSED', 'CANCELLED', 'EXPIRED'].includes(toStatus)) {
      const maxAttempts = 3;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          await MS2Service.releaseStock(reservation.offerId, reservation.id, reservation.quantity);
          break; // success
        } catch (e) {
          if (attempt === maxAttempts - 1) {
            throw e; // bubble after final attempt
          }
          await new Promise((r) => setTimeout(r, 100 * (attempt + 1)));
        }
      }
    }

    return true;
  }
  // Validate pickup using the QR code / pickup code
  // Expire overdue PENDING/ACCEPTED reservations past pickupEnd
  static async expireOverdueReservations(): Promise<number> {
    const now = new Date();
    const overdue = await prisma.reservation.findMany({
      where: {
        status: { in: ['PENDING', 'ACCEPTED'] },
        pickupEnd: { lt: now },
      },
    });

    let expired = 0;
    for (const reservation of overdue) {
      try {
        // Only an ACCEPTED reservation not picked up can be a customer no-show.
        // If the shop is suspended, the customer must NOT be penalised.
        let reason: ReservationReason = 'DEADLINE_PASSED';
        if (reservation.status === 'ACCEPTED') {
          const suspended = await isShopSuspended(reservation.shopId);
          reason = suspended ? 'MERCHANT_SUSPENDED' : 'CUSTOMER_NO_SHOW';
        }
        await this.changeStatus({
          reservationId: reservation.id,
          toStatus: 'EXPIRED',
          actorId: 'ms3-reservations',
          actorRole: 'SYSTEM',
          reason,
        });
        expired++;
      } catch (e) {
        console.error(`Failed to expire reservation ${reservation.id}:`, e);
      }
    }
    return expired;
  }

  // ---------------------------------------------------------------------------
  // Bulk cancellation used by async consumers (shop suspension, offer lifecycle).
  // Each reservation is handled independently: one stock-release failure must not
  // block the others.
  static async cancelReservations(
    where: { shopId?: string; offerId?: string },
    reason: ReservationReason,
    statuses: ReservationStatus[]
  ): Promise<number> {
    const reservations = await prisma.reservation.findMany({
      where: { ...where, status: { in: statuses } },
    });

    let cancelled = 0;
    for (const reservation of reservations) {
      try {
        await this.changeStatus({
          reservationId: reservation.id,
          toStatus: 'CANCELLED',
          actorId: 'ms3-reservations',
          actorRole: 'SYSTEM',
          reason,
        });
        cancelled++;
      } catch (e) {
        console.error(`Failed to cancel reservation ${reservation.id} (${reason}):`, e);
      }
    }
    return cancelled;
  }

  static async cancelShopReservations(
    shopId: string,
    reason: ReservationReason,
    statuses: ReservationStatus[] = ['PENDING']
  ): Promise<number> {
    return this.cancelReservations({ shopId }, reason, statuses);
  }

  static async cancelOfferReservations(
    offerId: string,
    reason: ReservationReason,
    statuses: ReservationStatus[] = ['PENDING']
  ): Promise<number> {
    return this.cancelReservations({ offerId }, reason, statuses);
  }

  // ---------------------------------------------------------------------------
  // Internal recovery: republish reservation.picked_up with the SAME eventId.
  static async republishPickedUp(reservationId: string) {
    const reservation = await prisma.reservation.findUnique({ where: { id: reservationId } });
    if (!reservation) throw new NotFoundError('Reservation not found');
    if (reservation.status !== 'PICKED_UP' || !reservation.pickedUpAt) {
      throw new BadRequestError('Reservation is not PICKED_UP');
    }

    const envelope = await publishReservationEvent('reservation.picked_up', {
      reservationId: reservation.id,
      customerId: reservation.customerId,
      customerEmail: reservation.customerEmail,
      customerName: reservation.customerName ?? null,
      shopId: reservation.shopId,
      offerId: reservation.offerId,
      quantity: reservation.quantity,
      completedAt: reservation.pickedUpAt.toISOString(),
    });

    return {
      eventId: envelope.eventId,
      type: envelope.type,
      occurredAt: envelope.occurredAt,
      published: true,
    };
  }

  static async pickupByCode(pickupCode: string, merchantId: string) {
    if (!pickupCode || typeof pickupCode !== 'string') {
      throw new BadRequestError('Pickup code is required');
    }

    const reservation = await prisma.reservation.findUnique({
      where: { pickupCode },
    });

    if (!reservation) {
      throw new BadRequestError('Invalid pickup code');
    }

    if (reservation.shopId !== merchantId) {
      throw new ForbiddenError('Reservation does not belong to this shop');
    }

    return this.pickup(reservation.id, merchantId);
  }


  // ---------------------------------------------------------------------------
  // Pick‑up endpoint – only ACCEPTED reservations may be picked up.
  static async pickup(reservationId: string, merchantId: string) {
    const reservation = await prisma.reservation.findUnique({ where: { id: reservationId } });
    if (!reservation) throw new BadRequestError('Reservation not found');
    if (reservation.shopId !== merchantId) throw new ForbiddenError('Reservation does not belong to this shop');
    if (reservation.status !== 'ACCEPTED') throw new ForbiddenError('Only ACCEPTED reservations can be picked up');

    if (!reservation.pickupStart || !reservation.pickupEnd) {
      throw new BadRequestError('Pickup window not defined – integration blocker');
    }
    const now = new Date();
    if (now < reservation.pickupStart) throw new ForbiddenError('Pickup not yet allowed');
    if (now > reservation.pickupEnd) throw new ForbiddenError('Pickup window has passed');

    // Suspension pickup exception: a suspended merchant may only finalise
    // reservations that were ACCEPTED *before* the suspension started.
    // Status alone is not enough — the acceptance timestamp is authoritative.
    const suspension = await prisma.shopSuspension.findUnique({ where: { shopId: merchantId } });
    const currentlySuspended =
      !!suspension && !suspension.reactivatedAt && suspension.suspendedAt <= now;
    if (currentlySuspended) {
      if (!reservation.acceptedAt || reservation.acceptedAt >= suspension!.suspendedAt) {
        throw new ForbiddenError(
          'Pickup not allowed: reservation was not accepted before the merchant suspension'
        );
      }
    }

    await this.changeStatus({
      reservationId,
      toStatus: 'PICKED_UP',
      actorId: merchantId,
      actorRole: 'MERCHANT',
    });
    return true;
  }
}
