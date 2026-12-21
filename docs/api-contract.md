# API Contract — `/api`

Generated directly from the server source code:
- Router: `server/src/routes/index.ts` (mounted at `/api` in `server/src/app.ts`)
- Middleware: `server/src/middleware/auth.ts`, `validation.ts`, `errorHandler.ts`, `loginProtection.ts`, `https.ts`
- Controllers: `server/src/controllers/*.ts`

---

## Global Behaviour

- **Base URL**: `/api`
- **Body limit**: `5mb` (`express.json` and `express.urlencoded`)
- **Compression & Security**: `compression`, `helmet` (strict CSP), `cors({ origin: config.corsOrigin, credentials: true })`
- **Rate limits** (production only; skipped when `NODE_ENV !== 'production'` or loopback IP `127.0.0.1` / `::1` / `localhost`):
  - Auth routes (`/api/auth/login`, `/api/auth/register`, `/api/auth/refresh`): `100` req / `15 min`
  - Global `/api`: `1000` req / `15 min`
- **Authentication**: JWT Bearer access token (`Authorization: Bearer <accessToken>`), signed `HS256`. Verified against cached DB user (`60s` TTL) including `isActive` and `tokenVersion` match. Refresh tokens (`type: 'refresh'`) are rejected on protected routes.
- **Roles**: `user`, `admin`, `manager`.
- **Route protection**: Everything after `router.use(authMiddleware)` requires a valid access token. `requireRole(...)` enforces RBAC and returns `403 FORBIDDEN` otherwise.
- **Standard Error Shapes**:
  - `400 VALIDATION_ERROR`: `{ success: false, error: "بيانات غير صالحة", code: "VALIDATION_ERROR", details?: string[] }` (`details` omitted in production)
  - `400 FOREIGN_KEY_ERROR`: `{ success: false, error: "مرجع غير صالح", code: "FOREIGN_KEY_ERROR" }`
  - `401 UNAUTHORIZED`: `{ success: false, error: string, code: "UNAUTHORIZED" }`
  - `403 FORBIDDEN`: `{ success: false, error: "ليس لديك صلاحية للوصول", code: "FORBIDDEN" }`
  - `404 NOT_FOUND`: `{ success: false, error: string, code: "NOT_FOUND" }`
  - `409 DUPLICATE_ENTRY`: `{ success: false, error: string, code: "DUPLICATE_ENTRY" }` (Prisma `P2002`)
  - `500 INTERNAL_ERROR`: `{ success: false, error: "خطأ في الخادم", code: "INTERNAL_ERROR" }`

---

## Shared Validation Types

- `flexibleDate`: `string` where `!isNaN(Date.parse(val))` (accepts `YYYY-MM-DD` and ISO datetimes).
- `OrderStatus`: `'BL' | 'OD' | 'OK' | 'CANCELLED' | 'CR' | 'COLLECTED' | 'RETURNED_TO_SENDER' | 'POSTPONED' | 'FOLLOW'`
- `SubStatus`: `'FULL' | 'PARTIAL' | 'SHIPPING_ONLY' | 'EXCHANGE'`
- `ReturnReason`: `'FOLLOW_OVER_3_DAYS' | 'SHIPPING_ONLY' | 'PARTIAL' | 'EXCHANGE' | 'CR' | 'CANCEL_SHIPMENT'`
- `pagination` query params: `page` (int >= 1, default `1`), `limit` (int `1..10000`, default `50`), `sortBy?` (string), `sortOrder` (`'asc' | 'desc'`, default `'desc'`).

---

## 1. Health

### `GET /api/health`
- **Auth**: Public
- **Request**: None
- **Response `200`**: `{ success: true, status: "ok", db: "connected", timestamp: string }`
- **Response `503`**: `{ success: false, status: "error", db: "disconnected", timestamp: string }`

---

## 2. Authentication & Profile

### `POST /api/auth/login`
- **Auth**: Public (`ensureJsonBody`, `authLimiter`, `loginBlockMiddleware`)
- **Body**: `{ name: string (min 1), password: string (min 1) }`
- **Response `200`**: `{ success: true, user: UserWithoutPassword, tokens: { accessToken, refreshToken } }`
- **Errors**: `401 INVALID_CREDENTIALS`, `429 ACCOUNT_LOCKED` (after 10 failed attempts, 30 min lockout)

