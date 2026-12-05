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
};

const publishedEvents: Array<{ routingKey: string; payload: any }> = [];

jest.mock('../../src/messaging/rabbitmq.service', () => ({
  rabbitMQService: {
    isConnected: () => true,
    connect: jest.fn(),
    publish: jest.fn(async (routingKey: string, payload: any) => {
      publishedEvents.push({ routingKey, payload });
    }),
    close: jest.fn(),
  },
  publishTrustEvent: jest.fn(async (routingKey: string, payload: any) => {
    publishedEvents.push({ routingKey, payload });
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
      };

      try {
        return await fn(mockPrisma);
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
        throw err;
      } finally {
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
      findMany: jest.fn(async ({ where }: any = {}) => {
        return [...store.eligibleReservations.values()].filter((r) => {
          if (where?.customerId && r.customerId !== where.customerId) return false;
          if (where?.shopId && r.shopId !== where.shopId) return false;
          if (where?.pickedUp !== undefined && r.pickedUp !== where.pickedUp) return false;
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
            if (where.reservationId && r.reservationId !== where.reservationId) return false;
            return true;
          }) ?? null
        );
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
        for (const s of store.sanctions) {
          if (s.targetId === where.targetId && s.active === where.active) {
            Object.assign(s, data);
          }
        }
        return { count: 1 };
      }),
    },
    moderationLog: {
      create: jest.fn(async ({ data }: any) => {
        const record = { id: `log-${store.moderationLogs.length + 1}`, ...data, createdAt: new Date() };
        store.moderationLogs.push(record);
        return record;
      }),
      findMany: jest.fn(async ({ where }: any = {}) => {
        if (where?.targetId) {
          return store.moderationLogs.filter((l) => l.targetId === where.targetId);
        }
        return store.moderationLogs;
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
  return { prisma: mockPrisma };
});

import { createApp } from '../../src/app';
import { config } from '../../src/config/env';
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
    publishedEvents.length = 0;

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
      pickedUp: true,
    });
    store.eligibleReservations.set('res-2', {
      reservationId: 'res-2',
      customerId: 'cust-2',
      customerName: 'Amira Said',
      shopId: 'shop-1',
      offerId: 'offer-1',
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
});
