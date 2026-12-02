const processedEvents = new Set<string>();
const verificationRequests = new Map<string, any>();
const dateChecks = new Map<string, any>();
const eligibleReservations = new Map<string, any>();
const publishedEvents: Array<{ routingKey: string; payload: any }> = [];

jest.mock('../../src/config/prisma', () => {
  const mockPrisma: any = {
    $transaction: jest.fn(async (fn: any) => fn(mockPrisma)),
    processedEvent: {
      findUnique: jest.fn(async ({ where }: any) =>
        processedEvents.has(where.eventId) ? { eventId: where.eventId } : null
      ),
      create: jest.fn(async ({ data }: any) => {
        if (processedEvents.has(data.eventId)) {
          const err: any = new Error('Duplicate');
          err.code = 'P2002';
          throw err;
        }
        processedEvents.add(data.eventId);
        return data;
      }),
    },
    verificationRequest: {
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const existing = verificationRequests.get(where.shopId);
        const rec = existing ? { ...existing, ...update } : { ...create };
        verificationRequests.set(where.shopId, rec);
        return rec;
      }),
    },
    dateCheck: {
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const existing = dateChecks.get(where.offerId);
        const rec = existing ? { ...existing, ...update } : { ...create };
        dateChecks.set(where.offerId, rec);
        return rec;
      }),
    },
    eligibleReservation: {
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const existing = eligibleReservations.get(where.reservationId);
        const rec = existing ? { ...existing, ...update } : { ...create };
        eligibleReservations.set(where.reservationId, rec);
        return rec;
      }),
    },
  };
  return { prisma: mockPrisma };
});

jest.mock('../../src/messaging/rabbitmq.service', () => ({
  rabbitMQService: {
    isConnected: () => true,
    subscribeWithRetry: jest.fn(),
  },
  publishTrustEvent: jest.fn(async (routingKey: string, payload: any) => {
    publishedEvents.push({ routingKey, payload });
  }),
}));

import {
  handleMerchantEvent,
  handleOfferNeedsVerification,
  handleReservationEvent,
} from '../../src/messaging/handlers';
import { OcrService } from '../../src/services/ocr.service';

describe('Task 8 — RabbitMQ Event Handlers & OCR Handshake', () => {
  beforeEach(() => {
    processedEvents.clear();
    verificationRequests.clear();
    dateChecks.clear();
    eligibleReservations.clear();
    publishedEvents.length = 0;
  });

  test('merchant.submitted, shop.created, and shop.documents_uploaded upsert VerificationRequest', async () => {
    await handleMerchantEvent({
      eventId: 'evt-shop-created',
      type: 'shop.created',
      occurredAt: new Date().toISOString(),
      data: { userId: 'u-1', shopId: 's-1', name: 'Boulangerie Test', address: 'Rue 1' },
      payload: { userId: 'u-1', shopId: 's-1', name: 'Boulangerie Test', address: 'Rue 1' },
    });
    expect(verificationRequests.get('s-1').shopName).toBe('Boulangerie Test');
    expect(verificationRequests.get('s-1').documentsCount).toBe(0);

    await handleMerchantEvent({
      eventId: 'evt-docs-uploaded',
      type: 'shop.documents_uploaded',
      occurredAt: new Date().toISOString(),
      data: { userId: 'u-1', shopId: 's-1', documentsCount: 3 },
      payload: { userId: 'u-1', shopId: 's-1', documentsCount: 3 },
    });
    expect(verificationRequests.get('s-1').documentsCount).toBe(3);

    await handleMerchantEvent({
      eventId: 'evt-merchant-submitted',
      type: 'merchant.submitted',
      occurredAt: new Date().toISOString(),
      data: {
        userId: 'u-2',
        shopId: 's-2',
        shopName: 'Primeur Bio',
        documents: [{ type: 'TAX_ID', fileUrl: '/api/shops/s-2/documents/nif.pdf' }],
      },
      payload: {
        userId: 'u-2',
        shopId: 's-2',
        shopName: 'Primeur Bio',
        documents: [{ type: 'TAX_ID', fileUrl: '/api/shops/s-2/documents/nif.pdf' }],
      },
    });
    expect(verificationRequests.get('s-2').shopName).toBe('Primeur Bio');
    expect(verificationRequests.get('s-2').documentsCount).toBe(1);
  });

  test('reservation.created and reservation.picked_up track pickup eligibility', async () => {
    await handleReservationEvent({
      eventId: 'evt-res-1',
      type: 'reservation.created',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.get('r-1').pickedUp).toBe(false);

    await handleReservationEvent({
      eventId: 'evt-res-2',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.get('r-1').pickedUp).toBe(true);
  });

  test.each([
    {
      ocrResult: 'MATCH' as const,
      ocrStatus: 'AUTO_DECIDED' as const,
      extractedDate: '2027-06-15',
      expectedRoutingKey: 'offer.date_verified',
      expectedVerified: true,
    },
    {
      ocrResult: 'MISMATCH' as const,
      ocrStatus: 'AUTO_DECIDED' as const,
      extractedDate: '2027-06-20',
      expectedRoutingKey: 'offer.date_verified.rejected',
      expectedVerified: false,
    },
    {
      ocrResult: 'UNCERTAIN' as const,
      ocrStatus: 'MANUAL_REVIEW' as const,
      extractedDate: null,
      expectedRoutingKey: 'offer.manual_review',
      expectedVerified: undefined,
    },
    {
      ocrResult: 'EXPIRED_DATE' as const,
      ocrStatus: 'AUTO_DECIDED' as const,
      extractedDate: '2025-01-01',
      expectedRoutingKey: 'offer.date_verified.rejected',
      expectedVerified: false,
    },
  ])(
    'offer.needs_verification ($ocrResult) publishes $expectedRoutingKey with verificationEventId',
    async ({ ocrResult, ocrStatus, extractedDate, expectedRoutingKey, expectedVerified }) => {
      const spy = jest.spyOn(OcrService, 'verifyOfferDateImage').mockResolvedValueOnce({
        result: ocrResult,
        status: ocrStatus,
        extractedDate,
        typedDate: '2027-06-15',
        confidence: 0.91,
        rawOcrText: 'EXP 15/06/2027',
        rejectionReason: ocrResult === 'MATCH' ? undefined : `Reason ${ocrResult}`,
      });

      await handleOfferNeedsVerification({
        eventId: `evt-ocr-${ocrResult}`,
        type: 'offer.needs_verification',
        occurredAt: new Date().toISOString(),
        data: {
          offerId: `off-${ocrResult}`,
          shopId: 's-1',
          verificationEventId: `verif-${ocrResult}`,
          typedExpiryDate: '2027-06-15',
          photoUrl: '/media/date.jpg',
        },
        payload: {
          offerId: `off-${ocrResult}`,
          shopId: 's-1',
          verificationEventId: `verif-${ocrResult}`,
          typedExpiryDate: '2027-06-15',
          photoUrl: '/media/date.jpg',
        },
      });

      expect(dateChecks.get(`off-${ocrResult}`).verificationEventId).toBe(`verif-${ocrResult}`);
      expect(publishedEvents).toHaveLength(1);
      expect(publishedEvents[0].routingKey).toBe(expectedRoutingKey);
      expect(publishedEvents[0].payload.verificationEventId).toBe(`verif-${ocrResult}`);
      expect(publishedEvents[0].payload.verified).toBe(expectedVerified);

      if (ocrResult === 'MATCH') {
        expect(publishedEvents[0].payload.verifiedDate).toBe('2027-06-15');
      }

      spy.mockRestore();
    }
  );
});
