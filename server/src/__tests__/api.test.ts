import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

let adminToken: string;
let userToken: string;
let testUserId: string;
let testAdminId: string;

const TEST_USER_NAMES = ['testadmin', 'testuser', 'newuser', 'admin_updated'];
const TEST_WAYBILLS = ['WB-TEST-001', 'WB-BULK-001', 'WB-BULK-002', 'WB-FAIL', 'WB-NOPE'];
const TEST_COMPANY_NAMES = ['Test Company', 'Updated Company', 'TestCo', 'BulkCo'];
const TEST_COURIER_NAMES = ['Test Courier', 'Updated Courier', 'Sheet Courier'];
const TEST_SHEET_NUMBERS = ['999'];

async function cleanTestData() {
  await prisma.timelineEvent.deleteMany({
    where: { order: { waybill: { in: TEST_WAYBILLS } } },
  }).catch(() => prisma.timelineEvent.deleteMany({
    where: { userName: { in: TEST_USER_NAMES } },
  }).catch(() => {}));
  await prisma.order.deleteMany({
    where: { OR: [{ waybill: { in: TEST_WAYBILLS } }, { waybill: { startsWith: 'WB-TEST' } }, { waybill: { startsWith: 'WB-BULK' } }] },
  }).catch(() => {});
  await prisma.sheet.deleteMany({
    where: { sheetNumber: { in: TEST_SHEET_NUMBERS } },
  }).catch(() => {});
  await prisma.company.deleteMany({
    where: { name: { in: TEST_COMPANY_NAMES } },
  }).catch(() => {});
  await prisma.courier.deleteMany({
    where: { name: { in: TEST_COURIER_NAMES } },
  }).catch(() => {});
  await prisma.user.deleteMany({
    where: { name: { in: TEST_USER_NAMES } },
  }).catch(() => {});
}

beforeAll(async () => {
  await prisma.$connect();

  // Clean only test data - never wipe production tables
  await cleanTestData();

  // Create test users directly via prisma (bypass auth)
  const bcrypt = await import('bcryptjs');
  const adminHash = await bcrypt.hash('admin123', 10);
  const userHash = await bcrypt.hash('user123', 10);

  const admin = await prisma.user.create({
    data: { name: 'testadmin', passwordHash: adminHash, role: 'admin' },
  });
  testAdminId = admin.id;

  const user = await prisma.user.create({
    data: { name: 'testuser', passwordHash: userHash, role: 'user' },
  });
  testUserId = user.id;

  // Generate tokens
  adminToken = jwt.sign(
    { id: admin.id, name: admin.name, role: 'admin' },
    config.jwtSecret,
    { expiresIn: '1h', algorithm: 'HS256' }
  );
  userToken = jwt.sign(
    { id: user.id, name: user.name, role: 'user' },
    config.jwtSecret,
    { expiresIn: '1h', algorithm: 'HS256' }
  );
});

afterAll(async () => {
  // Clean up test data only - never wipe production tables
  await cleanTestData();

  await prisma.$disconnect();
});

describe('Health Check', () => {
  it('GET /api/health returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('ok');
  });
});

describe('Auth Endpoints', () => {
  it('POST /api/auth/login - valid credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin', password: 'admin123' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.tokens.accessToken).toBeDefined();
    expect(res.body.tokens.refreshToken).toBeDefined();
    expect(res.body.user.name).toBe('testadmin');
    expect(res.body.user.role).toBe('admin');
  });

  it('POST /api/auth/login - invalid credentials', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('POST /api/auth/login - missing fields', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin' });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it('POST /api/auth/register - creates new user', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'newuser', password: 'pass123', email: 'new@test.com' });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.user.name).toBe('newuser');
    expect(res.body.user.role).toBe('user');
  });

  it('POST /api/auth/register - duplicate name fails', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'testadmin', password: 'pass123' });
    expect(res.status).toBe(409);
    expect(res.body.success).toBe(false);
  });

  it('POST /api/auth/refresh - valid refresh token', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin', password: 'admin123' });
    const { refreshToken } = loginRes.body.tokens;

    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.tokens.accessToken).toBeDefined();
  });

  it('POST /api/auth/refresh - invalid token', async () => {
    const res = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: 'invalid-token' });
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('POST /api/auth/refresh - reused refresh token is rejected', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin', password: 'admin123' });
    const firstRefreshToken = loginRes.body.tokens.refreshToken;

    // First use rotates the token
    const rotatedRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefreshToken });
    expect(rotatedRes.status).toBe(200);

    // Reusing the old refresh token must fail (rotation enforced)
    const reuseRes = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefreshToken });
    expect(reuseRes.status).toBe(401);
    expect(reuseRes.body.success).toBe(false);
  });

  it('GET /api/auth/me - authenticated user', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('testadmin');
  });

  it('GET /api/auth/me - unauthenticated', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('PUT /api/auth/me - update profile', async () => {
    const res = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'admin_updated', currentPassword: 'admin123' });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('admin_updated');

    // Restore name
    await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'testadmin', currentPassword: 'admin123' });
  });
});

