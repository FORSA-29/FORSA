import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth.middleware';
import { reportEvidenceUpload } from '../middleware/upload.middleware';
import { reportRateLimiter } from '../middleware/rateLimit.middleware';
import { ReportController } from '../controllers/report.controller';

export const reportRouter = Router();

reportRouter.post(
  '/',
  reportRateLimiter,
  authenticate,
  requireRole('CUSTOMER'),
  reportEvidenceUpload.single('photo'),
  ReportController.createReport
);
reportRouter.get('/mine', authenticate, ReportController.getMyReports);
reportRouter.get(
  '/evidence/:filename',
  authenticate,
  requireRole('ADMIN'),
  ReportController.getEvidenceFile
);
