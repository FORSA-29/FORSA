import { Prisma } from '@prisma/client';
import { EventEnvelope, logger } from '@forsa/common';
import { prisma } from '../config/prisma';
import { OcrService, normalizeTypedDate } from '../services/ocr.service';
import { publishTrustEvent, rabbitMQService } from './rabbitmq.service';

export interface MerchantSubmittedPayload {
  userId: string;
  shopId: string;
  shopName?: string;
  name?: string;
  address?: string;
  latitude?: number;
  longitude?: number;
  phone?: string;
  documents?: Array<{ type: string; fileUrl: string; filename?: string; originalName?: string }>;
  documentsCount?: number;
}

export interface OfferNeedsVerificationPayload {
  offerId: string;
  shopId?: string;
  merchantId?: string;
  verificationEventId?: string;
  title?: string;
  typedExpiryDate?: string;
  productExpiryDate?: string;
  photoUrl?: string | null;
  datePhotoUrl?: string | null;
}

export interface ReservationEventPayload {
  reservationId: string;
  customerId: string;
  customerEmail?: string | null;
  customerName?: string | null;
  shopId: string;
  offerId: string;
  completedAt?: string;
  reason?: string;
}

type EligibleReservationStatusValue =
  | 'CREATED'
  | 'PICKED_UP'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'REFUSED';

const RESERVATION_EVENT_STATUS: Record<string, EligibleReservationStatusValue> = {
  'reservation.created': 'CREATED',
  'reservation.picked_up': 'PICKED_UP',
  'reservation.cancelled': 'CANCELLED',
  'reservation.expired': 'EXPIRED',
  'reservation.refused': 'REFUSED',
};

const TERMINAL_NON_PICKUP_STATUSES = new Set<EligibleReservationStatusValue>([
  'CANCELLED',
  'EXPIRED',
  'REFUSED',
]);

function getPayload<T>(event: EventEnvelope<T>): T | undefined {
  if (!event || typeof event !== 'object') return undefined;
  return (event.payload ?? event.data) as T | undefined;
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseEventCompletedAt(raw: unknown, reservationId: string): Date {
  if (raw === undefined || raw === null || raw === '') {
    return new Date();
  }
  if (typeof raw !== 'string' && !(raw instanceof Date)) {
    logger.warn(
      `[MS4-Consumer] completedAt invalide (type ${typeof raw}) pour réservation ${reservationId}; horodatage courant utilisé.`
    );
    return new Date();
  }
  const parsed = raw instanceof Date ? new Date(raw.getTime()) : new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) {
    logger.warn(
      `[MS4-Consumer] completedAt malformé ("${String(raw)}") pour réservation ${reservationId}; horodatage courant utilisé.`
    );
    return new Date();
  }
  return parsed;
}

function isUniqueConstraintError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    (err as { code?: string }).code === 'P2002'
  );
}

/**
 * Executes event side-effects and ProcessedEvent insertion in a single DB transaction.
 * If the eventId already exists (Prisma P2002), the transaction rolls back and skips cleanly.
 * If the work throws any other error, ProcessedEvent is not persisted so retries succeed.
 */
async function runIdempotentInTransaction(
  eventId: string | undefined,
  eventType: string,
  work: (tx: Prisma.TransactionClient) => Promise<void>
): Promise<boolean> {
  try {
    await prisma.$transaction(async (tx) => {
      if (eventId) {
        await tx.processedEvent.create({ data: { eventId, eventType } });
      }
      await work(tx);
    });
    return true;
  } catch (err) {
    if (eventId && isUniqueConstraintError(err)) {
      logger.info(`[MS4-Consumer] Événement dupliqué ignoré (${eventType}): ${eventId}`);
      return false;
    }
    throw err;
  }
}

/**
 * Handles merchant.submitted, shop.created, and shop.documents_uploaded idempotently.
 */
export async function handleMerchantEvent(
  event: EventEnvelope<MerchantSubmittedPayload>
): Promise<void> {
  const payload = getPayload(event);
  if (!payload?.shopId || !payload?.userId) return;

  const shopName = payload.shopName || payload.name || 'Boutique sans nom';
  const docs = Array.isArray(payload.documents) ? payload.documents : undefined;
  const docsCount = payload.documentsCount ?? docs?.length;

  const processed = await runIdempotentInTransaction(
    event.eventId,
    event.type,
    async (tx) => {
      await tx.verificationRequest.upsert({
        where: { shopId: payload.shopId },
        update: {
          userId: payload.userId,
          ...(payload.shopName || payload.name ? { shopName } : {}),
          ...(payload.address !== undefined ? { address: payload.address } : {}),
          ...(payload.latitude !== undefined ? { latitude: payload.latitude } : {}),
          ...(payload.longitude !== undefined ? { longitude: payload.longitude } : {}),
          ...(payload.phone !== undefined ? { phone: payload.phone } : {}),
          ...(docs ? { documents: docs as any } : {}),
          ...(docsCount !== undefined ? { documentsCount: docsCount } : {}),
        },
        create: {
          shopId: payload.shopId,
          userId: payload.userId,
          shopName,
          address: payload.address,
          latitude: payload.latitude,
          longitude: payload.longitude,
          phone: payload.phone,
          documents: (docs ?? []) as any,
          documentsCount: docsCount ?? 0,
          status: 'PENDING',
        },
      });
    }
  );

  if (processed) {
    logger.info(`[MS4-Consumer] Dossier boutique synchronisé (${event.type}): ${payload.shopId}`);
  }
}

