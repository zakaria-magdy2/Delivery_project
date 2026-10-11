# CHANGES_REPORT.md — المراجعة الأمنية والمالية

الفرع: `security-hardening` (commit منفصل لكل بند — 6 للدفعة 1 و6 للدفعة 2 + التقرير — انظر `git log master..HEAD`).
القواعد الملتزمة بها: لا مساس بـ `finance.ts` (سيرفر/فرونت)، لا schema ولا migrations، لا refactor خارج النطاق، لا أسرار في الملفات، نفس الرسائل العربية والأكواد.

---

## البند 1 — loginProtection (IP من الـsocket فقط + تطبيع + TRUST_PROXY_HOPS)

### الملفات (مسار + أسطر تقريبية)
- `server/src/middleware/loginProtection.ts` — أسطر 30-45 (getClientIp/normalizeUsername/isLoopbackSocketAddress)، 76-80 (تطبيع في record/clear/isBlocked)، 102-124 (الـmiddleware).
- `server/src/middleware/loginProtection.test.ts` — جديد بالكامل (143 سطرا، 6 اختبارات).
- `server/src/middleware/https.ts` — أسطر 3-12 (trustProxy من البيئة).
- `server/src/controllers/authController.ts` — سطر 5 (استيراد) وحذف الدالة المحلية 31-36.
- `server/.env.example` — إضافة `TRUST_PROXY_HOPS` في الآخر.

### قبل / بعد (الجوهري)
```ts
// قبل — الهيدر المكتوب من العميل يحدد الهوية:
(req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim()
  || req.headers['x-real-ip'] as string
  || req.socket.remoteAddress || 'unknown';
// + استثناء localhost من الهيدر + تخطي لأي NODE_ENV غير production

// بعد — الـsocket فقط، بلا هيدرز إطلاقا:
export function getClientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}
// + isLoopbackSocketAddress(req.socket.remoteAddress) يغطي 127.0.0.1 و::1 و::ffff:127.0.0.1
// + التخطي الكامل فقط development/test؛ غير ذلك يُفعَّل الفحص دائما
// + trust proxy من TRUST_PROXY_HOPS (default 0)
```

### الاختبارات الجديدة (`loginProtection.test.ts`)
1. `getClientIp never reads forwarding headers` — هيدرز مزيفة تُتجاهل.
2. `normalizeUsername trims and lowercases`.
3. `isLoopbackSocketAddress covers ipv4/ipv6/mapped forms only`.
4. `(a) rotating spoofed X-Forwarded-For does not evade lockout` — تدوير الهيدر لا يغيّر مفتاح الحظر → 429 `ACCOUNT_LOCKED`.
5. `(ب) header 127.0.0.1 does not bypass; real loopback socket does` — الهيدر المزيف لا يعفي، والـsocket الحقيقي يعفي.
6. `(c) username is normalized in block/clear checks` — `' Admin '` ≡ `'ADMIN'` ≡ `'admin'`.
- ملاحظة: اختبارات الـmiddleware تضبط `NODE_ENV=production` مؤقتا (مع استعادة) لأن وضع `test` يتخطى الفحص — حسب المسموح في البند.

### أثر السلوك
- `authController.login` يستخدم نفس `getClientIp` — نفس المصدر في الـmiddleware والكنترولر (تحقق).
- **تشغيل/نشر**: خلف بروكسي (nginx/Docker) بدون ضبط `TRUST_PROXY_HOPS` سيُرى كل العملاء بعنوان البروكسي (دلو حظر مشترك) — اضبطها على عدد القفزات الموثوقة. القيمة 0 تعني تجاهل هيدرز التوجيه تماما.
- Electron/الوضع المحلي: التخطي ما زال قائما في development/test — بلا أثر.

---

## البند 2 — config fail-closed

### الملفات
- `server/src/config/index.ts` — أسطر 11-50 (إعادة كتابة التحقق + `assertProductionSecrets` المصدّرة).
- `server/src/config/failclosed.test.ts` — جديد (6 اختبارات).
- `server/package.json` — سطر 6 (`cross-env NODE_ENV=development`) + `cross-env@^10.1.0` في devDependencies.
- `server/package-lock.json` — إضافة cross-env (اعتمادية جديدة وحيدة، مسموحة بالنص).

