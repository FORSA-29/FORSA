import bcrypt from 'bcrypt';
import { PrismaClient, Role, ShopStatus, DocumentType, DocumentStatus } from '@prisma/client';

const prisma = new PrismaClient();

// Octets PDF 1.4 minimal valide pour les tests d'intégration & téléchargements MS4
const SAMPLE_PDF_BYTES = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 1/Kids[3 0 R]>>endobj\n3 0 obj<</Type/Page/MediaBox[0 0 300 144]/Parent 2 0 R/Resources<<>>>>endobj\nxref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000052 00000 n \n0000000101 00000 n \ntrailer<</Size 4/Root 1 0 R>>\nstartxref\n178\n%%EOF\n',
  'utf-8'
);

// Octets JPEG minimal valide (SOI + APP0 + EOI) pour les tests d'image devanture MS4
const SAMPLE_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00, 0xff, 0xd9,
]);

const DEFAULT_OPENING_HOURS = {
  sunday: { open: '08:00', close: '20:00', closed: false },
  monday: { open: '08:00', close: '20:00', closed: false },
  tuesday: { open: '08:00', close: '20:00', closed: false },
  wednesday: { open: '08:00', close: '20:00', closed: false },
  thursday: { open: '08:00', close: '20:00', closed: false },
  friday: { open: '08:00', close: '12:00', closed: true },
  saturday: { open: '08:00', close: '20:00', closed: false },
};

async function upsertUserWithPrefs(data: {
  email: string;
  passwordHash: string;
  fullName: string;
  phoneE164: string;
  roles: Role[];
  activeMode: 'customer' | 'merchant';
}) {
  const user = await prisma.user.upsert({
    where: { email: data.email },
    update: {
      passwordHash: data.passwordHash,
      fullName: data.fullName,
      roles: data.roles,
      activeMode: data.activeMode,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
    create: {
      email: data.email,
      passwordHash: data.passwordHash,
      fullName: data.fullName,
      phoneE164: data.phoneE164,
      roles: data.roles,
      activeMode: data.activeMode,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
    },
  });

  await prisma.userPreferences.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      preferredLocation: 'Alger Centre',
      searchRadiusKm: 10,
      pushEnabled: true,
      telegramNotifications: false,
    },
  });

  return user;
}

async function seedShopAndDocs(params: {
  userId: string;
  name: string;
  category: string;
  registryNumber: string;
  address: string;
  latitude: number;
  longitude: number;
  phone: string;
  verificationStatus: ShopStatus;
  slug: string;
}) {
  const shop = await prisma.shop.upsert({
    where: { userId: params.userId },
    update: {
      name: params.name,
      category: params.category,
      registryNumber: params.registryNumber,
      address: params.address,
      latitude: params.latitude,
      longitude: params.longitude,
      phone: params.phone,
      openingHours: DEFAULT_OPENING_HOURS,
      verificationStatus: params.verificationStatus,
    },
    create: {
      userId: params.userId,
      name: params.name,
      category: params.category,
      registryNumber: params.registryNumber,
      address: params.address,
      latitude: params.latitude,
      longitude: params.longitude,
      phone: params.phone,
      openingHours: DEFAULT_OPENING_HOURS,
      verificationStatus: params.verificationStatus,
    },
  });

  const existingDocs = await prisma.shopDocument.findMany({ where: { shopId: shop.id } });
  const docStatus =
    params.verificationStatus === ShopStatus.APPROVED
      ? DocumentStatus.VALIDATED
      : DocumentStatus.SUBMITTED;

  if (existingDocs.length === 0) {
    await prisma.shopDocument.createMany({
      data: [
        {
          shopId: shop.id,
          type: DocumentType.COMMERCIAL_REGISTER,
          filename: `rc_${params.slug}.pdf`,
          originalName: `registre_commerce_${params.slug}.pdf`,
          mimeType: 'application/pdf',
          size: SAMPLE_PDF_BYTES.length,
          fileData: SAMPLE_PDF_BYTES,
          status: docStatus,
        },
        {
          shopId: shop.id,
          type: DocumentType.TAX_ID,
          filename: `nif_${params.slug}.pdf`,
          originalName: `numero_fiscal_${params.slug}.pdf`,
          mimeType: 'application/pdf',
          size: SAMPLE_PDF_BYTES.length,
          fileData: SAMPLE_PDF_BYTES,
          status: docStatus,
        },
        {
          shopId: shop.id,
          type: DocumentType.STOREFRONT,
          filename: `facade_${params.slug}.jpg`,
          originalName: `devanture_${params.slug}.jpg`,
          mimeType: 'image/jpeg',
          size: SAMPLE_JPEG_BYTES.length,
          fileData: SAMPLE_JPEG_BYTES,
          status: docStatus,
        },
      ],
    });
  }

  return shop;
}

