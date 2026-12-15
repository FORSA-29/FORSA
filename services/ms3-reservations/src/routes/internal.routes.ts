// Internal (service-to-service) routes for MS3.
// MUST NOT be exposed through Traefik: index.ts mounts this router on `/internal`
// and Consul only advertises `/api/reservations` as a Traefik prefix.
import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { requireInternalKey } from '@forsa/common';
import { config } from '../config/env';
import { prisma } from '../config/prisma';
import { ReservationService } from '../services/reservation.service';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const CURSOR_SEPARATOR = '|';

interface PickedUpCursor {
  completedAt: Date;
  reservationId: string;
}

function parseLimit(raw: unknown): number {
  const n = parseInt(String(raw ?? DEFAULT_LIMIT), 10);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT;
  return Math.min(n, MAX_LIMIT);
}

/**
 * Opaque, URL-safe cursor carrying BOTH `completedAt` and `reservationId`.
 * This makes pagination stable even when several reservations share the same
 * millisecond timestamp (the previous `since`-only approach could skip rows).
 */
function encodeCursor(completedAt: Date, reservationId: string): string {
  return Buffer.from(
    `${completedAt.toISOString()}${CURSOR_SEPARATOR}${reservationId}`,
    'utf8'
  ).toString('base64url');
}

function decodeCursor(raw: string): PickedUpCursor | null {
  try {
    const decoded = Buffer.from(raw, 'base64url').toString('utf8');
    const idx = decoded.indexOf(CURSOR_SEPARATOR);
    if (idx < 0) return null;
    const completedAt = new Date(decoded.slice(0, idx));
    const reservationId = decoded.slice(idx + 1);
    if (Number.isNaN(completedAt.getTime()) || !reservationId) return null;
    return { completedAt, reservationId };
  } catch {
    return null;
  }
}

export function createInternalRouter(): Router {
  const router = Router();

  // Shared secret — same header as MS2 internal routes.
  router.use(requireInternalKey(config.internalApiKey));

  /**
   * GET /internal/reservations/picked-up?limit=<1..100>&cursor=<opaque>
   * Stable cursor pagination over (pickupAt, reservationId).
   * `since` is still accepted for backward compatibility (deprecated).
   */
  router.get('/reservations/picked-up', async (req: Request, res: Response, next) => {
    try {
      const limit = parseLimit(req.query.limit);

      const cursorRaw = req.query.cursor ? String(req.query.cursor) : null;
      const cursor = cursorRaw ? decodeCursor(cursorRaw) : null;
      if (cursorRaw && !cursor) {
        res.status(400).json({
          error: { code: 'INVALID_CURSOR', message: 'cursor is malformed', details: [] },
        });
        return;
      }

      const sinceRaw = req.query.since ? String(req.query.since) : null;
      const since = sinceRaw ? new Date(sinceRaw) : null;
      if (sinceRaw && (!since || Number.isNaN(since.getTime()))) {
        res.status(400).json({
          error: { code: 'INVALID_SINCE', message: 'since must be an ISO 8601 date', details: [] },
        });
        return;
      }

      const where: Prisma.ReservationWhereInput = { status: 'PICKED_UP' };
      if (cursor) {
        // (completedAt > cursor.completedAt)
        // OR (completedAt = cursor.completedAt AND reservationId > cursor.reservationId)
        where.OR = [
          { pickedUpAt: { gt: cursor.completedAt } },
          { pickedUpAt: cursor.completedAt, id: { gt: cursor.reservationId } },
        ];
      } else if (since) {
        // Legacy behaviour (deprecated): exclusive timestamp bound.
        where.pickedUpAt = { gt: since };
      }

      const rows = await prisma.reservation.findMany({
        where,
        orderBy: [{ pickedUpAt: 'asc' }, { id: 'asc' }],
        take: limit + 1,
      });

      const hasMore = rows.length > limit;
      const page = hasMore ? rows.slice(0, limit) : rows;

      const data = page.map((r) => ({
        reservationId: r.id,
        customerId: r.customerId,
        customerEmail: r.customerEmail,
        customerName: r.customerName,
        shopId: r.shopId,
        offerId: r.offerId,
        quantity: r.quantity,
        completedAt: (r.pickedUpAt ?? r.updatedAt).toISOString(),
      }));

      const last = page.length ? page[page.length - 1] : null;
      const nextCursor = last
        ? encodeCursor(last.pickedUpAt ?? last.updatedAt, last.id)
        : null;

      res.json({
        data,
        pagination: {
          limit,
          nextCursor,
          hasMore,
        },
      });
    } catch (err) {
      next(err);
    }
  });

  /**
   * POST /internal/reservations/:id/republish
   * Republishes reservation.picked_up with the SAME deterministic eventId.
   */
  router.post('/reservations/:id/republish', async (req: Request, res: Response, next) => {
    try {
      const result = await ReservationService.republishPickedUp(req.params.id);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
