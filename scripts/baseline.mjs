#!/usr/bin/env node
/**
 * Express Logistics — Phase 0 Performance Baseline Script
 *
 * Creates a fresh temporary database `express_logistics_baseline` (never touches
 * `express_logistics`), applies Prisma migrations, seeds:
 *   - 4 companies
 *   - 6 couriers
 *   - 20,000 orders spread across 6 months (including SHEET-600 with 600
 *     eligible OK/CR orders ready to close)
 *
 * Measures wall-clock duration for:
 *   1. First-page order list  (GET /api/orders?page=1&limit=50)
 *   2. Day report             (POST /api/accounting/summary for 1 day)
 *   3. Closing a 600-order sheet (POST /api/settlements/close for SHEET-600)
 *
 * Usage:
 *   npm run build:server
 *   node scripts/baseline.mjs
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const serverRequire = createRequire(path.join(SERVER_DIR, 'package.json'));
const { Pool } = serverRequire('pg');

const BASELINE_DB = 'express_logistics_baseline';
const KEEP_DB = process.argv.includes('--keep-db');
const REUSE_DB = process.argv.includes('--reuse-db');
const TOTAL_ORDERS = 20_000;
const SHEET_600_COUNT = 600;
const CHUNK_SIZE = 1_000;

function readBaseDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(SERVER_DIR, '.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^DATABASE_URL\s*=\s*(.*)$/);
      if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
  }
  return 'postgresql://postgres:postgres@localhost:5432/express_logistics?schema=public';
}

function replaceDbName(urlStr, newDbName) {
  const u = new URL(urlStr);
  u.pathname = `/${newDbName}`;
  return u.toString();
}

function stripSchemaParam(urlStr) {
  const u = new URL(urlStr);
  u.searchParams.delete('schema');
  return u.toString();
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function fmtMs(ms) {
  return `${ms.toFixed(2)} ms`;
}

// Deterministic pseudo-random generator (Mulberry32) for reproducible baselines
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toCairoDateStr(d) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

async function recreateBaselineDb(adminUrl) {
  const pool = new Pool({ connectionString: stripSchemaParam(adminUrl) });
  try {
    await pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [BASELINE_DB]
    );
    await pool.query(`DROP DATABASE IF EXISTS "${BASELINE_DB}"`);
    await pool.query(`CREATE DATABASE "${BASELINE_DB}"`);
  } finally {
    await pool.end();
  }
}

async function dropBaselineDb(adminUrl) {
  const pool = new Pool({ connectionString: stripSchemaParam(adminUrl) });
  try {
    await pool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [BASELINE_DB]
    );
    await pool.query(`DROP DATABASE IF EXISTS "${BASELINE_DB}"`);
  } finally {
    await pool.end();
  }
}

async function getRowCounts(prisma) {
  const tables = await prisma.$queryRawUnsafe(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY tablename`
  );
  const counts = {};
  for (const row of tables) {
    const t = row.tablename;
    const res = await prisma.$queryRawUnsafe(`SELECT COUNT(*)::int AS cnt FROM "${t}"`);
    counts[t] = res[0].cnt;
  }
  return counts;
}

async function main() {
  const baseUrl = readBaseDatabaseUrl();
  const adminUrl = replaceDbName(baseUrl, 'postgres');
  const baselineUrl = replaceDbName(baseUrl, BASELINE_DB);

  console.log(`[baseline] ${REUSE_DB ? 'Reusing' : 'Recreating'} temporary database "${BASELINE_DB}"...`);
  if (!REUSE_DB) {
    await recreateBaselineDb(adminUrl);

    console.log('[baseline] Applying Prisma migrations (prisma migrate deploy)...');
    const migrateRes = spawnSync(
      process.platform === 'win32' ? 'npm.cmd' : 'npm',
      ['run', 'prisma:migrate:prod'],
      {
        cwd: SERVER_DIR,
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: baselineUrl },
        shell: process.platform === 'win32',
      }
    );
    if (migrateRes.status !== 0) {
      throw new Error(`prisma migrate deploy failed with exit code ${migrateRes.status}`);
    }
  }

  // Point server database singleton at the temporary baseline DB BEFORE importing server/dist
  process.env.DATABASE_URL = baselineUrl;
  process.env.NODE_ENV = 'test';
  process.env.JWT_SECRET = 'baseline-jwt-secret-key-at-least-32-chars';
  process.env.JWT_REFRESH_SECRET = 'baseline-refresh-secret-key-at-least-32-chars';

  const dbMod = await import(pathToFileURL(path.join(SERVER_DIR, 'dist', 'config', 'database.js')).href);
  const orderMod = await import(pathToFileURL(path.join(SERVER_DIR, 'dist', 'services', 'orderService.js')).href);
  const reportMod = await import(pathToFileURL(path.join(SERVER_DIR, 'dist', 'services', 'reportingService.js')).href);
  const settleMod = await import(pathToFileURL(path.join(SERVER_DIR, 'dist', 'services', 'settlementService.js')).href);

  const prisma = dbMod.prisma;
  const orderService = orderMod.orderService;
  const reportingService = reportMod.reportingService;
  const settlementService = settleMod.settlementService;

  try {
    const pgVersionRows = await prisma.$queryRawUnsafe('SELECT version() AS v');
    const pgVersion = pgVersionRows[0]?.v || 'unknown';

    const rng = mulberry32(20261221);
    const now = new Date();
    const targetDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0));
    let targetDay = toCairoDateStr(targetDate);
    let seedMs = 0;

    const companyDefs = [
      { id: 'bl-co-1', name: 'Alpha Express', code: 'ALP', phone: '01000000001', commission: 25 },
      { id: 'bl-co-2', name: 'Beta Logistics', code: 'BET', phone: '01000000002', commission: 30 },
      { id: 'bl-co-3', name: 'Gamma Shipping', code: 'GAM', phone: '01000000003', commission: 35 },
      { id: 'bl-co-4', name: 'Delta Courier', code: 'DEL', phone: '01000000004', commission: 40 },
    ];

    if (REUSE_DB) {
      const sampleOrder = await prisma.order.findFirst({
        where: { sheetNumber: 'SHEET-600' },
        select: { deliveredAt: true },
      });
      if (sampleOrder?.deliveredAt) {
        targetDay = toCairoDateStr(sampleOrder.deliveredAt);
      }
      console.log(`[baseline] Reusing seeded dataset (targetDay=${targetDay})`);
    } else {
      console.log('[baseline] Seeding 4 companies, 6 couriers, sheets, and 20,000 orders...');
      const seedStart = performance.now();
      const sixMonthsAgoMs = targetDate.getTime() - 180 * 24 * 60 * 60 * 1000;
      await prisma.company.createMany({ data: companyDefs });
      const courierDefs = [
      { id: 'bl-cr-1', name: 'Courier One', phone: '01100000001', zone: 'الإسماعيلية', commission: 15 },
      { id: 'bl-cr-2', name: 'Courier Two', phone: '01100000002', zone: 'بورسعيد', commission: 18 },
      { id: 'bl-cr-3', name: 'Courier Three', phone: '01100000003', zone: 'السويس', commission: 20 },
      { id: 'bl-cr-4', name: 'Courier Four', phone: '01100000004', zone: 'القاهرة', commission: 22 },
      { id: 'bl-cr-5', name: 'Courier Five', phone: '01100000005', zone: 'الشرقية', commission: 20 },
      { id: 'bl-cr-6', name: 'Courier Six', phone: '01100000006', zone: 'الدقهلية', commission: 25 },
    ];
    await prisma.courier.createMany({ data: courierDefs });

    const sheetDefs = [];
    const HIST_SHEETS = 40;
    for (let s = 1; s <= HIST_SHEETS; s++) {
      const cr = courierDefs[(s - 1) % courierDefs.length];
      const d = new Date(sixMonthsAgoMs + Math.floor((s / HIST_SHEETS) * 179) * 86_400_000);
      sheetDefs.push({
        id: `bl-sh-${s}`,
        sheetNumber: `HIST-${String(s).padStart(3, '0')}`,
        courierId: cr.id,
        courierName: cr.name,
        date: d,
        zone: cr.zone,
        orderIdsJson: '[]',
      });
    }
    sheetDefs.push({
      id: 'bl-sh-600',
      sheetNumber: 'SHEET-600',
      courierId: courierDefs[0].id,
      courierName: courierDefs[0].name,
      date: targetDate,
      zone: courierDefs[0].zone,
      orderIdsJson: '[]',
    });
    await prisma.sheet.createMany({ data: sheetDefs });

    // Generate 600 eligible OK/CR orders for SHEET-600 + 19,400 historical orders
    const statuses = [
      { status: 'OK', subStatus: 'FULL', weight: 45 },
      { status: 'OK', subStatus: 'PARTIAL', weight: 8 },
      { status: 'OK', subStatus: 'SHIPPING_ONLY', weight: 5 },
      { status: 'OK', subStatus: 'EXCHANGE', weight: 4 },
      { status: 'CR', subStatus: null, weight: 8 },
      { status: 'CANCELLED', subStatus: null, weight: 8 },
      { status: 'OD', subStatus: null, weight: 10 },
      { status: 'BL', subStatus: null, weight: 5 },
      { status: 'POSTPONED', subStatus: null, weight: 4 },
      { status: 'FOLLOW', subStatus: null, weight: 3 },
    ];
    const totalWeight = statuses.reduce((s, x) => s + x.weight, 0);
    const pickStatus = () => {
      let r = rng() * totalWeight;
      for (const s of statuses) {
        r -= s.weight;
        if (r <= 0) return s;
      }
      return statuses[0];
    };

    const sheet600Ids = [];
    const orders = [];
    for (let i = 1; i <= TOTAL_ORDERS; i++) {
      const isTargetSheet = i <= SHEET_600_COUNT;
      const co = companyDefs[i % companyDefs.length];
      const cr = isTargetSheet ? courierDefs[0] : courierDefs[i % courierDefs.length];
      const cod = Math.round((150 + rng() * 1850) / 10) * 10;

      let status;
      let subStatus;
      let collectedAmount = null;
      let deliveredAt = null;
      let deliveredByCourierId = null;
      let deliveredByCourierName = null;
      let shippingDate;
      let sheetNumber;
      let holdReason = null;

      if (isTargetSheet) {
        const mod = i % 10;
        if (mod === 0) {
          status = 'CR';
          subStatus = null;
          collectedAmount = 0;
        } else if (mod === 1) {
          status = 'OK';
          subStatus = 'PARTIAL';
          collectedAmount = Math.round(cod * 0.6);
        } else if (mod === 2) {
          status = 'OK';
          subStatus = 'SHIPPING_ONLY';
          collectedAmount = co.commission;
        } else if (mod === 3) {
          status = 'OK';
          subStatus = 'EXCHANGE';
          collectedAmount = Math.round(cod * 0.25);
        } else {
          status = 'OK';
          subStatus = 'FULL';
          collectedAmount = cod;
        }
        // Spread delivery times across the target day
        shippingDate = new Date(targetDate.getTime() - 86_400_000);
        deliveredAt = new Date(
          Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8 + (i % 10), i % 60, 0)
        );
        deliveredByCourierId = cr.id;
        deliveredByCourierName = cr.name;
        sheetNumber = 'SHEET-600';
      } else {
        const picked = pickStatus();
        status = picked.status;
        subStatus = picked.subStatus;
        const offsetDays = Math.floor(rng() * 180);
        shippingDate = new Date(sixMonthsAgoMs + offsetDays * 86_400_000 + Math.floor(rng() * 36_000_000));
        sheetNumber = status === 'BL' ? null : sheetDefs[i % HIST_SHEETS].sheetNumber;
        if (status === 'OK') {
          if (subStatus === 'FULL') collectedAmount = cod;
          else if (subStatus === 'PARTIAL') collectedAmount = Math.round(cod * 0.5);
          else if (subStatus === 'SHIPPING_ONLY') collectedAmount = co.commission;
          else collectedAmount = Math.round(cod * 0.2);
          deliveredAt = new Date(shippingDate.getTime() + 86_400_000);
          deliveredByCourierId = cr.id;
          deliveredByCourierName = cr.name;
        } else if (status === 'CR') {
          collectedAmount = 0;
          deliveredAt = new Date(shippingDate.getTime() + 86_400_000);
          deliveredByCourierId = cr.id;
          deliveredByCourierName = cr.name;
        } else if (status === 'CANCELLED') {
          holdReason = 'إلغاء بناءً على طلب العميل';
        }
      }

      const id = `bl-ord-${String(i).padStart(6, '0')}`;
      if (isTargetSheet) sheet600Ids.push(id);
      orders.push({
        id,
        waybill: `BL-${String(i).padStart(6, '0')}`,
        companyId: co.id,
        companyName: co.name,
        companyCommission: co.commission,
        customerName: `Customer ${i}`,
        phone: `012${String(10000000 + i).slice(-8)}`,
        address: `Street ${(i % 200) + 1}, District ${(i % 20) + 1}`,
        zone: cr.zone,
        senderName: co.name,
        packageType: 'Parcel',
        allowOpen: true,
        codAmount: cod,
        collectedAmount,
        status,
        subStatus,
        sheetNumber,
        courierId: status === 'BL' ? null : cr.id,
        courierName: status === 'BL' ? null : cr.name,
        courierCommission: cr.commission,
        deliveredByCourierId,
        deliveredByCourierName,
        shippingDate,
        addedAt: shippingDate,
        deliveredAt,
        holdReason,
      });
    }

      for (let i = 0; i < orders.length; i += CHUNK_SIZE) {
        await prisma.order.createMany({ data: orders.slice(i, i + CHUNK_SIZE) });
      }
      await prisma.sheet.update({
        where: { sheetNumber: 'SHEET-600' },
        data: { orderIdsJson: JSON.stringify(sheet600Ids) },
      });

      seedMs = performance.now() - seedStart;
      console.log(`[baseline] Seed completed in ${fmtMs(seedMs)}`);
    }

    const countsBefore = await getRowCounts(prisma);

    // 1. First-page order list (50 rows sorted by shippingDate desc)
    const listRuns = [];
    let listMeta = null;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      const res = await orderService.findMany({}, { page: 1, limit: 50, sortBy: 'shippingDate', sortOrder: 'desc' });
      const dt = performance.now() - t0;
      listRuns.push(dt);
      listMeta = { total: res.total, returned: res.data.length, totalPages: res.totalPages };
    }

    // 2. Day report (accountingSummary for targetDay)
    const reportRuns = [];
    let reportMeta = null;
    for (let r = 0; r < 5; r++) {
      const t0 = performance.now();
      const res = await reportingService.accountingSummary({ from: targetDay, to: targetDay });
      const dt = performance.now() - t0;
      reportRuns.push(dt);
      reportMeta = {
        ordersCount: res.totals.ordersCount,
        companies: res.companies.length,
        collectedTotal: res.totals.collectedTotal,
        companyDue: res.totals.companyDue,
        officeNet: res.totals.officeNet,
      };
    }

    // 3. Closing a 600-order sheet (SHEET-600 — settlementService.close closes one company per call)
    const closeT0 = performance.now();
    const perCompany = [];
    let totalRecordsCreated = 0;
    let totalSettledIds = 0;
    let totalErrors = 0;
    for (const co of companyDefs) {
      const ct0 = performance.now();
      const closeRes = await settlementService.close(
        { sheetNumbers: ['SHEET-600'], companyId: co.id, companyName: co.name },
        'baseline-admin'
      );
      const cMs = performance.now() - ct0;
      totalRecordsCreated += closeRes.records.length;
      totalSettledIds += closeRes.settledOrderIds.length;
      totalErrors += closeRes.errors.length;
      perCompany.push({
        company: co.name,
        durationMs: Number(cMs.toFixed(2)),
        ordersSettled: closeRes.settledOrderIds.length,
        recordsCreated: closeRes.records.length,
      });
    }
    const closeMs = performance.now() - closeT0;

    const countsAfter = await getRowCounts(prisma);

    const cpus = os.cpus();
    const report = {
      timestamp: new Date().toISOString(),
      targetDay,
      seedMs: Number(seedMs.toFixed(2)),
      machine: {
        platform: `${os.platform()} ${os.release()}`,
        arch: os.arch(),
        cpuModel: cpus[0]?.model || 'unknown',
        cpuCores: cpus.length,
        totalMemoryGB: Number((os.totalmem() / 1024 ** 3).toFixed(2)),
        nodeVersion: process.version,
        postgresVersion: pgVersion,
      },
      measurements: {
        orderListPage1: {
          coldMs: Number(listRuns[0].toFixed(2)),
          warmMedianMs: Number(median(listRuns.slice(1)).toFixed(2)),
          allRunsMs: listRuns.map(x => Number(x.toFixed(2))),
          meta: listMeta,
        },
        dayReport: {
          coldMs: Number(reportRuns[0].toFixed(2)),
          warmMedianMs: Number(median(reportRuns.slice(1)).toFixed(2)),
          allRunsMs: reportRuns.map(x => Number(x.toFixed(2))),
          meta: reportMeta,
        },
        closeSheet600: {
          durationMs: Number(closeMs.toFixed(2)),
          recordsCreated: totalRecordsCreated,
          settledOrderIdsCount: totalSettledIds,
          errorsCount: totalErrors,
          perCompany,
        },
      },
      rowCountsBeforeClose: countsBefore,
      rowCountsAfterClose: countsAfter,
    };

    console.log('\n=== BASELINE RESULTS (JSON) ===');
    console.log(JSON.stringify(report, null, 2));
  } finally {
    await dbMod.disconnectDatabase();
    if (globalThis.pgPool) {
      await globalThis.pgPool.end();
    }
    if (!KEEP_DB) {
      console.log(`[baseline] Dropping temporary database "${BASELINE_DB}"...`);
      await dropBaselineDb(adminUrl);
    }
  }
}

main().catch(err => {
  console.error('[baseline] ERROR:', err);
  process.exit(1);
});