describe('Company Endpoints', () => {
  let companyId: string;

  it('POST /api/companies - admin creates company', async () => {
    const res = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Test Company', code: 'TC', commission: 5 });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('Test Company');
    companyId = res.body.data.id;
  });

  it('POST /api/companies - non-admin forbidden', async () => {
    const res = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ name: 'Should Fail' });
    expect(res.status).toBe(403);
  });

  it('GET /api/companies - lists companies', async () => {
    const res = await request(app)
      .get('/api/companies')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('GET /api/companies/all - returns all', async () => {
    const res = await request(app)
      .get('/api/companies/all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('GET /api/companies/:id - get by id', async () => {
    const res = await request(app)
      .get(`/api/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Test Company');
  });

  it('GET /api/companies/:id - not found', async () => {
    const res = await request(app)
      .get('/api/companies/nonexistent')
      .set('Authorization', `Bearer ${adminToken}`);
    expect([400, 404]).toContain(res.status);
  });

  it('PUT /api/companies/:id - update company', async () => {
    const res = await request(app)
      .put(`/api/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Updated Company' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Updated Company');
  });

  it('DELETE /api/companies/:id - delete company', async () => {
    const res = await request(app)
      .delete(`/api/companies/${companyId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });
});

describe('Courier Endpoints', () => {
  let courierId: string;

  it('POST /api/couriers - admin creates courier', async () => {
    const res = await request(app)
      .post('/api/couriers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Test Courier', phone: '01012345678', zone: 'Cairo', commission: 20 });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    courierId = res.body.data.id;
  });

  it('POST /api/couriers - validation error', async () => {
    const res = await request(app)
      .post('/api/couriers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'X', phone: '123', zone: '' });
    expect(res.status).toBe(400);
  });

  it('GET /api/couriers - lists couriers', async () => {
    const res = await request(app)
      .get('/api/couriers')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('GET /api/couriers/all - returns all', async () => {
    const res = await request(app)
      .get('/api/couriers/all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('GET /api/couriers/:id - get by id', async () => {
    const res = await request(app)
      .get(`/api/couriers/${courierId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Test Courier');
  });

  it('PUT /api/couriers/:id - update courier', async () => {
    const res = await request(app)
      .put(`/api/couriers/${courierId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: 'Updated Courier' });
    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Updated Courier');
  });

  it('DELETE /api/couriers/:id - delete courier', async () => {
    const res = await request(app)
      .delete(`/api/couriers/${courierId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });
});

describe('Order Endpoints', () => {
  let orderId: string;

  it('POST /api/orders - creates order', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: 'WB-TEST-001',
        companyName: 'TestCo',
        customerName: 'John Doe',
        phone: '01012345678',
        address: '123 Test St, Cairo',
        zone: 'Cairo',
        senderName: 'Sender',
        packageType: 'Box',
        codAmount: 500,
        shippingDate: new Date().toISOString(),
      });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.waybill).toBe('WB-TEST-001');
    expect(res.body.data.status).toBe('BL');
    orderId = res.body.data.id;
  });

  it('POST /api/orders - duplicate waybill fails', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: 'WB-TEST-001',
        companyName: 'TestCo',
        customerName: 'Jane Doe',
        phone: '01012345678',
        address: '456 Test St',
        zone: 'Cairo',
        senderName: 'Sender',
        packageType: 'Box',
        codAmount: 300,
        shippingDate: new Date().toISOString(),
      });
    expect(res.status).toBe(409);
  });

  it('POST /api/orders - validation error for missing fields', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ waybill: 'WB-NOPE' });
    expect(res.status).toBe(400);
  });

  it('POST /api/orders - non-admin/manager forbidden', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${userToken}`)
      .send({
        waybill: 'WB-FAIL',
        companyName: 'TestCo',
        customerName: 'X',
        phone: '01012345678',
        address: '123 St',
        zone: 'Cairo',
        senderName: 'S',
        packageType: 'Box',
        codAmount: 100,
        shippingDate: new Date().toISOString(),
      });
    expect(res.status).toBe(403);
  });

  it('GET /api/orders - lists orders', async () => {
    const res = await request(app)
      .get('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.total).toBeGreaterThan(0);
  });

  it('GET /api/orders - filter by status', async () => {
    const res = await request(app)
      .get('/api/orders?status=BL')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.every((o: { status: string }) => o.status === 'BL')).toBe(true);
  });

  it('GET /api/orders/stats - returns stats', async () => {
    const res = await request(app)
      .get('/api/orders/stats')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveProperty('total');
    expect(res.body.data).toHaveProperty('od');
    expect(res.body.data).toHaveProperty('totalAmount');
  });

  it('GET /api/orders/:id - get by id', async () => {
    const res = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.waybill).toBe('WB-TEST-001');
    expect(res.body.data.timeline).toBeDefined();
  });

  it('GET /api/orders/waybill/:waybill - get by waybill', async () => {
    const res = await request(app)
      .get('/api/orders/waybill/WB-TEST-001')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.waybill).toBe('WB-TEST-001');
  });

  it('GET /api/orders/waybill/:waybill - not found', async () => {
    const res = await request(app)
      .get('/api/orders/waybill/NONEXISTENT')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });

  it('PUT /api/orders/:id - update order', async () => {
    const res = await request(app)
      .put(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'OD', subStatus: 'FULL' });
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe('OD');
  });

  it('POST /api/orders/bulk-update - bulk status update', async () => {
    const res = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orderIds: [orderId],
        mainAction: 'OK',
        subAction: 'FULL',
        amount: 500,
      });
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
  });

  it('DELETE /api/orders/:id - delete order', async () => {
    const res = await request(app)
      .delete(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });

  it('DELETE /api/orders/:id - non-admin forbidden', async () => {
    const res = await request(app)
      .delete('/api/orders/some-id')
      .set('Authorization', `Bearer ${userToken}`);
    expect(res.status).toBe(403);
  });
});

describe('Bulk Order Create', () => {
  it('POST /api/orders/bulk - creates multiple orders', async () => {
    const res = await request(app)
      .post('/api/orders/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orders: [
          {
            waybill: 'WB-BULK-001',
            companyName: 'BulkCo',
            customerName: 'Bulk Customer 1',
            phone: '01012345678',
            address: '123 Bulk St',
            zone: 'Alex',
            senderName: 'Bulk Sender',
            packageType: 'Envelope',
            codAmount: 1000,
            shippingDate: new Date().toISOString(),
          },
          {
            waybill: 'WB-BULK-002',
            companyName: 'BulkCo',
            customerName: 'Bulk Customer 2',
            phone: '01098765432',
            address: '456 Bulk St',
            zone: 'Alex',
            senderName: 'Bulk Sender',
            packageType: 'Box',
            codAmount: 2000,
            shippingDate: new Date().toISOString(),
          },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.created).toBeGreaterThanOrEqual(1);
  });

  it('POST /api/orders/bulk - empty array fails', async () => {
    const res = await request(app)
      .post('/api/orders/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orders: [] });
    expect(res.status).toBe(400);
  });
});

describe('Sheet Endpoints', () => {
  let sheetId: string;
  let testCourierId: string;

  beforeAll(async () => {
    const courier = await prisma.courier.create({
      data: { name: 'Sheet Courier', phone: '01055555555', zone: 'Cairo' },
    });
    testCourierId = courier.id;
  });

  it('POST /api/sheets - creates sheet', async () => {
    const res = await request(app)
      .post('/api/sheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sheetNumber: '999',
        courierId: testCourierId,
        courierName: 'Sheet Courier',
        date: new Date().toISOString(),
        zone: 'Cairo',
        orderIds: [],
      });
    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    sheetId = res.body.data.id;
  });

  it('GET /api/sheets - lists sheets', async () => {
    const res = await request(app)
      .get('/api/sheets')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });

  it('GET /api/sheets/all - returns all', async () => {
    const res = await request(app)
      .get('/api/sheets/all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.data)).toBe(true);
  });

  it('GET /api/sheets/next-number - returns next number', async () => {
    const res = await request(app)
      .get('/api/sheets/next-number')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(typeof res.body.data).toBe('string');
  });

  it('GET /api/sheets/number/:sheetNumber - get by number', async () => {
    const res = await request(app)
      .get('/api/sheets/number/999')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.sheetNumber).toBe('999');
  });

  it('GET /api/sheets/:id - get by id', async () => {
    const res = await request(app)
      .get(`/api/sheets/${sheetId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });

  it('PUT /api/sheets/:id - update sheet', async () => {
    const res = await request(app)
      .put(`/api/sheets/${sheetId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ zone: 'Alexandria' });
    expect(res.status).toBe(200);
    expect(res.body.data.zone).toBe('Alexandria');
  });

  it('DELETE /api/sheets/:id - delete sheet', async () => {
    const res = await request(app)
      .delete(`/api/sheets/${sheetId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
  });

  afterAll(async () => {
    await prisma.courier.delete({ where: { id: testCourierId } }).catch(() => {});
  });
});

