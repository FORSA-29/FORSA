import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import request from 'supertest';

const store = {
  verificationRequests: new Map<string, any>(),
  reports: [] as any[],
  sanctions: [] as any[],
  moderationLogs: [] as any[],
  dateChecks: new Map<string, any>(),
  reviews: [] as any[],
  eligibleReservations: new Map<string, any>(),
  shopRatings: new Map<string, any>(),
  processedEvents: new Set<string>(),
};

const publishedEvents: Array<{
  routingKey: string;
  payload: any;
  commitSequenceAtPublish: number;
}> = [];

// Instrumentation: distinguishes tx-client from global-client calls and records
// how many transactions had committed when each event was published.
let totalCommits = 0;
let transactionDepth = 0;
let currentClient: 'global' | 'tx' = 'global';
const dbCalls: Array<{
  model: string;
  op: string;
  client: 'global' | 'tx';
  insideTransaction: boolean;
}> = [];

function currentCommitSequence(): number {
  return totalCommits;
}

jest.mock('../../src/messaging/rabbitmq.service', () => ({
  rabbitMQService: {
    isConnected: () => true,
    connect: jest.fn(),
    publish: jest.fn(async (routingKey: string, payload: any) => {
      publishedEvents.push({
        routingKey,
        payload,
        commitSequenceAtPublish: currentCommitSequence(),
      });
    }),
    close: jest.fn(),
  },
  publishTrustEvent: jest.fn(async (routingKey: string, payload: any) => {
    publishedEvents.push({
      routingKey,
      payload,
      commitSequenceAtPublish: currentCommitSequence(),
    });
  }),
}));

let txMutex = Promise.resolve();

function cloneMap<K, V>(m: Map<K, V>): Map<K, V> {
  const copy = new Map<K, V>();
  for (const [k, v] of m.entries()) {
    copy.set(k, { ...(v as any) });
  }
  return copy;
}

function moderationLogMatches(log: any, where: any = {}): boolean {
  if (!where) return true;
  if (where.action && log.action !== where.action) return false;
  if (where.actorId && log.actorId !== where.actorId) return false;
  if (where.targetType && log.targetType !== where.targetType) return false;
  if (where.targetId && log.targetId !== where.targetId) return false;

  const createdAt = log.createdAt instanceof Date ? log.createdAt : new Date(log.createdAt);
  if (
    where.createdAt?.gte &&
    createdAt.getTime() < new Date(where.createdAt.gte).getTime()
  ) {
    return false;
  }
  if (
    where.createdAt?.lt &&
    createdAt.getTime() >= new Date(where.createdAt.lt).getTime()
  ) {
    return false;
  }
  if (
    where.createdAt?.lte &&
    createdAt.getTime() > new Date(where.createdAt.lte).getTime()
  ) {
    return false;
  }

  if (Array.isArray(where.OR)) {
    const matchesSearch = where.OR.some((cond: any) => {
      const field = Object.keys(cond)[0];
      const op = cond[field];
      const value = log[field];
      return (
        typeof value === 'string' &&
        typeof op?.contains === 'string' &&
        value.toLowerCase().includes(op.contains.toLowerCase())
      );
    });
    if (!matchesSearch) return false;
  }

  return true;
}

function compareModerationLogs(a: any, b: any, orderBy: any): number {
  const orders = Array.isArray(orderBy) ? orderBy : [orderBy];
  for (const order of orders) {
    const field = Object.keys(order)[0];
    const direction = order[field] === 'desc' ? -1 : 1;
    const av = a[field] instanceof Date ? a[field].getTime() : a[field];
    const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
    if (av < bv) return -direction;
    if (av > bv) return direction;
  }
  return 0;
}

jest.mock('../../src/config/prisma', () => {
  const mockPrisma: any = {
    $executeRaw: jest.fn(async () => 1),
    $transaction: jest.fn(async (fn: any) => {
      const prev = txMutex;
      let release!: () => void;
      txMutex = new Promise<void>((res) => {
        release = res;
      });
      await prev;

      const snapshot = {
        verificationRequests: cloneMap(store.verificationRequests),
        reports: store.reports.map((r) => ({ ...r })),
        sanctions: store.sanctions.map((s) => ({ ...s })),
        moderationLogs: store.moderationLogs.map((l) => ({ ...l })),
        dateChecks: cloneMap(store.dateChecks),
        reviews: store.reviews.map((r) => ({ ...r })),
        eligibleReservations: cloneMap(store.eligibleReservations),
        shopRatings: cloneMap(store.shopRatings),
        processedEvents: new Set(store.processedEvents),
      };

      transactionDepth += 1;
      try {
        const result = await fn(getTxClient());
        totalCommits += 1;
        return result;
      } catch (err) {
        // Restore store snapshot on transaction rollback
        store.verificationRequests = snapshot.verificationRequests;
        store.reports.splice(0, store.reports.length, ...snapshot.reports);
        store.sanctions.splice(0, store.sanctions.length, ...snapshot.sanctions);
        store.moderationLogs.splice(0, store.moderationLogs.length, ...snapshot.moderationLogs);
        store.dateChecks = snapshot.dateChecks;
        store.reviews.splice(0, store.reviews.length, ...snapshot.reviews);
        store.eligibleReservations = snapshot.eligibleReservations;
        store.shopRatings = snapshot.shopRatings;
        store.processedEvents = snapshot.processedEvents;
        throw err;
      } finally {
        transactionDepth -= 1;
        release();
      }
    }),
    verificationRequest: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where.shopId) return store.verificationRequests.get(where.shopId) ?? null;
        return null;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const list = [...store.verificationRequests.values()];
        if (where?.userId) {
          return list.find((m) => m.userId === where.userId) ?? null;
        }
        if (where?.OR) {
          return (
            list.find((m) =>
              where.OR.some(
                (cond: any) =>
                  (cond.shopId && m.shopId === cond.shopId) ||
                  (cond.userId && m.userId === cond.userId)
              )
            ) ?? null
          );
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => {
        const list = [...store.verificationRequests.values()];
        if (where?.status) return list.filter((m) => m.status === where.status);
        return list;
      }),
      count: jest.fn(async ({ where }: any = {}) => {
        const list = [...store.verificationRequests.values()];
        if (where?.status) return list.filter((m) => m.status === where.status).length;
        return list.length;
      }),
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const existing = store.verificationRequests.get(where.shopId);
        const record = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : { id: `vr-${where.shopId}`, ...create, createdAt: new Date(), updatedAt: new Date() };
        store.verificationRequests.set(where.shopId, record);
        return record;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = store.verificationRequests.get(where.shopId);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        store.verificationRequests.set(where.shopId, updated);
        return updated;
      }),
    },
    eligibleReservation: {
      findUnique: jest.fn(async ({ where }: any) => {
        if (where?.reservationId) {
          return store.eligibleReservations.get(where.reservationId) ?? null;
        }
        return null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => {
        return [...store.eligibleReservations.values()].filter((r) => {
          if (where?.customerId && r.customerId !== where.customerId) return false;
          if (where?.shopId && r.shopId !== where.shopId) return false;
          if (where?.pickedUp !== undefined && r.pickedUp !== where.pickedUp) return false;
          if (where?.status !== undefined && r.status !== where.status) return false;
          if (where?.reservationId && r.reservationId !== where.reservationId) return false;
          return true;
        });
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        return (
          [...store.eligibleReservations.values()].find((r) => {
            if (where.customerId && r.customerId !== where.customerId) return false;
            if (where.shopId && r.shopId !== where.shopId) return false;
            if (where.pickedUp !== undefined && r.pickedUp !== where.pickedUp) return false;
            if (where.status !== undefined && r.status !== where.status) return false;
            if (where.reservationId && r.reservationId !== where.reservationId) return false;
            return true;
          }) ?? null
        );
      }),
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const existing = store.eligibleReservations.get(where.reservationId);
        const rec = existing
          ? { ...existing, ...update, updatedAt: new Date() }
          : { status: 'CREATED', ...create, createdAt: new Date(), updatedAt: new Date() };
        store.eligibleReservations.set(where.reservationId, rec);
        return rec;
      }),
    },
    processedEvent: {
      findUnique: jest.fn(async ({ where }: any) =>
        store.processedEvents.has(where.eventId) ? { eventId: where.eventId } : null
      ),
      create: jest.fn(async ({ data }: any) => {
        if (store.processedEvents.has(data.eventId)) {
          const err: any = new Error('Unique constraint failed');
          err.code = 'P2002';
          throw err;
        }
        store.processedEvents.add(data.eventId);
        return data;
      }),
    },
    review: {
      findUnique: jest.fn(async ({ where }: any) => {
        return store.reviews.find((r) => r.id === where.id) ?? null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => {
        return store.reviews.filter((r) => {
          if (where?.shopId && r.shopId !== where.shopId) return false;
          if (where?.customerId && r.customerId !== where.customerId) return false;
          if (where?.reservationId?.in && !where.reservationId.in.includes(r.reservationId)) {
            return false;
          }
          return true;
        });
      }),
      count: jest.fn(async ({ where }: any = {}) => {
        return store.reviews.filter((r) => (!where?.shopId ? true : r.shopId === where.shopId)).length;
      }),
      create: jest.fn(async ({ data }: any) => {
        const record = {
          id: `rev-${store.reviews.length + 1}`,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.reviews.push(record);
        return record;
      }),
      delete: jest.fn(async ({ where }: any) => {
        const idx = store.reviews.findIndex((r) => r.id === where.id);
        const [removed] = store.reviews.splice(idx, 1);
        return removed;
      }),
      aggregate: jest.fn(async ({ where }: any) => {
        const matching = store.reviews.filter((r) => r.shopId === where.shopId);
        const sum = matching.reduce((acc, r) => acc + r.rating, 0);
        return {
          _avg: { rating: matching.length ? sum / matching.length : 0 },
          _count: { id: matching.length },
        };
      }),
    },
    shopRating: {
      findUnique: jest.fn(async ({ where }: any) => store.shopRatings.get(where.shopId) ?? null),
      upsert: jest.fn(async ({ where, update, create }: any) => {
        const existing = store.shopRatings.get(where.shopId);
        const rec = existing ? { ...existing, ...update } : create;
        store.shopRatings.set(where.shopId, rec);
        return rec;
      }),
    },
    report: {
      findFirst: jest.fn(async ({ where }: any = {}) => {
        return (
          store.reports.find((r) => {
            if (where?.reporterId && r.reporterId !== where.reporterId) return false;
            if (where?.shopId && r.shopId !== where.shopId) return false;
            if (where?.status && r.status !== where.status) return false;
            return true;
          }) ?? null
        );
      }),
      findUnique: jest.fn(async ({ where }: any) => {
        return store.reports.find((r) => r.id === where.id) ?? null;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => {
        return store.reports.filter((r) => {
          if (where?.reporterId && r.reporterId !== where.reporterId) return false;
          if (where?.shopId && r.shopId !== where.shopId) return false;
          if (where?.status && r.status !== where.status) return false;
          return true;
        });
      }),
      count: jest.fn(async ({ where }: any = {}) => {
        return store.reports.filter((r) => {
          if (where?.shopId && r.shopId !== where.shopId) return false;
          if (where?.status && r.status !== where.status) return false;
          return true;
        }).length;
      }),
      groupBy: jest.fn(async ({ by, where }: any = {}) => {
        const filtered = store.reports.filter((r) => {
          if (where?.shopId?.in && !where.shopId.in.includes(r.shopId)) return false;
          if (typeof where?.shopId === 'string' && r.shopId !== where.shopId) return false;
          if (where?.status && r.status !== where.status) return false;
          if (where?.createdAt?.gt && !(r.createdAt > where.createdAt.gt)) return false;
          return true;
        });
        const keyField = by?.[0] ?? 'shopId';
        const counts = new Map<string, number>();
        for (const r of filtered) {
          counts.set(r[keyField], (counts.get(r[keyField]) ?? 0) + 1);
        }
        return [...counts.entries()].map(([k, count]) => ({
          [keyField]: k,
          _count: { id: count },
        }));
      }),
      create: jest.fn(async ({ data }: any) => {
        const record = {
          id: `rep-${store.reports.length + 1}`,
          ...data,
          createdAt: new Date(),
          updatedAt: new Date(),
        };
        store.reports.push(record);
        return record;
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const idx = store.reports.findIndex((r) => r.id === where.id);
        store.reports[idx] = { ...store.reports[idx], ...data, updatedAt: new Date() };
        return store.reports[idx];
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of store.reports) {
          if (
            (!where?.shopId || r.shopId === where.shopId) &&
            (!where?.status || r.status === where.status)
          ) {
            Object.assign(r, data);
            count++;
          }
        }
        return { count };
      }),
    },
    sanction: {
      findFirst: jest.fn(async ({ where, orderBy }: any = {}) => {
        const matches = store.sanctions.filter((s) => {
          if (where?.targetId && s.targetId !== where.targetId) return false;
          if (where?.targetType && s.targetType !== where.targetType) return false;
          if (where?.type && s.type !== where.type) return false;
          if (where?.active !== undefined && s.active !== where.active) return false;
          return true;
        });
        if (orderBy?.createdAt === 'desc') {
          return matches[matches.length - 1] ?? null;
        }
        return matches[0] ?? null;
      }),
      findMany: jest.fn(async ({ where, orderBy }: any = {}) => {
        const matches = store.sanctions.filter((s) => {
          if (where?.targetId && s.targetId !== where.targetId) return false;
          if (where?.targetType && s.targetType !== where.targetType) return false;
          if (where?.type && s.type !== where.type) return false;
          if (where?.active !== undefined && s.active !== where.active) return false;
          return true;
        });
        if (orderBy?.createdAt === 'desc') {
          return [...matches].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
        }
        return matches;
      }),
      create: jest.fn(async ({ data }: any) => {
        const record = { id: `sanc-${store.sanctions.length + 1}`, ...data, createdAt: new Date() };
        store.sanctions.push(record);
        return record;
      }),
      updateMany: jest.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const s of store.sanctions) {
          if (
            (!where?.targetId || s.targetId === where.targetId) &&
            (!where?.targetType || s.targetType === where.targetType) &&
            (!where?.type || s.type === where.type) &&
            (where?.active === undefined || s.active === where.active)
          ) {
            Object.assign(s, data);
            count += 1;
          }
        }
        return { count };
      }),
    },
    moderationLog: {
      create: jest.fn(async ({ data }: any) => {
        const record = { id: `log-${store.moderationLogs.length + 1}`, ...data, createdAt: new Date() };
        store.moderationLogs.push(record);
        return record;
      }),
      findMany: jest.fn(
        async ({ where, orderBy, skip, take }: any = {}) => {
          let list = store.moderationLogs.filter((l) => moderationLogMatches(l, where));
          if (orderBy) {
            list = [...list].sort((a, b) => compareModerationLogs(a, b, orderBy));
          }
          const start = skip ?? 0;
          return take === undefined ? list.slice(start) : list.slice(start, start + take);
        }
      ),
      count: jest.fn(async ({ where }: any = {}) => {
        return store.moderationLogs.filter((l) => moderationLogMatches(l, where)).length;
      }),
    },
    dateCheck: {
      count: jest.fn(async ({ where }: any = {}) => {
        const list = [...store.dateChecks.values()];
        return where?.status ? list.filter((d) => d.status === where.status).length : list.length;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => {
        const list = [...store.dateChecks.values()];
        return where?.status ? list.filter((d) => d.status === where.status) : list;
      }),
      findFirst: jest.fn(async ({ where }: any) => {
        const list = [...store.dateChecks.values()];
        return (
          list.find((d) =>
            where.OR.some(
              (c: any) => (c.id && d.id === c.id) || (c.offerId && d.offerId === c.offerId)
            )
          ) ?? null
        );
      }),
      update: jest.fn(async ({ where, data }: any) => {
        const existing = [...store.dateChecks.values()].find((d) => d.id === where.id);
        const updated = { ...existing, ...data, updatedAt: new Date() };
        store.dateChecks.set(updated.offerId, updated);
        return updated;
      }),
    },
  };

  // Wrap every model operation so tests can prove which client it came through.
  for (const modelName of Object.keys(mockPrisma)) {
    if (modelName.startsWith('$')) continue;
    for (const opName of Object.keys(mockPrisma[modelName])) {
      const impl = mockPrisma[modelName][opName];
      mockPrisma[modelName][opName] = jest.fn(async (args: any) => {
        dbCalls.push({
          model: modelName,
          op: opName,
          client: currentClient,
          insideTransaction: transactionDepth > 0,
        });
        return impl(args);
      });
    }
  }

  // Tagged transaction client: every call through it is recorded as 'tx'.
  let txClient: any = null;
  function getTxClient(): any {
    if (!txClient) {
      txClient = { $executeRaw: mockPrisma.$executeRaw };
      for (const modelName of Object.keys(mockPrisma)) {
        if (modelName.startsWith('$')) continue;
        txClient[modelName] = {};
        for (const opName of Object.keys(mockPrisma[modelName])) {
          txClient[modelName][opName] = (args: any) => {
            const previous = currentClient;
            currentClient = 'tx';
            try {
              return mockPrisma[modelName][opName](args);
            } finally {
              currentClient = previous;
            }
          };
        }
      }
    }
    return txClient;
  }

  return { prisma: mockPrisma };
});

