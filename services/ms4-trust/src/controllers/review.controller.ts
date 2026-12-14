import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '@forsa/common';
import { prisma } from '../config/prisma';
import { publishTrustEvent } from '../messaging/rabbitmq.service';

const createReviewSchema = z.object({
  shopId: z.string().min(1, 'shopId est requis.'),
  offerId: z.string().optional(),
  reservationId: z.string().optional(),
  rating: z.coerce.number().int().min(1, 'Note minimale : 1').max(5, 'Note maximale : 5'),
  comment: z.string().trim().max(1000, 'Commentaire limité à 1000 caractères.').optional(),
});

export function maskDisplayName(fullName?: string | null): string {
  const cleaned = (fullName || '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return 'Client FORSA';
  const parts = cleaned.split(' ');
  if (parts.length >= 2) {
    const first = parts[0];
    const lastInitial = parts[parts.length - 1].charAt(0).toUpperCase();
    return `${first} ${lastInitial}.`;
  }
  return `${parts[0].charAt(0).toUpperCase()}.`;
}

export class ReviewController {
  public static async createReview(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const customerId = req.user?.sub;
      if (!customerId) throw new UnauthorizedError();

      const parsed = createReviewSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const { shopId, offerId, reservationId, rating, comment } = parsed.data;

      const eligibleList = await prisma.eligibleReservation.findMany({
        where: {
          customerId,
          shopId,
          pickedUp: true,
          status: 'PICKED_UP',
          ...(reservationId ? { reservationId } : {}),
        },
        orderBy: { completedAt: 'desc' },
      });

      if (eligibleList.length === 0) {
        throw new ForbiddenError(
          'Vous devez avoir retiré une commande dans cette boutique pour publier un avis.'
        );
      }

      const existingReviews = await prisma.review.findMany({
        where: {
          customerId,
          reservationId: { in: eligibleList.map((e) => e.reservationId) },
        },
        select: { reservationId: true },
      });
      const reviewedIds = new Set(existingReviews.map((r) => r.reservationId));
      const targetReservation = eligibleList.find(
        (e) => !reviewedIds.has(e.reservationId)
      );

      if (!targetReservation) {
        throw new ConflictError(
          'Un avis a déjà été publié pour votre retrait dans cette boutique.'
        );
      }

      let review: any;
      let averageRating = rating;
      let totalReviews = 1;

      try {
        const txResult = await prisma.$transaction(async (tx) => {
          const created = await tx.review.create({
            data: {
              reservationId: targetReservation.reservationId,
              customerId,
              customerName:
                targetReservation.customerName ||
                (req.user as any)?.fullName ||
                req.user?.email?.split('@')[0] ||
                'Client FORSA',
              shopId,
              offerId: offerId || targetReservation.offerId,
              rating,
              comment: comment || null,
            },
          });

          const aggregate = await tx.review.aggregate({
            where: { shopId },
            _avg: { rating: true },
            _count: { id: true },
          });

          const avg = Number((aggregate._avg.rating ?? rating).toFixed(2));
          const count = aggregate._count.id;

          await tx.shopRating.upsert({
            where: { shopId },
            update: { averageRating: avg, totalReviews: count },
            create: { shopId, averageRating: avg, totalReviews: count },
          });

          return { created, avg, count };
        });

        review = txResult.created;
        averageRating = txResult.avg;
        totalReviews = txResult.count;
      } catch (err: any) {
        if (err?.code === 'P2002') {
          throw new ConflictError(
            'Un avis a déjà été publié pour cette réservation.'
          );
        }
        throw err;
      }

      await publishTrustEvent('review.created', {
        reviewId: review.id,
        shopId,
        offerId: review.offerId,
        customerId,
        rating,
        createdAt: review.createdAt.toISOString(),
      });

      await publishTrustEvent('shop.rating_updated', {
        shopId,
        averageRating,
        totalReviews,
      });

      res.status(201).json({
        review: {
          id: review.id,
          rating: review.rating,
          comment: review.comment,
          createdAt: review.createdAt,
          displayName: maskDisplayName(review.customerName),
        },
        summary: { shopId, averageRating, totalReviews },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getShopReviews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const shopId = String(req.query.shopId || '').trim();
      if (!shopId) {
        throw new BadRequestError('Le paramètre query shopId est requis.');
      }

      const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
      const limit = Math.min(
        50,
        Math.max(1, Number.parseInt(String(req.query.limit || '10'), 10) || 10)
      );

      const [reviews, total, ratingSummary] = await Promise.all([
        prisma.review.findMany({
          where: { shopId },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        }),
        prisma.review.count({ where: { shopId } }),
        prisma.shopRating.findUnique({ where: { shopId } }),
      ]);

      res.json({
        reviews: reviews.map((r) => ({
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.createdAt,
          displayName: maskDisplayName(r.customerName),
        })),
        summary: {
          shopId,
          averageRating: ratingSummary?.averageRating ?? 0,
          totalReviews: ratingSummary?.totalReviews ?? total,
        },
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getMyReviews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const customerId = req.user?.sub;
      if (!customerId) throw new UnauthorizedError();

      const reviews = await prisma.review.findMany({
        where: { customerId },
        orderBy: { createdAt: 'desc' },
      });

      res.json({ reviews });
    } catch (err) {
      next(err);
    }
  }

  public static async getMyShopReviews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = req.user?.sub;
      if (!userId) throw new UnauthorizedError();

      const isAdmin = req.user?.role?.toUpperCase() === 'ADMIN';
      const requestedShopId = req.query.shopId ? String(req.query.shopId).trim() : '';

      const dossier = req.user?.shopId
        ? await prisma.verificationRequest.findUnique({
            where: { shopId: req.user.shopId },
            select: { shopId: true, status: true, suspendedAt: true },
          })
        : await prisma.verificationRequest.findFirst({
            where: { userId },
            select: { shopId: true, status: true, suspendedAt: true },
          });

      const ownShopId = req.user?.shopId || dossier?.shopId || '';
      let shopId = ownShopId;

      if (isAdmin && requestedShopId) {
        shopId = requestedShopId;
      } else if (requestedShopId && ownShopId && requestedShopId !== ownShopId) {
        throw new ForbiddenError(
          'Vous ne pouvez consulter que les avis de votre propre boutique.'
        );
      }

      if (!shopId) {
        throw new NotFoundError('Aucune boutique associée à ce compte commerçant.');
      }

      if (!isAdmin) {
        if (!dossier || dossier.suspendedAt || dossier.status !== 'APPROVED') {
          throw new ForbiddenError(
            'Votre boutique doit être approuvée et active pour consulter les avis reçus.'
          );
        }
      }

      const [reviews, ratingSummary] = await Promise.all([
        prisma.review.findMany({
          where: { shopId },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.shopRating.findUnique({ where: { shopId } }),
      ]);

      const breakdown = [5, 4, 3, 2, 1].map((stars) => ({
        stars,
        count: reviews.filter((r) => r.rating === stars).length,
      }));

      res.json({
        shopId,
        reviews: reviews.map((r) => ({
          id: r.id,
          rating: r.rating,
          comment: r.comment,
          createdAt: r.createdAt,
          displayName: maskDisplayName(r.customerName),
        })),
        summary: {
          shopId,
          averageRating: ratingSummary?.averageRating ?? 0,
          totalReviews: ratingSummary?.totalReviews ?? reviews.length,
        },
        breakdown,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async checkEligibility(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const customerId = req.user?.sub;
      if (!customerId) throw new UnauthorizedError();

      const shopId = String(req.query.shopId || '').trim();
      if (!shopId) {
        throw new BadRequestError('Le paramètre query shopId est requis.');
      }

      const [pickedUpReservations, existingReviews, existingReport] = await Promise.all([
        prisma.eligibleReservation.findMany({
          where: { customerId, shopId, pickedUp: true, status: 'PICKED_UP' },
          orderBy: { completedAt: 'desc' },
        }),
        prisma.review.findMany({
          where: { customerId, shopId },
          select: { reservationId: true },
        }),
        prisma.report.findFirst({
          where: { reporterId: customerId, shopId, status: 'OPEN' },
          select: { id: true, status: true },
        }),
      ]);

      const reviewedSet = new Set(existingReviews.map((r) => r.reservationId));
      const availableForReview = pickedUpReservations.filter(
        (r) => !reviewedSet.has(r.reservationId)
      );

      res.json({
        shopId,
        hasPickedUp: pickedUpReservations.length > 0,
        canReview: availableForReview.length > 0,
        canReport: pickedUpReservations.length > 0 && !existingReport,
        alreadyReported: Boolean(existingReport),
        eligibleReservationIds: availableForReview.map((r) => r.reservationId),
      });
    } catch (err) {
      next(err);
    }
  }
}
