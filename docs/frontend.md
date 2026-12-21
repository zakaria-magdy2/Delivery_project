# الفرونت إند (Frontend)

## 1. الأساسيات

- **الفريمورك**: React 19 + TypeScript 5.4 + Vite 8 (بناء `tsc && vite build`).
- **الستايل**: Tailwind CSS v4 (`@tailwindcss/postcss`) + `clsx`/`tailwind-merge` — لا مكتبة UI جاهزة، تصميم مخصص بخلفية `#f8f8f6` المميزة.
- **العربية/RTL**: `<html lang="ar" dir="rtl">` (`index.html`) + خط IBM Plex Sans Arabic من Google Fonts (`src/styles/index.css`).
- **الأيقونات**: `lucide-react`. **الجداول/الإكسل**: `exceljs` (تصدير فقط).
- **التوجيه (Routing)**: لا React Router — نظام تبويبات داخلي بحالة `currentTab` في الـhook الرئيسي (`src/hooks/useLogisticsData.ts:110-125` قائمة `VALID_TABS` محفوظة في `localStorage:sh_current_tab_v7`) + `Sidebar` للتنقل + `Header` للعناوين + تفاصيل عبر hash (`src/App.tsx`).

## 2. الصفحات (18) — `src/pages/*/`

| الصفحة | الملف | الوظيفة |
|---|---|---|
| لوحة الإحصائيات | `Dashboard/DashboardPage.tsx` | عدّادات الحالات + عرض المحصل/COD للمسلم |
| الشركات | `Companies/CompaniesPage.tsx` | CRUD الشركات + العمولة الثابتة |
| رفع البيك أب | `Pickup/PickupPage.tsx` | رفع إكسل + `ColumnMapper` للأعمدة + استلام مخزن |
| تحديث الحالات | `StatusUpdate/StatusUpdatePage.tsx` | تحديث جماعي (OK/OD/CR/CANCELLED/POSTPONED/FOLLOW) مع شرط المندوب لـOK/CR |
| البحث | `Search/SearchPage.tsx` | بحث شامل برقم/عميل/هاتف |
| الشيتات | `Sheets/SheetsPage.tsx` | إدارة شيتات المناديب + طباعة (`printService`) |
| تفاصيل الشيت | `SheetDetails/SheetDetailPage.tsx` | أوردرات شيت + `SheetDetailPanel` للتحديث الجماعي والنقل |
| شيتات غير محدثة | `UnupdatedSheets/UnupdatedSheetsPage.tsx` | شيتات بها OD لم تُحدث + متابعة المناديب |
| مرتجع المندوب | `CourierReturn/CourierReturnPage.tsx` | شيتات المندوب + تحديث ونقل (نفس `SheetDetailPanel`) |
| المناديب | `Couriers/CouriersPage.tsx` | CRUD المناديب + العمولة |
| خطوط السير | `Zones/ZonesPage.tsx` | إدارة المناطق |
| المرتجعات | `Returns/ReturnsPage.tsx` | المؤهلة → إنشاء معاملة → تنفيذ/إلغاء + السجل |
| الأرشيف | `Archive/ArchivePage.tsx` | COLLECTED والمرتجعات + تصدير إكسل (مالية مركزية) |
| تقفيل الشيتات | `SheetSettlement/SheetSettlementPage.tsx` | معاينة/تقفيل لكل (شيت+شركة) + شارة legacy v1 |
| كشف الحساب | `Accounting/AccountingPage.tsx` | تقرير فتري بتوقيت القاهرة + تفصيل الأوردرات (غير نهائي) |
| أداء الشركات | `Performance/PerformancePage.tsx` | مقاييس + نسب + ترتيبات + مستحقات المناديب |
| التصدير | `Export/ExportPage.tsx` | سحبة الأبديت وتصدير الإكسل |
| الدخول | `Login/LoginPage.tsx` | نموذج الدخول/التسجيل |
| تفاصيل الأوردر | `OrderDetails/OrderDetailsPage.tsx` | بيانات + مسار الرحلة (Audit Trail) |

## 3. الكومبوننتات — `src/components/`

- `common/UnifiedOrderTable.tsx` — جدول الأوردرات الموحد المستخدم في كل الشاشات.
- `common/SheetDetailPanel.tsx` — التحديث الجماعي من الشيت + النقل بين الشيتات (يستخدم في صفحتين).
- `common/ColumnMapper.tsx` — مطابقة أعمدة الإكسل المرفوع مع حقول النظام.
- `common/ErrorBoundary.tsx` — حدّ أخطاء حول كل صفحة في `App.tsx`.
- `layout/Sidebar.tsx` — التنقل بين التبويبات. `layout/Header.tsx` — العنوان + حالة الاتصال + خروج.

