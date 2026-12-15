/**
 * MS3 — demo seed data.
 *
 * Inserts a small, idempotent set of reservations so the UI and Postman
 * collection can be demoed without the full MS1/MS2 stack.
 *
 * Run: npm run seed
 */
import { PrismaClient, ReservationStatus } from '@prisma/client';
import QRCode from 'qrcode';

const prisma = new PrismaClient();

const DEMO_IDS = {
  customerId: 'dev-customer-1',
  customerEmail: 'customer@test.local',
  customerName: 'Client Test',
  shopId: 'dev-shop-1',
  offerId: 'off-bakery-01',
};

async function upsertReservation(data: {
  id: string;
  status: ReservationStatus;
  pickupCode: string;
  quantity: number;
  totalPrice: string;
  acceptedAt?: Date;
  pickedUpAt?: Date;
  createdAt: Date;
}) {
  const qrCodeData = await QRCode.toDataURL(data.pickupCode);
  const pickupStart = new Date(data.createdAt.getTime() + 15 * 60 * 1000);
  const pickupEnd = new Date(data.createdAt.getTime() + 120 * 60 * 1000);

  await prisma.reservation.upsert({
    where: { id: data.id },
    update: {},
    create: {
      id: data.id,
      customerId: DEMO_IDS.customerId,
      customerEmail: DEMO_IDS.customerEmail,
      customerName: DEMO_IDS.customerName,
      shopId: DEMO_IDS.shopId,
      offerId: DEMO_IDS.offerId,
      quantity: data.quantity,
      totalPrice: data.totalPrice,
      status: data.status,
      pickupCode: data.pickupCode,
      qrCodeData,
      pickupStart,
      pickupEnd,
      acceptedAt: data.acceptedAt ?? null,
      pickedUpAt: data.pickedUpAt ?? null,
      createdAt: data.createdAt,
      statusHistory: {
        create: [{ fromStatus: null, toStatus: 'PENDING', actorRole: 'CUSTOMER' }],
      },
    },
  });
}

async function main() {
  const now = new Date();

  await upsertReservation({
    id: '035e6041-69d0-44a7-ad3b-de74e348df56',
    status: ReservationStatus.PICKED_UP,
    pickupCode: 'FRS-DEMO01',
    quantity: 1,
    totalPrice: '450.00',
    acceptedAt: new Date(now.getTime() - 3 * 60 * 60 * 1000),
    pickedUpAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
    createdAt: new Date(now.getTime() - 4 * 60 * 60 * 1000),
  });

  await upsertReservation({
    id: '7c2a9f4e-3b1d-4c6a-9e8f-2d5b7a1c3e60',
    status: ReservationStatus.ACCEPTED,
    pickupCode: 'FRS-DEMO02',
    quantity: 2,
    totalPrice: '900.00',
    acceptedAt: new Date(now.getTime() - 30 * 60 * 1000),
    createdAt: new Date(now.getTime() - 45 * 60 * 1000),
  });

  await upsertReservation({
    id: '9b1c3d5e-7f90-4a2b-8c4d-6e0f1a3b5c70',
    status: ReservationStatus.PENDING,
    pickupCode: 'FRS-DEMO03',
    quantity: 1,
    totalPrice: '300.00',
    createdAt: new Date(now.getTime() - 5 * 60 * 1000),
  });

  console.log('[seed] MS3 demo reservations ready (3 rows, idempotent).');
}

main()
  .catch((err) => {
    console.error('[seed] failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
