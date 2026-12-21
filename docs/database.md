# قاعدة البيانات (Database)

## 1. النوع والاتصال

- **النوع**: PostgreSQL 16 (عبر Docker — `server/docker-compose.yml` خدمة `db` من صورة `postgres:16-alpine`).
- **الاتصال**: Prisma ORM (`@prisma/client` v6.19.3) — `server/src/config/database.ts` (Singleton مع global cache، سجل أخطاء فقط).
- **سلسلة الاتصال**: متغير `DATABASE_URL` (مثال `postgresql://postgres:postgres@localhost:5432/express_logistics`).
- **ملف السكيما**: `server/prisma/schema.prisma` (provider = `postgresql`).
- **البيانات المحلية البديلة**: عند `VITE_DATA_MODE=local` لا تُستخدم قاعدة البيانات إطلاقا — التخزين في `localStorage` بمفاتيح `sh_*_v7` (انظر `docs/frontend.md`).

## 2. الجداول (Models)

### `users` — `server/prisma/schema.prisma:56`
| الحقل | النوع | ملاحظات |
|---|---|---|
| id | String (cuid) | PK |
| name | String unique | اسم الدخول |
| email | String? unique | اختياري |
| passwordHash | String | bcrypt (12 rounds) |
| role | UserRole (user/admin/manager) | default: user |
| isActive | Boolean | default true |
| tokenVersion | Int | إبطال عائلات الـrefresh tokens |
| createdAt / updatedAt | DateTime | |

### `companies` — `schema.prisma:75`
id (cuid) / name (unique) / code (unique?) / phone / **commission Float? default 0** (عمولة ثابتة بالجنيه لكل أوردر مؤهل) / notes / createdAt / updatedAt. علاقات: `orders[]`, `sheets[]`.

### `couriers` — `schema.prisma:92`
id / name / phone / zone / **commission Float default 20** / isActive default true / createdAt / updatedAt. علاقات: `orders[]`, `sheets[]`.

### `orders` — `schema.prisma:111` (الجدول المحوري)
| الحقل | النوع | ملاحظات |
|---|---|---|
| id | String (cuid) | PK |
| waybill | String unique | رقم البوليصة |
| companyCommission | Float? | تجاوز مستوى الأوردر (الصفر الصريح يُحترم) |
| companyId / companyName | String? / String | الشركة + اسم غير منظم للعرض |
| codAmount | Float | قيمة الأوردر الأصلية |
| collectedAmount | Float? | المحصل الفعلي فقط |
| status | OrderStatus enum | BL/OD/OK/CANCELLED/CR/COLLECTED/RETURNED_TO_SENDER/POSTPONED/FOLLOW |
| subStatus | SubStatus? enum | FULL/PARTIAL/SHIPPING_ONLY/EXCHANGE |
| sheetNumber | String? | FK إلى `sheets.sheetNumber` |
| courierId / courierName | String? | المندوب الحالي |
| courierCommission | Float? | تجاوز عمولة المندوب |
| **deliveredByCourierId / deliveredByCourierName** | String? | لقطة المسلِّم الفعلي لحظة OK/CR (لا تتحرك بعدها) |
| settlementId | String? | مرجع سجل التقفيل (نصي، بلا FK) — يمنع إعادة الاحتساب |
| previousStatus | String? | أصل الحالة (يُكتب عند التقفيل: OK/CR) |
| shippingDate | DateTime | إجبارية — أساس التقارير اليومية |
| deliveredAt / returnedAt / returnedDate / returnedBy | DateTime? / String? | تواريخ العمليات |
| holdReason / postponedUntil | String? / DateTime? | التأجيل والتعليق |
| timeline | TimelineEvent[] | علاقة cascade ضمنية عبر `orderId` |

### `sheets` — `schema.prisma:220`
id / sheetNumber (unique) / courierId (FK إجبارية → couriers) / courierName / date / zone / orderIdsJson (default `[]`) / companyId? + createdBy? / createdAt / updatedAt.

### `settlements` — `schema.prisma:177`
سجل مالي نهائي لكل (شيت + شركة): id / sheetNumber / companyId? / companyName / orderIdsJson / ordersCount / collectedTotal / companyCommissionTotal / courierPayoutsTotal / companyDue / officeNet (كلها Float) / couriersJson / status (default `Closed`) / closedBy / closedAt / createdAt / **rulesVersion?** (`v2` = القواعد النهائية، NULL = legacy v1).

قيود:
- فهرس فريد NULL-safe: `UNIQUE(sheetNumber, COALESCE(companyId, companyName))` باسم `settlements_scope_key` (أُنشئ في ترحيل يدوي — Prisma لا يعبّر عن unique تعبيري، فأُدير عبر SQL خام).
- فهارس: companyId / sheetNumber / closedAt.