async function main() {
  console.log('[MS1-Seed] Injection des comptes et documents de test...');

  const adminHash = await bcrypt.hash('Admin1234!', 10);
  const demoHash = await bcrypt.hash('Forsa2026!', 10);

  // 1. Compte Administrateur officiel (pour MS4 Trust & Moderation)
  const admin = await upsertUserWithPrefs({
    email: 'admin@forsa.dz',
    passwordHash: adminHash,
    fullName: 'Administrateur FORSA',
    phoneE164: '+213550000001',
    roles: [Role.ADMIN],
    activeMode: 'customer',
  });

  // 2. Commerçants de démonstration (1 approuvé + 2 en attente pour tests MS4)
  const laRoseUser = await upsertUserWithPrefs({
    email: 'larose@forsa.dz',
    passwordHash: demoHash,
    fullName: 'Gérant La Rose',
    phoneE164: '+213550000011',
    roles: [Role.CUSTOMER, Role.MERCHANT],
    activeMode: 'merchant',
  });
  await seedShopAndDocs({
    userId: laRoseUser.id,
    name: 'Boulangerie La Rose',
    category: 'Boulangerie-Pâtisserie',
    registryNumber: '16/00-0111222 B 21',
    address: '15 Rue Didouche Mourad, Alger',
    latitude: 36.7689,
    longitude: 3.0544,
    phone: '+213550000011',
    verificationStatus: ShopStatus.APPROVED,
    slug: 'la_rose',
  });

  const elBarakaUser = await upsertUserWithPrefs({
    email: 'elbaraka@forsa.dz',
    passwordHash: demoHash,
    fullName: 'Gérant El Baraka',
    phoneE164: '+213550000012',
    roles: [Role.CUSTOMER, Role.MERCHANT],
    activeMode: 'merchant',
  });
  await seedShopAndDocs({
    userId: elBarakaUser.id,
    name: 'Primeur El Baraka',
    category: 'Primeur & Fruits / Légumes',
    registryNumber: '16/00-0333444 B 22',
    address: '28 Avenue Hassiba Ben Bouali, Alger',
    latitude: 36.7604,
    longitude: 3.0631,
    phone: '+213550000012',
    verificationStatus: ShopStatus.PENDING,
    slug: 'el_baraka',
  });

  const fleurUser = await upsertUserWithPrefs({
    email: 'fleur@forsa.dz',
    passwordHash: demoHash,
    fullName: 'Gérante Pâtisserie Fleur',
    phoneE164: '+213550000013',
    roles: [Role.CUSTOMER, Role.MERCHANT],
    activeMode: 'merchant',
  });
  await seedShopAndDocs({
    userId: fleurUser.id,
    name: 'Pâtisserie Fleur',
    category: 'Boulangerie-Pâtisserie',
    registryNumber: '35/00-0555666 B 23',
    address: '5 Boulevard de l’Indépendance, Boumerdès',
    latitude: 36.7664,
    longitude: 3.4772,
    phone: '+213550000013',
    verificationStatus: ShopStatus.PENDING,
    slug: 'fleur',
  });

  // 3. Deux comptes clients actifs avec e-mail vérifié
  await upsertUserWithPrefs({
    email: 'client1@forsa.dz',
    passwordHash: demoHash,
    fullName: 'Amine Benali',
    phoneE164: '+213660000021',
    roles: [Role.CUSTOMER],
    activeMode: 'customer',
  });

  await upsertUserWithPrefs({
    email: 'client2@forsa.dz',
    passwordHash: demoHash,
    fullName: 'Sara Khelifi',
    phoneE164: '+213770000022',
    roles: [Role.CUSTOMER],
    activeMode: 'customer',
  });

  // 4. Compléter d'éventuels documents existants sans binaire fileData (tests téléchargement MS4)
  const emptyDocs = await prisma.shopDocument.findMany({
    where: { fileData: null },
    select: { id: true, mimeType: true },
  });
  for (const doc of emptyDocs) {
    const fallbackBytes = doc.mimeType.startsWith('image/')
      ? SAMPLE_JPEG_BYTES
      : SAMPLE_PDF_BYTES;
    await prisma.shopDocument.update({
      where: { id: doc.id },
      data: { fileData: fallbackBytes, size: fallbackBytes.length },
    });
  }

  console.log(`[MS1-Seed] Terminé. Admin: ${admin.email} (id=${admin.id}).`);
}

main()
  .catch((err) => {
    console.error('[MS1-Seed] Erreur:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
