import { logger } from '@forsa/common';

const processedEvents = new Set<string>();
const upsertedShops = new Map<string, any>();
const upsertedReservations = new Map<string, any>();
let shouldFailFirstUpsert = false;
let shouldFailFirstReservationUpsert = false;

jest.mock('../../src/config/prisma', () => ({
  prisma: {
    $transaction: jest.fn(async (fn: any) => {
      const stagedEvents = new Set(processedEvents);
      const stagedShops = new Map(upsertedShops);
      const stagedReservations = new Map(upsertedReservations);

      const tx = {
        $executeRaw: jest.fn(async () => 1),
        processedEvent: {
          create: jest.fn(async ({ data }: any) => {
            if (stagedEvents.has(data.eventId)) {
              const err: any = new Error('Unique constraint failed');
              err.code = 'P2002';
              throw err;
            }
            stagedEvents.add(data.eventId);
            return data;
          }),
        },
        verificationRequest: {
          upsert: jest.fn(async ({ where, create }: any) => {
            if (shouldFailFirstUpsert) {
              shouldFailFirstUpsert = false;
              throw new Error('DB transient failure');
            }
            stagedShops.set(where.shopId, create);
            return create;
          }),
        },
        eligibleReservation: {
          findUnique: jest.fn(async ({ where }: any) => {
            return stagedReservations.get(where.reservationId) ?? null;
          }),
          upsert: jest.fn(async ({ where, update, create }: any) => {
            if (shouldFailFirstReservationUpsert) {
              shouldFailFirstReservationUpsert = false;
              throw new Error('DB transient reservation failure');
            }
            const existing = stagedReservations.get(where.reservationId);
            const rec = existing ? { ...existing, ...update } : { ...create };
            stagedReservations.set(where.reservationId, rec);
            return rec;
          }),
        },
      };

      const result = await fn(tx);
      // Commit staged state only if tx callback succeeds
      processedEvents.clear();
      stagedEvents.forEach((id) => processedEvents.add(id));
      upsertedShops.clear();
      stagedShops.forEach((v, k) => upsertedShops.set(k, v));
      upsertedReservations.clear();
      stagedReservations.forEach((v, k) => upsertedReservations.set(k, v));
      return result;
    }),
  },
}));

jest.mock('@forsa/common', () => {
  const actual = jest.requireActual('@forsa/common');
  return {
    ...actual,
    RabbitMQClient: jest.fn().mockImplementation(() => ({
      connect: jest.fn().mockRejectedValue(new Error('RabbitMQ offline')),
      publish: jest.fn(),
      subscribe: jest.fn(),
      close: jest.fn(),
    })),
  };
});

import { handleMerchantEvent, handleReservationEvent } from '../../src/messaging/handlers';
import { publishTrustEvent } from '../../src/messaging/rabbitmq.service';

describe('Task 2 — Transactional Idempotence & Publish Retry', () => {
  beforeEach(() => {
    processedEvents.clear();
    upsertedShops.clear();
    upsertedReservations.clear();
    shouldFailFirstUpsert = false;
    shouldFailFirstReservationUpsert = false;
  });

  test('rolls back ProcessedEvent on failure so retry succeeds, then skips duplicate P2002', async () => {
    shouldFailFirstUpsert = true;
    const evt = {
      eventId: 'evt-retry-1',
      type: 'merchant.submitted',
      occurredAt: new Date().toISOString(),
      data: { userId: 'u-1', shopId: 's-1', shopName: 'Shop 1' },
      payload: { userId: 'u-1', shopId: 's-1', shopName: 'Shop 1' },
    };

    await expect(handleMerchantEvent(evt)).rejects.toThrow('DB transient failure');
    expect(processedEvents.has('evt-retry-1')).toBe(false);
    expect(upsertedShops.has('s-1')).toBe(false);

    // Retry now succeeds
    await handleMerchantEvent(evt);
    expect(processedEvents.has('evt-retry-1')).toBe(true);
    expect(upsertedShops.has('s-1')).toBe(true);

    // Duplicate eventId triggers P2002 -> skipped cleanly
    upsertedShops.delete('s-1');
    await handleMerchantEvent(evt);
    expect(upsertedShops.has('s-1')).toBe(false);
  });

  test('publishTrustEvent logs at error level and retries 3 attempts when disconnected', async () => {
    const errorSpy = jest.spyOn(logger, 'error').mockImplementation(() => {});
    await publishTrustEvent('merchant.approved', { shopId: 's-1' }, 3);
    // 3 per-attempt error logs + 1 final exhaustion error log = 4 error calls
    expect(errorSpy.mock.calls.length).toBeGreaterThanOrEqual(4);
    errorSpy.mockRestore();
  });

  test('rolls back ProcessedEvent on reservation event DB failure so retry succeeds, then skips duplicate P2002', async () => {
    shouldFailFirstReservationUpsert = true;
    const evt = {
      eventId: 'evt-cancel-retry-1',
      type: 'reservation.cancelled',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'res-retry-1',
        customerId: 'c-1',
        shopId: 's-1',
        offerId: 'o-1',
      },
      payload: {
        reservationId: 'res-retry-1',
        customerId: 'c-1',
        shopId: 's-1',
        offerId: 'o-1',
      },
    };

    await expect(handleReservationEvent(evt)).rejects.toThrow('DB transient reservation failure');
    expect(processedEvents.has('evt-cancel-retry-1')).toBe(false);
    expect(upsertedReservations.has('res-retry-1')).toBe(false);

    // Retry succeeds atomically
    await handleReservationEvent(evt);
    expect(processedEvents.has('evt-cancel-retry-1')).toBe(true);
    expect(upsertedReservations.get('res-retry-1').status).toBe('CANCELLED');
    expect(upsertedReservations.get('res-retry-1').pickedUp).toBe(false);

    // Duplicate delivery triggers P2002 and is skipped
    upsertedReservations.delete('res-retry-1');
    await handleReservationEvent(evt);
    expect(upsertedReservations.has('res-retry-1')).toBe(false);
  });
});
