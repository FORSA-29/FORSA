import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/auth.middleware';
import { AdminController } from '../controllers/admin.controller';

export const adminRouter = Router();

adminRouter.use(authenticate, requireRole('ADMIN'));

adminRouter.get('/dashboard', AdminController.getDashboard);
adminRouter.get('/logs', AdminController.listLogs);

adminRouter.get('/merchants', AdminController.listMerchants);
adminRouter.get('/merchants/:id', AdminController.getMerchantDetails);
adminRouter.get('/merchants/:id/documents', AdminController.getMerchantDocuments);
adminRouter.get(
  '/merchants/:id/documents/:filename',
  AdminController.downloadMerchantDocument
);
adminRouter.post('/merchants/:id/approve', AdminController.approveMerchant);
adminRouter.post('/merchants/:id/reject', AdminController.rejectMerchant);

adminRouter.get('/offers', AdminController.listOffersForModeration);
adminRouter.post('/offers/:id/moderate', AdminController.moderateOffer);

adminRouter.get('/users', AdminController.listUsers);
adminRouter.post('/accounts/:id/suspend', AdminController.suspendAccount);
adminRouter.post('/accounts/:id/reactivate', AdminController.reactivateAccount);

adminRouter.get('/reports', AdminController.listReports);
adminRouter.post('/reports/:id/resolve', AdminController.resolveReport);

adminRouter.get('/reviews', AdminController.listReviews);
adminRouter.delete('/reviews/:id', AdminController.deleteReview);

adminRouter.get('/date-checks', AdminController.listDateChecks);
adminRouter.post('/date-checks/:id/decide', AdminController.decideDateCheck);
