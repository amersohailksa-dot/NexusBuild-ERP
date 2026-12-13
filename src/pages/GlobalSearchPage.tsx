import React, { useEffect, useMemo, useState } from 'react';
import {
  Search,
  X,
  FileText,
  PackagePlus,
  PackageMinus,
  Boxes,
  FolderOpen,
  Eye,
  Download,
  Paperclip,
  ArrowRight,
  History,
  Layers,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData, EnrichedInventoryRow } from '../context/ErpDataContext';
import { useDateFormat } from '../context/DateFormatContext';
import {
  DocumentCategory,
  ErpDocument,
  ModuleKey,
  NavFilterState,
  PurchaseOrderLine,
  StockIssue,
  StockReceipt,
} from '../types/erp';
import { cleanItemDescription, formatCurrency, formatDateDMY, formatQty } from '../utils/formatters';
import { getSequentialSerialNumber } from '../utils/sequentialNumbering';
import { getConsolidatedGrnsForReceipt } from '../utils/grnGrouping';
import { Modal } from '../components/ui/Modal';
import { DocumentPreviewModal, downloadErpDocumentFile } from '../components/ui/DocumentPreviewModal';
import { ConsolidatedGrnPrintModal } from '../components/ui/ConsolidatedGrnPrintModal';

interface GlobalSearchPageProps {
  initialQuery?: string;
  onNavigate: (module: ModuleKey, filter?: NavFilterState) => void;
}

type SearchTab = 'all' | 'po' | 'receipts' | 'issues' | 'inventory' | 'documents';

type DetailTarget =
  | { kind: 'po'; record: PurchaseOrderLine }
  | { kind: 'receipt'; record: StockReceipt }
  | { kind: 'issue'; record: StockIssue }
  | { kind: 'inventory'; record: EnrichedInventoryRow };

function formatSearchDocCategory(cat: DocumentCategory): string {
  switch (cat) {
    case 'PURCHASE_ORDER':
    case 'PO_DOCUMENT':
      return 'Purchase Order (PO)';
    case 'DELIVERY_NOTE':
      return 'Delivery Note (DN)';
    case 'STOCK_ISSUE':
      return 'Stock Issue (SIR)';
    case 'MTC':
      return 'Material Test Certificate (MTC)';
    case 'SUPPLIER_VAT_INVOICE':
      return 'Supplier VAT Invoice';
    default:
      return 'Other Document';
  }
}

