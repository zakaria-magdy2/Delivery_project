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
  saveCompanies,
  saveOrders,
  saveCouriers,
  saveSheets,
  saveArchive,
  saveZones,
  upsertSheets,
  bulkImportOrders,
  createOrder,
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
  serverCreateOrder,
  serverBulkCreateOrders,
  serverUpdateOrderStatus,
  serverUpdateOrder,
  serverLoadSheets,
  serverCreateSheet,
  serverTransferOrders,
  serverGetSheetByNumber,
  serverDeleteSheet,
} from '../services/serverOrders';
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

  const openSheetDetails = (sheetNumber: string) => {
    const isElectron = typeof window !== 'undefined' && window.electronAPI;
    if (isElectron) {
      setPrevTab(currentTab);
      setSheetDetailsNumber(sheetNumber);
      setOrderDetailsId(null);
    } else {
      window.open(`#/sheet/${sheetNumber}`, '_blank');
    }
  };

  const closeDetails = () => {
    setOrderDetailsId(null);
    setSheetDetailsNumber(null);
    setCurrentTab(prevTab);
  };

  const detailOrders = useMemo(() => [...archiveOrders, ...orders], [archiveOrders, orders]);

  const handleReturnOrders = useCallback(
    async (orderIdsToReturn: string[]) => {
      const today = getTodayDateStr();
      const timeStr = formatArabicDateTime();

      let succeededIds = new Set<string>();

      if (DATA_MODE === 'server') {
        const pool = [...orders, ...archiveOrders];
        const ordersToReturnNow = pool.filter(o => orderIdsToReturn.includes(o.id));
        const results = await Promise.allSettled(
          ordersToReturnNow.map(async o => {
            if (o.status === 'OK' || o.status === 'COLLECTED') {
              // For delivered/collected orders with return items (PARTIAL/EXCHANGE/SHIPPING_ONLY), keep status and mark returnedAt
              await serverUpdateOrderStatus(o.id, o.status, o.subStatus, o.collectedAmount);
            } else {
              await serverUpdateOrderStatus(
                o.id,
                'RETURNED_TO_SENDER' as OrderStatus,
                undefined,
                o.collectedAmount
              );
            }
            return o.id;
          })
        );
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') succeededIds.add(ordersToReturnNow[i].id);
        });
        const failedCount = orderIdsToReturn.length - succeededIds.size;
        if (failedCount > 0) {
          logger.warn(`Return: ${failedCount} orders failed to update on server`);
        }
      } else {
        succeededIds = new Set(orderIdsToReturn);
      }

      if (succeededIds.size === 0) return;

      const returnedItemsToArchive: OrderItem[] = [];

      // 1. Update in active orders
      const updatedActiveOrders = orders
        .map(o => {
          if (!succeededIds.has(o.id)) return o;

          const revWaybill = o.reverseWaybill || (o.waybill ? `${o.waybill}R` : '');
          const isOkWithReturn =
            (o.status === 'OK' || o.status === 'COLLECTED') &&
            (o.subStatus === 'PARTIAL' || o.subStatus === 'SHIPPING_ONLY' || o.subStatus === 'EXCHANGE');

          // Archive record for the return
          returnedItemsToArchive.push({
            ...o,
            id: isOkWithReturn ? `ret-${o.id}-${Date.now()}` : o.id,
            waybill: isOkWithReturn && revWaybill ? revWaybill : o.waybill,
            previousStatus: o.status,
            status: 'RETURNED_TO_SENDER' as const,
            returnedDate: today,
            returnedAt: timeStr,
            returnedBy: currentUser,
            returnedToCompany: true,
            notes: isOkWithReturn
              ? `طرد مرتجع تابع للبوليصة الأصلية [${o.waybill}] — نوع العملية: ${o.subStatus === 'EXCHANGE' ? 'استبدال' : o.subStatus === 'PARTIAL' ? 'تسليم جزئي' : 'شحن فقط'}`
              : o.notes,
            timeline: [
              ...(o.timeline || []),
              {
                title: isOkWithReturn ? `إرجاع طرد مرتجع (${revWaybill}) للشركة` : 'إرجاع للشركة (مرتجع)',
                time: timeStr,
                user: currentUser,
                notes: `تم تسليم المرتجع للشركة الراسلة (${o.companyName})`,
              },
            ],
          });

          // If it was OK with partial/exchange return, keep it in active orders as OK with returnedToCompany: true
          if (isOkWithReturn) {
            return {
              ...o,
              returnedDate: today,
              returnedAt: timeStr,
              returnedBy: currentUser,
              returnedToCompany: true,
              timeline: [
                ...(o.timeline || []),
                {
                  title: `تم إرجاع الطرد المرتجع (${revWaybill}) للشركة الراسلة`,
                  time: timeStr,
                  user: currentUser,
                  notes: `تم تسليم الطرد المرتجع للشركة الراسلة (${o.companyName}) بنجاح`,
                },
              ],
            };
          }

          // For cancelled / CR, it leaves active orders to archive
          return null;
        })
        .filter((o): o is OrderItem => o !== null);

      // 2. Also update in archiveOrders if the order was already archived (e.g. settled COLLECTED order)
      const updatedArchiveOrders = archiveOrders.map(o => {
        if (!succeededIds.has(o.id)) return o;
        const revWaybill = o.reverseWaybill || (o.waybill ? `${o.waybill}R` : '');
        return {
          ...o,
          returnedDate: today,
          returnedAt: timeStr,
          returnedBy: currentUser,
          returnedToCompany: true,
          timeline: [
            ...(o.timeline || []),
            {
              title: `تم إرجاع الطرد المرتجع (${revWaybill}) للشركة الراسلة`,
              time: timeStr,
              user: currentUser,
              notes: `تم تسليم الطرد المرتجع للشركة الراسلة (${o.companyName}) بنجاح`,
            },
          ],
        };
      });

      setOrders(updatedActiveOrders);
      saveOrders(updatedActiveOrders);

      setArchiveOrders(() => {
        const combined = [...returnedItemsToArchive, ...updatedArchiveOrders];
        // Deduplicate by ID
        const seen = new Set<string>();
        const deduped: OrderItem[] = [];
        for (const item of combined) {
          if (!seen.has(item.id)) {
            seen.add(item.id);
            deduped.push(item);
          }
        }
        saveArchive(deduped);
        return deduped;
      });

      playBeep('success');
    },
    [currentUser, orders, archiveOrders]
  );

  const handleSettleOrders = useCallback(
    async (orderIdsToSettle: string[]) => {
      const timeStr = formatArabicDateTime();
      let succeededIds = new Set<string>();

      if (DATA_MODE === 'server') {
        const ordersToSettleNow = orders.filter(o => orderIdsToSettle.includes(o.id));
        const results = await Promise.allSettled(
          ordersToSettleNow.map(async o => {
            await serverUpdateOrderStatus(o.id, 'COLLECTED' as OrderStatus, o.subStatus, o.collectedAmount);
            return o.id;
          })
        );
        results.forEach((r, i) => {
          if (r.status === 'fulfilled') succeededIds.add(ordersToSettleNow[i].id);
        });
      } else {
        succeededIds = new Set(orderIdsToSettle);
      }

      if (succeededIds.size > 0) {
        const settledItemsToArchive: OrderItem[] = [];

        orders.forEach(o => {
          if (succeededIds.has(o.id)) {
            const collected = o.collectedAmount ?? 0;
            settledItemsToArchive.push({
              ...o,
              previousStatus: o.status,
              status: 'COLLECTED' as OrderStatus,
              settledAt: timeStr,
              settledBy: currentUser,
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

        // 1. Remove from active orders in the branch/system
        setOrders(prevOrders => {
          const remainingOrders = prevOrders.filter(o => !succeededIds.has(o.id));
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
      }
    },
    [currentUser, orders]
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

  const handleCreateOrder = useCallback(async (newOrder: OrderItem) => {
    if (DATA_MODE === 'server') {
      try {
        // استخدام بيانات السيرفر الحقيقية حتى لا يختلف المعرف المحلي عن السيرفر
        const saved = await serverCreateOrder(newOrder);
        setOrders(prev => [saved, ...prev]);
        playBeep('success');
        return { added: true, order: saved, message: 'تم الإضافة بنجاح' };
      } catch (err) {
        logger.error('Failed to create order on server:', err);
        playBeep('error');
        return {
          added: false,
          order: newOrder,
          message: `فشل الحفظ: ${err instanceof Error ? err.message : 'خطأ'}`,
        };
      }
    }
    const result = createOrder(newOrder);
    if (result.added) {
      setOrders(prev => [result.order, ...prev]);
      playBeep('success');
    } else {
      playBeep('error');
    }
    return result;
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
    openSheetDetails,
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
    handleReturnOrders,
    handleSettleOrders,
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
    handleCreateOrder,
    handleTransferOrders,
    handleResetData,
  };
};

export default useLogisticsData;