## 4. إدارة الحالة (State)

- **لا Redux/Zustand** — المصدر هو الـhook العملاق `src/hooks/useLogisticsData.ts` (~1270 سطرا): كل البيانات (orders, archiveOrders, companies, couriers, sheets, zones, currentUser, currentTab) + كل الـhandlers (CRUD/نقل/تقفيل/مرتجعات/تقارير/نسخ احتياطي). يُصدَّر عبر return واحد ويُستخدم في `App.tsx`.
- `src/contexts/AuthContext.tsx` — المستخدم + login/register/logout + تحقق التوكن عند التحميل + خروج تلقائي عند فشل التحديث.
- **وضعا التشغيل** (`src/config/dataMode.ts`): `VITE_DATA_MODE=server` (REST) أو `local` (الوضع الافتراضي — Electron/أوفلاين). كل handler يفرّع بين المسارين بنفس القواعد.
- **التخزين المحلي** (`src/services/dataRepository.ts`): مفاتيح `sh_orders_v7` / `sh_couriers_v7` / `sh_sheets_v7` / `sh_companies_v7` / `sh_current_user_v7` / `sh_archive_v7` / `sh_zones_v7` / `sh_settlements_v7` / `sh_returns_v7` + `api_access_token` / `api_refresh_token` / `api_user`.

## 5. الاتصال بالباك

- `src/services/apiClient.ts` — `fetch` مباشر (لا axios): base من `VITE_API_BASE_URL` (default `http://localhost:3001/api`)، حقن `Bearer` تلقائي، مهلة 10 ثوانٍ، إعادة محاولة واحدة بعد refresh تلقائي (مع منع السباق عبر `refreshPromise`)، ومسح التوكنات + إشعار خروج عند الفشل.
- طبقات رفيعة فوقه: `serverAuth.ts` (غير مستخدمة مباشرة — الدخول عبر apiClient)، `serverData.ts` (شركات/مناديب)، `serverOrders.ts` (أوردرات/شيتات + تحويل الاستجابات)، `serverReturns.ts`، `serverSettlements.ts`، `serverAccounting.ts`.
- **المالية محليا**: `src/services/finance.ts` (مرآة القواعد — المصدر Authoritative في السيرفر) + `settlementCalc.ts` (بلوكات التسوية المحلية) + parity tests تجبر التطابق.

## 6. المصادقة (فرونت)

دخول عبر `LoginPage` ← `AuthContext.login` ← `apiClient.login` (يخزن التوكنين + المستخدم في localStorage). `App.tsx` يعرض `LoginPage` لغير الموثقين في وضع السيرفر (غير واضح سلوك الوضع المحلي بدون دخول — انظر "أسئلة مفتوحة"). الخروج من `Header` (وضع السيرفر فقط). لا أدوار ظاهرة في الواجهة (التفويض في الباك).

## 7. الأخطاء والتحقق والتحميل

- كل صفحة: حالة `isLoading` (هيكل تحميل) + `feedback` (نجاح/خطأ) + `confirm()` قبل العمليات الخطرة + `playBeep` صوتي (`soundService.ts`).
- التحقق: `security/sanitizer.ts` (تنقية مدخلات/بوالص/هواتف/أرقام + escapeHtml) + `canUpdateStatus` (مصفوفة انتقالات) + شرط المندوب لـOK/CR + حد 200 لمعاملات الإرجاع.
- `ErrorBoundary` لكل صفحة + `main.tsx` يرمي عند غياب `#root`.

## 8. ملفات مساعدة

- `utils/constants.ts` (بيانات تجريبية + QUICK_NOTES) / `dateUtils.ts` (تواريخ عربية) / `orderStatus.ts` (ألوان/حروف الحالات) / `logger.ts`.
- `services/backupService.ts` (نسخ احتياطي JSON عبر Electron أو تنزيل) / `excelService.ts` (تصدير إكسل بالمالية المركزية) / `printService.ts` (طباعة شيت المندوب) / `soundService.ts` (beep).
- الاختبارات: `services/__tests__/dataRepository.test.ts` (41) + `services/__tests__/finance.test.ts` (8) — الإجمالي 49/49 خضراء.
