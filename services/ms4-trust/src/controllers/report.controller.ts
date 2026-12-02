import { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { z } from 'zod';
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} from '@forsa/common';
import { prisma } from '../config/prisma';
import { config } from '../config/env';
import { suspendMerchant } from '../services/moderation.service';

const createReportSchema = z.object({
  shopId: z.string().min(1, 'shopId est requis.'),
  offerId: z.string().optional(),
  reservationId: z.string().optional(),
  reason: z.enum([
    'EXPIRED_PRODUCT',
    'SPOILED_FOOD',
    'SHOP_CLOSED',
    'WRONG_QUANTITY',
    'HYGIENE_ISSUE',
    'MISLEADING_OFFER',
    'OTHER',
  ]),
  description: z
    .string()
    .trim()
    .min(10, 'Veuillez décrire l’anomalie (minimum 10 caractères).')
    .max(2000),
});

export class ReportController {
  public static async createReport(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const reporterId = req.user?.sub;
      if (!reporterId) throw new UnauthorizedError();

      const parsed = createReportSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const { shopId, offerId, reservationId, reason, description } = parsed.data;

      // Verify customer actually completed a pickup at this shop (decisions.md §3)
      const eligible = await prisma.eligibleReservation.findFirst({
        where: {
          customerId: reporterId,
          shopId,
          pickedUp: true,
          ...(reservationId ? { reservationId } : {}),
        },
        orderBy: { completedAt: 'desc' },
      });

      if (!eligible) {
        throw new ForbiddenError(
          'Seuls les clients ayant effectué et validé un retrait chez ce commerçant peuvent soumettre un signalement.'
        );
      }

      // Enforce 1 report per distinct customer per shop so threshold counts distinct buyers
      const existing = await prisma.report.findUnique({
        where: {
          reporterId_shopId: {
            reporterId,
            shopId,
          },
        },
      });

      if (existing) {
        throw new ConflictError(
          'Vous avez déjà enregistré un signalement pour cette boutique.'
        );
      }

      const photoUrl = req.file
        ? `/api/reports/evidence/${req.file.filename}`
        : null;

      const report = await prisma.report.create({
        data: {
          shopId,
          offerId: offerId || eligible.offerId,
          reservationId: reservationId || eligible.reservationId,
          reporterId,
          reporterEmail: req.user?.email || eligible.customerEmail,
          reporterName: (req.user as any)?.fullName || eligible.customerName,
          reason,
          description,
          photoUrl,
          status: 'OPEN',
        },
      });

      // Count distinct customer reports for this shop
      const distinctReportsCount = await prisma.report.count({
        where: { shopId },
      });

      let merchantAutoSuspended = false;
      if (distinctReportsCount >= config.reportSuspensionThreshold) {
        const suspension = await suspendMerchant({
          shopId,
          reason: 'THRESHOLD_EXCEEDED_5_REPORTS',
          actorId: 'SYSTEM',
          actorRole: 'SYSTEM',
          automatic: true,
          totalReports: distinctReportsCount,
        });
        merchantAutoSuspended = !suspension.alreadySuspended;
      }

      res.status(201).json({
        report,
        distinctReportsCount,
        suspensionThreshold: config.reportSuspensionThreshold,
        merchantAutoSuspended,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getMyReports(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const reporterId = req.user?.sub;
      if (!reporterId) throw new UnauthorizedError();

      const reports = await prisma.report.findMany({
        where: { reporterId },
        orderBy: { createdAt: 'desc' },
      });

      res.json({ reports });
    } catch (err) {
      next(err);
    }
  }

  public static async getEvidenceFile(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const safeName = path.basename(req.params.filename);
      const filePath = path.join(config.uploadDir, safeName);
      if (!fs.existsSync(filePath)) {
        throw new NotFoundError('Preuve introuvable.');
      }
      res.sendFile(filePath);
    } catch (err) {
      next(err);
    }
  }
}
