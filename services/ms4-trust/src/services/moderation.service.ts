import { prisma } from '../config/prisma';
import { publishTrustEvent } from '../messaging/rabbitmq.service';

export interface SuspendMerchantInput {
  shopId: string;
  reason: string;
  actorId: string;
  actorRole: 'ADMIN' | 'SYSTEM';
  automatic: boolean;
  totalReports?: number;
}

export interface SuspendMerchantResult {
  alreadySuspended: boolean;
  shopId: string;
  userId: string;
  suspendedAt: string;
}

/**
 * Suspends a merchant shop, records Sanction + ModerationLog, and emits merchant.suspended
 * if the shop was not already suspended.
 */
export async function suspendMerchant(
  input: SuspendMerchantInput
): Promise<SuspendMerchantResult> {
  const existing = await prisma.verificationRequest.findUnique({
    where: { shopId: input.shopId },
  });

  if (existing?.suspendedAt || existing?.status === 'SUSPENDED') {
    return {
      alreadySuspended: true,
      shopId: input.shopId,
      userId: existing.userId,
      suspendedAt: (existing.suspendedAt ?? existing.decidedAt ?? new Date()).toISOString(),
    };
  }

  const now = new Date();
  const userId = existing?.userId ?? input.shopId;

  const updated = await prisma.verificationRequest.upsert({
    where: { shopId: input.shopId },
    update: {
      suspendedAt: now,
      suspensionReason: input.reason,
      decidedBy: input.actorId,
      decidedAt: now,
    },
    create: {
      shopId: input.shopId,
      userId,
      shopName: 'Boutique suspendue',
      status: 'APPROVED',
      suspendedAt: now,
      suspensionReason: input.reason,
      decidedBy: input.actorId,
      decidedAt: now,
    },
  });

  await prisma.sanction.create({
    data: {
      targetType: 'SHOP',
      targetId: input.shopId,
      userId: updated.userId,
      type: 'MERCHANT_SUSPENSION',
      reason: input.reason,
      automatic: input.automatic,
      reportCount: input.totalReports,
      issuedBy: input.actorId,
      active: true,
    },
  });

  await prisma.moderationLog.create({
    data: {
      actorId: input.actorId,
      actorRole: input.actorRole,
      action: 'MERCHANT_SUSPENDED',
      targetType: 'SHOP',
      targetId: input.shopId,
      reason: input.reason,
      metadata: {
        automatic: input.automatic,
        totalReports: input.totalReports,
      },
    },
  });

  await publishTrustEvent('merchant.suspended', {
    shopId: input.shopId,
    userId: updated.userId,
    merchantId: updated.userId,
    reason: input.reason,
    totalReports: input.totalReports ?? 0,
    suspendedAt: now.toISOString(),
  });

  return {
    alreadySuspended: false,
    shopId: input.shopId,
    userId: updated.userId,
    suspendedAt: now.toISOString(),
  };
}
