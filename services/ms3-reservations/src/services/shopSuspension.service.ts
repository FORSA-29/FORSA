// Persisted shop-suspension state (MS3).
// Replaces the previous in-memory Set so that suspension survives restarts and
// `merchant.reactivated` can reliably lift it.
import { prisma } from '../config/prisma';

export interface ShopSuspendedInput {
  shopId: string;
  reason?: string | null;
  suspendedAt?: string | Date | null;
  sourceEventId?: string | null;
}

export interface ShopReactivatedInput {
  shopId: string;
  reactivatedAt?: string | Date | null;
  sourceEventId?: string | null;
}

function toDate(value: string | Date | null | undefined, fallback: Date): Date {
  if (!value) return fallback;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

/** A shop is suspended while the row exists and `reactivatedAt` is null. */
export async function isShopSuspended(shopId: string): Promise<boolean> {
  if (!shopId) return false;
  const row = await prisma.shopSuspension.findUnique({ where: { shopId } });
  if (!row || row.reactivatedAt) return false;
  return row.suspendedAt <= new Date();
}

/** Persist (or refresh) a suspension. Ignores stale events. */
export async function markShopSuspended(input: ShopSuspendedInput): Promise<void> {
  const now = new Date();
  const suspendedAt = toDate(input.suspendedAt, now);

  const existing = await prisma.shopSuspension.findUnique({ where: { shopId: input.shopId } });
  // Stale duplicate / out-of-order: a newer suspension is already recorded.
  if (existing && !existing.reactivatedAt && existing.suspendedAt > suspendedAt) return;

  await prisma.shopSuspension.upsert({
    where: { shopId: input.shopId },
    create: {
      shopId: input.shopId,
      reason: input.reason ?? null,
      sourceEventId: input.sourceEventId ?? null,
      suspendedAt,
      reactivatedAt: null,
    },
    update: {
      reason: input.reason ?? existing?.reason ?? null,
      sourceEventId: input.sourceEventId ?? existing?.sourceEventId ?? null,
      suspendedAt,
      reactivatedAt: null,
    },
  });
}

/** Persist a reactivation. Ignores stale events. */
export async function markShopReactivated(input: ShopReactivatedInput): Promise<void> {
  const now = new Date();
  const reactivatedAt = toDate(input.reactivatedAt, now);

  const existing = await prisma.shopSuspension.findUnique({ where: { shopId: input.shopId } });
  // Already reactivated at the same or a later time → nothing to do.
  if (existing?.reactivatedAt && existing.reactivatedAt >= reactivatedAt) return;

  await prisma.shopSuspension.upsert({
    where: { shopId: input.shopId },
    create: {
      shopId: input.shopId,
      reason: null,
      sourceEventId: input.sourceEventId ?? null,
      suspendedAt: reactivatedAt,
      reactivatedAt,
    },
    update: {
      reactivatedAt,
      sourceEventId: input.sourceEventId ?? existing?.sourceEventId ?? null,
    },
  });
}

/** All currently suspended shop ids (useful for diagnostics / bulk operations). */
export async function listSuspendedShopIds(): Promise<string[]> {
  const now = new Date();
  const rows = await prisma.shopSuspension.findMany({
    where: { reactivatedAt: null, suspendedAt: { lte: now } },
    select: { shopId: true },
  });
  return rows.map((r) => r.shopId);
}
