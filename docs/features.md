# الميزات (Features) — من الأول للآخر

## 1. دورة حياة الشحنة

استلام مخزن (`PickupPage` + `ColumnMapper`) ← ضرب على مندوب (شيت في `SheetsPage`) ← تحديث حالة (`StatusUpdatePage` أو `SheetDetailPanel`: OK/OD/CR/CANCELLED/POSTPONED/FOLLOW) ← تقفيل مالي (`SheetSettlementPage`) ← أرشيف (`ArchivePage`) أو إرجاع فيزيائي (`ReturnsPage`).

## 2. التقفيل المالي (Sheet Settlement)

- **فرونت**: `SheetSettlementPage.tsx` — عرض شيت أو شركة، معاينة البلوكات (عدادات FULL/شحن/جزئي/استبدال/CR/ملغي + المحصل + العمولات + الصافي + المكسب)، زر تقفيل لكل شركة، شارة "مغلقة" + شارة legacy v1.
- **باك**: `POST /settlements/preview` (قراءة) ← `settlementService.preview` ← `finance.ts`؛ و`POST /settlements/close` ← transaction واحدة: فحص تكرار لكل شيت + إنشاء سجل `v2` + قلب OK/CR→COLLECTED مع `previousStatus` + timeline. الفهرس الفريد NULL-safe يمنع سباق التكرار (409).
- **الداتا**: أوردرات (OK/CR غير متقفل) ← سجل `settlements` + `settlementId` على الأوردرات.

## 3. كشف الحساب اليومي/الفتري (Accounting)

- **فرونت**: `AccountingPage.tsx` — فلاتر (اليوم/أمس/7/30/شهر/سابق/سنة/مخصص) + فلتر شركة + بطاقات إجمالي + بطاقة لكل شركة قابلة للفتح على جدول أوردراتها (النتيجة/المحصل/العمولتان/المندوب المستحق/حالة التسوية/سبب الإدراج/مراجعة) + شارة "تقرير غير نهائي".
- **باك**: `POST /accounting/summary` ← `reportingService.accountingSummary` ← أوردرات `shippingDate` في نطاق القاهرة (`egyptTime.ts`) ← `computeOrderFinance` لكل أوردر ← تجميع لكل شركة. محليا: نفس الحساب عبر `finance.ts` في الـhook.
- **الداتا**: قراءة فقط — لا قيود جديدة ولا تعديل.

## 4. أداء الشركات (Performance)

- **فرونت**: `PerformancePage.tsx` — نفس الفلاتر + بطاقات (نجاح/CR/إلغاء/صافي/مكتب) + جدول مناديب (مكتسب/مدفوع=0/متبقي/شيتات) + 7 ترتيبات (الخمسة الإيجابية + CR/إلغاء كمراجعة).
- **باك**: `POST /performance/summary` ← نفس بيانات المحاسبة + نسب (`success/cr/cancel` بمقامات موثقة، `null` عند الصفر) + ترتيبات حتمية (كسر التعادل بالاسم).
- **ملاحظة**: لا دفتر مدفوعات — المدفوع صفر دائما (موثق كنقطة تمديد).

## 5. المرتجعات الفيزيائية (Returns)

- **فرونت**: `ReturnsPage.tsx` — قائمة المؤهلة (سبب + بوليصة) ← تحديد + سبب + إنشاء معاملة Pending ← تنفيذ (confirm) أو إلغاء + سجل منفصل Pending/History.
- **باك**: `GET /returns/eligible` (قراءة: CR/CANCELLED/OK-partial/COLLECTED/FOLLOW>3d + علامة النشط) ← `POST /returns` (تحقق السبب حسب الحالة + منع Pending مكرر قاعدة+خدمة) ← `complete` (قلب الأوردر الأصلي RETURNED_TO_SENDER + timeline، **بلا مساس بالتسوية**) ← `cancel` (تبقى في السجل).
- **الداتا**: صفوف `return_transactions` تشير للأوردر الأصلي (FK + RESTRICT) — لا أوردر مكرر أبدا.

## 6. النقل بين الشيتات/المناديب

- **فرونت**: `SheetDetailPanel` (نقل لشيت هدف مع إنشائه تلقائيا) + متابعة الشيتات غير المحدثة.
- **باك**: `POST /api/sheets/transfer` ← تحقق المصدر/الهدف + العضوية + منع المتقفل + **السماح قبل التسليم فقط (BL/OD/POSTPONED/FOLLOW)** ← نقل + مندوب الشيت الهدف + حالة OD + timeline. العمولة لاحقا للمسلِّم المسجل (`deliveredBy`).

## 7. الاستيراد الجماعي والنسخ الاحتياطي والتصدير

- **استيراد**: `POST /orders/bulk` (allowlist حقول + حل/إنشاء شركات + تجريد COLLECTED + تخطي المتقفل + لقطة مسلِّم)؛ ورفع الإكسل من `PickupPage`.
- **نسخ احتياطي**: `backupService.ts` (تصدير/استعادة JSON عبر Electron dialogs أو تنزيل المتصفح).
- **تصدير**: `excelService.ts` (أرشيف + مرتجعات بالمالية المركزية، بلا clamp)؛ **طباعة**: `printService.ts` (شيت المندوب HTML).

## 8. الإدارة والبحث والأرشيف

- CRUD شركات/مناديب/مناطق (`Companies/Couriers/ZonesPages`) مع منع حذف المرتبط بأوردرات.
- بحث شامل (`SearchPage`) + تفاصيل أوردر/شيت (مسار الرحلة) + لوحة إحصائيات (`DashboardPage` عدّادات فقط) + إدارة مستخدمين (تسجيل admin فقط).
