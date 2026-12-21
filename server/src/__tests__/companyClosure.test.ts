import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Company closure + supply payments — immutable snapshots, signed balances,
 * partial/over payments, idempotency, concurrency, void semantics.
 * Self-skips unless isolated test database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'CC-';
const CO = `${P}Co`;
const COUR = `${P}Cour`;
const S1 = `${P}S1`;

let adminToken: string;

async function cleanCC(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.supplyPayment.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyClosure.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'ccadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'ccadmin' } }).catch(() => {});
}

async function mkOrder(coId: string, cid: string, p: {
  waybill: string; status?: 'OK' | 'CR' | 'CANCELLED' | 'FOLLOW'; subStatus?: 'FULL' | 'PARTIAL' | 'EXCHANGE' | null;
  codAmount?: number; collectedAmount?: number | null;
}) {
  const delivered = p.status === 'OK' || p.status === 'CR';
  return prisma.order.create({
    data: {
      waybill: p.waybill, companyId: coId, companyName: CO, customerName: 'C', phone: '01',
      address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: p.codAmount ?? 100,
      collectedAmount: p.collectedAmount ?? null, status: p.status || 'OK',
      subStatus: p.subStatus === null ? null : p.subStatus || undefined,
      sheetNumber: S1, courierId: cid, courierName: COUR,
      deliveredByCourierId: delivered ? cid : null,
      deliveredByCourierName: delivered ? COUR : null,
      deliveredAt: delivered ? new Date() : null,
      shippingDate: new Date(),
    },
  });
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Company closure + payments (isolated DB)', () => {
  let coId = '';
  let cid = '';

  beforeAll(async () => {
    await prisma.$connect();
    await cleanCC();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'ccadmin', passwordHash: await bcrypt.hash('ccadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    coId = (await prisma.company.create({ data: { name: CO, commission: 40 } })).id;
    cid = (await prisma.courier.create({ data: { name: COUR, phone: '01000000051', zone: 'Z', commission: 25 } })).id;
    await prisma.sheet.create({ data: { sheetNumber: S1, courierId: cid, courierName: COUR, date: new Date(), zone: 'Z' } });
    await mkOrder(coId, cid, { waybill: `${P}FULL`, status: 'OK', subStatus: 'FULL', codAmount: 100, collectedAmount: 100 });
    await mkOrder(coId, cid, { waybill: `${P}PART`, status: 'OK', subStatus: 'PARTIAL', codAmount: 100, collectedAmount: 60 });
    await mkOrder(coId, cid, { waybill: `${P}CR`, status: 'CR', codAmount: 50, collectedAmount: 0 });
    await mkOrder(coId, cid, { waybill: `${P}EX`, status: 'OK', subStatus: 'EXCHANGE', codAmount: 460, collectedAmount: null });
    await mkOrder(coId, cid, { waybill: `${P}FULL2`, status: 'OK', subStatus: 'FULL', codAmount: 200, collectedAmount: 200 });
    await mkOrder(coId, cid, { waybill: `${P}CANC`, status: 'CANCELLED', codAmount: 100 });
    await mkOrder(coId, cid, { waybill: `${P}FOLL`, status: 'FOLLOW', codAmount: 100 });
  }, 60000);

  afterAll(async () => {
    await cleanCC();
    await prisma.$disconnect();
  });

  async function ids(...wbs: string[]): Promise<string[]> {
    const rows = await prisma.order.findMany({ where: { waybill: { in: wbs } }, select: { id: true, waybill: true } });
    const byWb = new Map(rows.map(r => [r.waybill, r.id]));
    return wbs.map(w => byWb.get(w)!);
  }

  it('eligible = OK + CR only, with CR at zero proceeds and separate entitlement', async () => {
    const res = await request(app).post('/api/company-closures/eligible').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
    expect(res.status).toBe(200);
    const wbs = res.body.orders.map((o: { waybill: string }) => o.waybill);
    expect(wbs).toEqual(expect.arrayContaining([`${P}FULL`, `${P}PART`, `${P}CR`, `${P}EX`, `${P}FULL2`]));
    expect(wbs).not.toContain(`${P}CANC`);
    expect(wbs).not.toContain(`${P}FOLL`);
    const cr = res.body.orders.find((o: { waybill: string }) => o.waybill === `${P}CR`);
    expect(cr).toMatchObject({ proceeds: 0, commissionEntitlement: 40 });
    // proceeds 100+60+0+460+200=820; commission 5x40=200; office 200-125=75; net 820-200=620
    expect(res.body.totals).toMatchObject({ proceedsTotal: 820, commissionTotal: 200, officeNet: 75, companyNet: 620 });
  });

  it('create closure snapshots without touching order statuses', async () => {
    const res = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: await ids(`${P}FULL`, `${P}PART`, `${P}CR`), from: '2026-01-01', to: '2026-12-31',
    });
    expect(res.status).toBe(201);
    expect(res.body.closure).toMatchObject({ ordersCount: 3, proceedsTotal: 160, commissionTotal: 120, companyNet: 40, status: 'Open' });
    const orders = await prisma.order.findMany({ where: { waybill: { in: [`${P}FULL`, `${P}PART`, `${P}CR`] } } });
    expect(orders.map(o => o.status).sort()).toEqual(['CR', 'OK', 'OK']);
    expect(orders.every(o => o.supplyId === null && o.settlementId === null)).toBe(true);
    expect(new Set(orders.map(o => o.closureId)).size).toBe(1);
  });

  it('same order cannot enter a second open closure', async () => {
    const res = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: await ids(`${P}FULL`, `${P}FULL2`),
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('NOT_ELIGIBLE');
  });

  it('linked supply counts toward the closure; outsiders rejected', async () => {
    const closure = await prisma.companyClosure.findFirstOrThrow({ where: { companyName: CO, status: 'Open' } });
    const ok = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: await ids(`${P}FULL`, `${P}PART`), closureId: closure.id,
    });
    expect(ok.status).toBe(201);
    expect(ok.body.supply.closureId).toBe(closure.id);
    const bad = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: await ids(`${P}FULL2`), closureId: closure.id,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('CLOSURE_MISMATCH');
  });

  it('partial payment reduces balance; overpayment and wrong direction rejected', async () => {
    const closure = await prisma.companyClosure.findFirstOrThrow({ where: { companyName: CO, status: 'Open' } });
    // net 40, supplied 160 received 160 → paidViaSupplies 160 → remaining = 40-160 = -120?? recompute below
    const bal0 = await request(app).get(`/api/supply-payments/balance/${closure.id}`).set('Authorization', `Bearer ${adminToken}`);
    expect(bal0.status).toBe(200);
    // net=40 (160-120), supplies received 160 → remaining = 40 - 0 + 0 - 160 = -120 (company owes 120)
    expect(bal0.body.data.remaining).toBe(-120);
    // TO_COMPANY while negative → rejected
    const wrong = await request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
      closureId: closure.id, direction: 'TO_COMPANY', amount: 10,
    });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('OVERPAYMENT');
    // FROM_COMPANY partial 100 → remaining -20
    const p1 = await request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
      closureId: closure.id, direction: 'FROM_COMPANY', amount: 100, idempotencyKey: 'k-1',
    });
    expect(p1.status).toBe(201);
    expect(p1.body.balance.remaining).toBe(-20);
    // overpay beyond -20 → rejected
    const over = await request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
      closureId: closure.id, direction: 'FROM_COMPANY', amount: 30,
    });
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('OVERPAYMENT');
    // duplicate key → 409
    const dup = await request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
      closureId: closure.id, direction: 'FROM_COMPANY', amount: 20, idempotencyKey: 'k-1',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('DUPLICATE_PAYMENT');
    // exact remainder → zero
    const p2 = await request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
      closureId: closure.id, direction: 'FROM_COMPANY', amount: 20,
    });
    expect(p2.status).toBe(201);
    expect(p2.body.balance.remaining).toBe(0);
  });

  it('concurrent oversubscribed payments cannot corrupt the balance', async () => {
    const c2 = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: await ids(`${P}FULL2`),
    });
    expect(c2.status).toBe(201);
    const cid = c2.body.closure.id as string; // net = 200-40 = 160
    const results = await Promise.allSettled(
      [100, 100].map((amount, i) =>
        request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
          closureId: cid, direction: 'TO_COMPANY', amount, idempotencyKey: `cc-${i}`,
        })
      )
    );
    const statuses = results.map(r => (r.status === 'fulfilled' ? r.value.status : -1)).sort();
    // serialized by the advisory lock: winner 201, loser sees remaining 60 and is refused overpayment (400)
    expect(statuses).toEqual([201, 400]);
    const codes = results.map(r => (r.status === 'fulfilled' ? r.value.body.code || 'ok' : 'x')).sort();
    expect(codes).toContain('OVERPAYMENT');
    const bal = await request(app).get(`/api/supply-payments/balance/${cid}`).set('Authorization', `Bearer ${adminToken}`);
    expect(bal.body.data.remaining).toBe(60);
    expect(bal.body.data.remaining).toBeGreaterThanOrEqual(0);
  });

  it('void with live payments is blocked; void payment restores; void closure releases orders', async () => {
    const closure = await prisma.companyClosure.findFirstOrThrow({ where: { companyName: CO, status: 'Open', companyNet: 40 } });
    const blocked = await request(app).post(`/api/company-closures/${closure.id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test attempt' });
    expect(blocked.status).toBe(400);
    expect(blocked.body.code).toBe('PAYMENTS_EXIST');
    // void all its payments
    const pays = await prisma.supplyPayment.findMany({ where: { closureId: closure.id, status: 'Completed' } });
    for (const p of pays) {
      const v = await request(app).post(`/api/supply-payments/${p.id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test cleanup' });
      expect(v.status).toBe(200);
    }
    // void its linked supply too (releases supplyId; closure link stays as history)
    const sups = await prisma.companySupply.findMany({ where: { closureId: closure.id, status: 'Completed' } });
    for (const s of sups) {
      const v = await request(app).post(`/api/company-supplies/${s.id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'test cleanup' });
      expect(v.status).toBe(200);
    }
    const vd = await request(app).post(`/api/company-closures/${closure.id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong period' });
    expect(vd.status).toBe(200);
    const released = await prisma.order.findMany({ where: { waybill: { in: [`${P}FULL`, `${P}PART`, `${P}CR`] } } });
    expect(released.every(o => o.closureId === null)).toBe(true);
    expect(released.map(o => o.status).sort()).toEqual(['CR', 'OK', 'OK']);
    // reclose works after void
    const re = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: await ids(`${P}FULL`, `${P}PART`),
    });
    expect(re.status).toBe(201);
  });

  it('company account separates directions and histories', async () => {
    const res = await request(app).post('/api/company-closures/account').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
    expect(res.status).toBe(200);
    expect(res.body.totals.openCount).toBeGreaterThanOrEqual(1);
    for (const c of res.body.closures) {
      expect(c.balance).toBeDefined();
      expect(typeof c.balance.remaining).toBe('number');
    }
  });
});

if (!ISOLATED) {
  describe.skip('Company closure + payments (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
