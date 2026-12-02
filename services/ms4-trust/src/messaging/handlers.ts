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
  customerEmail?: string;
  customerName?: string;
  shopId: string;
  offerId: string;
  completedAt?: string;
}

function getPayload<T>(event: EventEnvelope<T>): T {
  return (event.payload ?? event.data) as T;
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
  const verificationEventId = payload.verificationEventId ?? event.eventId ?? null;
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
 * Handles reservation.created and reservation.picked_up to track review/report eligibility.
 */
export async function handleReservationEvent(
  event: EventEnvelope<ReservationEventPayload>
): Promise<void> {
  const payload = getPayload(event);
  if (!payload?.reservationId || !payload?.customerId || !payload?.shopId) return;

  const pickedUp = event.type === 'reservation.picked_up';

  await runIdempotentInTransaction(event.eventId, event.type, async (tx) => {
    await tx.eligibleReservation.upsert({
      where: { reservationId: payload.reservationId },
      update: {
        pickedUp: pickedUp ? true : undefined,
        completedAt: pickedUp
          ? payload.completedAt
            ? new Date(payload.completedAt)
            : new Date()
          : undefined,
      },
      create: {
        reservationId: payload.reservationId,
        customerId: payload.customerId,
        customerEmail: payload.customerEmail,
        customerName: payload.customerName,
        shopId: payload.shopId,
        offerId: payload.offerId || 'unknown-offer',
        pickedUp,
        completedAt: pickedUp
          ? payload.completedAt
            ? new Date(payload.completedAt)
            : new Date()
          : null,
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
    ['reservation.created', 'reservation.picked_up'],
    handleReservationEvent,
    'q.ms4-trust.reservations'
  );

  logger.info('[MS4-Consumer] Tous les consommateurs RabbitMQ MS4 sont actifs.');
}