### `return_transactions` — `schema.prisma:313`
id / orderId (**FK → orders.id بـ `ON DELETE RESTRICT`**) / companyId? / companyName / sheetNumber? / courierId? / courierName? / reason (**enum**: FOLLOW_OVER_3_DAYS/SHIPPING_ONLY/PARTIAL/EXCHANGE/CR/CANCEL_SHIPMENT) / status (**enum**: Pending/Returned/Cancelled, default Pending) / selectedAt / createdAt / returnedAt? / cancelledAt? / createdBy? / returnedBy? / cancelledBy? / notes?.
قيود:
- فهرس فريد جزئي: `UNIQUE(orderId) WHERE status = 'Pending'` — يمنع أكثر من معاملة نشطة لنفس الأوردر على مستوى القاعدة.
- فهارس: orderId / status / companyId / createdAt.

### `timeline_events` — `schema.prisma:202`
id / orderId (**FK → orders.id بـ `ON DELETE CASCADE`**) / title / time / userId? / userName? / notes? / createdAt. فهارس: orderId / time.

### `audit_logs` — `schema.prisma:37`
id / userId? / userName? / action / entityType / entityId? / details (Json?) / ip? / createdAt. فهارس: userId / (entityType, entityId) / createdAt.

### `archive_orders` — `schema.prisma:245`
لقطة باردة للأوردرات المكتملة (نفس حقول الأوردر الأساسية + `timelineJson` + `archivedAt`). **غير مستخدمة فعليا من أي كود حالي** (لا مراجع في `server/src`) — مخزن تاريخي فقط.

### `sync_logs` — `schema.prisma:288`
(entityType/entityId/operation/payloadJson/synced/syncedAt) — **غير مستخدمة فعليا** (كانت مخصصة لمزامنة وضع عدم الاتصال).

### `settings` — `schema.prisma:304`
مخزن مفتاح/قيمة (`key` PK). الاستخدام الفعلي الوحيد: تثبيت `refresh_jti:{userId}` لكشف سرقة الـrefresh token (`server/src/services/authService.ts`).

## 3. ERD (Mermaid)

```mermaid
erDiagram
    User ||--o{ Order : "OrderUser"
    User ||--o{ TimelineEvent : "TimelineUser"
    User ||--o{ Sheet : "SheetUser"
    User ||--o{ AuditLog : writes
    Company ||--o{ Order : has
    Company ||--o{ Sheet : "CompanySheets"
    Courier ||--o{ Order : delivers
    Courier ||--o{ Sheet : owns
    Sheet ||--o{ Order : "sheetNumber"
    Order ||--o{ TimelineEvent : "CASCADE"
    Order ||--o{ ReturnTransaction : "RESTRICT"
```

ملاحظات: `settlements` و`archive_orders` و`sync_logs` بلا علاقات FK (روابط نصية/JSON فقط). `orders.settlementId` نص حر بلا FK.

## 4. الترحيلات (Migrations)

المجلد `server/prisma/migrations/` — تُطبق بـ `prisma migrate deploy` (إنتاج) / `migrate dev` (تطوير):

| # | المجلد | المحتوى |
|---|---|---|
| 1 | `20260917030602_init_postgresql` | إنشاء الجداول الأساسية + عمود `reverseWaybill` (حُذف لاحقا) |
| 2 | `20260919162037_add_token_version` | إضافة `tokenVersion` للمستخدمين |
| 3 | `20260919171356_add_enums` | إنشاء enums (لاحظ: `SubStatus` أُنشئ **بدون EXCHANGE** — سبب درفت أُصلح في #9) |
| 4 | `20260921_add_order_extra_fields` | حقول إضافية للأوردرات |
| 5 | `20260930_remove_shipping_fee` | إزالة رسوم الشحن |
| 6 | `20261001_add_settlements` | جدول `settlements` + عمود `orders.settlementId` |
| 7 | `20261002_add_return_transactions` | جدول `return_transactions` + الفهرس الجزئي للـPending |
| 8 | `20261003_financial_hardening` | الفهرس الفريد NULL-safe + enums المرتجعات + FK + حذف `reverseWaybill` |
| 9 | `20261004_add_exchange_to_substatus` | إصلاح الدرفت: إضافة `EXCHANGE` للـenum بإعادة إنشاء النوع (آمن داخل transaction) |
| 10 | `20261005_financial_attribution` | عمودا `deliveredBy*` + فهرس + `rulesVersion` + backfill من التعيين الحالي |

كل الترحيلات غير مهدّمة (إضافة أعمدة nullable / فهارس / تحويل أنواع مع USING). لا توجد بيانات محذوفة في أي ترحيل.

## 5. البذور (Seeds)

`server/prisma/seed.ts` (يُشغل بـ `npm run db:seed` في `server/`): ينشئ 3 حسابات فقط (upsert):
- `admin / admin123` (admin) — يُتجاوز بـ `ADMIN_PASSWORD`
- `manager / manager123` (manager) — يُتجاوز بـ `MANAGER_PASSWORD`
- `user / user123` (user) — يُتجاوز بـ `USER_PASSWORD`

ملاحظة: عند إقلاع السيرفر (`server/src/index.ts`) تُستدعى `ensureDefaultUsers()` التي تنشئ نفس الحسابات تلقائيا إن لم توجد — الـseed اليدوي اختياري.
