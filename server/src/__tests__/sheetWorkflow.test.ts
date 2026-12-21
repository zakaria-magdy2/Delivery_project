import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Sheet assignment workflow — OD assigned elsewhere is rejected, missing
 * transfer target is rejected, CANCELLED redistributes via Add Sheet with
 * history, and membership never goes stale/duplicated across sheets.
 * Self-skips unless isolated test database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'SH-';
const CO = `${P}Co`;
const K1 = `${P}K1`;
const K2 = `${P}K2`;

let adminToken: string;
let k1Id = '';
let k2Id = '';

const WB = {
  odK1: `${P}ODK1`,
  bl: `${P}BL`,
  canc: `${P}CANC`,
  cancSettled: `${P}CANCSET`,
  cr: `${P}CR`,
  move: `${P}MOVE`,
};

async function cleanSH(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.sheet.deleteMany({ where: { sheetNumber: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'shadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'shadmin' } }).catch(() => {});
}

async function mkOrder(waybill: string, status: 'BL' | 'OD' | 'CANCELLED' | 'CR', courierId?: string | null, courierName?: string | null, extra: Record<string, unknown> = {}) {
  return prisma.order.create({
    data: {
      waybill, companyName: CO, customerName: 'C', phone: '01', address: 'A', zone: 'Z',
      senderName: 'S', packageType: 'P', codAmount: 100, status,
      courierId: courierId || null,
      courierName: courierName || null,
      ...extra,
      shippingDate: new Date(),
    } as never,
  });
}

async function sheetMembers(sn: string): Promise<string[]> {
  const s = await prisma.sheet.findUniqueOrThrow({ where: { sheetNumber: sn } });
  return JSON.parse(s.orderIdsJson || '[]') as string[];
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Sheet workflow (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanSH();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'shadmin', passwordHash: await bcrypt.hash('shadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    await prisma.company.create({ data: { name: CO, commission: 10 } });
    k1Id = (await prisma.courier.create({ data: { name: K1, phone: '01000000041', zone: 'Z', commission: 20 } })).id;
    k2Id = (await prisma.courier.create({ data: { name: K2, phone: '01000000042', zone: 'Z', commission: 20 } })).id;
    await prisma.sheet.create({ data: { sheetNumber: `${P}S1`, courierId: k1Id, courierName: K1, date: new Date(), zone: 'Z' } });
    await prisma.sheet.create({ data: { sheetNumber: `${P}S2`, courierId: k1Id, courierName: K1, date: new Date(), zone: 'Z' } });
    await prisma.sheet.create({ data: { sheetNumber: `${P}S3`, courierId: k2Id, courierName: K2, date: new Date(), zone: 'Z' } });
    await mkOrder(WB.odK1, 'OD', k1Id, K1);
    await mkOrder(WB.bl, 'BL');
    await mkOrder(WB.canc, 'CANCELLED', k1Id, K1);
    await mkOrder(WB.cancSettled, 'CANCELLED', k1Id, K1, { settlementId: 'legacy-st' });
    await mkOrder(WB.cr, 'CR', k1Id, K1);
    const mv = await mkOrder(WB.move, 'OD', k1Id, K1);
    await prisma.sheet.update({ where: { sheetNumber: `${P}S1` }, data: { orderIdsJson: JSON.stringify([mv.id]) } });
  }, 60000);

  afterAll(async () => {
    await cleanSH();
    await prisma.$disconnect();
  });

  it('OD order assigned to K1 cannot be added to a K2 sheet (names the courier)', async () => {
    const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.odK1 } });
    const res = await request(app).post('/api/sheets').set('Authorization', `Bearer ${adminToken}`).send({
      sheetNumber: `${P}SN`, courierId: k2Id, courierName: K2, date: new Date().toISOString(), zone: 'Z', orderIds: [o.id],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(K1);
    expect(res.body.error).toContain('النقل بين الشيتات');
  });

  it('same-courier reassignment moves membership (no stale or duplicate members)', async () => {
    const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.move } });
    const res = await request(app).post('/api/sheets').set('Authorization', `Bearer ${adminToken}`).send({
      sheetNumber: `${P}SN2`, courierId: k1Id, courierName: K1, date: new Date().toISOString(), zone: 'Z', orderIds: [o.id],
    });
    expect(res.status).toBe(201);
    expect(await sheetMembers(`${P}S1`)).not.toContain(o.id);
    expect(await sheetMembers(`${P}SN2`)).toContain(o.id);
    const updated = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.move } });
    expect(updated.sheetNumber).toBe(`${P}SN2`);
  });

  it('transfer to a missing target sheet is rejected (never auto-created)', async () => {
    const o = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.bl } });
    await prisma.sheet.update({ where: { sheetNumber: `${P}S1` }, data: { orderIdsJson: JSON.stringify([o.id]) } });
    const res = await request(app).post('/api/sheets/transfer').set('Authorization', `Bearer ${adminToken}`).send({
      sourceSheetNumber: `${P}S1`, targetSheetNumber: `${P}GHOST`, orderIds: [o.id],
    });
    expect(res.status).toBe(400);
    expect(res.body.error).toContain('غير موجود');
    expect(await prisma.sheet.findUnique({ where: { sheetNumber: `${P}GHOST` } })).toBeNull();
  });

  it('CANCELLED redistributes via Add Sheet with history; settled CANCELLED and CR stay blocked', async () => {
    const c = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.canc } });
    const ok = await request(app).post('/api/sheets').set('Authorization', `Bearer ${adminToken}`).send({
      sheetNumber: `${P}SN3`, courierId: k2Id, courierName: K2, date: new Date().toISOString(), zone: 'Z', orderIds: [c.id],
    });
    expect(ok.status).toBe(201);
    const moved = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.canc } });
    expect(moved.status).toBe('OD');
    expect(moved.previousStatus).toBe('CANCELLED');
    expect(moved.courierName).toBe(K2);
    const titles = (await prisma.timelineEvent.findMany({ where: { orderId: moved.id }, select: { title: true } })).map(t => t.title);
    expect(titles.some(t => t.includes('إعادة التوزيع بعد الإلغاء'))).toBe(true);

    const cs = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.cancSettled } });
    const blockedSettled = await request(app).post('/api/sheets').set('Authorization', `Bearer ${adminToken}`).send({
      sheetNumber: `${P}SN4`, courierId: k2Id, courierName: K2, date: new Date().toISOString(), zone: 'Z', orderIds: [cs.id],
    });
    expect(blockedSettled.status).toBe(400);

    const cr = await prisma.order.findUniqueOrThrow({ where: { waybill: WB.cr } });
    const blockedCr = await request(app).post('/api/sheets').set('Authorization', `Bearer ${adminToken}`).send({
      sheetNumber: `${P}SN5`, courierId: k1Id, courierName: K1, date: new Date().toISOString(), zone: 'Z', orderIds: [cr.id],
    });
    expect(blockedCr.status).toBe(400);
  });
});

if (!ISOLATED) {
  describe.skip('Sheet workflow (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