### `POST /api/auth/refresh`
- **Auth**: Public (`authLimiter`)
- **Body**: `{ refreshToken: string (min 1) }`
- **Response `200`**: `{ success: true, tokens: { accessToken, refreshToken } }`
- **Errors**: `401 INVALID_TOKEN`, `401 USER_NOT_FOUND` (refresh rotation enforced via `jti`)

### `GET /api/auth/me`
- **Auth**: `authMiddleware` (any role)
- **Response `200`**: `{ success: true, user: Profile, data: Profile }` where `Profile = { id, name, email, role, isActive, createdAt }`

### `PUT /api/auth/me`
- **Auth**: `authMiddleware` (any role)
- **Body**: `{ name?: string (2..50), email?: string (email), currentPassword?: string, newPassword?: string (min 6) }`
- **Response `200`**: `{ success: true, data: UserWithoutPassword, tokens?: { accessToken, refreshToken }, message: "تم تحديث الملف الشخصي" }` (`tokens` included **only** when `newPassword` is changed; invalidates old access/refresh tokens via `tokenVersion` bump)
- **Errors**: `400 CURRENT_PASSWORD_REQUIRED`, `400 WRONG_PASSWORD`

### `POST /api/auth/register`
- **Auth**: `authMiddleware` + `requireRole('admin')` (`authLimiter`)
- **Body**: `{ name: string (2..50), email?: string (email), password: string (min 6) }`
- **Response `201`**: `{ success: true, user: UserWithoutPassword, tokens: { accessToken, refreshToken }, message: "تم إنشاء الحساب بنجاح" }`
- **Errors**: `409 DUPLICATE_USER`

---

## 3. Orders

### `GET /api/orders`
- **Auth**: `authMiddleware`
- **Query**:
  - `query?`: string (searches waybill, customerName, phone, companyName, merchantCode, senderName, description, notes)
  - `status`: `OrderStatus | 'ALL'` (default `'ALL'`)
  - `companyId?`, `courierId?`, `sheetNumber?`, `zone?`: string
  - `dateFrom?`, `dateTo?`: `flexibleDate`
  - `dateField`: `'shippingDate' | 'addedAt' | 'deliveredAt' | 'returnedAt'` (default `'shippingDate'`)
  - `pagination`: `page`, `limit`, `sortBy?`, `sortOrder` (whitelist: `shippingDate`, `addedAt`, `deliveredAt`, `returnedAt`, `createdAt`, `updatedAt`, `status`, `waybill`, `customerName`, `companyName`, `codAmount`)
- **Response `200`**: `{ success: true, data: Order[], total: number, page: number, limit: number, totalPages: number }` (includes `company`, `courier`, `timeline`)

### `GET /api/orders/stats`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: { total, od, ok, cancelled, cr, collected, postponed, follow, todayReceived, totalAmount } }`

### `GET /api/orders/waybill/:waybill`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Order }` (`include: company, courier, timeline`)
- **Errors**: `404` `{ success: false, error: "البوليصة غير موجودة" }`

### `GET /api/orders/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Order }` (`include: company, courier, timeline`)
- **Errors**: `404` `{ success: false, error: "الأوردر غير موجود" }`

### `POST /api/orders`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**:
  - Required: `waybill` (1..100), `companyName` (1..100), `customerName` (1..100), `phone` (1..50), `address` (1..500), `zone` (1..100), `senderName` (1..100), `packageType` (1..100), `codAmount` (finite >= 0), `shippingDate` (`flexibleDate`)
  - Optional: `companyId?`, `merchantCode?` (<=100), `pieceCount?` (int >= 0), `description?` (<=1000), `notes?` (<=1000), `allowOpen` (boolean, default `true`), `companyCommission?` (finite >= 0)
- **Response `201`**: `{ success: true, data: Order, message: "تم إنشاء الأوردر بنجاح" }`
- **Errors**: `409 CONFLICT` (duplicate waybill)

### `POST /api/orders/bulk`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ orders: Array<Record<string, unknown>> }` (non-empty array; server allowlists: `waybill`, `companyName`, `merchantCode`, `pieceCount`, `description`, `notes`, `customerName`, `phone`, `address`, `zone`, `senderName`, `packageType`, `allowOpen`, `codAmount`, `shippingDate`, `companyId`, `companyCommission`, `status`, `subStatus`, `collectedAmount`, `sheetNumber`, `courierId`, `courierName`; strips `COLLECTED`; updates catalog fields only on existing active orders)
- **Response `200`**: `{ success: true, created: number, updated: number, skipped: number, errors: string[], createdOrders: Order[] }`
- **Errors**: `400 VALIDATION_ERROR` (empty/missing `orders`)

