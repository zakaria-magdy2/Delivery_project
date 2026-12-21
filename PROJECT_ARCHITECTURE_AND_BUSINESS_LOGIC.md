# Project Architecture & Business Logic — Audit Report

> SUPERSEDED for business rules: the authoritative, owner-confirmed rules now live in
> `docs/business-rules.md` (v1.0). This file is kept as a frozen historical audit snapshot.
> Audit-only document. No code was modified to produce it.
> Covers: tech stack, data model, order lifecycle, financial logic, settlement logic,
> reverse/R-order logic, returns, APIs, integrity risks, UI/data flow, integration points,
> unconfirmed rules, and file references.

---

## 1. Tech Stack

| Layer | Technology |
|---|---|
| Language | TypeScript (5.9.3 in both projects, strict mode) |
| Frontend framework | React 19 + Vite 8 + Tailwind CSS 4 |
| Desktop wrapper | Electron 44 (main: `electron/main.cjs`, preload: `electron/preload.cjs`) |
| Backend/API | Express 5 (Node 24), REST JSON at `/api/*` |
| Database | PostgreSQL 16 (`express_logistics` DB, `docker-compose.yml`) |
| ORM / DB client | Prisma 6 (`@prisma/client` 6.19.3, schema: `server/prisma/schema.prisma`, 6 migrations) |
| Authentication | JWT access (7d) + refresh (30d) with rotation + reuse detection (`jti` pinned in `settings` table) + `tokenVersion` revocation; bcryptjs 3 password hashing (12 rounds) |
| Validation | zod 4 schemas (`server/src/middleware/validation.ts`) + centralized error mapper (`errorHandler.ts`) |
| Excel import/export | exceljs 4.4.0 (replaced `xlsx` for security reasons) |
| Package manager | npm — **two independent projects** (root `package.json` + `server/package.json`, no workspaces) |
| Tests | vitest 5 on both sides: 23 frontend tests (`src/services/__tests__/dataRepository.test.ts`) + 58 backend API tests (`server/src/__tests__/api.test.ts`) |

---

## 2. Project Structure

```text
D:\Delivery_project
├── src/                          # React frontend (Vite SPA, served in Electron window)
│   ├── App.tsx                   # Tab router (13 tabs incl. zones + sheet-settlement), auth gate
│   ├── pages/                    # One folder per screen (Dashboard, Pickup, Sheets, SheetDetails,
│   │                             #   SheetSettlement, StatusUpdate, UnupdatedSheets, CourierReturn,
│   │                             #   Couriers, Companies, Zones, Returns, Archive, Search, Export,
│   │                             #   OrderDetails, Login)
│   ├── components/common/        # Shared table (UnifiedOrderTable), sheet panel (SheetDetailPanel),
│   │                             #   column mapper, error boundary
│   ├── components/layout/        # Sidebar (tab nav + counts) + Header (titles + mode badge)
│   ├── hooks/useLogisticsData.ts # ~900-line central state + all server/local mutations
│   ├── services/                 # apiClient (JWT + auto-refresh), serverOrders/serverData/serverAuth,
│   │                             #   serverSettlements (API), settlementCalc (local-mode math),
│   │                             #   dataRepository (localStorage), excelService, printService, etc.
│   ├── contexts/AuthContext.tsx  # Login session (server mode only)
│   ├── utils/                    # dateUtils (toDateOnly/formatDisplayDateTime), orderStatus
│   │                             #   (single source for status letters/colors), constants, logger
│   ├── types/index.ts            # Shared domain types (OrderItem, CompanyItem, ...)
│   └── config/dataMode.ts        # 'local' (localStorage/Electron) vs 'server' (REST) switch
├── server/src/                   # Express API
│   ├── index.ts                  # Boot: DB connect → ensureDefaultUsers → listen :3001
│   ├── app.ts                    # helmet/cors/rate-limits → routes → 404 → error handler
│   ├── routes/index.ts            # All route definitions + role guards
│   ├── controllers/              # auth/order/company/courier/sheet/settlementController
│   ├── services/                 # auth/order/company/courier/sheet/settlement/auditService
│   ├── middleware/               # auth (JWT+role), validation (zod), errorHandler, rate limits
│   ├── config/                   # env config (fail-closed secrets), prisma client, winston logger
│   └── __tests__/api.test.ts     # 58 supertest API tests (incl. 3 settlement tests)
├── server/prisma/                # schema.prisma + migrations + seed.ts (admin/manager/user)
└── electron/                     # Desktop shell: spawns backend, health-waits, dialogs, printing
```