### قبل / بعد
```ts
// قبل:
const nodeEnv = process.env.NODE_ENV || 'development';   // الفاضي = تطوير!
// قبل: رفض فقط الغياب/placeholder لـJWT_SECRET، وJWT_REFRESH_SECRET مطلوب وجودا فقط
// قبل: databaseUrl: process.env.DATABASE_URL || 'file:./dev.db'

// بعد:
const nodeEnv = process.env.NODE_ENV ?? 'production';    // الفاضي = إنتاج (fail-closed)
export function assertProductionSecrets(nodeEnv, env) {   // قابلة للاختبار المباشر
  if (dev/test) return;
  // رفض: أقل من 32 حرف لأي منهما، أو متساويان، أو يساوي قيمة تطويرية/placeholder، أو غياب DATABASE_URL
}
databaseUrl: process.env.DATABASE_URL || '',
```

### الاختبارات الجديدة (`failclosed.test.ts`)
السماح في dev/test — رفض الناقص/القصير/المتساوي — رفض القيم التطويرية والـplaceholder — رفض غياب DATABASE_URL — قبول القوية المميزة — الفاضي يعني production.

### أثر السلوك / ملاحظات
- `databaseUrl`: الـfallback كان **كودا ميتا** (لا شيء يقرأ `config.databaseUrl` — بحث أثبت ذلك؛ و`.gitignore` يذكر `dev.db` كمخلّف SQLite). أُزيل حسب البند مع التوثيق هنا.
- لا تُطبع أي قيمة سرية (التحقق يقارن أطوالا ومساواة فقط، والخطأ نص ثابت).
- `npm run dev` يضبط `NODE_ENV=development` صراحة عبر cross-env (يعمل على Windows). vitest يشتغل بـ`test` تلقائيا (تحقق). `server/.env.example` فيه `NODE_ENV` أصلا. تشغيل Electron التطويري لا يمس السيرفر — يعمل كما هو.
- **تشغيل/نشر**: أي بيئة ليست development/test صراحة سترفض الإقلاع بدون أسرار قوية مميزة (32+ حرف) و`DATABASE_URL`.

---

## البند 3 — tokenVersion في auth middleware

### الملفات
- `server/src/middleware/auth.ts` — أسطر 20-31 (نوع `CachedUser` + `invalidateUserCache` المصدّرة)، 38-57 (تخزين tokenVersion في الكاش)، 73-77 و99-104 (المقارنة والرفض).
- `server/src/services/authService.ts` — سطر 7 (استيراد) + سطر ~174 (إبطال بعد كشف السرقة) + سطر ~227 (إبطال بعد تغيير الباسورد).
- `server/src/__tests__/api.test.ts` — إصلاح fixture التوكنات (65-74: إضافة `tokenVersion: 0`) + تعديل اختبار إعادة الاستخدام (مستخدم مخصص) + اختباران جديدان (انظر أدناه).

### قبل / بعد
```ts
// قبل: الكاش بلا tokenVersion، ولا مقارنة — التوكن القديم يعيش حتى انتهائه.
// بعد:
if (decoded.tokenVersion === undefined || decoded.tokenVersion !== user.tokenVersion) {
  throw new AppError('توكن غير صالح', 401, 'UNAUTHORIZED');
}
// + invalidateUserCache(userId) عند تغيير الباسورد وكشف السرقة (بلا انتظار 60 ثانية)
```

### الاختبارات الجديدة
1. `old access token returns 401 after password change` — تغيير الباسورد يقتل التوكن فورا (يفشل بدون الإبطال الفوري بسبب الكاش).
2. `old access token returns 401 after refresh-token theft detection` — إعادة استخدام refresh تقتل العائلة والـaccess المدوّر معها.
3. تعديل `reused refresh token is rejected` ليعمل على مستخدم مخصص (كان سيسمّم `adminToken` المشترك بعد التفعيل).
4. إصلاح harness: توكنات الاختبار تحمل `tokenVersion: 0` (التوكنات بلا نسخة مرفوضة — وهو السلوك المطلوب).

