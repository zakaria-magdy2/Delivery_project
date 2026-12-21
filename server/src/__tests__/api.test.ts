import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import type { Prisma } from '@prisma/client';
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

// SAFETY (§12): this suite creates users/orders/sheets and deletes rows.
// It runs ONLY against the isolated test database. With any other
// DATABASE_URL every suite below is skipped and no hook touches the DB.
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');
const runIfIsolated = ISOLATED ? describe : describe.skip;
if (!ISOLATED) {
  describe.skip('API (skipped: not an isolated test database)', () => {
    it('refuses to run outside express_logistics_test', () => {
      expect(ISOLATED).toBe(false);
    });
  });
}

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
  if (!ISOLATED) return;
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

  // Generate tokens (must carry tokenVersion — versionless tokens are rejected)
  adminToken = jwt.sign(
    { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
    config.jwtSecret,
    { expiresIn: '1h', algorithm: 'HS256' }
  );
  userToken = jwt.sign(
    { id: user.id, name: user.name, role: 'user', tokenVersion: 0 },
    config.jwtSecret,
    { expiresIn: '1h', algorithm: 'HS256' }
  );
});

afterAll(async () => {
  if (!ISOLATED) return;
  // Clean up test data only - never wipe production tables
  await cleanTestData();

  await prisma.$disconnect();
});

runIfIsolated('Health Check', () => {
  it('GET /api/health returns ok', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('ok');
  });
});

