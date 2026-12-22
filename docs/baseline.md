# Performance Baseline — Phase 0

Recorded by running `node scripts/baseline.mjs` against a fresh temporary database `express_logistics_baseline` (all 16 Prisma migrations applied, then dropped after measurement).

> Note: The dataset was seeded once in the first run (`express_logistics_baseline` was retained when the host slept mid-seed) and measured in the clean follow-up run (`node scripts/baseline.mjs --reuse-db`), producing exact timings across all 20,000 rows without affecting `express_logistics`.

---

## Machine Specifications

| Spec | Value |
|---|---|
| OS | `win32 10.0.19045` (`x64`) |
| CPU | `AMD PRO A12-9800B R7, 12 COMPUTE CORES 4C+8G` (`4` logical cores) |
| RAM | `14.93 GB` |
| Node.js | `v24.21.0` |
| PostgreSQL | `PostgreSQL 16.15 on x86_64-pc-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit` (Docker `29.8.1`) |
| Recorded At | `2026-12-22T01:13:00.114Z` |

---

## Dataset Shape

- **4 companies** (`Alpha Express`, `Beta Logistics`, `Gamma Shipping`, `Delta Courier` — commissions `25`, `30`, `35`, `40`)
- **6 couriers** (zones across Egypt, commissions `15–25`)
- **41 sheets** (`HIST-001..HIST-040` across 6 months + `SHEET-600` on `2026-12-22`)
- **20,000 orders** spread across 6 months (`180` days), deterministic PRNG (`mulberry32(20261221)`)
  - `SHEET-600`: **600** eligible `OK`/`CR` orders (`150` per company, `deliveredAt` on `2026-12-22`)
  - `19,400` historical orders with realistic status distribution (`OK/FULL`, `OK/PARTIAL`, `OK/SHIPPING_ONLY`, `OK/EXCHANGE`, `CR`, `CANCELLED`, `OD`, `BL`, `POSTPONED`, `FOLLOW`)

---

## Timing Measurements

| Operation | Service Call | Cold (ms) | Warm Median (ms) | All Runs (ms) | Details |
|---|---|---:|---:|---|---|
| **First-page order list** | `orderService.findMany({}, { page: 1, limit: 50, sortBy: 'shippingDate', sortOrder: 'desc' })` | **317.91** | **50.51** | `317.91, 140.74, 40.14, 35.85, 60.88` | `total=20,000`, `returned=50`, `totalPages=400` |
| **Day report** | `reportingService.accountingSummary({ from: '2026-12-22', to: '2026-12-22' })` | **408.62** | **260.07** | `408.62, 269.12, 228.14, 251.02, 353.92` | `ordersCount=666`, `companies=4`, `collectedTotal=516,210`, `companyDue=494,535`, `officeNet=11,346` |
| **Close 600-order sheet** | `settlementService.close({ sheetNumbers: ['SHEET-600'], companyId, companyName })` × 4 companies | **2,316.81** (total) | — | See breakdown below | `recordsCreated=4`, `settledOrderIdsCount=600`, `errorsCount=0` |

### `SHEET-600` Close Breakdown (per company)

| Company | Orders Settled | Records Created | Duration (ms) |
|---|---:|---:|---:|
| Alpha Express | 150 | 1 | 724.09 |
| Beta Logistics | 150 | 1 | 679.66 |
| Gamma Shipping | 150 | 1 | 423.23 |
| Delta Courier | 150 | 1 | 489.59 |
| **Total** | **600** | **4** | **2,316.81** |

*(Note: `settlementService.close` requires a single company per call, so closing a multi-company sheet of 600 orders invokes `close()` once per company — 4 sequential transactions total.)*

---

## Row Counts (Before vs After Closing `SHEET-600`)

| Table | Before Close | After Close |
|---|---:|---:|
| `archive_orders` | 0 | 0 |
| `audit_logs` | 0 | 0 |
| `companies` | 4 | 4 |
| `company_closures` | 0 | 0 |
| `company_commission_history` | 0 | 0 |
| `company_supplies` | 0 | 0 |
| `couriers` | 6 | 6 |
| `exchange_returns` | 0 | 0 |
| `orders` | 20,000 | 20,000 |
| `return_transactions` | 0 | 0 |
| `settings` | 0 | 0 |
| `settlements` | 0 | **4** |
| `sheets` | 41 | 41 |
| `supply_payments` | 0 | 0 |
| `sync_logs` | 0 | 0 |
| `timeline_events` | 0 | **600** |
| `users` | 0 | 0 |

---

## Reproduce

```powershell
npm run build:server
node scripts/baseline.mjs
```

Temporary database `express_logistics_baseline` is automatically dropped at the end of each run.
