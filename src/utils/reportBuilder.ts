import { EnrichedInventoryRow } from '../context/ErpDataContext';
import {
  Project,
  PurchaseOrderLine,
  StockIssue,
  StockReceipt,
  StockReturn,
} from '../types/erp';
import {
  cleanItemDescription,
  formatDateDMY,
  formatYearMonthDisplay,
  getExpiryState,
  getYearMonthKey,
  parseDateInputToISO,
  round2,
} from './formatters';
import { PoStatusGroup, groupPurchaseOrders } from './poGrouping';
import { getSequentialSerialNumber } from './sequentialNumbering';

export type ReportId =
  | 'complete_stock_update'
  | 'stock_in'
  | 'stock_out'
  | 'current_inventory'
  | 'project_inventory'
  | 'department_inventory'
  | 'supplier_inventory'
  | 'po_status'
  | 'financial_valuation'
  | 'low_stock'
  | 'reorder'
  | 'expired_expiring'
  | 'stock_return'
  | 'movement_history'
  | 'monthly_summary';

export const REPORT_CATALOG: { id: ReportId; title: string; subtitle: string }[] = [
  { id: 'complete_stock_update', title: '1. Complete Stock Update Report', subtitle: 'Full 24-column PO & receipt ledger' },
  { id: 'stock_in', title: '2. Stock IN Report', subtitle: 'Confirmed material deliveries by DN & date' },
  { id: 'stock_out', title: '3. Stock OUT Report', subtitle: 'Confirmed site material issues by SIR' },
  { id: 'current_inventory', title: '4. Current Inventory Report', subtitle: 'Live segregated balances & valuation' },
  { id: 'project_inventory', title: '5. Project-wise Inventory Report', subtitle: 'Totals aggregated by project code' },
  { id: 'department_inventory', title: '6. Department-wise Inventory Report', subtitle: 'Totals aggregated by engineering trade' },
  { id: 'supplier_inventory', title: '7. Supplier-wise Inventory Report', subtitle: 'Procurement & stock valuation by supplier' },
  { id: 'po_status', title: '8. Purchase Order Status Report', subtitle: 'Pending, Partial & Fully Received POs' },
  { id: 'financial_valuation', title: '9. Inventory Financial Valuation Report', subtitle: 'Detailed financial exposure & VAT summary' },
  { id: 'low_stock', title: '10. Low Stock Report', subtitle: 'Items at or below minimum re-order threshold' },
  { id: 'reorder', title: '11. Re-Order Report', subtitle: 'Items requiring procurement with Order Now Qty' },
  { id: 'expired_expiring', title: '12. Expired and Expiring Materials Report', subtitle: 'Materials past or nearing expiry date' },
  { id: 'stock_return', title: '13. Stock Return Report', subtitle: 'Returned site materials & approval status' },
  { id: 'movement_history', title: '14. Stock Movement History', subtitle: 'Chronological ledger of IN, OUT & Returns' },
  { id: 'monthly_summary', title: '15. Monthly Inventory Summary', subtitle: 'Monthly Stock IN vs Stock OUT value & qty' },
];

export interface ReportBuildInput {
  selectedReport: ReportId;
  selectedProjectId: string;
  filterProjectId: string;
  canViewAllProjects: boolean;
  accessibleProjects: Pick<Project, 'id' | 'projectCode' | 'projectName'>[];
  canAccessProject: (projectId: string) => boolean;
  purchaseOrders: PurchaseOrderLine[];
  stockReceipts: StockReceipt[];
  stockIssues: StockIssue[];
  stockReturns: StockReturn[];
  enrichedInventory: EnrichedInventoryRow[];
  filterDept: string;
  filterItemDesc: string;
  filterMfg: string;
  filterSupplier: string;
  filterPoNo: string;
  filterDnNo: string;
  filterDateFrom: string;
  filterDateTo: string;
  filterStockStatus: string;
  filterReorderStatus: string;
  currencySymbol: string;
  expiryWarningDays: number;
  poSortKey?: 'serial' | 'poNumber' | 'poDate' | 'supplierName' | 'lineItemCount' | 'grandTotalAmount' | 'poStatus';
  poSortDir?: 'asc' | 'desc';
}