Frontend↔backend contract: `VITE_DATA_MODE=server` + `VITE_API_BASE_URL=http://localhost:3001/api`.
`DATA_MODE=local` bypasses auth/API entirely (browser localStorage per device).

---

## 3. Database / Data Model

### User (`users`)
| Field | Type | Notes |
|---|---|---|
| id | String cuid (PK) | |
| name | String unique | login key (`admin`, `manager`, `user` seeded) |
| email | String? unique | optional |
| passwordHash | String | bcryptjs, 12 rounds |
| role | enum `user/admin/manager` | default `user` |
| isActive | Boolean | default true; login rejects inactive |
| tokenVersion | Int | default 0; bumped on password change / refresh-token reuse → kills sessions |
| relations | orders, timelineEvents, sheets, auditLogs | |

### Company (`companies`) — commission is a FIXED amount per order
| Field | Type | Notes |
|---|---|---|
| id | String cuid (PK) | |
| name | String unique | settlement groups by `companyId`, falls back to name |
| code | String? unique | merchant/branch code |
| phone | String? | |
| commission | Float? default 0 | **fixed EGP per eligible order (NOT a percent — no percent field exists)** |
| notes | String? | |

### Courier / Representative (`couriers`)
| Field | Type | Notes |
|---|---|---|
| id / name / phone / zone | String | phone+zone required at API level |
| commission | Float default 20 | **fixed EGP per order** |
| isActive | Boolean | default true |

A courier is NOT bound to one company — payout is always computed from their actual orders.

### Order (`orders`) — the financial source of truth
| Field | Type | Notes |
|---|---|---|
| id | String cuid (PK) | server-generated; frontend temp ids (`ord-…`) are stripped before POST |
| waybill | String unique | business key; controller also 409-checks before create; bulk path upserts by it |
| companyId → Company? / companyName | String? / String | **order→company link (settlement unit)**; denormalized name kept |
| companyCommission | Float? | per-order override of company rate |
| courierId → Courier? / courierName / courierCommission | mixed | per-order courier + optional payout override |
| codAmount / collectedAmount | Float / Float? | order value vs actually collected |
| status / subStatus | enums (see §4) | |
| sheetNumber → Sheet.sheetNumber? | String? | **order→sheet link** (by number, not id) |
| shippingDate / deliveredAt / postponedUntil / holdReason | DateTime/String? | operational dates |
| reverseWaybill / partialDetails / previousStatus | String? | R-order mechanics (§7) |
| returnedAt / returnedBy / returnedDate / returnedToCompany(frontend) | mixed | physical-return trail |
| settledAt / settledBy | frontend-only | **NOT columns on server** (server stores closure in Settlement.closedAt) |
| settlementId | String? + index | set ONLY by settlement close; blocks double settlement |
| timeline → TimelineEvent[] | relation | full history; creation + distribution + every status update log here |
| userId → User? | String? | creator |

Indexes include `(companyId,status)`, `(status,shippingDate)`, `waybill`, `settlementId`.

### Sheet (`sheets`) — an order collection, NOT a financial unit
| Field | Type | Notes |
|---|---|---|
| id / sheetNumber unique | String | number is the business key used everywhere in UI |
| courierId → Courier / courierName / date / zone | mixed | |
| orderIdsJson | String default `'[]'` | mirror of membership (source of truth for membership = `Order.sheetNumber`; transfer endpoint syncs both) |
| companyId → Company? | String? | optional single-company link — **must NOT be treated as the settlement unit** (orders carry their own `companyId`) |
| createdBy → User? | String? | |
| **No status field** | — | open/closed is derived, never stored |

### TimelineEvent (`timeline_events`)
`id, orderId (FK cascade), title, time, userId?, userName?, notes?`, indexed by order/time.
Written on: order create, bulk-import create, sheet assign/transfer, every status update (single + bulk), settlement close.

