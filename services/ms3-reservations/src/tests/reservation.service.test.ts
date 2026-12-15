// Tests for ReservationService business logic
import { ReservationService } from '../services/reservation.service';
import { MS2Service } from '../services/ms2.service';
import { prisma } from '../config/prisma';
import QRCode from 'qrcode';
import { BadRequestError, ForbiddenError } from '@forsa/common';

jest.mock('../services/ms2.service');
jest.mock('../services/reservationEvents.service');
jest.mock('../services/shopSuspension.service');
jest.mock('../config/prisma', () => ({
  prisma: {
    reservation: {
      findUnique: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
      findMany: jest.fn(),
    },
    customerNoShow: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    shopSuspension: { findUnique: jest.fn() },
    reservationStatusHistory: { create: jest.fn() },
    $transaction: jest.fn(),
  },
}));
jest.mock('qrcode');

const mockedPrisma = prisma as unknown as {
  reservation: {
    findUnique: jest.Mock;
    create: jest.Mock;
    updateMany: jest.Mock;
    findMany: jest.Mock;
  };
  customerNoShow: { findUnique: jest.Mock; update: jest.Mock; create: jest.Mock };
  shopSuspension: { findUnique: jest.Mock };
  reservationStatusHistory: { create: jest.Mock };
  $transaction: jest.Mock;
};
const mockedMS2 = jest.mocked(MS2Service);
const mockedQRCodeToDataURL = QRCode.toDataURL as unknown as jest.Mock;

const tx = {
  reservation: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
  reservationStatusHistory: { create: jest.fn().mockResolvedValue({}) },
  customerNoShow: {
    findUnique: jest.fn().mockResolvedValue({ customerId: 'cust1', totalNoShows: 0 }),
    update: jest.fn().mockResolvedValue({}),
    create: jest.fn().mockResolvedValue({}),
  },
};

