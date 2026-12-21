# PROJECT_REPORT.md — تقرير المشروع الشامل

> هذا الملف فهرس. التفاصيل الكاملة في: `docs/frontend.md` / `docs/backend.md` / `docs/database.md` / `docs/features.md`.

## 1. نظرة عامة

### الفكرة والمشكلة
**Express-Logistics-System** — نظام إدارة مكتب شحن حقيقي يتعامل مع أموال وتسويات مالية. يحل مشكلة تتبع الشحنات من الاستلام حتى التوريد: توزيع على مناديب، تحديث حالات، حساب عمولات ثابتة (شركة/مندوب)، تقفيل حسابات لكل (شيت + شركة)، مرتجعات فيزيائية بلا أوردرات مكررة، وكشوف محاسبة وأداء يومية بتوقيت القاهرة — مع حماية السجلات المالية المغلقة من أي تعديل لاحق.

### Tech Stack (بالنسخ من `package.json`)

| الطبقة | التقنية | النسخة |
|---|---|---|
| فرونت | React + TypeScript + Vite | 19.3 / 5.4 / 8.3 |
| ستايل | Tailwind CSS (+postcss) / clsx / tailwind-merge | 4.3 |
| أيقونات/جداول | lucide-react / exceljs | 1.49 / 4.4 |
| اختبار فرونت | vitest + jsdom | 5.0.3 |
| جودة فرونت | eslint 10 + prettier 3.9 | — |
| باك | Express + TypeScript + tsx | 5.2 / 5.9 / 4.23 |
| قاعدة البيانات | PostgreSQL 16 (Docker) + Prisma | 6.19.3 |
| مصادقة | jsonwebtoken + bcryptjs | 9.0 / 3.0 |
| تحقق/أمان | zod 4.6 + helmet + cors + express-rate-limit | — |
| سجل | winston 3.19 | — |
| اختبار باك | vitest + supertest | 5.0.3 / 7.3 |
| سطح مكتب | Electron 44 + electron-builder (NSIS ويندوز) | — |

### هيكل الفولدرات

```
D:\Delivery_project\
├── src/                    # الفرونت (React) — التفاصيل docs/frontend.md
│   ├── pages/ (18 صفحة)     # شاشات النظام
│   ├── components/          # common (جدول/شيت/mapper) + layout (Sidebar/Header)
│   ├── hooks/              # useLogisticsData — عقل الفرونت (~1270 سطرا)
│   ├── services/           # dataRepository + apiClients + finance + excel/print/backup
│   ├── contexts/ types/ utils/ config/ security/ styles/
├── server/                 # الباك (Express) — التفاصيل docs/backend.md
│   ├── src/{routes,controllers,services,middleware,config,utils,__tests__}
│   ├── prisma/{schema.prisma,migrations (10),seed.ts}
│   └── docker-compose.yml  # خدمتا db (postgres:16) وserver
├── electron/               # main.cjs + preload.cjs (نوافذ + dialogs)
├── docs/                   # هذا التقرير (frontend/backend/database/features)
├── index.html              # عربي RTL + خط IBM Plex Sans Arabic
├── .env / .env.example     # VITE_DATA_MODE + VITE_API_BASE_URL
└── PROJECT_REPORT.md       # أنت هنا
```

## 2. الفرونت إند (مختصر — الكامل `docs/frontend.md`)

تبويبات داخلية بلا React Router (18 صفحة: إحصائيات، شركات، بيك أب، تحديث، بحث، شيتات، تفاصيل، غير محدثة، مرتجع مندوب، مناديب، مناطق، مرتجعات، أرشيف، تقفيل، **كشف حساب**، **أداء**، تصدير، دخول). الحالة في `useLogisticsData` + `AuthContext`. وضعان: `server` (REST عبر `apiClient` بتوكن + refresh تلقائي) و`local` (localStorage `sh_*_v7` — الافتراضي). عربي RTL كامل، تحقق مدخلات (`sanitizer`)، حدود أخطاء لكل صفحة.

## 3. الباك إند (مختصر — الكامل `docs/backend.md`)

