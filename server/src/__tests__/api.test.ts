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
