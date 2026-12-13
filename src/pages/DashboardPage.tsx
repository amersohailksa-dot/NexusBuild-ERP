import React, { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
  LineChart,
  Line,
} from 'recharts';
import {
  AlertTriangle,
  Plus,
  Database,
  Clock,
  CheckCircle2,
  XCircle,
  Search,
  FileText,
  Building2,
  Activity,
  ArrowUpRight,
  Layers,
  PackageCheck,
  ShoppingBag,
  TrendingUp,
  ArrowDownLeft,
  ArrowUpFromLine,
  Boxes,
  Wallet,
  ClipboardList,
  Truck,
  Receipt,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useTheme } from '../context/ThemeContext';
import { useDateFormat } from '../context/DateFormatContext';
import { KpiTone } from '../config/themes';
import { ErpDocument, ModuleKey, NavFilterState, POStatus } from '../types/erp';
import { getSequentialSerialNumber } from '../utils/sequentialNumbering';
import {
  cleanItemDescription,
  formatCurrency,
  formatDateDMY,
  formatQty,
  formatYearMonthDisplay,
  getYearMonthKey,
  round2,
} from '../utils/formatters';
import { buildDashboardProjectDistribution } from '../utils/projectConsolidation';
import { seedSampleMepOperationalData } from '../services/erpService';
import { useToast } from '../components/ui/Toast';
import { DocumentPreviewModal } from '../components/ui/DocumentPreviewModal';
import { applicationLogo, COMPANY_SUBTITLE } from '../config/branding';

