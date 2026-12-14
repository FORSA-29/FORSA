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
import { publishTrustEvent } from '../messaging/rabbitmq.service';
import { persistValidatedEvidence } from '../middleware/upload.middleware';
import {
  MerchantSuspendedEventPayload,
  suspendMerchantInTx,
} from '../services/moderation.service';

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
    let savedFilePath: string | null = null;
    try {
      const reporterId = req.user?.sub;
      if (!reporterId) throw new UnauthorizedError();

      // 1. Validate request body BEFORE persisting any uploaded file
      const parsed = createReportSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const { shopId, offerId, reservationId, reason, description } = parsed.data;

      // 2. Verify customer pickup eligibility BEFORE persisting any uploaded file
      const eligible = await prisma.eligibleReservation.findFirst({
        where: {
          customerId: reporterId,
          shopId,
          pickedUp: true,
          status: 'PICKED_UP',
          ...(reservationId ? { reservationId } : {}),
        },
        orderBy: { completedAt: 'desc' },
      });

      if (!eligible) {
        throw new ForbiddenError(
          'Seuls les clients ayant effectué et validé un retrait chez ce commerçant peuvent soumettre un signalement.'
        );
      }

      // 3. Validate magic bytes and persist file with generated safe filename
      let photoUrl: string | null = null;
      if (req.file?.buffer) {
        const persisted = await persistValidatedEvidence(req.file.buffer);
        savedFilePath = persisted.filePath;
        photoUrl = `/api/reports/evidence/${persisted.filename}`;
      }

      let pendingSuspensionEvent: MerchantSuspendedEventPayload | null = null;

      const { report, distinctReportsCount, merchantAutoSuspended } =
        await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${shopId}))`;

          const existingOpen = await tx.report.findFirst({
            where: {
              reporterId,
              shopId,
              status: 'OPEN',
            },
          });

          if (existingOpen) {
            throw new ConflictError(
              'Vous avez déjà un signalement en cours pour cette boutique.'
            );
          }

          const createdReport = await tx.report.create({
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

          const lastReactivation = await tx.sanction.findFirst({
            where: { targetId: shopId, type: 'REACTIVATION' },
            orderBy: { createdAt: 'desc' },
          });

          const distinctReporters = await tx.report.groupBy({
            by: ['reporterId'],
            where: {
              shopId,
              status: 'OPEN',
              ...(lastReactivation
                ? { createdAt: { gt: lastReactivation.createdAt } }
                : {}),
            },
          });

          const distinctCount = distinctReporters.length;
          let autoSuspended = false;

          if (distinctCount >= config.reportSuspensionThreshold) {
            const suspension = await suspendMerchantInTx(tx, {
              shopId,
              reason: 'THRESHOLD_EXCEEDED_5_REPORTS',
              actorId: 'SYSTEM',
              actorRole: 'SYSTEM',
              automatic: true,
              totalReports: distinctCount,
            });
            autoSuspended = !suspension.alreadySuspended;
            pendingSuspensionEvent = suspension.eventPayload;
          }

          return {
            report: createdReport,
            distinctReportsCount: distinctCount,
            merchantAutoSuspended: autoSuspended,
          };
        });

      if (pendingSuspensionEvent) {
        await publishTrustEvent('merchant.suspended', pendingSuspensionEvent);
      }

      res.status(201).json({
        report,
        distinctReportsCount,
        suspensionThreshold: config.reportSuspensionThreshold,
        merchantAutoSuspended,
      });
    } catch (err) {
      // Remove orphan file if transaction or downstream validation failed
      if (savedFilePath) {
        await fs.promises.unlink(savedFilePath).catch(() => {});
      }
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
      const filePath = path.resolve(config.uploadDir, safeName);
      if (
        !filePath.startsWith(path.resolve(config.uploadDir) + path.sep) ||
        !fs.existsSync(filePath)
      ) {
        throw new NotFoundError('Preuve introuvable.');
      }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.sendFile(filePath);
    } catch (err) {
      next(err);
    }
  }
}
