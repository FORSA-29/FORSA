import { Prisma } from '@prisma/client';
import { NotFoundError, logger } from '@forsa/common';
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

export interface MerchantSuspendedEventPayload {
  shopId: string;
  userId: string;
  merchantId: string;
  reason: string;
  totalReports: number;
  suspendedAt: string;
}

export interface SuspendMerchantResult {
  alreadySuspended: boolean;
  shopId: string;
  userId: string;
  suspendedAt: string;
  eventPayload: MerchantSuspendedEventPayload | null;
}

/**
 * Suspends a merchant shop inside an existing Prisma transaction, recording
 * VerificationRequest.suspendedAt + Sanction + ModerationLog atomically.
 * Never fabricates an owner row (aborts with a logged error if unknown).
 * Caller MUST publish `eventPayload` ONLY after the transaction commits.
 */
export async function suspendMerchantInTx(
  tx: Prisma.TransactionClient,
  input: SuspendMerchantInput
): Promise<SuspendMerchantResult> {
  const existing = await tx.verificationRequest.findUnique({
    where: { shopId: input.shopId },
  });

  if (!existing) {
    logger.error(
      `[MS4-Moderation] Suspension abandonnée pour shopId=${input.shopId} : propriétaire inconnu (aucun dossier VerificationRequest).`
    );
    throw new NotFoundError(
      `Impossible de suspendre la boutique ${input.shopId} : propriétaire inconnu.`
    );
  }

  if (existing.suspendedAt || existing.status === 'SUSPENDED') {
    return {
      alreadySuspended: true,
      shopId: input.shopId,
      userId: existing.userId,
      suspendedAt: (existing.suspendedAt ?? existing.decidedAt ?? new Date()).toISOString(),
      eventPayload: null,
    };
  }

  const now = new Date();

  const updated = await tx.verificationRequest.update({
    where: { shopId: input.shopId },
    data: {
      suspendedAt: now,
      suspensionReason: input.reason,
      decidedBy: input.actorId,
      decidedAt: now,
    },
  });

  await tx.sanction.create({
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

  await tx.moderationLog.create({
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

  const eventPayload: MerchantSuspendedEventPayload = {
    shopId: input.shopId,
    userId: updated.userId,
    merchantId: updated.userId,
    reason: input.reason,
    totalReports: input.totalReports ?? 0,
    suspendedAt: now.toISOString(),
  };

  return {
    alreadySuspended: false,
    shopId: input.shopId,
    userId: updated.userId,
    suspendedAt: now.toISOString(),
    eventPayload,
  };
}

/**
 * Suspends a merchant shop in one DB transaction and emits merchant.suspended after commit.
 */
export async function suspendMerchant(
  input: SuspendMerchantInput
): Promise<SuspendMerchantResult> {
  const result = await prisma.$transaction((tx) => suspendMerchantInTx(tx, input));

  if (result.eventPayload) {
    await publishTrustEvent('merchant.suspended', result.eventPayload);
  }

  return result;
}