interface DashboardPageProps {
  onNavigate: (module: ModuleKey, filterOrQuery?: NavFilterState | string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({ onNavigate }) => {
  const { profile, isAdmin, canAccessProject, hasModuleAccess } = useAuth();
  const { effectiveTheme } = useTheme();
  const { dateFormat } = useDateFormat();
  const {
    dataLoading,
    dataError,
    accessibleProjects,
    purchaseOrders,
    stockReceipts,
    stockIssues,
    enrichedInventory,
    scopedAuditLogs,
    documents,
    metrics,
    selectedProjectId,
    setSelectedProjectId,
    canViewAllProjects,
    effectiveSettings,
  } = useErpData();
  const { showToast } = useToast();
  const [seeding, setSeeding] = useState(false);
  const [quickSearch, setQuickSearch] = useState('');
  const [previewDocs, setPreviewDocs] = useState<{ title: string; docs: ErpDocument[] } | null>(null);

  useEffect(() => {
    setPreviewDocs(null);
  }, [selectedProjectId]);

  const activeScopeLabel = useMemo(() => {
    if (selectedProjectId === 'ALL' && canViewAllProjects) {
      return `All Authorized Projects (${accessibleProjects.length})`;
    }
    const proj = accessibleProjects.find((p) => p.id === selectedProjectId);
    return proj ? `${proj.projectCode} — ${proj.projectName}` : 'No Project Assigned';
  }, [selectedProjectId, canViewAllProjects, accessibleProjects]);

  const scopeFilter = <T extends { projectId: string }>(arr: T[]): T[] =>
    arr.filter((item) => {
      if (!canAccessProject(item.projectId)) return false;
      if (selectedProjectId !== 'ALL' && item.projectId !== selectedProjectId) return false;
      return true;
    });

  const scopedPOs = useMemo(() => scopeFilter(purchaseOrders), [purchaseOrders, selectedProjectId, profile]);
  const scopedReceipts = useMemo(() => scopeFilter(stockReceipts), [stockReceipts, selectedProjectId, profile]);
  const scopedIssues = useMemo(() => scopeFilter(stockIssues), [stockIssues, selectedProjectId, profile]);
  const scopedDocs = useMemo(() => scopeFilter(documents), [documents, selectedProjectId, profile]);

  // Chart 1: Monthly Stock IN vs Stock OUT
  const monthlyData = useMemo(() => {
    const map = new Map<string, { month: string; stockIn: number; stockOut: number }>();
    for (const r of scopedReceipts) {
      const month = getYearMonthKey(r.receivedDate);
      const entry = map.get(month) || { month, stockIn: 0, stockOut: 0 };
      entry.stockIn = round2(entry.stockIn + r.stockInQty);
      map.set(month, entry);
    }
    for (const i of scopedIssues) {
      const month = getYearMonthKey(i.issueDate);
      const entry = map.get(month) || { month, stockIn: 0, stockOut: 0 };
      const netOut = round2(i.stockOutQty - i.returnedQty);
      entry.stockOut = round2(entry.stockOut + Math.max(0, netOut));
      map.set(month, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }, [scopedReceipts, scopedIssues]);

  // Chart 2 & 6: Project-wise Inventory Distribution & Financial Valuation
  const projectData = useMemo(
    () => buildDashboardProjectDistribution(enrichedInventory, accessibleProjects),
    [enrichedInventory, accessibleProjects]
  );

  // Chart 3: Department-wise Material Distribution
  const departmentData = useMemo(() => {
    const map = new Map<string, { department: string; balanceQty: number; value: number }>();
    for (const row of enrichedInventory) {
      const entry = map.get(row.department) || { department: row.department, balanceQty: 0, value: 0 };
      entry.balanceQty = round2(entry.balanceQty + row.balanceQty);
      entry.value = round2(entry.value + row.inventoryValue);
      map.set(row.department, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.value - a.value);
  }, [enrichedInventory]);

  // Chart 4: Monthly Purchase Order Value
  const monthlyPoValueData = useMemo(() => {
    const map = new Map<string, { month: string; poValue: number; poCount: number }>();
    for (const po of scopedPOs) {
      const month = getYearMonthKey(po.poDate);
      const entry = map.get(month) || { month, poValue: 0, poCount: 0 };
      entry.poValue = round2(entry.poValue + po.grandTotalAmount);
      entry.poCount += 1;
      map.set(month, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.month.localeCompare(b.month));
  }, [scopedPOs]);

  // Chart 5: Purchase Order Receiving Status
  const poStatusData = useMemo(
    () => [
      { name: 'Pending', value: metrics.pendingPOs, color: effectiveTheme.poStatusColors.pending },
      { name: 'Partially Received', value: metrics.partiallyReceivedPOs, color: effectiveTheme.poStatusColors.partial },
      { name: 'Fully Received', value: metrics.fullyReceivedPOs, color: effectiveTheme.poStatusColors.full },
    ],
    [metrics, effectiveTheme.poStatusColors]
  );

  const tooltipContentStyle = useMemo<React.CSSProperties | undefined>(
    () =>
      effectiveTheme.isDarkSurface
        ? {
            backgroundColor: '#0f172a',
            borderColor: '#38bdf8',
            borderRadius: '10px',
            color: '#f8fafc',
            fontSize: '12px',
          }
        : {
            borderRadius: '10px',
            fontSize: '12px',
          },
    [effectiveTheme.isDarkSurface]
  );

  // 7 Required Dashboard Sections (sorted newest first for Dashboard activity cards)
  const recentPOs = useMemo(
    () => [...scopedPOs].sort((a, b) => Number(b.serialNo) - Number(a.serialNo)).slice(0, 6),
    [scopedPOs]
  );
  const recentReceipts = useMemo(
    () => [...scopedReceipts].sort((a, b) => Number(b.serialNo) - Number(a.serialNo)).slice(0, 6),
    [scopedReceipts]
  );
  const recentIssues = useMemo(
    () => [...scopedIssues].sort((a, b) => Number(b.serialNo) - Number(a.serialNo)).slice(0, 6),
    [scopedIssues]
  );
  const recentProjects = useMemo(() => {
    const base =
      selectedProjectId === 'ALL'
        ? accessibleProjects
        : accessibleProjects.filter((p) => p.id === selectedProjectId);
    return [...base]
      .sort((a, b) => {
        const ta = a.createdAt?.toMillis?.() || 0;
        const tb = b.createdAt?.toMillis?.() || 0;
        return tb - ta;
      })
      .slice(0, 6);
  }, [accessibleProjects, selectedProjectId]);

  const lowStockList = useMemo(
    () =>
      enrichedInventory
        .filter((r) => r.reorderStatus === 'Low Stock' || r.reorderStatus === 'Out of Stock')
        .sort((a, b) => b.orderNowQty - a.orderNowQty)
        .slice(0, 8),
    [enrichedInventory]
  );

  const expiringList = useMemo(
    () =>
      enrichedInventory
        .filter((r) => (r.expiryState === 'expired' || r.expiryState === 'near') && r.balanceQty > 0)
        .slice(0, 8),
    [enrichedInventory]
  );

  const recentActivities = useMemo(() => scopedAuditLogs.slice(0, 8), [scopedAuditLogs]);

  const handleSeedSample = async () => {
    if (!profile) return;
    setSeeding(true);
    try {
      await seedSampleMepOperationalData({
        uid: profile.uid,
        displayName: profile.displayName,
        email: profile.email,
      });
      showToast('success', 'Sample MEP Data Loaded', 'Created 2 projects, 4 materials, POs, receipts, and a stock issue.');
    } catch (err) {
      showToast('error', 'Seed Failed', err instanceof Error ? err.message : 'Unable to seed sample data');
    } finally {
      setSeeding(false);
    }
  };

  const handleQuickSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onNavigate('globalSearch', { searchQuery: quickSearch.trim() });
  };

  const openPoDocs = (e: React.MouseEvent, poNumber: string, projectId: string) => {
    e.stopPropagation();
    const docs = documents.filter(
      (d) =>
        canAccessProject(d.projectId) &&
        (selectedProjectId === 'ALL' || d.projectId === selectedProjectId) &&
        d.projectId === projectId &&
        (d.category === 'PURCHASE_ORDER' || d.category === 'PO_DOCUMENT') &&
        (d.poNumber || '').toUpperCase() === poNumber.toUpperCase()
    );
    setPreviewDocs({ title: `PO Documents — ${poNumber}`, docs });
  };

  const openDnDocs = (e: React.MouseEvent, dnNumber: string, projectId: string) => {
    e.stopPropagation();
    const docs = documents.filter(
      (d) =>
        canAccessProject(d.projectId) &&
        (selectedProjectId === 'ALL' || d.projectId === selectedProjectId) &&
        d.projectId === projectId &&
        d.category === 'DELIVERY_NOTE' &&
        (d.dnNumber || '').toUpperCase() === dnNumber.toUpperCase()
    );
    setPreviewDocs({ title: `Delivery Note — ${dnNumber}`, docs });
  };

  if (dataLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
          {Array.from({ length: 15 }).map((_, i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="h-72 bg-white border border-slate-200 rounded-xl" />
          <div className="h-72 bg-white border border-slate-200 rounded-xl" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {dataError && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-xs text-amber-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
          <span>Partial Firestore sync warning: {dataError}</span>
        </div>
      )}

      {/* Company Brand Strip — Option 4: Layers Logo */}
      <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
        <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
        <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="erp-logo-plate bg-white rounded-xl px-3 py-1.5 border border-slate-200/80 shadow-xs shrink-0 flex items-center justify-center">
              <img
                src={applicationLogo}
                alt={effectiveSettings.companyName}
                className="h-9 w-auto object-contain"
              />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 truncate">
                {effectiveSettings.companyName}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {COMPANY_SUBTITLE} · Executive Inventory Control Dashboard
              </p>
            </div>
          </div>
          <div className="text-right text-[11px] text-slate-500">
            <span className="font-semibold text-slate-700 block truncate max-w-[260px]">
              {activeScopeLabel}
            </span>
            <span>Currency: {effectiveSettings.currencySymbol} · VAT {effectiveSettings.defaultVatPercent}%</span>
          </div>
        </div>
      </div>

      {/* Quick Global Search Bar */}
      <form
        onSubmit={handleQuickSearchSubmit}
        className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}
      >
        <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
        <div className="p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-blue-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={quickSearch}
              onChange={(e) => setQuickSearch(e.target.value)}
              placeholder="Global Search: PO Number, Supplier, DN Number, SIR No., Item Code, Material Description, Project..."
              className="w-full pl-10 pr-4 py-2.5 text-xs bg-slate-50/70 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
            />
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="submit"
              style={effectiveTheme.primaryBtnInlineStyle}
              className={`px-4 py-2.5 text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap ${effectiveTheme.primaryBtnClass}`}
            >
              Search All Records
            </button>
            {hasModuleAccess('documents') && (
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-semibold rounded-xl cursor-pointer whitespace-nowrap ${effectiveTheme.secondaryAccentBtnClass}`}
              >
                <FileText className="w-3.5 h-3.5" />
                Document Center ({scopedDocs.filter((d) => d.isCurrent).length})
              </button>
            )}
          </div>
        </div>
      </form>

      {/* Empty Workspace Quick-Start */}
      {accessibleProjects.length === 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-sm">
          <div>
            <h2 className="text-base font-bold text-slate-900">Initialize Your Project Inventory Workspace</h2>
            <p className="text-sm text-slate-600 mt-1">
              Create your first construction or MEP project in Settings, or load sample MEP data to inspect live calculations immediately.
            </p>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-blue-700 to-indigo-700 rounded-xl hover:from-blue-800 hover:to-indigo-800 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Create Project
              </button>
              <button
                type="button"
                onClick={handleSeedSample}
                disabled={seeding}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded-xl hover:bg-teal-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                <Database className="w-4 h-4" />
                {seeding ? 'Loading Sample Data...' : 'Load Sample MEP Dataset'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Financial Summary — 4 Clickable Summary Cards */}
      <section aria-label="Financial Summary" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Financial Summary
            </h2>
            <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200">
              Scope: {activeScopeLabel}
            </span>
          </div>
          <span className="text-[11px] text-slate-500">
            Click any card to open its detailed live register
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            label="Total PO Value (Incl. VAT)"
            value={formatCurrency(metrics.totalPurchaseOrderValueInclVat, effectiveSettings.currencySymbol)}
            sub={`Includes ${formatCurrency(metrics.totalPurchaseOrderVatValue, effectiveSettings.currencySymbol)} VAT`}
            tone="violet"
            icon={Wallet}
            onClick={() => onNavigate('stockUpdate', { tab: 'register' })}
          />
          <KpiCard
            label="Total PO Value (Excl. VAT)"
            value={formatCurrency(metrics.totalPurchaseOrderValueExclVat, effectiveSettings.currencySymbol)}
            sub={`Net subtotal across ${metrics.totalPurchaseOrders} POs`}
            tone="indigo"
            icon={Receipt}
            onClick={() => onNavigate('stockUpdate', { tab: 'register' })}
          />
          <KpiCard
            label="Total Stockout Value"
            value={formatCurrency(metrics.totalStockOutValue, effectiveSettings.currencySymbol)}
            sub="Net value issued from stock"
            tone="amber"
            icon={ArrowUpFromLine}
            onClick={() => onNavigate('stockOut', { tab: 'issues' })}
          />
          <KpiCard
            label="Total Inventory Value"
            value={formatCurrency(metrics.totalInventoryValue, effectiveSettings.currencySymbol)}
            sub="Live on-hand stock valuation"
            tone="teal"
            icon={TrendingUp}
            onClick={() => onNavigate('inventoryList')}
          />
        </div>
      </section>

      {/* Operational Key Performance Indicators */}
      <section aria-label="Key Performance Indicators" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <KpiCard
          label="Total Projects"
          value={String(metrics.totalProjects)}
          sub={`${accessibleProjects.filter((p) => p.status === 'Active').length} active`}
          tone="cobalt"
          icon={Building2}
          onClick={() => onNavigate(hasModuleAccess('settings') ? 'settings' : 'inventoryList')}
        />
        <KpiCard
          label="Registered Materials"
          value={String(metrics.totalRegisteredMaterials)}
          sub={selectedProjectId === 'ALL' ? 'Master catalog SKUs' : 'Project catalog SKUs'}
          tone="indigo"
          icon={Layers}
          onClick={() => onNavigate('stockUpdate', { tab: 'materials' })}
        />
        <KpiCard
          label="Total Purchase Orders"
          value={String(metrics.totalPurchaseOrders)}
          sub={`${metrics.totalPoLines} PO line items`}
          tone="cobalt"
          icon={ShoppingBag}
          onClick={() => onNavigate('stockUpdate', { tab: 'register' })}
        />
        <KpiCard
          label="Total Material Received"
          value={formatQty(metrics.totalMaterialReceivedQty)}
          sub={`${metrics.totalReceiptsCount} GRN deliveries`}
          tone="teal"
          icon={PackageCheck}
          onClick={() => onNavigate('stockUpdate', { tab: 'receipts' })}
        />

        <KpiCard
          label="Total Stock IN Qty"
          value={formatQty(metrics.totalStockInQty)}
          sub="Cumulative stock in"
          tone="emerald"
          icon={ArrowDownLeft}
          onClick={() => onNavigate('reports', { reportKey: 'stock_in' })}
        />
        <KpiCard
          label="Total Stock OUT Qty"
          value={formatQty(metrics.totalStockOutQty)}
          sub="Net issued units"
          tone="amber"
          icon={ArrowUpFromLine}
          onClick={() => onNavigate('stockOut', { tab: 'issues' })}
        />
        <KpiCard
          label="Current Available Inventory"
          value={formatQty(metrics.availableStockBalance)}
          sub={`${metrics.totalInventoryItems} active batches`}
          tone="cobalt"
          icon={Boxes}
          onClick={() => onNavigate('inventoryList')}
        />
        <KpiCard
          label="Pending Purchase Orders"
          value={String(metrics.pendingPOs)}
          sub="Awaiting first delivery"
          tone={metrics.pendingPOs > 0 ? 'amber' : 'default'}
          icon={ClipboardList}
          onClick={() => onNavigate('stockUpdate', { tab: 'register', poStatus: 'Pending' })}
        />

        <KpiCard
          label="Partially Received POs"
          value={String(metrics.partiallyReceivedPOs)}
          sub="Open deliveries"
          tone={metrics.partiallyReceivedPOs > 0 ? 'teal' : 'default'}
          icon={Clock}
          onClick={() => onNavigate('stockUpdate', { tab: 'register', poStatus: 'Partially Received' })}
        />
        <KpiCard
          label="Fully Received POs"
          value={String(metrics.fullyReceivedPOs)}
          sub="Completed orders"
          tone="emerald"
          icon={CheckCircle2}
          onClick={() => onNavigate('stockUpdate', { tab: 'register', poStatus: 'Fully Received' })}
        />
        <KpiCard
          label="Low Stock Items"
          value={String(metrics.lowStockItems)}
          sub={`${metrics.reorderAlerts} re-order alerts`}
          tone={metrics.lowStockItems > 0 ? 'amber' : 'default'}
          icon={AlertTriangle}
          onClick={() => onNavigate('inventoryList', { stockStatus: 'Low Stock' })}
        />
        <KpiCard
          label="Out of Stock Items"
          value={String(metrics.outOfStockItems)}
          sub="Zero balance batches"
          tone={metrics.outOfStockItems > 0 ? 'crimson' : 'default'}
          icon={XCircle}
          onClick={() => onNavigate('inventoryList', { stockStatus: 'Out of Stock' })}
        />
        <KpiCard
          label="Expired Materials"
          value={String(metrics.expiredMaterials)}
          sub={`${metrics.nearExpiryMaterials} near expiry (${effectiveSettings.expiryWarningDays}d)`}
          tone={metrics.expiredMaterials > 0 ? 'crimson' : metrics.nearExpiryMaterials > 0 ? 'amber' : 'default'}
          icon={AlertTriangle}
          onClick={() => onNavigate('reports', { reportKey: 'expired_expiring' })}
        />
        <KpiCard
          label="Total Suppliers / Vendors"
          value={String(metrics.totalSuppliersCount)}
          sub={`${metrics.activeSuppliersCount} active vendor${metrics.activeSuppliersCount === 1 ? '' : 's'}`}
          tone="cobalt"
          icon={Truck}
          onClick={() => onNavigate('suppliers')}
        />
      </section>

      {/* 6 Interactive Charts */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Monthly Stock IN vs Stock OUT */}
        <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-5">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">1. Monthly Stock IN vs Stock OUT</h3>
                <p className="text-xs text-slate-500">Click bars to drill down into receipts or site issues</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports', { reportKey: 'monthly_movement' })}
                className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer shrink-0"
              >
                Open Report
              </button>
            </div>
            <div className="h-64">
              {monthlyData.length === 0 ? (
                <EmptyChart message="No monthly receipt or issue movements recorded yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={monthlyData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={effectiveTheme.chartGridStroke} />
                    <XAxis
                      dataKey="month"
                      tickFormatter={(v) => formatYearMonthDisplay(String(v), dateFormat)}
                      tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }}
                    />
                    <YAxis tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <Tooltip
                      contentStyle={tooltipContentStyle}
                      labelFormatter={(v) => formatYearMonthDisplay(String(v), dateFormat)}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar
                      dataKey="stockIn"
                      name="Stock IN"
                      fill={effectiveTheme.chartBarIn}
                      radius={[5, 5, 0, 0]}
                      className="cursor-pointer"
                      onClick={() => onNavigate('stockUpdate', { tab: 'receipts' })}
                    />
                    <Bar
                      dataKey="stockOut"
                      name="Stock OUT (Net)"
                      fill={effectiveTheme.chartBarOut}
                      radius={[5, 5, 0, 0]}
                      className="cursor-pointer"
                      onClick={() => onNavigate('stockOut', { tab: 'issues' })}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 2. Project-wise Inventory Distribution */}
        <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-5">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">2. Project-wise Inventory Distribution</h3>
                <p className="text-xs text-slate-500">Click a project bar to inspect its segregated inventory</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('inventoryList')}
                className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer shrink-0"
              >
                Inventory List
              </button>
            </div>
            <div className="h-64">
              {projectData.length === 0 ? (
                <EmptyChart message="No project inventory balances available yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={projectData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={effectiveTheme.chartGridStroke} />
                    <XAxis dataKey="projectCode" tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <YAxis tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <Tooltip contentStyle={tooltipContentStyle} />
                    <Bar
                      dataKey="balanceQty"
                      name="Available Qty"
                      radius={[5, 5, 0, 0]}
                      className="cursor-pointer"
                      onClick={(data) => {
                        const pId = data?.payload?.projectId;
                        if (pId && canAccessProject(pId)) {
                          setSelectedProjectId(pId);
                        }
                        onNavigate('inventoryList');
                      }}
                    >
                      {projectData.map((entry, idx) => (
                        <Cell
                          key={entry.projectCode}
                          fill={effectiveTheme.chartPalette[idx % effectiveTheme.chartPalette.length]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 3. Department-wise Material Distribution */}
        <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-5">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">3. Department-wise Material Distribution</h3>
                <p className="text-xs text-slate-500">Click a trade bar to filter Inventory by department</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports', { reportKey: 'department_wise' })}
                className="text-[11px] font-semibold text-indigo-700 hover:underline cursor-pointer shrink-0"
              >
                Department Report
              </button>
            </div>
            <div className="h-64">
              {departmentData.length === 0 ? (
                <EmptyChart message="No departmental inventory recorded yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={departmentData} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke={effectiveTheme.chartGridStroke} />
                    <XAxis type="number" tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <YAxis type="category" dataKey="department" width={110} tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <Tooltip
                      contentStyle={tooltipContentStyle}
                      formatter={(val) => formatCurrency(Number(val) || 0, effectiveSettings.currencySymbol)}
                    />
                    <Bar
                      dataKey="value"
                      name="Valuation"
                      radius={[0, 5, 5, 0]}
                      className="cursor-pointer"
                      onClick={(data) => {
                        const dept = data?.payload?.department;
                        onNavigate('inventoryList', dept ? { department: dept } : undefined);
                      }}
                    >
                      {departmentData.map((entry, idx) => (
                        <Cell
                          key={entry.department}
                          fill={effectiveTheme.chartPalette[(idx + 1) % effectiveTheme.chartPalette.length]}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 4. Monthly Purchase Order Value */}
        <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-5">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">4. Monthly Purchase Order Value</h3>
                <p className="text-xs text-slate-500">Committed procurement spend by month ({effectiveSettings.currencySymbol} incl. VAT)</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports', { reportKey: 'po_status' })}
                className="text-[11px] font-semibold text-amber-700 hover:underline cursor-pointer shrink-0"
              >
                PO Report
              </button>
            </div>
            <div className="h-64">
              {monthlyPoValueData.length === 0 ? (
                <EmptyChart message="No Purchase Orders recorded yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={monthlyPoValueData}
                    onClick={() => onNavigate('stockUpdate', { tab: 'register' })}
                    className="cursor-pointer"
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={effectiveTheme.chartGridStroke} />
                    <XAxis
                      dataKey="month"
                      tickFormatter={(v) => formatYearMonthDisplay(String(v), dateFormat)}
                      tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }}
                    />
                    <YAxis tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <Tooltip
                      contentStyle={tooltipContentStyle}
                      labelFormatter={(v) => formatYearMonthDisplay(String(v), dateFormat)}
                      formatter={(val) => formatCurrency(Number(val) || 0, effectiveSettings.currencySymbol)}
                    />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Line
                      type="monotone"
                      dataKey="poValue"
                      name="PO Value"
                      stroke={effectiveTheme.chartLineStroke}
                      strokeWidth={2.5}
                      dot={{ r: 4, fill: effectiveTheme.chartLineDot, stroke: effectiveTheme.chartLineStroke, strokeWidth: 2 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 5. Purchase Order Receiving Status */}
        <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-5">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">5. Purchase Order Receiving Status</h3>
                <p className="text-xs text-slate-500">Click any status slice to view matching POs</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('stockUpdate', { tab: 'register' })}
                className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer shrink-0"
              >
                Open POs
              </button>
            </div>
            <div className="h-64 flex items-center justify-center">
              {scopedPOs.length === 0 ? (
                <EmptyChart message="No Purchase Orders logged yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={poStatusData.filter((d) => d.value > 0)}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={84}
                      paddingAngle={3}
                      className="cursor-pointer"
                      onClick={(entry) => {
                        const status = entry?.name as POStatus | undefined;
                        if (status) {
                          onNavigate('stockUpdate', { tab: 'register', poStatus: status });
                        }
                      }}
                    >
                      {poStatusData
                        .filter((d) => d.value > 0)
                        .map((entry, idx) => (
                          <Cell
                            key={entry.name}
                            fill={entry.color || effectiveTheme.chartPalette[idx % effectiveTheme.chartPalette.length]}
                          />
                        ))}
                    </Pie>
                    <Tooltip contentStyle={tooltipContentStyle} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>

        {/* 6. Inventory Financial Valuation */}
        <div className={`rounded-2xl overflow-hidden ${effectiveTheme.cardClass}`}>
          <div className="h-[3px] w-full" style={{ background: effectiveTheme.headerPrismStyle }} />
          <div className="p-5">
            <div className="mb-4 flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">6. Inventory Financial Valuation</h3>
                <p className="text-xs text-slate-500">Click chart to view Valuation Report ({effectiveSettings.currencySymbol})</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports', { reportKey: 'financial_valuation' })}
                className="text-[11px] font-semibold text-emerald-700 hover:underline cursor-pointer shrink-0"
              >
                Valuation Report
              </button>
            </div>
            <div className="h-64">
              {projectData.length === 0 ? (
                <EmptyChart message="No financial valuation data available yet." />
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={projectData}
                    onClick={() => onNavigate('reports', { reportKey: 'financial_valuation' })}
                    className="cursor-pointer"
                  >
                    <defs>
                      <linearGradient id="valuationGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor={effectiveTheme.chartAreaStart} stopOpacity={0.48} />
                        <stop offset="95%" stopColor={effectiveTheme.chartAreaEnd} stopOpacity={0.06} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={effectiveTheme.chartGridStroke} />
                    <XAxis dataKey="projectCode" tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <YAxis tick={{ fontSize: 11, fill: effectiveTheme.chartAxisFill }} />
                    <Tooltip
                      contentStyle={tooltipContentStyle}
                      formatter={(val) => formatCurrency(Number(val) || 0, effectiveSettings.currencySymbol)}
                    />
                    <Area
                      type="monotone"
                      dataKey="value"
                      name="Inventory Value"
                      stroke={effectiveTheme.chartAreaStroke}
                      fill="url(#valuationGradient)"
                      strokeWidth={2.5}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 7 Operational Dashboard Sections */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* 1. Recent Purchase Orders */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-[3px] w-full bg-gradient-to-r from-blue-600 to-indigo-600" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Recent Purchase Orders</h3>
              <p className="text-xs text-slate-500">Click any row to open PO details in Stock Update</p>
            </div>
            <button type="button" onClick={() => onNavigate('stockUpdate', { tab: 'register' })} className="text-xs font-semibold text-blue-700 hover:underline cursor-pointer">
              Manage POs
            </button>
          </div>
          <div className="erp-table-scroll-compact erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-4 py-2 font-semibold">PO No.</th>
                  <th className="px-4 py-2 font-semibold">Project</th>
                  <th className="px-4 py-2 font-semibold">Item Code</th>
                  <th className="px-4 py-2 font-semibold">Supplier</th>
                  <th className="px-4 py-2 font-semibold text-right">Grand Total</th>
                  <th className="px-4 py-2 font-semibold">Status</th>
                  <th className="px-4 py-2 font-semibold text-right">Doc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentPOs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">No Purchase Orders recorded yet.</td>
                  </tr>
                ) : (
                  recentPOs.map((po, idx) => {
                    const hasDoc = documents.some(
                      (d) =>
                        d.projectId === po.projectId &&
                        (d.category === 'PURCHASE_ORDER' || d.category === 'PO_DOCUMENT') &&
                        (d.poNumber || '').toUpperCase() === po.poNumber.toUpperCase()
                    );
                    return (
                      <tr
                        key={po.id}
                        onClick={() => onNavigate('stockUpdate', { tab: 'register', searchQuery: po.poNumber })}
                        className="hover:bg-teal-50/40 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-500">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-4 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">{po.poNumber}</td>
                        <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{po.projectCode}</td>
                        <td className="px-4 py-2 font-mono text-teal-800 whitespace-nowrap">{po.itemCode}</td>
                        <td className="px-4 py-2 text-slate-700 max-w-[130px] truncate">{po.supplierName}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatCurrency(po.grandTotalAmount, effectiveSettings.currencySymbol)}</td>
                        <td className="px-4 py-2 whitespace-nowrap font-medium text-slate-800">{po.poStatus}</td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          {hasDoc ? (
                            <button type="button" onClick={(e) => openPoDocs(e, po.poNumber, po.projectId)} className="text-teal-700 hover:underline font-medium cursor-pointer">
                              View
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 2. Recent Material Receipts */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-[3px] w-full bg-gradient-to-r from-teal-500 to-emerald-500" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Recent Material Receipts</h3>
              <p className="text-xs text-slate-500">Click any delivery to view GRN history</p>
            </div>
            <button type="button" onClick={() => onNavigate('stockUpdate', { tab: 'receipts' })} className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer">
              View Receipts
            </button>
          </div>
          <div className="erp-table-scroll-compact erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-4 py-2 font-semibold">Date</th>
                  <th className="px-4 py-2 font-semibold">DN No.</th>
                  <th className="px-4 py-2 font-semibold">PO No.</th>
                  <th className="px-4 py-2 font-semibold">Item Code</th>
                  <th className="px-4 py-2 font-semibold">Description</th>
                  <th className="px-4 py-2 font-semibold text-right">Qty IN</th>
                  <th className="px-4 py-2 font-semibold text-right">DN Doc</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentReceipts.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">No material receipts recorded yet.</td>
                  </tr>
                ) : (
                  recentReceipts.map((rec, idx) => {
                    const hasDoc = documents.some(
                      (d) => d.projectId === rec.projectId && d.category === 'DELIVERY_NOTE' && (d.dnNumber || '').toUpperCase() === rec.dnNumber.toUpperCase()
                    );
                    return (
                      <tr
                        key={rec.id}
                        onClick={() => onNavigate('stockUpdate', { tab: 'receipts', searchQuery: rec.dnNumber })}
                        className="hover:bg-teal-50/40 cursor-pointer"
                      >
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-500">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-4 py-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">{formatDateDMY(rec.receivedDate)}</td>
                        <td className="px-4 py-2 font-mono font-semibold text-teal-800 whitespace-nowrap">{rec.dnNumber}</td>
                        <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{rec.poNumber}</td>
                        <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{rec.itemCode}</td>
                        <td className="px-4 py-2 text-slate-800 max-w-[140px] truncate">{cleanItemDescription(rec.itemDescription)}</td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold text-teal-700 whitespace-nowrap">
                          {formatQty(rec.stockInQty)} {rec.uom}
                        </td>
                        <td className="px-4 py-2 text-right whitespace-nowrap">
                          {hasDoc ? (
                            <button type="button" onClick={(e) => openDnDocs(e, rec.dnNumber, rec.projectId)} className="text-teal-700 hover:underline font-medium cursor-pointer">
                              View
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 3. Recent Stock Issues */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-[3px] w-full bg-gradient-to-r from-amber-500 to-orange-500" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Recent Stock Issues</h3>
              <p className="text-xs text-slate-500">Click any SIR dispatch to inspect in Stock Out</p>
            </div>
            <button type="button" onClick={() => onNavigate('stockOut', { tab: 'issues' })} className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer">
              Stock Out
            </button>
          </div>
          <div className="erp-table-scroll-compact erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-4 py-2 font-semibold">Date</th>
                  <th className="px-4 py-2 font-semibold">SIR-NO</th>
                  <th className="px-4 py-2 font-semibold">Project</th>
                  <th className="px-4 py-2 font-semibold">Item Code</th>
                  <th className="px-4 py-2 font-semibold">Material</th>
                  <th className="px-4 py-2 font-semibold text-right">Qty OUT</th>
                  <th className="px-4 py-2 font-semibold">Location</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recentIssues.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">No Stock Out issues recorded yet.</td>
                  </tr>
                ) : (
                  recentIssues.map((iss, idx) => (
                    <tr
                      key={iss.id}
                      onClick={() => onNavigate('stockOut', { tab: 'issues', searchQuery: iss.sirNo })}
                      className="hover:bg-teal-50/40 cursor-pointer"
                    >
                      <td className="px-3 py-2 font-mono tabular-nums text-slate-500">{getSequentialSerialNumber(idx)}</td>
                      <td className="px-4 py-2 font-mono tabular-nums text-slate-600 whitespace-nowrap">{formatDateDMY(iss.issueDate)}</td>
                      <td className="px-4 py-2 font-mono font-semibold text-slate-900 whitespace-nowrap">{iss.sirNo}</td>
                      <td className="px-4 py-2 font-mono text-slate-700 whitespace-nowrap">{iss.projectCode}</td>
                      <td className="px-4 py-2 font-mono text-teal-800 whitespace-nowrap">{iss.itemCode}</td>
                      <td className="px-4 py-2 text-slate-800 max-w-[130px] truncate">{cleanItemDescription(iss.itemDescription)}</td>
                      <td className="px-4 py-2 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                        {formatQty(iss.stockOutQty)} {iss.uom}
                      </td>
                      <td className="px-4 py-2 text-slate-600 max-w-[120px] truncate">{iss.issuedToLocation}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* 4. Recently Added Projects */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden">
          <div className="h-[3px] w-full bg-gradient-to-r from-indigo-500 to-blue-600" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
                <Building2 className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Recently Added Projects</h3>
                <p className="text-xs text-slate-500">Click a project to switch scope &amp; inspect inventory</p>
              </div>
            </div>
            {hasModuleAccess('settings') && (
              <button type="button" onClick={() => onNavigate('settings')} className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer">
                Manage Projects
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {recentProjects.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No projects registered yet.</div>
            ) : (
              recentProjects.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedProjectId(p.id);
                    onNavigate('inventoryList');
                  }}
                  className="w-full text-left px-5 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-teal-50/40 cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900 truncate">
                      <span className="font-mono text-teal-800 mr-2">{p.projectCode}</span>
                      {p.projectName}
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {p.location} · Client: {p.clientName} · PM: {p.projectManager}
                    </p>
                  </div>
                  <span
                    className={`font-medium whitespace-nowrap ${
                      p.status === 'Active' ? 'text-emerald-700' : p.status === 'Inactive' ? 'text-rose-700' : 'text-amber-700'
                    }`}
                  >
                    {p.status}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      </section>

      {/* 5, 6, 7: Low Stock Alerts, Expiring Materials, Recent Activities */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* 5. Low Stock Alerts */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden flex flex-col">
          <div className="h-[3px] w-full bg-gradient-to-r from-amber-500 to-rose-500" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Low Stock Alerts</h3>
              <p className="text-xs text-slate-500">Click an item to open in Inventory List</p>
            </div>
            <button type="button" onClick={() => onNavigate('inventoryList', { stockStatus: 'Low Stock' })} className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer">
              Inventory
            </button>
          </div>
          <div className="divide-y divide-slate-100 flex-1 max-h-[300px] overflow-y-auto">
            {lowStockList.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>No low stock or out-of-stock alerts.</span>
              </div>
            ) : (
              lowStockList.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() =>
                    onNavigate('inventoryList', {
                      stockStatus: row.reorderStatus,
                      searchQuery: row.itemCode,
                    })
                  }
                  className="w-full text-left px-5 py-2.5 flex items-start gap-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  {row.reorderStatus === 'Out of Stock' ? (
                    <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <p className={`font-semibold ${row.reorderStatus === 'Out of Stock' ? 'text-rose-700' : 'text-amber-800'}`}>
                      {row.reorderStatus} · {row.projectCode} / {row.itemCode}
                    </p>
                    <p className="text-slate-600 truncate">{cleanItemDescription(row.itemDescription)}</p>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      Bal: {formatQty(row.balanceQty)} {row.uom} · Order Now: {formatQty(row.orderNowQty)}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* 6. Expiring Materials */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden flex flex-col">
          <div className="h-[3px] w-full bg-gradient-to-r from-rose-500 to-orange-500" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">Expiring Materials</h3>
              <p className="text-xs text-slate-500">Expired or within {effectiveSettings.expiryWarningDays} days</p>
            </div>
            <button type="button" onClick={() => onNavigate('reports', { reportKey: 'expired_expiring' })} className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer">
              Expiry Report
            </button>
          </div>
          <div className="divide-y divide-slate-100 flex-1 max-h-[300px] overflow-y-auto">
            {expiringList.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 flex flex-col items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <span>No expired or near-expiry stock batches.</span>
              </div>
            ) : (
              expiringList.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() =>
                    onNavigate('reports', {
                      reportKey: 'expired_expiring',
                      searchQuery: row.itemCode,
                    })
                  }
                  className="w-full text-left px-5 py-2.5 flex items-start gap-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${row.expiryState === 'expired' ? 'text-rose-600' : 'text-amber-600'}`} />
                  <div className="min-w-0">
                    <p className={`font-semibold ${row.expiryState === 'expired' ? 'text-rose-700' : 'text-amber-800'}`}>
                      {row.expiryState === 'expired' ? 'EXPIRED' : 'NEAR EXPIRY'} ({formatDateDMY(row.expiryDate)})
                    </p>
                    <p className="text-slate-700 truncate">
                      {row.projectCode} · {row.itemCode} — {cleanItemDescription(row.itemDescription)}
                    </p>
                    <p className="text-[11px] font-mono text-slate-500 mt-0.5">
                      PO {row.poNumber} · {formatQty(row.balanceQty)} {row.uom} remaining
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* 7. Recent Activities */}
        <div className="bg-white border border-slate-200/90 rounded-2xl shadow-sm overflow-hidden flex flex-col">
          <div className="h-[3px] w-full bg-gradient-to-r from-violet-600 to-blue-600" />
          <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4" />
              </span>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Recent Activities</h3>
                <p className="text-xs text-slate-500">Project-scoped Firestore audit stream</p>
              </div>
            </div>
            {hasModuleAccess('auditLog') && (
              <button type="button" onClick={() => onNavigate('auditLog')} className="text-xs font-medium text-teal-700 hover:underline cursor-pointer">
                Audit Log
              </button>
            )}
          </div>
          <div className="divide-y divide-slate-100 flex-1 max-h-[300px] overflow-y-auto">
            {recentActivities.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">No activities recorded for this project scope yet.</div>
            ) : (
              recentActivities.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => onNavigate('auditLog', { searchQuery: act.txRef })}
                  className="w-full text-left px-5 py-2.5 text-xs hover:bg-slate-50 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-teal-800">{act.action}</span>
                    <span className="font-mono text-[11px] text-slate-400">{act.txRef}</span>
                  </div>
                  <p className="text-slate-700 mt-0.5 break-words">{act.reason}</p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {act.userName} · {act.moduleName}
                  </p>
                </button>
              ))
            )}
          </div>
        </div>
      </section>

      <DocumentPreviewModal
        open={Boolean(previewDocs)}
        onClose={() => setPreviewDocs(null)}
        title={previewDocs?.title || 'Document Preview'}
        documents={previewDocs?.docs || []}
      />
    </div>
  );
};

const KpiCard: React.FC<{
  label: string;
  value: string;
  sub: string;
  tone?: KpiTone;
  icon?: React.ComponentType<{ className?: string }>;
  onClick?: () => void;
}> = ({ label, value, sub, tone = 'default', icon: Icon, onClick }) => {
  const { effectiveTheme } = useTheme();
  const style = effectiveTheme.kpiStyles[tone] || effectiveTheme.kpiStyles.default;

  return (
    <button
      type="button"
      onClick={onClick}
      style={effectiveTheme.cardInlineStyle}
      className={`group rounded-2xl overflow-hidden flex flex-col justify-between text-left hover:shadow-md ${effectiveTheme.cardClass} ${style.hoverBorder} transition-all cursor-pointer`}
    >
      <div
        className={`h-[3px] w-full bg-gradient-to-r ${style.bar}`}
        style={effectiveTheme.kpiBarInlineStyle}
      />
      <div className="p-4 w-full flex-1 flex flex-col justify-between">
        <div className="flex items-start justify-between gap-2 w-full">
          <p className="text-xs font-semibold text-slate-600 truncate">{label}</p>
          {Icon ? (
            <span className={`w-7 h-7 rounded-lg ${style.iconBg} flex items-center justify-center shrink-0`}>
              <Icon className="w-3.5 h-3.5" />
            </span>
          ) : (
            <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-teal-700 shrink-0 transition-colors" />
          )}
        </div>
        <p className={`text-lg font-bold font-mono tabular-nums mt-2 truncate w-full ${style.value}`} title={value}>
          {value}
        </p>
        <div className="flex items-center justify-between gap-1 mt-1 w-full">
          <p className="text-[11px] text-slate-500 truncate">{sub}</p>
          <ArrowUpRight className="w-3 h-3 text-slate-300 group-hover:text-slate-700 shrink-0 transition-colors" />
        </div>
      </div>
    </button>
  );
};

const EmptyChart: React.FC<{ message: string }> = ({ message }) => (
  <div className="h-full flex flex-col items-center justify-center text-xs text-slate-400 gap-2 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
    <Clock className="w-5 h-5 text-slate-300" />
    <span>{message}</span>
  </div>
);
