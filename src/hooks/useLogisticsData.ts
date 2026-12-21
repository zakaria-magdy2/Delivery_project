import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import type { OrderItem, CourierItem, SheetItem, CompanyItem, OrderStatus } from '../types';
import { DATA_MODE } from '../config/dataMode';
import {
  loadCompanies,
  loadOrders,
  loadCouriers,
  loadSheets,
  loadArchive,
  loadZones,
  loadSettlements,
  loadReturnTransactions,
  loadSupplies,
  loadCommissionHistory,
  saveCommissionHistory,
  loadClosures,
  saveClosures,
  loadPayments,
  savePayments,
  getSheetOrders,
  canDeleteCompanyLocal,
  canDeleteCourierLocal,
  saveCompanies,
  saveOrders,
  saveCouriers,
  saveSheets,
  saveArchive,
  saveZones,
  saveSettlements,
  saveSupplies,
  saveReturnTransactions,
  applicableReturnReasons,
  findLocalDuplicateSettlement,
  upsertSheets,
  bulkImportOrders,
  getCurrentUser,
  setCurrentUser,
  exportSnapshot,
  importSnapshot,
  resetAll,
} from '../services/dataRepository';
import { logger } from '../utils/logger';
import {
  serverLoadCompanies,
  serverSaveCompany,
  serverDeleteCompany,
  serverCompanyCommissionHistory,
  type CompanyCommissionHistoryEntry,
  serverLoadCouriers,
  serverSaveCourier,
  serverDeleteCourier,
} from '../services/serverData';
import {
  serverLoadOrders,
  serverLoadArchive,
  serverBulkCreateOrders,
  serverUpdateOrder,
  serverReactivateOrder,
  serverLoadSheets,
  serverCreateSheet,
  serverTransferOrders,
  serverGetSheetByNumber,
  serverDeleteSheet,
} from '../services/serverOrders';
import {
  serverPreviewSettlement,
  serverCloseSettlement,
  type SettlementPreview,
  type SettlementRecord,
} from '../services/serverSettlements';
import {
  serverEligibleSupplyOrders,
  serverPreviewSupply,
  serverCreateSupply,
  serverVoidSupply,
  type SupplyEligibleResult,
  type SupplyPreviewResult,
  type SupplyCreateResult,
} from '../services/serverCompanySupplies';
import {
  serverEligibleClosureOrders,
  serverPreviewClosure,
  serverCreateClosure,
  serverVoidClosure,
  serverCreatePayment,
  serverVoidPayment,
  serverClosureBalance,
  serverClosureAccount,
  serverClosureStatement,
  serverListClosures,
  type ClosureEligibleResult,
  type ClosureCreateResult,
  type ClosureStatementView,
  type StatementEventView,
  type PaymentCreateResult,
} from '../services/serverCompanyClosures';
import {
  serverCreateExchange,
  serverResolveExchange,
  serverLookupBill,
  serverListExchanges,
  type ExchangeLookupResult,
  type ExchangeReturnKind,
  type ExchangeReturnRecord,
} from '../services/serverExchanges';
import {
  serverFinanceLedger,
  type FinanceLedger,
} from '../services/serverFinanceLedger';
import {
  classifyLocalSupplyEligibility,
  toLocalSupplyLine,
  totalsOfLocalSupplyLines,
  resolveLocalPaymentState,
  localCompanyKey,
} from '../services/companySupplyCalc';
import {
  toLocalClosureLine,
  totalsOfClosureLines,
  groupsOfClosureLines,
  closureExclusionReason,
  computeClosureBalance,
  validateClosurePayment,
  type LocalClosureBalance,
} from '../services/companyClosureCalc';
import {
  serverFetchReturnEligible,
  serverCreateReturns,
  serverCompleteReturn,
  serverCancelReturn,
  serverListReturns,
  type BatchCompleteResult,
  type ReturnReason,
  type ReturnTransactionRecord,
  type ReturnEligibleEntry,
} from '../services/serverReturns';
import {
  filterSettlementOrders,
  computeCompanyBlocks,
  sumTotals,
  type SettlementScopeInput,
} from '../services/settlementCalc';
import {
  serverAccountingSummary,
  serverPerformanceSummary,
  type AccountingSummary,
  type PerformanceSummary,
  type ReportFilter,
} from '../services/serverAccounting';
import {
  computeOrderFinance,
  aggregateCompanyFinance,
  groupOrdersByCompany,
  buildPerformance,
} from '../services/finance';
import {
  DEFAULT_COMPANIES,
  DEFAULT_COURIERS,
  DEFAULT_ORDERS,
  DEFAULT_SHEETS,
  DEFAULT_USERS,
  DEFAULT_ZONES,
} from '../utils/constants';
import { withTimeout } from '../utils/async';

// سقف الإقلاع الكلي: مجموع أسوأ الحالات المتوازية (طلب 10ث + تجديد 10ث +
// إعادة 10ث) بهامش — بعده سقوط للكاش المحلي بدلا من الدوران للأبد
const BOOT_TIMEOUT_MS = 45000;
import { getTodayDateStr, formatArabicDateTime, getCairoTodayDateStr } from '../utils/dateUtils';

// Debounced save hook — saves to localStorage after 500ms of no changes
function useDebouncedSave<T>(data: T, saveFn: (d: T) => void, delay = 500) {
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    timeoutRef.current = setTimeout(() => saveFn(data), delay);
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, [data, saveFn, delay]);
}
import { playBeep } from '../services/soundService';
import { saveBackup, readBackupFile } from '../services/backupService';

const VALID_TABS = [
  'dashboard',
  'companies',
  'pickup',
  'status_update',
  'search',
  'sheets',
  'unupdated_sheets',
  'courier_return',
  'couriers',
  'zones',
  'returns',
  'archive',
  'financial_settlement',
  'accounting',
  'performance',
  'export_excel',
];

const TAB_STORAGE_KEY = 'sh_current_tab_v7';

function loadSavedTab(): string {
  try {
    const saved = localStorage.getItem(TAB_STORAGE_KEY);
    return saved && VALID_TABS.includes(saved) ? saved : 'dashboard';
  } catch {
    return 'dashboard';
  }
}

