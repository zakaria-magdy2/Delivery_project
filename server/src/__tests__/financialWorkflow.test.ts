import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';
import { classifySupplyEligibility } from '../services/companySupplyService';

/**
 * Financial workflow tests — CompanySupply + ledger + company closures.
 *
 * (SheetClosure removed §9: replaced by company closures + handover panel.)
 *
 * SAFETY: runs ONLY against the isolated test database. If DATABASE_URL does
 * not point at express_logistics_test, the whole suite skips itself so that
 * no write test can ever touch the operational database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'FW-';
const CO = `${P}Co`;
const CO2 = `${P}Co2`;
const COUR = `${P}Cour`;
const S1 = `${P}S1`;
const S2 = `${P}S2`;
const S3 = `${P}S3`;

let adminToken: string;

const WB = {
  full1: `${P}FULL1`,
  cr1: `${P}CR1`,
  partial1: `${P}PARTIAL1`,
  ship1: `${P}SHIP1`,
  exch1: `${P}EXCH1`,
  canc1: `${P}CANC1`,
  foll1: `${P}FOLL1`,
  full2: `${P}FULL2`,
  cr2: `${P}CR2`,
  other: `${P}OTHER`,
  leg1: `${P}LEG1`,
  leg2: `${P}LEG2`,
  conc1: `${P}CONC1`,
  conc2: `${P}CONC2`,
};

async function cleanFW(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.returnTransaction.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.companySupply.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.companyClosure.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.settlement.deleteMany({ where: { companyName: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'fwadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'fwadmin' } }).catch(() => {});
}

async function makeOrder(params: {
  waybill: string;
  companyId?: string;
  companyName?: string;
  sheetNumber?: string;
  courierId?: string;
  courierName?: string;
  status?: 'OK' | 'CR' | 'CANCELLED' | 'FOLLOW';
  subStatus?: 'FULL' | 'PARTIAL' | 'SHIPPING_ONLY' | 'EXCHANGE' | null;
  codAmount?: number;
  collectedAmount?: number | null;
}) {
  const delivered = params.status === 'OK' || params.status === 'CR';
  return prisma.order.create({
    data: {
      waybill: params.waybill,
      companyId: params.companyId,
      companyName: params.companyName || CO,
      customerName: 'FW Customer',
      phone: '01000000000',
      address: 'FW Address',
      zone: 'FW Zone',
      senderName: 'FW Sender',
      packageType: 'Parcel',
      codAmount: params.codAmount ?? 100,
      collectedAmount: params.collectedAmount ?? null,
      status: params.status || 'OK',
      subStatus: params.subStatus === null ? null : params.subStatus || undefined,
      sheetNumber: params.sheetNumber,
      courierId: params.courierId,
      courierName: params.courierName,
      deliveredByCourierId: delivered ? params.courierId : null,
      deliveredByCourierName: delivered ? params.courierName : null,
      deliveredAt: delivered ? new Date() : null,
      shippingDate: new Date(),
    },
  });
}

async function fwId(waybill: string): Promise<string> {
  const o = await prisma.order.findUniqueOrThrow({ where: { waybill } });
  return o.id;
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Financial workflow (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanFW();

    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'fwadmin', passwordHash: await bcrypt.hash('fwadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );

    const company = await prisma.company.create({ data: { name: CO, commission: 40 } });
    await prisma.company.create({ data: { name: CO2, commission: 10 } });
    const courier = await prisma.courier.create({
      data: { name: COUR, phone: '01000000001', zone: 'FW Zone', commission: 25 },
    });
    const cid = courier.id;
    for (const sn of [S1, S2, S3]) {
      await prisma.sheet.create({
        data: { sheetNumber: sn, courierId: cid, courierName: COUR, date: new Date(), zone: 'FW Zone' },
      });
    }
    // Sheet 1: every outcome
    await makeOrder({ waybill: WB.full1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'FULL', codAmount: 100, collectedAmount: 100 });
    await makeOrder({ waybill: WB.cr1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'CR', codAmount: 50, collectedAmount: null });
    await makeOrder({ waybill: WB.partial1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'PARTIAL', codAmount: 100, collectedAmount: 60 });
    await makeOrder({ waybill: WB.ship1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'SHIPPING_ONLY', codAmount: 100, collectedAmount: 30 });
    await makeOrder({ waybill: WB.exch1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'EXCHANGE', codAmount: 100, collectedAmount: -20 });
    await makeOrder({ waybill: WB.canc1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'CANCELLED', codAmount: 100 });
    await makeOrder({ waybill: WB.foll1, companyId: company.id, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'FOLLOW', codAmount: 100 });
    // Sheet 2: second FULL + second CR
    await makeOrder({ waybill: WB.full2, companyId: company.id, sheetNumber: S2, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'FULL', codAmount: 200, collectedAmount: 200 });
    await makeOrder({ waybill: WB.cr2, companyId: company.id, sheetNumber: S2, courierId: cid, courierName: COUR, status: 'CR', codAmount: 70, collectedAmount: 0 });
    // Other company + legacy settlement fixtures
    const co2 = await prisma.company.findUniqueOrThrow({ where: { name: CO2 } });
    await makeOrder({ waybill: WB.other, companyId: co2.id, companyName: CO2, sheetNumber: S1, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'FULL', codAmount: 500, collectedAmount: 500 });
    await makeOrder({ waybill: WB.leg1, companyId: company.id, sheetNumber: S3, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'FULL', codAmount: 80, collectedAmount: 80 });
    await makeOrder({ waybill: WB.leg2, companyId: company.id, sheetNumber: S3, courierId: cid, courierName: COUR, status: 'CR', codAmount: 60, collectedAmount: 0 });
    await makeOrder({ waybill: WB.conc1, companyId: company.id, sheetNumber: S2, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'FULL', codAmount: 90, collectedAmount: 90 });
    await makeOrder({ waybill: WB.conc2, companyId: company.id, sheetNumber: S2, courierId: cid, courierName: COUR, status: 'OK', subStatus: 'PARTIAL', codAmount: 90, collectedAmount: 45 });
  }, 60000);

  afterAll(async () => {
    await cleanFW();
    await prisma.$disconnect();
  });

  describe('Supply eligibility matrix (pure, no DB)', () => {
    it('accepts every OK subStatus; rejects CR/CANCELLED/FOLLOW/POSTPONED/BL/OD/RETURNED/COLLECTED/supplied/settled', () => {
      for (const sub of ['FULL', 'PARTIAL', 'SHIPPING_ONLY', 'EXCHANGE', null]) {
        expect(classifySupplyEligibility({ status: 'OK', subStatus: sub as never, supplyId: null, settlementId: null }).eligible).toBe(true);
      }
      expect(classifySupplyEligibility({ status: 'CR', subStatus: null, supplyId: null, settlementId: null }))
        .toMatchObject({ eligible: false, code: 'CR_NOT_SUPPLYABLE' });
      for (const st of ['CANCELLED', 'FOLLOW', 'POSTPONED', 'BL', 'OD', 'RETURNED_TO_SENDER', 'COLLECTED']) {
        expect(classifySupplyEligibility({ status: st, subStatus: null, supplyId: null, settlementId: null }).eligible).toBe(false);
      }
      expect(classifySupplyEligibility({ status: 'OK', subStatus: 'FULL', supplyId: 's1', settlementId: null }))
        .toMatchObject({ eligible: false, code: 'ALREADY_SUPPLIED' });
      expect(classifySupplyEligibility({ status: 'OK', subStatus: 'FULL', supplyId: null, settlementId: 'st1' }))
        .toMatchObject({ eligible: false, code: 'ALREADY_SETTLED' });
    });
  });

  describe('Company supply', () => {
    it('eligible lists only OK variants (CR/CANCELLED/FOLLOW excluded)', async () => {
      const res = await request(app).post('/api/company-supplies/eligible').set('Authorization', `Bearer ${adminToken}`).send({ companyName: CO });
      expect(res.status).toBe(200);
      const wbs = res.body.orders.map((o: { waybill: string }) => o.waybill);
      expect(wbs).toEqual(expect.arrayContaining([WB.full1, WB.partial1, WB.ship1, WB.exch1, WB.full2, WB.conc1, WB.conc2, WB.leg1]));
      expect(wbs).not.toContain(WB.cr1);
      expect(wbs).not.toContain(WB.cr2);
      expect(wbs).not.toContain(WB.canc1);
      expect(wbs).not.toContain(WB.foll1);
      expect(wbs).not.toContain(WB.other);
    });

    it('exchange without replacement price falls back to original COD in supply preview', async () => {
      const co = await prisma.company.findUniqueOrThrow({ where: { name: CO } });
      const ku = await prisma.courier.findFirstOrThrow({ where: { name: COUR } });
      const created = await makeOrder({ waybill: `${P}EXNULL`, companyId: co.id, sheetNumber: S2, courierId: ku.id, courierName: COUR, status: 'OK', subStatus: 'EXCHANGE', codAmount: 460, collectedAmount: null });
      const res = await request(app).post('/api/company-supplies/preview').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [created.id] });
      expect(res.status).toBe(200);
      expect(res.body.totals.proceedsTotal).toBe(460);
      const line = res.body.orders.find((o: { waybill: string }) => o.waybill === `${P}EXNULL`);
      expect(line.proceeds).toBe(460);
      expect(line.commissionEntitlement).toBe(40);
      expect(line.courierPayable).toBe(25);
    });

    it('partial multi-sheet supply marks only selected orders (proceeds 100+60+200=360)', async () => {
      const ids = [await fwId(WB.full1), await fwId(WB.partial1), await fwId(WB.full2)];
      const res = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: ids });
      expect(res.status).toBe(201);
      expect(res.body.supply).toMatchObject({ proceedsTotal: 360, amountReceived: 360, difference: 0, paymentState: 'FULL', ordersCount: 3, status: 'Completed' });
      expect(JSON.parse(res.body.supply.sheetNumbersJson).sort()).toEqual([S1, S2]);
      const supplied = await prisma.order.findMany({ where: { id: { in: ids } } });
      for (const o of supplied) {
        expect(o.status).toBe('COLLECTED');
        expect(o.previousStatus).toBe('OK');
        expect(o.supplyId).toBe(res.body.supply.id);
        expect(o.settlementId).toBeNull();
      }
      // unselected stay outstanding
      const rest = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.ship1 } });
      expect(rest.status).toBe('OK');
      expect(rest.supplyId).toBeNull();
    });

    it('resupply of a supplied order is rejected with ALREADY_SUPPLIED', async () => {
      const res = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await fwId(WB.full1)] });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('ALREADY_SUPPLIED');
    });

    it('CR-only supply is rejected with CR_NOT_SUPPLYABLE (commissions stay separate)', async () => {
      const res = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await fwId(WB.cr1)] });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('CR_NOT_SUPPLYABLE');
      const cr = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.cr1 } });
      expect(cr.status).toBe('CR');
      expect(cr.supplyId).toBeNull();
    });

    it('wrong-company order is rejected with COMPANY_MISMATCH', async () => {
      const res = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await fwId(WB.ship1), await fwId(WB.other)] });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('COMPANY_MISMATCH');
    });

    it('short payment without reason is rejected; with reason recorded as SHORT (deficit visible)', async () => {
      const ids = [await fwId(WB.ship1), await fwId(WB.exch1)]; // proceeds 30 + (-20) = 10
      const noReason = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: ids, amountReceived: 7 });
      expect(noReason.status).toBe(400);
      expect(noReason.body.code).toBe('DISCREPANCY_REASON_REQUIRED');
      const yes = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: ids, amountReceived: 7, discrepancyReason: 'damaged parcel deduction' });
      expect(yes.status).toBe(201);
      expect(yes.body.supply).toMatchObject({ proceedsTotal: 10, amountReceived: 7, difference: -3, paymentState: 'SHORT' });
      const marked = await prisma.order.findMany({ where: { id: { in: ids } } });
      expect(marked.every(o => o.status === 'COLLECTED' && o.supplyId === yes.body.supply.id)).toBe(true);
    });

    it('concurrent overlapping supplies: exactly one succeeds, no orphan record', async () => {
      const ids = [await fwId(WB.conc1), await fwId(WB.conc2)];
      const before = await prisma.companySupply.count({ where: { companyName: CO } });
      const [a, b] = await Promise.allSettled([
        request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: ids }),
        request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: ids }),
      ]);
      const statuses = [a, b].map(r => (r.status === 'fulfilled' ? r.value.status : -1)).sort();
      expect(statuses).toEqual([201, 409]);
      const loser = [a, b].map(r => (r.status === 'fulfilled' ? r.value : null)).find(v => v && v.status === 409);
      expect(loser?.body.code).toBe('SUPPLY_CONFLICT');
      const after = await prisma.companySupply.count({ where: { companyName: CO } });
      expect(after - before).toBe(1);
    });

    it('void supply restores orders to OK so they can be resupplied', async () => {
      const short = await prisma.companySupply.findFirstOrThrow({ where: { companyName: CO, paymentState: 'SHORT' } });
      const voidRes = await request(app).post(`/api/company-supplies/${short.id}/void`).set('Authorization', `Bearer ${adminToken}`).send({ reason: 'wrong orders selected' });
      expect(voidRes.status).toBe(200);
      const restored = await prisma.order.findMany({ where: { waybill: { in: [WB.ship1, WB.exch1] } } });
      expect(restored.every(o => o.status === 'OK' && o.supplyId === null)).toBe(true);
      const again = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [await fwId(WB.ship1), await fwId(WB.exch1)] });
      expect(again.status).toBe(201);
      expect(again.body.supply.paymentState).toBe('FULL');
    });
  });

  describe('Protection, legacy coexistence, ledger', () => {
    it('supplied orders are protected from edits and deletion (settlementId-safe widening)', async () => {
      const id = await fwId(WB.full1);
      const upd = await request(app).put(`/api/orders/${id}`).set('Authorization', `Bearer ${adminToken}`).send({ collectedAmount: 999 });
      expect(upd.status).toBe(400);
      const del = await request(app).delete(`/api/orders/${id}`).set('Authorization', `Bearer ${adminToken}`);
      expect(del.status).toBe(400);
    });

    it('legacy settlement close still works and never writes supplyId (regression)', async () => {
      const res = await request(app).post('/api/settlements/close').set('Authorization', `Bearer ${adminToken}`).send({ sheetNumbers: [S3], companyName: CO });
      expect([200, 201]).toContain(res.status);
      const leg1 = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.leg1 } });
      const leg2 = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.leg2 } });
      expect(leg1.status).toBe('COLLECTED');
      expect(leg1.settlementId).toBeTruthy();
      expect(leg1.supplyId).toBeNull();
      // legacy-CR became COLLECTED under old rules with previousStatus preserved
      expect(leg2.previousStatus).toBe('CR');
      expect(leg2.supplyId).toBeNull();
      // legacy-settled orders are excluded from new supply
      const retry = await request(app).post('/api/company-supplies').set('Authorization', `Bearer ${adminToken}`).send({ orderIds: [leg1.id] });
      expect(retry.status).toBe(400);
      expect(retry.body.code).toBe('ALREADY_SETTLED');
    });

    it('ledger separates period activity from current balance; flags legacy gaps', async () => {
      // simulate a v1 legacy record without snapshot
      const v1 = await prisma.settlement.create({
        data: { sheetNumber: `${P}OLD`, companyName: CO, orderIdsJson: '[]', ordersCount: 0, collectedTotal: 0, companyCommissionTotal: 0, courierPayoutsTotal: 0, companyDue: 0, officeNet: 0, status: 'Closed', closedBy: 'fwadmin', rulesVersion: null, ordersJson: null },
      });
      const res = await request(app).get('/api/finance/ledger').set('Authorization', `Bearer ${adminToken}`).query({ companyName: CO });
      expect(res.status).toBe(200);
      const kinds = res.body.entries.map((e: { kind: string }) => e.kind);
      expect(kinds).toContain('COMPANY_SUPPLY');
      expect(kinds).toContain('LEGACY_SETTLEMENT');
      expect(kinds).not.toContain('SHEET_CLOSURE');
      // period vs current are different fields
      expect(res.body.period).toBeDefined();
      expect(res.body.current).toBeDefined();
      expect(res.body.current.awaitingSupplyCount).toBeGreaterThanOrEqual(0);
      // gap documented, not fabricated
      const gap = res.body.gaps.find((g: { settlementId: string }) => g.settlementId === v1.id);
      expect(gap?.type).toBe('LEGACY_NO_SNAPSHOT');
      // independent reconciliation: ledger outstanding == recomputed from supplies
      const completed = await prisma.companySupply.findMany({ where: { companyName: CO, status: 'Completed' } });
      const expected = Math.round(completed.reduce((s, r) => s + (r.proceedsTotal - r.amountReceived), 0) * 100) / 100;
      expect(res.body.current.cashOutstandingTotal).toBe(expected);
      await prisma.settlement.delete({ where: { id: v1.id } });
    });
  });
  describe('Sheet membership guards cover supplied orders (sheetController gap fix)', () => {
    async function sheetId(sn: string): Promise<string> {
      const s = await prisma.sheet.findUniqueOrThrow({ where: { sheetNumber: sn } });
      return s.id;
    }
    async function setMembership(sn: string, orderIds: string[]): Promise<void> {
      await prisma.sheet.update({
        where: { sheetNumber: sn },
        data: { orderIdsJson: JSON.stringify(orderIds) },
      });
    }

    it('cannot detach a supplied order from its sheet (supplyId widens the old settlementId rule)', async () => {
      const full1 = await fwId(WB.full1); // COLLECTED + supplyId from the earlier supply test
      await setMembership(S1, [full1]);
      const res = await request(app)
        .put(`/api/sheets/${await sheetId(S1)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ orderIds: [] });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('مورَّدة');
    });

    it('cannot attach a supplied order into another sheet', async () => {
      const full1 = await fwId(WB.full1);
      await setMembership(S2, []);
      const res = await request(app)
        .put(`/api/sheets/${await sheetId(S2)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ orderIds: [full1] });
      expect(res.status).toBe(400);
      expect(res.body.error).toContain('مورَّدة');
    });

    it('cannot transfer a supplied order between sheets', async () => {
      const full1 = await fwId(WB.full1);
      await setMembership(S1, [full1]);
      const res = await request(app)
        .post('/api/sheets/transfer')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ sourceSheetNumber: S1, targetSheetNumber: S2, orderIds: [full1] });
      expect(res.status).toBe(400);
    });

    it('legacy settlementId protection is unchanged (detach + transfer still rejected)', async () => {
      const leg1 = await fwId(WB.leg1); // COLLECTED + settlementId from the legacy close test
      await setMembership(S3, [leg1]);
      const detach = await request(app)
        .put(`/api/sheets/${await sheetId(S3)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ orderIds: [] });
      expect(detach.status).toBe(400);
      expect(detach.body.error).toContain('متقفل');
      const transfer = await request(app)
        .post('/api/sheets/transfer')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ sourceSheetNumber: S3, targetSheetNumber: S2, orderIds: [leg1] });
      expect(transfer.status).toBe(400);
    });

    it('positive control: ordinary OK orders can still be detached', async () => {
      const other = await fwId(WB.other); // OK, no supplyId/settlementId
      await setMembership(S2, [other]);
      const res = await request(app)
        .put(`/api/sheets/${await sheetId(S2)}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ orderIds: [] });
      expect(res.status).toBe(200);
    });
  });
});

if (!ISOLATED) {
  describe.skip('Financial workflow (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
