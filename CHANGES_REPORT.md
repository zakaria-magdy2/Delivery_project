# CHANGES_REPORT.md — المراجعة الأمنية والمالية

الفرع: `security-hardening` (6 commits منفصلة، commit لكل بند — انظر `git log master..HEAD`).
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
- الكنترولر كان سيحوّل الخطأ الجديد لـ400 — أُضيف تمرير `AppError` ليصل 409/Kود للفرونت.
- الفرونت: رسالة السيرفر كانت تصل أ
...[truncated 1859 chars]