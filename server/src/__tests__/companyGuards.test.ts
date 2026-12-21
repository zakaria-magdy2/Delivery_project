import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Company/courier deletion guards — all reference kinds block with a clear
 * 409 message; clean entities delete. Self-skips unless isolated test DB.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'GD-';
const CO = `${P}Co`;
const CLEAN_CO = `${P}CleanCo`;
const COUR = `${P}Cour`;
const CLEAN_COUR = `${P}CleanCour`;

let adminToken: string;
let coId = '';
let cleanCoId = '';
let courId = '';
let cleanCourId = '';

async function cleanGD(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.archiveOrder.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.settlement.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'gdadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'gdadmin' } }).catch(() => {});
}

const runIfIsolated = ISOLATED ? describe : describe.skip;
const REQUIRED_SENTENCE = 'لا يمكن حذف الشركة لأنها مرتبطة بأوردرات موجودة';

runIfIsolated('Deletion guards (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanGD();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'gdadmin', passwordHash: await bcrypt.hash('gdadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    const co = await prisma.company.create({ data: { name: CO, commission: 10 } });
    coId = co.id;
    cleanCoId = (await prisma.company.create({ data: { name: CLEAN_CO } })).id;
    const cu = await prisma.courier.create({ data: { name: COUR, phone: '01000000021', zone: 'Z', commission: 20 } });
    courId = cu.id;
    cleanCourId = (await prisma.courier.create({ data: { name: CLEAN_COUR, phone: '01000000022', zone: 'Z' } })).id;
    // active order linked by id
    await prisma.order.create({
      data: { waybill: `${P}ORD1`, companyId: coId, companyName: CO, customerName: 'C', phone: '01', address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: 100, status: 'OK', subStatus: 'FULL', collectedAmount: 100, courierId: courId, courierName: COUR, shippingDate: new Date() },
    });
    // name-linked order (no companyId)
    await prisma.order.create({
      data: { waybill: `${P}ORD2`, companyName: CO, customerName: 'C', phone: '01', address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: 50, status: 'BL', shippingDate: new Date() },
    });
    // permanent archive row
    await prisma.archiveOrder.create({
      data: { waybill: `${P}ARC1`, companyId: coId, companyName: CO, customerName: 'C', phone: '01', address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', allowOpen: true, codAmount: 70, status: 'COLLECTED', shippingDate: new Date(), timelineJson: '[]' },
    });
    // legacy settlement + new supply referencing the company
    await prisma.settlement.create({ data: { sheetNumber: `${P}SH`, companyId: coId, companyName: CO, status: 'Closed' } });
    await prisma.companySupply.create({ data: { companyId: coId, companyName: CO, supplyDate: new Date(), status: 'Completed' } });
    // linked sheet
    await prisma.sheet.create({ data: { sheetNumber: `${P}SH`, courierId: courId, courierName: COUR, date: new Date(), zone: 'Z', companyId: coId } });
  }, 60000);

  afterAll(async () => {
    await cleanGD();
    await prisma.$disconnect();
  });

  it('company with any references is rejected with 409 and the required message', async () => {
    const res = await request(app).delete(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('COMPANY_HAS_REFERENCES');
    expect(res.body.error).toContain(REQUIRED_SENTENCE);
    expect(res.body.error).toContain('يجب تصفية أوردراتها أولًا');
    // company still exists
    expect(await prisma.company.findUnique({ where: { id: coId } })).not.toBeNull();
  });

  it('courier with attributed/delivered orders is rejected with 409', async () => {
    // deliveredBy attribution counts too
    await prisma.order.update({ where: { waybill: `${P}ORD1` }, data: { deliveredByCourierId: courId, deliveredByCourierName: COUR } });
    const res = await request(app).delete(`/api/couriers/${courId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('COURIER_HAS_REFERENCES');
    expect(await prisma.courier.findUnique({ where: { id: courId } })).not.toBeNull();
  });

  it('clean company and courier delete successfully', async () => {
    const c = await request(app).delete(`/api/companies/${cleanCoId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(c.status).toBe(200);
    const k = await request(app).delete(`/api/couriers/${cleanCourId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(k.status).toBe(200);
  });

  it('deleting a missing company is 404, not 500', async () => {
    const res = await request(app).delete('/api/companies/no-such-id').set('Authorization', `Bearer ${adminToken}`);
    expect([404, 400]).toContain(res.status);
  });
});

if (!ISOLATED) {
  describe.skip('Deletion guards (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
