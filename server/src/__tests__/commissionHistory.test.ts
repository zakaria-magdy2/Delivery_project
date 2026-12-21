import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Company commission history — every real rate change is recorded with
 * previous/new/effective-date/actor, and historical snapshots never move.
 * Self-skips unless isolated test database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'CH-';
const CO = `${P}Co`;

let adminToken: string;
let coId = '';

async function cleanCH(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyCommissionHistory.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'chadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'chadmin' } }).catch(() => {});
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Commission history (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanCH();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'chadmin', passwordHash: await bcrypt.hash('chadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    coId = (await prisma.company.create({ data: { name: CO, commission: 40 } })).id;
  }, 60000);

  afterAll(async () => {
    await cleanCH();
    await prisma.$disconnect();
  });

  it('records every real commission change with previous/new/effective/actor', async () => {
    const upd = await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({ commission: 55 });
    expect(upd.status).toBe(200);
    const hist = await request(app).get(`/api/companies/${coId}/commission-history`).set('Authorization', `Bearer ${adminToken}`);
    expect(hist.status).toBe(200);
    expect(hist.body.data).toHaveLength(1);
    expect(hist.body.data[0]).toMatchObject({ previousCommission: 40, newCommission: 55, changedBy: 'chadmin' });
    expect(typeof hist.body.data[0].effectiveDate).toBe('string');
    expect(typeof hist.body.data[0].createdAt).toBe('string');
  });

  it('same value twice records nothing; explicit zero is recorded, not defaulted', async () => {
    const same = await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({ commission: 55, notes: 'x' });
    expect(same.status).toBe(200);
    let hist = await request(app).get(`/api/companies/${coId}/commission-history`).set('Authorization', `Bearer ${adminToken}`);
    expect(hist.body.data).toHaveLength(1);
    const zero = await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({ commission: 0 });
    expect(zero.status).toBe(200);
    expect(zero.body.data.commission).toBe(0);
    hist = await request(app).get(`/api/companies/${coId}/commission-history`).set('Authorization', `Bearer ${adminToken}`);
    expect(hist.body.data).toHaveLength(2);
    expect(hist.body.data[0]).toMatchObject({ previousCommission: 55, newCommission: 0 });
  });

  it('historical supply snapshots never move when the rate changes', async () => {
    // rate is currently 0 → set 40, supply an order, then change to 55
    await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({ commission: 40 });
    const o = await prisma.order.create({
      data: { waybill: `${P}O1`, companyId: coId, companyName: CO, customerName: 'C', phone: '01', address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: 100, collectedAmount: 100, status: 'OK', subStatus: 'FULL', deliveredAt: new Date(), shippingDate: new Date() },
    });
    const sp = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [o.id] });
    expect(sp.status).toBe(201);
    const supplyId = sp.body.supply.id as string;
    await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({ commission: 55 });
    const got = await request(app).get(`/api/company-supplies/${supplyId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(got.status).toBe(200);
    const snap = JSON.parse(String(got.body.data.ordersJson)) as Array<{ commissionEntitlement: number }>;
    expect(snap[0].commissionEntitlement).toBe(40);
    expect(got.body.data.commissionAccruedTotal).toBe(40);
  });
});

if (!ISOLATED) {
  describe.skip('Commission history (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
