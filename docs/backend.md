# الباك إند (Backend)

## 1. الأساسيات

- **الفريمورك**: Express 5.2 + TypeScript 5.9 — `server/src/index.ts` (الإقلاع) و`server/src/app.ts` (التطبيق).
- **التشغيل**: `npm run dev` (tsx watch) / `npm run build` (tsc) / `npm start` (node dist) — داخل `server/`.
- **المنفذ**: `PORT` (default `3001`). كل المسارات تحت `/api`.
- **ترتيب الـmiddlewares** (`server/src/app.ts`): trustProxy ← httpsEnforcement (إنتاج فقط) ← helmet ← compression ← cors ← json/urlencoded (حد 5MB) ← rate limiters ← `/api` routes ← notFound ← errorHandler.
- **التنظيم**: `routes/` (ملف واحد `index.ts`) ← `controllers/` (تحقق + استدعاء خدمة + تدقيق) ← `services/` (منطق الشغل) ← Prisma. مجلدات: `config/` (database, index, logger) / `middleware/` / `utils/` (errors) / `__tests__/`.

## 2. جدول الـ API Endpoints الكامل

البادئة `/api`. بعد مسارين عامين، كل شيء يتطلب `Authorization: Bearer <accessToken>`.

| Method | Path | الوصف | Auth |
|---|---|---|---|
| GET | `/api/health` | فحص الصحة + الاتصال بالقاعدة | عام |
| POST | `/api/auth/login` | دخول (يُقفَل بعد 10 محاولات فاشلة) | عام + rate limit |
| POST | `/api/auth/refresh` | تدوير التوكن (مع كشف السرقة) | عام + rate limit |
| GET | `/api/auth/me` | الملف الشخصي | أي دور |
| PUT | `/api/auth/me` | تعديل الملف (يشترط كلمة المرور الحالية) | أي دور |
| POST | `/api/auth/register` | إنشاء مستخدم (دائما بدور user) | admin فقط |
| GET | `/api/orders` | قائمة أوردرات (فلاتر + ترقيم صفحات) | أي دور |
| GET | `/api/orders/stats` | عدّادات الحالات + مجموع COD | أي دور |
| GET | `/api/orders/waybill/:waybill` | أوردر بالبوليصة | أي دور |
| GET | `/api/orders/:id` | أوردر بالمعرف | أي دور |
| POST | `/api/orders` | إنشاء أوردر (409 عند تكرار البوليصة) | admin/manager |
| POST | `/api/orders/bulk` | استيراد جماعي (upsert مع allowlist) | admin/manager |
| PUT | `/api/orders/:id` | تعديل (يرفض `RETURNED_TO_SENDER` و`COLLECTED` المباشر) | admin/manager |
| POST | `/api/orders/bulk-update` | تحديث جماعي (action→حقول) | admin/manager |
| DELETE | `/api/orders/:id` | حذف (يرفض المتقفل وذا الإرجاع النشط) | admin فقط |
| GET | `/api/companies` | شركات (بحث + صفحات) | أي دور |
| GET | `/api/companies/all` | كل الشركات | أي دور |
| GET | `/api/companies/:id` | شركة واحدة | أي دور |
| POST | `/api/companies` | إنشاء شركة (commission اختياري) | admin فقط |
| PUT | `/api/companies/:id` | تعديل شركة | admin فقط |
| DELETE | `/api/companies/:id` | حذف (مرفوض مع أوردرات مرتبطة) | admin فقط |
| GET | `/api/couriers` | مناديب (صفحات) | أي دور |
| GET | `/api/couriers/all` | كل المناديب (`?activeOnly=false` للكل) | أي دور |
| GET | `/api/couriers/:id` | مندوب واحد | أي دور |
| POST | `/api/couriers` | إنشاء مندوب | admin فقط |
| PUT | `/api/couriers/:id` | تعديل مندوب | admin فقط |
| DELETE | `/api/couriers/:id` | حذف (مرفوض مع أوردرات مرتبطة) | admin فقط |
| GET | `/api/sheets` | شيتات (فلاتر + صفحات) | أي دور |
| GET | `/api/sheets/all` | كل الشيتات | أي دور |
| GET | `/api/sheets/next-number` | الرقم التالي (max+1) | أي دور |
| GET | `/api/sheets/number/:sheetNumber` | شيت بالرقم | أي دور |
| GET | `/api/sheets/:id` | شيت بالمعرف | أي دور |
| GET | `/api/sheets/:id/orders` | أوردرات الشيت | أي دور |
| POST | `/api/sheets` | إنشاء شيت + إسناد أوردرات (OD) | admin/manager |
| POST | `/api/sheets/upsert` | إنشاء/تحديث شيت | admin/manager |
| PUT | `/api/sheets/:id` | تعديل شيت | admin/manager |
| DELETE | `/api/sheets/:id` | حذف (يفك غير المتقفل فقط) | admin فقط |
| POST | `/api/sheets/transfer` | نقل أوردرات بين الشيتات | admin/manager |
| POST | `/api/settlements/preview` | معاينة التقفيل (قراءة فقط) | أي دور |
| POST | `/api/settlements/close` | التقفيل النهائي (409 عند التكرار) | admin/manager |
| GET | `/api/settlements` | سجل التقفيلات (`?sheetNumber&companyId`, حد 200) | أي دور |
| POST | `/api/accounting/summary` | كشف حساب فتري (تقرير غير نهائي) | أي دور |
| POST | `/api/performance/summary` | أداء الشركات + ترتيبات | أي دور |
| GET | `/api/returns/eligible` | الأوردرات المؤهلة للإرجاع | أي دور |
| POST | `/api/returns` | إنشاء معاملات إرجاع (≤200) | admin/manager |
| POST | `/api/returns/:id/complete` | تنفيذ الإرجاع | admin/manager |
| POST | `/api/returns/:id/cancel` | إلغاء المعاملة (تبقى في السجل) | admin/manager |
| GET | `/api/returns` | سجل المعاملات (`?status&companyId&orderId`) | أي دور |

