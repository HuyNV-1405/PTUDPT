import { Router } from 'express';
import { Role } from '@prisma/client';
import { InvoiceController } from '../controllers/invoice.controller';
import { authenticate, authorize } from '../middlewares/auth.middleware';

const router = Router();

router.get('/', authenticate, InvoiceController.list);
router.get('/export-csv', authenticate, InvoiceController.exportCsv);
router.post(
  '/sync-eod',
  authenticate,
  authorize([Role.ADMIN, Role.QUAN_LY_KHO]),
  InvoiceController.syncEod
);

export default router;