### Settlement (`settlements`) — NEW, one record per (sheet + company)
| Field | Notes |
|---|---|
| id (cuid) | display as short id |
| sheetNumber + companyId? + companyName | scope; `@@unique([sheetNumber, companyId])` + service-level duplicate check (covers null ids) |
| orderIdsJson / ordersCount | exactly what was closed |
| collectedTotal / companyCommissionTotal / courierPayoutsTotal / companyDue / officeNet | **immutable snapshot** at close time |
| couriersJson | per-courier `{courierId, courierName, orderIds, count, payout}` |
| status default `'Closed'`, closedBy?, closedAt | no reopen/void API exists |
| No FK to orders | orders point back via `settlementId` |

### Other tables
| Table | Status |
|---|---|
| `archive_orders` | **Write-dead**: zero backend references. App "archive" = frontend localStorage list + `COLLECTED` status, NOT this table. |
| `sync_logs` | **Write-dead** since `syncService.ts` was deleted. |
| `settings` (key/value) | Live: stores refresh-token `jti` pins (`refresh_jti:<userId>`). |
| `audit_logs` | Live: login/register/settle/delete events via `auditFromReq`. |

---

## 4. Order Lifecycle

```text
Pickup import (bulk upsert, creation timeline event) → BL
  → Sheet assign (OD + "ضرب على المندوب" timeline event, server-side)
  → Updates: OK(FULL/PARTIAL/SHIPPING_ONLY/EXCHANGE) | CR | CANCELLED | POSTPONED | FOLLOW | OD (re-assign)
  → Settlement close per (sheet, company) → COLLECTED + settlementId (+ timeline + Settlement record)
  → Physical returns → RETURNED_TO_SENDER (+ reverse R-waybill for partial/exchange/shipping-only)
```

- **Creation**: `PickupPage` Excel import → `POST /orders/bulk` → `orderService.bulkUpsert` (upsert by waybill; creates get a creation timeline event; re-imports only refresh catalog fields, preserving status/timeline).
- **Assignment to Sheet**: `SheetsPage` scan → `POST /sheets` → `sheetService.create` sets matched orders to `OD` + courier + timeline event, all in one transaction.
- **Company relationship**: fixed at import (`companyId`/`companyName`); sheets do NOT reassign company.
- **Representative relationship**: fixed at sheet assign (`courierId/courierName`); transfer re-points to the target sheet's courier and logs a transfer timeline event.
- **Delivery attempts/statuses**: statuses `BL, OD, OK, CANCELLED, CR, COLLECTED, RETURNED_TO_SENDER, POSTPONED, FOLLOW`; sub-statuses `FULL, PARTIAL, SHIPPING_ONLY, EXCHANGE`.
- **Transition guard (frontend only)**: `canUpdateStatus()` in `src/services/dataRepository.ts` — OK allowed from any non-terminal status **iff** a courier is assigned (`getOkCourierBlockReason`, enforced in both `StatusUpdatePage` and `SheetDetailPanel`); terminal `COLLECTED`/`RETURNED_TO_SENDER` are final. **The server does not enforce transitions.**
- **Follow**: `FOLLOW` = order sits at the office, customer unreachable; settable from `BL/OD/POSTPONED/CR/CANCELLED`; requires notes/quick-note in panel UI. **No timeout/expiry logic exists** — only a Dashboard highlight for overdue `POSTPONED`.
- **Collected amount**: set at OK time (`FULL`→codAmount, others→entered amount); CR usually 0.
- **Completed**: `OK` (+ optional settle → `COLLECTED`).
- **Failed/refused**: `CR` (refused at door — still commission-eligible by business rule).
- **Cancellation**: `CANCELLED` (+ reason), terminal except →RETURNED_TO_SENDER.
- **Exchange/Partial**: `OK` + substatus; physical remainder handled by Returns flow with R-waybill.

---

## 5. Current Financial Logic (exact sources)

All server math lives in **`server/src/services/settlementService.ts`** (authoritative; used by preview + close).
Local/offline mirror lives in **`src/services/settlementCalc.ts`** (same rules, device-local records).