### `PUT /api/orders/:id`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body** (all optional):
  - `status`: `'BL' | 'OD' | 'OK' | 'CANCELLED' | 'CR' | 'RETURNED_TO_SENDER' | 'POSTPONED' | 'FOLLOW'` (`COLLECTED` rejected; `RETURNED_TO_SENDER` rejected with `400 USE_RETURN_TRANSACTION`)
  - `subStatus`: `SubStatus | null`
  - `collectedAmount`: finite number (allows negative for `EXCHANGE`)
  - `holdReason`, `courierId`, `courierName`, `sheetNumber`, `partialDetails`: string
  - `postponedUntil`, `deliveredAt`: `flexibleDate` (`deliveredAt` stripped by server unless transitioning to `OK`/`CR`)
  - `pieceCount`: int >= 0
  - `description`, `notes`, `timelineNotes`: string (<= 1000) (`timelineNotes` recorded on `TimelineEvent`, not stored on `Order`)
- **Guards**: blocks settled/supplied/closed protected fields; requires `holdReason` when transitioning to `CANCELLED`; requires courier for `OK`/`CR`; forbids ordinary redelivery from `CR`/`CANCELLED` and exits from terminal `COLLECTED`/`RETURNED_TO_SENDER`.
- **Response `200`**: `{ success: true, data: Order, message: "تم تحديث الأوردر بنجاح" }`

### `POST /api/orders/bulk-update`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**:
  - `orderIds`: `string[]` (min 1)
  - `mainAction`: `'OK' | 'OD' | 'CR' | 'CANCELLED' | 'POSTPONED' | 'FOLLOW' | 'RETURNED_TO_SENDER' | 'BL'` (`RETURNED_TO_SENDER` rejected with `400 USE_RETURN_TRANSACTION`)
  - Optional: `subAction?: SubStatus`, `amount?: number` (finite), `cancelReason?: string`, `postponeDate?: flexibleDate`, `selectedCourierId?: string`, `selectedSheetNumber?: string`
- **Response `200`**: `{ success: true, count: number, message: "تم تحديث <count> أوردر" }`

### `POST /api/orders/:id/reactivate`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ to: 'OD' | 'BL', courierId?: string, note?: string (<=500) }` (`courierId` required when `to === 'OD'`)
- **Guards**: order must currently be `CR` or `CANCELLED`, not settled/supplied/closed.
- **Response `200`**: `{ success: true, data: Order, message: "تمت إعادة تفعيل الشحنة للتسليم" }`

### `DELETE /api/orders/:id`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Guards**: blocks deletion if order has `settlementId`, `supplyId`, `closureId`, or a `Pending` return transaction.
- **Response `200`**: `{ success: true, message: "تم حذف الأوردر بنجاح" }`

---

## 4. Companies

### `GET /api/companies`
- **Auth**: `authMiddleware`
- **Query**: `search?` (string), `page` (default 1), `limit` (default 50, max 100)
- **Response `200`**: `{ success: true, data: Company[], total, page, limit, totalPages }`

### `GET /api/companies/all`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Company[] }` (sorted by `name asc`)

### `GET /api/companies/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Company & { _count: { orders } } }`
- **Errors**: `404`

### `GET /api/companies/:id/commission-history`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: CompanyCommissionHistory[] }` (latest 500, `createdAt desc`)

### `POST /api/companies`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Body**: `{ name: string (2..100), code?: string (<=20) | null, phone?: string (<=20) | null, commission?: number (finite >= 0), notes?: string | null }` (empty `code` normalized to `undefined`)
- **Response `201`**: `{ success: true, data: Company, message: "تم إنشاء الشركة بنجاح" }`

### `PUT /api/companies/:id`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Body**: `{ name?: string (2..100), code?: string (<=20) | null, phone?: string (<=20) | null, commission?: number (finite >= 0), commissionReason?: string (<=500), notes?: string | null }` (commission changes append to `CompanyCommissionHistory`)
- **Response `200`**: `{ success: true, data: Company, message: "تم تحديث الشركة بنجاح" }`

### `DELETE /api/companies/:id`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Guards**: returns `409 COMPANY_HAS_REFERENCES` if linked orders, archive rows, settlements, supplies, or sheets exist.
- **Response `200`**: `{ success: true, message: "تم حذف الشركة بنجاح" }`