### أثر السلوك / ملاحظات
- التوكنان (access وrefresh) يحملان `tokenVersion` — تحقق من `generateTokens` (لا مكان ناقص).
- **لا يوجد كود لتعطيل مستخدم أو تغيير دوره** (بحث شامل) — لا شيء لربط الإبطال به beyond البندين أعلاه؛ التعديل المباشر في القاعدة يخضع لـTTL الـ60 ثانية.
- **توافق الجلسات**: توكنات access قديمة (قبل النشر، بلا نسخة) ستُرفض مرة واحدة → الفرونت يحدّث تلقائيا عبر refresh (القديم بلا نسخة يُقبل مرة واحدة بفضل شرط `!== undefined`) → جلسات المستخدمين لا تنكسر.

---

## البند 4 — معالجة الأخطاء في auth middleware

### الملفات
- `server/src/middleware/auth.ts` — أسطر 5 و110-131 (التصنيف الجديد).
- `server/src/__tests__/api.test.ts` — إضافة `vi` للاستيراد + اختبار `database failure in auth middleware returns 500, not 401`.

### قبل / بعد
```ts
// قبل: أي خطأ (حتى Prisma) → 401 برسالة الخطأ الأصلية (تسريب محتمل).
} catch (error) {
  res.status(401).json({ success: false, error: error instanceof Error ? error.message : 'غير مصرح', code: 'UNAUTHORIZED' });
}

// بعد:
if (error instanceof AppError) → نفس شكل 401 الحالي تماما (status/error/code).
else if (error instanceof jwt.JsonWebTokenError) → 401 برسالة عامة 'توكن غير صالح' (يغطي TokenExpiredError بالوراثة).
else → next(error) → الـerrorHandler يرجع 500 بلا تسريب.
```

### الاختبارات
- `database failure ... returns 500, not 401` — يعطّل `prisma.user.findUnique` مرة واحدة (spy) لمستخدم جديد (لتفادي الكاش) → يتوقع 500. **فحص الفرونت**: `src/services/apiClient.ts` (أسطر 132-151) — الـ500 **لا** يسبب خروجا (الخروج فقط عند 401 مع فشل الـrefresh) — ذُكر هنا فقط ولم يُعدَّل حسب التعليمات.

### أثر السلوك
- شكل استجابة 401 كما هو حرفيا (نفس الحالات والرسائل والأكواد) — الفرونت غير متأثر.

---

## البند 5 — التقفيل المالي (سباق القراءة/الكتابة)

### الملفات
- `server/src/services/settlementService.ts` — أسطر 3 و408-430 (شرط `settlementId: null` + فحص العدد + `AppError` 409).
- `server/src/controllers/settlementController.ts` — سطر 6 + 47-52 (تمرير `AppError` بحالته وكوده).
- `server/src/__tests__/api.test.ts` — اختبار `stale preview during close...` (spy على `findMany`).
- `src/pages/SheetSettlement/SheetSettlementPage.tsx` — أسطر 153-163 (تحديث المعاينة في `catch` أيضا).

### قبل / بعد
```ts
// قبل:
await tx.order.updateMany({ where: { id: { in: ids }, status: 'OK' }, data: {...} });
await tx.order.updateMany({ where: { id: { in: ids }, status: 'CR' }, data: {...} });
// بلا تحقق — أوردر تغير بين القراءة والكتابة يُحتسب في السجل ولا يُقفل.

// بعد:
const okUpdated = await tx.order.updateMany({ where: { id: { in: ids }, status: 'OK', settlementId: null }, ... });
const crUpdated = await tx.order.updateMany({ where: { id: { in: ids }, status: 'CR', settlementId: null }, ... });
if (okUpdated.count + crUpdated.count !== ids.length) {
  throw new AppError('تغيّرت حالة أوردرات أثناء التقفيل — أعد المعاينة', 409, 'STALE_PREVIEW');
}
// المعاملة تتراجع تلقائيا — لا سجل ولا تقفيل جزئي.
```