| Concept | Rule | Source |
|---|---|---|
| Order value | `codAmount` | schema + everywhere |
| Collected amount | `FULL` → `collectedAmount ?? codAmount`; others → `collectedAmount ?? 0` | `settlementService.collectedOf` / `settlementCalc.collectedOfOrder` |
| Company commission | **fixed per order**: `order.companyCommission ?? company.commission ?? 0` | same files |
| Representative commission | **fixed per order**: `order.courierCommission ?? courier.commission ?? 0` (by actual `courierId`) | same files |
| Shipping amount | **Removed entirely** (code + DB column dropped, migration `20260930_remove_shipping_fee`) | — |
| Company commission total | Σ per-order company commission over **eligible** orders | `buildBlock()` |
| Company due | `collectedTotal − companyCommissionTotal` (raw, can be negative — no floor) | `buildBlock()` |
| Courier payout total | Σ per-order payouts; per-courier breakdown included | `buildBlock()` |
| Office net | `companyCommissionTotal − courierPayoutsTotal` | `buildBlock()` |
| Eligibility | `status IN (OK, CR)` **AND** `settlementId IS NULL` | `findEligibleOrders()` |
| Stored history | closed `Settlement` rows are immutable snapshots; previews recompute live | `settlements` table |

---

## 6. Current Settlement / Accounting Logic

- **Daily calculations**: none scheduled — Dashboard counts live; settlement figures compute on demand.
- **Closing**: `POST /settlements/close {sheetNumbers[], companyId?/companyName?}` (admin/manager). Per target sheet: re-check duplicate → compute block → create `Settlement` → set orders `COLLECTED + settlementId` → log timeline events — **all in one DB transaction** (`settlementService.close`). Multi-sheet = one record per (sheet, company) atomically.
- **Sheet closing**: there is no sheet-close action; **sheet status is derived** — fully closed ⇔ no unsettled eligible orders remain (UI badge).
- **Company accounting**: per-company blocks (+ per-company totals) in preview and in `SheetSettlementPage`; multi-sheet company close supported.
- **Representative accounting**: per-courier payout inside every company block (a courier appears under each company they served).
- **History**: `GET /settlements?sheetNumber=&companyId=` lists records; each order carries `settlementId`; order timeline logs the close event.
- **Storage model**: closed = stored rows; open = recomputed live. Closed figures **cannot** change retroactively (commission-rate edits affect future previews only).
- **Legacy path replaced**: old `FinancialSettlementPage` + `handleSettleOrders` were deleted; `exportSettlementToExcel` kept (used by Archive export).

---

## 7. Reverse / R-Order Logic (DO NOT CHANGE — audit only)

"R-order" = the physical remainder of a partial/exchange/shipping-only delivery (or a refused/cancelled parcel) sent back to the sender company, tracked by a **reverse waybill = original waybill + `R`** (e.g. `EGY-8375` → `EGY-8375R`).

How it works today:
1. When OK/PARTIAL, OK/SHIPPING_ONLY, OK/EXCHANGE is saved, the UI generates `reverseWaybill = waybill + 'R'` and `partialDetails` text (`StatusUpdatePage.tsx`, `SheetDetailPanel.tsx`).
2. `ReturnsPage.tsx` lists **return candidates**: `CR`/`CANCELLED` orders + `OK`/`COLLECTED` orders with return-type substatus that are not yet `returnedToCompany`/`returnedAt`.
3. `useLogisticsData.handleReturnOrders` executes the return: for partial-type OKs it archives a **separate return record** (`id: ret-<id>-<ts>`, waybill = R-waybill, `previousStatus`, status `RETURNED_TO_SENDER`, `returnedDate/returnedAt/returnedBy`); for CR/CANCELLED it moves the order itself to `RETURNED_TO_SENDER`. Server path updates status via `serverUpdateOrderStatus` (which now also logs a timeline event).
4. `ArchivePage.tsx` displays archived/returned records and re-exports them via `exportReturnsToExcel`.

Dependents/files: `ReturnsPage.tsx`, `useLogisticsData.handleReturnOrders`, `StatusUpdatePage.tsx`, `SheetDetailPanel.tsx`, `ArchivePage.tsx`, `services/excelService.exportReturnsToExcel`, `Order.RETURNED_TO_SENDER` status, `Order.reverseWaybill/partialDetails/returnedAt/returnedBy/returnedDate`, and the (backend-write-dead) `ArchiveOrder` table.

---

## 8. Return Logic (existing)