Express تحت `/api` — **48 endpoint** (جدولها الكامل في `docs/backend.md`). مصادقة JWT (access 7 أيام + refresh دوّار بكشف سرقة عبر `settings.refresh_jti`) وأدوار (user/manager/admin). القاعدة المالية الوحيدة: `server/src/services/finance.ts` — عمولات ثابتة، CR مولدة للعمولات على محصل فعلي، `companyDue = المحصل − عمولة الشركة`، `officeNet = عمولة الشركة − عمولات المناديب` (لا clamp)، إسناد المندوب المسلِّم (`deliveredBy`). حماية: قفل المتقفل، منع COLLECTED اليدوي، فهرس NULL-safe ضد التقفيل المزدوج، enums + FK للمرتجعات، تقارير القاهرة للقراءة فقط. لا أي تكامل خارجي (لا دفع/إيميل/SMS/AI).

## 4. قاعدة البيانات (مختصر — الكامل `docs/database.md` مع ERD)

PostgreSQL عبر Prisma: `users / companies / couriers / orders (المحور: waybill فريد + حالات + deliveredBy* + settlementId) / sheets / settlements (لقطة نهائية + rulesVersion) / return_transactions (FK + RESTRICT + فهرس Pending فريد) / timeline_events (CASCADE) / audit_logs / archive_orders / sync_logs (غير مستخدمتين فعليا) / settings`. عشر ترحيلات غير مهدّمة + seed بثلاثة حسابات.

## 5. الميزات (مختصر — الكامل `docs/features.md`)

دورة الشحنة الكاملة، التقفيل المالي لكل (شيت+شركة)، كشف الحساب الفتري، أداء الشركات والترتيبات، المرتجعات الفيزيائية بلا تكرار، النقل قبل التسليم فقط، الاستيراد الجماعي المحمي، النسخ الاحتياطي، التصدير والطباعة، الإدارة والبحث والأرشيف.

## 6. الإعدادات والتشغيل

### متغيرات البيئة (أسماء فقط)
- فرونت (`.env`): `VITE_DATA_MODE` (server/local) / `VITE_API_BASE_URL`.
- سيرفر (`server/.env`, انظر `server/.env.example`): `PORT` / `NODE_ENV` / `DATABASE_URL` / `JWT_SECRET` / `JWT_REFRESH_SECRET` / `ADMIN_PASSWORD` / `MANAGER_PASSWORD` / `USER_PASSWORD` / `CORS_ORIGIN`.

### التشغيل محليا
```powershell
# 1) قاعدة البيانات
cd server; docker compose up -d db
# 2) الترحيلات + التوليد
npx prisma migrate deploy; npx prisma generate
# 3) السيرفر (نافذة 1)
npm run dev          # http://localhost:3001
# 4) الفرونت (نافذة 2) — مع VITE_DATA_MODE=server في .env
cd ..; npm run dev   # http://localhost:5173
```

### أهم الـscripts
- فرونت: `dev / build (tsc+vite) / typecheck / lint / format / test (vitest) / electron / dist:win (NSIS)`.
- سيرفر: `dev (tsx watch) / build (tsc) / start / test / prisma:* / db:seed / prisma:studio`.
- ملاحظة: توليد Prisma (`prisma generate`) يفشل بقفل ملف أثناء تشغيل السيرفر (EPERM) — أوقف السيرفر أولا.

### النشر
`docker-compose.yml` فيه خدمة `server` إنتاجية (build من Dockerfile + `DATABASE_URL` داخلية + `JWT_SECRET` عبر البيئة) — غير واضح إن كانت مستخدمة فعليا أم لا (انظر أسئلة مفتوحة). نسخة ويندوز عبر `npm run dist:win` (electron-builder NSIS).

## 7. الجودة والمشاكل

### الاختبارات
- سيرفر: **98/98** (`__tests__/api.test.ts` ≈82 endpoint + `services/finance.test.ts` 16 وحدة) — مغطى: العمولات لكل نتيجة، CR، الإلغاء، النقل والإسناد، التقفيل المتزامن، القفل، التقارير والحدود الزمنية، سلامة المرتجعات.
- فرونت: **49/49** (`dataRepository` 41 + `finance` 8) — مغطى: القواعد المحلية، FOLLOW، التكافؤ، الفلاتر.
- غير مغطى: صفحات UI (لا اختبارات مكونات)، مسارات Electron، سيناريوهات الشبكة/الأوفلاين.