export interface ReportBuildResult {
  headers: string[];
  rows: (string | number)[][];
  summaryRow: (string | number)[];
  effectiveProjectId: string;
  effectiveProjectCode: string;
  poStatusGroups?: PoStatusGroup[];
  totalLineItemsCount?: number;
}

export function buildReportData(input: ReportBuildInput): ReportBuildResult {
  const {
    selectedReport,
    selectedProjectId,
    filterProjectId,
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
    currencySymbol: cur,
    expiryWarningDays,
    poSortKey = 'serial',
    poSortDir = 'asc',
  } = input;

  const effectiveProjectId =
    selectedProjectId !== 'ALL'
      ? selectedProjectId
      : !canViewAllProjects
      ? accessibleProjects[0]?.id || ''
      : filterProjectId || 'ALL';

  const effectiveProjectCode =
    effectiveProjectId === 'ALL'
      ? 'ALL'
      : accessibleProjects.find((p) => p.id === effectiveProjectId)?.projectCode || effectiveProjectId;

  const inDateRange = (dateStr?: string) => {
    const iso = parseDateInputToISO(dateStr);
    if (!iso) return !filterDateFrom && !filterDateTo;
    if (filterDateFrom && iso < filterDateFrom) return false;
    if (filterDateTo && iso > filterDateTo) return false;
    return true;
  };

  const matchCommon = (r: {
    projectId: string;
    projectCode: string;
    department?: string;
    itemDescription: string;
    itemCode?: string;
    manufacturer?: string;
    supplierName?: string;
    poNumber?: string;
    dnNumber?: string;
    lastDnNumber?: string;
  }) => {
    if (!canAccessProject(r.projectId)) return false;
    if (effectiveProjectId !== 'ALL' && r.projectId !== effectiveProjectId) return false;
    if (filterDept !== 'ALL' && r.department && r.department !== filterDept) return false;
    if (filterMfg !== 'ALL' && r.manufacturer && r.manufacturer !== filterMfg) return false;
    if (filterSupplier !== 'ALL' && r.supplierName && r.supplierName !== filterSupplier) return false;
    if (
      filterItemDesc.trim() &&
      !cleanItemDescription(r.itemDescription).toLowerCase().includes(filterItemDesc.trim().toLowerCase()) &&
      !(r.itemCode || '').toLowerCase().includes(filterItemDesc.trim().toLowerCase())
    ) {
      return false;
    }
    if (filterPoNo.trim() && !(r.poNumber || '').toLowerCase().includes(filterPoNo.trim().toLowerCase())) {
      return false;
    }
    if (filterDnNo.trim()) {
      const dnVal = (r.dnNumber || r.lastDnNumber || '').toLowerCase();
      if (!dnVal.includes(filterDnNo.trim().toLowerCase())) return false;
    }
    return true;
  };

  const matchInventoryStatus = (row: EnrichedInventoryRow) => {
    if (filterReorderStatus !== 'ALL' && row.reorderStatus !== filterReorderStatus) return false;
    if (filterStockStatus === 'In Stock' && row.balanceQty <= 0) return false;
    if (filterStockStatus === 'Low Stock' && row.reorderStatus !== 'Low Stock') return false;
    if (filterStockStatus === 'Out of Stock' && row.balanceQty > 0) return false;
    return true;
  };

  const fPOs = purchaseOrders
    .filter((po) => matchCommon(po) && inDateRange(po.poDate))
    .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  const fRecs = stockReceipts
    .filter((r) => matchCommon(r) && inDateRange(r.receivedDate))
    .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  const fIssues = stockIssues
    .filter((i) => matchCommon(i) && inDateRange(i.issueDate))
    .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  const fReturns = stockReturns
    .filter((ret) => matchCommon(ret) && inDateRange(ret.returnDate))
    .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  const fInv = enrichedInventory
    .filter((inv) => matchCommon(inv) && matchInventoryStatus(inv))
    .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));

  const projectLabelById = new Map(accessibleProjects.map((p) => [p.id, p.projectCode]));

  switch (selectedReport) {
    case 'complete_stock_update': {
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'Department',
          'Manufacturer',
          'Relevant System',
          'MSR.NO',
          'PO Date',
          'PO No.',
          'Last DN No.',
          'Last Received Date',
          'Supplier',
          'UOM',
          `Unit Price (${cur})`,
          'PO Qty',
          'Stock IN Qty',
          'Remaining PO Qty',
          `Total Amount (${cur})`,
          `VAT (${cur})`,
          `Grand Total (${cur})`,
          'PO Status',
          'Expiry Date',
          'Remarks',
        ],
        rows: fPOs.map((po, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(po.projectId) || po.projectCode,
          po.itemCode,
          cleanItemDescription(po.itemDescription),
          po.department,
          po.manufacturer,
          po.relevantSystem,
          po.msrNo,
          formatDateDMY(po.poDate, ''),
          po.poNumber,
          po.lastDnNumber || '',
          formatDateDMY(po.lastReceivedDate, ''),
          po.supplierName,
          po.uom,
          po.unitPrice,
          po.poOrderQty,
          po.totalReceivedQty,
          po.remainingPoQty,
          po.totalAmount,
          po.vatAmount,
          po.grandTotalAmount,
          po.poStatus,
          formatDateDMY(po.expiryDate, ''),
          po.remarks || '',
        ]),
        summaryRow: [
          'TOTAL',
          '',
          '',
          `${fPOs.length} PO Lines`,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          round2(fPOs.reduce((s, p) => s + p.poOrderQty, 0)),
          round2(fPOs.reduce((s, p) => s + p.totalReceivedQty, 0)),
          round2(fPOs.reduce((s, p) => s + p.remainingPoQty, 0)),
          round2(fPOs.reduce((s, p) => s + p.totalAmount, 0)),
          round2(fPOs.reduce((s, p) => s + p.vatAmount, 0)),
          round2(fPOs.reduce((s, p) => s + p.grandTotalAmount, 0)),
          '',
          '',
          '',
        ],
      };
    }

    case 'stock_in': {
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'Tx Ref',
          'Received Date',
          'DN Number',
          'PO No.',
          'Department',
          'Supplier',
          'UOM',
          'Stock IN Qty',
          `Unit Price (${cur})`,
          `Batch Value (${cur})`,
          'Received By',
        ],
        rows: fRecs.map((r, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(r.projectId) || r.projectCode,
          r.itemCode,
          cleanItemDescription(r.itemDescription),
          r.txRef,
          formatDateDMY(r.receivedDate, ''),
          r.dnNumber,
          r.poNumber,
          r.department,
          r.supplierName,
          r.uom,
          r.stockInQty,
          r.unitPrice,
          round2(r.stockInQty * r.unitPrice),
          r.receivedByName,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          '',
          `${fRecs.length} Deliveries`,
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          round2(fRecs.reduce((s, r) => s + r.stockInQty, 0)),
          '',
          round2(fRecs.reduce((s, r) => s + r.stockInQty * r.unitPrice, 0)),
          '',
        ],
      };
    }

    case 'stock_out': {
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'Date of Issue',
          'SIR-NO',
          'PO No.',
          'Supplier',
          'UOM',
          `Unit Price (${cur})`,
          'Stock Out Qty',
          'Returned Qty',
          `Total Issue Amount (${cur})`,
          'Issued to Location',
          'Requested By',
        ],
        rows: fIssues.map((iss, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(iss.projectId) || iss.projectCode,
          iss.itemCode,
          cleanItemDescription(iss.itemDescription),
          formatDateDMY(iss.issueDate, ''),
          iss.sirNo,
          iss.poNumber,
          iss.supplierName,
          iss.uom,
          iss.unitPrice,
          iss.stockOutQty,
          iss.returnedQty,
          iss.totalAmount,
          iss.issuedToLocation,
          iss.requestedBy,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          '',
          `${fIssues.length} Issues`,
          '',
          '',
          '',
          '',
          '',
          '',
          round2(fIssues.reduce((s, i) => s + i.stockOutQty, 0)),
          round2(fIssues.reduce((s, i) => s + i.returnedQty, 0)),
          round2(fIssues.reduce((s, i) => s + i.totalAmount, 0)),
          '',
          '',
        ],
      };
    }

    case 'current_inventory':
    case 'financial_valuation': {
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'Department',
          'PO No.',
          'Supplier',
          'UOM',
          `Unit Price (${cur})`,
          'Stock IN Qty',
          'Net Stock OUT Qty',
          'Available Balance',
          `Inventory Value (${cur})`,
          'Re-Order Level',
          'Re-Order Status',
          'Order Now Qty',
        ],
        rows: fInv.map((row, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(row.projectId) || row.projectCode,
          row.itemCode,
          cleanItemDescription(row.itemDescription),
          row.department,
          row.poNumber,
          row.supplierName,
          row.uom,
          row.unitPrice,
          row.stockInTotalQty,
          row.netStockOutQty,
          row.balanceQty,
          row.inventoryValue,
          row.reorderLevel,
          row.reorderStatus,
          row.orderNowQty,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          '',
          `${fInv.length} Stock Batches`,
          '',
          '',
          '',
          '',
          '',
          round2(fInv.reduce((s, r) => s + r.stockInTotalQty, 0)),
          round2(fInv.reduce((s, r) => s + r.netStockOutQty, 0)),
          round2(fInv.reduce((s, r) => s + r.balanceQty, 0)),
          round2(fInv.reduce((s, r) => s + r.inventoryValue, 0)),
          '',
          '',
          round2(fInv.reduce((s, r) => s + r.orderNowQty, 0)),
        ],
      };
    }

    case 'project_inventory': {
      const map = new Map<string, { code: string; skuCount: number; inQty: number; outQty: number; balQty: number; val: number }>();
      for (const r of fInv) {
        const key = r.projectId || r.projectCode;
        const code = projectLabelById.get(r.projectId) || r.projectCode;
        const curEntry = map.get(key) || { code, skuCount: 0, inQty: 0, outQty: 0, balQty: 0, val: 0 };
        curEntry.skuCount += 1;
        curEntry.inQty = round2(curEntry.inQty + r.stockInTotalQty);
        curEntry.outQty = round2(curEntry.outQty + r.netStockOutQty);
        curEntry.balQty = round2(curEntry.balQty + r.balanceQty);
        curEntry.val = round2(curEntry.val + r.inventoryValue);
        map.set(key, curEntry);
      }
      const agg = Array.from(map.values());
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: ['Serial No.', 'Project Code', 'PO Batches', 'Total Stock IN', 'Net Stock OUT', 'Available Balance', `Inventory Value (${cur})`],
        rows: agg.map((v, i) => [getSequentialSerialNumber(i), v.code, v.skuCount, v.inQty, v.outQty, v.balQty, v.val]),
        summaryRow: [
          'TOTAL',
          `${agg.length} Projects`,
          agg.reduce((s, v) => s + v.skuCount, 0),
          round2(agg.reduce((s, v) => s + v.inQty, 0)),
          round2(agg.reduce((s, v) => s + v.outQty, 0)),
          round2(agg.reduce((s, v) => s + v.balQty, 0)),
          round2(agg.reduce((s, v) => s + v.val, 0)),
        ],
      };
    }

    case 'department_inventory': {
      const map = new Map<string, { count: number; inQty: number; outQty: number; balQty: number; val: number }>();
      for (const r of fInv) {
        const curEntry = map.get(r.department) || { count: 0, inQty: 0, outQty: 0, balQty: 0, val: 0 };
        curEntry.count += 1;
        curEntry.inQty = round2(curEntry.inQty + r.stockInTotalQty);
        curEntry.outQty = round2(curEntry.outQty + r.netStockOutQty);
        curEntry.balQty = round2(curEntry.balQty + r.balanceQty);
        curEntry.val = round2(curEntry.val + r.inventoryValue);
        map.set(r.department, curEntry);
      }
      const agg = Array.from(map.entries());
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: ['Serial No.', 'Department', 'Line Items', 'Stock IN Qty', 'Net Stock OUT Qty', 'Available Balance', `Inventory Value (${cur})`],
        rows: agg.map(([dept, v], i) => [getSequentialSerialNumber(i), dept, v.count, v.inQty, v.outQty, v.balQty, v.val]),
        summaryRow: [
          'TOTAL',
          `${agg.length} Departments`,
          agg.reduce((s, [, v]) => s + v.count, 0),
          round2(agg.reduce((s, [, v]) => s + v.inQty, 0)),
          round2(agg.reduce((s, [, v]) => s + v.outQty, 0)),
          round2(agg.reduce((s, [, v]) => s + v.balQty, 0)),
          round2(agg.reduce((s, [, v]) => s + v.val, 0)),
        ],
      };
    }

    case 'supplier_inventory': {
      const map = new Map<string, { poCount: number; inQty: number; balQty: number; val: number }>();
      for (const r of fInv) {
        const curEntry = map.get(r.supplierName) || { poCount: 0, inQty: 0, balQty: 0, val: 0 };
        curEntry.poCount += 1;
        curEntry.inQty = round2(curEntry.inQty + r.stockInTotalQty);
        curEntry.balQty = round2(curEntry.balQty + r.balanceQty);
        curEntry.val = round2(curEntry.val + r.inventoryValue);
        map.set(r.supplierName, curEntry);
      }
      const agg = Array.from(map.entries());
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: ['Serial No.', 'Supplier Name', 'Batches Supplied', 'Total Stock IN', 'Current Balance', `On-Hand Value (${cur})`],
        rows: agg.map(([sup, v], i) => [getSequentialSerialNumber(i), sup, v.poCount, v.inQty, v.balQty, v.val]),
        summaryRow: [
          'TOTAL',
          `${agg.length} Suppliers`,
          agg.reduce((s, [, v]) => s + v.poCount, 0),
          round2(agg.reduce((s, [, v]) => s + v.inQty, 0)),
          round2(agg.reduce((s, [, v]) => s + v.balQty, 0)),
          round2(agg.reduce((s, [, v]) => s + v.val, 0)),
        ],
      };
    }

    case 'po_status': {
      const poGroupsRaw = groupPurchaseOrders(fPOs, projectLabelById);
      const dir = poSortDir === 'desc' ? -1 : 1;
      const poGroups = [...poGroupsRaw].sort((a, b) => {
        switch (poSortKey) {
          case 'poNumber':
            return a.poNumber.localeCompare(b.poNumber) * dir;
          case 'poDate':
            return a.poDate.localeCompare(b.poDate) * dir;
          case 'supplierName':
            return a.supplierName.localeCompare(b.supplierName) * dir;
          case 'lineItemCount':
            return (a.lineItemCount - b.lineItemCount) * dir;
          case 'grandTotalAmount':
            return (a.grandTotalAmount - b.grandTotalAmount) * dir;
          case 'poStatus':
            return a.poStatus.localeCompare(b.poStatus) * dir;
          case 'serial':
          default:
            return (a.minSerialNo - b.minSerialNo) * dir;
        }
      });

      const totalUniquePOs = poGroups.length;
      const totalLineItems = fPOs.length;

      return {
        effectiveProjectId,
        effectiveProjectCode,
        poStatusGroups: poGroups,
        totalLineItemsCount: totalLineItems,
        headers: [
          'Serial No.',
          'Project Code',
          'PO Number',
          'PO Date',
          'MSR.NO',
          'Supplier',
          'Line Items',
          'Items Summary',
          'PO Qty',
          'Received Qty',
          'Remaining PO Qty',
          `Total Amount (${cur})`,
          `VAT (${cur})`,
          `Grand Total (${cur})`,
          'PO Status',
        ],
        rows: poGroups.map((g, idx) => [
          getSequentialSerialNumber(idx),
          g.projectCode,
          g.poNumber,
          formatDateDMY(g.poDate, ''),
          g.msrNo,
          g.supplierName,
          g.lineItemCount,
          g.itemsSummary,
          g.poOrderQty,
          g.totalReceivedQty,
          g.remainingPoQty,
          g.totalAmount,
          g.vatAmount,
          g.grandTotalAmount,
          g.poStatus,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          `${totalUniquePOs} Unique PO${totalUniquePOs === 1 ? '' : 's'} / ${totalLineItems} Line Item${totalLineItems === 1 ? '' : 's'}`,
          '',
          '',
          '',
          totalLineItems,
          '',
          round2(poGroups.reduce((s, g) => s + g.poOrderQty, 0)),
          round2(poGroups.reduce((s, g) => s + g.totalReceivedQty, 0)),
          round2(poGroups.reduce((s, g) => s + g.remainingPoQty, 0)),
          round2(poGroups.reduce((s, g) => s + g.totalAmount, 0)),
          round2(poGroups.reduce((s, g) => s + g.vatAmount, 0)),
          round2(poGroups.reduce((s, g) => s + g.grandTotalAmount, 0)),
          '',
        ],
      };
    }

    case 'low_stock':
    case 'reorder': {
      const alertRows = fInv.filter((r) =>
        selectedReport === 'low_stock' ? r.reorderStatus !== 'Normal' : r.orderNowQty > 0 || r.reorderStatus !== 'Normal'
      );
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'PO No.',
          'UOM',
          'Available Balance',
          'Re-Order Level',
          'Order Now Qty',
          `Est. Order Cost (${cur})`,
          'Status',
        ],
        rows: alertRows.map((r, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(r.projectId) || r.projectCode,
          r.itemCode,
          cleanItemDescription(r.itemDescription),
          r.poNumber,
          r.uom,
          r.balanceQty,
          r.reorderLevel,
          r.orderNowQty,
          round2(r.orderNowQty * r.unitPrice),
          r.reorderStatus,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          `${alertRows.length} Items`,
          '',
          '',
          '',
          round2(alertRows.reduce((s, r) => s + r.balanceQty, 0)),
          '',
          round2(alertRows.reduce((s, r) => s + r.orderNowQty, 0)),
          round2(alertRows.reduce((s, r) => s + r.orderNowQty * r.unitPrice, 0)),
          '',
        ],
      };
    }

    case 'expired_expiring': {
      const expRows = fInv
        .map((r) => ({ row: r, st: getExpiryState(r.expiryDate, expiryWarningDays || 30) }))
        .filter(({ row, st }) => (st === 'expired' || st === 'near') && row.balanceQty > 0);
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'PO No.',
          'Expiry Date',
          'Expiry State',
          'Balance Qty',
          'UOM',
          `At-Risk Value (${cur})`,
        ],
        rows: expRows.map(({ row: r, st }, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(r.projectId) || r.projectCode,
          r.itemCode,
          cleanItemDescription(r.itemDescription),
          r.poNumber,
          formatDateDMY(r.expiryDate, ''),
          st === 'expired' ? 'EXPIRED' : 'NEAR EXPIRY',
          r.balanceQty,
          r.uom,
          r.inventoryValue,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          `${expRows.length} Batches`,
          '',
          '',
          '',
          '',
          round2(expRows.reduce((s, { row: r }) => s + r.balanceQty, 0)),
          '',
          round2(expRows.reduce((s, { row: r }) => s + r.inventoryValue, 0)),
        ],
      };
    }

    case 'stock_return': {
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Project Code',
          'Item Code',
          'Item Description',
          'Original SIR-NO',
          'Return Date',
          'PO No.',
          'Return Qty',
          'UOM',
          `Return Value (${cur})`,
          'Condition',
          'Received By',
          'Approved By',
          'Approval Status',
        ],
        rows: fReturns.map((r, i) => [
          getSequentialSerialNumber(i),
          projectLabelById.get(r.projectId) || r.projectCode,
          r.itemCode,
          cleanItemDescription(r.itemDescription),
          r.originalSirNo,
          formatDateDMY(r.returnDate, ''),
          r.poNumber,
          r.returnQty,
          r.uom,
          r.returnValue,
          r.returnCondition,
          r.receivedBy,
          r.approvedBy || '',
          r.approvalStatus,
        ]),
        summaryRow: [
          'TOTAL',
          '',
          '',
          `${fReturns.length} Returns`,
          '',
          '',
          '',
          round2(fReturns.reduce((s, r) => s + r.returnQty, 0)),
          '',
          round2(fReturns.reduce((s, r) => s + r.returnValue, 0)),
          '',
          '',
          '',
          '',
        ],
      };
    }

    case 'movement_history': {
      const events: {
        date: string;
        type: string;
        ref: string;
        project: string;
        itemCode: string;
        itemDescription: string;
        po: string;
        qty: number;
        uom: string;
        value: number;
      }[] = [
        ...fRecs.map((r) => ({
          date: r.receivedDate,
          type: 'STOCK IN',
          ref: r.dnNumber,
          project: projectLabelById.get(r.projectId) || r.projectCode,
          itemCode: r.itemCode,
          itemDescription: cleanItemDescription(r.itemDescription),
          po: r.poNumber,
          qty: r.stockInQty,
          uom: r.uom,
          value: round2(r.stockInQty * r.unitPrice),
        })),
        ...fIssues.map((i) => ({
          date: i.issueDate,
          type: 'STOCK OUT',
          ref: i.sirNo,
          project: projectLabelById.get(i.projectId) || i.projectCode,
          itemCode: i.itemCode,
          itemDescription: cleanItemDescription(i.itemDescription),
          po: i.poNumber,
          qty: -i.stockOutQty,
          uom: i.uom,
          value: i.totalAmount,
        })),
        ...fReturns
          .filter((r) => r.approvalStatus === 'Accepted')
          .map((r) => ({
            date: r.returnDate,
            type: 'RETURN (ACCEPTED)',
            ref: r.originalSirNo,
            project: projectLabelById.get(r.projectId) || r.projectCode,
            itemCode: r.itemCode,
            itemDescription: cleanItemDescription(r.itemDescription),
            po: r.poNumber,
            qty: r.returnQty,
            uom: r.uom,
            value: r.returnValue,
          })),
      ].sort((a, b) => parseDateInputToISO(b.date).localeCompare(parseDateInputToISO(a.date)));

      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: [
          'Serial No.',
          'Date',
          'Movement Type',
          'Ref (DN/SIR)',
          'Project Code',
          'Item Code',
          'Item Description',
          'PO No.',
          'Qty Delta',
          'UOM',
          `Value (${cur})`,
        ],
        rows: events.map((e, i) => [
          getSequentialSerialNumber(i),
          formatDateDMY(e.date, ''),
          e.type,
          e.ref,
          e.project,
          e.itemCode,
          e.itemDescription,
          e.po,
          e.qty,
          e.uom,
          e.value,
        ]),
        summaryRow: ['TOTAL', '', `${events.length} Movements`, '', '', '', '', '', '', '', ''],
      };
    }

    case 'monthly_summary': {
      const mMap = new Map<string, { inQty: number; inVal: number; outQty: number; outVal: number }>();
      for (const r of fRecs) {
        const m = getYearMonthKey(r.receivedDate);
        const e = mMap.get(m) || { inQty: 0, inVal: 0, outQty: 0, outVal: 0 };
        e.inQty = round2(e.inQty + r.stockInQty);
        e.inVal = round2(e.inVal + r.stockInQty * r.unitPrice);
        mMap.set(m, e);
      }
      for (const i of fIssues) {
        const m = getYearMonthKey(i.issueDate);
        const e = mMap.get(m) || { inQty: 0, inVal: 0, outQty: 0, outVal: 0 };
        const net = round2(i.stockOutQty - i.returnedQty);
        e.outQty = round2(e.outQty + net);
        e.outVal = round2(e.outVal + net * i.unitPrice);
        mMap.set(m, e);
      }
      const months = Array.from(mMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
      return {
        effectiveProjectId,
        effectiveProjectCode,
        headers: ['Serial No.', 'Month', 'Stock IN Qty', `Stock IN Value (${cur})`, 'Net Stock OUT Qty', `Net Stock OUT Value (${cur})`, `Net Change (${cur})`],
        rows: months.map(([m, v], i) => [getSequentialSerialNumber(i), formatYearMonthDisplay(m), v.inQty, v.inVal, v.outQty, v.outVal, round2(v.inVal - v.outVal)]),
        summaryRow: [
          'TOTAL',
          `${months.length} Months`,
          round2(months.reduce((s, [, v]) => s + v.inQty, 0)),
          round2(months.reduce((s, [, v]) => s + v.inVal, 0)),
          round2(months.reduce((s, [, v]) => s + v.outQty, 0)),
          round2(months.reduce((s, [, v]) => s + v.outVal, 0)),
          round2(months.reduce((s, [, v]) => s + (v.inVal - v.outVal), 0)),
        ],
      };
    }
  }
}