export const useLogisticsData = () => {
  // الصفحة الحالية محفوظة — التحديث يعيدك لنفس الصفحة
  const [currentTab, setCurrentTab] = useState<string>(() => loadSavedTab());
  const [orderDetailsId, setOrderDetailsId] = useState<string | null>(null);
  const [sheetDetailsNumber, setSheetDetailsNumber] = useState<string | null>(null);
  const [prevTab, setPrevTab] = useState<string>('dashboard');

  const [companies, setCompanies] = useState<CompanyItem[]>(() => {
    const saved = loadCompanies();
    return saved.length > 0 ? saved : DEFAULT_COMPANIES;
  });

  const [orders, setOrders] = useState<OrderItem[]>(() => {
    const saved = loadOrders();
    return saved.length > 0 ? saved : DEFAULT_ORDERS;
  });

  const [couriers, setCouriers] = useState<CourierItem[]>(() => {
    const saved = loadCouriers();
    return saved.length > 0 ? saved : DEFAULT_COURIERS;
  });

  const [sheets, setSheets] = useState<SheetItem[]>(() => {
    const saved = loadSheets();
    return saved.length > 0 ? saved : DEFAULT_SHEETS;
  });

  const [archiveOrders, setArchiveOrders] = useState<OrderItem[]>(() => loadArchive());

  // خطوط السير — تدار من المستخدم وتحفظ محليا على الجهاز
  const [zones, setZones] = useState<string[]>(() => {
    const saved = loadZones();
    return saved.length > 0 ? saved : DEFAULT_ZONES;
  });

  const [currentUser, setCurrentUserState] = useState<string>(() => getCurrentUser());

  const [isDataLoading, setIsDataLoading] = useState(() => DATA_MODE === 'server');

  // Server mode: load data from API on mount
  useEffect(() => {
    if (DATA_MODE !== 'server') return;

    const loadFromServer = async () => {
      try {
        // ضمان صارم: مهما حدث في الشبكة، الإقلاع ينتهي (بيانات أو كاش) ولا يدور للأبد
        const [serverCompanies, serverCouriers, serverOrdersResult, serverSheets, serverArchive] =
          await withTimeout(
            Promise.all([
              serverLoadCompanies(),
              serverLoadCouriers(),
              serverLoadOrders(),
              serverLoadSheets(),
              serverLoadArchive(),
            ]),
            BOOT_TIMEOUT_MS,
            'تحميل البيانات الأولية من السيرفر'
          );

        // نجاح الاتصال = السيرفر مصدر الحقيقة: نعتمد بياناته حتى لو فارغة.
        // القائمة الفارغة المشروعة (مثل ما بعد تصفير البيانات) يجب أن تمسح
        // الكاش المحلي — السقوط للكاش يكون فقط عند فشل الاتصال (catch أدناه).
        setCompanies(serverCompanies);
        setCouriers(serverCouriers);
        setOrders(serverOrdersResult.data);
        setSheets(serverSheets);
        setArchiveOrders(serverArchive);
      } catch (err) {
        logger.warn('Failed to load data from server, falling back to local storage cache:', err);
        const localOrders = loadOrders();
        if (localOrders.length > 0) setOrders(localOrders);
        const localCompanies = loadCompanies();
        if (localCompanies.length > 0) setCompanies(localCompanies);
        const localCouriers = loadCouriers();
        if (localCouriers.length > 0) setCouriers(localCouriers);
        const localSheets = loadSheets();
        if (localSheets.length > 0) setSheets(localSheets);
        const localArchive = loadArchive();
        if (localArchive.length > 0) setArchiveOrders(localArchive);
      } finally {
        setIsDataLoading(false);
      }
    };

    loadFromServer();
  }, []);

  // Save to localStorage as a cache and for offline/local resilience
  useDebouncedSave(companies, saveCompanies);
  useDebouncedSave(orders, saveOrders);
  useDebouncedSave(couriers, saveCouriers);
  useDebouncedSave(sheets, saveSheets);
  useDebouncedSave(archiveOrders, saveArchive);
  useDebouncedSave(zones, saveZones);

  const handleSelectUser = (user: string) => {
    setCurrentUserState(user);
    setCurrentUser(user);
  };

  const handleBackup = useCallback(async () => {
    const snap = exportSnapshot();
    const payload = JSON.stringify(snap, null, 2);
    const filename = `نسخة_احتياطية_${getTodayDateStr()}.json`;
    await saveBackup(payload, filename);
  }, []);

  const handleRestore = useCallback(async (file?: File) => {
    if (DATA_MODE === 'server') {
      alert(
        'في وضع السيرفر، استعادة النسخة الاحتياطية تؤثر فقط على البيانات المحلية. أعد تحميل الصفحة للحصول على بيانات السيرفر.'
      );
      return;
    }
    try {
      const res = await readBackupFile(file);
      if (res.canceled || !res.data) return;
      const parsed = JSON.parse(res.data);
      const result = importSnapshot(parsed);
      if (!result.ok) {
        alert(result.message);
        return;
      }
      setCompanies(loadCompanies());
      setOrders(loadOrders());
      setCouriers(loadCouriers());
      setSheets(loadSheets());
      setArchiveOrders(loadArchive());
      setZones(loadZones());
      alert(result.message);
      playBeep('success');
    } catch (e) {
      logger.error('Failed to restore backup', e);
      alert('تعذر قراءة ملف النسخة الاحتياطية');
    }
  }, []);

  const openDetails = (id: string) => {
    const isElectron = typeof window !== 'undefined' && window.electronAPI;
    if (isElectron) {
      setPrevTab(currentTab);
      setOrderDetailsId(id);
      setSheetDetailsNumber(null);
    } else {
      window.open(`#/order/${id}`, '_blank');
    }
  };

  const closeDetails = () => {
    setOrderDetailsId(null);
    setSheetDetailsNumber(null);
    setCurrentTab(prevTab);
  };

  const detailOrders = useMemo(() => [...archiveOrders, ...orders], [archiveOrders, orders]);

  // الأوردرات المؤهلة للإرجاع — نفس قواعد السيرفر محليا (قراءة فقط، لا تنشئ شيئا)
  const getLocalReturnEligible = useCallback(() => {
    const pool = [...orders, ...archiveOrders];
    const seen = new Map<string, OrderItem>();
    for (const o of pool) {
      if (!seen.has(o.id)) seen.set(o.id, o);
    }
    const out: Array<{ order: OrderItem; reasons: ReturnReason[]; followOverdue: boolean }> = [];
    for (const o of seen.values()) {
      if (o.status === 'RETURNED_TO_SENDER') continue;
      // نفس قواعد السيرفر حرفيا عبر المساعد المشترك
      const reasons = applicableReturnReasons(o) as ReturnReason[];
      if (reasons.length === 0) continue;
      out.push({ order: o, reasons, followOverdue: reasons.includes('FOLLOW_OVER_3_DAYS') });
    }
    return out;
  }, [orders, archiveOrders]);

  const fetchReturnEligible = useCallback(async (): Promise<ReturnEligibleEntry[]> => {
    if (DATA_MODE === 'server') {
      return serverFetchReturnEligible();
    }
    return getLocalReturnEligible().map(e => ({
      order: {
        id: e.order.id,
        waybill: e.order.waybill,
        customerName: e.order.customerName,
        phone: e.order.phone,
        companyId: e.order.companyId || null,
        companyName: e.order.companyName,
        courierName: e.order.courierName || null,
        sheetNumber: e.order.sheetNumber || null,
        status: e.order.status,
        subStatus: e.order.subStatus || null,
        codAmount: e.order.codAmount,
        collectedAmount: e.order.collectedAmount ?? null,
      },
      reasons: e.reasons,
      followOverdue: e.followOverdue,
      hasActiveReturn: loadReturnTransactions().some(r => r.orderId === e.order.id && r.status === 'Pending'),
    }));
  }, [getLocalReturnEligible]);

  const fetchReturnTransactions = useCallback(async (): Promise<ReturnTransactionRecord[]> => {
    if (DATA_MODE === 'server') {
      return serverListReturns();
    }
    return loadReturnTransactions().map(r => ({ ...r }) as ReturnTransactionRecord);
  }, []);

  // نقل أوردر منشور إلى الأرشيف محليا بعد التنفيذ على السيرفر (بدون أي تكرار)
  const moveReturnedToArchive = useCallback(
    (orderIds: string[], by: string) => {
      const today = getTodayDateStr();
      const timeStr = formatArabicDateTime();
      const idSet = new Set(orderIds);

      const moved: OrderItem[] = [];
      const remaining = orders.filter(o => {
        if (!idSet.has(o.id)) return true;
        moved.push({
          ...o,
          previousStatus: o.status,
          status: 'RETURNED_TO_SENDER' as const,
          returnedDate: today,
          returnedAt: timeStr,
          returnedBy: by,
          returnedToCompany: true,
          timeline: [
            ...(o.timeline || []),
            {
              title: 'إرجاع الشحنة للشركة الراسلة',
              time: timeStr,
              user: by,
              notes: `تم تنفيذ الإرجاع — الأوردر الأصلي [${o.waybill}]`,
            },
          ],
        });
        return false;
      });
      const movedArchive = archiveOrders
        .filter(o => idSet.has(o.id))
        .map(o => ({
          ...o,
          previousStatus: o.status,
          status: 'RETURNED_TO_SENDER' as const,
          returnedDate: today,
          returnedAt: timeStr,
          returnedBy: by,
          returnedToCompany: true,
        }));

      setOrders(remaining);
      saveOrders(remaining);
      setArchiveOrders(prev => {
        const combined = [...moved, ...movedArchive, ...prev];
        const seen = new Set<string>();
        const deduped = combined.filter(item => {
          if (seen.has(item.id)) return false;
          seen.add(item.id);
          return true;
        });
        saveArchive(deduped);
        return deduped;
      });
      playBeep('success');
    },
    [orders, archiveOrders]
  );

  const handleCreateReturnTransactions = useCallback(
    async (orderIds: string[], reason: ReturnReason, notes?: string): Promise<ReturnTransactionRecord[]> => {
      if (DATA_MODE === 'server') {
        try {
          return await serverCreateReturns(orderIds, reason, notes);
        } catch (err) {
          logger.error('Failed to create return transactions:', err);
          playBeep('error');
          throw err;
        }
      }
      const pool = [...orders, ...archiveOrders];
      const existing = loadReturnTransactions();
      const created: ReturnTransactionRecord[] = [];
      const now = new Date().toISOString();
      for (const oid of orderIds) {
        const o = pool.find(x => x.id === oid);
        if (!o) throw new Error('الأوردر غير موجود');
        // نفس تحقق السيرفر: السبب يجب أن ينطبق على حالة الأوردر الحالية
        const allowed = applicableReturnReasons(o) as string[];
        if (!allowed.includes(reason)) {
          throw new Error(`البوليصة [${o.waybill}] غير مؤهلة للإرجاع بهذا السبب في حالتها الحالية`);
        }
        if (existing.some(r => r.orderId === oid && r.status === 'Pending')) {
          throw new Error(`البوليصة [${o.waybill}] لها معاملة إرجاع نشطة بالفعل`);
        }
        created.push({
          id: `rt-${Date.now()}-${oid}`,
          orderId: oid,
          companyId: o.companyId || null,
          companyName: o.companyName,
          sheetNumber: o.sheetNumber || null,
          courierId: o.courierId || null,
          courierName: o.courierName || null,
          reason,
          status: 'Pending',
          selectedAt: now,
          createdAt: now,
          createdBy: currentUser,
          notes: notes || null,
        });
      }
      saveReturnTransactions([...created.map(c => ({ ...c })), ...existing]);
      playBeep('success');
      return created;
    },
    [orders, archiveOrders, currentUser]
  );

  const handleCompleteReturn = useCallback(
    async (id: string): Promise<void> => {
      if (DATA_MODE === 'server') {
        try {
          const rec = await serverCompleteReturn(id);
          if (rec.orderId) moveReturnedToArchive([rec.orderId], currentUser);
          return;
        } catch (err) {
          logger.error('Failed to complete return:', err);
          playBeep('error');
          throw err;
        }
      }
      const existing = loadReturnTransactions();
      const rec = existing.find(r => r.id === id);
      if (!rec) throw new Error('معاملة الإرجاع غير موجودة');
      if (rec.status !== 'Pending') throw new Error('هذه المعاملة ليست نشطة ولا يمكن تنفيذها');
      const now = new Date().toISOString();
      saveReturnTransactions(
        existing.map(r =>
          r.id === id ? { ...r, status: 'Returned' as const, returnedAt: now, returnedBy: currentUser } : r
        )
      );
      moveReturnedToArchive([rec.orderId], currentUser);
    },
    [currentUser, moveReturnedToArchive]
  );

  const handleCancelReturn = useCallback(
    async (id: string): Promise<void> => {
      if (DATA_MODE === 'server') {
        try {
          await serverCancelReturn(id);
          return;
        } catch (err) {
          logger.error('Failed to cancel return:', err);
          playBeep('error');
          throw err;
        }
      }
      const existing = loadReturnTransactions();
      const rec = existing.find(r => r.id === id);
      if (!rec) throw new Error('معاملة الإرجاع غير موجودة');
      if (rec.status !== 'Pending') throw new Error('لا يمكن إلغاء معاملة غير نشطة');
      const now = new Date().toISOString();
      saveReturnTransactions(
        existing.map(r =>
          r.id === id ? { ...r, status: 'Cancelled' as const, cancelledAt: now, cancelledBy: currentUser } : r
        )
      );
    },
    [currentUser]
  );

  // التنفيذ الجماعي — نجاح جزئي مسموح: كل معاملة ذرية لوحدها،
  // والناجح فقط يُؤرشف، والفاشل يبقى معلقا ويُعاد مع سبب فشله
  const handleCompleteReturns = useCallback(
    async (ids: string[]): Promise<BatchCompleteResult> => {
      const succeeded: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      for (const id of [...new Set(ids)]) {
        try {
          await handleCompleteReturn(id);
          succeeded.push(id);
        } catch (err) {
          failed.push({ id, error: err instanceof Error ? err.message : 'خطأ غير معروف' });
        }
      }
      return { succeeded, failed };
    },
    [handleCompleteReturn]
  );

  // معاينة التقفيل — محسوبة في السيرفر، ومحليا عند غيابه
  const handlePreviewSettlement = useCallback(
    async (input: SettlementScopeInput): Promise<SettlementPreview> => {
      if (DATA_MODE === 'server') {
        return serverPreviewSettlement(input);
      }
      const pool = filterSettlementOrders(orders, input);
      const blocks = computeCompanyBlocks(pool, companies, couriers);
      const localRecords = loadSettlements();
      const scopeSheets = [
        ...new Set([
          ...(input.sheetNumbers || []),
          ...(input.sheetNumber ? [input.sheetNumber] : []),
          ...pool.map(o => o.sheetNumber).filter(Boolean),
        ]),
      ] as string[];
      for (const rec of localRecords) {
        const sn = String(rec.sheetNumber || '');
        if (!scopeSheets.includes(sn)) continue;
        if (input.companyId && String(rec.companyId || '') !== input.companyId) continue;
        if (!input.companyId && input.companyName && String(rec.companyName) !== input.companyName) continue;
        const already = blocks.some(
          b => b.companyName === String(rec.companyName) && b.sheetNumbers.includes(sn)
        );
        if (already) continue;
        blocks.push({
          companyId: (rec.companyId as string) || null,
          companyName: String(rec.companyName || ''),
          sheetNumbers: [sn],
          orderIds: [],
          orders: [],
          ordersCount: 0,
          fullCount: 0,
          shippingOnlyCount: 0,
          partialCount: 0,
          exchangeCount: 0,
          crCount: 0,
          cancelledCount: 0,
          commissionableCount: 0,
          collectedTotal: 0,
          companyCommissionTotal: 0,
          courierPayoutsTotal: 0,
          companyDue: 0,
          officeNet: 0,
          reviewCount: 0,
          couriers: [],
          isFullyClosed: true,
        });
      }
      const withStatus = blocks.map(b => {
        const rec = localRecords.find(
          r =>
            b.sheetNumbers.some(sn => String(r.sheetNumber) === sn) && String(r.companyName) === b.companyName
        );
        return {
          ...b,
          closedRecord: (rec as Record<string, unknown> | undefined) ?? null,
          isFullyClosed: !!rec && b.ordersCount === 0,
        };
      });
      return { companies: withStatus, totals: sumTotals(withStatus) };
    },
    [orders, companies, couriers]
  );

  const applySettledLocally = useCallback(
    (settledIds: Set<string>, settlementIdByOrder: Map<string, string>) => {
      const timeStr = formatArabicDateTime();
      const settledItemsToArchive: OrderItem[] = [];

      orders.forEach(o => {
        if (settledIds.has(o.id)) {
          const collected = o.collectedAmount ?? 0;
          settledItemsToArchive.push({
            ...o,
            previousStatus: o.status,
            status: 'COLLECTED' as OrderStatus,
            settledAt: timeStr,
            settledBy: currentUser,
            settlementId: settlementIdByOrder.get(o.id),
            timeline: [
              ...(o.timeline || []),
              {
                title: 'توريد وتصفية الحساب للشركة (COLLECTED)',
                time: timeStr,
                user: currentUser,
                notes: `تم توريد وتصفية الحساب مع الشركة الراسلة (${o.companyName}) بمبلغ محصل (${collected} ج.م) ونقل الشحنة للأرشيف`,
              },
            ],
          });
        }
      });

      if (settledItemsToArchive.length === 0) return;

      // 1. Remove from active orders in the branch/system
      setOrders(prevOrders => {
        const remainingOrders = prevOrders.filter(o => !settledIds.has(o.id));
        saveOrders(remainingOrders);
        return remainingOrders;
      });

      // 2. Add to archiveOrders (archived settled shipments)
      setArchiveOrders(prevArchive => {
        const newArchive = [...settledItemsToArchive, ...prevArchive];
        saveArchive(newArchive);
        return newArchive;
      });

      playBeep('success');
    },
    [currentUser, orders]
  );

  // تقفيل شركة داخل شيتات — سجل مستقل لكل (شيت + شركة)، يمنع التكرار
  const handleCloseCompanySettlement = useCallback(
    async (input: {
      sheetNumbers: string[];
      companyId?: string;
      companyName?: string;
    }): Promise<{
      records: SettlementRecord[];
      settledOrderIds: string[];
      results: Array<{ sheetNumber: string; records: SettlementRecord[]; settledOrderIds: string[] }>;
      errors: Array<{ sheetNumber: string; error: string; code: string }>;
    }> => {
      if (DATA_MODE === 'server') {
        try {
          const result = await serverCloseSettlement({
            sheetNumbers: input.sheetNumbers,
            companyId: input.companyId,
            companyName: input.companyName,
          });
          const recByOrder = new Map<string, string>();
          for (const rec of result.records) {
            for (const oid of rec.orderIds) recByOrder.set(oid, rec.id);
          }
          applySettledLocally(new Set(result.settledOrderIds), recByOrder);
          return result;
        } catch (err) {
          logger.error('Failed to close company settlement:', err);
          playBeep('error');
          throw err;
        }
      }

      // Local mode: same rules, records kept on device
      const pool = filterSettlementOrders(orders, input);
      if (pool.length === 0) {
        const localRecords = loadSettlements();
        const dup = localRecords.some(
          r =>
            input.sheetNumbers.includes(String(r.sheetNumber)) &&
            (input.companyId ? String(r.companyId) === input.companyId : true) &&
            (!input.companyName || String(r.companyName) === input.companyName)
        );
        playBeep('error');
        throw new Error(
          dup
            ? 'تم تقفيل هذه الشركة لهذا الشيت من قبل — لا يمكن التقفيل مرتين'
            : 'لا توجد أوردرات مؤهلة للتقفيل في النطاق المحدد'
        );
      }
      const blocks = computeCompanyBlocks(pool, companies, couriers);
      const timeStr = formatArabicDateTime();
      const existing = loadSettlements();
      // منع التكرار المحلي لنفس (شيت + شركة) — يطابق سلوك السيرفر
      for (const b of blocks) {
        const dup = findLocalDuplicateSettlement(existing, b.sheetNumbers, b.companyId, b.companyName);
        if (dup) {
          playBeep('error');
          throw new Error('تم تقفيل هذه الشركة لهذا الشيت من قبل — لا يمكن التقفيل مرتين');
        }
      }
      const newRecords: SettlementRecord[] = blocks.flatMap(b =>
        b.sheetNumbers.map((sn, i) => {
          const inSheet = pool.filter(o => o.sheetNumber === sn && b.orderIds.includes(o.id));
          const sub = computeCompanyBlocks(inSheet, companies, couriers)[0];
          const body = sub || b;
          return {
            id: `st-${Date.now()}-${i}`,
            sheetNumber: sn,
            companyId: b.companyId,
            companyName: b.companyName,
            orderIds: body.orderIds,
            ordersCount: body.ordersCount,
            collectedTotal: body.collectedTotal,
            companyCommissionTotal: body.companyCommissionTotal,
            courierPayoutsTotal: body.courierPayoutsTotal,
            companyDue: body.companyDue,
            officeNet: body.officeNet,
            couriers: body.couriers,
            // لقطة مالية كل أوردر (لتقارير لاحقة لا تنحرف بتغير الأسعار)
            ordersSnapshot: (body.orders || []).map(o => ({
              id: o.id,
              waybill: o.waybill,
              customerName: o.customerName,
              phone: o.phone,
              codAmount: o.codAmount,
              collectedAmount: o.collectedAmount,
              status: o.status,
              subStatus: o.subStatus,
              courierName: o.courierName,
              sheetNumber: o.sheetNumber,
              outcome: o.outcome,
              collected: o.collected,
              companyCommission: o.companyCommission,
              courierCommission: o.courierCommission,
              attributedCourierId: o.attributedCourierId,
              attributedCourierName: o.attributedCourierName,
              inclusionReason: o.inclusionReason,
              isSettled: true,
              needsReview: o.needsReview,
            })),
            closedBy: currentUser,
            closedAt: timeStr,
          };
        })
      );
      saveSettlements([...newRecords.map(r => ({ ...r })), ...existing]);
      const recByOrder = new Map<string, string>();
      for (const rec of newRecords) {
        for (const oid of rec.orderIds) recByOrder.set(oid, rec.id);
      }
      applySettledLocally(new Set(pool.map(o => o.id)), recByOrder);
      return { records: newRecords, settledOrderIds: pool.map(o => o.id), results: [], errors: [] };
    },
    [orders, companies, couriers, currentUser, applySettledLocally]
  );

  // ===================== توريد الشركة (متحصلات مختارة، شيتات متعددة) =====================

  // تعليم المورَّد محليا (COLLECTED + supplyId) ونقله للأرشيف — مرآة applySettledLocally
  const applySuppliedLocally = useCallback(
    (suppliedIds: Set<string>, supplyId: string, companyName: string) => {
      const timeStr = formatArabicDateTime();
      const suppliedToArchive: OrderItem[] = [];
      orders.forEach(o => {
        if (suppliedIds.has(o.id)) {
          suppliedToArchive.push({
            ...o,
            previousStatus: o.status,
            status: 'COLLECTED' as OrderStatus,
            settledAt: timeStr,
            settledBy: currentUser,
            supplyId,
            timeline: [
              ...(o.timeline || []),
              {
                title: 'توريد الشركة (COLLECTED)',
                time: timeStr,
                user: currentUser,
                notes: `تم توريد متحصلات الشحنة للشركة (${companyName}) ضمن التوريد [${supplyId.slice(-6)}] ونقلها للأرشيف`,
              },
            ],
          });
        }
      });
      if (suppliedToArchive.length === 0) return;
      setOrders(prevOrders => {
        const remaining = prevOrders.filter(o => !suppliedIds.has(o.id));
        saveOrders(remaining);
        return remaining;
      });
      setArchiveOrders(prevArchive => {
        const next = [...suppliedToArchive, ...prevArchive];
        saveArchive(next);
        return next;
      });
      playBeep('success');
    },
    [currentUser, orders]
  );

  // عكس الإلغاء محليا: إعادة الأوردرات من الأرشيف للتشغيل بحالة OK
  const applySupplyVoidLocally = useCallback(
    (orderIds: string[]) => {
      const ids = new Set(orderIds);
      if (ids.size === 0) return;
      const timeStr = formatArabicDateTime();
      const restored: OrderItem[] = [];
      setArchiveOrders(prevArchive => {
        const kept: OrderItem[] = [];
        for (const o of prevArchive) {
          if (ids.has(o.id)) {
            restored.push({
              ...o,
              previousStatus: 'COLLECTED',
              status: 'OK' as OrderStatus,
              supplyId: undefined,
              timeline: [
                ...(o.timeline || []),
                { title: 'إلغاء توريد الشركة', time: timeStr, user: currentUser, notes: 'أُعيدت الشحنة للتشغيل بعد إلغاء التوريد' },
              ],
            });
          } else {
            kept.push(o);
          }
        }
        saveArchive(kept);
        return kept;
      });
      if (restored.length > 0) {
        setOrders(prevOrders => {
          const next = [...restored, ...prevOrders];
          saveOrders(next);
          return next;
        });
      }
    },
    [currentUser]
  );

  const assertLocalSupplyable = useCallback(
    (ids: string[], pool: OrderItem[]): OrderItem[] => {
      const byId = new Map(pool.map(o => [o.id, o]));
      const missing = ids.filter(id => !byId.has(id));
      if (missing.length > 0) throw new Error(`أوردرات غير موجودة: ${missing.length} — راجع التحديد`);
      const found = ids.map(id => byId.get(id)!);
      const keys = new Set(found.map(o => localCompanyKey(o)));
      if (keys.size > 1) throw new Error('التوريد الواحد لشركة واحدة فقط — التحديد يشمل أكثر من شركة');
      const bad: string[] = [];
      const badCodes = new Set<string>();
      for (const o of found) {
        const e = classifyLocalSupplyEligibility(o);
        if (!e.eligible) {
          bad.push(`[${o.waybill}: ${e.reason}]`);
          badCodes.add(e.code);
        }
      }
      if (bad.length > 0) {
        const code = badCodes.size === 1 ? [...badCodes][0] : 'NOT_ELIGIBLE';
        throw new Error(`أوردرات غير مؤهلة للتوريد (${bad.length}) [${code}]: ${bad.slice(0, 5).join('، ')}${bad.length > 5 ? '…' : ''}`);
      }
      return found;
    },
    []
  );

  const handleEligibleSupplyOrders = useCallback(
    async (input: { companyId?: string; companyName?: string }): Promise<SupplyEligibleResult> => {
      if (DATA_MODE === 'server') {
        return serverEligibleSupplyOrders(input);
      }
      const pool = orders.filter(
        o =>
          o.status === 'OK' &&
          !o.supplyId &&
          !o.settlementId &&
          (input.companyId ? o.companyId === input.companyId : true) &&
          (!input.companyId && input.companyName ? o.companyName === input.companyName : true)
      );
      const lines = pool
        .filter(o => classifyLocalSupplyEligibility(o).eligible)
        .map(o => toLocalSupplyLine(o, companies, couriers));
      const first = pool[0];
      return {
        companyId: first?.companyId || input.companyId || null,
        companyName: input.companyName || first?.companyName || '',
        orders: lines,
        totals: totalsOfLocalSupplyLines(lines),
      };
    },
    [orders, companies, couriers]
  );

  const handlePreviewSupply = useCallback(
    async (orderIds: string[]): Promise<SupplyPreviewResult> => {
      if (DATA_MODE === 'server') {
        return serverPreviewSupply(orderIds);
      }
      const ids = [...new Set(orderIds.map(s => String(s).trim()).filter(Boolean))].sort();
      if (ids.length === 0) throw new Error('اختر أوردرا واحدا على الأقل');
      if (ids.length > 200) throw new Error('الحد الأقصى 200 أوردر في التوريد الواحد');
      const found = assertLocalSupplyable(ids, [...orders, ...archiveOrders]);
      const lines = found.map(o => toLocalSupplyLine(o, companies, couriers));
      return {
        companyId: found[0].companyId || null,
        companyName: found[0].companyName,
        orders: lines,
        totals: totalsOfLocalSupplyLines(lines),
      };
    },
    [orders, archiveOrders, companies, couriers, assertLocalSupplyable]
  );

  const handleCreateSupply = useCallback(
    async (input: {
      orderIds: string[];
      amountReceived?: number;
      discrepancyReason?: string;
      notes?: string;
      closureId?: string;
    }): Promise<SupplyCreateResult> => {
      if (DATA_MODE === 'server') {
        try {
          const result = await serverCreateSupply(input);
          applySuppliedLocally(
            new Set(result.suppliedOrderIds),
            String((result.supply as Record<string, unknown>).id),
            String((result.supply as Record<string, unknown>).companyName || '')
          );
          return result;
        } catch (err) {
          logger.error('Failed to create company supply:', err);
          playBeep('error');
          throw err;
        }
      }
      const ids = [...new Set((input.orderIds || []).map(s => String(s).trim()).filter(Boolean))].sort();
      if (ids.length === 0) throw new Error('اختر أوردرا واحدا على الأقل');
      if (ids.length > 200) throw new Error('الحد الأقصى 200 أوردر في التوريد الواحد');
      const found = assertLocalSupplyable(ids, orders);
      // التوريد محليا من النشط فقط — المورَّد ينتقل للأرشيف فورا (أحادي الكاتب، ذري عمليا)
      const lines = found.map(o => toLocalSupplyLine(o, companies, couriers));
      const proceedsTotal = totalsOfLocalSupplyLines(lines).proceedsTotal;
      if (input.amountReceived !== undefined && (!Number.isFinite(input.amountReceived) || input.amountReceived < 0)) {
        throw new Error('المبلغ المستلم يجب أن يكون رقما موجبا');
      }
      const pay = resolveLocalPaymentState(proceedsTotal, input.amountReceived);
      if (pay.paymentState !== 'FULL' && !(input.discrepancyReason || '').trim()) {
        playBeep('error');
        throw new Error('المبلغ المستلم يختلف عن مجموع المتحصلات — سبب الاختلاف مطلوب ولا يُخفى الفرق');
      }
      const t = totalsOfLocalSupplyLines(lines);
      const closureId = (input.closureId || '').trim() || null;
      if (closureId) {
        const closure = loadClosures().find(r => String(r.id) === closureId);
        if (!closure) throw new Error('سجل الإقفال المرتبط غير موجود');
        if (String(closure.status) !== 'Open') {
          throw new Error('لا يمكن الربط بإقفال ملغي — الإقفالات السارية فقط');
        }
        const outsiders = found.filter(o => o.closureId !== closureId);
        if (outsiders.length > 0) {
          throw new Error(
            `التوريد المرتبط بإقفال يتطلب أن تكون كل الأوردرات أعضاء فيه — خارج الإقفال: ${outsiders.map(o => o.waybill).join('، ')}`
          );
        }
      }
      const record: Record<string, unknown> = {
        id: `sp-${Date.now()}`,
        companyId: found[0].companyId || null,
        companyName: found[0].companyName,
        supplyDate: getCairoTodayDateStr(),
        sheetNumbersJson: JSON.stringify(t.sheetNumbers),
        orderIdsJson: JSON.stringify(ids),
        ordersCount: t.ordersCount,
        proceedsTotal: t.proceedsTotal,
        commissionAccruedTotal: t.commissionAccruedTotal,
        courierPayableTotal: t.courierPayableTotal,
        amountReceived: pay.amountReceived,
        difference: pay.difference,
        paymentState: pay.paymentState,
        discrepancyReason: pay.paymentState !== 'FULL' ? (input.discrepancyReason || '').trim() : undefined,
        ordersJson: JSON.stringify(
          lines.map(l => ({
            id: l.id,
            waybill: l.waybill,
            outcome: l.outcome,
            proceeds: l.proceeds,
            commissionEntitlement: l.commissionEntitlement,
            courierPayable: l.courierPayable,
            attributedCourierId: l.attributedCourierId,
            attributedCourierName: l.attributedCourierName,
            status: l.status,
            subStatus: l.subStatus,
            sheetNumber: l.sheetNumber,
          }))
        ),
        status: 'Completed',
        closureId,
        createdBy: currentUser,
        createdAt: new Date().toISOString(),
        notes: input.notes,
      };
      saveSupplies([record, ...loadSupplies()]);
      applySuppliedLocally(new Set(ids), String(record.id), found[0].companyName);
      return { supply: record, suppliedOrderIds: [...ids] };
    },
    [orders, archiveOrders, companies, couriers, currentUser, assertLocalSupplyable, applySuppliedLocally]
  );

  const handleVoidSupply = useCallback(
    async (id: string, reason: string): Promise<Record<string, unknown>> => {
      if (DATA_MODE === 'server') {
        const rec = await serverVoidSupply(id, reason);
        try {
          const orderIds = JSON.parse(String(rec.orderIdsJson || '[]')) as string[];
          if (Array.isArray(orderIds)) applySupplyVoidLocally(orderIds.filter(x => typeof x === 'string'));
        } catch (e) {
          logger.error('Failed to parse voided supply orderIds:', e);
        }
        return rec;
      }
      if (reason.trim().length < 2) throw new Error('سبب الإلغاء مطلوب');
      const existing = loadSupplies();
      const rec = existing.find(r => String(r.id) === id);
      if (!rec) throw new Error('سجل التوريد غير موجود');
      if (String(rec.status) !== 'Completed') throw new Error('هذا التوريد ملغي بالفعل — لا يمكن إلغاؤه مرتين');
      const orderIds = JSON.parse(String(rec.orderIdsJson || '[]')) as string[];
      const stillMarked = [...orders, ...archiveOrders].filter(o => orderIds.includes(o.id) && o.supplyId === id);
      if (stillMarked.length !== orderIds.length) {
        throw new Error('تعذّر إلغاء التوريد — بعض الأوردرات تغيّرت بعد التوريد. راجع الدعم');
      }
      applySupplyVoidLocally(orderIds);
      const updated = {
        ...rec,
        status: 'Void',
        voidedBy: currentUser,
        voidedAt: new Date().toISOString(),
        voidReason: reason.trim(),
      };
      saveSupplies(existing.map(r => (String(r.id) === id ? updated : r)));
      return updated;
    },
    [orders, archiveOrders, currentUser, applySupplyVoidLocally]
  );

  // ===================== إقفال الشركة والمدفوعات =====================
  // الإقفال لقطة ثابتة لا تغيّر الحالات؛ المدفوعات حركات نقدية باتجاه صريح.
  // السيرفر يحسب ويتحقق، ومحليا نفس القواعد الحرفية عبر companyClosureCalc.

  const assertLocalCloseable = useCallback(
    (ids: string[], pool: OrderItem[]): OrderItem[] => {
      const byId = new Map(pool.map(o => [o.id, o]));
      const missing = ids.filter(id => !byId.has(id));
      if (missing.length > 0) throw new Error(`أوردرات غير موجودة: ${missing.length} — راجع التحديد`);
      const found = ids.map(id => byId.get(id)!);
      const keys = new Set(found.map(o => localCompanyKey(o)));
      if (keys.size > 1) throw new Error('الإقفال الواحد لشركة واحدة فقط — التحديد يشمل أكثر من شركة');
      const bad: string[] = [];
      for (const o of found) {
        if (o.supplyId || o.settlementId) bad.push(`[${o.waybill}: مورَّد/مسوَّى مسبقا]`);
        else if (o.closureId) bad.push(`[${o.waybill}: داخل إقفال مفتوح بالفعل]`);
        else if (o.status !== 'OK' && o.status !== 'CR') bad.push(`[${o.waybill}: غير مسلَّم (${o.status})]`);
      }
      if (bad.length > 0) {
        throw new Error(`أوردرات غير مؤهلة للإقفال (${bad.length}): ${bad.slice(0, 5).join('، ')}${bad.length > 5 ? '…' : ''}`);
      }
      return found;
    },
    []
  );

  const handleEligibleClosureOrders = useCallback(
    async (input: { companyId?: string; companyName?: string; from?: string; to?: string }): Promise<ClosureEligibleResult> => {
      if (DATA_MODE === 'server') {
        return serverEligibleClosureOrders(input);
      }
      const inDayRange = (day: string | null | undefined): boolean => {
        if (!day) return true;
        if (input.from && day < input.from) return false;
        if (input.to && day > input.to) return false;
        return true;
      };
      const inCompany = (o: OrderItem): boolean =>
        (input.companyId ? o.companyId === input.companyId : true) &&
        (!input.companyId && input.companyName ? o.companyName === input.companyName : true);
      const scoped = orders.filter(
        o => inCompany(o) && inDayRange(o.deliveredAt ? String(o.deliveredAt).slice(0, 10) : null)
      );
      const pool = scoped.filter(o => !closureExclusionReason(o));
      const lines = pool.map(o => toLocalClosureLine(o, companies, couriers));
      const eligibleIds = new Set(pool.map(o => o.id));
      const excluded = scoped
        .filter(o => !eligibleIds.has(o.id))
        .map(o => ({
          id: o.id,
          waybill: o.waybill,
          status: o.status,
          reason: closureExclusionReason(o) || 'غير مؤهل',
        }))
        .slice(0, 500);
      const first = pool[0];
      return {
        companyId: first?.companyId || input.companyId || null,
        companyName: input.companyName || first?.companyName || '',
        orders: lines,
        totals: totalsOfClosureLines(lines),
        sheetGroups: groupsOfClosureLines(lines),
        excluded,
      };
    },
    [orders, companies, couriers]
  );

  const handlePreviewClosure = useCallback(
    async (orderIds: string[]): Promise<ClosureEligibleResult> => {
      if (DATA_MODE === 'server') {
        return serverPreviewClosure({ orderIds });
      }
      const ids = [...new Set(orderIds.map(s => String(s).trim()).filter(Boolean))].sort();
      if (ids.length === 0) throw new Error('اختر أوردرا واحدا على الأقل');
      if (ids.length > 500) throw new Error('الحد الأقصى 500 أوردر في الإقفال الواحد');
      const found = assertLocalCloseable(ids, [...orders, ...archiveOrders]);
      const lines = found.map(o => toLocalClosureLine(o, companies, couriers));
      return {
        companyId: found[0].companyId || null,
        companyName: found[0].companyName,
        orders: lines,
        totals: totalsOfClosureLines(lines),
        sheetGroups: groupsOfClosureLines(lines),
        excluded: [],
      };
    },
    [orders, archiveOrders, companies, couriers, assertLocalCloseable]
  );

  const handleCreateClosure = useCallback(
    async (input: { orderIds: string[]; from?: string; to?: string; notes?: string }): Promise<ClosureCreateResult> => {
      if (DATA_MODE === 'server') {
        try {
          const result = await serverCreateClosure(input);
          // تحديث المراجع محليا من الرد (closureId فقط — بلا تغيير حالة)
          const cid = String((result.closure as Record<string, unknown>).id);
          setOrders(prev => {
            const next = prev.map(o =>
              result.closedOrderIds.includes(o.id) ? { ...o, closureId: cid } : o
            );
            saveOrders(next);
            return next;
          });
          return result;
        } catch (err) {
          logger.error('Failed to create company closure:', err);
          playBeep('error');
          throw err;
        }
      }
      const ids = [...new Set((input.orderIds || []).map(s => String(s).trim()).filter(Boolean))].sort();
      if (ids.length === 0) throw new Error('اختر أوردرا واحدا على الأقل');
      if (ids.length > 500) throw new Error('الحد الأقصى 500 أوردر في الإقفال الواحد');
      const found = assertLocalCloseable(ids, orders);
      const lines = found.map(o => toLocalClosureLine(o, companies, couriers));
      const t = totalsOfClosureLines(lines);
      const fromDay = input.from || getCairoTodayDateStr();
      const toDay = input.to || fromDay;
      if (fromDay > toDay) throw new Error('فترة الإقفال غير صالحة');
      const timeStr = formatArabicDateTime();
      const record: Record<string, unknown> = {
        id: `cc-${Date.now()}`,
        companyId: found[0].companyId || null,
        companyName: found[0].companyName,
        periodFrom: fromDay,
        periodTo: toDay,
        orderIdsJson: JSON.stringify(ids),
        ordersCount: t.ordersCount,
        proceedsTotal: t.proceedsTotal,
        commissionTotal: t.commissionTotal,
        courierTotal: t.courierTotal,
        officeNet: t.officeNet,
        companyNet: t.companyNet,
        couriersJson: '[]',
        ordersJson: JSON.stringify(
          lines.map(l => ({
            id: l.id, waybill: l.waybill, outcome: l.outcome, proceeds: l.proceeds,
            commissionEntitlement: l.commissionEntitlement, commissionSource: l.commissionSource,
            courierPayable: l.courierPayable,
            attributedCourierId: l.attributedCourierId, attributedCourierName: l.attributedCourierName,
            status: l.status, subStatus: l.subStatus, sheetNumber: l.sheetNumber,
          }))
        ),
        status: 'Open',
        createdBy: currentUser,
        createdAt: new Date().toISOString(),
        notes: input.notes,
      };
      saveClosures([record, ...loadClosures()]);
      const cid = String(record.id);
      const idSet = new Set(ids);
      setOrders(prev => {
        const next = prev.map(o => (idSet.has(o.id) ? { ...o, closureId: cid } : o));
        saveOrders(next);
        return next;
      });
      setArchiveOrders(prev => {
        const next = prev.map(o => (idSet.has(o.id) ? { ...o, closureId: cid } : o));
        saveArchive(next);
        return next;
      });
      // حدث رحلة لكل أوردر (مرآة السيرفر)
      setOrders(prev => {
        const next = prev.map(o => {
          if (!idSet.has(o.id)) return o;
          return {
            ...o,
            timeline: [
              ...(o.timeline || []),
              { title: 'إقفال الشركة', time: timeStr, user: currentUser, notes: `أُدرج في إقفال ${found[0].companyName} — بلا تغيير للحالة أو التوريد` },
            ],
          };
        });
        saveOrders(next);
        return next;
      });
      playBeep('success');
      return { closure: record, closedOrderIds: [...ids] };
    },
    [orders, archiveOrders, companies, couriers, currentUser, assertLocalCloseable]
  );

  const handleVoidClosure = useCallback(
    async (id: string, reason: string): Promise<Record<string, unknown>> => {
      if (DATA_MODE === 'server') {
        return serverVoidClosure(id, reason);
      }
      if (reason.trim().length < 2) throw new Error('سبب الإلغاء مطلوب');
      const existing = loadClosures();
      const rec = existing.find(r => String(r.id) === id);
      if (!rec) throw new Error('سجل الإقفال غير موجود');
      if (String(rec.status) !== 'Open') throw new Error('هذا الإقفال ملغي بالفعل — لا يمكن إلغاؤه مرتين');
      const livePayments = loadPayments().filter(r => String(r.closureId) === id && String(r.status) === 'Completed');
      if (livePayments.length > 0) throw new Error('لا يمكن إبطال إقفال عليه مدفوعات سارية — أبطل المدفوعات أولا');
      const orderIds = JSON.parse(String(rec.orderIdsJson || '[]')) as string[];
      const idSet = new Set(orderIds);
      const resetLocal = (list: OrderItem[]) => list.map(o => (idSet.has(o.id) && o.closureId === id ? { ...o, closureId: undefined } : o));
      setOrders(prev => {
        const next = resetLocal(prev);
        saveOrders(next);
        return next;
      });
      setArchiveOrders(prev => {
        const next = resetLocal(prev);
        saveArchive(next);
        return next;
      });
      const updated = { ...rec, status: 'Void', voidedBy: currentUser, voidedAt: new Date().toISOString(), voidReason: reason.trim() };
      saveClosures(existing.map(r => (String(r.id) === id ? updated : r)));
      return updated;
    },
    [currentUser]
  );

  const handleClosureBalance = useCallback(
    async (closureId: string): Promise<LocalClosureBalance> => {
      if (DATA_MODE === 'server') {
        return serverClosureBalance(closureId);
      }
      const rec = loadClosures().find(r => String(r.id) === closureId);
      if (!rec) throw new Error('سجل الإقفال غير موجود');
      const payments = loadPayments()
        .filter(r => String(r.closureId) === closureId)
        .map(r => ({ direction: String(r.direction), amount: Number(r.amount) || 0, status: String(r.status || 'Completed') }));
      const supplies = loadSupplies()
        .filter(r => String(r.closureId) === closureId)
        .map(r => ({ amountReceived: Number(r.amountReceived) || 0, status: String(r.status || 'Completed') }));
      return computeClosureBalance(Number(rec.companyNet) || 0, payments, supplies);
    },
    []
  );

  const handleCreatePayment = useCallback(
    async (input: {
      closureId: string;
      direction: 'TO_COMPANY' | 'FROM_COMPANY';
      amount: number;
      paidAt?: string;
      reference?: string;
      idempotencyKey?: string;
      notes?: string;
    }): Promise<PaymentCreateResult> => {
      if (DATA_MODE === 'server') {
        try {
          return await serverCreatePayment(input);
        } catch (err) {
          logger.error('Failed to create payment:', err);
          playBeep('error');
          throw err;
        }
      }
      const cid = String(input.closureId || '').trim();
      if (!cid) throw new Error('حدد الإقفال');
      const rec = loadClosures().find(r => String(r.id) === cid);
      if (!rec) throw new Error('سجل الإقفال غير موجود');
      if (String(rec.status) !== 'Open') throw new Error('لا يمكن الدفع على إقفال ملغي — الإقفالات السارية فقط تقبل مدفوعات');
      const balance = await handleClosureBalance(cid);
      const rejection = validateClosurePayment(balance, input.direction, input.amount);
      if (rejection) {
        playBeep('error');
        throw new Error(rejection);
      }
      const key = (input.idempotencyKey || '').trim();
      const existing = loadPayments();
      if (key && existing.some(r => String(r.closureId) === cid && String(r.idempotencyKey || '') === key && String(r.status) === 'Completed')) {
        playBeep('error');
        throw new Error('هذه الدفعة مسجلة من قبل بنفس مفتاح عدم التكرار — لا يمكن تكرارها');
      }
      const record: Record<string, unknown> = {
        id: `pay-${Date.now()}`,
        closureId: cid,
        companyId: rec.companyId || null,
        companyName: String(rec.companyName || ''),
        direction: input.direction,
        amount: Math.round(Number(input.amount) * 100) / 100,
        paidAt: input.paidAt || getCairoTodayDateStr(),
        reference: (input.reference || '').trim() || undefined,
        idempotencyKey: key || undefined,
        status: 'Completed',
        createdBy: currentUser,
        createdAt: new Date().toISOString(),
        notes: input.notes,
      };
      savePayments([record, ...existing]);
      playBeep('success');
      return { payment: record, balance: await handleClosureBalance(cid) };
    },
    [currentUser, handleClosureBalance]
  );

  const handleVoidPayment = useCallback(
    async (id: string, reason: string): Promise<{ payment: Record<string, unknown>; balance: LocalClosureBalance }> => {
      if (DATA_MODE === 'server') {
        return serverVoidPayment(id, reason);
      }
      if (reason.trim().length < 2) throw new Error('سبب الإبطال مطلوب');
      const existing = loadPayments();
      const rec = existing.find(r => String(r.id) === id);
      if (!rec) throw new Error('سجل الدفعة غير موجود');
      if (String(rec.status) !== 'Completed') throw new Error('هذه الدفعة ملغاة بالفعل — لا يمكن إلغاؤها مرتين');
      const updated = { ...rec, status: 'Void', voidedBy: currentUser, voidedAt: new Date().toISOString(), voidReason: reason.trim() };
      savePayments(existing.map(r => (String(r.id) === id ? updated : r)));
      return { payment: updated, balance: await handleClosureBalance(String(rec.closureId)) };
    },
    [currentUser, handleClosureBalance]
  );

  const handleClosureAccount = useCallback(
    async (filter: { companyId?: string; companyName?: string }): Promise<{
      closures: Array<Record<string, unknown>>;
      totals: {
        openCount: number; voidCount: number; owedToCompany: number; owedByCompany: number;
        paidToCompany: number; receivedFromCompany: number; suppliedViaOrders: number;
        remainingToCompany: number; remainingFromCompany: number;
        commissionTotal: number; courierTotal: number; officeNetTotal: number;
      };
    }> => {
      if (DATA_MODE === 'server') {
        return serverClosureAccount(filter);
      }
      const match = (r: Record<string, unknown>): boolean => {
        if (filter.companyId) return String(r.companyId || '') === filter.companyId;
        if (filter.companyName) return String(r.companyName || '') === filter.companyName;
        return true;
      };
      const closures = loadClosures().filter(match).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      const out: Array<Record<string, unknown>> = [];
      let openCount = 0;
      let voidCount = 0;
      let owedToCompany = 0;
      let owedByCompany = 0;
      let paidToCompany = 0;
      let receivedFromCompany = 0;
      let suppliedViaOrders = 0;
      let remainingToCompany = 0;
      let remainingFromCompany = 0;
      let commissionTotal = 0;
      let courierTotal = 0;
      let officeNetTotal = 0;
      const r2 = (n: number) => Math.round(n * 100) / 100;
      for (const c of closures) {
        const cid = String(c.id);
        const pays = loadPayments().filter(r => String(r.closureId) === cid);
        const sups = loadSupplies().filter(r => String(r.closureId) === cid);
        const balance = computeClosureBalance(
          Number(c.companyNet) || 0,
          pays.map(r => ({ direction: String(r.direction), amount: Number(r.amount) || 0, status: String(r.status || 'Completed') })),
          sups.map(r => ({ amountReceived: Number(r.amountReceived) || 0, status: String(r.status || 'Completed') }))
        );
        out.push({
          ...c,
          balance,
          payments: pays,
          linkedSupplies: sups.map(s => ({
            id: s.id, supplyDate: s.supplyDate, ordersCount: s.ordersCount, proceedsTotal: s.proceedsTotal,
            amountReceived: s.amountReceived, difference: s.difference, paymentState: s.paymentState, status: s.status,
          })),
        });
        if (String(c.status) === 'Open') {
          openCount += 1;
          const net = Number(c.companyNet) || 0;
          if (net > 0) owedToCompany = r2(owedToCompany + net);
          else if (net < 0) owedByCompany = r2(owedByCompany + -net);
          commissionTotal = r2(commissionTotal + (Number(c.commissionTotal) || 0));
          courierTotal = r2(courierTotal + (Number(c.courierTotal) || 0));
          officeNetTotal = r2(officeNetTotal + (Number(c.officeNet) || 0));
          paidToCompany = r2(paidToCompany + balance.paidToCompany);
          receivedFromCompany = r2(receivedFromCompany + balance.paidFromCompany);
          suppliedViaOrders = r2(suppliedViaOrders + balance.paidViaSupplies);
          if (balance.remaining > 0) remainingToCompany = r2(remainingToCompany + balance.remaining);
          else if (balance.remaining < 0) remainingFromCompany = r2(remainingFromCompany + -balance.remaining);
        } else {
          voidCount += 1;
        }
      }
      return {
        closures: out,
        totals: { openCount, voidCount, owedToCompany, owedByCompany, paidToCompany, receivedFromCompany, suppliedViaOrders, remainingToCompany, remainingFromCompany, commissionTotal, courierTotal, officeNetTotal },
      };
    },
    []
  );

  const handleListClosures = useCallback(
    async (filter?: { companyId?: string; companyName?: string; status?: string }): Promise<Record<string, unknown>[]> => {
      if (DATA_MODE === 'server') {
        return serverListClosures(filter);
      }
      return loadClosures()
        .filter(r => {
          if (filter?.companyId && String(r.companyId || '') !== filter.companyId) return false;
          if (filter?.companyName && String(r.companyName || '') !== filter.companyName) return false;
          if (filter?.status && String(r.status || '') !== filter.status) return false;
          return true;
        })
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },
    []
  );

  const handleClosureStatement = useCallback(
    async (filter: { companyId?: string; companyName?: string }): Promise<ClosureStatementView> => {
      if (DATA_MODE === 'server') {
        return serverClosureStatement(filter);
      }
      // مرآة محلية لمنطق الكشف الخادمي: أحداث زمنية + رصيد جارٍ + افتتاحي صفر موثّق.
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const match = (r: Record<string, unknown>): boolean => {
        if (filter.companyId) return String(r.companyId || '') === filter.companyId;
        if (filter.companyName) return String(r.companyName || '') === filter.companyName;
        return true;
      };
      const closures = loadClosures().filter(match).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
      const raw: Array<Omit<StatementEventView, 'seq' | 'running'>> = [];
      for (const c of closures) {
        const cid = String(c.id);
        const net = Number(c.companyNet) || 0;
        // مرآة القاعدة الخادمية: الحدث الأصلي دائما + العكسي عند الإبطال.
        raw.push({
          date: String(c.createdAt || ''),
          kind: 'closure',
          refId: cid,
          label: `إقفال ${String(c.periodFrom).slice(0, 10)} → ${String(c.periodTo).slice(0, 10)} — ${String(c.ordersCount)} أوردر${String(c.status) === 'Open' ? '' : ' (أُبطل لاحقا)'}`,
          amount: r2(net),
          direction: net > 0 ? 'TO_COMPANY' : net < 0 ? 'FROM_COMPANY' : null,
          actor: (c.createdBy as string) || null,
          reason: null,
          reference: null,
          detail: { ordersCount: c.ordersCount, proceedsTotal: c.proceedsTotal, commissionTotal: c.commissionTotal, companyNet: net, status: c.status },
        });
        if (String(c.status) !== 'Open') {
          raw.push({
            date: String(c.voidedAt || c.createdAt || ''),
            kind: 'void_closure',
            refId: cid,
            label: 'إبطال إقفال — تسوية عكسية',
            amount: r2(-net),
            direction: null,
            actor: (c.voidedBy as string) || null,
            reason: (c.voidReason as string) || null,
            reference: null,
            detail: { companyNet: net },
          });
        }
        for (const p of loadPayments().filter(r => String(r.closureId) === cid)) {
          const amt = Number(p.amount) || 0;
          const live = String(p.status || 'Completed') === 'Completed';
          const effect = String(p.direction) === 'TO_COMPANY' ? -amt : amt;
          raw.push({
            date: String(p.paidAt || p.createdAt || ''),
            kind: 'payment',
            refId: String(p.id),
            label: live ? 'دفعة نقدية' : 'دفعة نقدية (أُبطلت لاحقا)',
            amount: r2(effect),
            direction: String(p.direction),
            actor: String(p.createdBy || '') || null,
            reason: null,
            reference: (p.reference as string) || null,
            detail: { amount: amt, status: p.status },
          });
          if (!live) {
            raw.push({
              date: String(p.voidedAt || p.createdAt || ''),
              kind: 'void_payment',
              refId: String(p.id),
              label: 'إبطال دفعة — تسوية عكسية',
              amount: r2(-effect),
              direction: String(p.direction),
              actor: String(p.voidedBy || '') || null,
              reason: String(p.voidReason || '') || null,
              reference: (p.reference as string) || null,
              detail: { amount: amt, status: p.status },
            });
          }
        }
        for (const s of loadSupplies().filter(r => String(r.closureId) === cid)) {
          const amt = Number(s.amountReceived) || 0;
          const live = String(s.status || 'Completed') === 'Completed';
          raw.push({
            date: String(s.supplyDate || s.createdAt || ''),
            kind: 'supply',
            refId: String(s.id),
            label: live ? 'توريد متحصلات مرتبط' : 'توريد متحصلات مرتبط (أُبطل لاحقا)',
            amount: r2(-amt),
            direction: 'TO_COMPANY',
            actor: String(s.createdBy || '') || null,
            reason: null,
            reference: null,
            detail: { amountReceived: amt, status: s.status },
          });
          if (!live) {
            raw.push({
              date: String(s.voidedAt || s.createdAt || ''),
              kind: 'void_payment',
              refId: String(s.id),
              label: 'إبطال توريد — تسوية عكسية',
              amount: r2(amt),
              direction: 'TO_COMPANY',
              actor: String(s.createdBy || '') || null,
              reason: null,
              reference: null,
              detail: { amountReceived: amt, status: s.status },
            });
          }
        }
      }
      raw.sort((a, b) => a.date.localeCompare(b.date));
      let running = 0;
      const events: StatementEventView[] = raw.map((e, i) => {
        running = r2(running + e.amount);
        return { seq: i + 1, ...e, running };
      });
      const account = await handleClosureAccount(filter);
      const first = closures[0];
      return {
        companyId: (first?.companyId as string) || filter.companyId || null,
        companyName: (first?.companyName as string) || filter.companyName || '',
        opening: { balance: 0, note: 'لا يوجد رصيد مرحّل — كل إقفال مستقل، والكشف يسرد المسجل فقط' },
        orderingNote: 'الترتيب بتاريخ الحدث الاقتصادي: المدفوعات والتوريدات بتاريخ العمل (دقة يوم)، والإقفالات والإبطالات بطابع لحظي',
        events,
        closing: {
          balance: running,
          openCount: account.totals.openCount,
          voidCount: account.totals.voidCount,
        },
        totals: account.totals,
      };
    },
    [handleClosureAccount]
  );

  // ===================== بنود إرجاع الاستبدال (r) — السيرفر فقط =====================

  const handleLookupBill = useCallback(
    async (bill: string): Promise<ExchangeLookupResult> => {
      if (DATA_MODE === 'server') {
        return serverLookupBill(bill);
      }
      throw new Error('البحث عن بنود الإرجاع (r) يتطلب اتصال السيرفر');
    },
    []
  );

  const handleCreateExchange = useCallback(
    async (input: {
      originalOrderId?: string;
      waybill?: string;
      kind: ExchangeReturnKind;
      cashCollected?: number;
      returnAmount: number;
      replacementPrice?: number;
      notes?: string;
    }): Promise<ExchangeReturnRecord> => {
      if (DATA_MODE === 'server') {
        const rec = await serverCreateExchange(input);
        playBeep('success');
        return rec;
      }
      throw new Error('تسجيل بند الإرجاع (r) يتطلب اتصال السيرفر — تحقق التفرد والتسوية لا يعملان محليا');
    },
    []
  );

  const handleResolveExchange = useCallback(
    async (id: string, to: 'Returned' | 'Cancelled', note?: string): Promise<ExchangeReturnRecord> => {
      if (DATA_MODE === 'server') {
        const rec = await serverResolveExchange(id, to, note);
        playBeep('success');
        return rec;
      }
      throw new Error('تسوية بند الإرجاع (r) تتطلب اتصال السيرفر');
    },
    []
  );

  const handleListExchanges = useCallback(
    async (filter?: { status?: 'Pending' | 'Returned' | 'Cancelled' }): Promise<ExchangeReturnRecord[]> => {
      if (DATA_MODE === 'server') {
        return serverListExchanges(filter);
      }
      return [];
    },
    []
  );

  // ===================== الدفتر المالي الموحد (قراءة فقط) =====================

  const handleFinanceLedger = useCallback(
    async (filter?: { companyId?: string; companyName?: string; from?: string; to?: string }): Promise<FinanceLedger> => {
      if (DATA_MODE === 'server') {
        return serverFinanceLedger(filter);
      }
      const f = filter || {};
      const inDayRange = (day: string): boolean => {
        if (f.from && day < f.from) return false;
        if (f.to && day > f.to) return false;
        return true;
      };
      const cairoDayOf = (iso: string): string => {
        try {
          const d = new Date(iso);
          const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Africa/Cairo',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(d);
          return parts;
        } catch {
          return '';
        }
      };
      const matchCompany = (companyId: string | null, companyName: string): boolean => {
        if (f.companyId) return companyId === f.companyId;
        if (f.companyName) return companyName === f.companyName;
        return true;
      };
      const entries: FinanceLedger['entries'] = [];
      const gaps: FinanceLedger['gaps'] = [];

      for (const c of loadClosures()) {
        if (!matchCompany((c.companyId as string) || null, String(c.companyName || ''))) continue;
        const day = String(c.createdAt || '').slice(0, 10);
        if (!inDayRange(day)) continue;
        entries.push({
          kind: 'COMPANY_CLOSURE',
          id: String(c.id),
          date: String(c.createdAt || ''),
          companyId: (c.companyId as string) || null,
          companyName: String(c.companyName || ''),
          sheetNumber: null,
          status: String(c.status || ''),
          detail: {
            periodFrom: c.periodFrom,
            periodTo: c.periodTo,
            ordersCount: c.ordersCount,
            proceeds: c.proceedsTotal,
            companyCommission: c.commissionTotal,
            courierPayouts: c.courierTotal,
            officeNet: c.officeNet,
            companyNet: c.companyNet,
          },
        });
      }

      let proceedsSupplied = 0;
      let cashReceived = 0;
      let commissionAccrued = 0;
      let supplyCount = 0;
      let voidedSupplyCount = 0;
      for (const s of loadSupplies()) {
        if (String(s.status) === 'Void') voidedSupplyCount += 1;
        if (!matchCompany((s.companyId as string) || null, String(s.companyName || ''))) continue;
        const day = String(s.supplyDate || '').slice(0, 10);
        if (!inDayRange(day)) continue;
        entries.push({
          kind: 'COMPANY_SUPPLY',
          id: String(s.id),
          date: String(s.supplyDate || s.createdAt || ''),
          companyId: (s.companyId as string) || null,
          companyName: String(s.companyName || ''),
          sheetNumber: null,
          status: String(s.status || ''),
          detail: {
            ordersCount: s.ordersCount,
            sheetNumbers: JSON.parse(String(s.sheetNumbersJson || '[]')) as string[],
            proceedsTotal: s.proceedsTotal,
            commissionAccruedTotal: s.commissionAccruedTotal,
            courierPayableTotal: s.courierPayableTotal,
            amountReceived: s.amountReceived,
            difference: s.difference,
            paymentState: s.paymentState,
            discrepancyReason: s.discrepancyReason,
          },
        });
        if (String(s.status) !== 'Completed') continue;
        supplyCount += 1;
        proceedsSupplied = Math.round((proceedsSupplied + Number(s.proceedsTotal || 0)) * 100) / 100;
        cashReceived = Math.round((cashReceived + Number(s.amountReceived || 0)) * 100) / 100;
        commissionAccrued = Math.round((commissionAccrued + Number(s.commissionAccruedTotal || 0)) * 100) / 100;
      }

      let legacySettledNet = 0;
      let legacyCommission = 0;
      let legacyCount = 0;
      for (const r of loadSettlements()) {
        if (!matchCompany((r.companyId as string) || null, String(r.companyName || ''))) continue;
        const day = cairoDayOf(String(r.closedAt || ''));
        if (!inDayRange(day)) continue;
        const snap = r.ordersSnapshot as Array<unknown> | undefined;
        const hasSnapshot = Array.isArray(snap) || !!r.ordersSnapshot;
        entries.push({
          kind: 'LEGACY_SETTLEMENT',
          id: String(r.id),
          date: String(r.closedAt || ''),
          companyId: (r.companyId as string) || null,
          companyName: String(r.companyName || ''),
          sheetNumber: String(r.sheetNumber || ''),
          status: String(r.status || 'Closed'),
          detail: {
            ordersCount: r.ordersCount,
            collectedTotal: r.collectedTotal,
            companyCommissionTotal: r.companyCommissionTotal,
            courierPayoutsTotal: r.courierPayoutsTotal,
            companyDue: r.companyDue,
            officeNet: r.officeNet,
            rulesVersion: r.rulesVersion || 'v1-legacy',
            hasSnapshot,
          },
        });
        legacyCount += 1;
        legacySettledNet = Math.round((legacySettledNet + Number(r.companyDue || 0)) * 100) / 100;
        legacyCommission = Math.round((legacyCommission + Number(r.companyCommissionTotal || 0)) * 100) / 100;
        if (!hasSnapshot) {
          gaps.push({
            type: 'LEGACY_NO_SNAPSHOT',
            settlementId: String(r.id),
            sheetNumber: String(r.sheetNumber || ''),
            companyName: String(r.companyName || ''),
            closedAt: String(r.closedAt || ''),
            note: 'سجل قديم بلا لقطة أوردرات — يُعرض كما هو ولا تُخترع قيمه',
          });
        }
      }

      entries.sort((a, b) => String(a.date).localeCompare(String(b.date)));

      const openPool = orders.filter(
        o =>
          o.status === 'OK' &&
          !o.supplyId &&
          !o.settlementId &&
          (f.companyId ? o.companyId === f.companyId : true) &&
          (!f.companyId && f.companyName ? o.companyName === f.companyName : true)
      );
      let outstandingProceeds = 0;
      let outstandingCommission = 0;
      for (const o of openPool) {
        const fin = computeOrderFinance(o, companies, couriers);
        if (!fin.commissionable) continue;
        outstandingProceeds = Math.round((outstandingProceeds + fin.collected) * 100) / 100;
        outstandingCommission = Math.round((outstandingCommission + fin.companyCommission) * 100) / 100;
      }
      let cashOutstandingTotal = 0;
      let commissionAccruedTotal = 0;
      for (const s of loadSupplies()) {
        if (String(s.status) !== 'Completed') continue;
        if (!matchCompany((s.companyId as string) || null, String(s.companyName || ''))) continue;
        cashOutstandingTotal =
          Math.round((cashOutstandingTotal + (Number(s.proceedsTotal || 0) - Number(s.amountReceived || 0))) * 100) / 100;
        commissionAccruedTotal = Math.round((commissionAccruedTotal + Number(s.commissionAccruedTotal || 0)) * 100) / 100;
      }

      return {
        entries,
        period: {
          from: f.from || null,
          to: f.to || null,
          proceedsSupplied,
          cashReceived,
          cashOutstanding: Math.round((proceedsSupplied - cashReceived) * 100) / 100,
          commissionAccrued,
          legacySettledNet,
          legacyCommission,
          supplyCount,
          voidedSupplyCount,
          legacyCount,
          closureCount: entries.filter(e => e.kind === 'COMPANY_CLOSURE').length,
        },
        current: {
          outstandingProceeds,
          outstandingCommission,
          awaitingSupplyCount: openPool.length,
          cashOutstandingTotal,
          commissionAccruedTotal,
        },
        gaps,
      };
    },
    [orders, companies, couriers]
  );

  // كشف الحساب والأداء — السيرفر يحسب، ومحليا نفس القواعد المركزية (finance.ts)
  const handleAccountingSummary = useCallback(
    async (filter: ReportFilter): Promise<AccountingSummary> => {
      if (DATA_MODE === 'server') {
        return serverAccountingSummary(filter);
      }
      const pool = [...orders, ...archiveOrders];
      const seen = new Map<string, OrderItem>();
      for (const o of pool) {
        if (!seen.has(o.id)) seen.set(o.id, o);
      }
      const inScope = [...seen.values()].filter(o => {
        if (filter.companyId && o.companyId !== filter.companyId) return false;
        if (filter.sheetNumber && o.sheetNumber !== filter.sheetNumber) return false;
        return true;
      });
      // أساس التاريخ = التسليم الفعلي (مطابق للسيرفر) — لا shippingDate هنا.
      const dayOf = (o: OrderItem): string => (o.deliveredAt || '').slice(0, 10);
      const inRange = inScope.filter(o => {
        const d = dayOf(o);
        return !!d && d >= filter.from && d <= filter.to;
      });
      // لقطات التسويات المحلية المغلقة — قيمها مقدمة على الحساب الحي
      const snapshotByOrder = new Map<string, Record<string, unknown>>();
      for (const rec of loadSettlements()) {
        const rows = (rec as Record<string, unknown>).ordersSnapshot;
        if (!Array.isArray(rows)) continue;
        for (const r of rows) {
          if (r && typeof r === 'object' && typeof (r as { id?: unknown }).id === 'string') {
            const id = (r as { id: string }).id;
            if (!snapshotByOrder.has(id)) snapshotByOrder.set(id, r as Record<string, unknown>);
          }
        }
      }
      const financeOf = (o: OrderItem) => {
        const live = computeOrderFinance(o, companies, couriers);
        const snap = o.settlementId ? snapshotByOrder.get(o.id) : undefined;
        if (!snap) return { finance: live, used: false };
        const num = (v: unknown, fb: number): number => (typeof v === 'number' ? v : fb);
        const str = (v: unknown, fb: string): string => (typeof v === 'string' ? v : fb);
        const finance = {
          ...live,
          outcome: str(snap.outcome, live.outcome) as typeof live.outcome,
          collected: num(snap.collected, live.collected),
          companyCommission: num(snap.companyCommission, live.companyCommission),
          courierCommission: num(snap.courierCommission, live.courierCommission),
          attributedCourierId:
            snap.attributedCourierId === null || typeof snap.attributedCourierId === 'string'
              ? (snap.attributedCourierId as string | null)
              : live.attributedCourierId,
          attributedCourierName: str(snap.attributedCourierName, live.attributedCourierName),
          companyDue:
            Math.round(
              (num(snap.collected, live.collected) - num(snap.companyCommission, live.companyCommission)) *
                100
            ) / 100,
        };
        return { finance, used: true };
      };
      const groups = groupOrdersByCompany(inRange);
      const companyList = [...groups.values()].map(g => {
        const items = g.list.map(o => {
          const { finance } = financeOf(o);
          return { id: o.id, finance };
        });
        const agg = aggregateCompanyFinance(g.companyId, g.companyName, items);
        const financeById = new Map(
          g.list.map(o => {
            const { finance, used } = financeOf(o);
            return [o.id, { finance, used }] as const;
          })
        );
        return {
          ...agg,
          couriers: agg.couriers.map(c => ({
            courierId: c.courierId,
            courierName: c.courierName,
            orderIds: c.orderIds,
            count: c.count,
            crCount: c.crCount,
            payout: c.payout,
            needsReview: c.needsReview,
          })),
          orders: g.list.map(o => {
            const e = financeById.get(o.id)!;
            const f = e.finance;
            return {
              id: o.id,
              waybill: o.waybill,
              sheetNumber: o.sheetNumber || null,
              companyId: o.companyId || null,
              companyName: o.companyName,
              status: o.status,
              subStatus: o.subStatus || null,
              outcome: f.outcome,
              collected: f.collected,
              companyCommission: f.companyCommission,
              courierCommission: f.courierCommission,
              attributedCourierId: f.attributedCourierId,
              attributedCourierName: f.attributedCourierName,
              attributionSource: f.attributionSource,
              inclusionReason: f.inclusionReason,
              settlementId: o.settlementId || null,
              settlementStatus: (o.settlementId ? 'settled' : 'open') as 'settled' | 'open',
              supplyId: o.supplyId || null,
              supplyStatus: (o.supplyId ? 'supplied' : 'open') as 'supplied' | 'open',
              isReturned: f.isReturned,
              needsReview: f.needsReview,
              snapshotUsed: e.used,
              supplySnapshotUsed: false,
            };
          }),
        };
      });
      // سلة المراجعة: نتائج مؤهلة بلا تاريخ تسليم
      const undated = inScope.filter(
        o => !dayOf(o) && (o.status === 'OK' || o.status === 'CR' || o.status === 'COLLECTED')
      );
      const missingDeliveryDate = {
        count: undated.length,
        truncated: false,
        orderIds: undated.map(o => o.id),
        orders: undated.map(o => {
          const f = computeOrderFinance(o, companies, couriers);
          return {
            id: o.id,
            waybill: o.waybill,
            sheetNumber: o.sheetNumber || null,
            companyId: o.companyId || null,
            companyName: o.companyName,
            status: o.status,
            subStatus: o.subStatus || null,
            outcome: f.outcome,
            collected: f.collected,
            companyCommission: f.companyCommission,
            courierCommission: f.courierCommission,
            attributedCourierId: f.attributedCourierId,
            attributedCourierName: f.attributedCourierName,
            attributionSource: f.attributionSource,
            inclusionReason: f.inclusionReason,
            settlementId: o.settlementId || null,
            settlementStatus: (o.settlementId ? 'settled' : 'open') as 'settled' | 'open',
            supplyId: o.supplyId || null,
            supplyStatus: (o.supplyId ? 'supplied' : 'open') as 'supplied' | 'open',
            isReturned: f.isReturned,
            needsReview: true,
            snapshotUsed: false,
            supplySnapshotUsed: false,
          };
        }),
      };
      companyList.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);
      const sum = (f: (c: (typeof companyList)[number]) => number): number =>
        Math.round(companyList.reduce((s, c) => s + f(c), 0) * 100) / 100;
      return {
        kind: 'report',
        finalized: false,
        range: {
          from: filter.from,
          to: filter.to,
          timezone: 'Africa/Cairo',
          dateBasis: 'deliveredAt' as const,
        },
        companies: companyList,
        missingDeliveryDate,
        totals: {
          ordersCount: inRange.length,
          commissionableCount: companyList.reduce((s, c) => s + c.commissionableCount, 0),
          crCount: companyList.reduce((s, c) => s + c.crCount, 0),
          cancelledCount: companyList.reduce((s, c) => s + c.cancelledCount, 0),
          collectedTotal: sum(c => c.collectedTotal),
          companyCommissionTotal: sum(c => c.companyCommissionTotal),
          courierPayoutsTotal: sum(c => c.courierPayoutsTotal),
          companyDue: sum(c => c.companyDue),
          officeNet: sum(c => c.officeNet),
          reviewCount: companyList.reduce((s, c) => s + c.reviewCount, 0),
        },
      };
    },
    [orders, archiveOrders, companies, couriers]
  );

  const handlePerformanceSummary = useCallback(
    async (filter: ReportFilter): Promise<PerformanceSummary> => {
      if (DATA_MODE === 'server') {
        return serverPerformanceSummary(filter);
      }
      const accounting = await handleAccountingSummary(filter);
      const built = buildPerformance(
        accounting.companies.map(c => ({
          ...c,
          orders: c.orders.map(o => ({
            id: o.id,
            outcome: o.outcome,
            sheetNumber: o.sheetNumber,
            settlementId: o.settlementId,
          })),
        }))
      );
      return {
        kind: 'report',
        finalized: false,
        range: accounting.range,
        companies: built.companies,
        rankings: built.rankings,
      };
    },
    [handleAccountingSummary]
  );

  const handleAddCompany = useCallback(async (newComp: CompanyItem) => {
    if (DATA_MODE === 'server') {
      // إزالة المعرف المحلي المؤقت حتى يسلك مسار الإنشاء وليس التحديث
      const { id: _tempId, ...payload } = newComp;
      void _tempId;
      const saved = await serverSaveCompany(payload);
      setCompanies(prev => {
        const next = [saved, ...prev];
        saveCompanies(next);
        return next;
      });
      return;
    }
    setCompanies(prev => {
      const next = [newComp, ...prev];
      saveCompanies(next);
      return next;
    });
  }, []);

  const handleUpdateCompany = useCallback(async (id: string, updates: Partial<CompanyItem> & { commissionReason?: string }) => {
    if (DATA_MODE === 'server') {
      const updated = await serverSaveCompany({ id, ...updates });
      setCompanies(prev => prev.map(c => (c.id === id ? updated : c)));
      return;
    }
    // محليا: أي تغيير فعلي في العمولة (حتى إلى/من الصفر الصريح) يُسجَّل —
    // مطابق لسجل السيرفر، ولا يعيد حساب أي تاريخ.
    const prev = companies.find(c => c.id === id);
    if (prev && updates.commission !== undefined && Number(prev.commission ?? 0) !== Number(updates.commission ?? 0)) {
      const entry: Record<string, unknown> = {
        id: `ch-${Date.now()}`,
        companyId: id,
        companyName: updates.name || prev.name,
        previousCommission: Number(prev.commission ?? 0),
        newCommission: Number(updates.commission ?? 0),
        effectiveDate: getCairoTodayDateStr(),
        reason: (updates.commissionReason || '').trim() || undefined,
        changedBy: currentUser,
        createdAt: new Date().toISOString(),
      };
      saveCommissionHistory([entry, ...loadCommissionHistory()]);
    }
    const { commissionReason: _dropReason, ...persisted } = updates;
    setCompanies(prevCs => prevCs.map(c => (c.id === id ? { ...c, ...persisted } : c)));
  }, [companies, currentUser]);

  const handleCompanyCommissionHistory = useCallback(
    async (companyId: string): Promise<CompanyCommissionHistoryEntry[] | Record<string, unknown>[]> => {
      if (DATA_MODE === 'server') {
        return serverCompanyCommissionHistory(companyId);
      }
      return loadCommissionHistory()
        .filter(r => String(r.companyId || '') === companyId)
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    },
    []
  );

  const handleDeleteCompany = useCallback(async (id: string) => {
    if (DATA_MODE === 'server') {
      await serverDeleteCompany(id);
      setCompanies(prev => prev.filter(c => c.id !== id));
      return;
    }
    const guard = canDeleteCompanyLocal({
      companies,
      orders,
      archive: archiveOrders,
      sheets,
      settlements: loadSettlements(),
      supplies: loadSupplies(),
      companyId: id,
    });
    if (!guard.ok) {
      playBeep('error');
      throw new Error(guard.reason);
    }
    setCompanies(prev => prev.filter(c => c.id !== id));
  }, [companies, orders, archiveOrders, sheets]);

  const handleImportPickupOrders = useCallback(async (newOrders: OrderItem[]): Promise<{
    added: number;
    updated: number;
    skipped: number;
    errors: string[];
  }> => {
    if (DATA_MODE === 'server') {
      try {
        const result = await serverBulkCreateOrders(newOrders);
        if (result.createdOrders.length > 0) {
          setOrders(prev => {
            const existingWaybills = new Set(prev.map(o => o.waybill.trim().toUpperCase()));
            const newFromServer = result.createdOrders.filter(
              (o: OrderItem) => !existingWaybills.has(o.waybill.trim().toUpperCase())
            );
            const combined = [...newFromServer, ...prev];
            saveOrders(combined);
            return combined;
          });
        }
        playBeep('success');
        return { added: result.created, updated: result.updated, skipped: result.skipped, errors: result.errors };
      } catch (err) {
        logger.warn('Server bulk create failed, saving to local storage fallback:', err);
        const currentOrders = loadOrders();
        const result = bulkImportOrders(currentOrders, newOrders);
        setOrders(result.orders);
        saveOrders(result.orders);
        if (result.added > 0) playBeep('success');
        return { added: result.added, updated: result.updated, skipped: result.skipped, errors: result.errors };
      }
    }
    const currentOrders = loadOrders();
    const result = bulkImportOrders(currentOrders, newOrders);
    setOrders(result.orders);
    saveOrders(result.orders);
    if (result.added > 0) playBeep('success');
    return { added: result.added, updated: result.updated, skipped: result.skipped, errors: result.errors };
  }, []);

  const handleAddCourier = useCallback(async (newCourier: CourierItem) => {
    if (DATA_MODE === 'server') {
      // إزالة المعرف المحلي المؤقت حتى يسلك مسار الإنشاء وليس التحديث
      const { id: _tempId, ...payload } = newCourier;
      void _tempId;
      const saved = await serverSaveCourier(payload);
      setCouriers(prev => {
        const next = [...prev, saved];
        saveCouriers(next);
        return next;
      });
      return;
    }
    setCouriers(prev => {
      const next = [...prev, newCourier];
      saveCouriers(next);
      return next;
    });
  }, []);

  const handleDeleteCourier = useCallback(async (id: string) => {
    if (DATA_MODE === 'server') {
      await serverDeleteCourier(id);
      setCouriers(prev => prev.filter(c => c.id !== id));
      return;
    }
    const guard = canDeleteCourierLocal({
      couriers,
      orders,
      archive: archiveOrders,
      sheets,
      courierId: id,
    });
    if (!guard.ok) {
      playBeep('error');
      throw new Error(guard.reason);
    }
    setCouriers(prev => prev.filter(c => c.id !== id));
  }, [couriers, orders, archiveOrders, sheets]);

  const handleAddZone = useCallback(
    (name: string) => {
      const clean = name.trim();
      if (!clean) throw new Error('يرجى كتابة اسم خط السير');
      if (zones.some(z => z.trim() === clean)) throw new Error('خط السير موجود بالفعل');
      setZones(prev => [...prev, clean]);
      playBeep('success');
    },
    [zones]
  );

  const handleDeleteZone = useCallback(
    (name: string) => {
      const inUse =
        couriers.some(c => c.zone === name) ||
        orders.some(o => o.zone === name) ||
        sheets.some(s => s.zone === name);
      if (inUse) throw new Error('لا يمكن حذف خط سير مستخدم في مناديب أو شحنات أو شيتات');
      setZones(prev => prev.filter(z => z !== name));
    },
    [couriers, orders, sheets]
  );

  const handleUpdateCourierCommission = useCallback(
    async (id: string, newCommission: number) => {
      if (DATA_MODE === 'server') {
        try {
          const courier = couriers.find(c => c.id === id);
          if (courier) {
            await serverSaveCourier({ ...courier, commission: newCommission });
          }
        } catch (err) {
          logger.error('Failed to update courier commission on server:', err);
          playBeep('error');
          return;
        }
      }
      setCouriers(prev => prev.map(c => (c.id === id ? { ...c, commission: newCommission } : c)));
    },
    [couriers]
  );

  const handleSaveSheet = useCallback(
    async (newSh: SheetItem, matchedOrderIds: string[]) => {
      const timeStr = formatArabicDateTime();
      // CR/CANCELLED لا تُسند للتسليم عبر الشيت (مطابق للسيرفر) — إعادة التفعيل أولا
      const blockedMatched = orders.filter(
        o =>
          matchedOrderIds.includes(o.id) && (o.settlementId || o.supplyId || o.status === 'CR')
      );
      if (blockedMatched.length > 0) {
        playBeep('error');
        throw new Error(
          `لا يمكن إسناد بوالص متقفلـة أو مرفوضة (CR) لشيت: ${blockedMatched.map(o => o.waybill).join('، ')}`
        );
      }
      // أوردر مسند لمندوب آخر (OD أو غيره) لا يُؤخذ لشيت مندوب مختلف — يُنقل أولا.
      // الملغي (CANCELLED) مستثنى: إعادة توزيع صريحة عبر الشيت (مطابق للسيرفر).
      const targetCourierId = newSh.courierId;
      const taken = orders.filter(
        o =>
          matchedOrderIds.includes(o.id) &&
          o.status !== 'CANCELLED' &&
          o.courierId &&
          targetCourierId &&
          o.courierId !== targetCourierId
      );
      if (taken.length > 0) {
        playBeep('error');
        throw new Error(
          `البوليصة [${taken.map(o => `${o.waybill} (مسندة لـ${o.courierName || 'مندوب آخر'})`).join('، ')}] مسندة لمندوب آخر — انقلها عبر النقل بين الشيتات أولا`
        );
      }
      // النسخة المعتمدة محليا — في وضع السيرفر تستبدل ببيانات السيرفر الحقيقية
      let finalSheet = newSh;

      if (DATA_MODE === 'server') {
        try {
          const saved = await serverCreateSheet({
            ...newSh,
            orderIds: matchedOrderIds,
          });
          finalSheet = { ...newSh, id: saved.id, sheetNumber: saved.sheetNumber, orderIds: matchedOrderIds };
        } catch (err) {
          logger.error('Failed to save sheet to server:', err);
          playBeep('error');
          throw err;
        }
      }

      setSheets(prevSheets => {
        const upserted = upsertSheets(prevSheets, finalSheet);
        const updatedSheets = upserted.map(s => {
          if (s.sheetNumber === finalSheet.sheetNumber) return finalSheet;
          const removed = (s.orderIds || []).filter(id => !matchedOrderIds.includes(id));
          return removed.length === (s.orderIds || []).length ? s : { ...s, orderIds: removed };
        });
        saveSheets(updatedSheets);
        return updatedSheets;
      });

      setOrders(prevOrders => {
        const updatedOrders = prevOrders.map(o => {
          if (matchedOrderIds.includes(o.id) || (finalSheet.orderIds || []).includes(o.id)) {
            const wasCancelled = o.status === 'CANCELLED';
            return {
              ...o,
              sheetNumber: finalSheet.sheetNumber,
              courierId: finalSheet.courierId,
              courierName: finalSheet.courierName,
              status: 'OD' as const,
              previousStatus: wasCancelled ? 'CANCELLED' : o.previousStatus,
              timeline: [
                ...(o.timeline || []),
                {
                  title: wasCancelled
                    ? `إعادة التوزيع بعد الإلغاء — شيت ${finalSheet.sheetNumber} (${finalSheet.courierName})`
                    : `ضرب على المندوب (${finalSheet.courierName})`,
                  time: timeStr,
                  user: currentUser,
                  notes: wasCancelled
                    ? 'أُعيدت للتوزيع من حالة ملغي صراحة عبر الشيت'
                    : `شيت رقم ${finalSheet.sheetNumber} - منطقة ${finalSheet.zone}`,
                },
              ],
            };
          }
          return o;
        });
        saveOrders(updatedOrders);
        return updatedOrders;
      });

      playBeep('success');
    },
    [currentUser, orders]
  );

  const handleReactivateOrders = useCallback(
    async (orderIds: string[], to: 'OD' | 'BL', courierId?: string): Promise<OrderItem[]> => {
      if (orderIds.length === 0) return [];
      const courier = to === 'OD' ? couriers.find(c => c.id === (courierId || '')) : undefined;
      if (to === 'OD' && !courier) {
        throw new Error('إعادة التفعيل إلى OD تتطلب مندوبا مسؤولا');
      }
      const timeStr = formatArabicDateTime();
      const buildReactivated = (o: OrderItem): OrderItem => ({
        ...o,
        previousStatus: o.status,
        status: to,
        deliveredByCourierId: undefined,
        deliveredByCourierName: undefined,
        courierId: to === 'OD' && courier ? courier.id : o.courierId,
        courierName: to === 'OD' && courier ? courier.name : o.courierName,
        timeline: [
          ...(o.timeline || []),
          {
            title: 'إعادة تفعيل الشحنة للتسليم',
            time: timeStr,
            user: currentUser,
            notes: `من [${o.status}] إلى [${to}]${to === 'OD' && courier ? ` — المندوب: ${courier.name}` : ''}`,
          },
        ],
      });

      if (DATA_MODE === 'server') {
        const results = await Promise.allSettled(
          orderIds.map(async oid => {
            await serverReactivateOrder(oid, { to, courierId });
            return oid;
          })
        );
        const failed = results.map((r, i) => ({ r, id: orderIds[i] })).filter(x => x.r.status === 'rejected');
        const succeededIds = new Set(
          results
            .map((r, i) => ({ r, id: orderIds[i] }))
            .filter(x => x.r.status === 'fulfilled')
            .map(x => x.id)
        );
        if (failed.length > 0) {
          const reasons = new Set(
            failed.map(x =>
              x.r.status === 'rejected'
                ? x.r.reason instanceof Error
                  ? x.r.reason.message
                  : 'خطأ غير معروف'
                : ''
            )
          );
          logger.error('Failed to reactivate orders on server:', [...reasons].join('، '));
          playBeep('error');
          throw new Error(`فشل إعادة تفعيل ${failed.length} بوليصة — السبب: ${[...reasons].join('، ')}`);
        }
        const transitioned: OrderItem[] = [];
        setOrders(prev => {
          const next = prev.map(o => {
            if (!succeededIds.has(o.id)) return o;
            const t = buildReactivated(o);
            transitioned.push(t);
            return t;
          });
          saveOrders(next);
          return next;
        });
        playBeep('success');
        return transitioned;
      }

      // Local mode: same transition rules on device
      const pool = [...orders, ...archiveOrders];
      const missing = orderIds.filter(oid => !pool.some(o => o.id === oid));
      if (missing.length > 0) throw new Error('الأوردر غير موجود');
      const notTerminal = orderIds.filter(oid => {
        const o = pool.find(x => x.id === oid)!;
        return o.status !== 'CR' && o.status !== 'CANCELLED';
      });
      if (notTerminal.length > 0) {
        throw new Error('إعادة التفعيل للأوردرات بحالة [CR/ملغي] فقط');
      }
      const transitioned = pool.filter(o => orderIds.includes(o.id)).map(o => buildReactivated(o));
      setOrders(prev => {
        const next = prev.map(o => transitioned.find(t => t.id === o.id) || o);
        saveOrders(next);
        return next;
      });
      playBeep('success');
      return transitioned;
    },
    [orders, archiveOrders, couriers, currentUser]
  );

  const handleBatchUpdateOrders = useCallback(async (updatedOrders: OrderItem[]) => {
    if (updatedOrders.length === 0) return;

    // تكافؤ محلي مع قاعدة السيرفر: الانتقال إلى CANCELLED يتطلب سببا مسجلا
    const byId = new Map(orders.map(o => [o.id, o]));
    for (const u of updatedOrders) {
      const prev = byId.get(u.id);
      if (u.status === 'CANCELLED' && (!prev || prev.status !== 'CANCELLED')) {
        const reason = (u.holdReason || '').trim();
        if (!reason) {
          playBeep('error');
          throw new Error(`للإلغاء اكتب السبب أو ملاحظة سريعة — بوليصة [${u.waybill}]`);
        }
      }
    }

    if (DATA_MODE === 'server') {
      const results = await Promise.allSettled(
        updatedOrders.map(async o => {
          const prevOrder = byId.get(o.id);
          const hasNewTimeline =
            Array.isArray(o.timeline) &&
            o.timeline.length > (Array.isArray(prevOrder?.timeline) ? prevOrder.timeline.length : 0);
          const lastTimelineNotes = hasNewTimeline
            ? o.timeline?.[o.timeline.length - 1]?.notes
            : undefined;
          const saved = await serverUpdateOrder(o.id, o, lastTimelineNotes);
          return saved;
        })
      );
      const serverUpdatedById = new Map<string, OrderItem>();
      const failureReasons = new Set<string>();
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') {
          serverUpdatedById.set(updatedOrders[i].id, r.value);
        } else {
          logger.error(`Update failed for order ${updatedOrders[i].waybill}:`, r.reason);
          failureReasons.add(r.reason instanceof Error ? r.reason.message : 'خطأ غير معروف');
        }
      });

      // حدّث الـ state والكاش فوراً للأوردرات التي نجحت فعلاً على السيرفر (حتى في حالة الفشل الجزئي)
      if (serverUpdatedById.size > 0) {
        setOrders(prev => {
          const next = prev.map(o => {
            const saved = serverUpdatedById.get(o.id);
            if (!saved) return o;
            const orderedTimeline = Array.isArray(saved.timeline)
              ? [...saved.timeline].sort(
                  (a, b) => new Date(a.time).getTime() - new Date(b.time).getTime()
                )
              : saved.timeline;
            return { ...o, ...saved, timeline: orderedTimeline };
          });
          saveOrders(next);
          return next;
        });
      }

      const failedCount = updatedOrders.length - serverUpdatedById.size;
      if (failedCount > 0) {
        logger.warn(`Batch update: ${failedCount} orders failed on server`);
        const reasonText =
          failureReasons.size > 0
            ? ` — السبب: ${[...failureReasons].join('، ')}`
            : ' — تحقق من الاتصال وأعد المحاولة';
        // إظهار الفشل للمستخدم بدلا من ادعاء النجاح — وإلا يرى الحالة متغيرة وهي لم تتغير
        if (serverUpdatedById.size === 0) {
          playBeep('error');
          throw new Error(`فشل تحديث ${failedCount} بوليصة على السيرفر${reasonText}`);
        }
        playBeep('error');
        throw new Error(`تم تحديث ${serverUpdatedById.size} بوليصة وفشل تحديث ${failedCount}${reasonText}`);
      }
    } else {
      const map = new Map(updatedOrders.map(u => [u.id, u]));
      setOrders(prev => {
        const next = prev.map(o => map.get(o.id) || o);
        saveOrders(next);
        return next;
      });
    }
  }, [orders]);

  const handleResetData = useCallback(() => {
    if (DATA_MODE === 'server') {
      alert('في وضع السيرفر، إعادة تعيين البيانات غير متاحة. البيانات محفوظة على الخادم.');
      return;
    }
    if (
      confirm('هل أنت متأكد من رغبتك في استعادة البيانات الافتراضية للنظام؟ سيتم مسح كل البيانات الحالية.')
    ) {
      resetAll();
      location.reload();
    }
  }, []);

  const handleSelectTab = useCallback((tab: string) => {
    setOrderDetailsId(null);
    setSheetDetailsNumber(null);
    setCurrentTab(tab);
    try {
      localStorage.setItem(TAB_STORAGE_KEY, tab);
    } catch {
      // تجاهل فشل التخزين المحلي
    }
  }, []);

  const handleTransferOrders = useCallback(
    async (orderIds: string[], targetSheetNumber: string, sourceSheetNumber?: string) => {
      const targetNum = targetSheetNumber.trim();
      if (!targetNum) throw new Error('اكتب رقم الشيت الهدف أولاً');
      const sourceNum = sourceSheetNumber || orders.find(o => orderIds.includes(o.id))?.sheetNumber || '';
      if (sourceNum && sourceNum === targetNum) throw new Error('الشيت الهدف هو نفس الشيت الحالي');
      if (orderIds.length === 0) return;
      const settledSelected = orders.filter(o => orderIds.includes(o.id) && (o.settlementId || o.supplyId));
      if (settledSelected.length > 0) {
        throw new Error(
          `لا يمكن نقل أوردرات متقفل حسابها: ${settledSelected.map(o => o.waybill).join('، ')}`
        );
      }
      // النقل قبل التسليم فقط — المسلّم لا يُنقل لمندوب آخر (مطابق للسيرفر)
      const nonTransferable = orders.filter(
        o => orderIds.includes(o.id) && !['BL', 'OD', 'POSTPONED', 'FOLLOW'].includes(o.status)
      );
      if (nonTransferable.length > 0) {
        throw new Error(
          `لا يمكن نقل أوردرات منتهية/مسلمة: ${nonTransferable.map(o => `[${o.waybill}:${o.status}]`).join('، ')} — النقل متاح فقط للحالات قبل التسليم`
        );
      }

      const targetSheet = sheets.find(s => s.sheetNumber === targetNum);

      // الشيت الهدف يجب أن يوجد مسبقا — لا إنشاء ضمني (مطابق للسيرفر).
      // أنشئ الشيت أولا من صفحة الشيتات ثم انقل إليه.
      if (!targetSheet) {
        throw new Error(`الشيت الهدف رقم [${targetNum}] غير موجود — أنشئ الشيت أولا ثم أعد النقل`);
      }

      const finalTarget = targetSheet;
      if (!finalTarget) return;

      const applyMove = (o: OrderItem) => ({
        ...o,
        sheetNumber: targetNum,
        courierId: finalTarget.courierId,
        courierName: finalTarget.courierName,
        status: 'OD' as const,
        timeline: [
          ...(o.timeline || []),
          {
            title: `نقل من شيت ${o.sheetNumber || ''} إلى شيت ${targetNum}`,
            time: formatArabicDateTime(),
            user: currentUser,
            notes: `تم نقل الشحنة إلى شيت ${targetNum} — المندوب: ${finalTarget.courierName}`,
          },
        ],
      });

      if (DATA_MODE === 'server') {
        try {
          const result = await serverTransferOrders(sourceNum, targetNum, orderIds);
          const transferredCount = result.transferred || orderIds.length;
          const transferredIds = orderIds.slice(0, transferredCount);
          setOrders(prevOrders => {
            const next = prevOrders.map(o => (transferredIds.includes(o.id) ? applyMove(o) : o));
            saveOrders(next);
            return next;
          });
        } catch (err) {
          logger.error('Failed to transfer orders on server:', err);
          playBeep('error');
          throw err;
        }
      } else {
        setOrders(prevOrders => {
          const next = prevOrders.map(o => (orderIds.includes(o.id) ? applyMove(o) : o));
          saveOrders(next);
          return next;
        });
      }

      // مزامنة قوائم الأوردرات داخل الشيتات محليا
      // مسح الشيت المصدر تلقائيا لو لم يتبق فيه أي أوردر
      setSheets(prevSheets => {
        const movedIds = new Set(orderIds);
        const next = prevSheets
          .map(s => {
            if (s.sheetNumber === targetNum) {
              const merged = [...(s.orderIds || [])];
              orderIds.forEach(id => {
                if (!merged.includes(id)) merged.push(id);
              });
              return { ...s, orderIds: merged };
            }
            if (sourceNum && s.sheetNumber === sourceNum) {
              return { ...s, orderIds: (s.orderIds || []).filter(id => !movedIds.has(id)) };
            }
            return s;
          })
          .filter(s => {
            if (sourceNum && s.sheetNumber === sourceNum) {
              const remaining = (s.orderIds || []).length;
              const stillThere = orders.some(o => o.sheetNumber === sourceNum && !movedIds.has(o.id));
              return remaining > 0 || stillThere;
            }
            return true;
          });
        saveSheets(next);
        return next;
      });

      if (DATA_MODE === 'server' && sourceNum) {
        try {
          const srcOnServer = await serverGetSheetByNumber(sourceNum);
          if (srcOnServer && (srcOnServer.orderIds || []).length === 0) {
            const src = sheets.find(s => s.sheetNumber === sourceNum);
            if (src) {
              await serverDeleteSheet(src.id);
              setSheets(prev => {
                const next = prev.filter(s => s.sheetNumber !== sourceNum);
                saveSheets(next);
                return next;
              });
            }
          }
        } catch (err) {
          logger.warn('Failed to auto-delete emptied source sheet:', err);
        }
      }

      playBeep('success');
    },
    [sheets, currentUser, orders]
  );

  return {
    users: DEFAULT_USERS,
    currentTab,
    isDataLoading,
    orderDetailsId,
    sheetDetailsNumber,
    handleSelectTab,
    openDetails,
    closeDetails,
    companies,
    orders,
    couriers,
    sheets,
    archiveOrders,
    zones,
    currentUser,
    detailOrders,
    handleSelectUser,
    handleBackup,
    handleRestore,
    fetchReturnEligible,
    fetchReturnTransactions,
    handleCreateReturnTransactions,
    handleCompleteReturn,
    handleCompleteReturns,
    handleCancelReturn,
    handlePreviewSettlement,
    handleCloseCompanySettlement,
    handleEligibleSupplyOrders,
    handlePreviewSupply,
    handleCreateSupply,
    handleVoidSupply,
    handleEligibleClosureOrders,
    handlePreviewClosure,
    handleCreateClosure,
    handleVoidClosure,
    handleClosureBalance,
    handleCreatePayment,
    handleVoidPayment,
    handleClosureAccount,
    handleListClosures,
    handleClosureStatement,
    handleLookupBill,
    handleCreateExchange,
    handleResolveExchange,
    handleListExchanges,
    handleFinanceLedger,
    handleAccountingSummary,
    handlePerformanceSummary,
    handleAddCompany,
    handleUpdateCompany,
    handleDeleteCompany,
    handleCompanyCommissionHistory,
    handleImportPickupOrders,
    handleAddCourier,
    handleDeleteCourier,
    handleUpdateCourierCommission,
    handleAddZone,
    handleDeleteZone,
    handleSaveSheet,
    handleBatchUpdateOrders,
    handleReactivateOrders,
    handleTransferOrders,
    handleResetData,
  };
};

export default useLogisticsData;
