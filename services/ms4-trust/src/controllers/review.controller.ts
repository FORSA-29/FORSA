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

      const review = await prisma.review.create({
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

      const aggregate = await prisma.review.aggregate({
        where: { shopId },
        _avg: { rating: true },
        _count: { id: true },
      });

      const averageRating = Number((aggregate._avg.rating ?? rating).toFixed(2));
      const totalReviews = aggregate._count.id;

      await prisma.shopRating.upsert({
        where: { shopId },
        update: { averageRating, totalReviews },
        create: { shopId, averageRating, totalReviews },
      });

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
        review,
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
        reviews,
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

      let shopId = req.user?.shopId || (req.query.shopId ? String(req.query.shopId) : '');
      if (!shopId) {
        const dossier = await prisma.verificationRequest.findFirst({
          where: { userId },
          select: { shopId: true },
        });
        shopId = dossier?.shopId || '';
      }

      if (!shopId) {
        throw new NotFoundError('Aucune boutique associée à ce compte commerçant.');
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
        reviews,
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
          where: { customerId, shopId, pickedUp: true },
          orderBy: { completedAt: 'desc' },
        }),
        prisma.review.findMany({
          where: { customerId, shopId },
          select: { reservationId: true },
        }),
        prisma.report.findUnique({
          where: { reporterId_shopId: { reporterId: customerId, shopId } },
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
