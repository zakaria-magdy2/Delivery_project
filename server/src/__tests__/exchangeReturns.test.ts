import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Gap-closure tests (§3–§6, §8, §10, §12):
 * - Exchange returns (r): full/partial, duplicates, collisions, reconciliation,
 *   non-OK rejection, bidirectional lookup, resolve lifecycle, finance exclusion.
 * - Closure excluded-with-reasons + per-sheet groups + commission source snapshot.
 * - Company statement: opening/running/closing + void reversals.
 * - Commission history reason.
 * - CLOSURE_LOCKED: update/bulk/reactivate/delete/import/sheet-assign blocked.
 * - Auth on exchange endpoints.
 * - Failed exchange leaves no partial records.
 *
 * SAFETY: runs ONLY against the isolated test database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'XR-';
const CO = `${P}Co`;
const COUR = `${P}Cour`;
const S1 = `${P}S1`;
const S2 = `${P}S2`;

let adminToken: string;
let coId = '';
let cid = '';

async function cleanXR(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.exchangeReturn.deleteMany({
    where: { originalOrder: { waybill: { startsWith: P } } },
  }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.supplyPayment.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyClosure.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyCommissionHistory.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'xradmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'xradmin' } }).catch(() => {});
}

async function mkOrder(p: {
  waybill: string; status?: 'OK' | 'CR' | 'OD' | 'CANCELLED'; subStatus?: 'FULL' | 'PARTIAL' | 'EXCHANGE' | null;
  codAmount?: number; collectedAmount?: number | null; sheetNumber?: string;
}) {
  const delivered = p.status === 'OK' || p.status === 'CR';
  return prisma.order.create({
    data: {
      waybill: p.waybill, companyId: coId, companyName: CO, customerName: 'C', phone: '01',
      address: 'A', zone: 'Z', senderName: 'S', packageType: 'P', codAmount: p.codAmount ?? 100,
      collectedAmount: p.collectedAmount ?? null, status: p.status || 'OK',
      subStatus: p.subStatus === null ? null : p.subStatus || undefined,
      sheetNumber: p.sheetNumber || S1, courierId: cid, courierName: COUR,
      deliveredByCourierId: delivered ? cid : null,
      deliveredByCourierName: delivered ? COUR : null,
      deliveredAt: delivered ? new Date() : null,
      shippingDate: new Date(),
    },
  });
}

async function oid(waybill: string): Promise<string> {
  const o = await prisma.order.findUniqueOrThrow({ where: { waybill } });
  return o.id;
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Exchange returns + gap closure (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanXR();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'xradmin', passwordHash: await bcrypt.hash('xradmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    coId = (await prisma.company.create({ data: { name: CO, commission: 40 } })).id;
    cid = (await prisma.courier.create({ data: { name: COUR, phone: '01000000052', zone: 'Z', commission: 25 } })).id;
    await prisma.sheet.create({ data: { sheetNumber: S1, courierId: cid, courierName: COUR, date: new Date(), zone: 'Z' } });
    await prisma.sheet.create({ data: { sheetNumber: S2, courierId: cid, courierName: COUR, date: new Date(), zone: 'Z' } });
    // full exchange: original 1000, collected 1000 → r tracks 1000 goods with replacement price
    await mkOrder({ waybill: `${P}FULL`, status: 'OK', subStatus: 'FULL', codAmount: 1000, collectedAmount: 1000 });
    // partial: original 1000, collected 700 → r = 300 reconciles without replacement price
    await mkOrder({ waybill: `${P}PART`, status: 'OK', subStatus: 'PARTIAL', codAmount: 1000, collectedAmount: 700 });
    await mkOrder({ waybill: `${P}OD`, status: 'OD', codAmount: 100 });
    await mkOrder({ waybill: `${P}CANC`, status: 'CANCELLED', codAmount: 100 });
    await mkOrder({ waybill: `${P}LOCK`, status: 'OK', subStatus: 'FULL', codAmount: 100, collectedAmount: 100 });
    await mkOrder({ waybill: `${P}CRLOCK`, status: 'CR', codAmount: 50, collectedAmount: 0 });
    await mkOrder({ waybill: `${P}STMT`, status: 'OK', subStatus: 'FULL', codAmount: 200, collectedAmount: 200 });
    await mkOrder({ waybill: `${P}FAIL`, status: 'OK', subStatus: 'FULL', codAmount: 460, collectedAmount: 460 });
  }, 60000);

  afterAll(async () => {
    await cleanXR();
    await prisma.$disconnect();
  });

  it('auth: exchange endpoints reject unauthenticated requests', async () => {
    expect((await request(app).post('/api/exchanges').send({})).status).toBe(401);
    expect((await request(app).get('/api/exchanges/lookup').query({ bill: 'x' })).status).toBe(401);
    expect((await request(app).get('/api/exchanges')).status).toBe(401);
  });

  it('full exchange: 1000 collected + 1000r goods value, same agreed price, NO replacement entered', async () => {
    // THE fix: the split equation must NOT apply — goods value is independent of cash.
    const res = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FULL`, kind: 'EXCHANGE_ITEM', returnAmount: 1000, notes: 'استبدال كامل بنفس السعر',
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({
      kind: 'EXCHANGE_ITEM', rBillNumber: `${P}FULLr`, originalAmount: 1000, cashCollected: 1000,
      returnAmount: 1000, status: 'Pending',
    });
    expect(res.body.data.replacementPrice).toBeNull();
    // original untouched: still OK, no finance mutation
    const orig = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}FULL` } });
    expect(orig.status).toBe('OK');
    expect(orig.collectedAmount).toBe(1000);
    expect(orig.closureId).toBeNull();
  });

  it('partial delivery: 700 + 300r reconciles to 1000 (split equation, remainder kind)', async () => {
    const res = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}PART`, kind: 'PARTIAL_REMAINDER', returnAmount: 300,
    });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ kind: 'PARTIAL_REMAINDER', rBillNumber: `${P}PARTr`, returnAmount: 300, cashCollected: 700 });
  });

  it('kind is required and validated; partial rejects replacement price (R_KIND_MISMATCH)', async () => {
    const noKind = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, returnAmount: 100,
    });
    expect(noKind.status).toBe(400);
    const badKind = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, kind: 'SOMETHING', returnAmount: 100,
    });
    expect(badKind.status).toBe(400);
    const withPrice = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, kind: 'PARTIAL_REMAINDER', returnAmount: 100, replacementPrice: 100,
    });
    expect(withPrice.status).toBe(400);
    expect(withPrice.body.code).toBe('R_KIND_MISMATCH');
  });

  it('exchange item exceeding the original value is rejected (R_RECONCILE)', async () => {
    const res = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, kind: 'EXCHANGE_ITEM', returnAmount: 461,
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('R_RECONCILE');
  });

  it('duplicate r for the same original is rejected (409 R_DUPLICATE)', async () => {
    const res = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FULL`, kind: 'EXCHANGE_ITEM', returnAmount: 1000,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('R_DUPLICATE');
  });

  it('collision with a real order number is rejected (409 R_COLLISION)', async () => {
    await mkOrder({ waybill: `${P}PART` + 'r', status: 'OK', subStatus: 'FULL', codAmount: 1, collectedAmount: 1 });
    // PART already has an r; use a fresh pair: create order + colliding r-number
    await mkOrder({ waybill: `${P}COL`, status: 'OK', subStatus: 'FULL', codAmount: 500, collectedAmount: 500 });
    await mkOrder({ waybill: `${P}COLr`, status: 'OK', subStatus: 'FULL', codAmount: 1, collectedAmount: 1 });
    const res = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}COL`, kind: 'EXCHANGE_ITEM', returnAmount: 500, replacementPrice: 500,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('R_COLLISION');
  });

  it('unreconciled partial remainder rejected (400 R_RECONCILE), negative rejected', async () => {
    const bad = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, kind: 'PARTIAL_REMAINDER', returnAmount: 100,
    });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('R_RECONCILE');
    const neg = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, kind: 'PARTIAL_REMAINDER', returnAmount: -5,
    });
    expect(neg.status).toBe(400);
    const missing = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}NOPE`, kind: 'PARTIAL_REMAINDER', returnAmount: 10,
    });
    expect(missing.status).toBe(404);
  });

  it('non-delivered orders rejected (OD/CANCELLED — EXCHANGE_NOT_DELIVERED)', async () => {
    for (const wb of [`${P}OD`, `${P}CANC`]) {
      const res = await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
        waybill: wb, kind: 'EXCHANGE_ITEM', returnAmount: 10, replacementPrice: 10,
      });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('EXCHANGE_NOT_DELIVERED');
    }
  });

  it('failed exchange leaves no partial records (no r row, no timeline)', async () => {
    const beforeR = await prisma.exchangeReturn.count({ where: { originalOrder: { waybill: `${P}FAIL` } } });
    const beforeT = await prisma.timelineEvent.count({ where: { order: { waybill: `${P}FAIL` }, title: 'بند إرجاع استبدال' } });
    await request(app).post('/api/exchanges').set('Authorization', `Bearer ${adminToken}`).send({
      waybill: `${P}FAIL`, kind: 'PARTIAL_REMAINDER', returnAmount: 100,
    });
    expect(await prisma.exchangeReturn.count({ where: { originalOrder: { waybill: `${P}FAIL` } } })).toBe(beforeR);
    expect(await prisma.timelineEvent.count({ where: { order: { waybill: `${P}FAIL` }, title: 'بند إرجاع استبدال' } })).toBe(beforeT);
  });

  it('lookup works both directions and distinguishes kinds; r numbers are not orders', async () => {
    const byOrig = await request(app).get('/api/exchanges/lookup').set('Authorization', `Bearer ${adminToken}`).query({ bill: `${P}FULL` });
    expect(byOrig.status).toBe(200);
    expect(byOrig.body.kind).toBe('ORDER');
    expect(byOrig.body.exchangeReturn).toMatchObject({ rBillNumber: `${P}FULLr`, status: 'Pending', kind: 'EXCHANGE_ITEM' });
    const byR = await request(app).get('/api/exchanges/lookup').set('Authorization', `Bearer ${adminToken}`).query({ bill: `${P}FULLr` });
    expect(byR.status).toBe(200);
    expect(byR.body.kind).toBe('EXCHANGE_RETURN');
    expect(byR.body.exchangeReturn).toMatchObject({ kind: 'EXCHANGE_ITEM', returnAmount: 1000 });
    expect(byR.body.order).toMatchObject({ waybill: `${P}FULL` });
    // r numbers are not orders — order endpoint 404s
    const asOrder = await request(app).get(`/api/orders/waybill/${P}FULLr`).set('Authorization', `Bearer ${adminToken}`);
    expect(asOrder.status).toBe(404);
    const miss = await request(app).get('/api/exchanges/lookup').set('Authorization', `Bearer ${adminToken}`).query({ bill: `${P}NOTHING` });
    expect(miss.status).toBe(404);
  });

  it('resolve lifecycle: Returned wins, double-resolve rejected, cancel path works', async () => {
    const full = await prisma.exchangeReturn.findFirstOrThrow({ where: { rBillNumber: `${P}FULLr` } });
    const done = await request(app).post(`/api/exchanges/${full.id}/resolve`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'Returned', note: 'استلم المخزن' });
    expect(done.status).toBe(200);
    expect(done.body.data.status).toBe('Returned');
    const again = await request(app).post(`/api/exchanges/${full.id}/resolve`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'Cancelled' });
    expect(again.status).toBe(400);
    // cancel path on the partial r
    const part = await prisma.exchangeReturn.findFirstOrThrow({ where: { rBillNumber: `${P}PARTr` } });
    const cancelled = await request(app).post(`/api/exchanges/${part.id}/resolve`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'Cancelled', note: 'خطأ إدخال' });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('Cancelled');
  });

  it('r records never enter closures/supplies: single commission on the original only', async () => {
    // close the FULL original: snapshot commission must be exactly one 40
    const res = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: [await oid(`${P}FULL`)], from: '2026-01-01', to: '2026-12-31',
    });
    expect(res.status).toBe(201);
    expect(res.body.closure).toMatchObject({ ordersCount: 1, proceedsTotal: 1000, commissionTotal: 40, companyNet: 960 });
    const snap = JSON.parse(String(res.body.closure.ordersJson));
    expect(snap).toHaveLength(1);
    expect(snap[0]).toMatchObject({ waybill: `${P}FULL`, commissionEntitlement: 40, commissionSource: 'company:40' });
    // the r item is not an order and cannot be closed or supplied
    const bad = await request(app).post('/api/company-closures/preview').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: ['00000000-0000-0000-0000-000000000000'],
    });
    expect(bad.status).toBe(404);
  });

  it('eligible exposes per-sheet groups + excluded-with-reasons + commission sources', async () => {
    const res = await request(app).post('/api/company-closures/eligible').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.sheetGroups)).toBe(true);
    const g = res.body.sheetGroups.find((x: { sheetNumber: string }) => x.sheetNumber === S1);
    expect(g.ordersCount).toBeGreaterThanOrEqual(1);
    expect(g).toHaveProperty('proceedsTotal');
    expect(g).toHaveProperty('commissionTotal');
    expect(g).toHaveProperty('companyNet');
    expect(g.companyNet).toBe(g.proceedsTotal - g.commissionTotal);
    const excl = res.body.excluded as Array<{ waybill: string; status: string; reason: string }>;
    expect(excl.find(x => x.waybill === `${P}OD`)?.reason).toContain('OD');
    expect(excl.find(x => x.waybill === `${P}CANC`)?.reason).toContain('CANCELLED');
    // every line carries its commission source
    for (const o of res.body.orders as Array<{ commissionSource: string }>) {
      expect(o.commissionSource).toMatch(/^(order|company|default)/);
    }
  });

  it('statement: opening zero, chronological running, payment then voids reverse exactly', async () => {
    const mk = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: [await oid(`${P}STMT`)], from: '2026-03-01', to: '2026-03-31',
    });
    expect(mk.status).toBe(201);
    const closureId = String(mk.body.closure.id);
    // companyNet 200-40=160
    expect(mk.body.closure.companyNet).toBe(160);
    const pay = await request(app).post('/api/supply-payments').set('Authorization', `Bearer ${adminToken}`).send({
      closureId, direction: 'TO_COMPANY', amount: 60, idempotencyKey: 'xr-stmt-1',
    });
    expect(pay.status).toBe(201);
    const st1 = await request(app).post('/api/company-closures/statement').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
    expect(st1.status).toBe(200);
    expect(st1.body.opening).toMatchObject({ balance: 0 });
    const evts = st1.body.events as Array<{ kind: string; amount: number; running: number; label: string }>;
    // running chain is exact across all events (closure +160 then payment −60)
    expect(evts[0].running).toBe(evts[0].amount);
    for (let i = 1; i < evts.length; i++) {
      expect(evts[i].running).toBe(evts[i - 1].running + evts[i].amount);
    }
    expect(st1.body.closing.balance).toBe(evts[evts.length - 1].running);
    // void the payment → reversal +60 restores, then void closure → reversal -160
    const voidPay = await request(app).post(`/api/supply-payments/${String(pay.body.payment.id)}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'اختبار' });
    expect(voidPay.status).toBe(200);
    const voidClose = await request(app).post(`/api/company-closures/${closureId}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'اختبار كشف' });
    expect(voidClose.status).toBe(200);
    const st2 = await request(app).post('/api/company-closures/statement').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
    const evts2 = st2.body.events as Array<{ kind: string; amount: number; running: number }>;
    const kinds = evts2.map(e => e.kind);
    expect(kinds).toContain('void_payment');
    expect(kinds).toContain('void_closure');
    for (let i = 1; i < evts2.length; i++) {
      expect(evts2[i].running).toBe(evts2[i - 1].running + evts2[i].amount);
    }
  });

  it('commission change records reason with effective date; history immutable', async () => {
    const upd = await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({
      commission: 45, commissionReason: 'اتفاق تجديد 2026',
    });
    expect(upd.status).toBe(200);
    const hist = await request(app).get(`/api/companies/${coId}/commission-history`).set('Authorization', `Bearer ${adminToken}`);
    expect(hist.status).toBe(200);
    const latest = hist.body.data[0];
    expect(latest).toMatchObject({ previousCommission: 40, newCommission: 45, reason: 'اتفاق تجديد 2026' });
    expect(latest.effectiveDate).toBeTruthy();
    // restore without reason → reason null, still recorded
    await request(app).put(`/api/companies/${coId}`).set('Authorization', `Bearer ${adminToken}`).send({ commission: 40 });
    const hist2 = await request(app).get(`/api/companies/${coId}/commission-history`).set('Authorization', `Bearer ${adminToken}`);
    expect(hist2.body.data[0]).toMatchObject({ previousCommission: 45, newCommission: 40 });
    expect(hist2.body.data[0].reason).toBeNull();
    expect(hist2.body.data.length).toBe(2);
  });

  it('CLOSURE_LOCKED: closed orders reject update/bulk/reactivate/delete/import/sheet-assign', async () => {
    const mk = await request(app).post('/api/company-closures').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: [await oid(`${P}LOCK`), await oid(`${P}CRLOCK`)], from: '2026-04-01', to: '2026-04-30',
    });
    expect(mk.status).toBe(201);
    const lockId = await oid(`${P}LOCK`);
    const crId = await oid(`${P}CRLOCK`);
    // single update (financial field + status)
    const upd = await request(app).put(`/api/orders/${lockId}`).set('Authorization', `Bearer ${adminToken}`).send({ collectedAmount: 999 });
    expect(upd.status).toBe(400);
    const updStatus = await request(app).put(`/api/orders/${lockId}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'CANCELLED', holdReason: 'x' });
    expect(updStatus.status).toBe(400);
    // bulk update (action-based: amount → collectedAmount, a protected field)
    const bulk = await request(app).post('/api/orders/bulk-update').set('Authorization', `Bearer ${adminToken}`).send({
      orderIds: [lockId], amount: 5,
    });
    expect(bulk.status).toBe(400);
    // reactivate a closed CR
    const reac = await request(app).post(`/api/orders/${crId}/reactivate`).set('Authorization', `Bearer ${adminToken}`).send({ to: 'BL' });
    expect(reac.status).toBe(400);
    // delete
    const del = await request(app).delete(`/api/orders/${lockId}`).set('Authorization', `Bearer ${adminToken}`);
    expect(del.status).toBe(400);
    // import skips with reason
    const imp = await request(app).post('/api/orders/bulk').set('Authorization', `Bearer ${adminToken}`).send({
      orders: [{
        waybill: `${P}LOCK`, companyName: CO, customerName: 'C', phone: '01', address: 'A',
        zone: 'Z', senderName: 'S', packageType: 'P', codAmount: 100, shippingDate: new Date().toISOString(),
      }],
    });
    expect(imp.status).toBe(200);
    expect(imp.body.skipped).toBeGreaterThanOrEqual(1);
    expect(String(imp.body.errors.join(' '))).toContain('إقفال');
    // sheet assign to another sheet
    const mv = await request(app).post('/api/sheets/upsert').set('Authorization', `Bearer ${adminToken}`).send({
      sheetNumber: S2, courierName: COUR, zone: 'Z', date: new Date().toISOString(), orderIds: [lockId],
    });
    expect(mv.status).toBe(400);
    // non-financial note edit still allowed (snapshot untouched)
    const note = await request(app).put(`/api/orders/${lockId}`).set('Authorization', `Bearer ${adminToken}`).send({ notes: 'ملاحظة تشغيلية' });
    expect(note.status).toBe(200);
    const after = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}LOCK` } });
    expect(after.collectedAmount).toBe(100);
    expect(after.status).toBe('OK');
    expect(after.closureId).toBeTruthy();
  });
});

if (!ISOLATED) {
  describe.skip('Exchange returns (skipped: not an isolated test database)', () => {
    it('refuses to run outside express_logistics_test', () => {
      expect(ISOLATED).toBe(false);
    });
  });
}