### الاختبارات
- `stale preview during close aborts with 409 STALE_PREVIEW and no partial records` — يقلب أوردرا لـOD داخل أول `findMany` (spy) → يتوقع 409 + الكود + صفر سجلات + بقاء الأوردر الآخر OK غير متقفل.

### أثر السلوك / قرارات
- **القراءة بقيت خارج الـtransaction** (حسب المسموح في البند) — فحص العدد داخلها هو الضمان، مع بقاء فهرس `settlements_scope_key` كحارس سباق إضافي.
- الكنترولر كان سيحوّل الخطأ الجديد لـ400 — أُضيف تمرير `AppError` ليصل 409/الكود للفرونت.
- الفرونت: رسالة السيرفر كانت تصل أصلا عبر `serverCloseSettlement` (تُرمى كما هي) — أُضيف فقط تحديث المعاينة بعد الفشل.

## أسئلة مفتوحة (الدفعة 1)

1. هل `auditService.ts` (نسخته الخاصة من قراءة IP من الهيدر) مطلوب توحيده مع المصدر الجديد رغم أنه للسجلات فقط؟
2. لا يوجد أي كود لتعطيل مستخدم أو تغيير دوره — هل هذا مقصود (الإدارة المباشرة من القاعدة) أم مطلوب API؟
3. ما قيمة `TRUST_PROXY_HOPS` الصحيحة لبيئة الإنتاج (عدد البروكسيات الموثوقة)؟
4. هل مهلة كاش المستخدم (60 ثانية) مقبولة لانتشار التعطيل، أم تُخفّض؟
5. سلوك Late-OK الموثق (يظهر في المعاينة ويُرفض تقفيله): هل هو المقبول أم المطلوب إخفاؤه/السماح بسجل ثانٍ؟

---

# الدفعة 2 (على نفس الفرع `security-hardening`)

## البند 1 (دفعة 2) — استثناء loopback عبر getClientIp

### الملفات
- `server/src/middleware/loginProtection.ts` — الاستثناء أصبح `isLoopbackSocketAddress(ip)` حيث `ip = getClientIp(req)` (أي `req.ip` بعد trust proxy) بدل `req.socket.remoteAddress` الخام.
- `server/src/middleware/loginProtection.test.ts` — تحديث اختبار (ب) + اختبار جديد.

### قبل / بعد
```ts
// قبل: socket خام — بروكسي على نفس الجهاز يجعل كل العملاء loopback فيُعفى الجميع.
if (isLoopbackSocketAddress(req.socket.remoteAddress)) return next();
// بعد: بعد trust proxy — مع hops=0 يساوي الـsocket، ومع بروكسي موثوق يعكس العميل.
const ip = getClientIp(req);
if (isLoopbackSocketAddress(ip)) return next();
```

### الاختبارات
- تحديث `(b)`: الإعفاء عبر `getClientIp` (req.ip) بدلا من الـsocket.
- جديد: `same-machine proxy: loopback socket but external req.ip is NOT exempted` — سوكت محلي + `req.ip` خارجي (XFF موثوق) → 429 بعد 10 محاولات، بلا إعفاء.

### الأثر
- نشر Docker محلي (بروكسي/حاوية على نفس الجهاز) لم يعد يعفي كل العملاء تلقائيا — حسب `TRUST_PROXY_HOPS` المضبوط.

## البند 2 (دفعة 2) — توحيد NODE_ENV

