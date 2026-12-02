import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth.middleware';
import { ReviewController } from '../controllers/review.controller';

export const reviewRouter = Router();

reviewRouter.get('/', ReviewController.getShopReviews);
reviewRouter.get('/mine', authenticate, ReviewController.getMyReviews);
reviewRouter.get(
  '/merchant/mine',
  authenticate,
  requireRole('MERCHANT', 'ADMIN'),
  ReviewController.getMyShopReviews
);
reviewRouter.get('/eligibility', authenticate, ReviewController.checkEligibility);
reviewRouter.post('/', authenticate, requireRole('CUSTOMER'), ReviewController.createReview);