---

## 5. Couriers

### `GET /api/couriers`
- **Auth**: `authMiddleware`
- **Query**: `search?` (string), `page` (default 1), `limit` (default 50, max 100)
- **Response `200`**: `{ success: true, data: Courier[], total, page, limit, totalPages }`

### `GET /api/couriers/all`
- **Auth**: `authMiddleware`
- **Query**: `activeOnly?` (`'false'` returns all; default returns active only)
- **Response `200`**: `{ success: true, data: Courier[] }`

### `GET /api/couriers/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Courier & { _count: { orders } } }`
- **Errors**: `404`

### `POST /api/couriers`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Body**: `{ name: string (2..100), phone: string (10..20), zone: string (1..50), commission?: number (finite >= 0) }` (DB default `commission = 20`)
- **Response `201`**: `{ success: true, data: Courier, message: "تم إضافة المندوب بنجاح" }`

### `PUT /api/couriers/:id`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Body**: `{ name?: string (2..100), phone?: string (10..20), zone?: string (1..50), commission?: number (finite >= 0), isActive?: boolean }`
- **Response `200`**: `{ success: true, data: Courier, message: "تم تحديث المندوب بنجاح" }`

### `DELETE /api/couriers/:id`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Guards**: returns `409 COURIER_HAS_REFERENCES` if linked orders, `deliveredByCourierId` attributions, archive rows, or sheets exist.
- **Response `200`**: `{ success: true, message: "تم حذف المندوب بنجاح" }`

---

## 6. Sheets

### `GET /api/sheets`
- **Auth**: `authMiddleware`
- **Query**: `courierId?`, `zone?`, `dateFrom?`, `dateTo?`, `pagination`
- **Response `200`**: `{ success: true, data: Sheet[], total, page, limit, totalPages }`

### `GET /api/sheets/all`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Sheet[] }`

### `GET /api/sheets/next-number`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: string }`

### `GET /api/sheets/number/:sheetNumber`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Sheet }` (`404` if missing)

### `GET /api/sheets/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Sheet }` (`404` if missing)

### `GET /api/sheets/:id/orders`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: Order[] }`

### `POST /api/sheets`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ sheetNumber: string (1..50), courierId?: string (default ""), courierName: string (min 1), date: flexibleDate, zone: string (1..100), orderIds: string[] (default []) }`
- **Response `201`**: `{ success: true, data: Sheet, message: "تم إنشاء الشيت بنجاح" }`

### `POST /api/sheets/upsert`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: same as `POST /api/sheets`
- **Response `200`**: `{ success: true, data: Sheet, message: "تم حفظ الشيت بنجاح" }`

### `PUT /api/sheets/:id`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ sheetNumber?: string (1..50), courierId?: string, courierName?: string, date?: flexibleDate, zone?: string (1..100), orderIds?: string[] }` (when `orderIds` is provided, executes atomic `rewriteMembership`)
- **Response `200`**: `{ success: true, data: Sheet, message: "تم تحديث الشيت بنجاح" }`

### `DELETE /api/sheets/:id`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Response `200`**: `{ success: true, message: "تم حذف الشيت بنجاح" }`

### `POST /api/sheets/transfer`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ sourceSheetNumber: string (min 1), targetSheetNumber: string (min 1), orderIds: string[] (min 1) }`
- **Guards**: only pre-delivery statuses (`BL`, `OD`, `POSTPONED`, `FOLLOW`) and non-settled/non-supplied/non-closed orders can be transferred.
- **Response `200`**: `{ success: true, transferred: number, message: "تم نقل <n> أوردر بنجاح" }`

---

## 7. Legacy Sheet Settlements

### `POST /api/settlements/preview`
- **Auth**: `authMiddleware`
- **Body**: `{ sheetNumber?: string (1..50), sheetNumbers?: string[] (<=50), companyId?: string, companyName?: string (<=100) }`
- **Response `200`**: `{ success: true, ...preview }` (computed per company without modifying DB)

### `POST /api/settlements/close`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: same as `preview` (at least one sheet required)
- **Response `201`** (no errors): `{ success: true, results, errors: [], records, settledOrderIds, message: "تم تقفيل حساب الشركة بنجاح" }`
- **Response `200`** (partial batch errors): `{ success: true, results, errors, records, settledOrderIds, message: string }`
- **Errors**: `400 VALIDATION_ERROR` / `SETTLEMENT_ERROR`, `409 ALREADY_SETTLED`