/**
 * Handles offer.needs_verification by running Tesseract.js OCR and publishing the outcome.
 */
export async function handleOfferNeedsVerification(
  event: EventEnvelope<OfferNeedsVerificationPayload>
): Promise<void> {
  const payload = getPayload(event);
  if (!payload?.offerId) return;

  if (event.eventId) {
    const existingEvent = await prisma.processedEvent.findUnique({
      where: { eventId: event.eventId },
    });
    if (existingEvent) {
      logger.info(`[MS4-Consumer] Événement dupliqué ignoré (${event.type}): ${event.eventId}`);
      return;
    }
  }

  const shopId = payload.shopId || payload.merchantId || 'unknown-shop';
  const verificationEventId = payload.verificationEventId ?? null;
  const rawTypedDate = payload.typedExpiryDate || payload.productExpiryDate || '';
  const typedDate = normalizeTypedDate(rawTypedDate);
  const photoUrl = payload.photoUrl ?? payload.datePhotoUrl ?? '';

  // Run OCR outside DB transaction so no database lock is held during image recognition
  const outcome = await OcrService.verifyOfferDateImage({
    photoUrl: photoUrl || null,
    typedDate,
  });

  const processed = await runIdempotentInTransaction(
    event.eventId,
    event.type,
    async (tx) => {
      await tx.dateCheck.upsert({
        where: { offerId: payload.offerId },
        update: {
          shopId,
          verificationEventId,
          title: payload.title,
          typedDate,
          photoUrl,
          extractedDate: outcome.extractedDate,
          rawOcrText: outcome.rawOcrText,
          confidence: outcome.confidence,
          result: outcome.result,
          status: outcome.status,
          decisionNote: outcome.rejectionReason,
        },
        create: {
          offerId: payload.offerId,
          shopId,
          verificationEventId,
          title: payload.title,
          typedDate,
          photoUrl,
          extractedDate: outcome.extractedDate,
          rawOcrText: outcome.rawOcrText,
          confidence: outcome.confidence,
          result: outcome.result,
          status: outcome.status,
          decisionNote: outcome.rejectionReason,
        },
      });
    }
  );

  if (!processed) return;

  const eventBody = {
    offerId: payload.offerId,
    shopId,
    verificationEventId,
    result: outcome.result,
    confidence: outcome.confidence,
    extractedDate: outcome.extractedDate,
    typedDate: outcome.typedDate,
  };

  if (outcome.result === 'MATCH') {
    await publishTrustEvent('offer.date_verified', {
      ...eventBody,
      verified: true,
      verifiedDate: outcome.extractedDate ?? outcome.typedDate,
    });
  } else if (outcome.result === 'UNCERTAIN') {
    await publishTrustEvent('offer.manual_review', eventBody);
  } else {
    await publishTrustEvent('offer.date_verified.rejected', {
      ...eventBody,
      verified: false,
      rejectionReason: outcome.rejectionReason,
    });
  }
}

/**
 * Handles reservation lifecycle events (created, picked_up, cancelled, expired, refused)
 * to track review/report eligibility without allowing late/conflicting overwrites.
 */
