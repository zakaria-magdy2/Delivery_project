import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Final financial consistency audit (test DB only) — one end-to-end trace.
 *
 * Scenario: collection 1000, company commission 40, courier commission 30.
 * Expected: cash 1000 / office commission 40 / company payable 960 /
 * courier payable 30 / office net 10 — each kept separate everywhere.
 *
 * Traces: eligible → closure → exchange r → no-double-close/supply →
 * partial + full payments → void reversals → linked supply → reverse
 * settlement → commission edit (snapshot frozen, future-only) →
 * statement + search traceability → archive state.
 *
 * SAFETY: runs ONLY against the isolated test database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'AUD-';
const CO = `${P}Co`;
const COUR = `${P}Cour`;
const S1 = `${P}S1`;

let adminToken: string;
let coId = '';
let cid = '';
let closureId = '';
let pay1Id = '';
let pay2Id = '';
let supPayId = '';

async function cleanAUD(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.exchangeReturn.deleteMany({ where: { originalOrder: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.supplyPayment.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyClosure.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyCommissionHistory.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'audadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'audadmin' } }).catch(() => {});
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Financial consistency audit 1000/40/960/30/10 (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanAUD();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'audadmin', passwordHash: await bcrypt.hash('audadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    coId = (await prisma.company.create({ data: { name: CO, commission: 40 } })).id;
    cid = (await prisma.courier.create({ data: { name: COUR, phone: '01000000053', zone: 'Z', commission: 30 } })).id;
    await prisma.sheet.create({ data: { sheetNumber: S1, courierId: cid, courierName: COUR, date: new Date(), zone: 'Z' } });
    await prisma.order.create({
      data: {
        waybill: `${P}ORD`, companyId: coId, companyName: CO, customerName: 'C', phone: '01',
        address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: 1000,
        collectedAmount: 1000, status: 'OK', subStatus: 'FULL',
        sheetNumber: S1, courierId: cid, courierName: COUR,
        deliveredByCourierId: cid, deliveredByCourierName: COUR,
        deliveredAt: new Date(), shippingDate: new Date(),
      },
    });
  }, 60000);

  afterAll(async () => {
    await cleanAUD();
    await prisma.$disconnect();
  });

  const H = () => ({ Authorization: `Bearer ${adminToken}` });
  const oid = async (wb: string) => (await prisma.order.findUniqueOrThrow({ where: { waybill: wb } })).id;

  it('terminology: cash 1000 / office commission 40 / courier 30 — computed by the server', async () => {
    const res = await request(app).post('/api/company-closures/eligible').set(H()).send({ companyName: CO });
    expect(res.status).toBe(200);
    const line = res.body.orders.find((o: { waybill: string }) => o.waybill === `${P}ORD`);
    expect(line).toMatchObject({ proceeds: 1000, commissionEntitlement: 40, courierPayable: 30, commissionSource: 'company:40' });
  });

  it('closure: company payable 960, office net 10 — separate fields, never conflated', async () => {
    const res = await request(app).post('/api/company-closures').set(H()).send({
      orderIds: [await oid(`${P}ORD`)], from: '2026-05-01', to: '2026-05-31',
    });
    expect(res.status).toBe(201);
    closureId = String(res.body.closure.id);
    expect(res.body.closure).toMatchObject({
      ordersCount: 1, proceedsTotal: 1000, commissionTotal: 40,
      courierTotal: 30, officeNet: 10, companyNet: 960, status: 'Open',
    });
  });

  it('account: liabilities vs office commission vs courier vs remaining stay separate', async () => {
    const res = await request(app).post('/api/company-closures/account').set(H()).send({ companyName: CO });
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({
      openCount: 1, owedToCompany: 960, owedByCompany: 0,
      commissionTotal: 40, courierTotal: 30, officeNetTotal: 10,
      paidToCompany: 0, remainingToCompany: 960, remainingFromCompany: 0,
    });
    // the 960 is labeled company liability, never office profit
    expect(res.body.totals.officeNetTotal).toBe(10);
    expect(res.body.totals.owedToCompany).toBe(960);
  });

  it('full exchange r: 1000 goods beside 1000 cash — counted zero times financially', async () => {
    const res = await request(app).post('/api/exchanges').set(H()).send({
      waybill: `${P}ORD`, kind: 'EXCHANGE_ITEM', returnAmount: 1000,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ kind: 'EXCHANGE_ITEM', rBillNumber: `${P}ORDr` });
    // closure totals unchanged (re-read, not cached)
    const acc = await request(app).post('/api/company-closures/account').set(H()).send({ companyName: CO });
    expect(acc.body.totals).toMatchObject({ owedToCompany: 960, commissionTotal: 40, officeNetTotal: 10 });
    // r is not an order and never eligible
    expect((await request(app).get(`/api/orders/waybill/${P}ORDr`).set(H())).status).toBe(404);
    const elig = await request(app).post('/api/company-closures/eligible').set(H()).send({ companyName: CO });
    expect((elig.body.orders as Array<{ waybill: string }>).some(o => o.waybill.endsWith('r'))).toBe(false);
    const sup = await request(app).post('/api/company-supplies/eligible').set(H()).send({ companyName: CO });
    expect((sup.body.orders as Array<{ waybill: string }>).some(o => o.waybill.endsWith('r'))).toBe(false);
  });

  it('no double close and no double supply of the same order', async () => {
    const again = await request(app).post('/api/company-closures').set(H()).send({
      orderIds: [await oid(`${P}ORD`)], from: '2026-05-01', to: '2026-05-31',
    });
    expect(again.status).toBe(400);
  });

  it('partial payment 60 → remaining 900; full payment 900 → exactly 0', async () => {
    const p1 = await request(app).post('/api/supply-payments').set(H()).send({
      closureId, direction: 'TO_COMPANY', amount: 60, idempotencyKey: 'aud-p1',
    });
    expect(p1.status).toBe(201);
    pay1Id = String(p1.body.payment.id);
    expect(p1.body.balance.remaining).toBe(900);
    const p2 = await request(app).post('/api/supply-payments').set(H()).send({
      closureId, direction: 'TO_COMPANY', amount: 900, idempotencyKey: 'aud-p2',
    });
    expect(p2.status).toBe(201);
    pay2Id = String(p2.body.payment.id);
    expect(p2.body.balance.remaining).toBe(0);
    // overpayment now rejected
    const over = await request(app).post('/api/supply-payments').set(H()).send({
      closureId, direction: 'TO_COMPANY', amount: 1, idempotencyKey: 'aud-over',
    });
    expect(over.status).toBe(400);
  });

  it('voiding payments reverses exactly (audited, snapshot untouched)', async () => {
    await request(app).post(`/api/supply-payments/${pay2Id}/void`).set(H()).send({ reason: 'تدقيق' });
    await request(app).post(`/api/supply-payments/${pay1Id}/void`).set(H()).send({ reason: 'تدقيق' });
    const bal = await request(app).get(`/api/supply-payments/balance/${closureId}`).set(H());
    expect(bal.body.data.remaining).toBe(960);
    const rec = await request(app).get(`/api/company-closures/${closureId}`).set(H());
    expect(rec.body.data).toMatchObject({ companyNet: 960, status: 'Open' });
  });

  it('linked supply: proceeds 1000 FULL → remaining −40 (company owes the commission back)', async () => {
    const res = await request(app).post('/api/company-supplies').set(H()).send({
      orderIds: [await oid(`${P}ORD`)], amountReceived: 1000, closureId,
    });
    expect(res.status).toBe(201);
    expect(res.body.supply.paymentState).toBe('FULL');
    const ord = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}ORD` } });
    expect(ord).toMatchObject({ status: 'COLLECTED', closureId });
    expect(ord.supplyId).toBeTruthy();
    const acc = await request(app).post('/api/company-closures/account').set(H()).send({ companyName: CO });
    expect(acc.body.totals).toMatchObject({ suppliedViaOrders: 1000, remainingFromCompany: 40, remainingToCompany: 0 });
    // resupply rejected
    const twice = await request(app).post('/api/company-supplies').set(H()).send({
      orderIds: [await oid(`${P}ORD`)], amountReceived: 1000,
    });
    expect(twice.status).toBe(400);
    // reverse-direction settlement closes exactly
    const back = await request(app).post('/api/supply-payments').set(H()).send({
      closureId, direction: 'FROM_COMPANY', amount: 40, idempotencyKey: 'aud-back',
    });
    expect(back.status).toBe(201);
    supPayId = String(back.body.payment.id);
    expect(back.body.balance.remaining).toBe(0);
  });

  it('commission edit freezes history (snapshot keeps 40/960) and applies future-only', async () => {
    const upd = await request(app).put(`/api/companies/${coId}`).set(H()).send({ commission: 50, commissionReason: 'تدقيق' });
    expect(upd.status).toBe(200);
    const rec = await request(app).get(`/api/company-closures/${closureId}`).set(H());
    expect(rec.body.data.companyNet).toBe(960);
    const snap = JSON.parse(String(rec.body.data.ordersJson));
    expect(snap[0]).toMatchObject({ commissionEntitlement: 40, commissionSource: 'company:40' });
    // future order sees the new rate
    await prisma.order.create({
      data: {
        waybill: `${P}ORD2`, companyId: coId, companyName: CO, customerName: 'C', phone: '01',
        address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: 500,
        collectedAmount: 500, status: 'OK', subStatus: 'FULL',
        sheetNumber: S1, courierId: cid, courierName: COUR,
        deliveredByCourierId: cid, deliveredByCourierName: COUR,
        deliveredAt: new Date(), shippingDate: new Date(),
      },
    });
    const elig = await request(app).post('/api/company-closures/eligible').set(H()).send({ companyName: CO });
    const line = (elig.body.orders as Array<{ waybill: string; commissionEntitlement: number; commissionSource: string }>).find(o => o.waybill === `${P}ORD2`);
    expect(line).toMatchObject({ commissionEntitlement: 50, commissionSource: 'company:50' });
    // history recorded with reason
    const hist = await request(app).get(`/api/companies/${coId}/commission-history`).set(H());
    expect(hist.body.data[0]).toMatchObject({ previousCommission: 40, newCommission: 50, reason: 'تدقيق' });
    await request(app).put(`/api/companies/${coId}`).set(H()).send({ commission: 40 });
  });

  it('statement + search trace both records with exact running math', async () => {
    const st = await request(app).post('/api/company-closures/statement').set(H()).send({ companyName: CO });
    expect(st.status).toBe(200);
    expect(st.body.opening.balance).toBe(0);
    const evts = st.body.events as Array<{ kind: string; amount: number; running: number; date: string }>;
    // Order is by BUSINESS date (payments/supplies carry day-precision business
    // dates, closures/voids carry full timestamps) — so locate the closure event
    // instead of assuming creation order for same-day events.
    const closureEvt = evts.find(e => e.kind === 'closure');
    expect(closureEvt).toMatchObject({ amount: 960 });
    const cIdx = evts.indexOf(closureEvt!);
    expect(closureEvt!.running).toBe((cIdx === 0 ? 0 : evts[cIdx - 1].running) + 960);
    for (let i = 1; i < evts.length; i++) {
      expect(evts[i].running).toBe(evts[i - 1].running + evts[i].amount);
    }
    expect(st.body.closing.balance).toBe(0);
    // regression: reversal events are dated at reversal time, never before their charge
    const firstClosureDate = (evts.find(e => e.kind === 'closure') as { date: string }).date;
    for (const e of evts) {
      if (e.kind === 'void_payment' || e.kind === 'void_closure') {
        expect(e.date >= firstClosureDate).toBe(true);
      }
    }
    // no event counts the r item as money
    const kinds = evts.map(e => e.kind);
    expect(kinds).toContain('closure');
    expect(kinds).toContain('supply');
    const byOrig = await request(app).get('/api/exchanges/lookup').set(H()).query({ bill: `${P}ORD` });
    expect(byOrig.body).toMatchObject({ kind: 'ORDER' });
    expect(byOrig.body.exchangeReturn).toMatchObject({ rBillNumber: `${P}ORDr`, kind: 'EXCHANGE_ITEM' });
    const byR = await request(app).get('/api/exchanges/lookup').set(H()).query({ bill: `${P}ORDr` });
    expect(byR.body).toMatchObject({ kind: 'EXCHANGE_RETURN' });
    expect(byR.body.order).toMatchObject({ waybill: `${P}ORD`, status: 'COLLECTED' });
  });

  it('archive state: one record carries the full chain (closure + supply + status)', async () => {
    const ord = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}ORD` } });
    expect(ord.status).toBe('COLLECTED');
    expect(ord.closureId).toBe(closureId);
    expect(ord.supplyId).toBeTruthy();
    expect(ord.collectedAmount).toBe(1000);
    const viaApi = await request(app).get(`/api/orders/${ord.id}`).set(H());
    expect(viaApi.status).toBe(200);
    expect(viaApi.body.data).toMatchObject({ waybill: `${P}ORD`, status: 'COLLECTED' });
    void supPayId;
  });
});

if (!ISOLATED) {
  describe.skip('Financial consistency audit (skipped: not an isolated test database)', () => {
    it('refuses to run outside express_logistics_test', () => {
      expect(ISOLATED).toBe(false);
    });
  });
}