تفاصيل الـrequest/response لكل كنترولر في الملفات: `server/src/controllers/*.ts`.

## 3. المصادقة والتفويض (Auth)

- **التوكنات** (`server/src/services/authService.ts`): access JWT (HS256, 7 أيام) + refresh (30 يوما مع `jti`). الحمولة: `{id, name, email?, role, tokenVersion}`.
- **تدوير + كشف سرقة**: آخر `jti` مثبّت في جدول `settings` (`refresh_jti:{userId}`)؛ إعادة استخدام توكن قديم ترفع `tokenVersion` (تقتل العائلة كلها). تغيير كلمة المرور يرفع `tokenVersion` أيضا.
- **الأدوار**: `user / manager / admin` — القراءات لأي دور موثق، كتابة الأوردرات/الشيتات/التسويات/المرتجعات لـ`admin, manager`، الشركات/المناديب/الحذف/التسجيل لـ`admin` فقط. التسجيل ينشئ دور `user` دائما.
- **ملاحظة دقيقة**: الـmiddleware لا يفحص `tokenVersion` — توكن الـaccess يبقى صالحا حتى انتهائه بعد تغيير كلمة المرور؛ الإبطال الفوري للـrefresh فقط (+ كاش مستخدم 60 ثانية).
- **الحماية**: قفل الدخول (10 فاشلة/15 دقيقة → قفل 30 دقيقة + 429)، rate limiters (تُتجاوز محليا)، helmet، CORS بأصل واحد.

## 4. الخدمات والمنطق المالي (مختصر — التفاصيل في `docs/features.md`)

- `services/finance.ts` — **المصدر الوحيد للحقيقة المالية**: تصنيف الحالات، عمولات ثابتة (تجاوز الأوردر nullish، الصفر يبقى صفرا)، CR مولدة للعمولات على محصل فعلي، `companyDue = المحصل − عمولة الشركة`، `officeNet = عمولة الشركة − عمولات المناديب` (لا clamp)، إسناد `deliveredBy → الحالي → مراجعة`، تقريب `round2`.
- `services/settlementService.ts` — الأهلية (OK+CR غير متقفل)، معاينة/تقفيل لكل (شيت+شركة) في transaction واحدة، `rulesVersion='v2'`.
- `services/orderService.ts` — قفل المتقفل (الحقول المحمية + منع الحذف)، منع `COLLECTED` اليدوي، لقطة `deliveredBy` + شرط المندوب لـOK/CR، timeline تلقائي.
- `services/sheetService.ts` — إسناد الشيتات، منع نقل المتقفل والمسلم، حذف الشيت يحفظ مرجع المتقفل.
- `services/returnService.ts` — أهلية فيزيائية (FOLLOW>3 أيام من حدث الدخول فقط، PARTIAL/SHIPPING_ONLY/EXCHANGE، CR شامل المتقفل، CANCELLED) + منع Pending مكرر + التنفيذ يقلب الأوردر الأصلي فقط.
- `services/reportingService.ts` + `services/egyptTime.ts` — كشف/أداء بتوقيت القاهرة على `shippingDate`، نسب بمقامات موثقة (`null` عند الصفر)، ترتيبات حتمية.
- `services/auditService.ts` — تدقيق fire-and-forget لا يرمي أبدا. `services/companyService.ts` / `courierService.ts` — CRUD رفيع.

## 5. الـ Middlewares

- `middleware/auth.ts` — تحقق Bearer + مستخدم نشط + `requireRole`.
- `middleware/validation.ts` — سكيمات zod فقط (ترقيم صفحات بحد 10000، تواريخ مرنة، enums الحالات **بدون COLLECTED اليدوي**، أسباب الإرجاع الستة، نطاق التقرير `YYYY-MM-DD`).
- `middleware/errorHandler.ts` — ترجمة P2002→409 وP2025→404 وP2003→400 وZod→400 وAppError→كوده، وإلا 500 بدون تسريب (إنتاجا).
- `middleware/loginProtection.ts` + `ensureJsonBody.ts` + `middleware/https.ts` — كما في جدول §2 من تقرير الجرد (انظر الملفات).

## 6. الإعدادات

`server/src/config/index.ts` يقرأ `server/.env` ويرفض الإقلاع بدون `DATABASE_URL` و`JWT_SECRET` و`JWT_REFRESH_SECRET` (يسمح ببدائل تطوير فقط). `PORT` (default 3001)، `CORS_ORIGIN` (default `http://localhost:5173`)، `NODE_ENV`، وكلمات مرور البذور `ADMIN/MANAGER/USER_PASSWORD`. السجل Winston (`logs/` إنتاجا).

## 7. لا تكاملات خارجية

لا دفع ولا إيميل ولا SMS ولا AI ولا رفع ملفات — الاعتماديات بنية تحتية فقط (express, prisma, bcryptjs, jsonwebtoken, zod, helmet, cors, rate-limit, compression, winston, tsx).
