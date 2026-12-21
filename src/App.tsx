import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { DATA_MODE } from './config/dataMode';
import { Sidebar } from './components/layout/Sidebar';
import { Header } from './components/layout/Header';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { useLogisticsData } from './hooks/useLogisticsData';
import { LoginPage } from './pages/Login/LoginPage';

// استيراد الصفحات
import { DashboardPage } from './pages/Dashboard/DashboardPage';
import { CompaniesPage } from './pages/Companies/CompaniesPage';
import { PickupPage } from './pages/Pickup/PickupPage';
import { StatusUpdatePage } from './pages/StatusUpdate/StatusUpdatePage';
import { SearchPage } from './pages/Search/SearchPage';
import { SheetsPage } from './pages/Sheets/SheetsPage';
import { UnupdatedSheetsPage } from './pages/UnupdatedSheets/UnupdatedSheetsPage';
import { CourierReturnPage } from './pages/CourierReturn/CourierReturnPage';
import { CouriersPage } from './pages/Couriers/CouriersPage';
import { ZonesPage } from './pages/Zones/ZonesPage';
import { ReturnsPage } from './pages/Returns/ReturnsPage';
import { ArchivePage } from './pages/Archive/ArchivePage';
import { SheetSettlementPage } from './pages/SheetSettlement/SheetSettlementPage';
import { AccountingPage } from './pages/Accounting/AccountingPage';
import { PerformancePage } from './pages/Performance/PerformancePage';
import { ExportPage } from './pages/Export/ExportPage';
import { OrderDetailsPage } from './pages/OrderDetails/OrderDetailsPage';
import { SheetDetailPage } from './pages/SheetDetails/SheetDetailPage';
import { getSheetOrders } from './services/dataRepository';

const getHashDetail = (): { type: 'order' | 'sheet' | null; value: string | null } => {
  try {
    const hash = window.location.hash;
    if (hash.startsWith('#/order/')) {
      return { type: 'order', value: decodeURIComponent(hash.slice(8)) };
    }
    if (hash.startsWith('#/sheet/')) {
      return { type: 'sheet', value: decodeURIComponent(hash.slice(8)) };
    }
  } catch {
    // malformed URI — treat as no detail
  }
  return { type: null, value: null };
};

// Inner app that uses auth context
const AppInner: React.FC = () => {
  const { isAuthenticated } = useAuth();

  // Server mode requires login; local mode works without auth
  if (DATA_MODE === 'server' && !isAuthenticated) {
    return <LoginPage />;
  }

  return <AppContent />;
};

