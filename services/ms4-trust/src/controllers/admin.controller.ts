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
import { toAlgiersDateString } from '../services/ocr.service';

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

function parsePagination(query: Request['query']) {
  const page = Math.max(1, Number.parseInt(String(query.page || '1'), 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, Number.parseInt(String(query.limit || '20'), 10) || 20)
  );
  return { page, limit, skip: (page - 1) * limit };
}

function buildPaginationMeta(page: number, limit: number, total: number) {
  return {
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}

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
        prisma.verificationRequest.count({ where: { status: 'PENDING', suspendedAt: null } }),
        prisma.verificationRequest.count({ where: { status: 'APPROVED', suspendedAt: null } }),
        prisma.verificationRequest.count({
          where: { OR: [{ suspendedAt: { not: null } }, { status: 'SUSPENDED' }] },
        }),
        prisma.report.count({ where: { status: 'OPEN' } }),
        prisma.dateCheck.count({ where: { status: 'MANUAL_REVIEW' } }),
        prisma.review.count(),
        prisma.moderationLog.findMany({
          orderBy: { createdAt: 'desc' },
          take: 20,
        }),
        prisma.report.groupBy({
          by: ['shopId'],
          where: { status: 'OPEN' },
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
      const { page, limit, skip } = parsePagination(req.query);
      const rawStatus = String(req.query.status || 'all').toUpperCase();
      let where: any = {};
      if (rawStatus === 'SUSPENDED') {
        where = { OR: [{ suspendedAt: { not: null } }, { status: 'SUSPENDED' }] };
      } else if (['PENDING', 'APPROVED', 'REJECTED'].includes(rawStatus)) {
        where = { status: rawStatus as any, suspendedAt: null };
      }

      const [merchants, total] = await Promise.all([
        prisma.verificationRequest.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.verificationRequest.count({ where }),
      ]);

      const reportCounts = await prisma.report.groupBy({
        by: ['shopId'],
        where: { shopId: { in: merchants.map((m) => m.shopId) }, status: 'OPEN' },
        _count: { id: true },
      });
      const countMap = new Map(reportCounts.map((r) => [r.shopId, r._count.id]));

      res.json({
        merchants: merchants.map((m) => ({
          ...m,
          isSuspended: Boolean(m.suspendedAt || m.status === 'SUSPENDED'),
          distinctReportsCount: countMap.get(m.shopId) ?? 0,
          suspensionThreshold: config.reportSuspensionThreshold,
        })),
        pagination: buildPaginationMeta(page, limit, total),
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

      const latestReactivation = sanctions.find((sanction) => sanction.type === 'REACTIVATION');
      const distinctReportsCount = new Set(
        reports
          .filter(
            (report) =>
              report.status === 'OPEN' &&
              (!latestReactivation || report.createdAt > latestReactivation.createdAt)
          )
          .map((report) => report.reporterId)
      ).size;

      res.json({
        merchant: {
          ...merchant,
          distinctReportsCount,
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

      if (existing.suspendedAt || existing.status !== 'PENDING') {
        throw new ConflictError(
          'Seul un dossier en attente (PENDING) non suspendu peut être approuvé.'
        );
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

      if (existing.suspendedAt || existing.status !== 'PENDING') {
        throw new ConflictError(
          'Seul un dossier en attente (PENDING) non suspendu peut être rejeté.'
        );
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
      const { page, limit, skip } = parsePagination(req.query);
      const rawStatus = String(req.query.status || 'all').toUpperCase();
      const validStatuses = ['OPEN', 'RESOLVED', 'DISMISSED', 'ARCHIVED'];
      const shopId = req.query.shopId ? String(req.query.shopId) : undefined;

      const where: any = {};
      if (validStatuses.includes(rawStatus)) {
        where.status = rawStatus;
      }
      if (shopId) {
        where.shopId = shopId;
      }

      const [reports, total] = await Promise.all([
        prisma.report.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.report.count({ where }),
      ]);

      const shopIds = [...new Set(reports.map((r) => r.shopId))];
      const [counts, merchants] = await Promise.all([
        prisma.report.groupBy({
          by: ['shopId'],
          where: { shopId: { in: shopIds }, status: 'OPEN' },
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
          distinctReportsCount: countMap.get(r.shopId) ?? 0,
          suspensionThreshold: config.reportSuspensionThreshold,
        })),
        pagination: buildPaginationMeta(page, limit, total),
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

      if (report.status !== 'OPEN') {
        throw new ConflictError(
          `Ce signalement a déjà été traité (statut actuel : ${report.status}).`
        );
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
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const [merchants, reservations, sanctions] = await Promise.all([
        prisma.verificationRequest.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.eligibleReservation.findMany({ orderBy: { createdAt: 'desc' } }),
        prisma.sanction.findMany({ where: { active: true } }),
      ]);

      const activeSanctionMap = new Map(sanctions.map((s) => [s.targetId, s]));
      const usersMap = new Map<string, any>();

      for (const m of merchants) {
        const isSuspended = Boolean(m.suspendedAt || m.status === 'SUSPENDED');
        usersMap.set(m.userId, {
          userId: m.userId,
          role: 'MERCHANT',
          shopId: m.shopId,
          name: m.shopName,
          email: null,
          status: isSuspended ? 'SUSPENDED' : m.status,
          suspendedAt: m.suspendedAt ?? null,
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

      const allUsers = [...usersMap.values()];
      res.json({
        users: allUsers.slice(skip, skip + limit),
        pagination: buildPaginationMeta(page, limit, allUsers.length),
      });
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
        const now = new Date();
        await prisma.$transaction(async (tx) => {
          await tx.sanction.create({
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
          await tx.moderationLog.create({
            data: {
              actorId: adminId,
              actorRole: 'ADMIN',
              action: 'ACCOUNT_SUSPENDED',
              targetType: 'ACCOUNT',
              targetId,
              reason: parsed.data.reason,
            },
          });
        });

        await publishTrustEvent('user.suspended', {
          userId: targetId,
          adminId,
          reason: parsed.data.reason,
          suspendedAt: now.toISOString(),
        });

        res.json({
          message: 'Compte utilisateur suspendu.',
          targetId,
          alreadySuspended: false,
        });
        return;
      }

      const totalReports = await prisma.report.count({
        where: { shopId: byShopOrUser.shopId, status: 'OPEN' },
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
        const activeSanction = await prisma.sanction.findFirst({
          where: { targetId, active: true },
        });
        if (!activeSanction) {
          throw new ConflictError('Ce compte utilisateur n’est pas actuellement suspendu.');
        }

        await prisma.$transaction(async (tx) => {
          await tx.sanction.updateMany({
            where: { targetId, active: true },
            data: { active: false, liftedBy: adminId, liftedAt: now },
          });
          await tx.moderationLog.create({
            data: {
              actorId: adminId,
              actorRole: 'ADMIN',
              action: 'ACCOUNT_REACTIVATED',
              targetType: 'ACCOUNT',
              targetId,
            },
          });
        });

        await publishTrustEvent('user.reactivated', {
          userId: targetId,
          adminId,
          reactivatedAt: now.toISOString(),
        });

        res.json({ message: 'Compte réactivé.', targetId });
        return;
      }

      if (!existing.suspendedAt && existing.status !== 'SUSPENDED') {
        throw new ConflictError('Cette boutique n’est pas actuellement suspendue.');
      }

      const updated = await prisma.$transaction(async (tx) => {
        const reactivatedMerchant = await tx.verificationRequest.update({
          where: { shopId: existing.shopId },
          data: {
            status: existing.status === 'SUSPENDED' ? 'APPROVED' : existing.status,
            suspendedAt: null,
            suspensionReason: null,
            decidedBy: adminId,
            decidedAt: now,
          },
        });

        // Archive existing OPEN reports so the 5-report counter restarts after reactivation
        await tx.report.updateMany({
          where: { shopId: existing.shopId, status: 'OPEN' },
          data: {
            status: 'ARCHIVED',
            resolvedBy: adminId,
            resolvedAt: now,
            resolutionNote: 'Archivé automatiquement suite à la réactivation de la boutique.',
          },
        });

        await tx.sanction.updateMany({
          where: { targetId: existing.shopId, active: true },
          data: { active: false, liftedBy: adminId, liftedAt: now },
        });

        await tx.sanction.create({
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

        await tx.moderationLog.create({
          data: {
            actorId: adminId,
            actorRole: 'ADMIN',
            action: 'MERCHANT_REACTIVATED',
            targetType: 'SHOP',
            targetId: existing.shopId,
          },
        });

        return reactivatedMerchant;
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
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const { page, limit, skip } = parsePagination(req.query);
      const [dateChecks, total] = await Promise.all([
        prisma.dateCheck.findMany({
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.dateCheck.count(),
      ]);

      res.json({
        offers: dateChecks,
        pagination: buildPaginationMeta(page, limit, total),
      });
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

      const updated = await applyDateCheckDecision({
        idOrOfferId: req.params.id,
        approved: parsed.data.action === 'APPROVE',
        adminId,
        note: parsed.data.reason,
        logAction: parsed.data.action === 'APPROVE' ? 'OFFER_APPROVED' : 'OFFER_REJECTED',
        logTargetType: 'OFFER',
      });

      res.json({ offer: updated });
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
      const { page, limit, skip } = parsePagination(req.query);
      const shopId = req.query.shopId ? String(req.query.shopId) : undefined;
      const where = shopId ? { shopId } : {};
      const [reviews, total] = await Promise.all([
        prisma.review.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.review.count({ where }),
      ]);

      res.json({
        reviews,
        pagination: buildPaginationMeta(page, limit, total),
      });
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
      const { page, limit, skip } = parsePagination(req.query);
      const rawStatus = String(req.query.status || 'manual').toLowerCase();
      let statusFilter: any = undefined;

      if (rawStatus === 'manual') statusFilter = 'MANUAL_REVIEW';
      else if (rawStatus === 'pending') statusFilter = 'PENDING';
      else if (rawStatus === 'approved') statusFilter = 'APPROVED';
      else if (rawStatus === 'rejected') statusFilter = 'REJECTED';
      else if (rawStatus === 'auto') statusFilter = 'AUTO_DECIDED';

      const where = statusFilter ? { status: statusFilter } : {};
      const [dateChecks, total] = await Promise.all([
        prisma.dateCheck.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          skip,
          take: limit,
        }),
        prisma.dateCheck.count({ where }),
      ]);

      res.json({
        dateChecks,
        pagination: buildPaginationMeta(page, limit, total),
      });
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

      const updated = await applyDateCheckDecision({
        idOrOfferId: req.params.id,
        approved: parsed.data.decision === 'APPROVE',
        adminId,
        note: parsed.data.note,
        logAction: parsed.data.decision === 'APPROVE' ? 'OCR_APPROVED' : 'OCR_REJECTED',
        logTargetType: 'DATE_CHECK',
      });

      res.json({ dateCheck: updated });
    } catch (err) {
      next(err);
    }
  }
}

async function applyDateCheckDecision(params: {
  idOrOfferId: string;
  approved: boolean;
  adminId: string;
  note?: string;
  logAction: string;
  logTargetType: string;
}) {
  const existing = await prisma.dateCheck.findFirst({
    where: {
      OR: [{ id: params.idOrOfferId }, { offerId: params.idOrOfferId }],
    },
  });

  if (!existing) {
    throw new NotFoundError('Vérification de date OCR introuvable.');
  }

  if (existing.status !== 'MANUAL_REVIEW' && existing.status !== 'PENDING') {
    throw new ConflictError(
      `Décision déjà enregistrée pour cette vérification (${existing.status}).`
    );
  }

  const todayStr = toAlgiersDateString();

  // Guard: manual approval of an expired date MUST return 409 Conflict
  if (
    params.approved &&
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
      status: params.approved ? 'APPROVED' : 'REJECTED',
      result: params.approved ? 'MATCH' : 'MISMATCH',
      decidedBy: params.adminId,
      decisionNote: params.note,
      decidedAt: now,
    },
  });

  await prisma.moderationLog.create({
    data: {
      actorId: params.adminId,
      actorRole: 'ADMIN',
      action: params.logAction,
      targetType: params.logTargetType,
      targetId: existing.offerId,
      reason: params.note,
    },
  });

  const verifiedDate = updated.extractedDate ?? updated.typedDate;
  const eventPayload = {
    offerId: existing.offerId,
    shopId: existing.shopId,
    verificationEventId: existing.verificationEventId ?? null,
    result: updated.result,
    confidence: updated.confidence ?? 1,
    extractedDate: updated.extractedDate ?? updated.typedDate,
    typedDate: updated.typedDate,
  };

  if (params.approved) {
    await publishTrustEvent('offer.date_verified', {
      ...eventPayload,
      verified: true,
      verifiedDate,
    });
  } else {
    await publishTrustEvent('offer.date_verified.rejected', {
      ...eventPayload,
      verified: false,
      rejectionReason:
        params.note || 'Date de péremption refusée par la modération.',
    });
  }

  return updated;
}
