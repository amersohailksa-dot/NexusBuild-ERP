import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  SlidersHorizontal,
  ArrowUpDown,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { EnrichedInventoryRow, useErpData } from '../context/ErpDataContext';
import { cleanItemDescription, formatCurrency, formatQty, round2 } from '../utils/formatters';
import { clampPageNumber, getSequentialSerialNumber } from '../utils/sequentialNumbering';
import { Pagination } from '../components/ui/Pagination';
import { Modal } from '../components/ui/Modal';
import { saveReorderLevel } from '../services/erpService';
import { useToast } from '../components/ui/Toast';
import { NavFilterState, ReorderStatus } from '../types/erp';

interface InventoryListPageProps {
  initialFilter?: NavFilterState;
  filterKey?: number;
}

export const InventoryListPage: React.FC<InventoryListPageProps> = ({
  initialFilter,
  filterKey,
}) => {
  const { profile, actorInfo, canEditInModule } = useAuth();
  const { enrichedInventory, selectedProjectId, effectiveSettings } = useErpData();
  const { showToast } = useToast();

  const canEditReorder = canEditInModule('inventoryList');

  const [viewMode, setViewMode] = useState<'segregated' | 'consolidated'>('segregated');
  const [searchQuery, setSearchQuery] = useState(initialFilter?.searchQuery || '');
  const [deptFilter, setDeptFilter] = useState(initialFilter?.department || 'ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ReorderStatus>(
    initialFilter?.stockStatus || 'ALL'
  );
  const [sortBy, setSortBy] = useState<'serialNo' | 'balanceQty' | 'inventoryValue' | 'orderNowQty'>('serialNo');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [editTarget, setEditTarget] = useState<EnrichedInventoryRow | null>(null);
  const [newReorderLevel, setNewReorderLevel] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!initialFilter) return;
    if (initialFilter.searchQuery !== undefined) setSearchQuery(initialFilter.searchQuery);
    if (initialFilter.department !== undefined) setDeptFilter(initialFilter.department);
    if (initialFilter.stockStatus !== undefined) setStatusFilter(initialFilter.stockStatus);
    setPage(1);
  }, [filterKey, initialFilter]);

  useEffect(() => {
    setPage(1);
    setEditTarget(null);
  }, [selectedProjectId]);

  const consolidatedRows = useMemo(() => {
    const map = new Map<
      string,
      {
        id: string;
        projectId: string;
        projectCode: string;
        itemCode: string;
        itemDescription: string;
        department: string;
        uom: string;
        poNumbers: Set<string>;
        totalPoOrderQty: number;
        stockInTotalQty: number;
        acceptedReturnQty: number;
        netStockOutQty: number;
        balanceQty: number;
        inventoryValue: number;
        reorderLevel: number;
      }
    >();

    for (const row of enrichedInventory) {
      const key = `${row.projectId}__${row.itemCode}`;
      const existing = map.get(key);
      if (existing) {
        existing.poNumbers.add(row.poNumber);
        existing.totalPoOrderQty = round2(existing.totalPoOrderQty + row.totalPoOrderQty);
        existing.stockInTotalQty = round2(existing.stockInTotalQty + row.stockInTotalQty);
        existing.acceptedReturnQty = round2(existing.acceptedReturnQty + row.acceptedReturnQty);
        existing.netStockOutQty = round2(existing.netStockOutQty + row.netStockOutQty);
        existing.balanceQty = round2(existing.balanceQty + row.balanceQty);
        existing.inventoryValue = round2(existing.inventoryValue + row.inventoryValue);
      } else {
        map.set(key, {
          id: key,
          projectId: row.projectId,
          projectCode: row.projectCode,
          itemCode: row.itemCode,
          itemDescription: cleanItemDescription(row.itemDescription),
          department: row.department,
          uom: row.uom,
          poNumbers: new Set([row.poNumber]),
          totalPoOrderQty: row.totalPoOrderQty,
          stockInTotalQty: row.stockInTotalQty,
          acceptedReturnQty: row.acceptedReturnQty,
          netStockOutQty: row.netStockOutQty,
          balanceQty: row.balanceQty,
          inventoryValue: row.inventoryValue,
          reorderLevel: row.reorderLevel,
        });
      }
    }

    return Array.from(map.values()).map((c, idx): EnrichedInventoryRow => {
      const reorderStatus: ReorderStatus =
        c.balanceQty <= 0
          ? 'Out of Stock'
          : c.reorderLevel > 0 && c.balanceQty <= c.reorderLevel
          ? 'Low Stock'
          : 'Normal';
      const orderNowQty =
        c.reorderLevel > 0 && c.balanceQty < c.reorderLevel ? round2(c.reorderLevel - c.balanceQty) : 0;
      const weightedPrice = c.balanceQty > 0 ? round2(c.inventoryValue / c.balanceQty) : 0;
      return {
        id: c.id,
        serialNo: idx + 1,
        projectId: c.projectId,
        projectCode: c.projectCode,
        itemCode: c.itemCode,
        itemDescription: c.itemDescription,
        department: c.department,
        manufacturer: '',
        supplierName: '',
        poNumber: Array.from(c.poNumbers).join(', '),
        uom: c.uom,
        unitPrice: weightedPrice,
        totalPoOrderQty: c.totalPoOrderQty,
        stockInTotalQty: c.stockInTotalQty,
        grossStockOutQty: round2(c.netStockOutQty + c.acceptedReturnQty),
        acceptedReturnQty: c.acceptedReturnQty,
        netStockOutQty: c.netStockOutQty,
        balanceQty: c.balanceQty,
        inventoryValue: c.inventoryValue,
        reorderLevel: c.reorderLevel,
        reorderStatus,
        orderNowQty,
        expiryState: 'none',
      };
    });
  }, [enrichedInventory]);

  const sourceRows = viewMode === 'segregated' ? enrichedInventory : consolidatedRows;

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return sourceRows
      .filter((r) => {
        if (deptFilter !== 'ALL' && r.department !== deptFilter) return false;
        if (statusFilter !== 'ALL' && r.reorderStatus !== statusFilter) return false;
        if (!q) return true;
        return (
          r.projectCode.toLowerCase().includes(q) ||
          r.itemCode.toLowerCase().includes(q) ||
          cleanItemDescription(r.itemDescription).toLowerCase().includes(q) ||
          r.poNumber.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const diff = a[sortBy] - b[sortBy];
        return sortDir === 'asc' ? diff : -diff;
      });
  }, [sourceRows, deptFilter, statusFilter, searchQuery, sortBy, sortDir]);

  const safePage = useMemo(
    () => clampPageNumber(page, filteredRows.length, pageSize),
    [page, filteredRows.length, pageSize]
  );

  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  const totals = useMemo(() => {
    return filteredRows.reduce(
      (acc, r) => ({
        stockIn: round2(acc.stockIn + r.stockInTotalQty),
        stockOut: round2(acc.stockOut + r.netStockOutQty),
        balance: round2(acc.balance + r.balanceQty),
        value: round2(acc.value + r.inventoryValue),
      }),
      { stockIn: 0, stockOut: 0, balance: 0, value: 0 }
    );
  }, [filteredRows]);

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const handleSaveReorder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !profile || !canEditReorder) return;
    setSaving(true);
    try {
      await saveReorderLevel({
        actor: actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        projectId: editTarget.projectId,
        projectCode: editTarget.projectCode,
        itemCode: editTarget.itemCode,
        itemDescription: editTarget.itemDescription,
        reorderLevel: Number(newReorderLevel) || 0,
        previousLevel: editTarget.reorderLevel,
      });
      showToast('success', 'Re-Order Level Updated', `${editTarget.itemCode} threshold updated.`);
      setEditTarget(null);
    } catch (err) {
      showToast('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to save re-order level');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => {
              setViewMode('segregated');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              viewMode === 'segregated' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            PO &amp; Price-Wise Segregated
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode('consolidated');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              viewMode === 'consolidated' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Consolidated Item-Wise
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Search item, code, PO, project..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          <select
            value={deptFilter}
            onChange={(e) => {
              setDeptFilter(e.target.value);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter by department"
          >
            <option value="ALL">All Departments</option>
            {effectiveSettings.departments.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | ReorderStatus);
              setPage(1);
            }}
            className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
            aria-label="Filter by re-order status"
          >
            <option value="ALL">All Stock Statuses</option>
            <option value="Normal">Normal</option>
            <option value="Low Stock">Low Stock</option>
            <option value="Out of Stock">Out of Stock</option>
          </select>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] text-slate-500">Filtered Stock IN Total</p>
          <p className="text-base font-bold font-mono tabular-nums text-teal-700 mt-0.5">{formatQty(totals.stockIn)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] text-slate-500">Filtered Net Stock OUT</p>
          <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">{formatQty(totals.stockOut)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] text-slate-500">Filtered Available Balance</p>
          <p className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">{formatQty(totals.balance)}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <p className="text-[11px] text-slate-500">Filtered Inventory Valuation</p>
          <p className="text-base font-bold font-mono tabular-nums text-teal-700 mt-0.5">
            {formatCurrency(totals.value, effectiveSettings.currencySymbol)}
          </p>
        </div>
      </div>

      {/* 16-Column Automated Inventory Table (Independent Item Code after Project Code) */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">
                  <button type="button" onClick={() => toggleSort('serialNo')} className="inline-flex items-center gap-1 cursor-pointer">
                    Serial No. <ArrowUpDown className="w-3 h-3 opacity-60" />
                  </button>
                </th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Project Code</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Item Code</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Item Description</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Purchase Order No.</th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">UOM</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Unit Price</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Total PO Qty</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Received (Stock IN)</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Stock OUT Qty</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Accepted Returns</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">
                  <button type="button" onClick={() => toggleSort('balanceQty')} className="inline-flex items-center gap-1 cursor-pointer">
                    Available Balance <ArrowUpDown className="w-3 h-3 opacity-60" />
                  </button>
                </th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">
                  <button type="button" onClick={() => toggleSort('inventoryValue')} className="inline-flex items-center gap-1 cursor-pointer">
                    Inventory Value <ArrowUpDown className="w-3 h-3 opacity-60" />
                  </button>
                </th>
                <th className="px-3.5 py-3 font-semibold whitespace-nowrap">Re-Order Status</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">Re-Order Level</th>
                <th className="px-3.5 py-3 font-semibold text-right whitespace-nowrap">
                  <button type="button" onClick={() => toggleSort('orderNowQty')} className="inline-flex items-center gap-1 cursor-pointer">
                    Order Now <ArrowUpDown className="w-3 h-3 opacity-60" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pagedRows.length === 0 ? (
                <tr>
                  <td colSpan={16} className="px-4 py-12 text-center text-slate-500">
                    No inventory records match your current filters. Confirmed Stock IN receipts appear here automatically.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row, idx) => (
                  <tr key={row.id} className="hover:bg-slate-50">
                    <td className="px-3.5 py-2.5 font-mono tabular-nums text-slate-600">
                      {getSequentialSerialNumber(idx, safePage, pageSize)}
                    </td>
                    <td className="px-3.5 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">{row.projectCode}</td>
                    <td className="px-3.5 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{row.itemCode}</td>
                    <td className="px-3.5 py-2.5 text-slate-900 min-w-[230px]">
                      <div className="font-medium">{cleanItemDescription(row.itemDescription)}</div>
                      <div className="text-[11px] text-slate-500">{row.department}</div>
                    </td>
                    <td className="px-3.5 py-2.5 font-mono text-slate-700 whitespace-nowrap">{row.poNumber}</td>
                    <td className="px-3.5 py-2.5 text-slate-700 whitespace-nowrap">{row.uom}</td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                      {formatCurrency(row.unitPrice, effectiveSettings.currencySymbol)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {formatQty(row.totalPoOrderQty)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-teal-700 font-medium">
                      {formatQty(row.stockInTotalQty)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-700">
                      {formatQty(row.netStockOutQty)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-emerald-700">
                      {formatQty(row.acceptedReturnQty)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                      {formatQty(row.balanceQty)}
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                      {formatCurrency(row.inventoryValue, effectiveSettings.currencySymbol)}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center gap-1.5 font-medium ${
                          row.reorderStatus === 'Out of Stock'
                            ? 'text-rose-700'
                            : row.reorderStatus === 'Low Stock'
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {row.reorderStatus === 'Out of Stock' && <XCircle className="w-3.5 h-3.5" />}
                        {row.reorderStatus === 'Low Stock' && <AlertTriangle className="w-3.5 h-3.5" />}
                        {row.reorderStatus === 'Normal' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {row.reorderStatus}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                      <span>{formatQty(row.reorderLevel)}</span>
                      {canEditReorder && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditTarget(row);
                            setNewReorderLevel(String(row.reorderLevel));
                          }}
                          className="ml-2 text-slate-400 hover:text-teal-700 cursor-pointer"
                          title="Configure Re-Order Level (Admin)"
                          aria-label={`Configure re-order level for ${row.itemCode}`}
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5 inline" />
                        </button>
                      )}
                    </td>
                    <td
                      className={`px-3.5 py-2.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                        row.orderNowQty > 0 ? 'text-rose-700' : 'text-slate-400'
                      }`}
                    >
                      {formatQty(row.orderNowQty)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <Pagination
          currentPage={safePage}
          totalItems={filteredRows.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
        />
      </div>

      {/* Configure Re-Order Level Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Configure Project Re-Order Level"
        subtitle={editTarget ? `${editTarget.projectCode} · ${editTarget.itemCode} — ${cleanItemDescription(editTarget.itemDescription)}` : ''}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleSaveReorder} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Minimum Threshold ({editTarget?.uom})
            </label>
            <input
              type="number"
              min={0}
              step="0.01"
              required
              value={newReorderLevel}
              onChange={(e) => setNewReorderLevel(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Applies to {editTarget?.itemCode} across {editTarget?.projectCode}. Order Now triggers automatically when available balance falls below this threshold.
            </p>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEditTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Threshold'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};