### الملفات
- `server/src/config/env.ts` — جديد (leaf بلا imports): `nodeEnv` (`|| 'production'` — الفاضي إنتاج)، `isProduction`، `allowDevSecrets`، `isDevelopment`.
- `server/src/config/env.test.ts` — جديد (3 اختبارات باستيراد ديناميكي، منها `NODE_ENV=''` → production).
- المتغيرة لاستخدامها: `config/index.ts` (يستورد منها)، `middleware/loginProtection.ts` (allowDevSecrets)، `middleware/https.ts` (!isProduction)، `app.ts` (3 مواضع: حد المصادقة + تخطي المحددين)، `middleware/errorHandler.ts` (isProd)، `config/logger.ts` (3 مواضع)، `config/database.ts` (مستوى سجل Prisma عبر nodeEnv).
- `server/prisma`: صفر نتائج لـNODE_ENV — لا شيء هناك.
- `loginProtection.test.ts`: اختبارات الـmiddleware أصبحت باستيراد ديناميكي مع `NODE_ENV=production` (لأن القيمة تُقرأ لحظة الاستيراد).

### الأثر
- سلوك متطابق للقيم الحالية؛ الفارق: أي كود مستقبلي يقرأ من المصدر الموحد. `database.ts` حافظ على معناه الدقيق (سجل مطوّل في development فقط).
- ملاحظة: اختبارات الـmiddleware التي تبدل `NODE_ENV` تستعيد القيمة + `vi.resetModules()` حتى لا تتسرب لملفات أخرى.

## البند 3 (دفعة 2) — إعادة قراءة اللقطة داخل معاملة التقفيل

### الملفات
- `server/src/services/settlementService.ts` — لقطة `Snapshot` (12 حقلا) + إعادة قراءة `tx.order.findMany` لكل شيت + مقارنة حقل بحقل → نفس `AppError` 409 `STALE_PREVIEW`.
- `server/src/__tests__/api.test.ts` — اختبار جديد (انظر أدناه).

### قبل / بعد
```ts
// قبل: فحص عدد الصفوف المحدّثة فقط (يلتقط تغير الحالة/التسوية).
// بعد: + إعادة قراءة status/collectedAmount/codAmount/deliveredBy*/companyCommission/
// courierCommission/companyId/companyName/courierId/settlementId ومقارنتها باللقطة —
// أي اختلاف مالي (حتى مع بقاء OK) يُجهض قبل إنشاء السجل.
// updatedAt عمدا خارج المقارنة حتى لا تُرفض العملية بسبب تعديل وصفي (ملاحظات).
```

### الاختبارات
- جديد: `changed collectedAmount between read and write aborts with 409 STALE_PREVIEW` — يقلب `collectedAmount` (مع بقاء OK) بين القراءة والكتابة عبر spy → يتوقع 409 + الكود + صفر سجلات + بقاء الأوردر الآخر OK غير متقفل.

### الأثر
- القراءة الأولى بقيت خارج المعاملة (حسب المسموح) — الفحص الداخلي + فحص العدد + الفهرس الفريد ثلاث طبقات.
- أثر جانبي مكتشف ومُعالج: اختبار التزامن القديم أصبح كود الخاسر فيه سباقيا (`ALREADY_SETTLED` أو `STALE_PREVIEW`) — عُدّل ليقبل الكودين مع بقاء ضمان "سجل واحد بالضبط".

## البند 4 (دفعة 2) — توكنات جديدة بعد تغيير الباسورد

### الملفات
- `server/src/services/authService.ts` — `updateProfile` ترجع `{ user, tokens? }` (التوكنات فقط عند تغيير الباسورد، بالنسخة الجديدة + تثبيت jti).
- `server/src/controllers/authController.ts` — نفس شكل `{ data: user }` القديم + `tokens` عند وجودها (الاختبار القديم لم ينكسر).
- `src/services/apiClient.ts` — دالة `updateProfile` تخزن التوكنات الجديدة والمستخدم عند وجودها.
- `server/src/__tests__/api.test.ts` — اختبار `password change returns fresh tokens that work immediately`.
- `src/services/__tests__/apiClient.test.ts` — جديد (اختباران: تخزين التوكنات الجديدة / بقاء القديمة عند غيابها).

### قبل / بعد
```ts
// قبل: تغيير الباسورد يقتل الجلسة (التوكنان القديمان ميتان) → خروج إجباري.
// بعد: الاستجابة تحمل access+refresh جديدين يعملان فورا (version=1)، والقديمان ميتان.
```

