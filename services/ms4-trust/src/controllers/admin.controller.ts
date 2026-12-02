import { Request, Response, NextFunction } from 'express';
import path from 'path';
import axios from 'axios';
import { z } from 'zod';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
} from '@forsa/common';
import { prisma } from '../config/prisma';
import { config } from '../config/env';
import { publishTrustEvent } from '../messaging/rabbitmq.service';
import { suspendMerchant } from '../services/moderation.service';

const rejectMerchantSchema = z.object({
  reason: z.string().trim().min(5, 'Le motif de rejet doit contenir au moins 5 caractères.'),
});

const resolveReportSchema = z.object({
  status: z.enum(['RESOLVED', 'DISMISSED']).default('RESOLVED'),
  resolutionNote: z.string().trim().max(1000).optional(),
});

const suspendAccountSchema = z.object({
  reason: z.string().trim().min(5, 'Le motif de suspension est requis.').default('ADMIN_MANUAL_SUSPENSION'),
});

const decideDateCheckSchema = z.object({
  decision: z.enum(['APPROVE', 'REJECT']),
  note: z.string().trim().max(1000).optional(),
});

const moderateOfferSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(1000).optional(),
});

const moderateReviewSchema = z.object({
  reason: z.string().trim().max(500).optional(),
});

export class AdminController {
  public static async getDashboard(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const [
        pendingMerchants,
        approvedMerchants,
        suspendedMerchants,
        openReports,
        manualDateChecks,
        totalReviews,
        recentLogs,
        reportGroups,
      ] = await Promise.all([
        prisma.verificationRequest.count({ where: { status: 'PENDING' } }),
        prisma.verificationRequest.count({ where: { status: 'APPROVED' } }),
        prisma.verificationRequest.count({ where: { status: 'SUSPENDED' } }),
        prisma.report.count({ where: { status: 'OPEN' } }),
        prisma.dateCheck.count({ where: { status: 'MANUAL_REVIEW' } }),
        prisma.review.count(),
        prisma.moderationLog.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        prisma.report.groupBy({
          by: ['shopId'],
          _count: { id: true },
          orderBy: { _count: { id: 'desc' } },
          take: 10,
        }),
      ]);

      res.json({
        kpis: {
          pendingMerchants,
          approvedMerchants,
          suspendedMerchants,
          openReports,
          manualDateChecks,
          totalReviews,
          suspensionThreshold: config.reportSuspensionThreshold,
        },
        shopReportCounts: reportGroups.map((g) => ({
          shopId: g.shopId,
          distinctReportsCount: g._count.id,
        })),
        recentLogs,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async listMerchants(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rawStatus = String(req.query.status || 'all').toUpperCase();
      const validStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'];
      const where = validStatuses.includes(rawStatus)
        ? { status: rawStatus as any }
        : {};

      const merchants = await prisma.verificationRequest.findMany({
        where,
        orderBy: { createdAt: 'desc' },
      });

      const reportCounts = await prisma.report.groupBy({
        by: ['shopId'],
        where: { shopId: { in: merchants.map((m) => m.shopId) } },
        _count: { id: true },
      });
      const countMap = new Map(reportCounts.map((r) => [r.shopId, r._count.id]));

      res.json({
        merchants: merchants.map((m) => ({
          ...m,
          distinctReportsCount: countMap.get(m.shopId) ?? 0,
          suspensionThreshold: config.reportSuspensionThreshold,
        })),
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getMerchantDetails(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const shopId = req.params.id;
      const merchant = await prisma.verificationRequest.findUnique({
        where: { shopId },
      });

      if (!merchant) {
        throw new NotFoundError('Dossier commerçant introuvable.');
      }

      const [reports, sanctions, rating, logs] = await Promise.all([
        prisma.report.findMany({
          where: { shopId },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.sanction.findMany({
          where: { targetId: shopId },
          orderBy: { createdAt: 'desc' },
        }),
        prisma.shopRating.findUnique({ where: { shopId } }),
        prisma.moderationLog.findMany({
          where: { targetId: shopId },
          orderBy: { createdAt: 'desc' },
          take: 15,
        }),
      ]);

      res.json({
        merchant: {
          ...merchant,
          distinctReportsCount: reports.length,
          suspensionThreshold: config.reportSuspensionThreshold,
        },
        rating: rating ?? { shopId, averageRating: 0, totalReviews: 0 },
        reports,
        sanctions,
        logs,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async getMerchantDocuments(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const shopId = req.params.id;
      const merchant = await prisma.verificationRequest.findUnique({
        where: { shopId },
      });

      try {
        const response = await axios.get<{ documents: any[] }>(
          `${config.ms1BaseUrl}/api/shops/${shopId}/documents`,
          {
            headers: {
              Authorization: req.headers.authorization || '',
            },
            timeout: 4000,
          }
        );
        res.json({
          source: 'ms1',
          shopId,
          documents: response.data?.documents ?? [],
        });
        return;
      } catch {
        if (!merchant) {
          throw new NotFoundError('Dossier commerçant introuvable.');
        }
        res.json({
          source: 'ms4_snapshot',
          shopId,
          documents: Array.isArray(merchant.documents) ? merchant.documents : [],
        });
      }
    } catch (err) {
      next(err);
    }
  }

  public static async downloadMerchantDocument(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const shopId = req.params.id;
      const filename = path.basename(req.params.filename);

      const response = await axios.get(
        `${config.ms1BaseUrl}/api/shops/${shopId}/documents/${encodeURIComponent(filename)}`,
        {
          headers: {
            Authorization: req.headers.authorization || '',
          },
          responseType: 'stream',
          timeout: 8000,
        }
      );

      const contentType = response.headers['content-type'];
      if (typeof contentType === 'string') {
        res.setHeader('Content-Type', contentType);
      }
      const contentDisposition = response.headers['content-disposition'];
      if (typeof contentDisposition === 'string') {
        res.setHeader('Content-Disposition', contentDisposition);
      }
      response.data.pipe(res);
    } catch (err: any) {
      if (err?.response?.status === 404) {
        next(new NotFoundError('Document introuvable sur MS1.'));
        return;
      }
      next(err);
    }
  }

  public static async approveMerchant(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const shopId = req.params.id;
      const existing = await prisma.verificationRequest.findUnique({
        where: { shopId },
      });

      if (!existing) {
        throw new NotFoundError('Dossier commerçant introuvable.');
      }

      const now = new Date();
      const updated = await prisma.verificationRequest.update({
        where: { shopId },
        data: {
          status: 'APPROVED',
          rejectionReason: null,
          decidedBy: adminId,
          decidedAt: now,
        },
      });

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: 'MERCHANT_APPROVED',
          targetType: 'SHOP',
          targetId: shopId,
        },
      });

      await publishTrustEvent('merchant.approved', {
        shopId,
        userId: updated.userId,
        merchantId: updated.userId,
        adminId,
        decidedAt: now.toISOString(),
      });

      res.json({ merchant: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async rejectMerchant(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const parsed = rejectMerchantSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const shopId = req.params.id;
      const existing = await prisma.verificationRequest.findUnique({
        where: { shopId },
      });

      if (!existing) {
        throw new NotFoundError('Dossier commerçant introuvable.');
      }

      const now = new Date();
      const updated = await prisma.verificationRequest.update({
        where: { shopId },
        data: {
          status: 'REJECTED',
          rejectionReason: parsed.data.reason,
          decidedBy: adminId,
          decidedAt: now,
        },
      });

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: 'MERCHANT_REJECTED',
          targetType: 'SHOP',
          targetId: shopId,
          reason: parsed.data.reason,
        },
      });

      await publishTrustEvent('merchant.rejected', {
        shopId,
        userId: updated.userId,
        merchantId: updated.userId,
        adminId,
        reason: parsed.data.reason,
        decidedAt: now.toISOString(),
      });

      res.json({ merchant: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async listReports(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rawStatus = String(req.query.status || 'all').toUpperCase();
      const validStatuses = ['OPEN', 'RESOLVED', 'DISMISSED'];
      const shopId = req.query.shopId ? String(req.query.shopId) : undefined;

      const where: any = {};
      if (validStatuses.includes(rawStatus)) {
        where.status = rawStatus;
      }
      if (shopId) {
        where.shopId = shopId;
      }

      const reports = await prisma.report.findMany({
        where,
        orderBy: { createdAt: 'desc' },
      });

      const shopIds = [...new Set(reports.map((r) => r.shopId))];
      const [counts, merchants] = await Promise.all([
        prisma.report.groupBy({
          by: ['shopId'],
          where: { shopId: { in: shopIds } },
          _count: { id: true },
        }),
        prisma.verificationRequest.findMany({
          where: { shopId: { in: shopIds } },
          select: { shopId: true, shopName: true, status: true },
        }),
      ]);

      const countMap = new Map(counts.map((c) => [c.shopId, c._count.id]));
      const shopMap = new Map(merchants.map((m) => [m.shopId, m]));

      res.json({
        reports: reports.map((r) => ({
          ...r,
          shopName: shopMap.get(r.shopId)?.shopName ?? r.shopId,
          shopStatus: shopMap.get(r.shopId)?.status ?? 'UNKNOWN',
          distinctReportsCount: countMap.get(r.shopId) ?? 1,
          suspensionThreshold: config.reportSuspensionThreshold,
        })),
      });
    } catch (err) {
      next(err);
    }
  }

  public static async resolveReport(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const parsed = resolveReportSchema.safeParse(req.body || {});
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const report = await prisma.report.findUnique({
        where: { id: req.params.id },
      });

      if (!report) {
        throw new NotFoundError('Signalement introuvable.');
      }

      const updated = await prisma.report.update({
        where: { id: report.id },
        data: {
          status: parsed.data.status,
          resolutionNote: parsed.data.resolutionNote,
          resolvedBy: adminId,
          resolvedAt: new Date(),
        },
      });

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action:
            parsed.data.status === 'DISMISSED'
              ? 'REPORT_DISMISSED'
              : 'REPORT_RESOLVED',
          targetType: 'REPORT',
          targetId: report.id,
          reason: parsed.data.resolutionNote,
        },
      });

      res.json({ report: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async listUsers(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const [merchants, reservations, sanctions] = await Promise.all([
        prisma.verificationRequest.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.eligibleReservation.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.sanction.findMany({ where: { active: true } }),
      ]);

      const activeSanctionMap = new Map(sanctions.map((s) => [s.targetId, s]));
      const usersMap = new Map<string, any>();

      for (const m of merchants) {
        usersMap.set(m.userId, {
          userId: m.userId,
          role: 'MERCHANT',
          shopId: m.shopId,
          name: m.shopName,
          email: null,
          status: m.status,
          activeSanction: activeSanctionMap.get(m.shopId) ?? activeSanctionMap.get(m.userId) ?? null,
        });
      }

      for (const r of reservations) {
        if (!usersMap.has(r.customerId)) {
          const sanction = activeSanctionMap.get(r.customerId);
          usersMap.set(r.customerId, {
            userId: r.customerId,
            role: 'CUSTOMER',
            shopId: null,
            name: r.customerName || 'Client FORSA',
            email: r.customerEmail || null,
            status: sanction ? 'SUSPENDED' : 'ACTIVE',
            activeSanction: sanction ?? null,
          });
        }
      }

      res.json({ users: [...usersMap.values()] });
    } catch (err) {
      next(err);
    }
  }

  public static async suspendAccount(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const parsed = suspendAccountSchema.safeParse(req.body || {});
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const targetId = req.params.id;
      const byShopOrUser = await prisma.verificationRequest.findFirst({
        where: {
          OR: [{ shopId: targetId }, { userId: targetId }],
        },
      });

      if (!byShopOrUser) {
        // Customer or non-shop account suspension
        await prisma.sanction.create({
          data: {
            targetType: 'ACCOUNT',
            targetId,
            userId: targetId,
            type: 'ACCOUNT_SUSPENSION',
            reason: parsed.data.reason,
            automatic: false,
            issuedBy: adminId,
            active: true,
          },
        });
        await prisma.moderationLog.create({
          data: {
            actorId: adminId,
            actorRole: 'ADMIN',
            action: 'ACCOUNT_SUSPENDED',
            targetType: 'ACCOUNT',
            targetId,
            reason: parsed.data.reason,
          },
        });
        res.json({
          message: 'Compte utilisateur suspendu.',
          targetId,
          alreadySuspended: false,
        });
        return;
      }

      const totalReports = await prisma.report.count({
        where: { shopId: byShopOrUser.shopId },
      });

      const result = await suspendMerchant({
        shopId: byShopOrUser.shopId,
        reason: parsed.data.reason,
        actorId: adminId,
        actorRole: 'ADMIN',
        automatic: false,
        totalReports,
      });

      res.json({
        message: result.alreadySuspended
          ? 'Boutique déjà suspendue.'
          : 'Compte / boutique suspendu avec succès.',
        ...result,
      });
    } catch (err) {
      next(err);
    }
  }

  public static async reactivateAccount(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const targetId = req.params.id;
      const existing = await prisma.verificationRequest.findFirst({
        where: {
          OR: [{ shopId: targetId }, { userId: targetId }],
        },
      });

      const now = new Date();
      if (!existing) {
        await prisma.sanction.updateMany({
          where: { targetId, active: true },
          data: { active: false, liftedBy: adminId, liftedAt: now },
        });
        await prisma.moderationLog.create({
          data: {
            actorId: adminId,
            actorRole: 'ADMIN',
            action: 'ACCOUNT_REACTIVATED',
            targetType: 'ACCOUNT',
            targetId,
          },
        });
        res.json({ message: 'Compte réactivé.', targetId });
        return;
      }

      const updated = await prisma.verificationRequest.update({
        where: { shopId: existing.shopId },
        data: {
          status: 'APPROVED',
          rejectionReason: null,
          decidedBy: adminId,
          decidedAt: now,
        },
      });

      await prisma.sanction.updateMany({
        where: { targetId: existing.shopId, active: true },
        data: { active: false, liftedBy: adminId, liftedAt: now },
      });

      await prisma.sanction.create({
        data: {
          targetType: 'SHOP',
          targetId: existing.shopId,
          userId: existing.userId,
          type: 'REACTIVATION',
          reason: 'ADMIN_REACTIVATION',
          automatic: false,
          issuedBy: adminId,
          active: false,
        },
      });

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: 'MERCHANT_REACTIVATED',
          targetType: 'SHOP',
          targetId: existing.shopId,
        },
      });

      await publishTrustEvent('merchant.reactivated', {
        shopId: existing.shopId,
        userId: existing.userId,
        merchantId: existing.userId,
        adminId,
        reactivatedAt: now.toISOString(),
      });

      res.json({ merchant: updated });
    } catch (err) {
      next(err);
    }
  }

  public static async listOffersForModeration(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const dateChecks = await prisma.dateCheck.findMany({
        orderBy: { createdAt: 'desc' },
      });

      res.json({ offers: dateChecks });
    } catch (err) {
      next(err);
    }
  }

  public static async moderateOffer(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const parsed = moderateOfferSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const offerId = req.params.id;
      const existing = await prisma.dateCheck.findFirst({
        where: { OR: [{ offerId }, { id: offerId }] },
      });

      const approved = parsed.data.action === 'APPROVE';
      const todayStr = new Date().toISOString().slice(0, 10);

      if (
        approved &&
        existing &&
        (existing.result === 'EXPIRED_DATE' ||
          (existing.typedDate && existing.typedDate < todayStr) ||
          (existing.extractedDate && existing.extractedDate < todayStr))
      ) {
        throw new ConflictError(
          'Impossible d’approuver une offre dont la date de péremption est déjà expirée.'
        );
      }

      const now = new Date();
      let updated = existing;
      if (existing) {
        updated = await prisma.dateCheck.update({
          where: { id: existing.id },
          data: {
            status: approved ? 'APPROVED' : 'REJECTED',
            result: approved ? 'MATCH' : 'MISMATCH',
            decidedBy: adminId,
            decisionNote: parsed.data.reason,
            decidedAt: now,
          },
        });
      }

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: approved ? 'OFFER_APPROVED' : 'OFFER_REJECTED',
          targetType: 'OFFER',
          targetId: existing?.offerId ?? offerId,
          reason: parsed.data.reason,
        },
      });

      if (approved) {
        await publishTrustEvent('offer.date_verified', {
          offerId: existing?.offerId ?? offerId,
          shopId: existing?.shopId ?? 'unknown',
          result: 'MATCH',
          confidence: existing?.confidence ?? 1,
          extractedDate: existing?.extractedDate ?? existing?.typedDate ?? null,
          typedDate: existing?.typedDate ?? '',
          verified: true,
        });
      } else {
        await publishTrustEvent('offer.date_verified.rejected', {
          offerId: existing?.offerId ?? offerId,
          shopId: existing?.shopId ?? 'unknown',
          result: 'MISMATCH',
          confidence: existing?.confidence ?? 1,
          extractedDate: existing?.extractedDate ?? null,
          typedDate: existing?.typedDate ?? '',
          verified: false,
          rejectionReason:
            parsed.data.reason || 'Offre refusée par la modération administrateur.',
        });
      }

      res.json({ offer: updated ?? { offerId, status: approved ? 'APPROVED' : 'REJECTED' } });
    } catch (err) {
      next(err);
    }
  }

  public static async listReviews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const shopId = req.query.shopId ? String(req.query.shopId) : undefined;
      const reviews = await prisma.review.findMany({
        where: shopId ? { shopId } : {},
        orderBy: { createdAt: 'desc' },
      });

      res.json({ reviews });
    } catch (err) {
      next(err);
    }
  }

  public static async deleteReview(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const parsed = moderateReviewSchema.safeParse(req.body || {});
      const reviewId = req.params.id;
      const existing = await prisma.review.findUnique({ where: { id: reviewId } });
      if (!existing) {
        throw new NotFoundError('Avis introuvable.');
      }

      await prisma.review.delete({ where: { id: reviewId } });

      const aggregate = await prisma.review.aggregate({
        where: { shopId: existing.shopId },
        _avg: { rating: true },
        _count: { id: true },
      });

      const averageRating = Number((aggregate._avg.rating ?? 0).toFixed(2));
      const totalReviews = aggregate._count.id;

      await prisma.shopRating.upsert({
        where: { shopId: existing.shopId },
        update: { averageRating, totalReviews },
        create: { shopId: existing.shopId, averageRating, totalReviews },
      });

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: 'REVIEW_REMOVED',
          targetType: 'REVIEW',
          targetId: reviewId,
          reason: parsed.success ? parsed.data.reason : undefined,
        },
      });

      await publishTrustEvent('shop.rating_updated', {
        shopId: existing.shopId,
        averageRating,
        totalReviews,
      });

      res.json({
        deleted: true,
        reviewId,
        summary: { shopId: existing.shopId, averageRating, totalReviews },
      });
    } catch (err) {
      next(err);
    }
  }

  public static async listDateChecks(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const rawStatus = String(req.query.status || 'manual').toLowerCase();
      let statusFilter: any = undefined;

      if (rawStatus === 'manual') statusFilter = 'MANUAL_REVIEW';
      else if (rawStatus === 'pending') statusFilter = 'PENDING';
      else if (rawStatus === 'approved') statusFilter = 'APPROVED';
      else if (rawStatus === 'rejected') statusFilter = 'REJECTED';
      else if (rawStatus === 'auto') statusFilter = 'AUTO_DECIDED';

      const dateChecks = await prisma.dateCheck.findMany({
        where: statusFilter ? { status: statusFilter } : {},
        orderBy: { createdAt: 'desc' },
      });

      res.json({ dateChecks });
    } catch (err) {
      next(err);
    }
  }

  public static async decideDateCheck(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const adminId = req.user?.sub;
      if (!adminId) throw new UnauthorizedError();

      const parsed = decideDateCheckSchema.safeParse(req.body);
      if (!parsed.success) {
        throw new BadRequestError(
          parsed.error.errors.map((e) => e.message).join(', '),
          parsed.error.errors
        );
      }

      const idOrOfferId = req.params.id;
      const existing = await prisma.dateCheck.findFirst({
        where: {
          OR: [{ id: idOrOfferId }, { offerId: idOrOfferId }],
        },
      });

      if (!existing) {
        throw new NotFoundError('Vérification de date OCR introuvable.');
      }

      const approved = parsed.data.decision === 'APPROVE';
      const todayStr = new Date().toISOString().slice(0, 10);

      // Guard: manual approval of an expired date MUST return 409 Conflict
      if (
        approved &&
        (existing.result === 'EXPIRED_DATE' ||
          (existing.typedDate && existing.typedDate < todayStr) ||
          (existing.extractedDate && existing.extractedDate < todayStr))
      ) {
        throw new ConflictError(
          'Impossible d’approuver manuellement une offre dont la date de péremption est expirée.'
        );
      }

      const now = new Date();
      const updated = await prisma.dateCheck.update({
        where: { id: existing.id },
        data: {
          status: approved ? 'APPROVED' : 'REJECTED',
          result: approved ? 'MATCH' : 'MISMATCH',
          decidedBy: adminId,
          decisionNote: parsed.data.note,
          decidedAt: now,
        },
      });

      await prisma.moderationLog.create({
        data: {
          actorId: adminId,
          actorRole: 'ADMIN',
          action: approved ? 'OCR_APPROVED' : 'OCR_REJECTED',
          targetType: 'DATE_CHECK',
          targetId: existing.offerId,
          reason: parsed.data.note,
        },
      });

      const eventPayload = {
        offerId: existing.offerId,
        shopId: existing.shopId,
        result: updated.result,
        confidence: updated.confidence ?? 1,
        extractedDate: updated.extractedDate ?? updated.typedDate,
        typedDate: updated.typedDate,
      };

      if (approved) {
        await publishTrustEvent('offer.date_verified', {
          ...eventPayload,
          verified: true,
        });
      } else {
        await publishTrustEvent('offer.date_verified.rejected', {
          ...eventPayload,
          verified: false,
          rejectionReason:
            parsed.data.note || 'Date de péremption refusée par la modération.',
        });
      }

      res.json({ dateCheck: updated });
    } catch (err) {
      next(err);
    }
  }
}
