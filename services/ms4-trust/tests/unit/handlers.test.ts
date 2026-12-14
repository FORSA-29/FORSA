const processedEvents = new Set<string>();
const verificationRequests = new Map<string, any>();
const dateChecks = new Map<string, any>();
const eligibleReservations = new Map<string, any>();
const publishedEvents: Array<{ routingKey: string; payload: any }> = [];
const advisoryLocks = new Map<string, Promise<void>>();
const executeRawCalls: string[] = [];

async function acquireAdvisoryLock(key: string): Promise<() => void> {
  const prev = advisoryLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((res) => {
    release = res;
  });
  const chained = prev.then(() => next);
  advisoryLocks.set(key, chained);
  await prev;
  return () => {
    release();
    if (advisoryLocks.get(key) === chained) {
      advisoryLocks.delete(key);
    }
  };
}

jest.mock('../../src/config/prisma', () => {
  const createTxModels = (releases: Array<() => void>) => {
    const models: any = {
      $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
        const sql = strings.join('?');
        executeRawCalls.push(sql);
        if (sql.includes('pg_advisory_xact_lock')) {
          const lockKey = String(values[values.length - 1] ?? 'global');
          releases.push(await acquireAdvisoryLock(lockKey));
        }
        return 1;
      }),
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
        findUnique: jest.fn(async ({ where }: any) => {
          await Promise.resolve();
          return eligibleReservations.get(where.reservationId) ?? null;
        }),
        upsert: jest.fn(async ({ where, update, create }: any) => {
          await Promise.resolve();
          const existing = eligibleReservations.get(where.reservationId);
          const rec = existing ? { ...existing, ...update } : { ...create };
          eligibleReservations.set(where.reservationId, rec);
          return rec;
        }),
      },
    };
    return models;
  };

  const mockPrisma: any = {
    ...createTxModels([]),
    $transaction: jest.fn(async (fn: any) => {
      const releases: Array<() => void> = [];
      const tx = createTxModels(releases);
      try {
        return await fn(tx);
      } finally {
        for (const release of releases.reverse()) {
          release();
        }
      }
    }),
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

import { logger } from '@forsa/common';
import {
  handleMerchantEvent,
  handleOfferNeedsVerification,
  handleReservationEvent,
  startTrustConsumers,
} from '../../src/messaging/handlers';
import { rabbitMQService } from '../../src/messaging/rabbitmq.service';
import { OcrService } from '../../src/services/ocr.service';

describe('Task 8 — RabbitMQ Event Handlers & OCR Handshake', () => {
  beforeEach(() => {
    processedEvents.clear();
    verificationRequests.clear();
    dateChecks.clear();
    eligibleReservations.clear();
    publishedEvents.length = 0;
    advisoryLocks.clear();
    executeRawCalls.length = 0;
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
    expect(eligibleReservations.get('r-1').status).toBe('CREATED');

    await handleReservationEvent({
      eventId: 'evt-res-2',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.get('r-1').pickedUp).toBe(true);
    expect(eligibleReservations.get('r-1').status).toBe('PICKED_UP');
  });

  test('startTrustConsumers subscribes all five reservation routing keys to q.ms4-trust.reservations', async () => {
    const spy = rabbitMQService.subscribeWithRetry as jest.Mock;
    spy.mockClear();

    await startTrustConsumers();

    expect(spy).toHaveBeenCalledWith(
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
  });

  test.each([
    { eventType: 'reservation.cancelled', expectedStatus: 'CANCELLED' },
    { eventType: 'reservation.expired', expectedStatus: 'EXPIRED' },
    { eventType: 'reservation.refused', expectedStatus: 'REFUSED' },
  ])(
    '$eventType transitions CREATED reservation to $expectedStatus without pickup eligibility and resists late events',
    async ({ eventType, expectedStatus }) => {
      const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

      await handleReservationEvent({
        eventId: `evt-created-${expectedStatus}`,
        type: 'reservation.created',
        occurredAt: new Date().toISOString(),
        data: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      });
      expect(eligibleReservations.get(`res-${expectedStatus}`).status).toBe('CREATED');
      expect(eligibleReservations.get(`res-${expectedStatus}`).pickedUp).toBe(false);

      await handleReservationEvent({
        eventId: `evt-term-${expectedStatus}`,
        type: eventType,
        occurredAt: new Date().toISOString(),
        data: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1', reason: 'TEST' },
        payload: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1', reason: 'TEST' },
      });
      expect(eligibleReservations.get(`res-${expectedStatus}`).status).toBe(expectedStatus);
      expect(eligibleReservations.get(`res-${expectedStatus}`).pickedUp).toBe(false);
      expect(eligibleReservations.get(`res-${expectedStatus}`).completedAt).toBeNull();

      // Duplicate delivery with same eventId is skipped cleanly
      await handleReservationEvent({
        eventId: `evt-term-${expectedStatus}`,
        type: eventType,
        occurredAt: new Date().toISOString(),
        data: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      });
      expect(eligibleReservations.get(`res-${expectedStatus}`).status).toBe(expectedStatus);

      // Late reservation.picked_up must NOT overwrite terminal status
      await handleReservationEvent({
        eventId: `evt-late-pickup-${expectedStatus}`,
        type: 'reservation.picked_up',
        occurredAt: new Date().toISOString(),
        data: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: `res-${expectedStatus}`, customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      });
      expect(eligibleReservations.get(`res-${expectedStatus}`).status).toBe(expectedStatus);
      expect(eligibleReservations.get(`res-${expectedStatus}`).pickedUp).toBe(false);
      expect(eligibleReservations.get(`res-${expectedStatus}`).completedAt).toBeNull();
      expect(warnSpy).toHaveBeenCalled();

      warnSpy.mockRestore();
    }
  );

  test('out-of-order terminal event before reservation.created and conflicting terminal transitions are handled safely', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    // 1. Out-of-order reservation.expired arrives before reservation.created
    await handleReservationEvent({
      eventId: 'evt-ooo-expired',
      type: 'reservation.expired',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-ooo', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-ooo', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.get('r-ooo').status).toBe('EXPIRED');
    expect(eligibleReservations.get('r-ooo').pickedUp).toBe(false);

    // Late reservation.created must not revert EXPIRED to CREATED
    await handleReservationEvent({
      eventId: 'evt-ooo-created',
      type: 'reservation.created',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-ooo', customerId: 'c-1', customerName: 'Karim B.', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-ooo', customerId: 'c-1', customerName: 'Karim B.', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.get('r-ooo').status).toBe('EXPIRED');
    expect(eligibleReservations.get('r-ooo').pickedUp).toBe(false);

    // 2. Conflicting terminal event (EXPIRED -> CANCELLED) logs warning and keeps EXPIRED
    await handleReservationEvent({
      eventId: 'evt-conflict-cancel',
      type: 'reservation.cancelled',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-ooo', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-ooo', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.get('r-ooo').status).toBe('EXPIRED');

    // 3. PICKED_UP must not be overwritten by late cancelled/expired/refused
    const completedAt = '2026-12-01T12:00:00.000Z';
    await handleReservationEvent({
      eventId: 'evt-picked-1',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-picked', customerId: 'c-1', shopId: 's-1', offerId: 'o-1', completedAt },
      payload: { reservationId: 'r-picked', customerId: 'c-1', shopId: 's-1', offerId: 'o-1', completedAt },
    });
    for (const lateType of ['reservation.cancelled', 'reservation.expired', 'reservation.refused']) {
      await handleReservationEvent({
        eventId: `evt-late-after-pickup-${lateType}`,
        type: lateType,
        occurredAt: new Date().toISOString(),
        data: { reservationId: 'r-picked', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: 'r-picked', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      });
      expect(eligibleReservations.get('r-picked').status).toBe('PICKED_UP');
      expect(eligibleReservations.get('r-picked').pickedUp).toBe(true);
    }

    expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(5);
    warnSpy.mockRestore();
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

  test('concurrent reservation.cancelled and reservation.picked_up serialize cleanly under advisory lock', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await handleReservationEvent({
      eventId: 'evt-conc-1-created',
      type: 'reservation.created',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-conc-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-conc-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });

    await Promise.all([
      handleReservationEvent({
        eventId: 'evt-conc-1-cancel',
        type: 'reservation.cancelled',
        occurredAt: new Date().toISOString(),
        data: { reservationId: 'r-conc-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: 'r-conc-1', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      }),
      handleReservationEvent({
        eventId: 'evt-conc-1-pickup',
        type: 'reservation.picked_up',
        occurredAt: new Date().toISOString(),
        data: {
          reservationId: 'r-conc-1',
          customerId: 'c-1',
          shopId: 's-1',
          offerId: 'o-1',
          completedAt: '2026-12-10T10:00:00.000Z',
        },
        payload: {
          reservationId: 'r-conc-1',
          customerId: 'c-1',
          shopId: 's-1',
          offerId: 'o-1',
          completedAt: '2026-12-10T10:00:00.000Z',
        },
      }),
    ]);

    const record = eligibleReservations.get('r-conc-1');
    expect(executeRawCalls.some((sql) => sql.includes('pg_advisory_xact_lock'))).toBe(true);
    // First-writer-wins: CANCELLED blocks late PICKED_UP and keeps status/pickedUp/completedAt consistent
    expect(record.status).toBe('CANCELLED');
    expect(record.pickedUp).toBe(false);
    expect(record.completedAt).toBeNull();
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  test('concurrent terminal events serialize without changing the first committed terminal status', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await Promise.all([
      handleReservationEvent({
        eventId: 'evt-conc-term-refused',
        type: 'reservation.refused',
        occurredAt: new Date().toISOString(),
        data: { reservationId: 'r-conc-term', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: 'r-conc-term', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      }),
      handleReservationEvent({
        eventId: 'evt-conc-term-expired',
        type: 'reservation.expired',
        occurredAt: new Date().toISOString(),
        data: { reservationId: 'r-conc-term', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: 'r-conc-term', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      }),
      handleReservationEvent({
        eventId: 'evt-conc-term-cancelled',
        type: 'reservation.cancelled',
        occurredAt: new Date().toISOString(),
        data: { reservationId: 'r-conc-term', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
        payload: { reservationId: 'r-conc-term', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      }),
    ]);

    const record = eligibleReservations.get('r-conc-term');
    expect(record.status).toBe('REFUSED');
    expect(record.pickedUp).toBe(false);
    expect(record.completedAt).toBeNull();
    expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(2);

    warnSpy.mockRestore();
  });

  test('late reservation.created after PICKED_UP preserves PICKED_UP and completedAt', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});
    const completedAt = '2026-12-10T15:30:00.000Z';

    await handleReservationEvent({
      eventId: 'evt-picked-first',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'r-picked-ooo',
        customerId: 'c-1',
        shopId: 's-1',
        offerId: 'o-1',
        completedAt,
      },
      payload: {
        reservationId: 'r-picked-ooo',
        customerId: 'c-1',
        shopId: 's-1',
        offerId: 'o-1',
        completedAt,
      },
    });

    await handleReservationEvent({
      eventId: 'evt-created-late',
      type: 'reservation.created',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'r-picked-ooo',
        customerId: 'c-1',
        customerEmail: 'karim@forsa.dz',
        customerName: 'Karim Benali',
        shopId: 's-1',
        offerId: 'o-1',
      },
      payload: {
        reservationId: 'r-picked-ooo',
        customerId: 'c-1',
        customerEmail: 'karim@forsa.dz',
        customerName: 'Karim Benali',
        shopId: 's-1',
        offerId: 'o-1',
      },
    });

    const record = eligibleReservations.get('r-picked-ooo');
    expect(record.status).toBe('PICKED_UP');
    expect(record.pickedUp).toBe(true);
    expect(record.completedAt).toEqual(new Date(completedAt));
    expect(record.customerEmail).toBe('karim@forsa.dz');
    expect(record.customerName).toBe('Karim Benali');
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  test('malformed, incomplete, and invalid completedAt payloads are handled safely', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    // Malformed envelope / missing required identifiers -> safely ignored
    await handleReservationEvent(null as any);
    await handleReservationEvent({
      eventId: 'evt-bad-1',
      type: 'reservation.cancelled',
      occurredAt: new Date().toISOString(),
      data: { reservationId: '   ', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: '   ', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    await handleReservationEvent({
      eventId: 'evt-bad-2',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-missing-shop', customerId: 'c-1', shopId: '', offerId: 'o-1' },
      payload: { reservationId: 'r-missing-shop', customerId: 'c-1', shopId: '', offerId: 'o-1' },
    });
    await handleReservationEvent({
      eventId: 'evt-bad-type',
      type: 'reservation.unknown',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-unknown', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-unknown', customerId: 'c-1', shopId: 's-1', offerId: 'o-1' },
    });
    expect(eligibleReservations.size).toBe(0);

    // Invalid completedAt falls back to a valid Date and preserves PICKED_UP without throwing
    await handleReservationEvent({
      eventId: 'evt-bad-date',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'r-bad-date',
        customerId: 'c-1',
        shopId: 's-1',
        offerId: '',
        completedAt: 'not-a-valid-date',
      },
      payload: {
        reservationId: 'r-bad-date',
        customerId: 'c-1',
        shopId: 's-1',
        offerId: '',
        completedAt: 'not-a-valid-date',
      },
    });
    const badDateRecord = eligibleReservations.get('r-bad-date');
    expect(badDateRecord.status).toBe('PICKED_UP');
    expect(badDateRecord.pickedUp).toBe(true);
    expect(badDateRecord.offerId).toBe('unknown-offer');
    expect(badDateRecord.completedAt).toBeInstanceOf(Date);
    expect(Number.isNaN(badDateRecord.completedAt.getTime())).toBe(false);
    expect(warnSpy).toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  test('conflicting customerId, shopId, or offerId is ignored and existing non-empty metadata is preserved', async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => {});

    await handleReservationEvent({
      eventId: 'evt-meta-1',
      type: 'reservation.created',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'r-meta',
        customerId: 'c-1',
        customerEmail: 'karim@forsa.dz',
        customerName: 'Karim Benali',
        shopId: 's-1',
        offerId: 'o-1',
      },
      payload: {
        reservationId: 'r-meta',
        customerId: 'c-1',
        customerEmail: 'karim@forsa.dz',
        customerName: 'Karim Benali',
        shopId: 's-1',
        offerId: 'o-1',
      },
    });

    // Null/empty customerEmail/customerName on later pickup must NOT erase existing metadata
    await handleReservationEvent({
      eventId: 'evt-meta-2',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'r-meta',
        customerId: 'c-1',
        customerEmail: null,
        customerName: '   ',
        shopId: 's-1',
        offerId: 'o-1',
      },
      payload: {
        reservationId: 'r-meta',
        customerId: 'c-1',
        customerEmail: null,
        customerName: '   ',
        shopId: 's-1',
        offerId: 'o-1',
      },
    });
    expect(eligibleReservations.get('r-meta').customerEmail).toBe('karim@forsa.dz');
    expect(eligibleReservations.get('r-meta').customerName).toBe('Karim Benali');
    expect(eligibleReservations.get('r-meta').status).toBe('PICKED_UP');

    // Conflicting customerId, shopId, or offerId on an existing reservation must be ignored
    await handleReservationEvent({
      eventId: 'evt-conflict-customer',
      type: 'reservation.cancelled',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-meta', customerId: 'c-other', shopId: 's-1', offerId: 'o-1' },
      payload: { reservationId: 'r-meta', customerId: 'c-other', shopId: 's-1', offerId: 'o-1' },
    });
    await handleReservationEvent({
      eventId: 'evt-conflict-shop',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-meta', customerId: 'c-1', shopId: 's-other', offerId: 'o-1' },
      payload: { reservationId: 'r-meta', customerId: 'c-1', shopId: 's-other', offerId: 'o-1' },
    });
    await handleReservationEvent({
      eventId: 'evt-conflict-offer',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: { reservationId: 'r-meta', customerId: 'c-1', shopId: 's-1', offerId: 'o-other' },
      payload: { reservationId: 'r-meta', customerId: 'c-1', shopId: 's-1', offerId: 'o-other' },
    });

    const preserved = eligibleReservations.get('r-meta');
    expect(preserved.customerId).toBe('c-1');
    expect(preserved.shopId).toBe('s-1');
    expect(preserved.offerId).toBe('o-1');
    expect(preserved.status).toBe('PICKED_UP');
    expect(warnSpy.mock.calls.length).toBeGreaterThanOrEqual(3);

    warnSpy.mockRestore();
  });
});
