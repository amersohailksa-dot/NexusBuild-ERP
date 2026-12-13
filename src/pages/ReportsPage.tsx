import React, { useEffect, useMemo, useState } from 'react';
import { FileSpreadsheet, FileDown, Printer, RotateCcw, ChevronDown, ChevronRight, ArrowUpDown } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useDateFormat } from '../context/DateFormatContext';
import { NavFilterState } from '../types/erp';
import {
  cleanItemDescription,
  formatCurrency,
  formatDateDMY,
  formatDateTimeDMY,
  formatQty,
  generateTxRef,
  getTodayISO,
  sanitizeDateForFilename,
} from '../utils/formatters';
import { exportToCsv, exportToExcel } from '../utils/excelExport';
import { logAudit } from '../services/erpService';
import { DateInputDMY } from '../components/ui/DateInputDMY';
import { useToast } from '../components/ui/Toast';
import { REPORT_CATALOG, ReportId, buildReportData } from '../utils/reportBuilder';
import { getSequentialSerialNumber } from '../utils/sequentialNumbering';
import { applicationLogo } from '../config/branding';

interface ReportsPageProps {
  initialFilter?: NavFilterState;
  filterKey?: number;
}

export const ReportsPage: React.FC<ReportsPageProps> = ({ initialFilter, filterKey }) => {
  const { profile, actorInfo, canAccessProject } = useAuth();
  const {
    accessibleProjects,
    selectedProjectId,
    canViewAllProjects,
    purchaseOrders,
    stockReceipts,
    stockIssues,
    stockReturns,
    enrichedInventory,
    effectiveSettings,
  } = useErpData();
  const { showToast } = useToast();
  const { dateFormat } = useDateFormat();

  const [selectedReport, setSelectedReport] = useState<ReportId>('current_inventory');

  // All 9 required filters (project filter uses immutable projectId)
  const [filterProjectId, setFilterProjectId] = useState<string>('ALL');
  const [filterDept, setFilterDept] = useState<string>('ALL');
  const [filterItemDesc, setFilterItemDesc] = useState<string>('');
  const [filterMfg, setFilterMfg] = useState<string>('ALL');
  const [filterSupplier, setFilterSupplier] = useState<string>('ALL');
  const [filterPoNo, setFilterPoNo] = useState<string>('');
  const [filterDnNo, setFilterDnNo] = useState<string>('');
  const [filterDateFrom, setFilterDateFrom] = useState<string>('');
  const [filterDateTo, setFilterDateTo] = useState<string>('');
  const [filterStockStatus, setFilterStockStatus] = useState<string>('ALL');
  const [filterReorderStatus, setFilterReorderStatus] = useState<string>('ALL');
  const [expandedPoKeys, setExpandedPoKeys] = useState<Set<string>>(() => new Set());
  const [poSortKey, setPoSortKey] = useState<
    'serial' | 'poNumber' | 'poDate' | 'supplierName' | 'lineItemCount' | 'grandTotalAmount' | 'poStatus'
  >('serial');
  const [poSortDir, setPoSortDir] = useState<'asc' | 'desc'>('asc');

  useEffect(() => {
    setExpandedPoKeys(new Set());
  }, [selectedReport, selectedProjectId, filterProjectId]);

  useEffect(() => {
    if (!initialFilter) return;
    const targetReport = initialFilter.reportKey || initialFilter.reportId;
    if (targetReport) {
      const aliasMap: Record<string, ReportId> = {
        monthly_movement: 'monthly_summary',
        department_wise: 'department_inventory',
      };
      const resolved = (aliasMap[targetReport] || targetReport) as ReportId;
      if (REPORT_CATALOG.some((r) => r.id === resolved)) {
        setSelectedReport(resolved);
      }
    }
    if (initialFilter.searchQuery !== undefined) {
      setFilterItemDesc(initialFilter.searchQuery);
    }
    if (initialFilter.department) {
      setFilterDept(initialFilter.department);
    }
    if (initialFilter.stockStatus) {
      setFilterStockStatus(initialFilter.stockStatus);
    }
  }, [initialFilter, filterKey]);

  useEffect(() => {
    if (selectedProjectId !== 'ALL') {
      setFilterProjectId(selectedProjectId);
    } else if (!canViewAllProjects) {
      setFilterProjectId(accessibleProjects[0]?.id || '');
    } else {
      setFilterProjectId('ALL');
    }
  }, [selectedProjectId, canViewAllProjects, accessibleProjects]);

  const effectiveProjectIdFilter = useMemo(() => {
    if (selectedProjectId !== 'ALL') {
      return selectedProjectId;
    }
    if (!canViewAllProjects) {
      return accessibleProjects[0]?.id || '';
    }
    return filterProjectId || 'ALL';
  }, [filterProjectId, selectedProjectId, canViewAllProjects, accessibleProjects]);

  const resetFilters = () => {
    setFilterProjectId(
      selectedProjectId !== 'ALL'
        ? selectedProjectId
        : !canViewAllProjects
        ? accessibleProjects[0]?.id || ''
        : 'ALL'
    );
    setFilterDept('ALL');
    setFilterItemDesc('');
    setFilterMfg('ALL');
    setFilterSupplier('ALL');
    setFilterPoNo('');
    setFilterDnNo('');
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterStockStatus('ALL');
    setFilterReorderStatus('ALL');
  };

  // Build filtered datasets + active report headers & rows via projectId-safe builder
  const {
    headers,
    rows,
    summaryRow,
    effectiveProjectId,
    effectiveProjectCode,
    poStatusGroups,
    totalLineItemsCount,
  } = useMemo(
    () =>
      buildReportData({
        selectedReport,
        selectedProjectId,
        filterProjectId: effectiveProjectIdFilter,
        canViewAllProjects,
        accessibleProjects,
        canAccessProject,
        purchaseOrders,
        stockReceipts,
        stockIssues,
        stockReturns,
        enrichedInventory,
        filterDept,
        filterItemDesc,
        filterMfg,
        filterSupplier,
        filterPoNo,
        filterDnNo,
        filterDateFrom,
        filterDateTo,
        filterStockStatus,
        filterReorderStatus,
        currencySymbol: effectiveSettings.currencySymbol,
        expiryWarningDays: effectiveSettings.expiryWarningDays || 30,
        poSortKey,
        poSortDir,
      }),
    [
      selectedReport,
      selectedProjectId,
      effectiveProjectIdFilter,
      canViewAllProjects,
      accessibleProjects,
      canAccessProject,
      purchaseOrders,
      stockReceipts,
      stockIssues,
      stockReturns,
      enrichedInventory,
      filterDept,
      filterItemDesc,
      filterMfg,
      filterSupplier,
      filterPoNo,
      filterDnNo,
      filterDateFrom,
      filterDateTo,
      filterStockStatus,
      filterReorderStatus,
      effectiveSettings.currencySymbol,
      effectiveSettings.expiryWarningDays,
      poSortKey,
      poSortDir,
      dateFormat,
    ]
  );
  const reportMeta = REPORT_CATALOG.find((r) => r.id === selectedReport)!;

  const togglePoExpand = (key: string) => {
    setExpandedPoKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAllPoExpand = () => {
    if (!poStatusGroups || poStatusGroups.length === 0) return;
    if (expandedPoKeys.size >= poStatusGroups.length) {
      setExpandedPoKeys(new Set());
    } else {
      setExpandedPoKeys(new Set(poStatusGroups.map((g) => g.key)));
    }
  };

  const handlePoSortToggle = (
    key: 'serial' | 'poNumber' | 'poDate' | 'supplierName' | 'lineItemCount' | 'grandTotalAmount' | 'poStatus'
  ) => {
    if (poSortKey === key) {
      setPoSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setPoSortKey(key);
      setPoSortDir('asc');
    }
  };

  const filtersSummary = [
    `Project=${effectiveProjectCode}`,
    filterDept !== 'ALL' ? `Dept=${filterDept}` : null,
    filterMfg !== 'ALL' ? `Mfg=${filterMfg}` : null,
    filterSupplier !== 'ALL' ? `Supplier=${filterSupplier}` : null,
    filterPoNo ? `PO=${filterPoNo}` : null,
    filterDnNo ? `DN=${filterDnNo}` : null,
    filterDateFrom || filterDateTo
      ? `Date=${filterDateFrom ? formatDateDMY(filterDateFrom) : '*'}..${filterDateTo ? formatDateDMY(filterDateTo) : '*'}`
      : null,
    filterStockStatus !== 'ALL' ? `Stock=${filterStockStatus}` : null,
    filterReorderStatus !== 'ALL' ? `Reorder=${filterReorderStatus}` : null,
  ]
    .filter(Boolean)
    .join(' | ');

  const handleExport = async (format: 'xlsx' | 'csv') => {
    const allRows = summaryRow ? [...rows, summaryRow] : rows;
    const meta = {
      companyName: effectiveSettings.companyName,
      reportTitle: reportMeta.title,
      projectLabel: effectiveProjectCode === 'ALL' ? 'All Authorized Projects' : effectiveProjectCode,
      filtersSummary: filtersSummary || 'None',
      generatedBy: profile?.displayName || profile?.email || 'User',
      generatedAt: formatDateTimeDMY(new Date()),
    };
    const fileSlug = `MEP_Specialized_Systems_${selectedReport}_${sanitizeDateForFilename(formatDateDMY(getTodayISO()))}`;
    const cur = effectiveSettings.currencySymbol;
    const extraSheets =
      selectedReport === 'po_status' && poStatusGroups && poStatusGroups.length > 0
        ? [
            {
              name: 'PO Line Items',
              headers: [
                'Serial No.',
                'PO Number',
                'Project Code',
                'Supplier',
                'PO Date',
                'Item Code',
                'Item Description',
                'Department',
                'UOM',
                `Unit Price (${cur})`,
                'PO Qty',
                'Received Qty',
                'Remaining PO Qty',
                `Total Amount (${cur})`,
                `VAT (${cur})`,
                `Grand Total (${cur})`,
                'Line Status',
              ],
              rows: poStatusGroups
                .flatMap((g) => g.lineItems.map((line) => ({ g, line })))
                .map(({ g, line }, idx) => [
                  getSequentialSerialNumber(idx),
                  g.poNumber,
                  g.projectCode,
                  line.supplierName,
                  formatDateDMY(line.poDate, ''),
                  line.itemCode,
                  cleanItemDescription(line.itemDescription),
                  line.department,
                  line.uom,
                  line.unitPrice,
                  line.poOrderQty,
                  line.totalReceivedQty,
                  line.remainingPoQty,
                  line.totalAmount,
                  line.vatAmount,
                  line.grandTotalAmount,
                  line.poStatus,
                ]),
            },
          ]
        : undefined;

    if (format === 'xlsx') {
      exportToExcel(`${fileSlug}.xlsx`, headers, allRows, meta, extraSheets);
    } else {
      exportToCsv(`${fileSlug}.csv`, headers, allRows, meta);
    }

    if (profile) {
      await logAudit({
        actor: actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        action: 'REPORT EXPORT',
        moduleName: 'Reports',
        recordId: selectedReport,
        txRef: generateTxRef('EXP'),
        projectId: effectiveProjectId !== 'ALL' ? effectiveProjectId : undefined,
        projectCode: effectiveProjectCode !== 'ALL' ? effectiveProjectCode : undefined,
        previousValues: {},
        updatedValues: {
          format: format.toUpperCase(),
          rowCount: rows.length,
          ...(selectedReport === 'po_status'
            ? { uniquePoCount: rows.length, totalLineItems: totalLineItemsCount || 0 }
            : {}),
          filters: filtersSummary,
        },
        reason: `Exported ${reportMeta.title} (${format.toUpperCase()})`,
      });
    }
    showToast(
      'success',
      `${format.toUpperCase()} Downloaded`,
      selectedReport === 'po_status'
        ? `${reportMeta.title} exported with ${rows.length} Unique POs (${totalLineItemsCount || 0} Line Items).`
        : `${reportMeta.title} exported with ${rows.length} rows.`
    );
  };

  return (
    <div className="space-y-5">
      {/* Report Selector Grid */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 no-print">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Report Center (15 Live ERP Reports)</h2>
            <p className="text-xs text-slate-500">Select a report, apply filters, and export to Microsoft Excel (.xlsx), CSV, or Print.</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleExport('xlsx')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              Export Excel (.xlsx)
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-2">
          {REPORT_CATALOG.map((rep) => {
            const active = selectedReport === rep.id;
            return (
              <button
                key={rep.id}
                type="button"
                onClick={() => setSelectedReport(rep.id)}
                className={`text-left px-3 py-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="font-semibold truncate">{rep.title}</div>
                <div className={`text-[11px] truncate mt-0.5 ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                  {rep.subtitle}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* 9-Filter Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 no-print">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-semibold text-slate-800">Report Filters</h3>
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset Filters
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <select
            value={effectiveProjectId}
            disabled={selectedProjectId !== 'ALL' || !canViewAllProjects}
            onChange={(e) => setFilterProjectId(e.target.value)}
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
            aria-label="Filter Project"
          >
            {canViewAllProjects && selectedProjectId === 'ALL' && (
              <option value="ALL">Project: All Projects</option>
            )}
            {accessibleProjects
              .filter((p) => selectedProjectId === 'ALL' || p.id === selectedProjectId)
              .map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
          </select>

          <select
            value={filterDept}
            onChange={(e) => setFilterDept(e.target.value)}
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter Department"
          >
            <option value="ALL">Department: All</option>
            {effectiveSettings.departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={filterItemDesc}
            onChange={(e) => setFilterItemDesc(e.target.value)}
            placeholder="Item Description / Code..."
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
          />

          <select
            value={filterMfg}
            onChange={(e) => setFilterMfg(e.target.value)}
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter Manufacturer"
          >
            <option value="ALL">Manufacturer: All</option>
            {effectiveSettings.manufacturers.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            value={filterSupplier}
            onChange={(e) => setFilterSupplier(e.target.value)}
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter Supplier"
          >
            <option value="ALL">Supplier: All</option>
            {effectiveSettings.suppliers.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <input
            type="text"
            value={filterPoNo}
            onChange={(e) => setFilterPoNo(e.target.value)}
            placeholder="Purchase Order No..."
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
          />

          <input
            type="text"
            value={filterDnNo}
            onChange={(e) => setFilterDnNo(e.target.value)}
            placeholder="Delivery Note (DN) No..."
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
          />

          <DateInputDMY
            allowClear
            value={filterDateFrom}
            onChange={(val) => setFilterDateFrom(val)}
            placeholder={`From: ${dateFormat}`}
            title={`Date From (${dateFormat})`}
            ariaLabel="Date From"
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          />

          <DateInputDMY
            allowClear
            value={filterDateTo}
            onChange={(val) => setFilterDateTo(val)}
            placeholder={`To: ${dateFormat}`}
            title={`Date To (${dateFormat})`}
            ariaLabel="Date To"
            className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
          />

          <select
            value={filterStockStatus}
            onChange={(e) => setFilterStockStatus(e.target.value)}
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter Stock Status"
          >
            <option value="ALL">Stock Status: All</option>
            <option value="In Stock">In Stock (&gt; 0)</option>
            <option value="Low Stock">Low Stock</option>
            <option value="Out of Stock">Out of Stock (0)</option>
          </select>

          <select
            value={filterReorderStatus}
            onChange={(e) => setFilterReorderStatus(e.target.value)}
            className="px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            aria-label="Filter Re-Order Status"
          >
            <option value="ALL">Re-Order Status: All</option>
            <option value="Normal">Normal</option>
            <option value="Low Stock">Low Stock</option>
            <option value="Out of Stock">Out of Stock</option>
          </select>
        </div>
      </div>

      {/* Report Output Sheet */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0">
            <div className="erp-logo-plate bg-white rounded-lg px-2.5 py-1.5 border border-slate-200 shadow-xs shrink-0 flex items-center justify-center">
              <img
                src={applicationLogo}
                alt={effectiveSettings.companyName}
                className="h-10 w-auto object-contain"
              />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-teal-800">{effectiveSettings.companyName}</p>
                <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-teal-50 text-teal-800 border border-teal-200 rounded">
                  Scope: {effectiveProjectCode === 'ALL' ? 'All Authorized Projects' : effectiveProjectCode}
                </span>
              </div>
              <h3 className="text-base font-bold text-slate-900 mt-0.5">{reportMeta.title}</h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Filters: {filtersSummary} · Generated: {formatDateDMY(new Date())}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {selectedReport === 'po_status' && poStatusGroups && poStatusGroups.length > 0 && (
              <button
                type="button"
                onClick={toggleAllPoExpand}
                className="no-print inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-md hover:bg-teal-100 cursor-pointer"
              >
                {expandedPoKeys.size >= poStatusGroups.length ? 'Collapse Line Items' : 'Expand All Line Items'}
              </button>
            )}
            <div className="text-xs text-slate-600 font-mono tabular-nums">
              {selectedReport === 'po_status'
                ? `${rows.length} Unique PO${rows.length === 1 ? '' : 's'} · ${totalLineItemsCount || 0} Line Item${
                    totalLineItemsCount === 1 ? '' : 's'
                  }`
                : `${rows.length} rows`}
            </div>
          </div>
        </div>

        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-center border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                {headers.map((h) => {
                  const poSortMap: Record<
                    string,
                    'serial' | 'poNumber' | 'poDate' | 'supplierName' | 'lineItemCount' | 'grandTotalAmount' | 'poStatus'
                  > = {
                    'Serial No.': 'serial',
                    'PO Number': 'poNumber',
                    'PO Date': 'poDate',
                    Supplier: 'supplierName',
                    'Line Items': 'lineItemCount',
                    'PO Status': 'poStatus',
                  };
                  const sortField =
                    selectedReport === 'po_status'
                      ? poSortMap[h] || (h.startsWith('Grand Total') ? 'grandTotalAmount' : undefined)
                      : undefined;
                  return (
                    <th key={h} className="px-3 py-2.5 font-semibold text-center whitespace-nowrap">
                      {sortField ? (
                        <button
                          type="button"
                          onClick={() => handlePoSortToggle(sortField)}
                          className="inline-flex items-center justify-center gap-1 hover:text-teal-300 cursor-pointer"
                          title={`Sort by ${h}`}
                        >
                          <span>{h}</span>
                          <ArrowUpDown className="w-3 h-3 opacity-75" />
                        </button>
                      ) : (
                        h
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={headers.length} className="px-4 py-12 text-center text-slate-500">
                    No records match the selected report and filter criteria.
                  </td>
                </tr>
              ) : (
                rows.map((row, idx) => {
                  const group = selectedReport === 'po_status' ? poStatusGroups?.[idx] : undefined;
                  const isExpanded = group ? expandedPoKeys.has(group.key) : false;
                  return (
                    <React.Fragment key={group ? group.key : idx}>
                      <tr
                        onClick={group ? () => togglePoExpand(group.key) : undefined}
                        className={`hover:bg-slate-50 ${group ? 'cursor-pointer' : ''} ${
                          isExpanded ? 'bg-teal-50/40' : ''
                        }`}
                      >
                        {row.map((cell, cIdx) => {
                          const isNum = typeof cell === 'number';
                          const headerName = headers[cIdx] || '';
                          if (group && headerName === 'Line Items') {
                            return (
                              <td key={cIdx} className="px-3 py-2 whitespace-nowrap text-center">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    togglePoExpand(group.key);
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-mono font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                                  title="Click to view grouped line items under this PO"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-3 h-3" />
                                  ) : (
                                    <ChevronRight className="w-3 h-3" />
                                  )}
                                  {group.lineItemCount} {group.lineItemCount === 1 ? 'item' : 'items'}
                                </button>
                              </td>
                            );
                          }
                          if (group && headerName === 'Items Summary') {
                            return (
                              <td
                                key={cIdx}
                                className="px-3 py-2 text-left text-slate-700 max-w-[260px] truncate"
                                title={String(cell)}
                              >
                                {String(cell)}
                              </td>
                            );
                          }
                          return (
                            <td
                              key={cIdx}
                              className={`px-3 py-2 whitespace-nowrap text-center ${
                                isNum ? 'font-mono tabular-nums text-slate-900' : 'text-slate-700'
                              }`}
                            >
                              {isNum
                                ? headerName.includes(effectiveSettings.currencySymbol)
                                  ? formatCurrency(cell, '')
                                  : formatQty(cell)
                                : String(cell)}
                            </td>
                          );
                        })}
                      </tr>
                      {group && isExpanded && (
                        <tr className="bg-slate-50/90">
                          <td colSpan={headers.length} className="px-4 py-3 text-left">
                            <div className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                              <div className="px-3 py-1.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between text-[11px]">
                                <span className="font-semibold text-slate-800">
                                  Line Items for {group.poNumber} ({group.projectCode}) — {group.lineItemCount} Item
                                  {group.lineItemCount === 1 ? '' : 's'}
                                </span>
                                <span className="font-mono font-semibold text-teal-800">
                                  Combined PO Grand Total: {formatCurrency(group.grandTotalAmount, effectiveSettings.currencySymbol)}
                                </span>
                              </div>
                              <div className="erp-table-scroll-compact erp-scroll">
                                <table className="w-full text-[11px] text-left border-collapse">
                                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 sticky top-0 z-20">
                                    <tr>
                                      <th className="px-2.5 py-1.5 font-semibold">#</th>
                                      <th className="px-2.5 py-1.5 font-semibold">Item Code</th>
                                      <th className="px-2.5 py-1.5 font-semibold">Item Description</th>
                                      <th className="px-2.5 py-1.5 font-semibold">Department</th>
                                      <th className="px-2.5 py-1.5 font-semibold">UOM</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">Unit Price</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">PO Qty</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">Received Qty</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">Remaining</th>
                                      <th className="px-2.5 py-1.5 font-semibold text-right">Grand Total</th>
                                      <th className="px-2.5 py-1.5 font-semibold">Line Status</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {group.lineItems.map((line, lIdx) => (
                                      <tr key={line.id} className="hover:bg-slate-50">
                                        <td className="px-2.5 py-1.5 font-mono text-slate-500">
                                          {getSequentialSerialNumber(lIdx)}
                                        </td>
                                        <td className="px-2.5 py-1.5 font-mono font-semibold text-teal-800 whitespace-nowrap">
                                          {line.itemCode}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-slate-800">
                                          {cleanItemDescription(line.itemDescription)}
                                        </td>
                                        <td className="px-2.5 py-1.5 whitespace-nowrap">{line.department}</td>
                                        <td className="px-2.5 py-1.5 whitespace-nowrap">{line.uom}</td>
                                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">
                                          {formatCurrency(line.unitPrice, '')}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">
                                          {formatQty(line.poOrderQty)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums text-teal-700">
                                          {formatQty(line.totalReceivedQty)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">
                                          {formatQty(line.remainingPoQty)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap">
                                          {formatCurrency(line.grandTotalAmount, '')}
                                        </td>
                                        <td className="px-2.5 py-1.5 whitespace-nowrap font-medium text-slate-700">
                                          {line.poStatus}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
              {rows.length > 0 && summaryRow && (
                <tr className="bg-slate-100 font-bold border-t-2 border-slate-300">
                  {summaryRow.map((cell, cIdx) => {
                    const isNum = typeof cell === 'number';
                    return (
                      <td
                        key={cIdx}
                        className={`px-3 py-2.5 whitespace-nowrap text-center ${
                          isNum ? 'font-mono tabular-nums text-slate-900' : 'text-slate-900'
                        }`}
                      >
                        {isNum
                          ? headers[cIdx]?.includes(effectiveSettings.currencySymbol)
                            ? formatCurrency(cell, effectiveSettings.currencySymbol)
                            : formatQty(cell)
                          : String(cell)}
                      </td>
                    );
                  })}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