| Item | Current behavior | Location |
|---|---|---|
| Return statuses | `CR`, `CANCELLED`, `RETURNED_TO_SENDER` | types + `ReturnsPage.returnableStatuses` |
| Return candidates | CR/CANCELLED + OK/COLLECTED with PARTIAL/SHIPPING_ONLY/EXCHANGE not yet returned | `ReturnsPage.tsx:38` |
| Return records | separate archived rows (`ret-` ids, R-waybill) for partial types; in-place status flip for CR/CANCELLED | `useLogisticsData.handleReturnOrders` |
| Return history | timeline events + archive list (frontend localStorage) | same + `ArchivePage` |
| Follow timeout | **none** — FOLLOW never expires automatically | — |
| Shipping-only | a delivery **outcome** (substatus); no money field anymore; collected = entered amount | `StatusUpdatePage`, panel |
| CR | refused at door; **commission-eligible** (courier visited); collectible 0 | settlement eligibility |
| Partial/Exchange | OK + substatus; remainder tracked via R-waybill | §7 |
| Cancel shipment | `CANCELLED` + required reason; terminal except to `RETURNED_TO_SENDER` | `StatusUpdatePage`, panel |

---

## 9. APIs

Base `http://localhost:3001/api`, JWT Bearer (except login/refresh/health). Writes on business entities require `admin`/`manager` except auth self-service; reads require any authenticated user. All bodies validated with zod; errors mapped to `{success:false, error, code}`.

| Endpoint | In → Out | Side effects |
|---|---|---|
| `POST /auth/login {name,password}` | tokens{access 7d, refresh 30d+jti} + user | pins refresh jti; clears login-fail counter |
| `POST /auth/refresh {refreshToken}` | new token pair (**rotation**) | pins new jti; **reuse bumps `tokenVersion` (kills family) + 401** |
| `GET /auth/me`, `PUT /auth/me` | profile / update (password change bumps version) | — |
| `POST /auth/register` (admin) | creates `user`-role account | audit log |
| `GET /orders` (+filters/pagination/sort allowlist) | paged orders w/ company+courier+timeline | — |
| `GET /orders/stats` | counts + totalAmount | — |
| `GET /orders/waybill/:waybill`, `GET /orders/:id` (with timeline) | single order | — |
| `POST /orders` | 201 order + creation timeline event | 409 on duplicate waybill; audit |
| `POST /orders/bulk` | upsert by waybill (create gets timeline event; re-import refreshes catalog fields only) | companies auto-created by name if missing |
| `PUT /orders/:id` | updated order | **logs timeline event on real changes** |
| `POST /orders/bulk-update` | `{count}` | ⚠️ **logs NO timeline events; unused by frontend** |
| `DELETE /orders/:id` (admin) | 200 | audit |
| `GET/POST/PUT/DELETE /companies`, `/couriers` (writes: admin) | CRUD | — |
| `GET /sheets`, `/all`, `/next-number`, `/number/:n`, `/:id`, `/:id/orders` | sheets (+orders) | — |
| `POST /sheets`, `/upsert`, `PUT`, `DELETE` (mixed roles) | sheet | **create/upsert set matched orders OD + log distribution timeline (tx)**; delete unlinks orders |
| `POST /sheets/transfer` | `{transferred}` | moves orders, syncs both sheets' `orderIdsJson`, logs transfer timeline; throws if nothing valid to move |
| `POST /settlements/preview {sheetNumber?, sheetNumbers?, companyId?, companyName?}` | per-company blocks + totals, **no side effects** | none |
| `POST /settlements/close` (admin/manager) | `{records[], settledOrderIds[]}` 201 | per (sheet,company): Settlement row + orders→COLLECTED+settlementId + timeline, one tx; **409 ALREADY_SETTLED on repeat** |
| `GET /settlements?sheetNumber=&companyId=` | record list (200 max, newest first) | — |
| `GET /api/health` (public) | db connectivity | — |

Global rate limit skips localhost/non-production; login has extra limiter + 10-fail/30-min lockout (production).

---

## 10. Financial Data Integrity

