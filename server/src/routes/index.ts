import { Router } from 'express';
import { orderController } from '../controllers/orderController';
import { companyController } from '../controllers/companyController';
import { courierController } from '../controllers/courierController';
import { sheetController } from '../controllers/sheetController';
import { settlementController } from '../controllers/settlementController';
import { companySupplyController } from '../controllers/companySupplyController';
import { companyClosureController } from '../controllers/companyClosureController';
import { supplyPaymentController } from '../controllers/supplyPaymentController';
import { financeLedgerController } from '../controllers/financeLedgerController';
import { exchangeController } from '../controllers/exchangeController';
import { returnController } from '../controllers/returnController';
import { reportingController } from '../controllers/reportingController';
import { authController } from '../controllers/authController';
import { authMiddleware, requireRole } from '../middleware/auth';
import { prisma } from '../config/database';
import { ensureJsonBody } from '../middleware/ensureJsonBody';

const router = Router();

// Health check — verifies DB connection
router.get('/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ success: true, status: 'ok', db: 'connected', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ success: false, status: 'error', db: 'disconnected', timestamp: new Date().toISOString() });
  }
});

// Auth routes (public)
router.post('/auth/login', ensureJsonBody, authController.login);
router.post('/auth/refresh', authController.refreshToken);

// Protected routes
router.use(authMiddleware);

router.get('/auth/me', authController.getProfile);
router.put('/auth/me', authController.updateProfile);
router.post('/auth/register', requireRole('admin'), authController.register);

// Order routes — fixed route order: specific paths before parameterized ones
router.get('/orders', orderController.getOrders);
router.get('/orders/stats', orderController.getStats);
router.get('/orders/waybill/:waybill', orderController.getOrderByWaybill);
router.get('/orders/:id', orderController.getOrderById);
router.post('/orders', requireRole('admin', 'manager'), orderController.createOrder);
router.post('/orders/bulk', requireRole('admin', 'manager'), orderController.bulkCreateOrders);
router.put('/orders/:id', requireRole('admin', 'manager'), orderController.updateOrder);
router.post('/orders/bulk-update', requireRole('admin', 'manager'), orderController.bulkUpdateOrders);
router.post('/orders/:id/reactivate', requireRole('admin', 'manager'), orderController.reactivateOrder);
router.delete('/orders/:id', requireRole('admin'), orderController.deleteOrder);

// Company routes
router.get('/companies', companyController.getCompanies);
router.get('/companies/all', companyController.getAllCompanies);
router.get('/companies/:id', companyController.getCompanyById);
router.get('/companies/:id/commission-history', companyController.commissionHistory);
router.post('/companies', requireRole('admin'), companyController.createCompany);
router.put('/companies/:id', requireRole('admin'), companyController.updateCompany);
router.delete('/companies/:id', requireRole('admin'), companyController.deleteCompany);

// Courier routes
router.get('/couriers', courierController.getCouriers);
router.get('/couriers/all', courierController.getAllCouriers);
router.get('/couriers/:id', courierController.getCourierById);
router.post('/couriers', requireRole('admin'), courierController.createCourier);
router.put('/couriers/:id', requireRole('admin'), courierController.updateCourier);
router.delete('/couriers/:id', requireRole('admin'), courierController.deleteCourier);

// Sheet routes — specific paths before parameterized ones
router.get('/sheets', sheetController.getSheets);
router.get('/sheets/all', sheetController.getAllSheets);
router.get('/sheets/next-number', sheetController.getNextSheetNumber);
router.get('/sheets/number/:sheetNumber', sheetController.getSheetByNumber);
router.get('/sheets/:id', sheetController.getSheetById);
router.get('/sheets/:id/orders', sheetController.getSheetOrders);
router.post('/sheets', requireRole('admin', 'manager'), sheetController.createSheet);
router.post('/sheets/upsert', requireRole('admin', 'manager'), sheetController.upsertSheet);
router.put('/sheets/:id', requireRole('admin', 'manager'), sheetController.updateSheet);
router.delete('/sheets/:id', requireRole('admin'), sheetController.deleteSheet);
router.post('/sheets/transfer', requireRole('admin', 'manager'), sheetController.transferOrders);

// Settlement routes — financial close per company (server-computed, recorded)
router.post('/settlements/preview', settlementController.preview);
router.post('/settlements/close', requireRole('admin', 'manager'), settlementController.close);
router.get('/settlements', settlementController.list);

// Company supply — selected orders, possibly across sheets (atomic, duplicate-safe)
router.post('/company-supplies/eligible', companySupplyController.eligible);
router.post('/company-supplies/preview', companySupplyController.preview);
router.post('/company-supplies', requireRole('admin', 'manager'), companySupplyController.create);
router.get('/company-supplies', companySupplyController.list);
router.get('/company-supplies/:id', companySupplyController.get);
router.post('/company-supplies/:id/void', requireRole('admin'), companySupplyController.void);

// Company closure — period financial snapshot per company (immutable once written)
router.post('/company-closures/eligible', companyClosureController.eligible);
router.post('/company-closures/preview', companyClosureController.preview);
router.post('/company-closures', requireRole('admin', 'manager'), companyClosureController.create);
router.get('/company-closures', companyClosureController.list);
router.get('/company-closures/:id', companyClosureController.get);
router.post('/company-closures/account', companyClosureController.account);
router.post('/company-closures/statement', companyClosureController.statement);
router.post('/company-closures/:id/void', requireRole('admin', 'manager'), companyClosureController.void);

// Supply payments — free cash movements against a closure (explicit direction)
router.post('/supply-payments', requireRole('admin', 'manager'), supplyPaymentController.create);
router.get('/supply-payments', supplyPaymentController.list);
router.get('/supply-payments/balance/:closureId', supplyPaymentController.balance);
router.post('/supply-payments/:id/void', requireRole('admin'), supplyPaymentController.void);

// Unified financial ledger — read-only; period activity separate from current balance
router.get('/finance/ledger', financeLedgerController.ledger);

// Accounting & performance reports — read-only previews (kind: report), never create transactions
router.post('/accounting/summary', reportingController.accounting);
router.post('/performance/summary', reportingController.performance);

// Return transaction routes — references original orders, never duplicates them
router.get('/returns/eligible', returnController.eligible);
router.post('/returns', requireRole('admin', 'manager'), returnController.create);
router.post('/returns/:id/complete', requireRole('admin', 'manager'), returnController.complete);
router.post('/returns/:id/cancel', requireRole('admin', 'manager'), returnController.cancel);
router.get('/returns', returnController.list);

// Exchange return items (r) — goods tracking only, never cash/commission/closure
router.post('/exchanges', requireRole('admin', 'manager'), exchangeController.create);
router.get('/exchanges/lookup', exchangeController.lookup);
router.get('/exchanges', exchangeController.list);
router.get('/exchanges/:id', exchangeController.get);
router.post('/exchanges/:id/resolve', requireRole('admin', 'manager'), exchangeController.resolve);

export default router;