const AppContent: React.FC = () => {
  const {
    users,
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
    handleCreateSupply,
    handleVoidSupply,
    handleFinanceLedger,
    handleEligibleClosureOrders,
    handleCreateClosure,
    handleVoidClosure,
    handleCreatePayment,
    handleVoidPayment,
    handleClosureAccount,
    handleClosureStatement,
    handleLookupBill,
    handleCreateExchange,
    handleResolveExchange,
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
    zones,
    handleAddZone,
    handleDeleteZone,
    handleSaveSheet,
    handleBatchUpdateOrders,
    handleReactivateOrders,
    handleTransferOrders,
    handleResetData,
    handleListClosures,
  } = useLogisticsData();

  const listOpenClosures = useCallback(
    (companyId: string) => handleListClosures({ companyId, status: 'Open' }),
    [handleListClosures]
  );

  const [hashDetail, setHashDetail] = useState(() => getHashDetail());

  // عدد الشيتات المعلقة (بها أوردرات لم تحدث بعد) — يظهر بجانب تبويبها
  const unupdatedSheetsCount = useMemo(() => {
    return sheets.filter(s => getSheetOrders(s, orders).some(o => o.status === 'OD')).length;
  }, [sheets, orders]);

  useEffect(() => {
    const onHashChange = () => {
      setHashDetail(getHashDetail());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const isElectron = typeof window !== 'undefined' && window.electronAPI;
  const hashDetailActive = !isElectron && hashDetail.type && hashDetail.value;

  return (
    <ErrorBoundary fallbackTitle="حدث خطأ في النظام الرئيسي">
      {isDataLoading ? (
        <div className="flex h-screen items-center justify-center bg-[#f4f4f0]" dir="rtl">
          <div className="text-center space-y-4">
            <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-sm font-bold text-zinc-600">جاري تحميل البيانات من السيرفر...</p>
          </div>
        </div>
      ) : (
        <div className="flex h-screen overflow-hidden bg-[#f4f4f0] text-zinc-800 font-sans" dir="rtl">
          {!hashDetailActive && (
            <Sidebar
              currentTab={currentTab}
              onSelectTab={handleSelectTab}
              sheetsCount={unupdatedSheetsCount}
              currentUser={currentUser}
              users={users}
              onSelectUser={handleSelectUser}
              onBackup={handleBackup}
              onRestore={handleRestore}
              onResetData={handleResetData}
            />
          )}

          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {!hashDetailActive && (
              <Header
                currentTab={currentTab}
                isOrderDetailsOpen={Boolean(orderDetailsId) || Boolean(sheetDetailsNumber)}
              />
            )}

            <main className="flex-1 overflow-y-auto p-6 md:p-8">
              {hashDetailActive ? (
                hashDetail.type === 'sheet' ? (
                  <ErrorBoundary fallbackTitle="تعذر عرض تفاصيل الشيت">
                    <SheetDetailPage
                      sheetNumber={hashDetail.value!}
                      sheets={sheets}
                      couriers={couriers}
                      orders={orders}
                      onBack={() => {
                        window.history.back();
                      }}
                      onViewOrder={openDetails}
                    />
                  </ErrorBoundary>
                ) : hashDetail.type === 'order' ? (
                  <ErrorBoundary fallbackTitle="تعذر عرض تفاصيل الأوردر">
                    <OrderDetailsPage
                      orderId={hashDetail.value!}
                      orders={detailOrders}
                      companies={companies}
                      couriers={couriers}
                      onLookupBill={handleLookupBill}
                      onCreateExchange={handleCreateExchange}
                      onResolveExchange={handleResolveExchange}
                      onBack={() => {
                        window.history.back();
                      }}
                    />
                  </ErrorBoundary>
                ) : null
              ) : sheetDetailsNumber ? (
                <ErrorBoundary fallbackTitle="تعذر عرض تفاصيل الشيت">
                  <SheetDetailPage
                    sheetNumber={sheetDetailsNumber}
                    sheets={sheets}
                    couriers={couriers}
                    orders={orders}
                    onBack={closeDetails}
                    onViewOrder={openDetails}
                  />
                </ErrorBoundary>
              ) : orderDetailsId ? (
                <ErrorBoundary fallbackTitle="تعذر عرض تفاصيل الأوردر">
                  <OrderDetailsPage orderId={orderDetailsId} orders={detailOrders} companies={companies} couriers={couriers} onLookupBill={handleLookupBill} onCreateExchange={handleCreateExchange} onResolveExchange={handleResolveExchange} onBack={closeDetails} />
                </ErrorBoundary>
              ) : (
                <>
                  {currentTab === 'dashboard' && (
                    <ErrorBoundary fallbackTitle="تعذر عرض الإحصائيات">
                      <DashboardPage orders={orders} onViewDetails={openDetails} />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'companies' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة الشركات">
                      <CompaniesPage
                        companies={companies}
                        onAddCompany={handleAddCompany}
                        onUpdateCompany={handleUpdateCompany}
                        onDeleteCompany={handleDeleteCompany}
                        onCompanyCommissionHistory={handleCompanyCommissionHistory}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'pickup' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة رفع شيت البيك أب">
                      <PickupPage
                        companies={companies}
                        zones={zones}
                        currentUser={currentUser}
                        onImportOrders={handleImportPickupOrders}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'status_update' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة تحديث الحالات">
                      <StatusUpdatePage
                        orders={orders}
                        couriers={couriers}
                        currentUser={currentUser}
                        onSaveOrders={handleBatchUpdateOrders}
                        onViewDetails={openDetails}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'search' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة البحث">
                      <SearchPage orders={orders} archiveOrders={archiveOrders} onViewDetails={openDetails} onLookupBill={handleLookupBill} />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'sheets' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة شيتات التوزيع">
                      <SheetsPage
                        sheets={sheets}
                        couriers={couriers}
                        orders={orders}
                        zones={zones}
                        currentUser={currentUser}
                        onSaveSheet={handleSaveSheet}
                        onBatchUpdateOrders={handleBatchUpdateOrders}
                        onTransferOrders={handleTransferOrders}
                        onViewOrder={openDetails}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'unupdated_sheets' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة شيتات لم يتم تحديثها">
                      <UnupdatedSheetsPage
                        sheets={sheets}
                        couriers={couriers}
                        orders={orders}
                        currentUser={currentUser}
                        onBatchUpdateOrders={handleBatchUpdateOrders}
                        onViewDetails={openDetails}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'courier_return' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة عودة مندوب">
                      <CourierReturnPage
                        sheets={sheets}
                        couriers={couriers}
                        companies={companies}
                        orders={orders}
                        currentUser={currentUser}
                        onBatchUpdateOrders={handleBatchUpdateOrders}
                        onViewDetails={openDetails}
                        onTransferOrders={handleTransferOrders}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'couriers' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة المناديب والعمولات">
                      <CouriersPage
                        couriers={couriers}
                        zones={zones}
                        onAddCourier={handleAddCourier}
                        onDeleteCourier={handleDeleteCourier}
                        onUpdateCourierCommission={handleUpdateCourierCommission}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'zones' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة خطوط السير">
                      <ZonesPage
                        zones={zones}
                        couriersCountByZone={couriers.reduce<Record<string, number>>((acc, c) => {
                          acc[c.zone] = (acc[c.zone] || 0) + 1;
                          return acc;
                        }, {})}
                        onAddZone={handleAddZone}
                        onDeleteZone={handleDeleteZone}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'returns' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة إقفال الشيت">
                      <ReturnsPage
                        onFetchEligible={fetchReturnEligible}
                        onFetchTransactions={fetchReturnTransactions}
                        onCreateReturns={handleCreateReturnTransactions}
                        onCompleteReturn={handleCompleteReturn}
                        onCompleteReturns={handleCompleteReturns}
                        onCancelReturn={handleCancelReturn}
                        onViewDetails={openDetails}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'archive' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح أرشيف الشحنات">
                      <ArchivePage
                        archiveOrders={archiveOrders}
                        companies={companies}
                        couriers={couriers}
                        onViewDetails={openDetails}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'financial_settlement' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة تقفيل الشيتات">
                      <SheetSettlementPage
                        companies={companies}
                        onPreviewSettlement={handlePreviewSettlement}
                        onCloseCompanySettlement={handleCloseCompanySettlement}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'accounting' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح كشف الحساب">
                      <AccountingPage
                        companies={companies}
                        onFetchAccounting={handleAccountingSummary}
                        onEligibleSupplyOrders={handleEligibleSupplyOrders}
                        onCreateSupply={handleCreateSupply}
                        onVoidSupply={handleVoidSupply}
                        onListOpenClosures={listOpenClosures}
                        onFinanceLedger={handleFinanceLedger}
                        onEligibleClosureOrders={handleEligibleClosureOrders}
                        onCreateClosure={handleCreateClosure}
                        onVoidClosure={handleVoidClosure}
                        onCreatePayment={handleCreatePayment}
                        onVoidPayment={handleVoidPayment}
                        onClosureAccount={handleClosureAccount}
                        onClosureStatement={handleClosureStatement}
                        onViewDetails={openDetails}
                      />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'performance' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة الأداء">
                      <PerformancePage onFetchPerformance={handlePerformanceSummary} />
                    </ErrorBoundary>
                  )}

                  {currentTab === 'export_excel' && (
                    <ErrorBoundary fallbackTitle="تعذر فتح شاشة التصدير">
                      <ExportPage orders={orders} sheets={sheets} companies={companies} />
                    </ErrorBoundary>
                  )}
                </>
              )}
            </main>
          </div>
        </div>
      )}
    </ErrorBoundary>
  );
};

// Wrap with AuthProvider
export const App: React.FC = () => (
  <AuthProvider>
    <AppInner />
  </AuthProvider>
);

export default App;