| Risk | Status |
|---|---|
| Double settlement | **Prevented** for the new flow: `@@unique(sheetNumber, companyId)` + service pre-check + `settlementId` filter → repeat returns 409. Legacy `COLLECTED` orders (closed by the deleted old page, `settlementId` null) are still excluded because they are not OK/CR. |
| Duplicate commission | Impossible structurally: commission is computed per order at close time and snapshotted; no charge records to double-apply. |
| Duplicate orders | `waybill` unique in DB + pre-check 409 + bulk upsert-by-waybill. |
| History changing after the fact | Closed records immutable; **but live previews move with rate edits** (by design). `companyDue` is raw (may be negative on zero-collect CR) — surfaced as-is. |
| Mixing days | Close scope = explicit sheet list only; UI adds date-range sheet filters. No server date scoping inside close — sheets are the boundary. |
| Mixing companies | Grouping key is `companyId` with `companyName` fallback; each record is single-company. Orders without `companyId` match by exact name — **typo'd names would split settlements** (data-hygiene watch). |
| Mixing sheets | One record per (sheet,company); multi-sheet close is explicit and atomic. |
| Recalculating closed settlements | Closed orders carry `settlementId` and leave the eligible pool; close re-checks duplicates first. |
| Return orders counted as normal | `RETURNED_TO_SENDER` excluded from eligibility. **Known overlap (by design): CR is both settleable and returnable** — money settlement and physical return are separate flows; settling first then returning works, returning first removes it from settlement. |
| Transfer/close race | No locking; single-user desktop profile — acceptable, noted. |
| Stale local cache vs server | Server truth wins on reload (non-empty server lists replace local). |
| Dead tables misleading future work | `archive_orders` and `sync_logs` are never written by the backend. |

---

## 11. Existing UI / Data Flow (no redesign)

| Screen (Sidebar tab) | Consumes | Source |
|---|---|---|
| Dashboard (الإحصائيات) | live counts + drill lists | `orders` state (server load) |
| تقفيل الشيتات (`financial_settlement` tab id) | **new** `SheetSettlementPage`: sheet mode (number→blocks→close each) + company mode (company→sheets checkboxes→close) | `POST /settlements/preview|close` via hook; local-mode mirror via `settlementCalc` + localStorage records |
| شيتات التوزيع | create (scan+save), list (default today + from/to filter), inline open with update + typed-number transfer | sheets/orders state; transfer auto-creates target, auto-deletes emptied source |
| غير المحدثة / عودة مندوب | sheet panels (update + transfer-select / update-only) | same hook fns |
| تحديث الحالات | bulk status incl. OD-assign + notes/quick-notes | `PUT /orders/:id` per order |
| الشركات / المناديب / خطوط السير | CRUD + zones (zones are **device-local**, no server table) | companies/couriers API; zones localStorage |
| المرتجعات / الأرشيف / البحث / التصدير | returns flow, archive lists, excel exports | state + `exportReturnsToExcel` / settlement export in Archive |
| تفاصيل الأوردر | full timeline (formatted day+time), explicit zone row | `detailOrders` (orders+archive) |

---

## 12. Recommended Integration Points (codebase-grounded, no implementation)

1. **Return Transaction architecture**: build on `handleReturnOrders` + new `ReturnTransaction` table mirroring the `Settlement` pattern (record per return batch with order ids + amounts + `returnedToCompany` flags); optionally revive `archive_orders` as its store instead of inventing a third place — decision needed.
2. **Financial Archive view**: read-only UI over `GET /settlements` (+ filters) — no new endpoints required.
3. **Company-level history**: `GET /settlements?companyId=` already exists; UI section pending.
4. **Settlement void/reopen**: no API exists — if ever needed, add explicit void endpoint (never delete rows).
5. **`POST /orders/bulk-update`**: either add timeline logging (one `createMany`, like close does) or delete it — currently silent and unused by the frontend.
6. **Zones**: still device-local; if multi-user truth needed, add a `Setting`-backed or `zones` table endpoint (new scope — flagged, not designed).

---

## 13. UNCONFIRMED BUSINESS RULES