describe('Settlement Endpoints', () => {
  const waybill = 'WB-SETTLE-001';
  const sheetNumber = 'SETTLE-1';
  let settleCourierId: string;
  let settleCompanyId: string;

  beforeAll(async () => {
    const courier = await prisma.courier.create({
      data: { name: 'Settle Courier', phone: '01099999999', zone: 'Cairo', commission: 30 },
    });
    settleCourierId = courier.id;
    const company = await prisma.company.create({
      data: { name: 'SettleCo', commission: 40 },
    });
    settleCompanyId = company.id;
    await prisma.order.create({
      data: {
        waybill,
        companyId: settleCompanyId,
        companyName: 'SettleCo',
        customerName: 'Settle Customer',
        phone: '01012345678',
        address: 'Settle St',
        zone: 'Cairo',
        senderName: 'Settle Sender',
        packageType: 'Box',
        codAmount: 1000,
        status: 'OK',
        collectedAmount: 1000,
        courierId: settleCourierId,
        courierName: 'Settle Courier',
        shippingDate: new Date(),
      },
    });
    await prisma.sheet.create({
      data: {
        sheetNumber,
        courierId: settleCourierId,
        courierName: 'Settle Courier',
        date: new Date(),
        zone: 'Cairo',
      },
    });
    await prisma.order.update({
      where: { waybill },
      data: { sheetNumber, status: 'OK' },
    });
  });

  afterAll(async () => {
    await prisma.settlement.deleteMany({ where: { sheetNumber } }).catch(() => {});
    await prisma.order.deleteMany({ where: { waybill } }).catch(() => {});
    await prisma.sheet.deleteMany({ where: { sheetNumber } }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: settleCompanyId } }).catch(() => {});
    await prisma.courier.deleteMany({ where: { id: settleCourierId } }).catch(() => {});
  });

  it('POST /api/settlements/preview - computes company block without side effects', async () => {
    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.companies).toHaveLength(1);
    const block = res.body.companies[0];
    expect(block.companyName).toBe('SettleCo');
    expect(block.ordersCount).toBe(1);
    expect(block.collectedTotal).toBe(1000);
    expect(block.companyCommissionTotal).toBe(40);
    expect(block.courierPayoutsTotal).toBe(30);
    expect(block.companyDue).toBe(960);
    expect(block.officeNet).toBe(10);
  });

  it('POST /api/settlements/close - closes and blocks double settlement', async () => {
    const closeRes = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber, companyId: settleCompanyId });
    expect(closeRes.status).toBe(201);
    expect(closeRes.body.success).toBe(true);
    expect(closeRes.body.records).toHaveLength(1);
    expect(closeRes.body.settledOrderIds).toHaveLength(1);

    const againRes = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber, companyId: settleCompanyId });
    expect(againRes.status).toBe(409);
    expect(againRes.body.code).toBe('ALREADY_SETTLED');
  });

  it('GET /api/settlements - lists records', async () => {
    const res = await request(app)
      .get(`/api/settlements?sheetNumber=${sheetNumber}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
  });
});

describe('Return Transactions', () => {
  const tag = `RT${Date.now()}`;
  const waybillCR = `WB-RT-CR-${tag}`;
  const waybillPartial = `WB-RT-P-${tag}`;
  const waybillFollow = `WB-RT-F-${tag}`;
  let rtCourierId: string;
  let rtCompanyId: string;
  let crOrderId: string;
  let partialOrderId: string;
  let followOrderId: string;

  const createOrder = async (waybill: string, extra: Record<string, unknown> = {}) => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill,
        companyName: 'RTCo',
        customerName: 'RT Customer',
        phone: '01012345678',
        address: 'RT St',
        zone: 'Cairo',
        senderName: 'RT Sender',
        packageType: 'Box',
        codAmount: 500,
        shippingDate: new Date().toISOString(),
        ...extra,
      });
    expect(res.status).toBe(201);
    return res.body.data.id as string;
  };

  beforeAll(async () => {
    // تنظيف بقايا تشغيل سابق
    await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: 'RT-' } } }).catch(() => {});

    const courier = await prisma.courier.create({
      data: { name: 'RT Courier', phone: '01011112222', zone: 'Cairo', commission: 30 },
    });
    rtCourierId = courier.id;
    const company = await prisma.company.create({
      data: { name: 'RTCo', commission: 40 },
    });
    rtCompanyId = company.id;

    crOrderId = await createOrder(waybillCR, { companyId: rtCompanyId });
    await prisma.order.update({ where: { id: crOrderId }, data: { status: 'CR' } });

    partialOrderId = await createOrder(waybillPartial, {
      companyId: rtCompanyId,
      courierId: rtCourierId,
      courierName: 'RT Courier',
    });
    await prisma.order.update({
      where: { id: partialOrderId },
      data: { status: 'OK', subStatus: 'PARTIAL', collectedAmount: 200 },
    });

    followOrderId = await createOrder(waybillFollow, { companyId: rtCompanyId });
    await prisma.order.update({ where: { id: followOrderId }, data: { status: 'FOLLOW' } });
    // Backdate the FOLLOW transition event so the 3-day rule triggers
    await prisma.timelineEvent.create({
      data: {
        orderId: followOrderId,
        title: 'تحديث الحالة إلى FOLLOW',
        time: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
        userName: 'testadmin',
      },
    });
  });

  afterAll(async () => {
    await prisma.returnTransaction.deleteMany({
      where: { orderId: { in: [crOrderId, partialOrderId, followOrderId] } },
    }).catch(() => {});
    await prisma.settlement.deleteMany({ where: { companyId: rtCompanyId } }).catch(() => {});
    await prisma.order.deleteMany({
      where: { waybill: { in: [waybillCR, waybillPartial, waybillFollow] } },
    }).catch(() => {});
    await prisma.company.deleteMany({ where: { id: rtCompanyId } }).catch(() => {});
    await prisma.courier.deleteMany({ where: { id: rtCourierId } }).catch(() => {});
  });

  it('CR and CANCELLED generate zero commission even with overrides', async () => {
    await prisma.order.update({
      where: { id: crOrderId },
      data: { companyCommission: 99, courierCommission: 99 },
    });
    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: rtCompanyId });
    expect(res.status).toBe(200);
    // CR order must not appear in settlement at all
    const allIds = (res.body.companies || []).flatMap((c: { orderIds: string[] }) => c.orderIds);
    expect(allIds).not.toContain(crOrderId);
  });

  it('transfer of a settled order is blocked', async () => {
    // Put the partial order on a sheet and settle it properly
    await prisma.sheet.create({
      data: {
        sheetNumber: 'RT-S1',
        courierId: rtCourierId,
        courierName: 'RT Courier',
        date: new Date(),
        zone: 'Cairo',
        orderIdsJson: JSON.stringify([partialOrderId]),
      },
    });
    await prisma.sheet.create({
      data: {
        sheetNumber: 'RT-S2',
        courierId: rtCourierId,
        courierName: 'RT Courier',
        date: new Date(),
        zone: 'Cairo',
      },
    });
    await prisma.order.update({ where: { id: partialOrderId }, data: { sheetNumber: 'RT-S1' } });
    const close2 = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: 'RT-S1', companyId: rtCompanyId });
    expect(close2.status).toBe(201);

    const tr = await request(app)
      .post('/api/sheets/transfer')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sourceSheetNumber: 'RT-S1', targetSheetNumber: 'RT-S2', orderIds: [partialOrderId] });
    expect(tr.status).toBe(400);

    await prisma.sheet.deleteMany({ where: { sheetNumber: { in: ['RT-S1', 'RT-S2'] } } }).catch(() => {});
  });

  it('direct status flip to RETURNED_TO_SENDER is rejected', async () => {
    const single = await request(app)
      .put(`/api/orders/${crOrderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'RETURNED_TO_SENDER' });
    expect(single.status).toBe(400);
    expect(single.body.code).toBe('USE_RETURN_TRANSACTION');

    const bulk = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [crOrderId], mainAction: 'RETURNED_TO_SENDER' });
    expect(bulk.status).toBe(400);
  });

  it('FOLLOW older than 3 days is eligible, newer is not, nothing auto-created', async () => {
    const res = await request(app)
      .get('/api/returns/eligible')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const found = (res.body.data || []).find(
      (e: { order: { id: string } }) => e.order.id === followOrderId
    );
    expect(found).toBeDefined();
    expect(found.reasons).toContain('FOLLOW_OVER_3_DAYS');

    // Fresh FOLLOW order must NOT be eligible
    const freshId = await createOrder(`WB-RT-FRESH-${tag}`);
    await prisma.order.update({ where: { id: freshId }, data: { status: 'FOLLOW' } });
    await prisma.timelineEvent.create({
      data: { orderId: freshId, title: 'تحديث الحالة إلى FOLLOW', time: new Date(), userName: 'testadmin' },
    });
    const res2 = await request(app)
      .get('/api/returns/eligible')
      .set('Authorization', `Bearer ${adminToken}`);
    const freshFound = (res2.body.data || []).find(
      (e: { order: { id: string } }) => e.order.id === freshId
    );
    expect(freshFound).toBeUndefined();
    await prisma.order.delete({ where: { id: freshId } }).catch(() => {});

    // Eligibility alone creates nothing
    const txs = await request(app)
      .get(`/api/returns?orderId=${followOrderId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(txs.body.data).toHaveLength(0);
  });

  it('return lifecycle: create, duplicate blocked, cancel, recreate, complete', async () => {
    const c1 = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [crOrderId], reason: 'CR' });
    expect(c1.status).toBe(201);
    const txId = c1.body.data[0].id as string;

    const dup = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [crOrderId], reason: 'CR' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('DUPLICATE_RETURN');

    const cancel = await request(app)
      .post(`/api/returns/${txId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.status).toBe('Cancelled');

    const c2 = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [crOrderId], reason: 'CR' });
    expect(c2.status).toBe(201);

    const done = await request(app)
      .post(`/api/returns/${c2.body.data[0].id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('Returned');

    const order = await prisma.order.findUnique({ where: { id: crOrderId } });
    expect(order?.status).toBe('RETURNED_TO_SENDER');
  });

  it('settling then returning leaves the settlement untouched', async () => {
    // partialOrderId was settled in the transfer test above
    const rec = await prisma.settlement.findFirst({
      where: { companyId: rtCompanyId },
      orderBy: { closedAt: 'desc' },
    });
    expect(rec).toBeDefined();
    const before = {
      collectedTotal: rec!.collectedTotal,
      companyCommissionTotal: rec!.companyCommissionTotal,
      officeNet: rec!.officeNet,
    };

    const c = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [partialOrderId], reason: 'PARTIAL' });
    expect(c.status).toBe(201);
    const done = await request(app)
      .post(`/api/returns/${c.body.data[0].id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(done.status).toBe(200);

    const after = await prisma.settlement.findUnique({ where: { id: rec!.id } });
    expect(after?.collectedTotal).toBe(before.collectedTotal);
    expect(after?.companyCommissionTotal).toBe(before.companyCommissionTotal);
    expect(after?.officeNet).toBe(before.officeNet);
  });

  it('rate change affects future previews only', async () => {
    await prisma.company.update({ where: { id: rtCompanyId }, data: { commission: 100 } });

    // New unsettled OK order picks up the new rate in preview
    const freshWaybill = `WB-RT-NEW-${tag}`;
    const freshId = await createOrder(freshWaybill, { companyId: rtCompanyId });
    await prisma.order.update({ where: { id: freshId }, data: { status: 'OK' } });
    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: rtCompanyId });
    expect(res.status).toBe(200);
    const block = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === 'RTCo'
    );
    expect(block).toBeDefined();
    expect(block.ordersCount).toBe(1);
    expect(block.companyCommissionTotal).toBe(100);
    await prisma.order.delete({ where: { id: freshId } }).catch(() => {});

    // Historical records keep the old rate
    const historic = await prisma.settlement.findMany({ where: { companyId: rtCompanyId } });
    expect(historic.length).toBeGreaterThan(0);
    for (const h of historic) {
      expect(h.companyCommissionTotal).toBe(40);
    }
  });

  it('multi-company sheet settles each company separately', async () => {
    const co2 = await prisma.company.create({ data: { name: `RTCo2-${tag}`, commission: 50 } });
    const wb = `WB-RT-MC-${tag}`;
    const oid = await createOrder(wb, { companyName: `RTCo2-${tag}` });
    await prisma.sheet.create({
      data: {
        sheetNumber: 'RT-MC',
        courierId: rtCourierId,
        courierName: 'RT Courier',
        date: new Date(),
        zone: 'Cairo',
      },
    });
    await prisma.order.update({
      where: { id: oid },
      data: { companyId: co2.id, status: 'OK', subStatus: 'FULL', collectedAmount: 700, sheetNumber: 'RT-MC' },
    });
    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: 'RT-MC' });
    expect(prev.status).toBe(200);
    const ours = (prev.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === `RTCo2-${tag}`
    );
    expect(ours).toBeDefined();
    expect(ours.ordersCount).toBe(1);
    expect(ours.companyCommissionTotal).toBe(50);
    expect(ours.companyDue).toBe(650);

    await prisma.settlement.deleteMany({ where: { companyId: co2.id } }).catch(() => {});
    await prisma.order.delete({ where: { id: oid } }).catch(() => {});
    await prisma.sheet.deleteMany({ where: { sheetNumber: 'RT-MC' } }).catch(() => {});
    await prisma.company.delete({ where: { id: co2.id } }).catch(() => {});
  });
});

describe('Authorization', () => {
  it('unauthenticated request to protected route returns 401', async () => {
    const res = await request(app).get('/api/orders');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHORIZED');
  });

  it('invalid token returns 401', async () => {
    const res = await request(app)
      .get('/api/orders')
      .set('Authorization', 'Bearer invalid-token-here');
    expect(res.status).toBe(401);
  });

  it('non-existent route returns 404', async () => {
    const res = await request(app)
      .get('/api/nonexistent')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(404);
  });
});

describe('Rate Limiting', () => {
  it('auth endpoints are not rate-limited in non-production', async () => {
    // Limiters are skipped outside production so local/dev use never gets locked out
    const res = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.headers['ratelimit-remaining']).toBeUndefined();
  });
});