describe('ReservationService', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    tx.reservation.updateMany.mockResolvedValue({ count: 1 });
    tx.customerNoShow.findUnique.mockResolvedValue({ customerId: 'cust1', totalNoShows: 0 });
    mockedPrisma.$transaction.mockImplementation(async (cb: any) => cb(tx));
  });

  test('generatePickupCode produces correct format', () => {
    const reservationService = ReservationService as unknown as { generatePickupCode(): string };
    const code = reservationService.generatePickupCode();
    expect(code).toMatch(/^FRS-[A-Za-z0-9]{6}$/);
    const second = reservationService.generatePickupCode();
    expect(second).not.toBe(code); // very likely different
  });

  test('createReservation success flow', async () => {
    const offer = { pickupStart: '2024-01-01T10:00:00Z', pickupEnd: '2024-01-01T12:00:00Z' };
    mockedMS2.fetchOffer.mockResolvedValue(offer);
    mockedMS2.reserveStock.mockResolvedValue({});
    mockedPrisma.reservation.findUnique.mockResolvedValue(null); // no collision
    mockedQRCodeToDataURL.mockResolvedValue('data:image/png;base64,AAA');
    const reservationObj = { id: 'uuid', pickupCode: 'FRS-ABC123' };
    mockedPrisma.reservation.create.mockResolvedValue(reservationObj as never);

    const result = await ReservationService.createReservation({
      customerId: 'cust1',
      customerEmail: 'c@example.com',
      shopId: 'shop1',
      offerId: 'offer1',
      quantity: 2,
      unitPrice: '10.00',
    });
    expect(result).toBe(reservationObj);
    expect(result.pickupCode).toMatch(/^FRS-[A-Za-z0-9]{6}$/);
    expect(mockedQRCodeToDataURL).toHaveBeenCalled();
  });

  test('createReservation falls back to a configured pickup window when MS2 has no offer detail', async () => {
    mockedMS2.fetchOffer.mockRejectedValue(new BadRequestError('MS2 fetch offer error: 404'));
    mockedMS2.reserveStock.mockResolvedValue({});
    mockedPrisma.reservation.findUnique.mockResolvedValue(null);
    mockedQRCodeToDataURL.mockResolvedValue('data:image/png;base64,AAA');
    mockedPrisma.reservation.create.mockResolvedValue({ id: 'uuid' } as never);

    await expect(
      ReservationService.createReservation({
        customerId: 'cust1',
        customerEmail: 'c@example.com',
        shopId: 'shop1',
        offerId: 'offer1',
        quantity: 1,
        unitPrice: '5.00',
      })
    ).resolves.toBeTruthy();

    // Reservation creation must not be blocked by the missing MS2 offer lookup.
    expect(mockedMS2.reserveStock).toHaveBeenCalled();
    expect(mockedPrisma.reservation.create).toHaveBeenCalled();
    const createArgs = mockedPrisma.reservation.create.mock.calls[0][0].data;
    expect(createArgs.pickupStart).toBeInstanceOf(Date);
    expect(createArgs.pickupEnd.getTime()).toBeGreaterThan(createArgs.pickupStart.getTime());
  });

  test('no-show is incremented only for CUSTOMER_NO_SHOW', async () => {
    mockedPrisma.reservation.findUnique.mockResolvedValue({
      id: 'r1',
      customerId: 'cust1',
      shopId: 'shop1',
      offerId: 'offer1',
      quantity: 1,
      status: 'ACCEPTED',
    });
    mockedMS2.releaseStock.mockResolvedValue({});

    await ReservationService.changeStatus({
      reservationId: 'r1',
      toStatus: 'EXPIRED',
      actorId: 'ms3-reservations',
      actorRole: 'SYSTEM',
      reason: 'CUSTOMER_NO_SHOW',
    });

    expect(tx.customerNoShow.findUnique).toHaveBeenCalled();
    expect(tx.customerNoShow.update).toHaveBeenCalled();
  });

  test('no-show is NOT incremented when the merchant was suspended', async () => {
    mockedPrisma.reservation.findUnique.mockResolvedValue({
      id: 'r2',
      customerId: 'cust1',
      shopId: 'shop1',
      offerId: 'offer1',
      quantity: 1,
      status: 'ACCEPTED',
    });
    mockedMS2.releaseStock.mockResolvedValue({});

    await ReservationService.changeStatus({
      reservationId: 'r2',
      toStatus: 'EXPIRED',
      actorId: 'ms3-reservations',
      actorRole: 'SYSTEM',
      reason: 'MERCHANT_SUSPENDED',
    });

    expect(tx.customerNoShow.update).not.toHaveBeenCalled();
    expect(tx.customerNoShow.create).not.toHaveBeenCalled();
  });

  test('no-show blocks the customer at the configured threshold (3)', async () => {
    mockedPrisma.reservation.findUnique.mockResolvedValue({
      id: 'r5',
      customerId: 'cust1',
      shopId: 'shop1',
      offerId: 'offer1',
      quantity: 1,
      status: 'ACCEPTED',
    });
    mockedMS2.releaseStock.mockResolvedValue({});
    // 2 previous no-shows -> the 3rd reaches the §12.3 threshold.
    tx.customerNoShow.findUnique.mockResolvedValue({ customerId: 'cust1', totalNoShows: 2 });

    await ReservationService.changeStatus({
      reservationId: 'r5',
      toStatus: 'EXPIRED',
      actorId: 'ms3-reservations',
      actorRole: 'SYSTEM',
      reason: 'CUSTOMER_NO_SHOW',
    });

    expect(tx.customerNoShow.update).toHaveBeenCalledWith({
      where: { customerId: 'cust1' },
      data: expect.objectContaining({
        totalNoShows: { increment: 1 },
        blockedUntil: expect.any(Date),
      }),
    });
  });

  test('pickup is refused when the reservation was accepted during suspension', async () => {
    const now = Date.now();
    mockedPrisma.reservation.findUnique.mockResolvedValue({
      id: 'r3',
      customerId: 'cust1',
      shopId: 'shop1',
      offerId: 'offer1',
      quantity: 1,
      status: 'ACCEPTED',
      pickupStart: new Date(now - 60_000),
      pickupEnd: new Date(now + 60_000),
      acceptedAt: new Date('2026-12-02T10:00:00.000Z'),
    });
    mockedPrisma.shopSuspension.findUnique.mockResolvedValue({
      shopId: 'shop1',
      suspendedAt: new Date('2026-12-02T09:00:00.000Z'),
      reactivatedAt: null,
    });

    await expect(ReservationService.pickup('r3', 'shop1')).rejects.toBeInstanceOf(ForbiddenError);
    expect(mockedPrisma.$transaction).not.toHaveBeenCalled();
  });

  test('pickup is allowed when accepted before the suspension', async () => {
    const now = Date.now();
    mockedPrisma.reservation.findUnique.mockResolvedValue({
      id: 'r4',
      customerId: 'cust1',
      shopId: 'shop1',
      offerId: 'offer1',
      quantity: 1,
      status: 'ACCEPTED',
      pickupStart: new Date(now - 60_000),
      pickupEnd: new Date(now + 60_000),
      acceptedAt: new Date('2026-12-01T10:00:00.000Z'),
    });
    mockedPrisma.shopSuspension.findUnique.mockResolvedValue({
      shopId: 'shop1',
      suspendedAt: new Date('2026-12-02T09:00:00.000Z'),
      reactivatedAt: null,
    });

    await expect(ReservationService.pickup('r4', 'shop1')).resolves.toBe(true);
  });
});