import { createApp } from '../../src/app';
import { config } from '../../src/config/env';
import { handleMerchantEvent, handleReservationEvent } from '../../src/messaging/handlers';
import { setCachedPublicKey } from '../../src/middleware/auth.middleware';

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

function signToken(payload: {
  sub: string;
  email: string;
  role: 'CUSTOMER' | 'MERCHANT' | 'ADMIN';
  shopId?: string;
}) {
  return jwt.sign(payload, privateKey, { algorithm: 'RS256', expiresIn: '15m' });
}

describe('MS4 Trust & Moderation API Integration', () => {
  const app = createApp();

  beforeEach(() => {
    setCachedPublicKey(publicKey);
    store.verificationRequests.clear();
    store.reports.length = 0;
    store.sanctions.length = 0;
    store.moderationLogs.length = 0;
    store.dateChecks.clear();
    store.reviews.length = 0;
    store.eligibleReservations.clear();
    store.shopRatings.clear();
    store.processedEvents.clear();
    publishedEvents.length = 0;
    dbCalls.length = 0;
    totalCommits = 0;
    transactionDepth = 0;
    currentClient = 'global';

    store.verificationRequests.set('shop-1', {
      id: 'vr-1',
      shopId: 'shop-1',
      userId: 'merchant-1',
      shopName: 'Boulangerie Test',
      status: 'PENDING',
      documents: [],
    });

    store.dateChecks.set('offer-99', {
      id: 'dc-99',
      offerId: 'offer-99',
      shopId: 'shop-1',
      verificationEventId: 'verif-evt-99',
      typedDate: '2027-12-20',
      photoUrl: '/media/date.jpg',
      confidence: 0.52,
      result: 'UNCERTAIN',
      status: 'MANUAL_REVIEW',
    });

    store.dateChecks.set('offer-expired', {
      id: 'dc-expired',
      offerId: 'offer-expired',
      shopId: 'shop-1',
      typedDate: '2024-01-10',
      extractedDate: '2024-01-10',
      photoUrl: '/media/expired.jpg',
      confidence: 0.92,
      result: 'EXPIRED_DATE',
      status: 'MANUAL_REVIEW',
    });
  });

  test('GET /health returns UP', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('UP');
    expect(res.body.service).toBe('ms4-trust');
  });

  test('POST /api/reviews requires pickup eligibility, lists mine & merchant reviews, and emits shop.rating_updated', async () => {
    const customerToken = signToken({ sub: 'cust-1', email: 'c1@forsa.dz', role: 'CUSTOMER' });
    const merchantToken = signToken({
      sub: 'merchant-1',
      email: 'm1@forsa.dz',
      role: 'MERCHANT',
      shopId: 'shop-1',
    });

    const denied = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: 'shop-1', rating: 5, comment: 'Top' });
    expect(denied.status).toBe(403);

    store.eligibleReservations.set('res-1', {
      reservationId: 'res-1',
      customerId: 'cust-1',
      customerName: 'Lydia Mokrani',
      shopId: 'shop-1',
      offerId: 'offer-1',
      status: 'PICKED_UP',
      pickedUp: true,
    });

    const created = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: 'shop-1', rating: 4, comment: 'Très frais et bon accueil' });

    expect(created.status).toBe(201);
    expect(created.body.review.displayName).toBe('Lydia M.');
    expect(created.body.review.customerId).toBeUndefined();
    expect(created.body.review.customerName).toBeUndefined();
    expect(created.body.summary.averageRating).toBe(4);
    expect(created.body.summary.totalReviews).toBe(1);
    expect(publishedEvents.some((e) => e.routingKey === 'shop.rating_updated')).toBe(true);

    // Public reviews response must never contain customerId or full customerName
    const publicRes = await request(app).get('/api/reviews?shopId=shop-1');
    expect(publicRes.status).toBe(200);
    expect(publicRes.body.reviews).toHaveLength(1);
    expect(publicRes.body.reviews[0].displayName).toBe('Lydia M.');
    expect(publicRes.body.reviews[0].customerId).toBeUndefined();
    expect(publicRes.body.reviews[0].customerName).toBeUndefined();

    const mineRes = await request(app)
      .get('/api/reviews/mine')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.reviews).toHaveLength(1);

    const existingShop = store.verificationRequests.get('shop-1');
    store.verificationRequests.set('shop-1', { ...existingShop, status: 'APPROVED' });

    const merchantRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(merchantRes.status).toBe(200);
    expect(merchantRes.body.reviews).toHaveLength(1);
    expect(merchantRes.body.summary.averageRating).toBe(4);

    // Merchant cannot inspect another shop via ?shopId= override -> 403
    const otherShopRes = await request(app)
      .get('/api/reviews/merchant/mine?shopId=other-shop')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(otherShopRes.status).toBe(403);
  });

  test('Auto-suspends merchant on 5th distinct customer report and prevents duplicate counting', async () => {
    for (let i = 1; i <= 5; i++) {
      store.eligibleReservations.set(`res-${i}`, {
        reservationId: `res-${i}`,
        customerId: `cust-${i}`,
        shopId: 'shop-1',
        offerId: 'offer-1',
        status: 'PICKED_UP',
        pickedUp: true,
      });
    }

    for (let i = 1; i <= 4; i++) {
      const token = signToken({ sub: `cust-${i}`, email: `c${i}@forsa.dz`, role: 'CUSTOMER' });
      const res = await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${token}`)
        .send({
          shopId: 'shop-1',
          reason: 'EXPIRED_PRODUCT',
          description: 'Produit périmé constaté lors du retrait.',
        });
      expect(res.status).toBe(201);
      expect(res.body.merchantAutoSuspended).toBe(false);
    }

    const dupRes = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${signToken({ sub: 'cust-1', email: 'c1@forsa.dz', role: 'CUSTOMER' })}`)
      .send({
        shopId: 'shop-1',
        reason: 'SHOP_CLOSED',
        description: 'Tentative de doublon pour gonfler le compteur.',
      });
    expect(dupRes.status).toBe(409);
    expect(publishedEvents.filter((e) => e.routingKey === 'merchant.suspended')).toHaveLength(0);

    const fifthRes = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${signToken({ sub: 'cust-5', email: 'c5@forsa.dz', role: 'CUSTOMER' })}`)
      .send({
        shopId: 'shop-1',
        reason: 'SPOILED_FOOD',
        description: 'Cinquième signalement client vérifié.',
      });

    expect(fifthRes.status).toBe(201);
    expect(fifthRes.body.distinctReportsCount).toBe(5);
    expect(fifthRes.body.merchantAutoSuspended).toBe(true);
    expect(store.verificationRequests.get('shop-1').suspendedAt).toBeTruthy();
    expect(store.verificationRequests.get('shop-1').suspensionReason).toBe(
      'THRESHOLD_EXCEEDED_5_REPORTS'
    );
    // Verification status must NOT be overwritten with SUSPENDED, nor rejectionReason
    expect(store.verificationRequests.get('shop-1').status).toBe('PENDING');
    expect(store.verificationRequests.get('shop-1').rejectionReason).toBeUndefined();

    // Admin must NOT un-suspend by approving -> 409 Conflict
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const approveSuspended = await request(app)
      .post('/api/admin/merchants/shop-1/approve')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approveSuspended.status).toBe(409);

    // Reactivating suspended shop clears suspendedAt and archives OPEN reports
    const reactivateRes = await request(app)
      .post('/api/admin/accounts/shop-1/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactivateRes.status).toBe(200);
    expect(store.verificationRequests.get('shop-1').suspendedAt).toBeNull();
    expect(store.reports.every((r) => r.status === 'ARCHIVED')).toBe(true);

    // Reactivating non-suspended shop -> 409 Conflict
    const reactivateAgain = await request(app)
      .post('/api/admin/accounts/shop-1/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactivateAgain.status).toBe(409);

    // Resolving an already-archived report -> 409 Conflict
    const resolveArchived = await request(app)
      .post(`/api/admin/reports/${store.reports[0].id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED' });
    expect(resolveArchived.status).toBe(409);

    const suspendedEvent = publishedEvents.find((e) => e.routingKey === 'merchant.suspended');
    expect(suspendedEvent).toBeDefined();
    expect(suspendedEvent?.payload.reason).toBe('THRESHOLD_EXCEEDED_5_REPORTS');
    expect(suspendedEvent?.payload.totalReports).toBe(5);
  });

  test('Manual approval of an expired date returns 409 Conflict', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    const res = await request(app)
      .post('/api/admin/date-checks/dc-expired/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVE', note: 'Tentative validation date expirée' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFLICT');
    expect(publishedEvents.some((e) => e.routingKey === 'offer.date_verified')).toBe(false);
  });

  test('Admin routes enforce ADMIN role and handle merchant details, review moderation, users, and OCR decision', async () => {
    const customerToken = signToken({ sub: 'cust-1', email: 'c1@forsa.dz', role: 'CUSTOMER' });
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    const forbidden = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbidden.status).toBe(403);

    const approved = await request(app)
      .post('/api/admin/merchants/shop-1/approve')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approved.status).toBe(200);
    expect(approved.body.merchant.status).toBe('APPROVED');

    const approvedEvent = publishedEvents.find((e) => e.routingKey === 'merchant.approved');
    expect(approvedEvent).toBeDefined();
    expect(approvedEvent?.payload).toEqual({
      shopId: 'shop-1',
      userId: 'merchant-1',
      merchantId: 'merchant-1',
      adminId: 'admin-1',
      decidedAt: expect.any(String),
    });
    expect(Number.isNaN(Date.parse(approvedEvent?.payload.decidedAt))).toBe(false);

    const details = await request(app)
      .get('/api/admin/merchants/shop-1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(details.status).toBe(200);
    expect(details.body.merchant.shopId).toBe('shop-1');

    const ocrApprove = await request(app)
      .post('/api/admin/date-checks/dc-99/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVE', note: 'Date lisible manuellement : 20/12/2027' });
    expect(ocrApprove.status).toBe(200);
    expect(ocrApprove.body.dateCheck.status).toBe('APPROVED');
    const verifiedEvt = publishedEvents.find((e) => e.routingKey === 'offer.date_verified');
    expect(verifiedEvt).toBeDefined();
    expect(verifiedEvt?.payload.verificationEventId).toBe('verif-evt-99');
    expect(verifiedEvt?.payload.verifiedDate).toBe('2027-12-20');
    expect(verifiedEvt?.payload.verified).toBe(true);

    // Double decision on already-decided DateCheck -> 409
    const doubleDecision = await request(app)
      .post('/api/admin/date-checks/dc-99/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'REJECT', note: 'Tentative double décision' });
    expect(doubleDecision.status).toBe(409);

    // moderateOffer on unknown offer -> 404 (never publishes shopId: 'unknown')
    const unknownOffer = await request(app)
      .post('/api/admin/offers/non-existent-offer/moderate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ action: 'APPROVE' });
    expect(unknownOffer.status).toBe(404);

    const usersRes = await request(app)
      .get('/api/admin/users')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(usersRes.status).toBe(200);
    expect(usersRes.body.users.length).toBeGreaterThanOrEqual(1);

    // Seed a review and moderate/delete it
    store.reviews.push({
      id: 'rev-bad',
      reservationId: 'res-x',
      customerId: 'cust-1',
      shopId: 'shop-1',
      rating: 1,
      comment: 'Spam inapproprié',
      createdAt: new Date(),
    });
    const delReview = await request(app)
      .delete('/api/admin/reviews/rev-bad')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Propos inappropriés' });
    expect(delReview.status).toBe(200);
    expect(delReview.body.deleted).toBe(true);
    // Non-shop user suspension & reactivation emits user.suspended / user.reactivated
    const suspUser = await request(app)
      .post('/api/admin/accounts/cust-99/suspend')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Abus répétés' });
    expect(suspUser.status).toBe(200);
    expect(publishedEvents.some((e) => e.routingKey === 'user.suspended')).toBe(true);

    const reactUser = await request(app)
      .post('/api/admin/accounts/cust-99/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactUser.status).toBe(200);
    expect(publishedEvents.some((e) => e.routingKey === 'user.reactivated')).toBe(true);
  });

  test('Admin audit logs endpoint paginates by default, validates inputs, and enforces ADMIN auth', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const customerToken = signToken({ sub: 'cust-1', email: 'c1@forsa.dz', role: 'CUSTOMER' });

    store.moderationLogs.push(
      { id: 'log-1', actorId: 'admin-1', actorRole: 'ADMIN', action: 'MERCHANT_APPROVED', targetType: 'SHOP', targetId: 'shop-1', reason: null, createdAt: new Date('2026-01-01T10:00:00.000Z') },
      { id: 'log-2', actorId: 'admin-2', actorRole: 'ADMIN', action: 'MERCHANT_REJECTED', targetType: 'SHOP', targetId: 'shop-2', reason: 'Photos illisibles', createdAt: new Date('2026-01-02T10:00:00.000Z') },
      { id: 'log-3', actorId: 'admin-1', actorRole: 'ADMIN', action: 'REPORT_RESOLVED', targetType: 'REPORT', targetId: 'rep-1', reason: 'Produit périmé signalé', createdAt: new Date('2026-01-03T22:00:00.000Z') },
      { id: 'log-4', actorId: 'SYSTEM', actorRole: 'SYSTEM', action: 'OCR_APPROVED', targetType: 'DATE_CHECK', targetId: 'offer-1', reason: null, createdAt: new Date('2026-01-04T00:00:00.000Z') },
      { id: 'log-5', actorId: 'admin-3', actorRole: 'ADMIN', action: 'REVIEW_REMOVED', targetType: 'REVIEW', targetId: 'rev-9', reason: 'SPAM', createdAt: new Date('2026-01-05T00:00:00.000Z') }
    );

    const defaults = await request(app)
      .get('/api/admin/logs')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(defaults.status).toBe(200);
    expect(defaults.body.logs.map((l: any) => l.id)).toEqual([
      'log-5',
      'log-4',
      'log-3',
      'log-2',
      'log-1',
    ]);
    expect(defaults.body.pagination).toEqual({ page: 1, limit: 20, total: 5, totalPages: 1 });

    const paged = await request(app)
      .get('/api/admin/logs?page=2&limit=2')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(paged.status).toBe(200);
    expect(paged.body.logs.map((l: any) => l.id)).toEqual(['log-3', 'log-2']);
    expect(paged.body.pagination).toEqual({ page: 2, limit: 2, total: 5, totalPages: 3 });

    const maxLimit = await request(app)
      .get('/api/admin/logs?limit=100')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(maxLimit.status).toBe(200);
    expect(maxLimit.body.pagination.limit).toBe(100);

    expect((await request(app).get('/api/admin/logs')).status).toBe(401);
    const forbidden = await request(app)
      .get('/api/admin/logs')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(forbidden.status).toBe(403);

    const get = (qs: string) =>
      request(app)
        .get(`/api/admin/logs?${qs}`)
        .set('Authorization', `Bearer ${adminToken}`);

    const invalidQueries = [
      'page=0',
      'page=abc',
      'limit=0',
      'limit=101',
      'from=not-a-date',
      'from=2026-02-31',
      'from=2026-02-02&to=2026-01-01',
    ];
    for (const query of invalidQueries) {
      const res = await get(query);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('BAD_REQUEST');
    }

    // Scientific notation, out-of-range and over-limit page values are rejected
    for (const query of ['page=1e21', 'page=2000000000', 'page=1000001', 'page=1.5', 'page=-1']) {
      expect((await get(query)).status).toBe(400);
    }
    // Maximum supported page is accepted and cannot overflow the skip offset
    expect((await get('page=1000000&limit=100')).status).toBe(200);

    // Array-valued parameters are rejected, including single-element arrays
    for (const query of [
      'page%5B%5D=1',
      'action%5B%5D=MERCHANT_APPROVED',
      'page=1&page=2',
      'limit=20&limit=50',
    ]) {
      expect((await get(query)).status).toBe(400);
    }

    // Blank optional filters are treated as omitted; blank page/limit are invalid
    const emptyFilters = await get('action=&actorId=&targetType=&targetId=&q=&from=&to=');
    expect(emptyFilters.status).toBe(200);
    expect(emptyFilters.body.pagination.total).toBe(5);
    expect((await get('page=')).status).toBe(400);
    expect((await get('limit=')).status).toBe(400);

    // Maximum string-length boundaries
    expect((await get(`action=${'A'.repeat(100)}`)).status).toBe(200);
    expect((await get(`action=${'A'.repeat(101)}`)).status).toBe(400);
    expect((await get(`q=${'x'.repeat(200)}`)).status).toBe(200);
    expect((await get(`q=${'x'.repeat(201)}`)).status).toBe(400);

    // Merchant role is forbidden, not just customers
    const merchantToken = signToken({ sub: 'm-1', email: 'm@forsa.dz', role: 'MERCHANT' });
    const merchantRes = await request(app)
      .get('/api/admin/logs')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(merchantRes.status).toBe(403);
  });

  test('Admin audit logs support action, actor, target, date-range, and text-search filters', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    store.moderationLogs.push(
      { id: 'log-1', actorId: 'admin-1', actorRole: 'ADMIN', action: 'MERCHANT_APPROVED', targetType: 'SHOP', targetId: 'shop-1', reason: null, createdAt: new Date('2026-01-01T10:00:00.000Z') },
      { id: 'log-2', actorId: 'admin-2', actorRole: 'ADMIN', action: 'MERCHANT_REJECTED', targetType: 'SHOP', targetId: 'shop-2', reason: 'Photos illisibles', createdAt: new Date('2026-01-02T10:00:00.000Z') },
      { id: 'log-3', actorId: 'admin-1', actorRole: 'ADMIN', action: 'REPORT_RESOLVED', targetType: 'REPORT', targetId: 'rep-1', reason: 'Produit périmé signalé', createdAt: new Date('2026-01-03T22:00:00.000Z') },
      { id: 'log-4', actorId: 'SYSTEM', actorRole: 'SYSTEM', action: 'OCR_APPROVED', targetType: 'DATE_CHECK', targetId: 'offer-1', reason: null, createdAt: new Date('2026-01-04T00:00:00.000Z') },
      { id: 'log-5', actorId: 'admin-3', actorRole: 'ADMIN', action: 'REVIEW_REMOVED', targetType: 'REVIEW', targetId: 'rev-9', reason: 'SPAM', createdAt: new Date('2026-01-05T00:00:00.000Z') }
    );

    const get = (qs: string) =>
      request(app)
        .get(`/api/admin/logs?${qs}`)
        .set('Authorization', `Bearer ${adminToken}`);

    expect((await get('action=REPORT_RESOLVED')).body.logs.map((l: any) => l.id)).toEqual(['log-3']);
    expect((await get('actorId=admin-1')).body.logs.map((l: any) => l.id)).toEqual(['log-3', 'log-1']);
    expect((await get('targetType=SHOP')).body.logs.map((l: any) => l.id)).toEqual(['log-2', 'log-1']);
    expect((await get('targetType=SHOP&targetId=shop-1')).body.logs.map((l: any) => l.id)).toEqual(['log-1']);
    expect((await get('targetId=rep-1')).body.logs.map((l: any) => l.id)).toEqual(['log-3']);

    // Calendar boundaries: 'to' includes the whole UTC day (Jan 5 00:00 excluded)
    const ranged = await get('from=2026-01-02&to=2026-01-04');
    expect(ranged.body.logs.map((l: any) => l.id)).toEqual(['log-4', 'log-3', 'log-2']);
    expect(ranged.body.pagination.total).toBe(3);

    // Exact ISO timestamps are inclusive on both ends
    const exact = await get('from=2026-01-03T00:00:00.000Z&to=2026-01-04T00:00:00.000Z');
    expect(exact.body.logs.map((l: any) => l.id)).toEqual(['log-4', 'log-3']);

    // Text search is case-insensitive across reason/action/targetId/targetType
    expect((await get(`q=${encodeURIComponent('périmé')}`)).body.logs.map((l: any) => l.id)).toEqual(['log-3']);
    expect((await get('q=OCR')).body.logs.map((l: any) => l.id)).toEqual(['log-4']);
    expect((await get('q=shop-2')).body.logs.map((l: any) => l.id)).toEqual(['log-2']);

    // q combines with exact-match filters using AND semantics
    expect(
      (await get(`q=${encodeURIComponent('périmé')}&action=REPORT_RESOLVED`)).body.logs.map(
        (l: any) => l.id
      )
    ).toEqual(['log-3']);
    expect(
      (await get(`q=${encodeURIComponent('périmé')}&action=MERCHANT_APPROVED`)).body.logs
    ).toEqual([]);

    // ISO timestamps with timezone offsets: 23:00+01:00 and 17:00-05:00 both equal 22:00Z
    expect(
      (await get('from=2026-01-03T23:00:00%2B01:00')).body.logs.map((l: any) => l.id)
    ).toEqual(['log-5', 'log-4', 'log-3']);
    expect(
      (await get('from=2026-01-03T17:00:00-05:00')).body.logs.map((l: any) => l.id)
    ).toEqual(['log-5', 'log-4', 'log-3']);

    // Mixed date-only and timestamp ranges
    expect(
      (await get('from=2026-01-02&to=2026-01-04T12:00:00Z')).body.logs.map((l: any) => l.id)
    ).toEqual(['log-4', 'log-3', 'log-2']);
    expect(
      (await get('from=2026-01-04T00:00:00Z&to=2026-01-05')).body.logs.map((l: any) => l.id)
    ).toEqual(['log-5', 'log-4']);
  });

  test('Admin audit logs order by createdAt DESC then id DESC when timestamps tie', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const sameInstant = new Date('2026-06-01T00:00:00.000Z');

    store.moderationLogs.push(
      { id: 'aaa', actorId: 'admin-1', actorRole: 'ADMIN', action: 'A', targetType: 'SHOP', targetId: 's-1', reason: null, createdAt: sameInstant },
      { id: 'bbb', actorId: 'admin-1', actorRole: 'ADMIN', action: 'B', targetType: 'SHOP', targetId: 's-1', reason: null, createdAt: sameInstant },
      { id: 'ccc', actorId: 'admin-1', actorRole: 'ADMIN', action: 'C', targetType: 'SHOP', targetId: 's-1', reason: null, createdAt: new Date('2026-06-01T00:00:00.001Z') }
    );

    const page1 = await request(app)
      .get('/api/admin/logs?limit=2&page=1')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page1.body.logs.map((l: any) => l.id)).toEqual(['ccc', 'bbb']);

    const page2 = await request(app)
      .get('/api/admin/logs?limit=2&page=2')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(page2.body.logs.map((l: any) => l.id)).toEqual(['aaa']);
    expect(page2.body.pagination).toEqual({ page: 2, limit: 2, total: 3, totalPages: 2 });
  });

  test('Admin audit logs return an empty list with zero total when nothing matches', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    const res = await request(app)
      .get('/api/admin/logs?q=does-not-exist')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.logs).toEqual([]);
    expect(res.body.pagination.total).toBe(0);
    // Existing MS4 pagination convention floors totalPages at 1
    expect(res.body.pagination.totalPages).toBe(1);
  });

  test('Dashboard recentLogs stays capped at the 20 most recent entries', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    for (let i = 0; i < 25; i++) {
      store.moderationLogs.push({
        id: `log-dash-${i}`,
        actorId: 'admin-1',
        actorRole: 'ADMIN',
        action: 'MERCHANT_APPROVED',
        targetType: 'SHOP',
        targetId: `shop-${i}`,
        reason: null,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)),
      });
    }

    const res = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    expect(res.body.recentLogs).toHaveLength(20);
    expect(res.body.recentLogs[0].id).toBe('log-dash-24');
    expect(res.body.recentLogs[19].id).toBe('log-dash-5');
  });

  test('Merchant detail counts distinct OPEN reporters since the latest reactivation only', async () => {
    const adminToken = signToken({ sub: 'admin-count', email: 'admin-count@forsa.dz', role: 'ADMIN' });
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const latestReactivationAt = daysAgo(5);

    store.verificationRequests.set('shop-count', {
      id: 'vr-count',
      shopId: 'shop-count',
      userId: 'merchant-count',
      shopName: 'Boutique Comptage',
      status: 'APPROVED',
      documents: [],
    });

    store.sanctions.push(
      {
        id: 'sanc-old-react',
        targetId: 'shop-count',
        type: 'REACTIVATION',
        createdAt: daysAgo(12),
        active: false,
      },
      {
        id: 'sanc-new-react',
        targetId: 'shop-count',
        type: 'REACTIVATION',
        createdAt: latestReactivationAt,
        active: false,
      }
    );

    store.reports.push(
      // Before the latest reactivation: 2 unique OPEN reporters (cust-a, cust-b), excluded
      { id: 'rep-count-1', shopId: 'shop-count', reporterId: 'cust-a', status: 'OPEN', createdAt: daysAgo(10) },
      { id: 'rep-count-2', shopId: 'shop-count', reporterId: 'cust-b', status: 'OPEN', createdAt: daysAgo(9) },
      { id: 'rep-count-5', shopId: 'shop-count', reporterId: 'cust-a', status: 'OPEN', createdAt: daysAgo(6) },
      // Exactly at the latest reactivation: excluded because the comparison is strict (>)
      { id: 'rep-count-11', shopId: 'shop-count', reporterId: 'cust-g', status: 'OPEN', createdAt: latestReactivationAt },
      // After the latest reactivation: 3 unique OPEN reporters (cust-a, cust-e, cust-f)
      { id: 'rep-count-7', shopId: 'shop-count', reporterId: 'cust-e', status: 'OPEN', createdAt: daysAgo(4) },
      { id: 'rep-count-6', shopId: 'shop-count', reporterId: 'cust-a', status: 'OPEN', createdAt: daysAgo(3) },
      { id: 'rep-count-8', shopId: 'shop-count', reporterId: 'cust-a', status: 'OPEN', createdAt: daysAgo(2) },
      { id: 'rep-count-12', shopId: 'shop-count', reporterId: 'cust-f', status: 'OPEN', createdAt: daysAgo(1) },
      // Non-OPEN reports are never counted, even after reactivation
      { id: 'rep-count-3', shopId: 'shop-count', reporterId: 'cust-c', status: 'RESOLVED', createdAt: daysAgo(8) },
      { id: 'rep-count-9', shopId: 'shop-count', reporterId: 'cust-c', status: 'RESOLVED', createdAt: daysAgo(0.5) },
      { id: 'rep-count-4', shopId: 'shop-count', reporterId: 'cust-d', status: 'DISMISSED', createdAt: daysAgo(7) },
      { id: 'rep-count-10', shopId: 'shop-count', reporterId: 'cust-d', status: 'DISMISSED', createdAt: daysAgo(0) }
    );

    const res = await request(app)
      .get('/api/admin/merchants/shop-count')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    // 3 after the latest reactivation (not 2 before, and not 4 if '>' became '>=')
    expect(res.body.merchant.distinctReportsCount).toBe(3);
  });

  test('Merchant detail counts all unique OPEN reporters when no reactivation exists', async () => {
    const adminToken = signToken({ sub: 'admin-count', email: 'admin-count@forsa.dz', role: 'ADMIN' });
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    store.verificationRequests.set('shop-count-fresh', {
      id: 'vr-count-fresh',
      shopId: 'shop-count-fresh',
      userId: 'merchant-count-fresh',
      shopName: 'Boutique Sans Réactivation',
      status: 'APPROVED',
      documents: [],
    });

    store.reports.push(
      { id: 'rep-fresh-1', shopId: 'shop-count-fresh', reporterId: 'cust-h', status: 'OPEN', createdAt: daysAgo(10) },
      { id: 'rep-fresh-2', shopId: 'shop-count-fresh', reporterId: 'cust-h', status: 'OPEN', createdAt: daysAgo(9) },
      { id: 'rep-fresh-3', shopId: 'shop-count-fresh', reporterId: 'cust-i', status: 'OPEN', createdAt: daysAgo(8) },
      { id: 'rep-fresh-4', shopId: 'shop-count-fresh', reporterId: 'cust-j', status: 'RESOLVED', createdAt: daysAgo(7) },
      { id: 'rep-fresh-5', shopId: 'shop-count-fresh', reporterId: 'cust-k', status: 'DISMISSED', createdAt: daysAgo(6) }
    );

    const res = await request(app)
      .get('/api/admin/merchants/shop-count-fresh')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(res.status).toBe(200);
    // No reactivation: every unique OPEN reporter counts (cust-h once, cust-i)
    expect(res.body.merchant.distinctReportsCount).toBe(2);
  });

  test('Auth middleware rejects missing token (401), expired token (401), wrong signing key (401), and wrong role (403)', async () => {
    const noToken = await request(app).get('/api/admin/dashboard');
    expect(noToken.status).toBe(401);

    const expiredToken = jwt.sign(
      { sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' },
      privateKey,
      { algorithm: 'RS256', expiresIn: '-10s' }
    );
    const expiredRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${expiredToken}`);
    expect(expiredRes.status).toBe(401);

    const { privateKey: roguePrivateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    });
    const wrongKeyToken = jwt.sign(
      { sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' },
      roguePrivateKey,
      { algorithm: 'RS256', expiresIn: '15m' }
    );
    const wrongKeyRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${wrongKeyToken}`);
    expect(wrongKeyRes.status).toBe(401);

    const merchantToken = signToken({ sub: 'm-1', email: 'm@forsa.dz', role: 'MERCHANT' });
    const wrongRoleRes = await request(app)
      .get('/api/admin/dashboard')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(wrongRoleRes.status).toBe(403);
  });

  test('Reviews validate rating 1-5 (400), prevent duplicate reservation (409), and recompute average on admin delete', async () => {
    const customerToken = signToken({ sub: 'cust-1', email: 'c1@forsa.dz', role: 'CUSTOMER' });
    const customer2Token = signToken({ sub: 'cust-2', email: 'c2@forsa.dz', role: 'CUSTOMER' });
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    store.eligibleReservations.set('res-1', {
      reservationId: 'res-1',
      customerId: 'cust-1',
      customerName: 'Karim Benali',
      shopId: 'shop-1',
      offerId: 'offer-1',
      status: 'PICKED_UP',
      pickedUp: true,
    });
    store.eligibleReservations.set('res-2', {
      reservationId: 'res-2',
      customerId: 'cust-2',
      customerName: 'Amira Said',
      shopId: 'shop-1',
      offerId: 'offer-1',
      status: 'PICKED_UP',
      pickedUp: true,
    });

    const badRating = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: 'shop-1', rating: 6, comment: 'Invalide' });
    expect(badRating.status).toBe(400);

    const r1 = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: 'shop-1', rating: 5, comment: 'Parfait' });
    expect(r1.status).toBe(201);

    // Duplicate review for same customer/reservation -> 409
    const dup = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerToken}`)
      .send({ shopId: 'shop-1', rating: 4 });
    expect(dup.status).toBe(409);

    const r2 = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customer2Token}`)
      .send({ shopId: 'shop-1', rating: 1, comment: 'Problème qualité' });
    expect(r2.status).toBe(201);
    expect(r2.body.summary.averageRating).toBe(3);

    // Delete the 1-star review -> average recomputed back to 5
    const del = await request(app)
      .delete(`/api/admin/reviews/${r2.body.review.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Modération' });
    expect(del.status).toBe(200);
    expect(del.body.summary.averageRating).toBe(5);
    expect(del.body.summary.totalReviews).toBe(1);
  });

  test('Reports ignore dismissed reports, reset after reactivation, and serialize concurrent 5th reports to 1 suspension', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    for (let i = 1; i <= 7; i++) {
      store.eligibleReservations.set(`res-${i}`, {
        reservationId: `res-${i}`,
        customerId: `cust-${i}`,
        shopId: 'shop-1',
        offerId: 'offer-1',
        status: 'PICKED_UP',
        pickedUp: true,
      });
    }

    // Ineligible reporter (no pickup) -> 403
    const ineligibleRes = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${signToken({ sub: 'cust-no-pickup', email: 'x@forsa.dz', role: 'CUSTOMER' })}`)
      .send({ shopId: 'shop-1', reason: 'SHOP_CLOSED', description: 'Boutique fermée lors de ma visite.' });
    expect(ineligibleRes.status).toBe(403);

    // 4 reports created, 1 dismissed -> only 3 OPEN remain
    for (let i = 1; i <= 4; i++) {
      await request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${signToken({ sub: `cust-${i}`, email: `c${i}@forsa.dz`, role: 'CUSTOMER' })}`)
        .send({ shopId: 'shop-1', reason: 'WRONG_QUANTITY', description: 'Quantité insuffisante constatée.' });
    }

    const dismissRes = await request(app)
      .post(`/api/admin/reports/${store.reports[0].id}/resolve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DISMISSED', resolutionNote: 'Signalement non fondé' });
    expect(dismissRes.status).toBe(200);

    // 5th distinct reporter arrives -> only 4 OPEN reports total -> NOT suspended
    const fourthOpen = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${signToken({ sub: 'cust-5', email: 'c5@forsa.dz', role: 'CUSTOMER' })}`)
      .send({ shopId: 'shop-1', reason: 'HYGIENE_ISSUE', description: 'Emballage endommagé à la remise.' });
    expect(fourthOpen.status).toBe(201);
    expect(fourthOpen.body.distinctReportsCount).toBe(4);
    expect(fourthOpen.body.merchantAutoSuspended).toBe(false);

    // Two concurrent 5th reports (cust-6 and cust-7) -> serialized, ONLY ONE merchant.suspended emitted
    const [res6, res7] = await Promise.all([
      request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${signToken({ sub: 'cust-6', email: 'c6@forsa.dz', role: 'CUSTOMER' })}`)
        .send({ shopId: 'shop-1', reason: 'EXPIRED_PRODUCT', description: 'Date dépassée sur produit emballé.' }),
      request(app)
        .post('/api/reports')
        .set('Authorization', `Bearer ${signToken({ sub: 'cust-7', email: 'c7@forsa.dz', role: 'CUSTOMER' })}`)
        .send({ shopId: 'shop-1', reason: 'SPOILED_FOOD', description: 'Produit impropre à la consommation.' }),
    ]);
    expect(res6.status).toBe(201);
    expect(res7.status).toBe(201);
    expect(publishedEvents.filter((e) => e.routingKey === 'merchant.suspended')).toHaveLength(1);

    // Reactivate -> archives OPEN reports -> new report restarts count at 1
    const reactRes = await request(app)
      .post('/api/admin/accounts/shop-1/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactRes.status).toBe(200);

    const postReact = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${signToken({ sub: 'cust-2', email: 'c2@forsa.dz', role: 'CUSTOMER' })}`)
      .send({ shopId: 'shop-1', reason: 'SHOP_CLOSED', description: 'Nouveau signalement après réactivation.' });
    expect(postReact.status).toBe(201);
    expect(postReact.body.distinctReportsCount).toBe(1);
    expect(postReact.body.merchantAutoSuspended).toBe(false);
  });

  test('Upload middleware rejects invalid types, magic-byte spoofing, oversize, and leaves zero orphan files on failure', async () => {
    const beforeFiles = new Set(fs.readdirSync(config.uploadDir));
    const customerToken = signToken({ sub: 'cust-up', email: 'up@forsa.dz', role: 'CUSTOMER' });
    const validPngBuffer = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);

    // Wrong file extension / mimetype -> 400
    const badType = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${customerToken}`)
      .field('shopId', 'shop-1')
      .field('reason', 'OTHER')
      .field('description', 'Description suffisamment longue pour valider.')
      .attach('photo', Buffer.from('not-an-image'), {
        filename: 'payload.txt',
        contentType: 'text/plain',
      });
    expect(badType.status).toBe(400);

    // Valid PNG for INELIGIBLE user -> 403 and NO orphan file saved
    const ineligibleUpload = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${customerToken}`)
      .field('shopId', 'shop-1')
      .field('reason', 'OTHER')
      .field('description', 'Description suffisamment longue pour valider.')
      .attach('photo', validPngBuffer, {
        filename: 'evidence.png',
        contentType: 'image/png',
      });
    expect(ineligibleUpload.status).toBe(403);

    // Make eligible, then upload spoofed .png with invalid magic bytes -> 400
    store.eligibleReservations.set('res-up', {
      reservationId: 'res-up',
      customerId: 'cust-up',
      shopId: 'shop-1',
      offerId: 'offer-1',
      status: 'PICKED_UP',
      pickedUp: true,
    });
    const spoofedMagic = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${customerToken}`)
      .field('shopId', 'shop-1')
      .field('reason', 'OTHER')
      .field('description', 'Description suffisamment longue pour valider.')
      .attach('photo', Buffer.from('MZ-fake-executable-bytes'), {
        filename: 'malware.png',
        contentType: 'image/png',
      });
    expect(spoofedMagic.status).toBe(400);

    // Oversize file (>5MB) -> must return 413 FILE_TOO_LARGE (never 500)
    const oversize = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${customerToken}`)
      .field('shopId', 'shop-1')
      .field('reason', 'OTHER')
      .field('description', 'Description suffisamment longue pour valider.')
      .attach('photo', Buffer.alloc(5 * 1024 * 1024 + 64, 0xff), {
        filename: 'huge.png',
        contentType: 'image/png',
      });
    expect(oversize.status).toBe(413);
    expect(oversize.status).not.toBe(500);
    expect(oversize.body.error.code).toBe('FILE_TOO_LARGE');

    // Verify ZERO orphan files were left behind in uploadDir
    const afterFiles = fs.readdirSync(config.uploadDir);
    const createdOrphans = afterFiles.filter((f) => !beforeFiles.has(f));
    expect(createdOrphans).toHaveLength(0);
  });

  test('Merchant rejection returns 200 with merchant.rejected payload and enforces 409 on invalid states', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    // Happy path: reject PENDING merchant -> 200 + merchant.rejected payload
    const rejectRes = await request(app)
      .post('/api/admin/merchants/shop-1/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Registre du commerce expiré' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.merchant.status).toBe('REJECTED');
    expect(rejectRes.body.merchant.rejectionReason).toBe('Registre du commerce expiré');

    const rejectedEvt = publishedEvents.find((e) => e.routingKey === 'merchant.rejected');
    expect(rejectedEvt).toBeDefined();
    expect(rejectedEvt?.payload).toEqual({
      shopId: 'shop-1',
      userId: 'merchant-1',
      merchantId: 'merchant-1',
      adminId: 'admin-1',
      reason: 'Registre du commerce expiré',
      decidedAt: expect.any(String),
    });
    expect(Number.isNaN(Date.parse(rejectedEvt?.payload.decidedAt))).toBe(false);

    // Rejecting an already REJECTED merchant -> 409
    const rejectAgain = await request(app)
      .post('/api/admin/merchants/shop-1/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Nouveau motif invalide' });
    expect(rejectAgain.status).toBe(409);

    // Rejecting an APPROVED merchant -> 409
    store.verificationRequests.set('shop-approved', {
      id: 'vr-app',
      shopId: 'shop-approved',
      userId: 'merchant-app',
      shopName: 'Shop Approuvé',
      status: 'APPROVED',
      suspendedAt: null,
      documents: [],
    });
    const rejectApproved = await request(app)
      .post('/api/admin/merchants/shop-approved/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Tentative rejet après approbation' });
    expect(rejectApproved.status).toBe(409);

    // Rejecting a SUSPENDED merchant -> 409
    store.verificationRequests.set('shop-susp', {
      id: 'vr-susp',
      shopId: 'shop-susp',
      userId: 'merchant-susp',
      shopName: 'Shop Suspendu',
      status: 'PENDING',
      suspendedAt: new Date(),
      suspensionReason: 'THRESHOLD_EXCEEDED_5_REPORTS',
      documents: [],
    });
    const rejectSuspended = await request(app)
      .post('/api/admin/merchants/shop-susp/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Tentative rejet pendant suspension' });
    expect(rejectSuspended.status).toBe(409);
    expect(publishedEvents.filter((e) => e.routingKey === 'merchant.rejected')).toHaveLength(1);
  });

  test('Merchant approve/reject writes its audit log in the same transaction and publishes only after commit', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const { prisma } = require('../../src/config/prisma');

    store.verificationRequests.set('shop-2', {
      id: 'vr-2',
      shopId: 'shop-2',
      userId: 'merchant-2',
      shopName: 'Épicerie Rejet',
      status: 'PENDING',
      documents: [],
    });

    // Capture the published events at the moment the audit row is written:
    // nothing may be published before the transaction commits.
    let eventsDuringLogCreate: string[] | null = null;
    prisma.moderationLog.create.mockImplementationOnce(async ({ data }: any) => {
      eventsDuringLogCreate = publishedEvents.map((e) => e.routingKey);
      const record = {
        id: `log-${store.moderationLogs.length + 1}`,
        ...data,
        createdAt: new Date(),
      };
      store.moderationLogs.push(record);
      return record;
    });

    const approved = await request(app)
      .post('/api/admin/merchants/shop-1/approve')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approved.status).toBe(200);
    expect(eventsDuringLogCreate).toEqual([]);
    expect(store.moderationLogs).toHaveLength(1);
    expect(store.moderationLogs[0]).toMatchObject({
      actorId: 'admin-1',
      actorRole: 'ADMIN',
      action: 'MERCHANT_APPROVED',
      targetType: 'SHOP',
      targetId: 'shop-1',
    });
    expect(
      publishedEvents.filter((e) => e.routingKey === 'merchant.approved')
    ).toHaveLength(1);

    // Idempotency/conflict behavior unchanged: second approve is rejected, no extra log or event
    const approveAgain = await request(app)
      .post('/api/admin/merchants/shop-1/approve')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approveAgain.status).toBe(409);
    expect(store.moderationLogs).toHaveLength(1);
    expect(
      publishedEvents.filter((e) => e.routingKey === 'merchant.approved')
    ).toHaveLength(1);

    // Rejection path logs the reason atomically as well
    const rejected = await request(app)
      .post('/api/admin/merchants/shop-2/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Registre du commerce expiré' });
    expect(rejected.status).toBe(200);
    const rejectLog = store.moderationLogs.find((l) => l.action === 'MERCHANT_REJECTED');
    expect(rejectLog).toMatchObject({
      actorId: 'admin-1',
      actorRole: 'ADMIN',
      targetType: 'SHOP',
      targetId: 'shop-2',
      reason: 'Registre du commerce expiré',
    });
    expect(
      publishedEvents.filter((e) => e.routingKey === 'merchant.rejected')
    ).toHaveLength(1);
  });

  test('Audit-log insertion failure rolls back merchant and report mutations without publishing events', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const { prisma } = require('../../src/config/prisma');

    // Merchant approval: log insert fails -> verification request stays PENDING
    prisma.moderationLog.create.mockImplementationOnce(async () => {
      throw new Error('Simulated audit log failure');
    });
    const failedApprove = await request(app)
      .post('/api/admin/merchants/shop-1/approve')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(failedApprove.status).toBe(500);
    expect(store.verificationRequests.get('shop-1').status).toBe('PENDING');
    expect(store.moderationLogs).toHaveLength(0);
    expect(publishedEvents.some((e) => e.routingKey === 'merchant.approved')).toBe(false);

    // Report resolution: log insert fails -> report stays OPEN
    store.reports.push({
      id: 'rep-atomic',
      shopId: 'shop-1',
      reporterId: 'cust-1',
      reason: 'EXPIRED_PRODUCT',
      description: 'Signalement ouvert à résoudre',
      status: 'OPEN',
      createdAt: new Date(),
    });
    prisma.moderationLog.create.mockImplementationOnce(async () => {
      throw new Error('Simulated audit log failure');
    });
    const failedResolve = await request(app)
      .post('/api/admin/reports/rep-atomic/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED', resolutionNote: 'Traitement prévu' });
    expect(failedResolve.status).toBe(500);
    expect(store.reports.find((r) => r.id === 'rep-atomic').status).toBe('OPEN');
    expect(store.moderationLogs).toHaveLength(0);
  });

  test('OCR decision and review deletion are atomic with their audit log', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const { prisma } = require('../../src/config/prisma');

    // OCR approval writes the audit entry and publishes after commit
    const ocrApprove = await request(app)
      .post('/api/admin/date-checks/dc-99/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVE', note: 'Date lisible manuellement' });
    expect(ocrApprove.status).toBe(200);
    const ocrLog = store.moderationLogs.find((l) => l.action === 'OCR_APPROVED');
    expect(ocrLog).toMatchObject({
      actorId: 'admin-1',
      actorRole: 'ADMIN',
      action: 'OCR_APPROVED',
      targetType: 'DATE_CHECK',
      targetId: 'offer-99',
      reason: 'Date lisible manuellement',
    });

    // OCR rollback: log insertion fails -> DateCheck remains MANUAL_REVIEW, no event
    store.dateChecks.set('offer-rej', {
      id: 'dc-rej',
      offerId: 'offer-rej',
      shopId: 'shop-1',
      typedDate: '2027-12-20',
      confidence: 0.5,
      result: 'UNCERTAIN',
      status: 'MANUAL_REVIEW',
    });
    prisma.moderationLog.create.mockImplementationOnce(async () => {
      throw new Error('Simulated audit log failure');
    });
    const failedOcr = await request(app)
      .post('/api/admin/date-checks/offer-rej/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'REJECT', note: 'Date illisible' });
    expect(failedOcr.status).toBe(500);
    expect(store.dateChecks.get('offer-rej').status).toBe('MANUAL_REVIEW');
    expect(
      publishedEvents.some((e) => e.routingKey === 'offer.date_verified.rejected')
    ).toBe(false);

    // Review deletion recomputes the rating and logs atomically
    store.reviews.push(
      { id: 'rev-a', shopId: 'shop-1', customerId: 'cust-1', rating: 5, createdAt: new Date() },
      { id: 'rev-b', shopId: 'shop-1', customerId: 'cust-2', rating: 1, createdAt: new Date() }
    );
    const del = await request(app)
      .delete('/api/admin/reviews/rev-b')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Contenu inapproprié' });
    expect(del.status).toBe(200);
    expect(del.body.summary).toEqual({ shopId: 'shop-1', averageRating: 5, totalReviews: 1 });
    expect(store.shopRatings.get('shop-1')).toMatchObject({ averageRating: 5, totalReviews: 1 });
    expect(store.moderationLogs.find((l) => l.action === 'REVIEW_REMOVED')).toMatchObject({
      targetType: 'REVIEW',
      targetId: 'rev-b',
      reason: 'Contenu inapproprié',
    });
    expect(
      publishedEvents.find((e) => e.routingKey === 'shop.rating_updated')?.payload
    ).toEqual({ shopId: 'shop-1', averageRating: 5, totalReviews: 1 });

    // Review deletion rollback: log insert fails -> review and rating summary stay intact
    prisma.moderationLog.create.mockImplementationOnce(async () => {
      throw new Error('Simulated audit log failure');
    });
    const failedDelete = await request(app)
      .delete('/api/admin/reviews/rev-a')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Tentative' });
    expect(failedDelete.status).toBe(500);
    expect(store.reviews.some((r) => r.id === 'rev-a')).toBe(true);
    expect(store.shopRatings.get('shop-1')).toMatchObject({ averageRating: 5, totalReviews: 1 });
    expect(
      publishedEvents.filter((e) => e.routingKey === 'shop.rating_updated')
    ).toHaveLength(1);

    // Unknown review stays a 404 with no audit side effect
    const missing = await request(app)
      .delete('/api/admin/reviews/does-not-exist')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(missing.status).toBe(404);
  });

  test('Report resolve/dismiss logs the matching action and preserves 409 re-resolution', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    store.reports.push(
      { id: 'rep-res', shopId: 'shop-1', reporterId: 'cust-1', status: 'OPEN', createdAt: new Date() },
      { id: 'rep-dis', shopId: 'shop-1', reporterId: 'cust-2', status: 'OPEN', createdAt: new Date() }
    );

    const resolved = await request(app)
      .post('/api/admin/reports/rep-res/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED', resolutionNote: 'Traitement effectué' });
    expect(resolved.status).toBe(200);
    expect(store.moderationLogs.find((l) => l.action === 'REPORT_RESOLVED')).toMatchObject({
      targetType: 'REPORT',
      targetId: 'rep-res',
      reason: 'Traitement effectué',
    });

    // Re-resolving an already-treated report keeps returning 409 and adds no log
    const again = await request(app)
      .post('/api/admin/reports/rep-res/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED' });
    expect(again.status).toBe(409);
    expect(store.moderationLogs).toHaveLength(1);

    const dismissed = await request(app)
      .post('/api/admin/reports/rep-dis/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'DISMISSED', resolutionNote: 'Signalement non fondé' });
    expect(dismissed.status).toBe(200);
    expect(store.moderationLogs.find((l) => l.action === 'REPORT_DISMISSED')).toMatchObject({
      targetType: 'REPORT',
      targetId: 'rep-dis',
    });
  });

  test('Event-producing moderation actions commit before publishing and write only through the tx client', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });

    const txWrites = () =>
      dbCalls.filter(
        (c) =>
          c.insideTransaction &&
          ['create', 'update', 'delete', 'upsert', 'updateMany'].includes(c.op)
      );

    const expectTxOnlyWrites = () => {
      expect(txWrites().length).toBeGreaterThan(0);
      expect(txWrites().every((c) => c.client === 'tx')).toBe(true);
      // No client at all may touch the global client while a transaction is active
      expect(dbCalls.filter((c) => c.insideTransaction && c.client === 'global')).toEqual([]);
      dbCalls.length = 0;
    };

    const expectPublishedAfterCommit = (routingKey: string, commitsBefore: number) => {
      expect(totalCommits).toBe(commitsBefore + 1);
      const events = publishedEvents.filter((e) => e.routingKey === routingKey);
      expect(events).toHaveLength(1);
      // Recorded at publish time: equals the post-commit sequence (i.e. strictly after commit)
      expect(events[0].commitSequenceAtPublish).toBe(totalCommits);
    };

    // 1. Merchant approval
    let commitsBefore = totalCommits;
    const approved = await request(app)
      .post('/api/admin/merchants/shop-1/approve')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(approved.status).toBe(200);
    expectPublishedAfterCommit('merchant.approved', commitsBefore);
    expectTxOnlyWrites();

    // 2. Merchant rejection
    store.verificationRequests.set('shop-2', {
      id: 'vr-2',
      shopId: 'shop-2',
      userId: 'merchant-2',
      shopName: 'Épicerie Rejet',
      status: 'PENDING',
      documents: [],
    });
    commitsBefore = totalCommits;
    const rejected = await request(app)
      .post('/api/admin/merchants/shop-2/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Registre du commerce expiré' });
    expect(rejected.status).toBe(200);
    expectPublishedAfterCommit('merchant.rejected', commitsBefore);
    expectTxOnlyWrites();

    // 2b. Report resolution (by design publishes no event)
    store.reports.push({
      id: 'rep-no-event',
      shopId: 'shop-1',
      reporterId: 'cust-1',
      reason: 'EXPIRED_PRODUCT',
      description: 'Signalement ouvert',
      status: 'OPEN',
      createdAt: new Date(),
    });
    commitsBefore = totalCommits;
    const eventsBefore = publishedEvents.length;
    const resolved = await request(app)
      .post('/api/admin/reports/rep-no-event/resolve')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RESOLVED', resolutionNote: 'Traitement effectué' });
    expect(resolved.status).toBe(200);
    expect(totalCommits).toBe(commitsBefore + 1);
    expect(publishedEvents).toHaveLength(eventsBefore);
    expectTxOnlyWrites();

    // 3. Review deletion
    store.reviews.push({
      id: 'rev-commit',
      shopId: 'shop-1',
      customerId: 'cust-1',
      rating: 4,
      createdAt: new Date(),
    });
    commitsBefore = totalCommits;
    const deleted = await request(app)
      .delete('/api/admin/reviews/rev-commit')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Contenu inapproprié' });
    expect(deleted.status).toBe(200);
    expectPublishedAfterCommit('shop.rating_updated', commitsBefore);
    expectTxOnlyWrites();

    // 4. OCR approval
    commitsBefore = totalCommits;
    const ocrApproved = await request(app)
      .post('/api/admin/date-checks/dc-99/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'APPROVE', note: 'Date lisible manuellement' });
    expect(ocrApproved.status).toBe(200);
    expectPublishedAfterCommit('offer.date_verified', commitsBefore);
    expectTxOnlyWrites();

    // 5. OCR rejection
    store.dateChecks.set('offer-rej-commit', {
      id: 'dc-rej-commit',
      offerId: 'offer-rej-commit',
      shopId: 'shop-1',
      typedDate: '2027-12-20',
      confidence: 0.5,
      result: 'UNCERTAIN',
      status: 'MANUAL_REVIEW',
    });
    commitsBefore = totalCommits;
    const ocrRejected = await request(app)
      .post('/api/admin/date-checks/offer-rej-commit/decide')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'REJECT', note: 'Date illisible' });
    expect(ocrRejected.status).toBe(200);
    expectPublishedAfterCommit('offer.date_verified.rejected', commitsBefore);
    expectTxOnlyWrites();
  });

  test('Audit-log failure during merchant rejection rolls back and publishes nothing', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const { prisma } = require('../../src/config/prisma');

    store.verificationRequests.set('shop-rej-rollback', {
      id: 'vr-rej-rollback',
      shopId: 'shop-rej-rollback',
      userId: 'merchant-rej-rollback',
      shopName: 'Boutique Rejet Rollback',
      status: 'PENDING',
      documents: [],
    });

    prisma.moderationLog.create.mockImplementationOnce(async () => {
      throw new Error('Simulated audit log failure');
    });

    const failedReject = await request(app)
      .post('/api/admin/merchants/shop-rej-rollback/reject')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Registre du commerce expiré' });

    expect(failedReject.status).toBe(500);
    const merchant = store.verificationRequests.get('shop-rej-rollback');
    expect(merchant.status).toBe('PENDING');
    expect(merchant.rejectionReason).toBeUndefined();
    expect(store.moderationLogs).toHaveLength(0);
    expect(publishedEvents.some((e) => e.routingKey === 'merchant.rejected')).toBe(false);
  });

  test('reactivateAccount rolls back all 5 DB operations if transaction fails mid-way and preserves rejectionReason', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const { prisma } = require('../../src/config/prisma');

    const suspendedAt = new Date('2026-12-01T10:00:00.000Z');
    store.verificationRequests.set('shop-tx', {
      id: 'vr-tx',
      shopId: 'shop-tx',
      userId: 'merchant-tx',
      shopName: 'Boutique Atomique',
      status: 'APPROVED',
      rejectionReason: 'Ancien motif conservé',
      suspendedAt,
      suspensionReason: 'THRESHOLD_EXCEEDED_5_REPORTS',
      documents: [],
    });
    store.reports.push({
      id: 'rep-tx-1',
      shopId: 'shop-tx',
      reporterId: 'cust-1',
      reason: 'EXPIRED_PRODUCT',
      description: 'Signalement ouvert',
      status: 'OPEN',
      createdAt: new Date(),
    });
    store.sanctions.push({
      id: 'sanc-tx-1',
      targetType: 'SHOP',
      targetId: 'shop-tx',
      userId: 'merchant-tx',
      type: 'MERCHANT_SUSPENSION',
      reason: 'THRESHOLD_EXCEEDED_5_REPORTS',
      active: true,
      createdAt: new Date(),
    });

    // Simulate failure at step 4 (sanction.create) after steps 1-3 executed
    prisma.sanction.create.mockImplementationOnce(async () => {
      throw new Error('Simulated DB crash on sanction.create');
    });

    const failedReactivate = await request(app)
      .post('/api/admin/accounts/shop-tx/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(failedReactivate.status).toBe(500);

    // All prior steps (1-3) MUST have rolled back cleanly
    expect(store.verificationRequests.get('shop-tx').suspendedAt).toEqual(suspendedAt);
    expect(store.verificationRequests.get('shop-tx').rejectionReason).toBe('Ancien motif conservé');
    expect(store.reports.find((r) => r.id === 'rep-tx-1').status).toBe('OPEN');
    expect(store.sanctions.find((s) => s.id === 'sanc-tx-1').active).toBe(true);
    expect(store.moderationLogs).toHaveLength(0);
    expect(publishedEvents.some((e) => e.routingKey === 'merchant.reactivated')).toBe(false);

    // Now retry without DB failure -> succeeds atomically and preserves rejectionReason
    const okReactivate = await request(app)
      .post('/api/admin/accounts/shop-tx/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(okReactivate.status).toBe(200);
    expect(store.verificationRequests.get('shop-tx').suspendedAt).toBeNull();
    expect(store.verificationRequests.get('shop-tx').rejectionReason).toBe('Ancien motif conservé');
    expect(store.reports.find((r) => r.id === 'rep-tx-1').status).toBe('ARCHIVED');
    expect(store.sanctions.find((s) => s.id === 'sanc-tx-1').active).toBe(false);
    expect(publishedEvents.some((e) => e.routingKey === 'merchant.reactivated')).toBe(true);
  });

  test('GET /api/reviews/merchant/mine allows approved merchants and rejects PENDING, REJECTED, SUSPENDED, missing dossier, and non-merchants', async () => {
    const merchantToken = signToken({
      sub: 'merchant-1',
      email: 'm1@forsa.dz',
      role: 'MERCHANT',
      shopId: 'shop-1',
    });
    const merchantNoShopClaimToken = signToken({
      sub: 'merchant-1',
      email: 'm1@forsa.dz',
      role: 'MERCHANT',
    });
    const customerToken = signToken({
      sub: 'cust-1',
      email: 'c1@forsa.dz',
      role: 'CUSTOMER',
    });

    store.reviews.push({
      id: 'rev-approval-1',
      reservationId: 'res-approval-1',
      customerId: 'cust-1',
      customerName: 'Samira Haddad',
      shopId: 'shop-1',
      rating: 5,
      comment: 'Excellent service',
      createdAt: new Date(),
    });
    store.shopRatings.set('shop-1', {
      shopId: 'shop-1',
      averageRating: 5,
      totalReviews: 1,
    });

    // 1. PENDING shop (default from beforeEach) -> 403
    const pendingRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(pendingRes.status).toBe(403);
    expect(pendingRes.body.error.code).toBe('FORBIDDEN');

    // 2. REJECTED shop -> 403
    store.verificationRequests.set('shop-1', {
      ...store.verificationRequests.get('shop-1'),
      status: 'REJECTED',
      suspendedAt: null,
    });
    const rejectedRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(rejectedRes.status).toBe(403);
    expect(rejectedRes.body.error.code).toBe('FORBIDDEN');

    // 3. SUSPENDED shop (status === 'SUSPENDED') -> 403
    store.verificationRequests.set('shop-1', {
      ...store.verificationRequests.get('shop-1'),
      status: 'SUSPENDED',
      suspendedAt: new Date(),
    });
    const suspendedStatusRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(suspendedStatusRes.status).toBe(403);
    expect(suspendedStatusRes.body.error.code).toBe('FORBIDDEN');

    // 4. Suspended via suspendedAt even while status remains APPROVED -> 403
    store.verificationRequests.set('shop-1', {
      ...store.verificationRequests.get('shop-1'),
      status: 'APPROVED',
      suspendedAt: new Date(),
    });
    const suspendedAtRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(suspendedAtRes.status).toBe(403);
    expect(suspendedAtRes.body.error.code).toBe('FORBIDDEN');

    // 5. APPROVED and active shop -> 200 (with or without shopId claim in JWT)
    store.verificationRequests.set('shop-1', {
      ...store.verificationRequests.get('shop-1'),
      status: 'APPROVED',
      suspendedAt: null,
    });
    const approvedRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(approvedRes.status).toBe(200);
    expect(approvedRes.body.shopId).toBe('shop-1');
    expect(approvedRes.body.reviews).toHaveLength(1);
    expect(approvedRes.body.summary).toEqual({
      shopId: 'shop-1',
      averageRating: 5,
      totalReviews: 1,
    });

    const approvedViaLookupRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantNoShopClaimToken}`);
    expect(approvedViaLookupRes.status).toBe(200);
    expect(approvedViaLookupRes.body.shopId).toBe('shop-1');

    // 6. Merchant with shopId in JWT that has no dossier in MS4 -> 403
    const unknownDossierToken = signToken({
      sub: 'merchant-unknown',
      email: 'u@forsa.dz',
      role: 'MERCHANT',
      shopId: 'shop-missing',
    });
    const missingDossierRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${unknownDossierToken}`);
    expect(missingDossierRes.status).toBe(403);
    expect(missingDossierRes.body.error.code).toBe('FORBIDDEN');

    // 7. Non-merchant (CUSTOMER) -> 403
    const customerRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${customerToken}`);
    expect(customerRes.status).toBe(403);
    expect(customerRes.body.error.code).toBe('FORBIDDEN');
  });

  test('Cancelled, expired, and refused reservations deny review/report eligibility while PICKED_UP grants it', async () => {
    const customerDeniedToken = signToken({
      sub: 'cust-denied',
      email: 'denied@forsa.dz',
      role: 'CUSTOMER',
    });
    const customerPickedToken = signToken({
      sub: 'cust-picked',
      email: 'picked@forsa.dz',
      role: 'CUSTOMER',
    });

    const nonPickupCases = [
      { id: 'res-int-cancel', type: 'reservation.cancelled', expectedStatus: 'CANCELLED' },
      { id: 'res-int-expire', type: 'reservation.expired', expectedStatus: 'EXPIRED' },
      { id: 'res-int-refuse', type: 'reservation.refused', expectedStatus: 'REFUSED' },
    ];

    for (const tc of nonPickupCases) {
      await handleReservationEvent({
        eventId: `evt-int-created-${tc.id}`,
        type: 'reservation.created',
        occurredAt: new Date().toISOString(),
        data: {
          reservationId: tc.id,
          customerId: 'cust-denied',
          customerEmail: 'denied@forsa.dz',
          customerName: 'Nabil Ouali',
          shopId: 'shop-1',
          offerId: 'offer-1',
        },
        payload: {
          reservationId: tc.id,
          customerId: 'cust-denied',
          customerEmail: 'denied@forsa.dz',
          customerName: 'Nabil Ouali',
          shopId: 'shop-1',
          offerId: 'offer-1',
        },
      });

      await handleReservationEvent({
        eventId: `evt-int-term-${tc.id}`,
        type: tc.type,
        occurredAt: new Date().toISOString(),
        data: {
          reservationId: tc.id,
          customerId: 'cust-denied',
          shopId: 'shop-1',
          offerId: 'offer-1',
          reason: tc.expectedStatus,
        },
        payload: {
          reservationId: tc.id,
          customerId: 'cust-denied',
          shopId: 'shop-1',
          offerId: 'offer-1',
          reason: tc.expectedStatus,
        },
      });

      expect(store.eligibleReservations.get(tc.id).status).toBe(tc.expectedStatus);
      expect(store.eligibleReservations.get(tc.id).pickedUp).toBe(false);
    }

    // Even if a stale row had pickedUp=true without status=PICKED_UP, eligibility must be denied
    store.eligibleReservations.set('res-stale-flag', {
      reservationId: 'res-stale-flag',
      customerId: 'cust-denied',
      shopId: 'shop-1',
      offerId: 'offer-1',
      status: 'CANCELLED',
      pickedUp: true,
    });

    const eligDenied = await request(app)
      .get('/api/reviews/eligibility?shopId=shop-1')
      .set('Authorization', `Bearer ${customerDeniedToken}`);
    expect(eligDenied.status).toBe(200);
    expect(eligDenied.body).toMatchObject({
      shopId: 'shop-1',
      hasPickedUp: false,
      canReview: false,
      canReport: false,
      eligibleReservationIds: [],
    });

    const reviewDenied = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerDeniedToken}`)
      .send({ shopId: 'shop-1', rating: 5, comment: 'Non autorisé' });
    expect(reviewDenied.status).toBe(403);
    expect(reviewDenied.body.error.code).toBe('FORBIDDEN');

    const reportDenied = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${customerDeniedToken}`)
      .send({
        shopId: 'shop-1',
        reason: 'SHOP_CLOSED',
        description: 'Signalement interdit sans retrait.',
      });
    expect(reportDenied.status).toBe(403);
    expect(reportDenied.body.error.code).toBe('FORBIDDEN');

    // Only PICKED_UP grants eligibility for reviews and reports
    await handleReservationEvent({
      eventId: 'evt-int-created-picked',
      type: 'reservation.created',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'res-int-picked',
        customerId: 'cust-picked',
        customerEmail: 'picked@forsa.dz',
        customerName: 'Yasmine Boudiaf',
        shopId: 'shop-1',
        offerId: 'offer-1',
      },
      payload: {
        reservationId: 'res-int-picked',
        customerId: 'cust-picked',
        customerEmail: 'picked@forsa.dz',
        customerName: 'Yasmine Boudiaf',
        shopId: 'shop-1',
        offerId: 'offer-1',
      },
    });
    await handleReservationEvent({
      eventId: 'evt-int-picked',
      type: 'reservation.picked_up',
      occurredAt: new Date().toISOString(),
      data: {
        reservationId: 'res-int-picked',
        customerId: 'cust-picked',
        shopId: 'shop-1',
        offerId: 'offer-1',
        completedAt: new Date().toISOString(),
      },
      payload: {
        reservationId: 'res-int-picked',
        customerId: 'cust-picked',
        shopId: 'shop-1',
        offerId: 'offer-1',
        completedAt: new Date().toISOString(),
      },
    });

    const eligAllowed = await request(app)
      .get('/api/reviews/eligibility?shopId=shop-1')
      .set('Authorization', `Bearer ${customerPickedToken}`);
    expect(eligAllowed.status).toBe(200);
    expect(eligAllowed.body).toMatchObject({
      hasPickedUp: true,
      canReview: true,
      canReport: true,
      eligibleReservationIds: ['res-int-picked'],
    });

    const reviewAllowed = await request(app)
      .post('/api/reviews')
      .set('Authorization', `Bearer ${customerPickedToken}`)
      .send({ shopId: 'shop-1', rating: 5, comment: 'Retrait validé' });
    expect(reviewAllowed.status).toBe(201);

    const reportAllowed = await request(app)
      .post('/api/reports')
      .set('Authorization', `Bearer ${customerPickedToken}`)
      .send({
        shopId: 'shop-1',
        reason: 'WRONG_QUANTITY',
        description: 'Quantité inférieure au panier commandé.',
      });
    expect(reportAllowed.status).toBe(201);
  });

  test('Account suspension followed by merchant registration can be lifted without promoting shop', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const userId = 'user-becomes-merchant';
    const shopId = 'shop-registered-later';

    // 1. Suspend user account before they own any shop
    const suspRes = await request(app)
      .post(`/api/admin/accounts/${userId}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Abus compte client avant inscription' });
    expect(suspRes.status).toBe(200);
    expect(suspRes.body.alreadySuspended).toBe(false);

    const accSanction = store.sanctions.find(
      (s) => s.targetId === userId && s.targetType === 'ACCOUNT'
    );
    expect(accSanction).toBeDefined();
    expect(accSanction.active).toBe(true);
    expect(accSanction.type).toBe('ACCOUNT_SUSPENSION');

    // Duplicate account suspension is idempotent
    const dupSuspRes = await request(app)
      .post(`/api/admin/accounts/${userId}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ reason: 'Doublon ignoré' });
    expect(dupSuspRes.status).toBe(200);
    expect(dupSuspRes.body.alreadySuspended).toBe(true);
    expect(publishedEvents.filter((e) => e.routingKey === 'user.suspended')).toHaveLength(1);

    // 2. User registers a shop (VerificationRequest created in PENDING status)
    await handleMerchantEvent({
      eventId: 'evt-reg-after-susp',
      type: 'merchant.submitted',
      occurredAt: new Date().toISOString(),
      data: { userId, shopId, shopName: 'Nouvelle Boutique' },
      payload: { userId, shopId, shopName: 'Nouvelle Boutique' },
    });

    const shopBefore = store.verificationRequests.get(shopId);
    expect(shopBefore.status).toBe('PENDING');
    expect(shopBefore.suspendedAt ?? null).toBeNull();

    // 3. Reactivate account by userId -> lifts ACCOUNT_SUSPENSION cleanly, never touches shop
    const reactRes = await request(app)
      .post(`/api/admin/accounts/${userId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactRes.status).toBe(200);
    expect(reactRes.body).toEqual({ message: 'Compte réactivé.', targetId: userId });

    expect(accSanction.active).toBe(false);
    expect(accSanction.liftedBy).toBe('admin-1');
    expect(store.verificationRequests.get(shopId).status).toBe('PENDING');
    expect(store.verificationRequests.get(shopId).suspendedAt ?? null).toBeNull();
    expect(
      store.moderationLogs.some(
        (l) => l.action === 'ACCOUNT_REACTIVATED' && l.targetType === 'ACCOUNT' && l.targetId === userId
      )
    ).toBe(true);
    expect(
      publishedEvents.some(
        (e) => e.routingKey === 'user.reactivated' && e.payload.userId === userId
      )
    ).toBe(true);
    expect(publishedEvents.some((e) => e.routingKey === 'merchant.reactivated')).toBe(false);

    // Repeat account reactivation returns 409 Conflict
    const reactAgain = await request(app)
      .post(`/api/admin/accounts/${userId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(reactAgain.status).toBe(409);
  });

  test('Account reactivation never unsuspends a suspended shop, lifts SHOP sanctions, or archives shop reports', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const merchantUserId = 'merchant-both-1';
    const shopId = 'shop-both-1';
    const shopSuspendedAt = new Date('2026-12-02T10:00:00.000Z');

    // Suspended PENDING shop with active SHOP sanction and OPEN report
    store.verificationRequests.set(shopId, {
      id: 'vr-both-1',
      shopId,
      userId: merchantUserId,
      shopName: 'Boutique Suspendue',
      status: 'PENDING',
      suspendedAt: shopSuspendedAt,
      suspensionReason: 'THRESHOLD_EXCEEDED_5_REPORTS',
      documents: [],
    });
    store.sanctions.push(
      {
        id: 'sanc-shop-both',
        targetType: 'SHOP',
        targetId: shopId,
        userId: merchantUserId,
        type: 'MERCHANT_SUSPENSION',
        reason: 'THRESHOLD_EXCEEDED_5_REPORTS',
        active: true,
        createdAt: new Date(),
      },
      {
        id: 'sanc-acc-both',
        targetType: 'ACCOUNT',
        targetId: merchantUserId,
        userId: merchantUserId,
        type: 'ACCOUNT_SUSPENSION',
        reason: 'ADMIN_MANUAL_SUSPENSION',
        active: true,
        createdAt: new Date(),
      }
    );
    store.reports.push({
      id: 'rep-both-1',
      shopId,
      reporterId: 'cust-1',
      reason: 'EXPIRED_PRODUCT',
      description: 'Signalement actif sur la boutique suspendue.',
      status: 'OPEN',
      createdAt: new Date(),
    });

    // Reactivate user account by userId
    const accountReactRes = await request(app)
      .post(`/api/admin/accounts/${merchantUserId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(accountReactRes.status).toBe(200);

    // Only ACCOUNT sanction is lifted
    expect(store.sanctions.find((s) => s.id === 'sanc-acc-both').active).toBe(false);
    // SHOP sanction, suspendedAt, PENDING status, and OPEN report MUST remain untouched
    expect(store.sanctions.find((s) => s.id === 'sanc-shop-both').active).toBe(true);
    expect(store.verificationRequests.get(shopId).suspendedAt).toEqual(shopSuspendedAt);
    expect(store.verificationRequests.get(shopId).status).toBe('PENDING');
    expect(store.reports.find((r) => r.id === 'rep-both-1').status).toBe('OPEN');
    expect(publishedEvents.some((e) => e.routingKey === 'merchant.reactivated')).toBe(false);

    // Merchant still cannot access /api/reviews/merchant/mine
    const merchantToken = signToken({
      sub: merchantUserId,
      email: 'mboth@forsa.dz',
      role: 'MERCHANT',
      shopId,
    });
    const reviewsRes = await request(app)
      .get('/api/reviews/merchant/mine')
      .set('Authorization', `Bearer ${merchantToken}`);
    expect(reviewsRes.status).toBe(403);

    // Even with a colliding ID equal to shopId, explicit targetType=ACCOUNT must NOT lift SHOP sanction or unsuspend shop
    store.sanctions.push({
      id: 'sanc-acc-colliding',
      targetType: 'ACCOUNT',
      targetId: shopId,
      userId: shopId,
      type: 'ACCOUNT_SUSPENSION',
      reason: 'COLLISION_TEST',
      active: true,
      createdAt: new Date(),
    });
    const explicitAccountReactRes = await request(app)
      .post(`/api/admin/accounts/${shopId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetType: 'ACCOUNT' });
    expect(explicitAccountReactRes.status).toBe(200);
    expect(store.sanctions.find((s) => s.id === 'sanc-acc-colliding').active).toBe(false);
    expect(store.sanctions.find((s) => s.id === 'sanc-shop-both').active).toBe(true);
    expect(store.verificationRequests.get(shopId).suspendedAt).toEqual(shopSuspendedAt);
    expect(store.verificationRequests.get(shopId).status).toBe('PENDING');
    expect(store.reports.find((r) => r.id === 'rep-both-1').status).toBe('OPEN');

    // Merchant with ONLY a suspended shop and NO account sanction -> reactivating by userId returns 409
    const merchantOnlyShopRes = await request(app)
      .post(`/api/admin/accounts/${merchantUserId}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(merchantOnlyShopRes.status).toBe(409);
    expect(store.verificationRequests.get(shopId).suspendedAt).toEqual(shopSuspendedAt);
    expect(store.sanctions.find((s) => s.id === 'sanc-shop-both').active).toBe(true);
  });

  test('Shop reactivation preserves PENDING/REJECTED statuses, restores APPROVED only from SUSPENDED, and keeps ACCOUNT sanctions isolated', async () => {
    const adminToken = signToken({ sub: 'admin-1', email: 'admin@forsa.dz', role: 'ADMIN' });
    const suspendedAt = new Date('2026-12-03T10:00:00.000Z');

    // 1. Suspended PENDING shop -> stays PENDING after shop reactivation
    store.verificationRequests.set('shop-susp-pending', {
      id: 'vr-sp',
      shopId: 'shop-susp-pending',
      userId: 'merch-sp',
      shopName: 'Boutique Pending Suspendue',
      status: 'PENDING',
      suspendedAt,
      suspensionReason: 'ADMIN_MANUAL_SUSPENSION',
      documents: [],
    });
    store.sanctions.push(
      {
        id: 'sanc-sp-shop',
        targetType: 'SHOP',
        targetId: 'shop-susp-pending',
        userId: 'merch-sp',
        type: 'MERCHANT_SUSPENSION',
        reason: 'ADMIN_MANUAL_SUSPENSION',
        active: true,
        createdAt: new Date(),
      },
      {
        id: 'sanc-sp-acc',
        targetType: 'ACCOUNT',
        targetId: 'merch-sp',
        userId: 'merch-sp',
        type: 'ACCOUNT_SUSPENSION',
        reason: 'SEPARATE_ACCOUNT_SANCTION',
        active: true,
        createdAt: new Date(),
      }
    );

    const resPending = await request(app)
      .post('/api/admin/accounts/shop-susp-pending/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(resPending.status).toBe(200);
    expect(resPending.body.merchant.status).toBe('PENDING');
    expect(resPending.body.merchant.suspendedAt).toBeNull();
    expect(store.sanctions.find((s) => s.id === 'sanc-sp-shop').active).toBe(false);
    // Separate ACCOUNT sanction on owner remains active
    expect(store.sanctions.find((s) => s.id === 'sanc-sp-acc').active).toBe(true);

    // 2. Suspended REJECTED shop -> stays REJECTED and retains rejectionReason
    store.verificationRequests.set('shop-susp-rejected', {
      id: 'vr-sr',
      shopId: 'shop-susp-rejected',
      userId: 'merch-sr',
      shopName: 'Boutique Rejected Suspendue',
      status: 'REJECTED',
      rejectionReason: 'Registre expiré',
      suspendedAt,
      suspensionReason: 'ADMIN_MANUAL_SUSPENSION',
      documents: [],
    });

    const resRejected = await request(app)
      .post('/api/admin/accounts/shop-susp-rejected/reactivate')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(resRejected.status).toBe(200);
    expect(resRejected.body.merchant.status).toBe('REJECTED');
    expect(resRejected.body.merchant.rejectionReason).toBe('Registre expiré');
    expect(resRejected.body.merchant.suspendedAt).toBeNull();

    // 3. Legacy SUSPENDED status -> restored to APPROVED
    store.verificationRequests.set('shop-legacy-susp', {
      id: 'vr-sl',
      shopId: 'shop-legacy-susp',
      userId: 'merch-sl',
      shopName: 'Boutique Legacy Suspended',
      status: 'SUSPENDED',
      suspendedAt: null,
      suspensionReason: 'LEGACY',
      documents: [],
    });

    const resLegacy = await request(app)
      .post('/api/admin/accounts/shop-legacy-susp/reactivate')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ targetType: 'SHOP' });
    expect(resLegacy.status).toBe(200);
    expect(resLegacy.body.merchant.status).toBe('APPROVED');
    expect(resLegacy.body.merchant.suspendedAt).toBeNull();

    // 4. Explicit targetType=SHOP on a userId returns 404 (never falls back to ACCOUNT)
    const wrongTargetRes = await request(app)
      .post('/api/admin/accounts/merch-sp/reactivate?targetType=SHOP')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(wrongTargetRes.status).toBe(404);
    expect(store.sanctions.find((s) => s.id === 'sanc-sp-acc').active).toBe(true);
  });
});
