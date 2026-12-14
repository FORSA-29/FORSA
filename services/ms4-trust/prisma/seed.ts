import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding MS4 Trust & Moderation database...');

  // 1. Boutiques en attente / approuvée / boutique de test à 4 signalements
  await prisma.verificationRequest.upsert({
    where: { shopId: 'shop-pending-1' },
    update: {},
    create: {
      shopId: 'shop-pending-1',
      userId: 'merchant-user-pending-1',
      shopName: 'Pâtisserie Fleur d’Oranger',
      address: '18 Rue Ben M’hidi, Boumerdès',
      latitude: 36.7592,
      longitude: 3.4741,
      phone: '+213550112233',
      documentsCount: 3,
      documents: [
        {
          type: 'COMMERCIAL_REGISTER',
          filename: 'rc-fleur.pdf',
          originalName: 'Registre_Commerce_Fleur.pdf',
          fileUrl: '/api/shops/shop-pending-1/documents/rc-fleur.pdf',
        },
        {
          type: 'TAX_ID',
          filename: 'nif-fleur.pdf',
          originalName: 'NIF_Fleur.pdf',
          fileUrl: '/api/shops/shop-pending-1/documents/nif-fleur.pdf',
        },
        {
          type: 'STOREFRONT',
          filename: 'facade-fleur.jpg',
          originalName: 'Devanture_Fleur.jpg',
          fileUrl: '/api/shops/shop-pending-1/documents/facade-fleur.jpg',
        },
      ],
      status: 'PENDING',
    },
  });

  await prisma.verificationRequest.upsert({
    where: { shopId: 's-1' },
    update: {},
    create: {
      shopId: 's-1',
      userId: 'm-1',
      shopName: 'Boulangerie Artisanale Le Blé d’Or',
      address: '24 Rue Didouche Mourad, Alger Centre',
      latitude: 36.7725,
      longitude: 3.0588,
      phone: '+213551234567',
      documentsCount: 3,
      documents: [
        { type: 'COMMERCIAL_REGISTER', fileUrl: '/api/shops/s-1/documents/rc.pdf' },
        { type: 'TAX_ID', fileUrl: '/api/shops/s-1/documents/nif.pdf' },
        { type: 'STOREFRONT', fileUrl: '/api/shops/s-1/documents/facade.jpg' },
      ],
      status: 'APPROVED',
      decidedBy: 'admin-seed',
      decidedAt: new Date(),
    },
  });

  // Boutique de démonstration avec exactement 4 signalements distincts
  // (1 signalement de plus en live déclenche la suspension automatique au 5e !)
  await prisma.verificationRequest.upsert({
    where: { shopId: 'shop-demo-threshold' },
    update: {},
    create: {
      shopId: 'shop-demo-threshold',
      userId: 'merchant-demo-threshold',
      shopName: 'Épicerie El Amal (Démo Seuil 5)',
      address: '5 Avenue de l’Indépendance, Boumerdès',
      latitude: 36.761,
      longitude: 3.479,
      phone: '+213559998877',
      documentsCount: 3,
      status: 'APPROVED',
      decidedBy: 'admin-seed',
      decidedAt: new Date(),
    },
  });

  // 2. Réservations éligibles (retraits effectués) + 4 signalements sur shop-demo-threshold
  const demoCustomers = [
    { id: 'cust-demo-1', name: 'Karim Benali', email: 'karim@forsa.dz' },
    { id: 'cust-demo-2', name: 'Yasmine Boudiaf', email: 'yasmine@forsa.dz' },
    { id: 'cust-demo-3', name: 'Amine Khelifi', email: 'amine@forsa.dz' },
    { id: 'cust-demo-4', name: 'Sara Mansouri', email: 'sara@forsa.dz' },
    { id: 'cust-demo-5', name: 'Nabil Ouali', email: 'nabil@forsa.dz' },
  ];

  for (let i = 0; i < demoCustomers.length; i++) {
    const c = demoCustomers[i];
    await prisma.eligibleReservation.upsert({
      where: { reservationId: `res-demo-${i + 1}` },
      update: { status: 'PICKED_UP', pickedUp: true },
      create: {
        reservationId: `res-demo-${i + 1}`,
        customerId: c.id,
        customerEmail: c.email,
        customerName: c.name,
        shopId: 'shop-demo-threshold',
        offerId: 'offer-demo-threshold',
        status: 'PICKED_UP',
        pickedUp: true,
        completedAt: new Date(),
      },
    });
  }

  for (let i = 0; i < 4; i++) {
    const c = demoCustomers[i];
    await prisma.report.upsert({
      where: { id: `rep-demo-${i + 1}` },
      update: {},
      create: {
        id: `rep-demo-${i + 1}`,
        shopId: 'shop-demo-threshold',
        offerId: 'offer-demo-threshold',
        reservationId: `res-demo-${i + 1}`,
        reporterId: c.id,
        reporterEmail: c.email,
        reporterName: c.name,
        reason: i % 2 === 0 ? 'EXPIRED_PRODUCT' : 'WRONG_QUANTITY',
        description: `Signalement de démonstration #${i + 1} après retrait en boutique.`,
        status: 'OPEN',
      },
    });
  }

  // 3. Réservation éligible + avis initial sur s-1
  await prisma.eligibleReservation.upsert({
    where: { reservationId: 'res-s1-seed' },
    update: { status: 'PICKED_UP', pickedUp: true },
    create: {
      reservationId: 'res-s1-seed',
      customerId: 'cust-demo-1',
      customerEmail: 'karim@forsa.dz',
      customerName: 'Karim Benali',
      shopId: 's-1',
      offerId: 'offer-1',
      status: 'PICKED_UP',
      pickedUp: true,
      completedAt: new Date(),
    },
  });

  await prisma.review.upsert({
    where: { reservationId: 'res-s1-seed' },
    update: {},
    create: {
      reservationId: 'res-s1-seed',
      customerId: 'cust-demo-1',
      customerName: 'Karim Benali',
      shopId: 's-1',
      offerId: 'offer-1',
      rating: 5,
      comment: 'Viennoiseries encore tièdes et accueil chaleureux !',
    },
  });

  await prisma.shopRating.upsert({
    where: { shopId: 's-1' },
    update: { averageRating: 5.0, totalReviews: 1 },
    create: {
      shopId: 's-1',
      averageRating: 5.0,
      totalReviews: 1,
    },
  });

  // 4. File OCR manuelle (cas incertain pour démo admin)
  await prisma.dateCheck.upsert({
    where: { offerId: 'offer-ocr-manual-1' },
    update: {},
    create: {
      offerId: 'offer-ocr-manual-1',
      shopId: 's-1',
      title: 'Lot Yaourts Nature x6',
      typedDate: '2026-12-10',
      photoUrl: '/media/sample-expiry-blur.jpg',
      extractedDate: '2026-12-18',
      rawOcrText: 'EXP 1?/12/2026',
      confidence: 0.54,
      result: 'UNCERTAIN',
      status: 'MANUAL_REVIEW',
    },
  });

  console.log('MS4 seed complete (including 4/5 reports on shop-demo-threshold).');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
