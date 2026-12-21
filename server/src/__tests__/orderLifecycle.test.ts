import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Order lifecycle tests — courier-before-OK, redelivery, reactivation,
 * amount/status corrections, SHORT stability. Verified against actual code
 * rules (applyDeliverySnapshot, assertNoOrdinaryRedelivery, terminal lock).
 *
 * SAFETY: runs ONLY against the isolated test database (self-skips otherwise).
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'LC-';
const CO = `${P}Co`;
const COUR = `${P}Cour`;
const COUR2 = `${P}Cour2`;
const S1 = `${P}S1`;

let adminToken: string;
let courierId: string;
let courier2Id: string;
let companyId: string;

const WB = {
  bl: `${P}BL`,
  od: `${P}OD`,
  post: `${P}POST`,
  post2: `${P}POST2`,
  foll: `${P}FOLL`,
  ok400: `${P}OK400`,
  cr: `${P}CR`,
  canc: `${P}CANC`,
  short1: `${P}SHORT1`,
  short2: `${P}SHORT2`,
};

async function cleanLC(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.returnTransaction.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'lcadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'lcadmin' } }).catch(() => {});
}

async function makeOrder(params: {
  waybill: string;
  status?: 'BL' | 'OD' | 'OK' | 'CR' | 'CANCELLED' | 'POSTPONED' | 'FOLLOW';
  subStatus?: 'FULL' | 'PARTIAL';
  courier?: boolean;
  collectedAmount?: number | null;
  codAmount?: number;
}) {
  const delivered = params.status === 'OK' || params.status === 'CR';
  return prisma.order.create({
    data: {
      waybill: params.waybill,
      companyId,
      companyName: CO,
      customerName: 'LC Customer',
      phone: '01000000000',
      address: 'A',
      zone: 'Z',
      senderName: 'S',
      packageType: 'P',
      codAmount: params.codAmount ?? 500,
      collectedAmount: params.collectedAmount ?? null,
      status: params.status || 'BL',
      subStatus: params.subStatus || undefined,
      sheetNumber: S1,
      courierId: params.courier ? courierId : null,
      courierName: params.courier ? COUR : null,
      deliveredByCourierId: delivered && params.courier ? courierId : null,
      deliveredByCourierName: delivered && params.courier ? COUR : null,
      deliveredAt: delivered ? new Date() : null,
      shippingDate: new Date(),
    },
  });
}