### `GET /api/settlements`
- **Auth**: `authMiddleware`
- **Query**: `sheetNumber?`, `companyId?`
- **Response `200`**: `{ success: true, data: Settlement[] }`

---

## 8. Company Supplies

### `POST /api/company-supplies/eligible`
- **Auth**: `authMiddleware`
- **Body**: `{ companyId?: string, companyName?: string (<=100) }`
- **Response `200`**: `{ success: true, ...result }`

### `POST /api/company-supplies/preview`
- **Auth**: `authMiddleware`
- **Body**: `{ orderIds: string[] (1..200) }`
- **Response `200`**: `{ success: true, ...result }`

### `POST /api/company-supplies`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ orderIds: string[] (1..200), amountReceived?: number (finite >= 0), discrepancyReason?: string (<=500), supplyDate?: YYYY-MM-DD, notes?: string (<=1000), closureId?: string (1..100) }`
- **Response `201`**: `{ success: true, ...result, message: "تم تسجيل توريد الشركة بنجاح" }`

### `GET /api/company-supplies`
- **Auth**: `authMiddleware`
- **Query**: `companyId?`, `companyName?`, `status?`, `from?`, `to?`
- **Response `200`**: `{ success: true, data: CompanySupply[] }`

### `GET /api/company-supplies/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: CompanySupply }`

### `POST /api/company-supplies/:id/void`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Body**: `{ reason: string (2..500) }`
- **Response `200`**: `{ success: true, data: CompanySupply, message: "تم إلغاء التوريد وأُعيدت الأوردرات للتشغيل" }`

---

## 9. Company Closures

### `POST /api/company-closures/eligible`
- **Auth**: `authMiddleware`
- **Body**: `{ companyId?: string, companyName?: string (<=100), from?: YYYY-MM-DD, to?: YYYY-MM-DD }`
- **Response `200`**: `{ success: true, ...result }`

### `POST /api/company-closures/preview`
- **Auth**: `authMiddleware`
- **Body**: `{ orderIds: string[] (1..500), from?: YYYY-MM-DD, to?: YYYY-MM-DD }`
- **Response `200`**: `{ success: true, ...result }`

### `POST /api/company-closures`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ orderIds: string[] (1..500), from?: YYYY-MM-DD, to?: YYYY-MM-DD, notes?: string (<=1000) }`
- **Response `201`**: `{ success: true, ...result, message: "تم إنشاء إقفال الشركة بنجاح" }`

### `GET /api/company-closures`
- **Auth**: `authMiddleware`
- **Query**: `companyId?`, `companyName?`, `status?`
- **Response `200`**: `{ success: true, data: CompanyClosure[] }`

### `GET /api/company-closures/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: CompanyClosure }`

### `POST /api/company-closures/account`
- **Auth**: `authMiddleware`
- **Body**: `{ companyId?: string, companyName?: string (<=100) }`
- **Response `200`**: `{ success: true, ...result }`

### `POST /api/company-closures/statement`
- **Auth**: `authMiddleware`
- **Body**: `{ companyId?: string, companyName?: string (<=100) }`
- **Response `200`**: `{ success: true, ...result }`

### `POST /api/company-closures/:id/void`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ reason: string (2..500) }`
- **Response `200`**: `{ success: true, data: CompanyClosure, message: "تم إبطال الإقفال وأُخرجت أوردراته" }`

---

## 10. Supply Payments

### `POST /api/supply-payments`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ closureId: string (min 1), direction: 'TO_COMPANY' | 'FROM_COMPANY', amount: number (finite > 0), paidAt?: YYYY-MM-DD, reference?: string (<=200), idempotencyKey?: string (<=200), notes?: string (<=1000) }`
- **Response `201`**: `{ success: true, ...result, message: "تم تسجيل الدفعة بنجاح" }`

### `GET /api/supply-payments`
- **Auth**: `authMiddleware`
- **Query**: `closureId?`, `companyId?`, `companyName?`, `status?`
- **Response `200`**: `{ success: true, data: SupplyPayment[] }`

### `GET /api/supply-payments/balance/:closureId`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: BalanceSummary }`

### `POST /api/supply-payments/:id/void`
- **Auth**: `authMiddleware` + `requireRole('admin')`
- **Body**: `{ reason: string (2..500) }`
- **Response `200`**: `{ success: true, ...result, message: "تم إبطال الدفعة وأُخرجت من الأرصدة" }`

---

## 11. Finance Ledger

