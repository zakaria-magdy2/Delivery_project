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
  saveCompanies,
  saveOrders,
  saveCouriers,
  saveSheets,
  saveArchive,
  saveZones,
  saveSettlements,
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
  serverLoadCouriers,
  serverSaveCourier,
  serverDeleteCourier,
} from '../services/serverData';
import {
  serverLoadOrders,
  serverLoadArchive,
  serverBulkCreateOrders,
  serverUpdateOrder,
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
  serverFetchReturnEligible,
  serverCreateReturns,
  serverCompleteReturn,
  serverCancelReturn,
  serverListReturns,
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
import { getTodayDateStr, formatArabicDateTime } from '../utils/dateUtils';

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
        const [serverCompanies, serverCouriers, serverOrdersResult, serverSheets, serverArchive] =
          await Promise.all([
            serverLoadCompanies(),
            serverLoadCouriers(),
            serverLoadOrders(),
            serverLoadSheets(),
            serverLoadArchive(),
          ]);

        if (serverCompanies.length > 0) setCompanies(serverCompanies);
        if (serverCouriers.length > 0) setCouriers(serverCouriers);
        if (serverOrdersResult.data.length > 0) setOrders(serverOrdersResult.data);
        if (serverSheets.length > 0) setSheets(serverSheets);
        if (serverArchive.length > 0) setArchiveOrders(serverArchive);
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
    }): Promise<{ records: SettlementRecord[]; settledOrderIds: string[] }> => {
      if (DATA_MODE === 'server') {
        try {
          const { records, settledOrderIds } = await serverCloseSettlement({
            sheetNumbers: input.sheetNumbers,
            companyId: input.companyId,
            companyName: input.companyName,
          });
          const recByOrder = new Map<string, string>();
          for (const rec of records) {
            for (const oid of rec.orderIds) recByOrder.set(oid, rec.id);
          }
          applySettledLocally(new Set(settledOrderIds), recByOrder);
          return { records, settledOrderIds };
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
      return { records: newRecords, settledOrderIds: pool.map(o => o.id) };
    },
    [orders, companies, couriers, currentUser, applySettledLocally]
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
      const inRange = [...seen.values()].filter(o => {
        const d = (o.shippingDate || '').slice(0, 10);
        if (!d || d < filter.from || d > filter.to) return false;
        if (filter.companyId && o.companyId !== filter.companyId) return false;
        if (filter.sheetNumber && o.sheetNumber !== filter.sheetNumber) return false;
        return true;
      });
      const groups = groupOrdersByCompany(inRange);
      const companyList = [...groups.values()].map(g => {
        const items = g.list.map(o => ({ id: o.id, finance: computeOrderFinance(o, companies, couriers) }));
        const agg = aggregateCompanyFinance(g.companyId, g.companyName, items);
        const financeById = new Map(items.map(i => [i.id, i.finance]));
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
            const f = financeById.get(o.id)!;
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
              isReturned: f.isReturned,
              needsReview: f.needsReview,
            };
          }),
        };
      });
      companyList.sort((a, b) => b.companyCommissionTotal - a.companyCommissionTotal);
      const sum = (f: (c: (typeof companyList)[number]) => number): number =>
        Math.round(companyList.reduce((s, c) => s + f(c), 0) * 100) / 100;
      return {
        kind: 'report',
        finalized: false,
        range: { from: filter.from, to: filter.to, timezone: 'Africa/Cairo' },
        companies: companyList,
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
      setCompanies(prev => [saved, ...prev]);
      return;
    }
    setCompanies(prev => [newComp, ...prev]);
  }, []);

  const handleUpdateCompany = useCallback(async (id: string, updates: Partial<CompanyItem>) => {
    if (DATA_MODE === 'server') {
      const updated = await serverSaveCompany({ id, ...updates });
      setCompanies(prev => prev.map(c => (c.id === id ? updated : c)));
      return;
    }
    setCompanies(prev => prev.map(c => (c.id === id ? { ...c, ...updates } : c)));
  }, []);

  const handleDeleteCompany = useCallback(async (id: string) => {
    if (DATA_MODE === 'server') {
      await serverDeleteCompany(id);
      setCompanies(prev => prev.filter(c => c.id !== id));
      return;
    }
    setCompanies(prev => prev.filter(c => c.id !== id));
  }, []);

  const handleImportPickupOrders = useCallback(async (newOrders: OrderItem[]): Promise<number> => {
    if (DATA_MODE === 'server') {
      try {
        const result = await serverBulkCreateOrders(newOrders);
        if (result.createdOrders.length > 0) {
          setOrders(prev => {
            const existingWaybills = new Set(prev.map(o => o.waybill.toUpperCase()));
            const newFromServer = result.createdOrders.filter(
              (o: OrderItem) => !existingWaybills.has(o.waybill.toUpperCase())
            );
            const combined = [...newFromServer, ...prev];
            saveOrders(combined);
            return combined;
          });
        }
        playBeep('success');
        return result.created || newOrders.length;
      } catch (err) {
        logger.warn('Server bulk create failed, saving to local storage fallback:', err);
        const currentOrders = loadOrders();
        const result = bulkImportOrders(currentOrders, newOrders);
        setOrders(result.orders);
        saveOrders(result.orders);
        if (result.added > 0) playBeep('success');
        return result.added;
      }
    }
    const currentOrders = loadOrders();
    const result = bulkImportOrders(currentOrders, newOrders);
    setOrders(result.orders);
    saveOrders(result.orders);
    if (result.added > 0) playBeep('success');
    return result.added;
  }, []);

  const handleAddCourier = useCallback(async (newCourier: CourierItem) => {
    if (DATA_MODE === 'server') {
      // إزالة المعرف المحلي المؤقت حتى يسلك مسار الإنشاء وليس التحديث
      const { id: _tempId, ...payload } = newCourier;
      void _tempId;
      const saved = await serverSaveCourier(payload);
      setCouriers(prev => [...prev, saved]);
      return;
    }
    setCouriers(prev => [...prev, newCourier]);
  }, []);

  const handleDeleteCourier = useCallback(async (id: string) => {
    if (DATA_MODE === 'server') {
      await serverDeleteCourier(id);
      setCouriers(prev => prev.filter(c => c.id !== id));
      return;
    }
    setCouriers(prev => prev.filter(c => c.id !== id));
  }, []);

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
            return {
              ...o,
              sheetNumber: finalSheet.sheetNumber,
              courierId: finalSheet.courierId,
              courierName: finalSheet.courierName,
              status: 'OD' as const,
              timeline: [
                ...(o.timeline || []),
                {
                  title: `ضرب على المندوب (${finalSheet.courierName})`,
                  time: timeStr,
                  user: currentUser,
                  notes: `شيت رقم ${finalSheet.sheetNumber} - منطقة ${finalSheet.zone}`,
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
    [currentUser]
  );

  const handleBatchUpdateOrders = useCallback(async (updatedOrders: OrderItem[]) => {
    if (updatedOrders.length === 0) return;

    if (DATA_MODE === 'server') {
      const results = await Promise.allSettled(
        updatedOrders.map(async o => {
          await serverUpdateOrder(o.id, o);
          return o.id;
        })
      );
      const succeededIds = new Set<string>();
      const failureReasons = new Set<string>();
      results.forEach((r, i) => {
        if (r.status === 'fulfilled') {
          succeededIds.add(updatedOrders[i].id);
        } else {
          logger.error(`Update failed for order ${updatedOrders[i].waybill}:`, r.reason);
          failureReasons.add(r.reason instanceof Error ? r.reason.message : 'خطأ غير معروف');
        }
      });
      const failedCount = updatedOrders.length - succeededIds.size;
      if (failedCount > 0) {
        logger.warn(`Batch update: ${failedCount} orders failed on server`);
      }
      const reasonText =
        failureReasons.size > 0
          ? ` — السبب: ${[...failureReasons].join('، ')}`
          : ' — تحقق من الاتصال وأعد المحاولة';
      // إظهار الفشل للمستخدم بدلا من ادعاء النجاح — وإلا يرى الحالة متغيرة وهي لم تتغير
      if (succeededIds.size === 0) {
        playBeep('error');
        throw new Error(`فشل تحديث ${failedCount} بوليصة على السيرفر${reasonText}`);
      }
      if (failedCount > 0) {
        playBeep('error');
        throw new Error(`تم تحديث ${succeededIds.size} بوليصة وفشل تحديث ${failedCount}${reasonText}`);
      }
      const map = new Map(updatedOrders.filter(o => succeededIds.has(o.id)).map(u => [u.id, u]));
      setOrders(prev => {
        const next = prev.map(o => map.get(o.id) || o);
        saveOrders(next);
        return next;
      });
    } else {
      const map = new Map(updatedOrders.map(u => [u.id, u]));
      setOrders(prev => {
        const next = prev.map(o => map.get(o.id) || o);
        saveOrders(next);
        return next;
      });
    }
  }, []);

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
      const settledSelected = orders.filter(o => orderIds.includes(o.id) && o.settlementId);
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

      let targetSheet = sheets.find(s => s.sheetNumber === targetNum);
      const sourceSheet = sourceNum ? sheets.find(s => s.sheetNumber === sourceNum) : undefined;

      // إنشاء شيت الهدف تلقائيا لو غير موجود — بنفس مندوب ومنطقة المصدر
      if (!targetSheet) {
        const firstOrder = orders.find(o => orderIds.includes(o.id));
        const newSheetBase = {
          sheetNumber: targetNum,
          courierId: sourceSheet?.courierId || firstOrder?.courierId || '',
          courierName: sourceSheet?.courierName || firstOrder?.courierName || 'مندوب عام',
          date: getTodayDateStr(),
          zone: sourceSheet?.zone || firstOrder?.zone || '',
          orderIds: [] as string[],
        };
        if (DATA_MODE === 'server') {
          try {
            const created = await serverCreateSheet(newSheetBase);
            targetSheet = { ...newSheetBase, id: created.id };
            setSheets(prev => [targetSheet as SheetItem, ...prev]);
          } catch (err) {
            logger.error('Failed to create target sheet:', err);
            playBeep('error');
            throw err;
          }
        } else {
          targetSheet = { ...newSheetBase, id: 'sh-' + Date.now() };
          const createdSheet = targetSheet;
          setSheets(prev => [createdSheet, ...prev]);
          saveSheets([createdSheet, ...sheets]);
        }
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
    handleCancelReturn,
    handlePreviewSettlement,
    handleCloseCompanySettlement,
    handleAccountingSummary,
    handlePerformanceSummary,
    handleAddCompany,
    handleUpdateCompany,
    handleDeleteCompany,
    handleImportPickupOrders,
    handleAddCourier,
    handleDeleteCourier,
    handleUpdateCourierCommission,
    handleAddZone,
    handleDeleteZone,
    handleSaveSheet,
    handleBatchUpdateOrders,
    handleTransferOrders,
    handleResetData,
  };
};

export default useLogisticsData;
