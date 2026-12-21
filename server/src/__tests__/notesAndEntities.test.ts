import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Verifies company creation without/with empty code, courier creation,
 * persistent order notes, timelineNotes storage, and clearing subStatus
 * when transitioning out of OK. Self-skips unless isolated test DB.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'NE-';
const ADMIN_NAME = 'neadmin';

let adminToken = '';

async function cleanNE(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: ADMIN_NAME } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: ADMIN_NAME } }).catch(() => {});
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Companies, couriers, and persistent order notes (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanNE();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: ADMIN_NAME, passwordHash: await bcrypt.hash('neadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
  }, 60000);

  afterAll(async () => {
    await cleanNE();
    await prisma.$disconnect();
  }, 60000);

  it('creates two companies without code or with empty code without P2002 conflict', async () => {
    const res1 = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${P}Company One`, code: '', phone: '01011112222', commission: 25, notes: 'اتفاق شهري' });
    expect(res1.status).toBe(201);
    expect(res1.body.data.code).toBeNull();

    const res2 = await request(app)
      .post('/api/companies')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${P}Company Two`, code: '   ', phone: '', notes: '' });
    expect(res2.status).toBe(201);
    expect(res2.body.data.code).toBeNull();
  });

  it('creates a courier successfully', async () => {
    const res = await request(app)
      .post('/api/couriers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${P}Courier One`, phone: '01033334444', zone: 'الإسماعيلية', commission: 30 });
    expect(res.status).toBe(201);
    expect(res.body.data.name).toBe(`${P}Courier One`);
    expect(res.body.data.commission).toBe(30);
  });

  it('persists order notes & timelineNotes, keeps notes on later updates, and clears subStatus when leaving OK', async () => {
    const courierRes = await request(app)
      .post('/api/couriers')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${P}Courier Two`, phone: '01055556666', zone: 'بورسعيد', commission: 20 });
    expect(courierRes.status).toBe(201);
    const courierId = courierRes.body.data.id as string;

    const orderRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        waybill: `${P}WB-001`,
        companyName: `${P}Company One`,
        customerName: 'عميل اختبار',
        phone: '01099998888',
        address: 'عنوان اختبار',
        zone: 'بورسعيد',
        senderName: 'راسل',
        packageType: 'طرد',
        codAmount: 500,
        shippingDate: new Date().toISOString(),
      });
    expect(orderRes.status).toBe(201);
    const orderId = orderRes.body.data.id as string;

    // Update to OK/PARTIAL with persistent notes & timelineNotes
    const okRes = await request(app)
      .put(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'OK',
        subStatus: 'PARTIAL',
        collectedAmount: 300,
        courierId,
        courierName: `${P}Courier Two`,
        notes: 'ملاحظة هامة للعميل',
        timelineNotes: 'تسليم جزئي — ملاحظة هامة للعميل',
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.data.notes).toBe('ملاحظة هامة للعميل');
    expect(okRes.body.data.subStatus).toBe('PARTIAL');
    expect(okRes.body.data.timeline[0].notes).toBe('تسليم جزئي — ملاحظة هامة للعميل');

    // Transition to POSTPONED without sending notes and with subStatus: null
    const postRes = await request(app)
      .put(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        status: 'POSTPONED',
        subStatus: null,
        postponedUntil: '2026-12-30',
        timelineNotes: 'تأجيل بناء على طلب العميل',
      });
    expect(postRes.status).toBe(200);
    expect(postRes.body.data.status).toBe('POSTPONED');
    expect(postRes.body.data.subStatus).toBeNull();
    expect(postRes.body.data.notes).toBe('ملاحظة هامة للعميل');

    // Verify via GET
    const getRes = await request(app)
      .get(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.status).toBe('POSTPONED');
    expect(getRes.body.data.subStatus).toBeNull();
    expect(getRes.body.data.notes).toBe('ملاحظة هامة للعميل');
    expect(getRes.body.data.timeline.some((t: { notes?: string }) => t.notes === 'تأجيل بناء على طلب العميل')).toBe(true);
    expect(getRes.body.data.timeline.some((t: { notes?: string }) => t.notes === 'تسليم جزئي — ملاحظة هامة للعميل')).toBe(true);

    // Update notes only (same status) creates a timeline event
    const noteOnlyRes = await request(app)
      .put(`/api/orders/${orderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        notes: 'ملاحظة هامة للعميل | اتصال ثاني',
        timelineNotes: 'اتصال ثاني',
      });
    expect(noteOnlyRes.status).toBe(200);
    expect(noteOnlyRes.body.data.notes).toBe('ملاحظة هامة للعميل | اتصال ثاني');
    expect(noteOnlyRes.body.data.timeline[0].title).toBe('تحديث ملاحظات الشحنة');
    expect(noteOnlyRes.body.data.timeline[0].notes).toBe('اتصال ثاني');
  });
});