### TODO/FIXME
لا يوجد أي TODO/FIXME/XXX/HACK في `src` أو `server/src` (بحث شامل — صفر نتائج).

### مشاكل أمنية محتملة (مرتبة)
1. كلمات مرور افتراضية ضعيفة (`admin123`...) + أسرار تطوير ثابتة في الكود (`server/src/config/index.ts`) — تُتجاوز بمتغيرات البيئة لكن الخطر قائم إن نُسيت.
2. التوكنات في `localStorage` (معرضة لـXSS — لا كود خبيث مرصود، لكن لا CSP صارم للفرونت).
3. `tokenVersion` لا يُفحص في middleware المصادقة — إبطال الدخول بعد تغيير كلمة المرور جزئي (refresh فقط).
4. حد ترقيم الصفحات 10000 يسمح بسحب كبير؛ `orderFilters` بلا حد زمني أقصى (التقارير محدودة بـ400 يوم).
5. CORS أصل واحد (جيد) لكن `trust proxy=1` + قفل الدخول بالـIP قد يُتجاوز خلف بروكسي مشترك.

### أداء/معمارية
1. معاينة التسوية تعمل استعلام `closedRecord` لكل شركة (N+1) — مقبول حاليا، يحتاج تجميع عند النمو.
2. `bulkUpdate` للنتائج المالية يحدّث لكل أوردر على حدة داخل transaction (صحيح ماليا، أبطأ من updateMany).
3. جداول الواجهة بلا ترقيم صفحات (تحمّل كل الصفوف)؛ `list` السيرفر محدودة بـ200.
4. `useLogisticsData` (~1270 سطرا) مركزية أكثر من اللازم — مرشحة للتقسيم لاحقا.
5. `archive_orders` و`sync_logs` جدولان ميتان (بلا كود) — حذف أو توثيق.
6. المال `Float` + تقريب مركزي (موثق) بدل `Decimal` — مقبول للمبالغ الحالية، أعد التقييم مع الكسور الدقيقة.

### اقتراحات مرتبة
1. (أمان) إجبار تغيير كلمات المرور + إزالة البدائل التطويرية إنتاجا + فحص `tokenVersion` في الـmiddleware.
2. (أمان) CSP للفرونت + HttpOnly cookies بدلا من localStorage (يتطلب تغيير معمارية المصادقة).
3. (مالية) دفتر مدفوعات المناديب (المدفوع حاليا صفر دائما — موثق).
4. (أداء) تجميع استعلامات المعاينة + ترقيم جداول الواجهة.
5. (جودة) اختبارات مكونات للصفحات الحرجة + اختبار E2E لمسار (تقفيل→إرجاع).
6. (نظافة) حذف/توثيق الجداول الميتة + تقسيم الـhook المركزي.

## 8. أسئلة مفتوحة (محتاجة توضيح منك)

1. هل خدمة `server` في `docker-compose.yml` مستخدمة فعليا للنشر أم التشغيل محلي فقط؟
2. في الوضع المحلي (`local`) لا يوجد دخول — هل المطلوب إضافة مصادقة محلية أم الوضع الحالي مقصود؟
3. هل يوجد دفتر مدفوعات فعلي للمناديب خارج النظام (ومن أين تُجلب "المدفوع" مستقبلا)؟
4. هل `archive_orders` و`sync_logs` مطلوبان لخطة قادمة أم نحذفهما؟
5. هل تاريخ التقرير المعتمد (`shippingDate` بتوقيت القاهرة) مناسب أم تفضل `deliveredAt`؟
6. هل نسب الأداء الحالية (نجاح/CR/إلغاء) مطابقة لتعريفات الإدارة؟
7. هل يوجد حد أقصى حقيقي لحجم البيانات (أوردرات/يوم) أصمم عليه الأداء؟