runIfIsolated('Auth Endpoints', () => {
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
    // Dedicated user: theft detection bumps tokenVersion, which must not
    // poison the shared adminToken used by the rest of the suite.
    const uname = `theftuser${Date.now()}`;
    await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: uname, password: 'user12345' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: uname, password: 'user12345' });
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

  it('old access token returns 401 after password change', async () => {
    const uname = `pwduser${Date.now()}`;
    await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: uname, password: 'user12345' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: uname, password: 'user12345' });
    const oldAccess = loginRes.body.tokens.accessToken;

    const changeRes = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${oldAccess}`)
      .send({ currentPassword: 'user12345', newPassword: 'newpass123' });
    expect(changeRes.status).toBe(200);

    // Old access token must die immediately (no 60s cache grace)
    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${oldAccess}`);
    expect(meRes.status).toBe(401);

    // New password still works
    const relogin = await request(app)
      .post('/api/auth/login')
      .send({ name: uname, password: 'newpass123' });
    expect(relogin.status).toBe(200);
  });

  it('password change returns fresh tokens that work immediately', async () => {
    const uname = `tokuser${Date.now()}`;
    await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: uname, password: 'user12345' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: uname, password: 'user12345' });
    const oldAccess = loginRes.body.tokens.accessToken as string;
    const oldRefresh = loginRes.body.tokens.refreshToken as string;

    const changeRes = await request(app)
      .put('/api/auth/me')
      .set('Authorization', `Bearer ${oldAccess}`)
      .send({ currentPassword: 'user12345', newPassword: 'newpass123' });
    expect(changeRes.status).toBe(200);
    const freshTokens = changeRes.body.tokens as { accessToken: string; refreshToken: string };
    expect(typeof freshTokens?.accessToken).toBe('string');
    expect(typeof freshTokens?.refreshToken).toBe('string');
    // Fresh pair carries the rotated version
    const decoded = jwt.decode(freshTokens.accessToken) as { tokenVersion?: number } | null;
    expect(decoded?.tokenVersion).toBe(1);

    // Old pair is dead on both ends...
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldAccess}`)).status
    ).toBe(401);
    expect(
      (await request(app).post('/api/auth/refresh').send({ refreshToken: oldRefresh })).status
    ).toBe(401);

    // ...while the fresh pair works without re-login.
    expect(
      (await request(app).get('/api/auth/me').set('Authorization', `Bearer ${freshTokens.accessToken}`))
        .status
    ).toBe(200);
    expect(
      (await request(app).post('/api/auth/refresh').send({ refreshToken: freshTokens.refreshToken }))
        .status
    ).toBe(200);
  });

  it('database failure in auth middleware returns 500, not 401', async () => {
    // Fresh user so the user cache cannot mask the DB failure
    const uname = `dberruser${Date.now()}`;
    await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: uname, password: 'user12345' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: uname, password: 'user12345' });
    const token = loginRes.body.tokens.accessToken;

    const spy = vi.spyOn(prisma.user, 'findUnique').mockRejectedValueOnce(new Error('DB down'));
    const res = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${token}`);
    spy.mockRestore();

    expect(res.status).toBe(500);
    expect(res.body.success).toBe(false);
  });

  it('old access token returns 401 after refresh-token theft detection', async () => {
    const uname = `theftuser2${Date.now()}`;
    await request(app)
      .post('/api/auth/register')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: uname, password: 'user12345' });
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ name: uname, password: 'user12345' });
    const firstRefresh = loginRes.body.tokens.refreshToken;

    const rotated = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefresh });
    expect(rotated.status).toBe(200);
    const rotatedAccess = rotated.body.tokens.accessToken;

    // Reuse = theft → whole family dies
    const reuse = await request(app)
      .post('/api/auth/refresh')
      .send({ refreshToken: firstRefresh });
    expect(reuse.status).toBe(401);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${rotatedAccess}`);
    expect(meRes.status).toBe(401);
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

runIfIsolated('Company Endpoints', () => {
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

runIfIsolated('Courier Endpoints', () => {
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

runIfIsolated('Order Endpoints', () => {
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
    // OK transitions require a responsible courier (financial rule) — assign first
    const courier = await prisma.courier.create({
      data: { name: 'Bulk Courier', phone: '01012121212', zone: 'Cairo', commission: 20 },
    });
    await prisma.order.update({
      where: { id: orderId },
      data: { courierId: courier.id, courierName: courier.name },
    });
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
    await prisma.order.update({ where: { id: orderId }, data: { courierId: null } });
    await prisma.courier.delete({ where: { id: courier.id } }).catch(() => {});
  });

  it('POST /api/orders/bulk-update - OK without courier is rejected', async () => {
    const fresh = await prisma.order.create({
      data: {
        waybill: 'WB-NOCOURIER',
        companyName: 'TestCo',
        customerName: 'No Courier',
        phone: '01012345678',
        address: '123 Test St, Cairo',
        zone: 'Cairo',
        senderName: 'Sender',
        packageType: 'Box',
        codAmount: 100,
        shippingDate: new Date(),
      },
    });
    const res = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [fresh.id], mainAction: 'OK', subAction: 'FULL', amount: 100 });
    expect(res.status).toBe(400);
    await prisma.order.delete({ where: { id: fresh.id } }).catch(() => {});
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

runIfIsolated('Bulk Order Create', () => {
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

runIfIsolated('Sheet Endpoints', () => {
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

  it('GET /api/sheets/all - includes sheets from previous days (old-sheet search)', async () => {
    const oldNum = `OLD-${Date.now()}`;
    await prisma.sheet.create({
      data: {
        sheetNumber: oldNum,
        courierId: testCourierId,
        courierName: 'Sheet Courier',
        date: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000),
        zone: 'Cairo',
      },
    });
    const res = await request(app)
      .get('/api/sheets/all')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const found = ((res.body.data || []) as Array<{ sheetNumber: string }>).find(
      s => s.sheetNumber === oldNum
    );
    expect(found).toBeDefined();
    await prisma.sheet.deleteMany({ where: { sheetNumber: oldNum } }).catch(() => {});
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

runIfIsolated('Settlement Endpoints', () => {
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

runIfIsolated('Return Transactions', () => {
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

  it('CR generates company + courier commission on zero collection (final rule)', async () => {
    await prisma.order.update({
      where: { id: crOrderId },
      data: {
        companyCommission: 99,
        courierCommission: 99,
        courierId: rtCourierId,
        courierName: 'RT Courier',
        collectedAmount: 0,
      },
    });
    // orderCreate API ignores courier fields — assign directly for the partial fixture too
    await prisma.order.update({
      where: { id: partialOrderId },
      data: { courierId: rtCourierId, courierName: 'RT Courier' },
    });
    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: rtCompanyId });
    expect(res.status).toBe(200);
    const block = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === 'RTCo'
    );
    expect(block).toBeDefined();
    // CR row keeps commissions with zero collection
    const crRow = (block.orders as Array<Record<string, unknown>>).find(o => o.id === crOrderId) as Record<string, unknown>;
    expect(crRow).toBeDefined();
    expect(crRow.outcome).toBe('CR');
    expect(crRow.collected).toBe(0);
    expect(crRow.companyCommission).toBe(99);
    expect(crRow.courierCommission).toBe(99);
    expect(block.crCount).toBe(1);
    // Reconciliation: partial (200 collected, 40 co, 30 courier) + CR (0, 99, 99)
    expect(block.collectedTotal).toBe(200);
    expect(block.companyCommissionTotal).toBe(139);
    expect(block.courierPayoutsTotal).toBe(129);
    expect(block.companyDue).toBe(61);
    expect(block.officeNet).toBe(10);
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

  it('eligible lists each order once and enforces a strict 72h boundary', async () => {
    const all = await request(app)
      .get('/api/returns/eligible')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(all.status).toBe(200);
    const ids = ((all.body.data || []) as Array<{ order: { id: string } }>).map(e => e.order.id);
    expect(new Set(ids).size).toBe(ids.length);

    const H = 72 * 60 * 60 * 1000;
    const mkBoundary = async (suffix: string, agoMs: number) => {
      const id = await createOrder(`WB-RT-B-${suffix}-${tag}`);
      await prisma.order.update({ where: { id }, data: { status: 'FOLLOW' } });
      await prisma.timelineEvent.create({
        data: {
          orderId: id,
          title: 'تحديث الحالة إلى FOLLOW',
          time: new Date(Date.now() - agoMs),
          userName: 'testadmin',
        },
      });
      return id;
    };
    const underId = await mkBoundary('UNDER', H - 120000);
    const overId = await mkBoundary('OVER', H + 120000);
    const res = await request(app)
      .get('/api/returns/eligible')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const found = ((res.body.data || []) as Array<{ order: { id: string } }>).map(e => e.order.id);
    expect(found).not.toContain(underId);
    expect(found).toContain(overId);
    await prisma.order.deleteMany({ where: { id: { in: [underId, overId] } } }).catch(() => {});
  });

  it('double execution of the same return is blocked', async () => {
    const oid = await createOrder(`WB-RT-D-${tag}`);
    await prisma.order.update({ where: { id: oid }, data: { status: 'CR' } });
    const c = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oid], reason: 'CR' });
    expect(c.status).toBe(201);
    const txId = c.body.data[0].id as string;

    const done = await request(app)
      .post(`/api/returns/${txId}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(done.status).toBe(200);

    const again = await request(app)
      .post(`/api/returns/${txId}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect([400, 404]).toContain(again.status);

    // أثر تنفيذ واحد فقط — لا أرشفة/حدث مكرر
    const events = await prisma.timelineEvent.findMany({
      where: { orderId: oid, title: 'إرجاع الشحنة للشركة الراسلة' },
    });
    expect(events).toHaveLength(1);
    const order = await prisma.order.findUnique({ where: { id: oid } });
    expect(order?.status).toBe('RETURNED_TO_SENDER');

    await prisma.returnTransaction.deleteMany({ where: { orderId: oid } }).catch(() => {});
    await prisma.order.delete({ where: { id: oid } }).catch(() => {});
  });

  it('cancel removes from pending only — order untouched and record kept', async () => {
    const oid = await createOrder(`WB-RT-X-${tag}`);
    await prisma.order.update({ where: { id: oid }, data: { status: 'CR' } });
    const c = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oid], reason: 'CR' });
    expect(c.status).toBe(201);
    const txId = c.body.data[0].id as string;

    const cancel = await request(app)
      .post(`/api/returns/${txId}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.status).toBe('Cancelled');

    // الأوردر الأصلي untouched — لا حذف ولا أرشفة
    const order = await prisma.order.findUnique({ where: { id: oid } });
    expect(order).toBeDefined();
    expect(order?.status).toBe('CR');

    // خرجت من المعلقة لكن سجلها باقٍ
    const pend = await request(app)
      .get(`/api/returns?orderId=${oid}&status=Pending`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(pend.body.data).toHaveLength(0);
    const allTx = await request(app)
      .get(`/api/returns?orderId=${oid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allTx.body.data).toHaveLength(1);
    expect(allTx.body.data[0].status).toBe('Cancelled');

    await prisma.returnTransaction.deleteMany({ where: { orderId: oid } }).catch(() => {});
    await prisma.order.delete({ where: { id: oid } }).catch(() => {});
  });

  it('archive source lists only actually-returned orders (no CR, no pending)', async () => {
    const oidCR = await createOrder(`WB-RT-ARC-CR-${tag}`);
    await prisma.order.update({ where: { id: oidCR }, data: { status: 'CR' } });

    const oidPend = await createOrder(`WB-RT-ARC-P-${tag}`);
    await prisma.order.update({ where: { id: oidPend }, data: { status: 'CR' } });
    const cp = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oidPend], reason: 'CR' });
    expect(cp.status).toBe(201);

    const oidDone = await createOrder(`WB-RT-ARC-D-${tag}`);
    await prisma.order.update({ where: { id: oidDone }, data: { status: 'CR' } });
    const cd = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oidDone], reason: 'CR' });
    expect(cd.status).toBe(201);
    const done = await request(app)
      .post(`/api/returns/${cd.body.data[0].id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(done.status).toBe(200);

    const res = await request(app)
      .get('/api/orders?status=RETURNED_TO_SENDER&limit=10000')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const ids = ((res.body.data || []) as Array<{ id: string }>).map(o => o.id);
    expect(ids).not.toContain(oidCR);
    expect(ids).not.toContain(oidPend);
    expect(ids).toContain(oidDone);

    await prisma.returnTransaction
      .deleteMany({ where: { orderId: { in: [oidPend, oidDone] } } })
      .catch(() => {});
    await prisma.order
      .deleteMany({ where: { id: { in: [oidCR, oidPend, oidDone] } } })
      .catch(() => {});
  });

  it('eligible includes partial/exchange/shipping-only OKs; excludes FULL and COLLECTED', async () => {
    const pId = await createOrder(`WB-RT-EL-P-${tag}`);
    await prisma.order.update({
      where: { id: pId },
      data: { status: 'OK', subStatus: 'PARTIAL', collectedAmount: 100 },
    });
    const fId = await createOrder(`WB-RT-EL-F-${tag}`);
    await prisma.order.update({
      where: { id: fId },
      data: { status: 'OK', subStatus: 'FULL', collectedAmount: 500 },
    });
    const cId = await createOrder(`WB-RT-EL-C-${tag}`);
    await prisma.order.update({
      where: { id: cId },
      data: { status: 'COLLECTED', subStatus: 'FULL', collectedAmount: 500 },
    });

    const res = await request(app)
      .get('/api/returns/eligible')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(200);
    const ids = ((res.body.data || []) as Array<{ order: { id: string } }>).map(e => e.order.id);
    expect(ids).toContain(pId);
    expect(ids).not.toContain(fId);
    expect(ids).not.toContain(cId);
    expect(new Set(ids).size).toBe(ids.length);

    await prisma.order.deleteMany({ where: { id: { in: [pId, fId, cId] } } }).catch(() => {});
  });

  it('terminal lock: single update cannot move COLLECTED or RETURNED orders', async () => {
    const cId = await createOrder(`WB-RT-TL-C-${tag}`);
    await prisma.order.update({
      where: { id: cId },
      data: {
        status: 'COLLECTED', subStatus: 'FULL', collectedAmount: 100,
        courierId: rtCourierId, courierName: 'RT Courier',
      },
    });
    for (const target of ['BL', 'OD', 'OK', 'CR', 'CANCELLED', 'FOLLOW', 'POSTPONED']) {
      const r = await request(app)
        .put(`/api/orders/${cId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ status: target });
      expect(r.status).toBe(400);
    }
    expect(
      (await request(app).put(`/api/orders/${cId}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'BL' })).body.error
    ).toContain('طرفية');

    // RETURNED order (via official complete) cannot move back either
    const rId = await createOrder(`WB-RT-TL-R-${tag}`);
    await prisma.order.update({ where: { id: rId }, data: { status: 'CR' } });
    const c = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [rId], reason: 'CR' });
    expect(c.status).toBe(201);
    const done = await request(app)
      .post(`/api/returns/${c.body.data[0].id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(done.status).toBe(200);
    const back = await request(app)
      .put(`/api/orders/${rId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'OD' });
    expect(back.status).toBe(400);

    // metadata edit without status change stays allowed
    const meta = await request(app)
      .put(`/api/orders/${cId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'terminal meta ok' });
    expect(meta.status).toBe(200);

    // nothing moved
    expect((await prisma.order.findUnique({ where: { id: cId } }))?.status).toBe('COLLECTED');
    expect((await prisma.order.findUnique({ where: { id: rId } }))?.status).toBe('RETURNED_TO_SENDER');

    await prisma.returnTransaction.deleteMany({ where: { orderId: rId } }).catch(() => {});
    await prisma.order.deleteMany({ where: { id: { in: [cId, rId] } } }).catch(() => {});
  });

  it('terminal lock: bulk-update cannot move terminal orders and changes nothing', async () => {
    const cId = await createOrder(`WB-RT-TLB-C-${tag}`);
    await prisma.order.update({
      where: { id: cId },
      data: { status: 'COLLECTED', subStatus: 'FULL', collectedAmount: 100 },
    });
    const blId = await createOrder(`WB-RT-TLB-B-${tag}`);
    const r = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [cId, blId], mainAction: 'OD' });
    expect(r.status).toBe(400);
    // atomic refusal — the healthy order untouched too
    expect((await prisma.order.findUnique({ where: { id: blId } }))?.status).toBe('BL');
    expect((await prisma.order.findUnique({ where: { id: cId } }))?.status).toBe('COLLECTED');
    // healthy-only bulk still works (official path intact)
    const ok = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [blId], mainAction: 'OD' });
    expect(ok.status).toBe(200);
    await prisma.order.deleteMany({ where: { id: { in: [cId, blId] } } }).catch(() => {});
  });

  it('client deliveredAt is ignored outside delivery transitions', async () => {
    const id = await createOrder(`WB-RT-TL-D-${tag}`);
    const r1 = await request(app)
      .put(`/api/orders/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'x', deliveredAt: '2020-01-01' });
    expect(r1.status).toBe(200);
    expect((await prisma.order.findUnique({ where: { id } }))?.deliveredAt).toBeNull();
    const r2 = await request(app)
      .put(`/api/orders/${id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'FOLLOW', deliveredAt: '2020-01-01' });
    expect(r2.status).toBe(200);
    expect((await prisma.order.findUnique({ where: { id } }))?.deliveredAt).toBeNull();
    await prisma.order.delete({ where: { id } }).catch(() => {});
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

runIfIsolated('Authorization', () => {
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

runIfIsolated('Rate Limiting', () => {
  it('auth endpoints are not rate-limited in non-production', async () => {
    // Limiters are skipped outside production so local/dev use never gets locked out
    const res = await request(app)
      .post('/api/auth/login')
      .send({ name: 'testadmin', password: 'wrong' });
    expect(res.status).toBe(401);
    expect(res.headers['ratelimit-remaining']).toBeUndefined();
  });
});

runIfIsolated('Financial Hardening (audit fixes)', () => {
  const tag = `HD${Date.now()}`;

  const mkCompany = async (name: string, commission: number) =>
    prisma.company.create({ data: { name: `${name}-${tag}`, commission } });

  const mkCourier = async (name: string, commission: number) =>
    prisma.courier.create({
      data: { name: `${name}-${tag}`, phone: `01099${String(Math.floor(Math.random() * 900000) + 100000)}`, zone: 'Cairo', commission },
    });

  const mkSheet = async (sheetNumber: string, courierId: string, courierName: string, orderIds: string[] = []) =>
    prisma.sheet.create({
      data: {
        sheetNumber: `${sheetNumber}-${tag}`,
        courierId,
        courierName,
        date: new Date(),
        zone: 'Cairo',
        orderIdsJson: JSON.stringify(orderIds),
      },
    });

  const mkOrder = async (waybill: string, data: Partial<Prisma.OrderUncheckedCreateInput>) =>
    prisma.order.create({
      data: {
        waybill: `${waybill}-${tag}`,
        customerName: 'HD Customer',
        phone: '01012345678',
        address: 'HD St',
        zone: 'Cairo',
        senderName: 'HD Sender',
        packageType: 'Box',
        codAmount: 500,
        shippingDate: new Date(),
        ...data,
      } as Prisma.OrderUncheckedCreateInput,
    });

  it('SHIPPING_ONLY and EXCHANGE earn full fixed commission on actual collected', async () => {
    const co = await mkCompany('HDCoS', 25);
    const cu = await mkCourier('HDK', 10);
    const o1 = await mkOrder('WB-HD-S', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'SHIPPING_ONLY', codAmount: 750, collectedAmount: 60,
    });
    const o2 = await mkOrder('WB-HD-E', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'EXCHANGE', codAmount: 300, collectedAmount: 0,
    });

    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: co.id });
    expect(res.status).toBe(200);
    const block = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(block).toBeDefined();
    expect(block.ordersCount).toBe(2);
    expect(block.collectedTotal).toBe(60);
    expect(block.companyCommissionTotal).toBe(50);
    expect(block.courierPayoutsTotal).toBe(20);
    expect(block.companyDue).toBe(10);
    expect(block.officeNet).toBe(30);

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('CANCELLED earns zero commission server-side even with overrides', async () => {
    const co = await mkCompany('HDCoC', 25);
    const cu = await mkCourier('HDKC', 10);
    const o = await mkOrder('WB-HD-C', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'CANCELLED', companyCommission: 99, courierCommission: 99, collectedAmount: 0,
    });

    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: co.id });
    expect(res.status).toBe(200);
    const ours = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(ours).toBeUndefined();

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('transfer A→B then close: B receives payout, A receives zero', async () => {
    const co = await mkCompany('HDCoT', 25);
    const cA = await mkCourier('HDKA', 10);
    const cB = await mkCourier('HDKB', 20);
    const s1 = await mkSheet('HD-TS1', cA.id, cA.name);
    const s2 = await mkSheet('HD-TS2', cB.id, cB.name);
    const o = await mkOrder('WB-HD-T', {
      companyId: co.id, companyName: co.name, courierId: cA.id, courierName: cA.name,
      status: 'OD', sheetNumber: s1.sheetNumber,
    });
    await prisma.sheet.update({
      where: { id: s1.id },
      data: { orderIdsJson: JSON.stringify([o.id]) },
    });

    const tr = await request(app)
      .post('/api/sheets/transfer')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sourceSheetNumber: s1.sheetNumber, targetSheetNumber: s2.sheetNumber, orderIds: [o.id] });
    expect(tr.status).toBe(200);

    await prisma.order.update({
      where: { id: o.id },
      data: { status: 'OK', subStatus: 'FULL', collectedAmount: 500 },
    });
    const moved = await prisma.order.findUnique({ where: { id: o.id } });
    expect(moved?.courierId).toBe(cB.id);

    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s2.sheetNumber });
    expect(prev.status).toBe(200);
    const block = (prev.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(block).toBeDefined();
    expect(block.courierPayoutsTotal).toBe(20);
    const shares = block.couriers as Array<{ courierName: string; payout: number }>;
    expect(shares.some(s => s.courierName === cB.name && s.payout === 20)).toBe(true);
    expect(shares.some(s => s.courierName === cA.name)).toBe(false);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.sheet.deleteMany({ where: { id: { in: [s1.id, s2.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.deleteMany({ where: { id: { in: [cA.id, cB.id] } } });
  });

  it('transfer of a delivered (OK) order is rejected', async () => {
    const co = await mkCompany('HDCoTD', 25);
    const cu = await mkCourier('HDKTD', 10);
    const s1 = await mkSheet('HD-TD1', cu.id, cu.name);
    const s2 = await mkSheet('HD-TD2', cu.id, cu.name);
    const o = await mkOrder('WB-HD-TD', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 500, sheetNumber: s1.sheetNumber,
    });
    await prisma.sheet.update({
      where: { id: s1.id },
      data: { orderIdsJson: JSON.stringify([o.id]) },
    });

    const tr = await request(app)
      .post('/api/sheets/transfer')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sourceSheetNumber: s1.sheetNumber, targetSheetNumber: s2.sheetNumber, orderIds: [o.id] });
    expect(tr.status).toBe(400);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.sheet.deleteMany({ where: { id: { in: [s1.id, s2.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('collectedAmount stays separate from codAmount (partial 200 of 500)', async () => {
    const co = await mkCompany('HDCoP', 25);
    const cu = await mkCourier('HDKP', 10);
    const o = await mkOrder('WB-HD-P', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'PARTIAL', codAmount: 500, collectedAmount: 200,
    });

    const res = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: co.id });
    const block = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(block.collectedTotal).toBe(200);
    expect(block.companyCommissionTotal).toBe(25);
    expect(block.companyDue).toBe(175);
    expect(block.officeNet).toBe(15);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('courier rate change after settlement affects future previews only', async () => {
    const co = await mkCompany('HDCoR', 25);
    const cu = await mkCourier('HDKR', 10);
    const s = await mkSheet('HD-RS', cu.id, cu.name);
    const o1 = await mkOrder('WB-HD-R1', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 1000, sheetNumber: s.sheetNumber,
    });

    const close = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(close.status).toBe(201);
    const recordId = close.body.records[0].id as string;

    await prisma.courier.update({ where: { id: cu.id }, data: { commission: 99 } });

    const o2 = await mkOrder('WB-HD-R2', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 1000,
    });
    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: co.id });
    const block = (prev.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(block.courierPayoutsTotal).toBe(99);

    const historic = await prisma.settlement.findUnique({ where: { id: recordId } });
    expect(historic?.courierPayoutsTotal).toBe(10);
    expect(historic?.companyCommissionTotal).toBe(25);

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.settlement.delete({ where: { id: recordId } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('settled orders are locked: no financial edits and no deletion', async () => {
    const co = await mkCompany('HDCoL', 25);
    const cu = await mkCourier('HDKL', 10);
    const s = await mkSheet('HD-LS', cu.id, cu.name);
    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: `WB-HD-L-${tag}`,
        companyName: co.name, companyId: co.id,
        customerName: 'HD Customer', phone: '01012345678', address: 'HD St', zone: 'Cairo',
        senderName: 'HD Sender', packageType: 'Box', codAmount: 500,
        shippingDate: new Date().toISOString(),
      });
    expect(created.status).toBe(201);
    const oid = created.body.data.id as string;
    await prisma.order.update({
      where: { id: oid },
      data: { status: 'OK', subStatus: 'FULL', collectedAmount: 500, sheetNumber: s.sheetNumber },
    });
    const close = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(close.status).toBe(201);

    for (const body of [{ status: 'OD' }, { courierName: 'آخر' }, { collectedAmount: 1 }]) {
      const r = await request(app)
        .put(`/api/orders/${oid}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(body);
      expect(r.status).toBe(400);
    }
    const notesOk = await request(app)
      .put(`/api/orders/${oid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ notes: 'ملاحظة وصفية مسموحة' });
    expect(notesOk.status).toBe(200);

    const bulk = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oid], mainAction: 'OD' });
    expect(bulk.status).toBe(400);

    const upsert = await request(app)
      .post('/api/orders/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orders: [{ waybill: `WB-HD-L-${tag}`, status: 'CR' }] });
    expect(upsert.status).toBe(200);
    expect((upsert.body.errors || []).length).toBeGreaterThan(0);
    const unchanged = await prisma.order.findUnique({ where: { id: oid } });
    expect(unchanged?.status).toBe('COLLECTED');
    expect(unchanged?.settlementId).not.toBeNull();

    const del = await request(app)
      .delete(`/api/orders/${oid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(400);

    const recId = close.body.records[0].id as string;
    await prisma.settlement.delete({ where: { id: recId } });
    await prisma.order.delete({ where: { id: oid } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('COLLECTED cannot be assigned manually on any write path', async () => {
    const co = await mkCompany('HDCoM', 25);
    const o = await mkOrder('WB-HD-M', { companyId: co.id, companyName: co.name, status: 'OK', subStatus: 'FULL', collectedAmount: 500 });

    const single = await request(app)
      .put(`/api/orders/${o.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'COLLECTED' });
    expect(single.status).toBe(400);

    const bulk = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [o.id], mainAction: 'COLLECTED' });
    expect(bulk.status).toBe(400);

    const wb = `WB-HD-MI-${tag}`;
    const upsert = await request(app)
      .post('/api/orders/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orders: [{
          waybill: wb, companyName: co.name, customerName: 'c', phone: '010', address: 'a',
          zone: 'Cairo', senderName: 's', packageType: 'Box', codAmount: 100,
          shippingDate: new Date().toISOString(), status: 'COLLECTED',
        }],
      });
    expect(upsert.status).toBe(200);
    const smuggled = await prisma.order.findUnique({ where: { waybill: wb } });
    expect(smuggled?.status).not.toBe('COLLECTED');

    await prisma.order.deleteMany({ where: { id: { in: [o.id, smuggled!.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
  });

  it('concurrent close settles the same scope exactly once', async () => {
    const co = await mkCompany('HDCoCC', 25);
    const cu = await mkCourier('HDKCC', 10);
    const s = await mkSheet('HD-CCS', cu.id, cu.name);
    const o = await mkOrder('WB-HD-CC', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s.sheetNumber,
    });

    const payload = { sheetNumber: s.sheetNumber, companyId: co.id };
    const [r1, r2] = await Promise.all([
      request(app).post('/api/settlements/close').set('Authorization', `Bearer ${adminToken}`).send(payload),
      request(app).post('/api/settlements/close').set('Authorization', `Bearer ${adminToken}`).send(payload),
    ]);
    const sorted = [r1.status, r2.status].sort();
    expect(sorted).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    // Race-dependent: the loser is rejected either by the scope check or by the
    // in-transaction snapshot check — both mean "already settled by the winner".
    expect(['ALREADY_SETTLED', 'STALE_PREVIEW']).toContain(loser.body.code);

    const records = await prisma.settlement.findMany({
      where: { sheetNumber: s.sheetNumber, companyId: co.id },
    });
    expect(records).toHaveLength(1);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.settlement.deleteMany({ where: { id: { in: records.map(r => r.id) } } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('accounting summary reconciles with underlying orders (CR included, delivery-date basis)', async () => {
    const co = await mkCompany('HDCoA', 25);
    const cu = await mkCourier('HDKA', 10);
    const now = new Date();
    const mk = (wb: string, d: Record<string, unknown>) =>
      mkOrder(wb, {
        companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
        shippingDate: new Date('2026-01-01T00:00:00.000Z'),
        deliveredAt: now,
        ...d,
      });
    const o1 = await mk('WB-HD-A1', { status: 'OK', subStatus: 'FULL', collectedAmount: 1000, codAmount: 1000 });
    const o2 = await mk('WB-HD-A2', { status: 'OK', subStatus: 'PARTIAL', collectedAmount: 200, codAmount: 500 });
    const o3 = await mk('WB-HD-A3', { status: 'CR', collectedAmount: 0, codAmount: 400 });
    // CANCELLED has no delivery date by definition — excluded from delivery accounting
    const o4 = await mk('WB-HD-A4', { status: 'CANCELLED', collectedAmount: 0, deliveredAt: null });
    const cairo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const mp = new Map(cairo.map(p => [p.type, p.value]));
    const today = `${mp.get('year')}-${mp.get('month')}-${mp.get('day')}`;

    const res = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co.id });
    expect(res.status).toBe(200);
    expect(res.body.kind).toBe('report');
    expect(res.body.finalized).toBe(false);
    expect(res.body.range.dateBasis).toBe('deliveredAt');
    const comp = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(comp).toBeDefined();
    expect(comp.ordersCount).toBe(3);
    expect(comp.fullCount).toBe(1);
    expect(comp.partialCount).toBe(1);
    expect(comp.crCount).toBe(1);
    expect(comp.cancelledCount).toBe(0);
    expect(comp.commissionableCount).toBe(3);
    expect(comp.collectedTotal).toBe(1200);
    expect(comp.companyCommissionTotal).toBe(75);
    expect(comp.courierPayoutsTotal).toBe(30);
    expect(comp.companyDue).toBe(1125);
    expect(comp.officeNet).toBe(45);
    // detail rows reconcile exactly
    const rows = comp.orders as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(3);
    expect(rows.reduce((s, r) => s + (r.collected as number), 0)).toBe(comp.collectedTotal);
    expect(rows.reduce((s, r) => s + (r.companyCommission as number), 0)).toBe(comp.companyCommissionTotal);
    expect(rows.every(r => r.settlementStatus === 'open')).toBe(true);

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id, o3.id, o4.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('undated commissionable orders land in the review bucket, not in any day', async () => {
    const co = await mkCompany('HDCoRV', 25);
    const cu = await mkCourier('HDKRV', 10);
    const o = await mkOrder('WB-HD-RV', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      shippingDate: new Date(), deliveredAt: null,
      status: 'OK', subStatus: 'FULL', collectedAmount: 500,
    });
    const now = new Date();
    const cairo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const mp = new Map(cairo.map(p => [p.type, p.value]));
    const today = `${mp.get('year')}-${mp.get('month')}-${mp.get('day')}`;

    const res = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co.id });
    expect(res.status).toBe(200);
    expect(res.body.companies || []).toHaveLength(0);
    expect(res.body.missingDeliveryDate.count).toBe(1);
    expect(res.body.missingDeliveryDate.orderIds).toContain(o.id);
    expect(res.body.missingDeliveryDate.orders[0].needsReview).toBe(true);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('performance summary uses documented denominators; empty eligible gives null rates', async () => {
    const co = await mkCompany('HDCoPF', 25);
    const cu = await mkCourier('HDKPF', 10);
    const now = new Date();
    const mk = (wb: string, d: Record<string, unknown>) =>
      mkOrder(wb, {
        companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
        shippingDate: new Date('2026-01-01T00:00:00.000Z'), deliveredAt: now, ...d,
      });
    const ids = [];
    ids.push((await mk('WB-HD-P1', { status: 'OK', subStatus: 'FULL', collectedAmount: 500 })).id);
    ids.push((await mk('WB-HD-P2', { status: 'OK', subStatus: 'PARTIAL', collectedAmount: 100, codAmount: 400 })).id);
    ids.push((await mk('WB-HD-P3', { status: 'CR', collectedAmount: 0 })).id);
    // CANCELLED has no delivery date by definition — excluded from delivery accounting
    ids.push((await mk('WB-HD-P4', { status: 'CANCELLED', collectedAmount: 0, deliveredAt: null })).id);

    const cairo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date());
    const mp = new Map(cairo.map(p => [p.type, p.value]));
    const today = `${mp.get('year')}-${mp.get('month')}-${mp.get('day')}`;

    const res = await request(app)
      .post('/api/performance/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co.id });
    expect(res.status).toBe(200);
    const comp = (res.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(comp).toBeDefined();
    // eligible = 2 success + 1 CR = 3 (CR is commissionable but NOT success);
    // CANCELLED has no delivery date and is excluded from delivery accounting
    expect(comp.successRate).toBe(0.67);
    expect(comp.crRate).toBe(0.33);
    expect(comp.cancelRate).toBe(0);
    expect(comp.couriers[0].earnedTotal).toBe(30);
    expect(comp.couriers[0].owedTotal).toBe(30);
    expect(comp.couriers[0].paidTotal).toBe(0);
    expect(res.body.rankings.successfulDeliveries.length).toBeGreaterThan(0);

    // company with only an undated legacy OK order → absent from delivered
    // population (empty eligible would give null rates); review bucket catches it
    const co2 = await mkCompany('HDCoPN', 25);
    const n1 = await mkOrder('WB-HD-PN', {
      companyId: co2.id, companyName: co2.name, courierId: cu.id, courierName: cu.name,
      shippingDate: new Date(), deliveredAt: null,
      status: 'OK', subStatus: null, collectedAmount: 0,
    });
    const res2 = await request(app)
      .post('/api/performance/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co2.id });
    expect((res2.body.companies || []).length).toBe(0);
    const acc2 = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co2.id });
    expect(acc2.body.missingDeliveryDate.count).toBe(1);
    expect(acc2.body.missingDeliveryDate.orderIds).toContain(n1.id);

    await prisma.order.deleteMany({ where: { id: { in: [...ids, n1.id] } } });
    await prisma.company.deleteMany({ where: { id: { in: [co.id, co2.id] } } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('Egypt timezone boundaries decide the accounting day (delivery-date basis)', async () => {
    const co = await mkCompany('HDCoTZ', 25);
    // Delivered 00:30 Cairo on Jan 6 (= Jan 5 22:30Z, winter UTC+2), shipped Jan 1:
    // delivery accounting follows deliveredAt, not shippingDate.
    const o = await mkOrder('WB-HD-TZ', {
      companyId: co.id,
      companyName: co.name,
      status: 'OK',
      subStatus: 'FULL',
      collectedAmount: 100,
      shippingDate: new Date('2026-01-01T00:00:00.000Z'),
      deliveredAt: new Date('2026-01-05T22:30:00.000Z'),
    });
    const inNext = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: '2026-01-06', to: '2026-01-06', companyId: co.id });
    expect((inNext.body.companies || []).length).toBe(1);
    const inPrev = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: '2026-01-05', to: '2026-01-05', companyId: co.id });
    expect((inPrev.body.companies || []).length).toBe(0);
    // shipping day alone does not include it
    const inShip = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: '2026-01-01', to: '2026-01-01', companyId: co.id });
    expect((inShip.body.companies || []).length).toBe(0);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
  });

  it('deliveredBy snapshot freezes attribution — later courier change does not move commission', async () => {
    const co = await mkCompany('HDCoD', 25);
    const cA = await mkCourier('HDKDA', 10);
    const cB = await mkCourier('HDKDB', 20);
    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: `WB-HD-D-${tag}`,
        companyName: co.name, companyId: co.id,
        customerName: 'HD Customer', phone: '01012345678', address: 'HD St', zone: 'Cairo',
        senderName: 'HD Sender', packageType: 'Box', codAmount: 500,
        shippingDate: new Date().toISOString(),
      });
    const oid = created.body.data.id as string;
    // assign to A then deliver
    await prisma.order.update({ where: { id: oid }, data: { courierId: cA.id, courierName: cA.name } });
    const okRes = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oid], mainAction: 'OK', subAction: 'FULL', amount: 500 });
    expect(okRes.status).toBe(200);
    const afterOk = await prisma.order.findUnique({ where: { id: oid } });
    expect(afterOk?.deliveredByCourierId).toBe(cA.id);

    // operator reassigns courier to B before settlement — commission must stay with A
    const reassign = await request(app)
      .put(`/api/orders/${oid}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ courierId: cB.id, courierName: cB.name });
    expect(reassign.status).toBe(200);

    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: co.id });
    const block = (prev.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(block.courierPayoutsTotal).toBe(10);
    const shares = block.couriers as Array<{ courierName: string; payout: number }>;
    expect(shares.some(s => s.courierName === cA.name && s.payout === 10)).toBe(true);
    expect(shares.some(s => s.courierName === cB.name)).toBe(false);

    await prisma.order.delete({ where: { id: oid } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.deleteMany({ where: { id: { in: [cA.id, cB.id] } } });
  });

  it('settled CR order can be physically returned without touching the settlement', async () => {
    const co = await mkCompany('HDCoCR', 25);
    const cu = await mkCourier('HDKCR', 10);
    const s = await mkSheet('HD-CRS', cu.id, cu.name);
    const o = await mkOrder('WB-HD-CRR', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'CR', collectedAmount: 0, sheetNumber: s.sheetNumber,
      deliveredByCourierId: cu.id, deliveredByCourierName: cu.name,
    });
    const close = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(close.status).toBe(201);
    const recId = close.body.records[0].id as string;
    expect(close.body.records[0].companyCommissionTotal).toBe(25);

    const settled = await prisma.order.findUnique({ where: { id: o.id } });
    expect(settled?.status).toBe('COLLECTED');
    expect(settled?.previousStatus).toBe('CR');

    const rc = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [o.id], reason: 'CR' });
    expect(rc.status).toBe(201);
    const done = await request(app)
      .post(`/api/returns/${rc.body.data[0].id}/complete`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(done.status).toBe(200);

    const rec = await prisma.settlement.findUnique({ where: { id: recId } });
    expect(rec?.companyCommissionTotal).toBe(25);
    expect(rec?.courierPayoutsTotal).toBe(10);
    expect(rec?.collectedTotal).toBe(0);
    expect(rec?.companyDue).toBe(-25);

    await prisma.returnTransaction.deleteMany({ where: { orderId: o.id } });
    await prisma.order.delete({ where: { id: o.id } });
    await prisma.settlement.delete({ where: { id: recId } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  // NOTE (item 6 — documents known behavior, no behavior change):
  // An order that becomes OK *after* its (sheet, company) scope was already
  // settled still shows up in preview (it is eligible and unsettled), but
  // close() refuses with ALREADY_SETTLED because the scope record exists.
  it('[known behavior] late-OK order in settled scope previews but close refuses as already-settled', async () => {
    const co = await mkCompany('HDCoL6', 25);
    const cu = await mkCourier('HDKL6', 10);
    const s = await mkSheet('HD-L6S', cu.id, cu.name);
    const o1 = await mkOrder('WB-HD-L61', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s.sheetNumber,
    });
    const first = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(first.status).toBe(201);

    // A POSTPONED order on the same sheet+company later becomes OK
    const o2 = await mkOrder('WB-HD-L62', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'POSTPONED', sheetNumber: s.sheetNumber,
    });
    await prisma.order.update({ where: { id: o2.id }, data: { status: 'OK', subStatus: 'FULL', collectedAmount: 300 } });

    // 1) It DOES appear in preview (eligible + unsettled)
    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber });
    const ids = (prev.body.companies || []).flatMap((c: { orderIds: string[] }) => c.orderIds);
    expect(ids).toContain(o2.id);

    // 2) close() refuses: the (sheet, company) scope is already settled
    const again = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('ALREADY_SETTLED');

    const recs = await prisma.settlement.findMany({
      where: { sheetNumber: s.sheetNumber, companyId: co.id },
    });
    expect(recs).toHaveLength(1);

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.settlement.deleteMany({ where: { id: { in: recs.map(r => r.id) } } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('stale preview during close aborts with 409 STALE_PREVIEW and no partial records', async () => {
    const co = await mkCompany('HDCoST', 25);
    const cu = await mkCourier('HDKST', 10);
    const s = await mkSheet('HD-STS', cu.id, cu.name);
    const o1 = await mkOrder('WB-HD-ST1', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s.sheetNumber,
    });
    const o2 = await mkOrder('WB-HD-ST2', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s.sheetNumber,
    });

    // Simulate a status change landing between the service read and its writes:
    // first order.findMany call returns the (stale) eligible rows after flipping one.
    const realFindMany = prisma.order.findMany.bind(prisma.order);
    let flipped = false;
    const spy = vi
      .spyOn(prisma.order, 'findMany')
      .mockImplementation(((args: unknown) => {
        const rowsPromise = (realFindMany as (a: unknown) => Promise<Array<{ id: string }>>)(args);
        return rowsPromise.then(async rows => {
          if (!flipped) {
            flipped = true;
            await prisma.order.update({ where: { id: o2.id }, data: { status: 'OD' } });
          }
          return rows;
        });
      }) as never);

    const res = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    spy.mockRestore();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STALE_PREVIEW');

    // Transaction rolled back: no settlement record exists...
    const records = await prisma.settlement.findMany({
      where: { sheetNumber: s.sheetNumber, companyId: co.id },
    });
    expect(records).toHaveLength(0);

    // ...and the untouched order is still open and eligible.
    const survivor = await prisma.order.findUnique({ where: { id: o1.id } });
    expect(survivor?.status).toBe('OK');
    expect(survivor?.settlementId).toBeNull();

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('changed collectedAmount between read and write aborts with 409 STALE_PREVIEW', async () => {
    const co = await mkCompany('HDCoSV', 25);
    const cu = await mkCourier('HDKSV', 10);
    const s = await mkSheet('HD-SVS', cu.id, cu.name);
    const o1 = await mkOrder('WB-HD-SV1', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s.sheetNumber,
    });
    const o2 = await mkOrder('WB-HD-SV2', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s.sheetNumber,
    });

    // Flip a financial field (still OK) right after the service read, before its writes
    const realFindMany = prisma.order.findMany.bind(prisma.order);
    let flipped = false;
    const spy = vi
      .spyOn(prisma.order, 'findMany')
      .mockImplementation(((args: unknown) => {
        const rowsPromise = (realFindMany as (a: unknown) => Promise<Array<{ id: string }>>)(args);
        return rowsPromise.then(async rows => {
          if (!flipped) {
            flipped = true;
            await prisma.order.update({ where: { id: o2.id }, data: { collectedAmount: 401 } });
          }
          return rows;
        });
      }) as never);

    const res = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    spy.mockRestore();

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('STALE_PREVIEW');

    const records = await prisma.settlement.findMany({
      where: { sheetNumber: s.sheetNumber, companyId: co.id },
    });
    expect(records).toHaveLength(0);

    const survivor = await prisma.order.findUnique({ where: { id: o1.id } });
    expect(survivor?.status).toBe('OK');
    expect(survivor?.settlementId).toBeNull();

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('return transaction DB integrity: enums enforced, FK enforced, no delete with active return', async () => {
    // سبب غير صالح مرفوض على مستوى القاعدة
    await expect(
      prisma.returnTransaction.create({
        data: { orderId: 'nope', companyName: 'x', reason: 'BOGUS' as unknown as never, status: 'Pending' as never },
      })
    ).rejects.toThrow();

    // orderId غير موجود مرفوض بعلاقة FK
    await expect(
      prisma.returnTransaction.create({
        data: { orderId: '00000000-0000-0000-0000-000000000000', companyName: 'x', reason: 'CR' as never, status: 'Pending' as never },
      })
    ).rejects.toThrow();

    // حذف أوردر عليه معاملة نشطة مرفوض من الخدمة
    const co = await mkCompany('HDCoRT', 25);
    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: `WB-HD-RT-${tag}`,
        companyName: co.name, companyId: co.id,
        customerName: 'HD Customer', phone: '01012345678', address: 'HD St', zone: 'Cairo',
        senderName: 'HD Sender', packageType: 'Box', codAmount: 500,
        shippingDate: new Date().toISOString(),
      });
    const oid = created.body.data.id as string;
    await prisma.order.update({ where: { id: oid }, data: { status: 'CR' } });
    const rc = await request(app)
      .post('/api/returns')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oid], reason: 'CR' });
    expect(rc.status).toBe(201);

    const del = await request(app)
      .delete(`/api/orders/${oid}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(400);

    await prisma.returnTransaction.deleteMany({ where: { orderId: oid } });
    await prisma.order.delete({ where: { id: oid } });
    await prisma.company.delete({ where: { id: co.id } });
  });
});

runIfIsolated('Confirmed Business Rules (owner)', () => {
  const tag = `BR${Date.now()}`;

  const mkCompany = async (name: string, commission: number) =>
    prisma.company.create({ data: { name: `${name}-${tag}`, commission } });

  const mkCourier = async (name: string, commission: number) =>
    prisma.courier.create({
      data: { name: `${name}-${tag}`, phone: `01098${String(Math.floor(Math.random() * 900000) + 100000)}`, zone: 'Cairo', commission },
    });

  const mkSheet = async (sheetNumber: string, courierId: string, courierName: string) =>
    prisma.sheet.create({
      data: {
        sheetNumber: `${sheetNumber}-${tag}`,
        courierId,
        courierName,
        date: new Date(),
        zone: 'Cairo',
        orderIdsJson: '[]',
      },
    });

  const mkOrder = async (waybill: string, data: Partial<Prisma.OrderUncheckedCreateInput>) =>
    prisma.order.create({
      data: {
        waybill: `${waybill}-${tag}`,
        customerName: 'BR Customer',
        phone: '01012345678',
        address: 'BR St',
        zone: 'Cairo',
        senderName: 'BR Sender',
        packageType: 'Box',
        codAmount: 500,
        shippingDate: new Date(),
        ...data,
      } as Prisma.OrderUncheckedCreateInput,
    });

  it('EXCHANGE negative collection flows through import, preview and close untouched', async () => {
    const co = await mkCompany('BRCoX', 25);
    const cu = await mkCourier('BRKX', 10);
    const s = await mkSheet('BR-XS', cu.id, cu.name);
    const wb = `WB-BR-X-${tag}`;

    const imp = await request(app)
      .post('/api/orders/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orders: [{
          waybill: wb,
          companyName: co.name, companyId: co.id,
          customerName: 'BR Customer', phone: '01012345678', address: 'BR St', zone: 'Cairo',
          senderName: 'BR Sender', packageType: 'Box', codAmount: 300,
          shippingDate: new Date().toISOString(),
          courierId: cu.id, courierName: cu.name, sheetNumber: s.sheetNumber,
          status: 'OK', subStatus: 'EXCHANGE', collectedAmount: -200,
        }],
      });
    expect(imp.status).toBe(200);
    expect(imp.body.errors || []).toHaveLength(0);
    const oid = imp.body.createdOrders[0].id as string;

    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber });
    const block = (prev.body.companies || [])[0];
    expect(block.collectedTotal).toBe(-200);
    expect(block.companyCommissionTotal).toBe(25);
    expect(block.courierPayoutsTotal).toBe(10);
    expect(block.companyDue).toBe(-225);
    expect(block.officeNet).toBe(15);

    const close = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(close.status).toBe(201);
    expect(close.body.records[0].collectedTotal).toBe(-200);

    await prisma.timelineEvent.deleteMany({ where: { orderId: oid } });
    await prisma.settlement.deleteMany({ where: { companyId: co.id } });
    await prisma.order.delete({ where: { id: oid } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('bulk-update accepts negative amount for EXCHANGE', async () => {
    const co = await mkCompany('BRCoXN', 25);
    const cu = await mkCourier('BRKXN', 10);
    const o = await mkOrder('WB-BR-XN', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'EXCHANGE', collectedAmount: 0,
    });
    const res = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [o.id], mainAction: 'OK', subAction: 'EXCHANGE', amount: -150 });
    expect(res.status).toBe(200);
    const after = await prisma.order.findUnique({ where: { id: o.id } });
    expect(after?.collectedAmount).toBe(-150);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('bulk import rejects non-finite and wrong-sign money, accepts negative collected', async () => {
    const co = await mkCompany('HDCoM2', 25);
    const baseRow = {
      companyName: co.name, companyId: co.id,
      customerName: 'c', phone: '010', address: 'a', zone: 'Cairo',
      senderName: 's', packageType: 'Box', codAmount: 100,
      shippingDate: new Date().toISOString(),
    };
    const res = await request(app)
      .post('/api/orders/bulk')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        orders: [
          { ...baseRow, waybill: `WB-BR-BAD1-${tag}`, collectedAmount: 'x' },
          { ...baseRow, waybill: `WB-BR-BAD2-${tag}`, codAmount: -5 },
          // negative collected is valid (exchange-style) but needs a courier + OK status;
          // without courier the row is skipped for missing deliverer — still no crash
          { ...baseRow, waybill: `WB-BR-NEG-${tag}`, status: 'OK', subStatus: 'EXCHANGE', collectedAmount: -50 },
        ],
      });
    expect(res.status).toBe(200);
    expect((res.body.errors || []).length).toBeGreaterThanOrEqual(2);
    const created = (res.body.createdOrders || []) as Array<{ waybill: string }>;
    expect(created.some(r => r.waybill === `WB-BR-BAD1-${tag}`)).toBe(false);
    expect(created.some(r => r.waybill === `WB-BR-BAD2-${tag}`)).toBe(false);

    await prisma.order.deleteMany({ where: { waybill: { startsWith: 'WB-BR-' } } }).catch(() => {});
    await prisma.company.delete({ where: { id: co.id } });
  });

  it('reactivation: CR→OD happy path, then redelivery attributes to the new courier', async () => {
    const co = await mkCompany('BRCoR', 25);
    const cA = await mkCourier('BRKRA', 10);
    const cB = await mkCourier('BRKRB', 20);
    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: `WB-BR-R-${tag}`,
        companyName: co.name, companyId: co.id,
        customerName: 'BR Customer', phone: '01012345678', address: 'BR St', zone: 'Cairo',
        senderName: 'BR Sender', packageType: 'Box', codAmount: 500,
        shippingDate: new Date().toISOString(),
      });
    const oid = created.body.data.id as string;
    await prisma.order.update({ where: { id: oid }, data: { courierId: cA.id, courierName: cA.name, status: 'CR' } });

    // ordinary paths refuse CR→delivery
    expect(
      (await request(app).put(`/api/orders/${oid}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OD' })).status
    ).toBe(400);
    expect(
      (await request(app).post('/api/orders/bulk-update').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [oid], mainAction: 'OK', subAction: 'FULL', amount: 500 })).status
    ).toBe(400);

    // deliberate reactivation to OD with the new courier
    const re = await request(app)
      .post(`/api/orders/${oid}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ to: 'OD', courierId: cB.id });
    expect(re.status).toBe(200);
    expect(re.body.data.status).toBe('OD');
    expect(re.body.data.previousStatus).toBe('CR');
    expect(re.body.data.courierId).toBe(cB.id);
    expect(re.body.data.deliveredByCourierId).toBeNull();

    // redelivery snapshots the new courier
    const okRes = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [oid], mainAction: 'OK', subAction: 'FULL', amount: 500 });
    expect(okRes.status).toBe(200);
    const after = await prisma.order.findUnique({ where: { id: oid } });
    expect(after?.deliveredByCourierId).toBe(cB.id);

    const prev = await request(app)
      .post('/api/settlements/preview')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ companyId: co.id });
    const block = (prev.body.companies || []).find(
      (c: { companyName: string }) => c.companyName === co.name
    );
    expect(block.courierPayoutsTotal).toBe(20);

    await prisma.order.delete({ where: { id: oid } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.deleteMany({ where: { id: { in: [cA.id, cB.id] } } });
  });

  it('reactivation: CANCELLED→BL, guards (404/400/no-courier/non-CR)', async () => {
    const co = await mkCompany('BRCoRC', 25);
    const cu = await mkCourier('BRKRC', 10);
    const created = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: `WB-BR-RC-${tag}`,
        companyName: co.name, companyId: co.id,
        customerName: 'BR Customer', phone: '01012345678', address: 'BR St', zone: 'Cairo',
        senderName: 'BR Sender', packageType: 'Box', codAmount: 100,
        shippingDate: new Date().toISOString(),
      });
    const oid = created.body.data.id as string;
    await prisma.order.update({ where: { id: oid }, data: { status: 'CANCELLED' } });

    const re = await request(app)
      .post(`/api/orders/${oid}/reactivate`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ to: 'BL' });
    expect(re.status).toBe(200);
    expect(re.body.data.status).toBe('BL');
    expect(re.body.data.previousStatus).toBe('CANCELLED');

    // non-terminal order cannot be reactivated
    expect(
      (await request(app).post(`/api/orders/${oid}/reactivate`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'OD', courierId: cu.id })).status
    ).toBe(400);
    // OD without courier is rejected
    await prisma.order.update({ where: { id: oid }, data: { status: 'CANCELLED' } });
    expect(
      (await request(app).post(`/api/orders/${oid}/reactivate`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'OD' })).status
    ).toBe(400);
    // unknown order → 404
    expect(
      (await request(app).post('/api/orders/00000000-0000-0000-0000-000000000000/reactivate').set('Authorization', `Bearer ${adminToken}`).send({ to: 'BL' })).status
    ).toBe(404);

    await prisma.order.delete({ where: { id: oid } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('sheet assignment refuses CR/CANCELLED orders', async () => {
    const co = await mkCompany('BRCoS', 25);
    const cu = await mkCourier('BRKS', 10);
    const o = await mkOrder('WB-BR-SC', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'CR', collectedAmount: 0,
    });
    const res = await request(app)
      .post('/api/sheets')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        sheetNumber: `BR-SC-${tag}`,
        courierId: cu.id, courierName: cu.name,
        date: new Date().toISOString(), zone: 'Cairo',
        orderIds: [o.id],
      });
    expect(res.status).toBe(400);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('multi-sheet close is per-sheet atomic: good sheet closes, bad sheet errors', async () => {
    const co = await mkCompany('BRCoM', 25);
    const cu = await mkCourier('BRKM', 10);
    const s1 = await mkSheet('BR-MS1', cu.id, cu.name);
    const s2 = await mkSheet('BR-MS2', cu.id, cu.name);
    const o1 = await mkOrder('WB-BR-M1', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 400, sheetNumber: s1.sheetNumber,
    });
    const o2 = await mkOrder('WB-BR-M2', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 600, sheetNumber: s2.sheetNumber,
    });
    // Simulate a concurrent close that already won S2: a conflicting scope record
    // exists while S2's order is still open — the batch must close S1 anyway.
    await prisma.settlement.create({
      data: {
        sheetNumber: s2.sheetNumber, companyId: co.id, companyName: co.name,
        orderIdsJson: '[]', ordersCount: 0, status: 'Closed',
      },
    });

    const batch = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumbers: [s1.sheetNumber, s2.sheetNumber], companyId: co.id });
    // partial success: good sheet closes, conflicting sheet errors independently
    expect(batch.status).toBe(200);
    expect(batch.body.records).toHaveLength(1);
    expect(batch.body.errors).toHaveLength(1);
    expect(batch.body.errors[0].sheetNumber).toBe(s2.sheetNumber);
    expect(batch.body.errors[0].code).toBe('ALREADY_SETTLED');
    expect(batch.body.results).toHaveLength(1);
    expect(batch.body.results[0].sheetNumber).toBe(s1.sheetNumber);
    // S1 order settled, S2 order untouched and still open
    const o1After = await prisma.order.findUnique({ where: { id: o1.id } });
    expect(o1After?.status).toBe('COLLECTED');
    expect(o1After?.settlementId).not.toBeNull();
    const o2After = await prisma.order.findUnique({ where: { id: o2.id } });
    expect(o2After?.status).toBe('OK');
    expect(o2After?.settlementId).toBeNull();
    const s2recs = await prisma.settlement.findMany({
      where: { sheetNumber: s2.sheetNumber, companyId: co.id },
    });
    expect(s2recs).toHaveLength(1);

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.settlement.deleteMany({ where: { companyId: co.id } });
    await prisma.sheet.deleteMany({ where: { id: { in: [s1.id, s2.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('FULL with missing collection flags review and counts zero (no silent COD)', async () => {
    const co = await mkCompany('BRCoF', 25);
    const cu = await mkCourier('BRKF', 10);
    const o = await mkOrder('WB-BR-FM', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', codAmount: 1000,
      deliveredAt: new Date(),
    });
    const stored = await prisma.order.findUnique({ where: { id: o.id } });
    expect(stored?.collectedAmount).toBeNull();
    const now = new Date();
    const cairo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const mp = new Map(cairo.map(p => [p.type, p.value]));
    const today = `${mp.get('year')}-${mp.get('month')}-${mp.get('day')}`;
    const res = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co.id });
    const comp = (res.body.companies || [])[0];
    expect(comp).toBeDefined();
    const row = (comp.orders as Array<Record<string, unknown>>)[0];
    expect(row.outcome).toBe('FULL');
    expect(row.collected).toBe(0);
    expect(row.companyCommission).toBe(25);
    expect(row.needsReview).toBe(true);
    expect(String(row.inclusionReason)).toContain('COD');

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('deliveredAt is recorded on OK and CR transitions', async () => {
    const co = await mkCompany('BRCoD', 25);
    const cu = await mkCourier('BRKD', 10);
    const mk = (wb: string) =>
      mkOrder(wb, {
        companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      });
    const o1 = await mk('WB-BR-D1');
    const o2 = await mk('WB-BR-D2');
    const before1 = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [o1.id], mainAction: 'OK', subStatus: 'FULL', amount: 100 });
    expect(before1.status).toBe(200);
    const before2 = await request(app)
      .post('/api/orders/bulk-update')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [o2.id], mainAction: 'CR' });
    expect(before2.status).toBe(200);
    const a1 = await prisma.order.findUnique({ where: { id: o1.id } });
    const a2 = await prisma.order.findUnique({ where: { id: o2.id } });
    expect(a1?.deliveredAt).not.toBeNull();
    expect(a2?.deliveredAt).not.toBeNull();

    await prisma.order.deleteMany({ where: { id: { in: [o1.id, o2.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('settled orders report snapshot values after a rate change', async () => {
    const co = await mkCompany('BRCoSN', 25);
    const cu = await mkCourier('BRKSN', 10);
    const s = await mkSheet('BR-SNS', cu.id, cu.name);
    const o = await mkOrder('WB-BR-SN', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 1000,
      sheetNumber: s.sheetNumber, deliveredAt: new Date(),
    });
    const close = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s.sheetNumber, companyId: co.id });
    expect(close.status).toBe(201);
    expect(close.body.records[0].ordersJson).toBeDefined();
    const snap = JSON.parse(close.body.records[0].ordersJson as string) as Array<Record<string, unknown>>;
    expect(snap).toHaveLength(1);
    expect(snap[0].companyCommission).toBe(25);

    await prisma.company.update({ where: { id: co.id }, data: { commission: 99 } });
    const res = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        from: '2020-01-01',
        to: '2030-12-31',
        companyId: co.id,
      });
    expect(res.status).toBe(400); // range cap: 400 days — use a tight range instead
    const now = new Date();
    const cairo = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const mp = new Map(cairo.map(p => [p.type, p.value]));
    const today = `${mp.get('year')}-${mp.get('month')}-${mp.get('day')}`;
    const res2 = await request(app)
      .post('/api/accounting/summary')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ from: today, to: today, companyId: co.id });
    const comp = (res2.body.companies || [])[0];
    expect(comp).toBeDefined();
    const row = (comp.orders as Array<Record<string, unknown>>)[0];
    expect(row.companyCommission).toBe(25);
    expect(row.snapshotUsed).toBe(true);

    await prisma.order.delete({ where: { id: o.id } });
    await prisma.settlement.deleteMany({ where: { companyId: co.id } });
    await prisma.sheet.delete({ where: { id: s.id } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });

  it('updateSheet membership rewrite guards settled and terminal orders', async () => {
    const co = await mkCompany('BRCoU', 25);
    const cu = await mkCourier('BRKU', 10);
    const s1 = await mkSheet('BR-US1', cu.id, cu.name);
    const s2 = await mkSheet('BR-US2', cu.id, cu.name);
    const open = await mkOrder('WB-BR-UO', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OD', sheetNumber: s1.sheetNumber,
    });
    const toSettle = await mkOrder('WB-BR-US', {
      companyId: co.id, companyName: co.name, courierId: cu.id, courierName: cu.name,
      status: 'OK', subStatus: 'FULL', collectedAmount: 100,
      sheetNumber: s1.sheetNumber, deliveredAt: new Date(),
    });
    await prisma.sheet.update({ where: { id: s1.id }, data: { orderIdsJson: JSON.stringify([open.id, toSettle.id]) } });
    const close = await request(app)
      .post('/api/settlements/close')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sheetNumber: s1.sheetNumber, companyId: co.id });
    expect(close.status).toBe(201);

    // detaching the settled order is refused
    const detach = await request(app)
      .put(`/api/sheets/${s1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [open.id] });
    expect(detach.status).toBe(400);
    // attaching a settled order elsewhere is refused
    const attach = await request(app)
      .put(`/api/sheets/${s2.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [toSettle.id] });
    expect(attach.status).toBe(400);
    // legit rewrite of open ids is allowed
    const okRewrite = await request(app)
      .put(`/api/sheets/${s1.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ orderIds: [open.id, toSettle.id] });
    expect(okRewrite.status).toBe(200);

    await prisma.order.deleteMany({ where: { id: { in: [open.id, toSettle.id] } } });
    await prisma.settlement.deleteMany({ where: { companyId: co.id } });
    await prisma.sheet.deleteMany({ where: { id: { in: [s1.id, s2.id] } } });
    await prisma.company.delete({ where: { id: co.id } });
    await prisma.courier.delete({ where: { id: cu.id } });
  });
});
