import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../app';
import { prisma } from '../config/database';
import { config } from '../config';

/**
 * Spreadsheet import idempotency — same sheet twice creates no duplicates,
 * delivered/CR/settled rows are never regressed, near-identifiers preserved.
 * Self-skips unless isolated test database.
 */
const DB_URL = process.env.DATABASE_URL || '';
const ISOLATED = DB_URL.includes('express_logistics_test');

const P = 'IM-';
const CO = `${P}Co`;

let adminToken: string;
let companyId = '';
let courierId = '';

const row = (waybill: string, extra: Record<string, unknown> = {}) => ({
  waybill,
  companyId,
  companyName: CO,
  customerName: 'عميل',
  phone: '01000000000',
  address: 'عنوان',
  zone: 'Z',
  senderName: 'راسل',
  packageType: 'طرد',
  codAmount: 100,
  status: 'BL',
  shippingDate: new Date().toISOString(),
  ...extra,
});

async function cleanIM(): Promise<void> {
  await prisma.timelineEvent.deleteMany({ where: { order: { waybill: { startsWith: P } } } }).catch(() => {});
  await prisma.order.deleteMany({ where: { waybill: { startsWith: P } } }).catch(() => {});
  await prisma.company.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.courier.deleteMany({ where: { name: { startsWith: P } } }).catch(() => {});
  await prisma.auditLog.deleteMany({ where: { userName: 'imadmin' } }).catch(() => {});
  await prisma.user.deleteMany({ where: { name: 'imadmin' } }).catch(() => {});
}

async function bulk(rows: Record<string, unknown>[]) {
  return request(app).post('/api/orders/bulk').set('Authorization', `Bearer ${adminToken}`).send({ orders: rows });
}

async function countWaybill(wb: string): Promise<number> {
  return prisma.order.count({ where: { waybill: wb } });
}

const runIfIsolated = ISOLATED ? describe : describe.skip;

runIfIsolated('Import idempotency (isolated DB)', () => {
  beforeAll(async () => {
    await prisma.$connect();
    await cleanIM();
    const bcrypt = await import('bcryptjs');
    const admin = await prisma.user.create({
      data: { name: 'imadmin', passwordHash: await bcrypt.hash('imadmin123', 10), role: 'admin' },
    });
    adminToken = jwt.sign(
      { id: admin.id, name: admin.name, role: 'admin', tokenVersion: 0 },
      config.jwtSecret,
      { expiresIn: '1h', algorithm: 'HS256' }
    );
    companyId = (await prisma.company.create({ data: { name: CO, commission: 10 } })).id;
    courierId = (await prisma.courier.create({ data: { name: `${P}Cour`, phone: '01000000031', zone: 'Z', commission: 20 } })).id;
  }, 60000);

  afterAll(async () => {
    await cleanIM();
    await prisma.$disconnect();
  });

  it('importing the same sheet twice creates zero duplicates', async () => {
    const sheet = [row(`${P}A1`), row(`${P}A2`), row(`${P}A3`)];
    const first = await bulk(sheet);
    expect(first.status).toBe(200);
    expect(first.body.created).toBe(3);
    const second = await bulk(sheet);
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(0);
    expect(second.body.updated).toBe(3);
    expect(await prisma.order.count({ where: { waybill: { startsWith: `${P}A` } } })).toBe(3);
  });

  it('partial overlap imports only the new rows', async () => {
    const res = await bulk([row(`${P}A1`), row(`${P}A2`), row(`${P}B1`)]);
    expect(res.body.created).toBe(1);
    expect(res.body.updated).toBe(2);
    expect(await countWaybill(`${P}B1`)).toBe(1);
  });

  it('case/whitespace variants match the same order (no duplicates)', async () => {
    const res = await bulk([{ ...row(`${P}A1`), waybill: `  ${P.toLowerCase()}a1  `, customerName: 'اسم محدث' }]);
    expect(res.body.created).toBe(0);
    expect(await countWaybill(`${P}A1`)).toBe(1);
    const kept = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}A1` } });
    expect(kept.customerName).toBe('اسم محدث');
    expect(kept.waybill).toBe(`${P}A1`);
  });

  it('legitimately similar identifiers stay separate orders', async () => {
    const res = await bulk([row(`${P}A10`), row(`${P}A1-X`)]);
    expect(res.body.created).toBe(2);
    expect(await countWaybill(`${P}A10`)).toBe(1);
    expect(await countWaybill(`${P}A1-X`)).toBe(1);
  });

  it('re-import never regresses delivered, CR, or settled rows', async () => {
    const id1 = (await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}A2` } })).id;
    const ok = await request(app).put(`/api/orders/${id1}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'OK', subStatus: 'FULL', collectedAmount: 100, courierId });
    expect(ok.status).toBe(200);
    const id2 = (await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}A3` } })).id;
    const cr = await request(app).put(`/api/orders/${id2}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'CR', courierId });
    expect(cr.status).toBe(200);
    const re = await bulk([row(`${P}A2`), row(`${P}A3`)]);
    expect(re.body.created).toBe(0);
    const o2 = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}A2` } });
    expect(o2.status).toBe('OK');
    expect(o2.collectedAmount).toBe(100);
    expect(o2.deliveredAt).not.toBeNull();
    const o3 = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}A3` } });
    expect(o3.status).toBe('CR');
  });

  it('settled orders are skipped with a reason, not touched', async () => {
    await prisma.order.update({ where: { waybill: `${P}B1` }, data: { status: 'COLLECTED', settlementId: 'legacy-st' } });
    const res = await bulk([row(`${P}B1`)]);
    expect(res.body.created).toBe(0);
    expect(res.body.skipped).toBe(1);
    expect(res.body.errors.join(' ')).toContain('متقفل');
    const kept = await prisma.order.findUniqueOrThrow({ where: { waybill: `${P}B1` } });
    expect(kept.status).toBe('COLLECTED');
  });

  it('concurrent imports of the same sheet create no duplicates', async () => {
    const sheet = [row(`${P}C1`), row(`${P}C2`)];
    const [a, b] = await Promise.allSettled([bulk(sheet), bulk(sheet)]);
    expect(a.status).toBe('fulfilled');
    expect(b.status).toBe('fulfilled');
    expect(await prisma.order.count({ where: { waybill: { startsWith: `${P}C` } } })).toBe(2);
    expect(await countWaybill(`${P}C1`)).toBe(1);
    expect(await countWaybill(`${P}C2`)).toBe(1);
  });

  it('rows without waybill are reported, valid rows still import', async () => {
    const res = await bulk([{ ...row(`${P}D1`), waybill: '' }, row(`${P}D2`)]);
    expect(res.status).toBe(200);
    expect(res.body.created).toBe(1);
    expect(res.body.errors.length).toBeGreaterThan(0);
    expect(await countWaybill(`${P}D2`)).toBe(1);
  });
});

if (!ISOLATED) {
  describe.skip('Import idempotency (skipped: not an isolated test database)', () => {
    it('placeholder', () => {
      expect(true).toBe(true);
    });
  });
}