1. `CANCELLED` orders are never commission-eligible — even if a courier demonstrably visited. Confirm.
2. Company and courier eligibility sets are currently **identical** (OK+CR unsettled). If they must ever differ, say which statuses split where.
3. `FULL` with missing `collectedAmount` falls back to `codAmount`; all other substatuses fall back to `0`. Confirm these fallbacks.
4. `companyDue` can be negative (e.g. CR collected 0 − commission 35). Currently stored/displayed raw — confirm no floor and who absorbs it.
5. Per-order commission overrides (`companyCommission`/`courierCommission` on the order) beat master rates. Confirm override precedence and who may set them.
6. Multi-courier history: payout goes entirely to the **current** courier; previous couriers get nothing. Confirm.
7. Settled (`COLLECTED`) orders may still be physically returned. Confirm intended.
8. No settlement reopen/void flow exists. Confirm none is wanted.
9. Date semantics: server stores UTC; UI compares `YYYY-MM-DD` slices. Confirm "a day" = local calendar day.
10. Closer roles: `admin`+`manager` may close. Confirm (and whether `user` may ever preview).
11. Orders with empty/mismatched `companyName` (typos) split into separate company blocks. Confirm whether name cleanup/merge is needed.

---

## 14. File / Function References

- Settlement math (authoritative): `server/src/services/settlementService.ts` — `collectedOf`, `companyCommissionPerOrder`, `courierPayoutPerOrder`, `buildBlock`, `findEligibleOrders`, `preview`, `close`, `list`
- Settlement API: `server/src/controllers/settlementController.ts` (`preview`, `close`, `list`) + `server/src/routes/index.ts` (`/settlements/*`) + `server/src/middleware/validation.ts` (`settlementScope`)
- Settlement tables: `server/prisma/schema.prisma` (`Settlement`, `Order.settlementId`) + `server/prisma/migrations/20261001_add_settlements/migration.sql`
- Settlement tests: `server/src/__tests__/api.test.ts` → `describe('Settlement Endpoints')` (preview math 1000/40/30/960/10, close 201, double-close 409)
- New UI: `src/pages/SheetSettlement/SheetSettlementPage.tsx` (tab id `financial_settlement`, Sidebar label «تقفيل الشيتات»)
- Frontend API + local math: `src/services/serverSettlements.ts`, `src/services/settlementCalc.ts`, hook fns `handlePreviewSettlement`/`handleCloseCompanySettlement` in `src/hooks/useLogisticsData.ts`
- Old flow removed: `src/pages/FinancialSettlement/` (deleted), `handleSettleOrders` (removed from hook + `App.tsx`)
- Lifecycle/timeline writers: `orderService.create/bulkUpsert/update/bulkUpdate`, `sheetService.create/upsert/transferOrders`, `handleReturnOrders`/`handleTransferOrders`/`handleSaveSheet` (hook)
- Transition guard (frontend-only): `canUpdateStatus` + `getOkCourierBlockReason` in `src/services/dataRepository.ts`
- R-order mechanics: `ReturnsPage.tsx`, `handleReturnOrders`, `StatusUpdatePage.tsx` + `SheetDetailPanel.tsx` (reverseWaybill generation), `excelService.exportReturnsToExcel`
- Auth/session: `authService.ts` (rotation+jti+tokenVersion), `middleware/auth.ts`, `routes/index.ts`

---

## 15. Final Summary

```text
Order (waybill unique, companyId, courierId, codAmount, collectedAmount)
  ↓  (sheet assign sets OD + courier + distribution timeline event)
Sheet (number unique, courier, date, zone, orderIdsJson mirror)
  ↓  (group by Order.companyId — a sheet routinely spans companies)
Company (fixed commission per order)
  ↓  (courier payout from the courier of each actual order — one courier may span companies)
Representative
  ↓  (OK/FULL|PARTIAL|EXCHANGE|SHIPPING_ONLY, CR — all on-courier)
Delivery
  ↓  (collectedAmount; FULL falls back to codAmount)
Collected Amount
  ↓  (close per sheet+company: commission = eligible×rate, due = collected−commission,
      office = commission−payouts — all server-computed)
Settlement (immutable record + order.settlementId — repeat closes rejected 409)
  ↓  (orders → COLLECTED; sheet fully closed ⇔ no open companies left — derived)
Financial History (GET /settlements; order timelines; audit_logs)
```

```text
Order (CR/CANCELLED, or OK-partial-type not yet returned)
  ↓  (ReturnsPage candidacy rules)
Return Eligibility
  ↓  (handleReturnOrders: R-waybill `${waybill}R`, partialDetails, returnedAt/By)
Return Transaction
  ↓  (separate archived return rows for partial types; in-place flip for CR/CANCELLED)
Returned (RETURNED_TO_SENDER + frontend archive list; backend archive_orders table unused)
```