async function lcId(waybill: string): Promise<string> {
  return (await prisma.order.findUniqueOrThrow({ where: { waybill } })).id;
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Order lifecycle (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanLC();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'lcadmin', passwordHash: await bcrypt.hash('lcadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    const company = await prisma.company.create({ data: { name: CO, commission: 40 } });
    companyId = company.id;
    const c1 = await prisma.courier.create({ data: { name: COUR, phone: '01000000011', zone: 'Z', commission: 25 } });
    const c2 = await prisma.courier.create({ data: { name: COUR2, phone: '01000000012', zone: 'Z', commission: 25 } });
    courierId = c1.id;
    courier2Id = c2.id;
    await prisma.sheet.create({ data: { sheetNumber: S1, courierId, courierName: COUR, date: new Date(), zone: 'Z' } });
    await makeOrder({ waybill: WB.bl });
    await makeOrder({ waybill: WB.od, status: 'OD', courier: true });
    await makeOrder({ waybill: WB.post, status: 'POSTPONED', courier: true });
    await makeOrder({ waybill: WB.post2, status: 'POSTPONED' });
    await makeOrder({ waybill: WB.foll, status: 'FOLLOW', courier: true });
    await makeOrder({ waybill: WB.ok400, status: 'OK', subStatus: 'FULL', courier: true, collectedAmount: 400 });
    await makeOrder({ waybill: WB.cr, status: 'CR', courier: true, codAmount: 50 });
    await makeOrder({ waybill: WB.canc, status: 'CANCELLED', courier: true });
    await makeOrder({ waybill: WB.short1, status: 'OK', subStatus: 'FULL', courier: true, collectedAmount: 100 });
    await makeOrder({ waybill: WB.short2, status: 'OK', subStatus: 'FULL', courier: true, collectedAmount: 200 });
  }, 60000);

  afterAll(async () => {
    await cleanLC();
    await prisma.$disconnect();
  });

  describe('Courier required before OK', () => {
    it('single update BL(no courier) -> OK is rejected', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.bl)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 500 });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('bulk update without courier is rejected the same way', async () => {
      const res = await request(app).post('/api/orders/bulk-update').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await lcId(WB.bl)], mainAction: 'OK', subAction: 'FULL', amount: 500 });
      expect(res.status).toBe(400);
    });

    it('POSTPONED -> OK with assigned courier works and snapshots delivery', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.post)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 500 });
      expect(res.status).toBe(200);
      const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.post } });
      expect(o.status).toBe('OK');
      expect(o.deliveredAt).not.toBeNull();
      expect(o.deliveredByCourierId).toBe(courierId);
    });

    it('POSTPONED without any courier -> OK is rejected', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.post2)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 100 });
      expect(res.status).toBe(400);
    });

    it('FOLLOW -> OK with courier works (permitted redelivery path)', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.foll)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 300 });
      expect(res.status).toBe(200);
    });

    it('CR -> OK and CANCELLED -> OK are rejected (reactivate-only)', async () => {
      const r1 = await request(app).put(`/api/orders/${await lcId(WB.cr)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK' });
      expect(r1.status).toBe(400);
      const r2 = await request(app).put(`/api/orders/${await lcId(WB.canc)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OD', courierId });
      expect(r2.status).toBe(400);
    });
  });

  describe('Reactivation preserves history and commissions stay single', () => {
    it('CANCELLED -> OD with a different courier, then redelivery attributes to the new courier', async () => {
      const r = await request(app).post(`/api/orders/${await lcId(WB.canc)}/reactivate`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'OD', courierId: courier2Id, note: 'customer asked again' });
      expect(r.status).toBe(200);
      expect(r.body.data.previousStatus).toBe('CANCELLED');
      const d = await request(app).put(`/api/orders/${await lcId(WB.canc)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 500 });
      expect(d.status).toBe(200);
      const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.canc } });
      expect(o.deliveredByCourierId).toBe(courier2Id);
      const titles = (await prisma.timelineEvent.findMany({ where: { orderId: o.id }, select: { title: true } })).map(t => t.title);
      expect(titles.some(t => t.includes('إعادة تفعيل'))).toBe(true);
    });
  });

  describe('Amount and status corrections', () => {
    it('correcting collection 400 -> 500 updates totals exactly once', async () => {
      const before = await request(app).post('/api/settlements/preview').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
      const beforeLine = before.body.companies.flatMap((c: { orders: Array<{ waybill: string; collected: number }> }) => c.orders).find((o: { waybill: string }) => o.waybill === WB.ok400);
      expect(beforeLine.collected).toBe(400);
      const upd = await request(app).put(`/api/orders/${await lcId(WB.ok400)}`).set('Authorization', `Bearer ${adminToken}`).send({ collectedAmount: 500 });
      expect(upd.status).toBe(200);
      const after = await request(app).post('/api/settlements/preview').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
      const lines = after.body.companies.flatMap((c: { orders: Array<{ waybill: string; collected: number }> }) => c.orders).filter((o: { waybill: string }) => o.waybill === WB.ok400);
      expect(lines).toHaveLength(1);
      expect(lines[0].collected).toBe(500);
    });

    it('OK -> POSTPONED is permitted (ordinary correction); deliveredAt stays as history', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.ok400)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'POSTPONED' });
      expect(res.status).toBe(200);
      const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.ok400 } });
      expect(o.status).toBe('POSTPONED');
      expect(o.deliveredAt).not.toBeNull();
      // and it can go back to delivery
      const back = await request(app).put(`/api/orders/${await lcId(WB.ok400)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 500 });
      expect(back.status).toBe(200);
    });

    it('supplied orders reject ordinary status edits', async () => {
      const s = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await lcId(WB.short2)] });
      expect(s.status).toBe(201);
      const res = await request(app).put(`/api/orders/${await lcId(WB.short2)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'POSTPONED' });
      expect(res.status).toBe(400);
    });
  });

  describe('SHORT stability over later supplies and voids', () => {
    it('shortfall persists, is counted once, and voids exclude consistently', async () => {
      const s1 = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await lcId(WB.short1)], amountReceived: 60, discrepancyReason: 'counterfeit note' });
      expect(s1.status).toBe(201);
      expect(s1.body.supply.paymentState).toBe('SHORT');
      const id1 = s1.body.supply.id as string;
      // a later ineligible selection must not touch the earlier SHORT (no accidental supply)
      const s2 = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await lcId(WB.od)] });
      expect(s2.status).toBe(400); // OD is not supply-eligible
      const again = await prisma.companySupply.findUniqueOrThrow({ where: { id: id1 } });
      expect(again.paymentState).toBe('SHORT');
      expect(again.difference).toBe(-40);
      const led = await request(app).get('/api/finance/ledger').set('Authorization', `Bearer ${adminToken}`).query({ companyName: CO });
      expect(led.status).toBe(200);
      // short2 proceeds 200 FULL (from earlier test) + short1 outstanding 40
      expect(led.body.current.cashOutstandingTotal).toBe(40);
      // voiding the SHORT removes it from outstanding (excluded consistently)
      const v = await request(app).post(`/api/company-supplies/${id1}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'lifecycle test cleanup' });
      expect(v.status).toBe(200);
      const led2 = await request(app).get('/api/finance/ledger').set('Authorization', `Bearer ${adminToken}`).query({ companyName: CO });
      expect(led2.body.current.cashOutstandingTotal).toBe(0);
    });
  });
  describe('Cancellation requires an explanation (reason or quick note)', () => {
    it('single update to CANCELLED without reason is rejected', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.od)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'CANCELLED' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_ERROR');
    });

    it('single update to CANCELLED with holdReason succeeds', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.od)}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'CANCELLED', holdReason: 'العميل رافض الاستلام' });
      expect(res.status).toBe(200);
      const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.od } });
      expect(o.status).toBe('CANCELLED');
      expect(o.holdReason).toBe('العميل رافض الاستلام');
    });

    it('editing notes on an already-cancelled order does not require resending the reason', async () => {
      const res = await request(app).put(`/api/orders/${await lcId(WB.od)}`).set('Authorization', `Bearer ${adminToken}`).send({ notes: 'متابعة لاحقة' });
      expect(res.status).toBe(200);
    });

    it('bulk update to CANCELLED without reason is rejected; all-cancelled targets pass', async () => {
      const bad = await request(app).post('/api/orders/bulk-update').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await lcId(WB.bl)], mainAction: 'CANCELLED' });
      expect(bad.status).toBe(400);
      const ok = await request(app).post('/api/orders/bulk-update').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await lcId(WB.od)], mainAction: 'CANCELLED' });
      expect(ok.status).toBe(200);
    });
  });
});

if (!ISOLATED) {
  describe.skip('Order lifecycle (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