export async function handleReservationEvent(
  event: EventEnvelope<ReservationEventPayload>
): Promise<void> {
  if (!event || typeof event !== 'object') {
    logger.warn('[MS4-Consumer] Événement réservation malformé ignoré (enveloppe invalide).');
    return;
  }

  const targetStatus =
    typeof event.type === 'string' ? RESERVATION_EVENT_STATUS[event.type] : undefined;
  if (!targetStatus) return;

  const payload = getPayload(event);
  if (!payload || typeof payload !== 'object') {
    logger.warn(`[MS4-Consumer] Payload manquant ou invalide pour ${event.type}.`);
    return;
  }

  const reservationId = nonEmptyString(payload.reservationId);
  const customerId = nonEmptyString(payload.customerId);
  const shopId = nonEmptyString(payload.shopId);

  if (!reservationId || !customerId || !shopId) {
    logger.warn(
      `[MS4-Consumer] Événement ${event.type} ignoré : reservationId, customerId ou shopId manquant/invalide.`
    );
    return;
  }

  const incomingOfferId = nonEmptyString(payload.offerId);
  const nextEmail = nonEmptyString(payload.customerEmail);
  const nextName = nonEmptyString(payload.customerName);

  await runIdempotentInTransaction(event.eventId, event.type, async (tx) => {
    // Serialize concurrent transactions for the same reservationId across replicas
    // even when the EligibleReservation row does not exist yet.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('eligible_reservation'), hashtext(${reservationId}))`;

    const existing = await tx.eligibleReservation.findUnique({
      where: { reservationId },
      select: {
        reservationId: true,
        customerId: true,
        shopId: true,
        offerId: true,
        status: true,
        pickedUp: true,
        customerEmail: true,
        customerName: true,
      },
    });

    if (existing) {
      const offerMismatch = Boolean(
        incomingOfferId &&
          existing.offerId &&
          existing.offerId !== 'unknown-offer' &&
          existing.offerId !== incomingOfferId
      );
      if (
        existing.customerId !== customerId ||
        existing.shopId !== shopId ||
        offerMismatch
      ) {
        logger.warn(
          `[MS4-Consumer] Conflit d'identité/offre détecté pour ${event.type} sur réservation ${reservationId} (existant: customer=${existing.customerId}, shop=${existing.shopId}, offer=${existing.offerId}; reçu: customer=${customerId}, shop=${shopId}, offer=${incomingOfferId ?? 'none'}). Événement ignoré.`
        );
        return;
      }
    }

    const currentStatus: EligibleReservationStatusValue | undefined = existing
      ? ((existing.status as EligibleReservationStatusValue | undefined) ??
        (existing.pickedUp ? 'PICKED_UP' : 'CREATED'))
      : undefined;

    const metadataPatch = {
      ...(!nonEmptyString(existing?.customerEmail) && nextEmail
        ? { customerEmail: nextEmail }
        : {}),
      ...(!nonEmptyString(existing?.customerName) && nextName
        ? { customerName: nextName }
        : {}),
      ...(existing?.offerId === 'unknown-offer' && incomingOfferId
        ? { offerId: incomingOfferId }
        : {}),
    };

    const resolvedOfferId = incomingOfferId || 'unknown-offer';

    if (targetStatus === 'CREATED') {
      if (currentStatus && currentStatus !== 'CREATED') {
        logger.warn(
          `[MS4-Consumer] Événement tardif ${event.type} ignoré sur réservation ${reservationId} (statut actuel: ${currentStatus})`
        );
      }

      await tx.eligibleReservation.upsert({
        where: { reservationId },
        update: metadataPatch,
        create: {
          reservationId,
          customerId,
          customerEmail: nextEmail ?? null,
          customerName: nextName ?? null,
          shopId,
          offerId: resolvedOfferId,
          status: 'CREATED',
          pickedUp: false,
          completedAt: null,
        },
      });
      return;
    }

    if (targetStatus === 'PICKED_UP') {
      if (currentStatus && TERMINAL_NON_PICKUP_STATUSES.has(currentStatus)) {
        logger.warn(
          `[MS4-Consumer] Événement ${event.type} ignoré sur réservation ${reservationId} déjà en statut terminal ${currentStatus}`
        );
        return;
      }

      const completedAt = parseEventCompletedAt(payload.completedAt, reservationId);

      await tx.eligibleReservation.upsert({
        where: { reservationId },
        update: {
          status: 'PICKED_UP',
          pickedUp: true,
          completedAt,
          ...metadataPatch,
        },
        create: {
          reservationId,
          customerId,
          customerEmail: nextEmail ?? null,
          customerName: nextName ?? null,
          shopId,
          offerId: resolvedOfferId,
          status: 'PICKED_UP',
          pickedUp: true,
          completedAt,
        },
      });
      return;
    }

    // Terminal non-pickup events: CANCELLED, EXPIRED, REFUSED
    if (currentStatus === 'PICKED_UP' || existing?.pickedUp) {
      logger.warn(
        `[MS4-Consumer] Événement ${event.type} ignoré sur réservation ${reservationId} déjà retirée (PICKED_UP)`
      );
      return;
    }

    if (currentStatus && TERMINAL_NON_PICKUP_STATUSES.has(currentStatus)) {
      if (currentStatus !== targetStatus) {
        logger.warn(
          `[MS4-Consumer] Événement terminal conflictuel ${event.type} ignoré sur réservation ${reservationId} (statut actuel: ${currentStatus})`
        );
      }
      return;
    }

    await tx.eligibleReservation.upsert({
      where: { reservationId },
      update: {
        status: targetStatus,
        pickedUp: false,
        completedAt: null,
        ...metadataPatch,
      },
      create: {
        reservationId,
        customerId,
        customerEmail: nextEmail ?? null,
        customerName: nextName ?? null,
        shopId,
        offerId: resolvedOfferId,
        status: targetStatus,
        pickedUp: false,
        completedAt: null,
      },
    });
  });
}

export async function startTrustConsumers(): Promise<void> {
  await rabbitMQService.subscribeWithRetry(
    ['merchant.submitted', 'shop.created', 'shop.documents_uploaded'],
    handleMerchantEvent,
    'q.ms4-trust.merchants'
  );

  await rabbitMQService.subscribeWithRetry(
    ['offer.needs_verification'],
    handleOfferNeedsVerification,
    'q.ms4-trust.ocr'
  );

  await rabbitMQService.subscribeWithRetry(
    [
      'reservation.created',
      'reservation.picked_up',
      'reservation.cancelled',
      'reservation.expired',
      'reservation.refused',
    ],
    handleReservationEvent,
    'q.ms4-trust.reservations'
  );

  logger.info('[MS4-Consumer] Tous les consommateurs RabbitMQ MS4 sont actifs.');
}