### الأثر
- لم يكن للفرونت أي استدعاء لتعديل الملف أصلا — أُضيفت الدالة للعميل بلا تغيير UI (جاهزة للربط).

## البند 5 (دفعة 2) — إجبار HTTPS بلا redirect loop

### الملفات
- `server/src/middleware/https.ts` — `getTrustProxyHops()` مصدّرة + منطق جديد + `trustProxy` يستخدمها.
- `server/src/middleware/https.test.ts` — جديد (7 اختبارات).

### قبل / بعد
```ts
// قبل: يقرأ x-forwarded-proto دائما — مع hops=0 وبروكسي ينهي TLS: loop أبدي.
// بعد:
// - hops=0: يتجاهل هيدرز التوجيه (غير موثوقة)؛ secure مباشر → يمر؛
//   أدلة بروكسي موجودة → يمر بلا redirect (منع loop)؛ http مباشر بلا أدلة → 301.
// - hops>0: req.secure (يحترم البروكسي الموثوق) يقرر — آمن.
// - الإعفاء المحلي/الخاص كما هو.
```

### الاختبارات (7)
تخطي خارج الإنتاج — hops=0: redirect للمباشر، ولا redirect مع أدلة بروكسي، ومرور للـhttps المباشر — hops=1: مرور للآمن وredirect لغيره — إعفاء localhost/الخاص — `trustProxy` تطبق القيم وغير الصالح → 0.

### الأثر
- نشر ينهي TLS عند بروكسي **يجب** أن يضبط `TRUST_PROXY_HOPS>0` وإلا لن يُجبر HTTPS للطلبات الموجّهة (fail-open موثق لمنع الـloop). مع hops مضبوط والبروكسي يمسح هيدرز العميل: الإجبار يعمل صح.

## أرقام الدفعة 2 (قبل/بعد)

| | قبل الدفعة 2 | بعد الدفعة 2 |
|---|---|---|
| سيرفر | 115/115 (5 ملفات) | **128/128** (6 ملفات: +13) |
| فرونت | 49/49 (2 ملفات) | **51/51** (3 ملفات: +2) |
| typecheck سيرفر | نظيف | نظيف |
| typecheck فرونت | نظيف | نظيف |
| lint فرونت | 0 أخطاء / 14 تحذيرا | 0 أخطاء / 14 تحذيرا |

الاختبارات الجديدة (13 سيرفر + 2 فرونت): proxy-loopback (1)، env (3)، collectedAmount-drift (1)، توكنات تغيير الباسورد (1 سيرفر)، https (7)، تخزين عميل الفرونت (2).

## `git diff --stat` (الدفعة 2)

البنود الخمسة في commits منفصلة على `security-hardening` (انظر `git log`). إجمالي الدفعة 2: ~15 ملفا (4 ملفات اختبار جديدة + كود). للإحصاء الدقيق: `git diff master..HEAD --stat`.

## متغيرات البيئة (الدفعة 2 — لا جديد)

لا متغيرات جديدة. تأكيد سلوك القائم: `NODE_ENV=''` = إنتاج، و`TRUST_PROXY_HOPS` تتحكم في `req.ip` (وبالتالي في الإعفاء المحلي والإجبار).

## أسئلة مفتوحة (تضاف للسابقة)

6. نشر TLS-terminating proxy مع `TRUST_PROXY_HOPS=0`: الإجبار يمرر الطلبات الموجّهة بلا redirect (fail-open موثق) — هل تقبل بهذا أم تُجبر hops>0 في الإنتاج؟
7. تحديث الملف في الفرونت لا يستدعي `updateProfile` من أي شاشة بعد — هل تريد ربطها بشاشة (مثلا الملف الشخصي) أم تُترك API جاهزا؟
8. فحص STALE_PREVIEW يقارن 12 حقلا ماليا ويتجاهل `updatedAt` عمدا — هل تريد إدراجه (أي تعديل أثناء التقفيل يُجهض) أم الإبقاء على التسامح مع التعديلات الوصفية؟