export const GlobalSearchPage: React.FC<GlobalSearchPageProps> = ({ initialQuery = '', onNavigate }) => {
  const { canAccessProject } = useAuth();
  const { dateFormat } = useDateFormat();
  const {
    accessibleProjects,
    selectedProjectId,
    purchaseOrders,
    stockReceipts,
    stockIssues,
    enrichedInventory,
    documents,
    effectiveSettings,
  } = useErpData();

  const [queryText, setQueryText] = useState(initialQuery);
  const [activeTab, setActiveTab] = useState<SearchTab>('all');
  const [detailTarget, setDetailTarget] = useState<DetailTarget | null>(null);
  const [consolidatedGrnTarget, setConsolidatedGrnTarget] = useState<{
    poNumber: string;
    dnNumber: string;
    receivedDate: string;
    projectCode: string;
    receipts: StockReceipt[];
  } | null>(null);
  const [docModalState, setDocModalState] = useState<{
    open: boolean;
    title: string;
    docs: ErpDocument[];
    uploadContext?: {
      category: DocumentCategory;
      allowedUploadCategories?: DocumentCategory[];
      projectId: string;
      projectCode: string;
      itemCode?: string;
      itemDescription?: string;
      poNumber?: string;
      dnNumber?: string;
      sirNumber?: string;
      supplierName?: string;
      recordId?: string;
    };
  }>({ open: false, title: '', docs: [] });

  useEffect(() => {
    if (initialQuery) {
      setQueryText(initialQuery);
    }
  }, [initialQuery]);

  useEffect(() => {
    setDetailTarget(null);
    setDocModalState({ open: false, title: '', docs: [] });
  }, [selectedProjectId]);

  const projectNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of accessibleProjects) m.set(p.id, p.projectName);
    return m;
  }, [accessibleProjects]);

  const scopeMatches = (projectId: string) => {
    if (!canAccessProject(projectId)) return false;
    if (selectedProjectId !== 'ALL' && projectId !== selectedProjectId) return false;
    return true;
  };

  const q = queryText.trim().toLowerCase();

  const matchesFields = (fields: (string | number | undefined | null)[]) => {
    if (!q) return true;
    return fields.some((val) => {
      if (val === undefined || val === null) return false;
      return String(val).toLowerCase().includes(q);
    });
  };

  const matchedPOs = useMemo(() => {
    return purchaseOrders
      .filter((po) => {
        if (!scopeMatches(po.projectId)) return false;
        return matchesFields([
          po.serialNo,
          po.itemCode,
          cleanItemDescription(po.itemDescription),
          po.projectCode,
          projectNameById.get(po.projectId),
          po.poNumber,
          po.supplierName,
          po.lastDnNumber,
          po.manufacturer,
          po.department,
          po.msrNo,
          po.lastReceivedDate,
          formatDateDMY(po.lastReceivedDate, ''),
          po.poDate,
          formatDateDMY(po.poDate, ''),
        ]);
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [purchaseOrders, q, selectedProjectId, projectNameById, dateFormat]);

  const matchedReceipts = useMemo(() => {
    return stockReceipts
      .filter((r) => {
        if (!scopeMatches(r.projectId)) return false;
        return matchesFields([
          r.serialNo,
          r.txRef,
          r.itemCode,
          cleanItemDescription(r.itemDescription),
          r.projectCode,
          projectNameById.get(r.projectId),
          r.poNumber,
          r.supplierName,
          r.dnNumber,
          r.manufacturer,
          r.department,
          r.msrNo,
          r.receivedDate,
          formatDateDMY(r.receivedDate, ''),
        ]);
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [stockReceipts, q, selectedProjectId, projectNameById, dateFormat]);

  const matchedIssues = useMemo(() => {
    return stockIssues
      .filter((i) => {
        if (!scopeMatches(i.projectId)) return false;
        return matchesFields([
          i.serialNo,
          i.txRef,
          i.itemCode,
          cleanItemDescription(i.itemDescription),
          i.projectCode,
          projectNameById.get(i.projectId),
          i.poNumber,
          i.supplierName,
          i.sirNo,
          i.manufacturer,
          i.department,
          i.issueDate,
          formatDateDMY(i.issueDate, ''),
          i.issuedToLocation,
          i.requestedBy,
        ]);
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [stockIssues, q, selectedProjectId, projectNameById, dateFormat]);

  const matchedInventory = useMemo(() => {
    return enrichedInventory
      .filter((inv) => {
        if (!scopeMatches(inv.projectId)) return false;
        return matchesFields([
          inv.serialNo,
          inv.itemCode,
          cleanItemDescription(inv.itemDescription),
          inv.projectCode,
          projectNameById.get(inv.projectId),
          inv.poNumber,
          inv.supplierName,
          inv.manufacturer,
          inv.department,
        ]);
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [enrichedInventory, q, selectedProjectId, projectNameById]);

  const matchedDocuments = useMemo(() => {
    return documents.filter((d) => {
      if (!scopeMatches(d.projectId)) return false;
      return matchesFields([
        d.originalFileName,
        d.projectCode,
        projectNameById.get(d.projectId),
        d.itemCode,
        d.itemDescription,
        d.poNumber,
        d.dnNumber,
        d.sirNumber,
        d.supplierName,
        d.category,
        formatSearchDocCategory(d.category),
        d.notes,
        d.uploadedByName,
      ]);
    });
  }, [documents, q, selectedProjectId, projectNameById]);

  const totalHits =
    matchedPOs.length +
    matchedReceipts.length +
    matchedIssues.length +
    matchedInventory.length +
    matchedDocuments.length;

  const findDocsForPo = (projectId: string, poNumber: string) =>
    documents.filter(
      (d) =>
        scopeMatches(d.projectId) &&
        d.projectId === projectId &&
        (d.category === 'PURCHASE_ORDER' ||
          d.category === 'PO_DOCUMENT' ||
          d.category === 'DELIVERY_NOTE' ||
          d.category === 'MTC' ||
          d.category === 'SUPPLIER_VAT_INVOICE') &&
        (d.poNumber || '').toUpperCase() === poNumber.toUpperCase()
    );

  const findDocsForDn = (projectId: string, dnNumber: string) =>
    documents.filter(
      (d) =>
        scopeMatches(d.projectId) &&
        d.projectId === projectId &&
        (d.category === 'DELIVERY_NOTE' || d.category === 'MTC' || d.category === 'SUPPLIER_VAT_INVOICE') &&
        (d.dnNumber || '').toUpperCase() === dnNumber.toUpperCase()
    );

  const findDocsForSir = (projectId: string, sirNumber: string) =>
    documents.filter(
      (d) =>
        scopeMatches(d.projectId) &&
        d.projectId === projectId &&
        d.category === 'STOCK_ISSUE' &&
        (d.sirNumber || '').toUpperCase() === sirNumber.toUpperCase()
    );

  const openDocumentModal = (
    title: string,
    docs: ErpDocument[],
    uploadContext?: {
      category: DocumentCategory;
      allowedUploadCategories?: DocumentCategory[];
      projectId: string;
      projectCode: string;
      itemCode?: string;
      itemDescription?: string;
      poNumber?: string;
      dnNumber?: string;
      sirNumber?: string;
      supplierName?: string;
      recordId?: string;
    }
  ) => {
    setDocModalState({ open: true, title, docs, uploadContext });
  };

  // Cross-linked data computed when inspecting a record in Detail Modal
  const detailCrossLinks = useMemo(() => {
    if (!detailTarget) return null;
    const rec = detailTarget.record;
    const projectId = rec.projectId;
    const projectCode = rec.projectCode;
    const projectName = projectNameById.get(projectId) || projectCode;
    const poNumber = rec.poNumber;
    const itemCode = rec.itemCode;

    const relatedPoLines = purchaseOrders.filter(
      (p) => p.projectId === projectId && (poNumber ? p.poNumber === poNumber : p.itemCode === itemCode)
    );
    const relatedReceipts = stockReceipts.filter(
      (r) =>
        r.projectId === projectId &&
        (detailTarget.kind === 'receipt'
          ? r.dnNumber === detailTarget.record.dnNumber
          : poNumber
          ? r.poNumber === poNumber
          : r.itemCode === itemCode)
    );
    const relatedIssues = stockIssues.filter(
      (i) =>
        i.projectId === projectId &&
        (detailTarget.kind === 'issue'
          ? i.sirNo === detailTarget.record.sirNo
          : i.itemCode === itemCode && (!poNumber || i.poNumber === poNumber))
    );
    const relatedInventory = enrichedInventory.filter(
      (b) => b.projectId === projectId && b.itemCode === itemCode && (!poNumber || b.poNumber === poNumber)
    );
    const relatedDocs = documents.filter(
      (d) =>
        d.projectId === projectId &&
        ((poNumber && (d.poNumber || '').toUpperCase() === poNumber.toUpperCase()) ||
          (detailTarget.kind === 'receipt' &&
            (d.dnNumber || '').toUpperCase() === detailTarget.record.dnNumber.toUpperCase()) ||
          (detailTarget.kind === 'issue' &&
            (d.sirNumber || '').toUpperCase() === detailTarget.record.sirNo.toUpperCase()))
    );

    return {
      projectName,
      relatedPoLines,
      relatedReceipts,
      relatedIssues,
      relatedInventory,
      relatedDocs,
    };
  }, [detailTarget, purchaseOrders, stockReceipts, stockIssues, enrichedInventory, documents, projectNameById]);

  const cur = effectiveSettings.currencySymbol;
  const maxVisiblePerSection = activeTab === 'all' ? 10 : 100;
  const activeScopeLabel =
    selectedProjectId === 'ALL'
      ? 'All Authorized Projects'
      : (() => {
          const proj = accessibleProjects.find((p) => p.id === selectedProjectId);
          return proj ? `${proj.projectCode} — ${proj.projectName}` : selectedProjectId;
        })();

  return (
    <div className="space-y-5">
      {/* Search Bar Card */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900">Advanced Global ERP Search</h2>
              <span className="px-2 py-0.5 text-[11px] font-mono font-semibold bg-teal-50 text-teal-800 border border-teal-200 rounded">
                Scope: {activeScopeLabel}
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Search across Serial No., Item Code, Description, Project Code/Name, PO No., Supplier, DN No., SIR-NO, Manufacturer, Department, MSR No., and Dates.
            </p>
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-600">
            {totalHits} matching record{totalHits === 1 ? '' : 's'}
          </div>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder={`Enter PO No., DN Number, SIR-NO, Item Code, Item Description, Supplier, Project Code, Manufacturer, MSR.NO, or ${dateFormat} date...`}
            className="w-full pl-10 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          {queryText && (
            <button
              type="button"
              onClick={() => setQueryText('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              aria-label="Clear search"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          {[
            { key: 'all' as SearchTab, label: `All Results (${totalHits})` },
            { key: 'po' as SearchTab, label: `Purchase Orders (${matchedPOs.length})` },
            { key: 'receipts' as SearchTab, label: `Receipts / DN (${matchedReceipts.length})` },
            { key: 'issues' as SearchTab, label: `Stock Issues / SIR (${matchedIssues.length})` },
            { key: 'inventory' as SearchTab, label: `Inventory (${matchedInventory.length})` },
            { key: 'documents' as SearchTab, label: `Documents (${matchedDocuments.length})` },
          ].map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setActiveTab(tab.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
                activeTab === tab.key
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {totalHits === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center space-y-2">
          <Search className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="text-sm font-medium text-slate-700">No ERP records match &ldquo;{queryText}&rdquo;</p>
          <p className="text-xs text-slate-500">Try searching by partial PO number, supplier name, item code, DN number, or switch project scope in the top header.</p>
        </div>
      ) : (
        <div className="space-y-5">
          {/* 1. Purchase Orders */}
          {(activeTab === 'all' || activeTab === 'po') && matchedPOs.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="w-4 h-4 text-teal-700" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    Purchase Orders ({matchedPOs.length})
                  </h3>
                </div>
                {activeTab === 'all' && matchedPOs.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('po')}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Show all {matchedPOs.length}
                  </button>
                )}
              </div>
              <div className="erp-table-scroll erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 whitespace-nowrap">S.No</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Project</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Code</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Description</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">PO No.</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">PO Date</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Supplier</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">PO Qty</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Received</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Grand Total</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Status</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {matchedPOs.slice(0, maxVisiblePerSection).map((po, idx) => {
                      const poDocs = findDocsForPo(po.projectId, po.poNumber);
                      return (
                        <tr key={po.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono">{getSequentialSerialNumber(idx)}</td>
                          <td className="px-3 py-2 font-mono font-semibold">{po.projectCode}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-teal-800">{po.itemCode}</td>
                          <td className="px-3 py-2 max-w-[220px] truncate">{cleanItemDescription(po.itemDescription)}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">{po.poNumber}</td>
                          <td className="px-3 py-2 font-mono">{formatDateDMY(po.poDate)}</td>
                          <td className="px-3 py-2 max-w-[160px] truncate">{po.supplierName}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-right">{formatQty(po.poOrderQty)}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-right text-teal-700">{formatQty(po.totalReceivedQty)}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-right font-semibold">{formatCurrency(po.grandTotalAmount, cur)}</td>
                          <td className="px-3 py-2 font-medium">{po.poStatus}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetailTarget({ kind: 'po', record: po })}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                Details
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openDocumentModal(`PO Documents (PO / DN / MTC / VAT) — ${po.poNumber}`, poDocs, {
                                    category: 'PURCHASE_ORDER',
                                    allowedUploadCategories: [
                                      'PURCHASE_ORDER',
                                      'DELIVERY_NOTE',
                                      'MTC',
                                      'SUPPLIER_VAT_INVOICE',
                                    ],
                                    projectId: po.projectId,
                                    projectCode: po.projectCode,
                                    itemCode: po.itemCode,
                                    itemDescription: cleanItemDescription(po.itemDescription),
                                    poNumber: po.poNumber,
                                    dnNumber: po.lastDnNumber || '',
                                    supplierName: po.supplierName,
                                    recordId: po.id,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                                  poDocs.length > 0
                                    ? 'text-teal-800 bg-teal-50 border-teal-200 hover:bg-teal-100'
                                    : 'text-slate-600 bg-white border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                <Paperclip className="w-3 h-3" />
                                {poDocs.length > 0 ? `Docs (${poDocs.length})` : 'Attach'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 2. Material Receipts (DN) */}
          {(activeTab === 'all' || activeTab === 'receipts') && matchedReceipts.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PackagePlus className="w-4 h-4 text-teal-700" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    Material Receipts / Delivery Notes ({matchedReceipts.length})
                  </h3>
                </div>
                {activeTab === 'all' && matchedReceipts.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('receipts')}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Show all {matchedReceipts.length}
                  </button>
                )}
              </div>
              <div className="erp-table-scroll erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 whitespace-nowrap">S.No</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Project</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Code</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Description</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">DN Number</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Received Date</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">PO No.</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Supplier</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Stock IN Qty</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {matchedReceipts.slice(0, maxVisiblePerSection).map((rec, idx) => {
                      const dnDocs = findDocsForDn(rec.projectId, rec.dnNumber);
                      return (
                        <tr key={rec.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono">{getSequentialSerialNumber(idx)}</td>
                          <td className="px-3 py-2 font-mono font-semibold">{rec.projectCode}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-teal-800">{rec.itemCode}</td>
                          <td className="px-3 py-2 max-w-[220px] truncate">{cleanItemDescription(rec.itemDescription)}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">{rec.dnNumber}</td>
                          <td className="px-3 py-2 font-mono">{formatDateDMY(rec.receivedDate)}</td>
                          <td className="px-3 py-2 font-mono">{rec.poNumber}</td>
                          <td className="px-3 py-2 max-w-[160px] truncate">{rec.supplierName}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-right font-semibold text-emerald-700">
                            +{formatQty(rec.stockInQty)} {rec.uom}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetailTarget({ kind: 'receipt', record: rec })}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                Details
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  const matched = getConsolidatedGrnsForReceipt(stockReceipts, rec);
                                  if (matched.length > 0) {
                                    setConsolidatedGrnTarget({
                                      poNumber: rec.poNumber || matched[0].poNumber,
                                      dnNumber: rec.dnNumber || matched[0].dnNumber || matched[0].txRef,
                                      receivedDate: rec.receivedDate || matched[0].receivedDate,
                                      projectCode: rec.projectCode,
                                      receipts: matched,
                                    });
                                  }
                                }}
                                title={`Print consolidated GRN for PO ${rec.poNumber}, DN ${rec.dnNumber}, Date ${formatDateDMY(rec.receivedDate)}`}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                              >
                                <Layers className="w-3 h-3" />
                                Print All GRNs
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openDocumentModal(`Delivery Documents (DN / MTC / VAT) — ${rec.dnNumber}`, dnDocs, {
                                    category: 'DELIVERY_NOTE',
                                    allowedUploadCategories: ['DELIVERY_NOTE', 'MTC', 'SUPPLIER_VAT_INVOICE'],
                                    projectId: rec.projectId,
                                    projectCode: rec.projectCode,
                                    itemCode: rec.itemCode,
                                    itemDescription: cleanItemDescription(rec.itemDescription),
                                    poNumber: rec.poNumber,
                                    dnNumber: rec.dnNumber,
                                    supplierName: rec.supplierName,
                                    recordId: rec.id,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                                  dnDocs.length > 0
                                    ? 'text-teal-800 bg-teal-50 border-teal-200 hover:bg-teal-100'
                                    : 'text-slate-600 bg-white border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                <Paperclip className="w-3 h-3" />
                                {dnDocs.length > 0 ? `DN (${dnDocs.length})` : 'Attach'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. Stock Issues (SIR) */}
          {(activeTab === 'all' || activeTab === 'issues') && matchedIssues.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <PackageMinus className="w-4 h-4 text-amber-700" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    Stock Issues / SIR ({matchedIssues.length})
                  </h3>
                </div>
                {activeTab === 'all' && matchedIssues.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('issues')}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Show all {matchedIssues.length}
                  </button>
                )}
              </div>
              <div className="erp-table-scroll erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 whitespace-nowrap">S.No</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Project</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Code</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Description</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">SIR-NO</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Issue Date</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">PO No.</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Location</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Stock OUT Qty</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {matchedIssues.slice(0, maxVisiblePerSection).map((iss, idx) => {
                      const sirDocs = findDocsForSir(iss.projectId, iss.sirNo);
                      return (
                        <tr key={iss.id} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono">{getSequentialSerialNumber(idx)}</td>
                          <td className="px-3 py-2 font-mono font-semibold">{iss.projectCode}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-teal-800">{iss.itemCode}</td>
                          <td className="px-3 py-2 max-w-[200px] truncate">{cleanItemDescription(iss.itemDescription)}</td>
                          <td className="px-3 py-2 font-mono font-semibold text-slate-900">{iss.sirNo}</td>
                          <td className="px-3 py-2 font-mono">{formatDateDMY(iss.issueDate)}</td>
                          <td className="px-3 py-2 font-mono">{iss.poNumber}</td>
                          <td className="px-3 py-2 max-w-[140px] truncate">{iss.issuedToLocation}</td>
                          <td className="px-3 py-2 font-mono tabular-nums text-right font-semibold text-amber-800">
                            -{formatQty(iss.stockOutQty)} {iss.uom}
                          </td>
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetailTarget({ kind: 'issue', record: iss })}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                Details
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  openDocumentModal(`SIR Attachment — ${iss.sirNo}`, sirDocs, {
                                    category: 'STOCK_ISSUE',
                                    projectId: iss.projectId,
                                    projectCode: iss.projectCode,
                                    itemCode: iss.itemCode,
                                    itemDescription: cleanItemDescription(iss.itemDescription),
                                    poNumber: iss.poNumber,
                                    sirNumber: iss.sirNo,
                                    supplierName: iss.supplierName,
                                    recordId: iss.id,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                                  sirDocs.length > 0
                                    ? 'text-teal-800 bg-teal-50 border-teal-200 hover:bg-teal-100'
                                    : 'text-slate-600 bg-white border-slate-300 hover:bg-slate-100'
                                }`}
                              >
                                <Paperclip className="w-3 h-3" />
                                {sirDocs.length > 0 ? `SIR (${sirDocs.length})` : 'Attach'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. Inventory Balances */}
          {(activeTab === 'all' || activeTab === 'inventory') && matchedInventory.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-slate-800" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    Inventory Stock Batches ({matchedInventory.length})
                  </h3>
                </div>
                {activeTab === 'all' && matchedInventory.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('inventory')}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Show all {matchedInventory.length}
                  </button>
                )}
              </div>
              <div className="erp-table-scroll erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 whitespace-nowrap">S.No</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Project</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Code</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Item Description</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">PO No.</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Supplier</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Stock IN</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Stock OUT</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Balance</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Value</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Status</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {matchedInventory.slice(0, maxVisiblePerSection).map((inv, idx) => (
                      <tr key={inv.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-3 py-2 font-mono font-semibold">{inv.projectCode}</td>
                        <td className="px-3 py-2 font-mono">{inv.itemCode}</td>
                        <td className="px-3 py-2 max-w-[220px] truncate">{cleanItemDescription(inv.itemDescription)}</td>
                        <td className="px-3 py-2 font-mono">{inv.poNumber}</td>
                        <td className="px-3 py-2 max-w-[150px] truncate">{inv.supplierName}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-right">{formatQty(inv.stockInTotalQty)}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-right">{formatQty(inv.netStockOutQty)}</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-right font-bold text-slate-900">
                          {formatQty(inv.balanceQty)} {inv.uom}
                        </td>
                        <td className="px-3 py-2 font-mono tabular-nums text-right">{formatCurrency(inv.inventoryValue, cur)}</td>
                        <td className="px-3 py-2 font-medium">{inv.reorderStatus}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setDetailTarget({ kind: 'inventory', record: inv })}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            Details
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 5. Uploaded Documents */}
          {(activeTab === 'all' || activeTab === 'documents') && matchedDocuments.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-teal-700" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    Cloud Storage Documents ({matchedDocuments.length})
                  </h3>
                </div>
                {activeTab === 'all' && matchedDocuments.length > 10 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('documents')}
                    className="text-xs font-medium text-teal-700 hover:underline cursor-pointer"
                  >
                    Show all {matchedDocuments.length}
                  </button>
                )}
              </div>
              <div className="erp-table-scroll erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 whitespace-nowrap">S.No</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Project</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Category</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Reference</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">File Name</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Supplier</th>
                      <th className="px-3 py-2.5 whitespace-nowrap">Version</th>
                      <th className="px-3 py-2.5 whitespace-nowrap text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {matchedDocuments.slice(0, maxVisiblePerSection).map((docItem, idx) => (
                      <tr key={docItem.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-3 py-2 font-mono font-semibold">{docItem.projectCode}</td>
                        <td className="px-3 py-2 font-medium">{formatSearchDocCategory(docItem.category)}</td>
                        <td className="px-3 py-2 font-mono text-teal-800">
                          {docItem.poNumber || docItem.dnNumber || docItem.sirNumber || '—'}
                        </td>
                        <td className="px-3 py-2 font-medium text-slate-900 max-w-[240px] truncate">{docItem.originalFileName}</td>
                        <td className="px-3 py-2 max-w-[160px] truncate">{docItem.supplierName || '—'}</td>
                        <td className="px-3 py-2 font-mono">v{docItem.version}{docItem.isCurrent ? ' (Current)' : ''}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openDocumentModal(docItem.originalFileName, [docItem])}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                            >
                              <Eye className="w-3 h-3" />
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => downloadErpDocumentFile(docItem)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Download className="w-3 h-3" />
                              Download
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Cross-Linked Record Details Modal */}
      <Modal
        open={Boolean(detailTarget && detailCrossLinks)}
        onClose={() => setDetailTarget(null)}
        title={
          detailTarget
            ? detailTarget.kind === 'po'
              ? `Purchase Order Details — ${detailTarget.record.poNumber}`
              : detailTarget.kind === 'receipt'
              ? `Delivery Note Receipt Details — ${detailTarget.record.dnNumber}`
              : detailTarget.kind === 'issue'
              ? `Stock Issue Details — ${detailTarget.record.sirNo}`
              : `Inventory Batch Details — ${detailTarget.record.itemCode}`
            : ''
        }
        subtitle={
          detailTarget && detailCrossLinks
            ? `${detailTarget.record.projectCode} (${detailCrossLinks.projectName}) · PO ${detailTarget.record.poNumber}`
            : ''
        }
        maxWidthClass="max-w-4xl"
      >
        {detailTarget && detailCrossLinks && (
          <div className="space-y-5 text-xs">
            {/* Primary Summary Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl">
              <div>
                <span className="text-slate-500 block">Project</span>
                <span className="font-semibold text-slate-900">
                  {detailTarget.record.projectCode} — {detailCrossLinks.projectName}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">PO Number</span>
                <span className="font-mono font-semibold text-teal-800">{detailTarget.record.poNumber}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Supplier</span>
                <span className="font-semibold text-slate-900">{detailTarget.record.supplierName}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Item Code / Desc</span>
                <span className="font-semibold text-slate-900">
                  {detailTarget.record.itemCode} — {cleanItemDescription(detailTarget.record.itemDescription)}
                </span>
              </div>
            </div>

            {/* Quick Navigation Actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const itemCode = detailTarget.record.itemCode;
                  setDetailTarget(null);
                  onNavigate('inventoryList', { searchQuery: itemCode });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <Boxes className="w-3.5 h-3.5 text-teal-700" />
                View Related Inventory
                <ArrowRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  const poNum = detailTarget.record.poNumber;
                  const kind = detailTarget.kind;
                  setDetailTarget(null);
                  onNavigate(kind === 'issue' ? 'stockOut' : 'stockUpdate', { searchQuery: poNum });
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                <History className="w-3.5 h-3.5 text-teal-700" />
                Open {detailTarget.kind === 'issue' ? 'Stock Out' : 'Stock Update'} Module
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {/* Attached Documents */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  Linked Documents ({detailCrossLinks.relatedDocs.length})
                </span>
              </div>
              {detailCrossLinks.relatedDocs.length === 0 ? (
                <p className="p-4 text-slate-500">No PO, DN, MTC, Supplier VAT Invoice, or SIR documents attached to this reference yet.</p>
              ) : (
                <div className="divide-y divide-slate-200">
                  {detailCrossLinks.relatedDocs.map((docItem) => (
                    <div key={docItem.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-slate-900 truncate">{docItem.originalFileName}</p>
                        <p className="text-[11px] text-slate-500">
                          {formatSearchDocCategory(docItem.category)} · v{docItem.version} · {docItem.poNumber || docItem.dnNumber || docItem.sirNumber}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => openDocumentModal(docItem.originalFileName, [docItem])}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                        >
                          <Eye className="w-3 h-3" />
                          View Attachment
                        </button>
                        <button
                          type="button"
                          onClick={() => downloadErpDocumentFile(docItem)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
                        >
                          <Download className="w-3 h-3" />
                          Download Original
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Linked Inventory Summary */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                Related Live Inventory Balances ({detailCrossLinks.relatedInventory.length})
              </div>
              {detailCrossLinks.relatedInventory.length === 0 ? (
                <p className="p-4 text-slate-500">No inventory received yet for this PO / item.</p>
              ) : (
                <div className="erp-table-scroll-compact erp-scroll">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead className="bg-slate-100 text-slate-700 sticky top-0 z-20">
                      <tr>
                        <th className="px-3 py-2">S.No</th>
                        <th className="px-3 py-2">Item Code</th>
                        <th className="px-3 py-2">PO No.</th>
                        <th className="px-3 py-2 text-right">Stock IN</th>
                        <th className="px-3 py-2 text-right">Net OUT</th>
                        <th className="px-3 py-2 text-right">Balance</th>
                        <th className="px-3 py-2 text-right">Value</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {detailCrossLinks.relatedInventory.map((b, bIdx) => (
                        <tr key={b.id}>
                          <td className="px-3 py-2 font-mono text-slate-500">{getSequentialSerialNumber(bIdx)}</td>
                          <td className="px-3 py-2 font-mono">{b.itemCode}</td>
                          <td className="px-3 py-2 font-mono">{b.poNumber}</td>
                          <td className="px-3 py-2 font-mono text-right">{formatQty(b.stockInTotalQty)}</td>
                          <td className="px-3 py-2 font-mono text-right">{formatQty(b.netStockOutQty)}</td>
                          <td className="px-3 py-2 font-mono text-right font-semibold">{formatQty(b.balanceQty)} {b.uom}</td>
                          <td className="px-3 py-2 font-mono text-right">{formatCurrency(b.inventoryValue, cur)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Linked Receipts & Issues History */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                  Material Receipts ({detailCrossLinks.relatedReceipts.length})
                </div>
                {detailCrossLinks.relatedReceipts.length === 0 ? (
                  <p className="p-4 text-slate-500">No receipts recorded.</p>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-52 overflow-y-auto">
                    {detailCrossLinks.relatedReceipts.map((r) => (
                      <div key={r.id} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <p className="font-mono font-semibold text-teal-800">{r.dnNumber}</p>
                          <p className="text-[11px] text-slate-500">{formatDateDMY(r.receivedDate)} · {r.itemCode}</p>
                        </div>
                        <span className="font-mono font-semibold text-emerald-700">+{formatQty(r.stockInQty)} {r.uom}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 font-semibold text-slate-900">
                  Stock Issues ({detailCrossLinks.relatedIssues.length})
                </div>
                {detailCrossLinks.relatedIssues.length === 0 ? (
                  <p className="p-4 text-slate-500">No stock issues recorded.</p>
                ) : (
                  <div className="divide-y divide-slate-200 max-h-52 overflow-y-auto">
                    {detailCrossLinks.relatedIssues.map((i) => (
                      <div key={i.id} className="px-3 py-2 flex items-center justify-between">
                        <div>
                          <p className="font-mono font-semibold text-slate-900">{i.sirNo}</p>
                          <p className="text-[11px] text-slate-500">{formatDateDMY(i.issueDate)} · {i.issuedToLocation}</p>
                        </div>
                        <span className="font-mono font-semibold text-amber-800">-{formatQty(i.stockOutQty)} {i.uom}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Document Preview & Versioning Modal */}
      <DocumentPreviewModal
        open={docModalState.open}
        onClose={() => setDocModalState((s) => ({ ...s, open: false }))}
        title={docModalState.title}
        documents={docModalState.docs}
        uploadContext={docModalState.uploadContext}
      />

      {/* Consolidated Print All GRNs by PO + DN + Date */}
      <ConsolidatedGrnPrintModal
        open={Boolean(consolidatedGrnTarget)}
        onClose={() => setConsolidatedGrnTarget(null)}
        poNumber={consolidatedGrnTarget?.poNumber || ''}
        dnNumber={consolidatedGrnTarget?.dnNumber || ''}
        receivedDate={consolidatedGrnTarget?.receivedDate || ''}
        projectCode={consolidatedGrnTarget?.projectCode || ''}
        receipts={consolidatedGrnTarget?.receipts || []}
        settings={effectiveSettings}
      />
    </div>
  );
};