### `GET /api/finance/ledger`
- **Auth**: `authMiddleware`
- **Query**: `companyId?`, `companyName?` (<=100), `from?` (`YYYY-MM-DD`), `to?` (`YYYY-MM-DD`)
- **Response `200`**: `{ success: true, entries: LedgerEntry[], period: LedgerPeriod, current: LedgerCurrent, gaps: LedgerGap[] }` (read-only; period activity separated from current balance)

---

## 12. Reporting (Read-only, `kind: 'report'`, `finalized: false`)

### `POST /api/accounting/summary`
- **Auth**: `authMiddleware`
- **Body**: `{ from: YYYY-MM-DD, to: YYYY-MM-DD, companyId?: string, companyName?: string (<=100), sheetNumber?: string (<=50) }`
- **Response `200`**: `{ success: true, kind: 'report', finalized: false, range: { from, to, timezone, dateBasis: 'deliveredAt' }, companies: CompanyReport[], missingDeliveryDate: MissingDeliveryDate, totals }`
- **Errors**: `400 REPORT_ERROR`

### `POST /api/performance/summary`
- **Auth**: `authMiddleware`
- **Body**: same as `POST /api/accounting/summary`
- **Response `200`**: `{ success: true, kind: 'report', finalized: false, range: { from, to, timezone, dateBasis: 'deliveredAt' }, companies: CompanyPerformance[], rankings }`
- **Errors**: `400 REPORT_ERROR`

---

## 13. Return Transactions

### `GET /api/returns/eligible`
- **Auth**: `authMiddleware`
- **Query**: `companyId?`, `sheetNumber?`
- **Response `200`**: `{ success: true, data: EligibleReturnOrder[] }`

### `POST /api/returns`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ orderIds: string[] (1..200), reason: ReturnReason, notes?: string (<=500) }`
- **Response `201`**: `{ success: true, data: ReturnTransaction[], message: "تم إنشاء معاملة الإرجاع" }`
- **Errors**: `409 DUPLICATE_RETURN`, `404 NOT_FOUND`, `400 RETURN_ERROR`

### `POST /api/returns/:id/complete`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Response `200`**: `{ success: true, data: ReturnTransaction, message: "تم تنفيذ الإرجاع" }`
- **Errors**: `404 NOT_FOUND`, `400 RETURN_ERROR`

### `POST /api/returns/:id/cancel`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Response `200`**: `{ success: true, data: ReturnTransaction, message: "تم إلغاء معاملة الإرجاع" }`
- **Errors**: `404 NOT_FOUND`, `400 RETURN_ERROR`

### `GET /api/returns`
- **Auth**: `authMiddleware`
- **Query**: `status?`, `companyId?`, `orderId?`
- **Response `200`**: `{ success: true, data: ReturnTransaction[] }`

---

## 14. Exchange Return Items (`r`)

Goods tracking only — never creates cash, commission, or closure entries.

### `POST /api/exchanges`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ originalOrderId?: string (1..100), waybill?: string (1..100), kind: 'PARTIAL_REMAINDER' | 'EXCHANGE_ITEM', cashCollected?: number (finite >= 0), returnAmount: number (finite > 0), replacementPrice?: number (finite > 0), notes?: string (<=1000) }` (requires at least one of `originalOrderId` or `waybill`)
- **Response `201`**: `{ success: true, data: ExchangeReturn, message: "تم تسجيل بند الإرجاع (r) — بضاعة للشركة، ليس تحصيلا ولا عمولة" }`

### `GET /api/exchanges/lookup`
- **Auth**: `authMiddleware`
- **Query**: `bill` (string — original waybill or `r` bill number)
- **Response `200`**: `{ success: true, ...lookupResult }`

### `GET /api/exchanges`
- **Auth**: `authMiddleware`
- **Query**: `status?` (`Pending` | `Returned` | `Cancelled`)
- **Response `200`**: `{ success: true, data: ExchangeReturn[] }`

### `GET /api/exchanges/:id`
- **Auth**: `authMiddleware`
- **Response `200`**: `{ success: true, data: ExchangeReturn }`

### `POST /api/exchanges/:id/resolve`
- **Auth**: `authMiddleware` + `requireRole('admin', 'manager')`
- **Body**: `{ to: 'Returned' | 'Cancelled', note?: string (<=500) }`
- **Response `200`**: `{ success: true, data: ExchangeReturn, message: "تمت تسوية بند الإرجاع" }`
