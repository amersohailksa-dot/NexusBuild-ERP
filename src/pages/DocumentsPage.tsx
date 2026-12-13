import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderOpen,
  Upload,
  Search,
  Eye,
  Download,
  Trash2,
  FileText,
  CheckCircle2,
  Clock,
  Printer,
  Pencil,
  RefreshCw,
  ClipboardList,
  Truck,
  Package,
  HardDrive,
  Sparkles,
  AlertTriangle,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { DocumentCategory, ErpDocument, ModuleKey, NavFilterState, POStatus } from '../types/erp';
import {
  BulkOptimizationPreview,
  DocumentUploadProgressInfo,
  deleteErpDocument,
  optimizeExistingErpDocument,
  previewExistingDocumentOptimization,
  updateErpDocumentMetadata,
  uploadErpDocument,
} from '../services/erpService';
import {
  DocumentPreviewModal,
  downloadErpDocumentFile,
  formatDocDate,
  formatFileSize,
  getDocumentFormatLabel,
  printErpDocumentFile,
} from '../components/ui/DocumentPreviewModal';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Pagination } from '../components/ui/Pagination';
import { DateInputDMY } from '../components/ui/DateInputDMY';
import { useToast } from '../components/ui/Toast';
import { useDateFormat } from '../context/DateFormatContext';
import { cleanItemDescription, formatDateTimeDMY, parseDateInputToISO } from '../utils/formatters';
import { computeDocumentStorageSummary } from '../utils/documentStats';
import { clampPageNumber, getSequentialSerialNumber } from '../utils/sequentialNumbering';

interface DocumentsPageProps {
  initialFilter?: NavFilterState;
  filterKey?: number;
  onNavigate?: (module: ModuleKey, filter?: NavFilterState) => void;
}

function formatCategoryLabel(cat: DocumentCategory): string {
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

function getCategoryBadgeClasses(cat: DocumentCategory): string {
  switch (cat) {
    case 'PURCHASE_ORDER':
    case 'PO_DOCUMENT':
      return 'bg-teal-50 text-teal-800 border-teal-200';
    case 'DELIVERY_NOTE':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'STOCK_ISSUE':
      return 'bg-indigo-50 text-indigo-800 border-indigo-200';
    case 'MTC':
      return 'bg-sky-50 text-sky-800 border-sky-200';
    case 'SUPPLIER_VAT_INVOICE':
      return 'bg-purple-50 text-purple-800 border-purple-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function getDocIsoDate(docItem: ErpDocument): string {
  if (!docItem.uploadedAt) return '';
  try {
    return parseDateInputToISO(docItem.uploadedAt);
  } catch {
    return '';
  }
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (value === '' || value === null || value === undefined) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

interface QueuedUploadItem {
  id: string;
  file: File;
  status: 'pending' | 'processing' | 'done' | 'error';
  percent: number;
  message: string;
  originalSize: number;
  optimizedSize?: number;
  spaceSavedBytes?: number;
  compressionPercent?: number;
  compressionMethod?: string;
  error?: string;
}

export const DocumentsPage: React.FC<DocumentsPageProps> = ({
  initialFilter,
  filterKey,
  onNavigate,
}) => {
  const { actorInfo, isOperator, isAdmin, canAccessProject, canDeleteInModule } = useAuth();
  const {
    accessibleProjects,
    activeAccessibleProjects,
    selectedProjectId,
    canViewAllProjects,
    documents,
    scopedAuditLogs,
    purchaseOrders,
    stockReceipts,
    stockIssues,
  } = useErpData();
  const { showToast } = useToast();
  const { dateFormat } = useDateFormat();

  const [activeView, setActiveView] = useState<'register' | 'monitoring' | 'bulkOptimize'>('register');

  const [searchQuery, setSearchQuery] = useState(initialFilter?.searchQuery || '');
  const [poRefFilter, setPoRefFilter] = useState('');
  const [dnRefFilter, setDnRefFilter] = useState('');
  const [sirRefFilter, setSirRefFilter] = useState('');
  const [itemRefFilter, setItemRefFilter] = useState('');

  const debouncedSearchQuery = useDebouncedValue(searchQuery, 150);
  const debouncedPoRef = useDebouncedValue(poRefFilter, 150);
  const debouncedDnRef = useDebouncedValue(dnRefFilter, 150);
  const debouncedSirRef = useDebouncedValue(sirRefFilter, 150);
  const debouncedItemRef = useDebouncedValue(itemRefFilter, 150);

  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DocumentCategory>('ALL');
  const [projectFilter, setProjectFilter] = useState(
    selectedProjectId !== 'ALL' ? selectedProjectId : 'ALL'
  );
  const [supplierFilter, setSupplierFilter] = useState('ALL');
  const [poStatusFilter, setPoStatusFilter] = useState<'ALL' | POStatus>('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [onlyCurrent, setOnlyCurrent] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Browser local quota inspection (best-effort API)
  const [browserQuota, setBrowserQuota] = useState<{ usage: number; quota: number } | null>(null);
  useEffect(() => {
    if (activeView === 'monitoring' && typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((est) => {
          if (typeof est.usage === 'number' && typeof est.quota === 'number') {
            setBrowserQuota({ usage: est.usage, quota: est.quota });
          }
        })
        .catch(() => {});
    }
  }, [activeView]);

  useEffect(() => {
    if (initialFilter?.searchQuery !== undefined) {
      setSearchQuery(initialFilter.searchQuery);
      setPoRefFilter('');
      setDnRefFilter('');
      setSirRefFilter('');
      setItemRefFilter('');
      setActiveView('register');
      setPage(1);
    }
    if (initialFilter?.docCategory !== undefined) {
      setCategoryFilter(initialFilter.docCategory);
      setActiveView('register');
      setPage(1);
    }
  }, [filterKey, initialFilter]);

  useEffect(() => {
    if (selectedProjectId !== 'ALL') {
      setProjectFilter(selectedProjectId);
    } else if (!canViewAllProjects) {
      setProjectFilter(accessibleProjects[0]?.id || '');
    } else {
      setProjectFilter('ALL');
    }
    setPage(1);
    setUploadOpen(false);
    setEditTarget(null);
    setDeleteTarget(null);
    setPreviewState((s) => (s.open ? { open: false, title: '', docs: [] } : s));
    setFormState((prev) => ({
      ...prev,
      projectId: selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '',
    }));
  }, [selectedProjectId, canViewAllProjects, accessibleProjects]);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadQueue, setUploadQueue] = useState<QueuedUploadItem[]>([]);
  const fileRef = useRef<HTMLInputElement>(null);
  const quickReplaceInputRef = useRef<HTMLInputElement>(null);
  const [quickReplaceTarget, setQuickReplaceTarget] = useState<ErpDocument | null>(null);

  // Admin Bulk Optimization state
  const [bulkPreviews, setBulkPreviews] = useState<Record<string, BulkOptimizationPreview>>({});
  const [bulkPreviewErrors, setBulkPreviewErrors] = useState<Record<string, string>>({});
  const [bulkScanningIds, setBulkScanningIds] = useState<Set<string>>(new Set());
  const [bulkSelectedIds, setBulkSelectedIds] = useState<Set<string>>(new Set());
  const [bulkApplying, setBulkApplying] = useState(false);
  const [bulkApplyProgress, setBulkApplyProgress] = useState({ done: 0, total: 0 });

  const [formState, setFormState] = useState({
    projectId: '',
    category: 'PURCHASE_ORDER' as DocumentCategory,
    poNumber: '',
    dnNumber: '',
    sirNumber: '',
    itemCode: '',
    itemDescription: '',
    supplierName: '',
    notes: '',
  });
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);

  const [editTarget, setEditTarget] = useState<ErpDocument | null>(null);
  const [editForm, setEditForm] = useState({
    category: 'PURCHASE_ORDER' as DocumentCategory,
    poNumber: '',
    dnNumber: '',
    sirNumber: '',
    itemCode: '',
    itemDescription: '',
    supplierName: '',
    notes: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<ErpDocument | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [previewState, setPreviewState] = useState<{
    open: boolean;
    title: string;
    docs: ErpDocument[];
    uploadContext?: {
      category: DocumentCategory;
      projectId: string;
      projectCode: string;
      projectName?: string;
      poNumber?: string;
      dnNumber?: string;
      sirNumber?: string;
      itemCode?: string;
      itemDescription?: string;
      supplierName?: string;
      recordId?: string;
    };
  }>({ open: false, title: '', docs: [] });

  const projectMap = useMemo(
    () => new Map(accessibleProjects.map((p) => [p.id, p])),
    [accessibleProjects]
  );

  // Enrich docs with Project Name, Item Code, Item Description, PO Status, and cross-linked PO/DN info
  const enrichedDocs = useMemo(() => {
    const poByNum = new Map<
      string,
      { itemCode: string; itemDescription: string; supplierName: string; poStatus: POStatus }
    >();
    for (const po of purchaseOrders) {
      const k = `${po.projectId}__${po.poNumber.toUpperCase()}`;
      if (!poByNum.has(k)) {
        poByNum.set(k, {
          itemCode: po.itemCode,
          itemDescription: po.itemDescription,
          supplierName: po.supplierName,
          poStatus: po.poStatus,
        });
      }
    }
    const recByDn = new Map<string, { poNumber: string; itemCode: string; itemDescription: string; supplierName: string }>();
    for (const rec of stockReceipts) {
      const k = `${rec.projectId}__${rec.dnNumber.toUpperCase()}`;
      if (!recByDn.has(k)) {
        recByDn.set(k, {
          poNumber: rec.poNumber,
          itemCode: rec.itemCode,
          itemDescription: rec.itemDescription,
          supplierName: rec.supplierName,
        });
      }
    }
    const issBySir = new Map<string, { poNumber: string; itemCode: string; itemDescription: string; supplierName: string }>();
    for (const iss of stockIssues) {
      const k = `${iss.projectId}__${iss.sirNo.toUpperCase()}`;
      if (!issBySir.has(k)) {
        issBySir.set(k, {
          poNumber: iss.poNumber,
          itemCode: iss.itemCode,
          itemDescription: iss.itemDescription,
          supplierName: iss.supplierName,
        });
      }
    }

    return documents
      .filter((d) => {
        if (!canAccessProject(d.projectId)) return false;
        if (selectedProjectId !== 'ALL' && d.projectId !== selectedProjectId) return false;
        return true;
      })
      .map((d) => {
        const proj = projectMap.get(d.projectId);
        const recMatch = d.dnNumber ? recByDn.get(`${d.projectId}__${d.dnNumber.toUpperCase()}`) : undefined;
        const resolvedPo = d.poNumber || recMatch?.poNumber || '';
        const sirMatch = d.sirNumber ? issBySir.get(`${d.projectId}__${d.sirNumber.toUpperCase()}`) : undefined;
        const poLookupKey = resolvedPo || sirMatch?.poNumber || '';
        const poMatch = poLookupKey ? poByNum.get(`${d.projectId}__${poLookupKey.toUpperCase()}`) : undefined;

        const finalPo = resolvedPo || sirMatch?.poNumber || '';
        const resolvedItemCode =
          d.itemCode || recMatch?.itemCode || poMatch?.itemCode || sirMatch?.itemCode || '';
        const resolvedItemDesc = cleanItemDescription(
          d.itemDescription ||
            recMatch?.itemDescription ||
            poMatch?.itemDescription ||
            sirMatch?.itemDescription ||
            ''
        );
        const resolvedSupplier =
          d.supplierName || recMatch?.supplierName || poMatch?.supplierName || sirMatch?.supplierName || '';
        const resolvedProjectName = d.projectName || proj?.projectName || d.projectCode;
        const poUpper = finalPo.toUpperCase();
        const dnUpper = (d.dnNumber || '').toUpperCase();
        const sirUpper = (d.sirNumber || '').toUpperCase();
        const searchBlobLower = [
          d.documentId || d.id,
          d.originalFileName,
          d.storedFileName || '',
          d.projectCode,
          resolvedProjectName,
          d.category,
          formatCategoryLabel(d.category),
          finalPo,
          d.dnNumber || '',
          d.sirNumber || '',
          resolvedItemCode,
          resolvedItemDesc,
          resolvedSupplier,
          d.notes || '',
        ]
          .join(' ')
          .toLowerCase();

        return {
          ...d,
          projectName: resolvedProjectName,
          resolvedPo: finalPo,
          resolvedPoUpper: poUpper,
          resolvedDnUpper: dnUpper,
          resolvedSirUpper: sirUpper,
          resolvedPoStatus: poMatch?.poStatus || null,
          resolvedItemCode,
          resolvedItemDesc,
          resolvedSupplier,
          searchBlobLower,
          itemTextLower: `${resolvedItemCode} ${resolvedItemDesc}`.toLowerCase(),
        };
      });
  }, [documents, purchaseOrders, stockReceipts, stockIssues, selectedProjectId, projectMap, canAccessProject]);

  const storageSummary = useMemo(() => {
    const projectNameById = new Map(accessibleProjects.map((p) => [p.id, p.projectName]));
    return computeDocumentStorageSummary(enrichedDocs, scopedAuditLogs, projectFilter, projectNameById);
  }, [enrichedDocs, scopedAuditLogs, projectFilter, accessibleProjects]);

  const unoptimizedExistingDocs = useMemo(
    () =>
      enrichedDocs.filter(
        (d) =>
          d.isCurrent &&
          !d.isOptimized &&
          (projectFilter === 'ALL' || d.projectId === projectFilter)
      ),
    [enrichedDocs, projectFilter]
  );

  const supplierOptions = useMemo(() => {
    const set = new Set<string>();
    enrichedDocs.forEach((d) => {
      if (d.resolvedSupplier?.trim()) set.add(d.resolvedSupplier.trim());
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [enrichedDocs]);

  // Cross-reference lookup for PO <-> DN <-> SIR + Item smart search
  const crossRefLinks = useMemo(() => {
    const poSetForDn = new Map<string, Set<string>>();
    const dnSetForPo = new Map<string, Set<string>>();
    const poSetForSir = new Map<string, Set<string>>();
    const sirSetForPo = new Map<string, Set<string>>();
    const poItemTextMap = new Map<string, string>();
    const dnItemTextMap = new Map<string, string>();
    const sirItemTextMap = new Map<string, string>();

    const appendText = (map: Map<string, string>, key: string, text: string) => {
      if (!key || !text.trim()) return;
      const prev = map.get(key) || '';
      map.set(key, `${prev} ${text}`.trim());
    };

    const matchesActiveScope = (projectId: string) => {
      if (!canAccessProject(projectId)) return false;
      if (selectedProjectId !== 'ALL' && projectId !== selectedProjectId) return false;
      return true;
    };

    for (const po of purchaseOrders) {
      if (!matchesActiveScope(po.projectId)) continue;
      const poKey = po.poNumber.toUpperCase();
      appendText(poItemTextMap, poKey, `${po.itemCode} ${po.itemDescription} ${po.supplierName}`);
    }

    for (const rec of stockReceipts) {
      if (!matchesActiveScope(rec.projectId)) continue;
      const po = rec.poNumber.toUpperCase();
      const dn = rec.dnNumber.toUpperCase();
      if (po && dn) {
        if (!poSetForDn.has(dn)) poSetForDn.set(dn, new Set());
        poSetForDn.get(dn)!.add(po);
        if (!dnSetForPo.has(po)) dnSetForPo.set(po, new Set());
        dnSetForPo.get(po)!.add(dn);
      }
      if (dn) {
        appendText(dnItemTextMap, dn, `${rec.itemCode} ${rec.itemDescription} ${rec.supplierName}`);
      }
      if (po) {
        appendText(poItemTextMap, po, `${rec.itemCode} ${rec.itemDescription}`);
      }
    }

    for (const iss of stockIssues) {
      if (!matchesActiveScope(iss.projectId)) continue;
      const po = iss.poNumber.toUpperCase();
      const sir = iss.sirNo.toUpperCase();
      if (po && sir) {
        if (!poSetForSir.has(sir)) poSetForSir.set(sir, new Set());
        poSetForSir.get(sir)!.add(po);
        if (!sirSetForPo.has(po)) sirSetForPo.set(po, new Set());
        sirSetForPo.get(po)!.add(sir);
      }
      if (sir) {
        appendText(sirItemTextMap, sir, `${iss.itemCode} ${iss.itemDescription} ${iss.supplierName}`);
      }
      if (po) {
        appendText(poItemTextMap, po, `${iss.itemCode} ${iss.itemDescription}`);
      }
    }

    for (const d of enrichedDocs) {
      const po = (d.resolvedPo || '').toUpperCase();
      const dn = (d.dnNumber || '').toUpperCase();
      const sir = (d.sirNumber || '').toUpperCase();
      if (po && dn) {
        if (!poSetForDn.has(dn)) poSetForDn.set(dn, new Set());
        poSetForDn.get(dn)!.add(po);
        if (!dnSetForPo.has(po)) dnSetForPo.set(po, new Set());
        dnSetForPo.get(po)!.add(dn);
      }
      if (po && sir) {
        if (!poSetForSir.has(sir)) poSetForSir.set(sir, new Set());
        poSetForSir.get(sir)!.add(po);
        if (!sirSetForPo.has(po)) sirSetForPo.set(po, new Set());
        sirSetForPo.get(po)!.add(sir);
      }
    }

    return {
      poSetForDn,
      dnSetForPo,
      poSetForSir,
      sirSetForPo,
      poItemTextMap,
      dnItemTextMap,
      sirItemTextMap,
    };
  }, [purchaseOrders, stockReceipts, stockIssues, enrichedDocs, selectedProjectId, canAccessProject]);

  const summary = useMemo(() => {
    const currentDocs = enrichedDocs.filter((d) => d.isCurrent);
    return {
      totalCurrent: currentDocs.length,
      poDocs: currentDocs.filter((d) => d.category === 'PURCHASE_ORDER' || d.category === 'PO_DOCUMENT').length,
      dnDocs: currentDocs.filter((d) => d.category === 'DELIVERY_NOTE').length,
      mtcDocs: currentDocs.filter((d) => d.category === 'MTC').length,
      vatDocs: currentDocs.filter((d) => d.category === 'SUPPLIER_VAT_INVOICE').length,
      sirDocs: currentDocs.filter((d) => d.category === 'STOCK_ISSUE').length,
      totalVersions: enrichedDocs.length,
    };
  }, [enrichedDocs]);

  const filteredDocs = useMemo(() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    const poQ = debouncedPoRef.trim().toLowerCase();
    const dnQ = debouncedDnRef.trim().toLowerCase();
    const sirQ = debouncedSirRef.trim().toLowerCase();
    const itemQ = debouncedItemRef.trim().toLowerCase();

    const expandLinkedRefs = (seedPos: Set<string>, seedDns: Set<string>, seedSirs: Set<string>) => {
      seedDns.forEach((dn) => {
        crossRefLinks.poSetForDn.get(dn)?.forEach((po) => seedPos.add(po));
      });
      seedSirs.forEach((sir) => {
        crossRefLinks.poSetForSir.get(sir)?.forEach((po) => seedPos.add(po));
      });
      seedPos.forEach((po) => {
        crossRefLinks.dnSetForPo.get(po)?.forEach((dn) => seedDns.add(dn));
        crossRefLinks.sirSetForPo.get(po)?.forEach((sir) => seedSirs.add(sir));
      });
    };

    const buildMatchSets = (term: string, scope: 'all' | 'po' | 'dn' | 'sir' | 'item') => {
      const pos = new Set<string>();
      const dns = new Set<string>();
      const sirs = new Set<string>();
      if (!term) return { pos, dns, sirs };

      for (const d of enrichedDocs) {
        if ((scope === 'all' || scope === 'po') && d.resolvedPoUpper && d.resolvedPoUpper.toLowerCase().includes(term)) {
          pos.add(d.resolvedPoUpper);
        }
        if ((scope === 'all' || scope === 'dn') && d.resolvedDnUpper && d.resolvedDnUpper.toLowerCase().includes(term)) {
          dns.add(d.resolvedDnUpper);
        }
        if ((scope === 'all' || scope === 'sir') && d.resolvedSirUpper && d.resolvedSirUpper.toLowerCase().includes(term)) {
          sirs.add(d.resolvedSirUpper);
        }
        if ((scope === 'all' || scope === 'item') && d.itemTextLower.includes(term)) {
          if (d.resolvedPoUpper) pos.add(d.resolvedPoUpper);
          if (d.resolvedDnUpper) dns.add(d.resolvedDnUpper);
          if (d.resolvedSirUpper) sirs.add(d.resolvedSirUpper);
        }
      }

      if (scope === 'all' || scope === 'po' || scope === 'item') {
        crossRefLinks.poItemTextMap.forEach((txt, poKey) => {
          const matchTarget =
            scope === 'po'
              ? poKey.toLowerCase().includes(term)
              : scope === 'item'
              ? txt.toLowerCase().includes(term)
              : poKey.toLowerCase().includes(term) || txt.toLowerCase().includes(term);
          if (matchTarget) pos.add(poKey);
        });
      }
      if (scope === 'all' || scope === 'dn' || scope === 'item') {
        crossRefLinks.dnItemTextMap.forEach((txt, dnKey) => {
          const matchTarget =
            scope === 'dn'
              ? dnKey.toLowerCase().includes(term)
              : scope === 'item'
              ? txt.toLowerCase().includes(term)
              : dnKey.toLowerCase().includes(term) || txt.toLowerCase().includes(term);
          if (matchTarget) dns.add(dnKey);
        });
      }
      if (scope === 'all' || scope === 'sir' || scope === 'item') {
        crossRefLinks.sirItemTextMap.forEach((txt, sirKey) => {
          const matchTarget =
            scope === 'sir'
              ? sirKey.toLowerCase().includes(term)
              : scope === 'item'
              ? txt.toLowerCase().includes(term)
              : sirKey.toLowerCase().includes(term) || txt.toLowerCase().includes(term);
          if (matchTarget) sirs.add(sirKey);
        });
      }

      expandLinkedRefs(pos, dns, sirs);
      return { pos, dns, sirs };
    };

    const qRefs = q ? buildMatchSets(q, 'all') : null;
    const poRefs = poQ ? buildMatchSets(poQ, 'po') : null;
    const dnRefs = dnQ ? buildMatchSets(dnQ, 'dn') : null;
    const sirRefs = sirQ ? buildMatchSets(sirQ, 'sir') : null;
    const itemRefs = itemQ ? buildMatchSets(itemQ, 'item') : null;

    const matchesRefSets = (
      d: (typeof enrichedDocs)[number],
      sets: { pos: Set<string>; dns: Set<string>; sirs: Set<string> }
    ) =>
      Boolean(
        (d.resolvedPoUpper && sets.pos.has(d.resolvedPoUpper)) ||
          (d.resolvedDnUpper && sets.dns.has(d.resolvedDnUpper)) ||
          (d.resolvedSirUpper && sets.sirs.has(d.resolvedSirUpper))
      );

    return enrichedDocs.filter((d, idx) => {
      if (onlyCurrent && !d.isCurrent) return false;
      if (categoryFilter !== 'ALL') {
        if (categoryFilter === 'PURCHASE_ORDER') {
          if (d.category !== 'PURCHASE_ORDER' && d.category !== 'PO_DOCUMENT') return false;
        } else if (categoryFilter === 'OTHER') {
          if (d.category !== 'OTHER' && d.category !== 'OTHER_DOCUMENT') return false;
        } else if (d.category !== categoryFilter) {
          return false;
        }
      }
      if (projectFilter !== 'ALL' && d.projectId !== projectFilter) return false;
      if (supplierFilter !== 'ALL' && d.resolvedSupplier !== supplierFilter) return false;
      if (poStatusFilter !== 'ALL' && d.resolvedPoStatus !== poStatusFilter) return false;

      if (dateFrom || dateTo) {
        const docDate = getDocIsoDate(d);
        if (dateFrom && docDate && docDate < dateFrom) return false;
        if (dateTo && docDate && docDate > dateTo) return false;
      }

      if (q && qRefs) {
        const serialStr = String(idx + 1);
        const poItemTxt = d.resolvedPoUpper
          ? (crossRefLinks.poItemTextMap.get(d.resolvedPoUpper) || '').toLowerCase()
          : '';
        const directMatch =
          serialStr === q ||
          d.searchBlobLower.includes(q) ||
          poItemTxt.includes(q);
        if (!directMatch && !matchesRefSets(d, qRefs)) return false;
      }

      if (poQ && poRefs) {
        const directPo = d.resolvedPoUpper.toLowerCase().includes(poQ);
        if (!directPo && !matchesRefSets(d, poRefs)) return false;
      }

      if (dnQ && dnRefs) {
        const directDn = d.resolvedDnUpper.toLowerCase().includes(dnQ);
        if (!directDn && !matchesRefSets(d, dnRefs)) return false;
      }

      if (sirQ && sirRefs) {
        const directSir = d.resolvedSirUpper.toLowerCase().includes(sirQ);
        if (!directSir && !matchesRefSets(d, sirRefs)) return false;
      }

      if (itemQ && itemRefs) {
        const poItemTxt = d.resolvedPoUpper
          ? (crossRefLinks.poItemTextMap.get(d.resolvedPoUpper) || '').toLowerCase()
          : '';
        const directItem = d.itemTextLower.includes(itemQ) || poItemTxt.includes(itemQ);
        if (!directItem && !matchesRefSets(d, itemRefs)) return false;
      }

      return true;
    });
  }, [
    enrichedDocs,
    onlyCurrent,
    categoryFilter,
    projectFilter,
    supplierFilter,
    poStatusFilter,
    dateFrom,
    dateTo,
    debouncedSearchQuery,
    debouncedPoRef,
    debouncedDnRef,
    debouncedSirRef,
    debouncedItemRef,
    crossRefLinks,
  ]);

  // Cross-entity quick search summary when search query or reference filter is entered
  const crossEntityMatches = useMemo(() => {
    const q = (searchQuery.trim() || poRefFilter.trim() || dnRefFilter.trim() || sirRefFilter.trim() || itemRefFilter.trim()).toLowerCase();
    if (!q) return null;
    const pos = purchaseOrders.filter(
      (p) =>
        canAccessProject(p.projectId) &&
        (projectFilter === 'ALL' || p.projectId === projectFilter) &&
        (p.poNumber.toLowerCase().includes(q) ||
          p.itemCode.toLowerCase().includes(q) ||
          p.itemDescription.toLowerCase().includes(q) ||
          p.supplierName.toLowerCase().includes(q) ||
          p.projectCode.toLowerCase().includes(q) ||
          (poRefFilter.trim() && p.poNumber.toLowerCase().includes(poRefFilter.trim().toLowerCase())))
    );
    const dns = stockReceipts.filter(
      (r) =>
        canAccessProject(r.projectId) &&
        (projectFilter === 'ALL' || r.projectId === projectFilter) &&
        (r.dnNumber.toLowerCase().includes(q) ||
          r.poNumber.toLowerCase().includes(q) ||
          r.itemCode.toLowerCase().includes(q) ||
          r.itemDescription.toLowerCase().includes(q) ||
          r.supplierName.toLowerCase().includes(q))
    );
    const sirs = stockIssues.filter(
      (s) =>
        canAccessProject(s.projectId) &&
        (projectFilter === 'ALL' || s.projectId === projectFilter) &&
        (s.sirNo.toLowerCase().includes(q) ||
          s.poNumber.toLowerCase().includes(q) ||
          s.itemCode.toLowerCase().includes(q) ||
          s.itemDescription.toLowerCase().includes(q) ||
          s.supplierName.toLowerCase().includes(q))
    );
    return {
      pos: pos.slice(0, 4),
      totalPos: pos.length,
      dns: dns.slice(0, 4),
      totalDns: dns.length,
      sirs: sirs.slice(0, 4),
      totalSirs: sirs.length,
    };
  }, [
    searchQuery,
    poRefFilter,
    dnRefFilter,
    sirRefFilter,
    itemRefFilter,
    purchaseOrders,
    stockReceipts,
    stockIssues,
    canAccessProject,
    projectFilter,
  ]);

  const safePage = useMemo(
    () => clampPageNumber(page, filteredDocs.length, pageSize),
    [page, filteredDocs.length, pageSize]
  );

  const pagedDocs = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return filteredDocs.slice(start, start + pageSize);
  }, [filteredDocs, safePage, pageSize]);

  const getVersionGroup = (docItem: ErpDocument): ErpDocument[] => {
    return enrichedDocs.filter((d) => {
      if (d.projectId !== docItem.projectId || d.category !== docItem.category) return false;
      if ((docItem.category === 'PURCHASE_ORDER' || docItem.category === 'PO_DOCUMENT') && docItem.poNumber) {
        return (d.poNumber || '').toUpperCase() === docItem.poNumber.toUpperCase();
      }
      if (docItem.category === 'DELIVERY_NOTE' && docItem.dnNumber) {
        return (d.dnNumber || '').toUpperCase() === docItem.dnNumber.toUpperCase();
      }
      if (docItem.category === 'STOCK_ISSUE' && docItem.sirNumber) {
        return (d.sirNumber || '').toUpperCase() === docItem.sirNumber.toUpperCase();
      }
      if (docItem.category === 'MTC' || docItem.category === 'SUPPLIER_VAT_INVOICE') {
        if (docItem.poNumber) {
          return (d.poNumber || '').toUpperCase() === docItem.poNumber.toUpperCase();
        }
        if (docItem.dnNumber) {
          return (d.dnNumber || '').toUpperCase() === docItem.dnNumber.toUpperCase();
        }
      }
      if (docItem.recordId) return d.recordId === docItem.recordId;
      return d.id === docItem.id;
    });
  };

  const openUploadDialog = () => {
    const defaultProjId =
      selectedProjectId !== 'ALL'
        ? selectedProjectId
        : activeAccessibleProjects[0]?.id || accessibleProjects[0]?.id || '';
    setFormState({
      projectId: defaultProjId,
      category: 'PURCHASE_ORDER',
      poNumber: '',
      dnNumber: '',
      sirNumber: '',
      itemCode: '',
      itemDescription: '',
      supplierName: '',
      notes: '',
    });
    setSelectedFiles([]);
    setUploadQueue([]);
    setUploadError(null);
    setUploadOpen(true);
  };

  const buildUploadQueueFromFiles = (files: File[]): QueuedUploadItem[] =>
    files.map((file, index) => ({
      id: `${Date.now()}_${index}_${file.name}`,
      file,
      status: 'pending',
      percent: 0,
      message: 'Queued for validation & compression',
      originalSize: file.size,
    }));

  const runQueueUpload = async (queueSnapshot: QueuedUploadItem[]) => {
    if (!actorInfo || queueSnapshot.length === 0) return;
    const proj = accessibleProjects.find((p) => p.id === formState.projectId);
    if (!proj) {
      setUploadError('Select a valid project before uploading.');
      showToast('error', 'Project Required', 'Select a valid project before uploading.');
      return;
    }

    const targets = queueSnapshot.filter((item) => item.status === 'pending' || item.status === 'error');
    if (targets.length === 0) return;

    setUploading(true);
    setUploadProgress(3);
    setUploadError(null);

    const progressMap = new Map<string, number>();
    queueSnapshot.forEach((q) => {
      progressMap.set(q.id, q.status === 'done' ? 100 : 0);
    });

    const recalcOverall = () => {
      const vals = Array.from(progressMap.values());
      const avg = vals.length > 0 ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
      setUploadProgress(avg);
    };

    const updateQueueItem = (id: string, patch: Partial<QueuedUploadItem>) => {
      setUploadQueue((prev) => prev.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    };

    let nextIndex = 0;
    const workerCount = Math.min(2, targets.length);
    const failedMessages: string[] = [];
    let successCount = 0;
    let totalSavedBytesInBatch = 0;

    const worker = async () => {
      while (true) {
        const idx = nextIndex++;
        if (idx >= targets.length) break;
        const job = targets[idx];
        updateQueueItem(job.id, {
          status: 'processing',
          percent: 4,
          message: 'Starting validation & compression...',
          error: undefined,
        });
        try {
          const created = await uploadErpDocument(
            actorInfo,
            {
              file: job.file,
              category: formState.category,
              projectId: proj.id,
              projectCode: proj.projectCode,
              projectName: proj.projectName,
              poNumber: formState.poNumber,
              dnNumber: formState.dnNumber,
              sirNumber: formState.sirNumber,
              itemCode: formState.itemCode,
              itemDescription: formState.itemDescription,
              supplierName: formState.supplierName,
              notes: formState.notes,
              allowReplace: isAdmin,
              attachmentMode: 'additional',
            },
            (pct) => {
              progressMap.set(job.id, pct);
              recalcOverall();
            },
            (info: DocumentUploadProgressInfo) => {
              updateQueueItem(job.id, {
                percent: info.percent,
                message: info.message,
                originalSize: info.originalSize ?? job.file.size,
                optimizedSize: info.optimizedSize,
                spaceSavedBytes: info.spaceSavedBytes,
                compressionPercent: info.compressionPercent,
                compressionMethod: info.compressionMethod,
              });
            }
          );
          progressMap.set(job.id, 100);
          recalcOverall();
          successCount++;
          totalSavedBytesInBatch += created.spaceSavedBytes || 0;
          updateQueueItem(job.id, {
            status: 'done',
            percent: 100,
            message:
              created.compressionPercent && created.compressionPercent > 0
                ? `Stored permanently (-${created.compressionPercent}% saved)`
                : 'Stored permanently (verified)',
            optimizedSize: created.compressedFileSize ?? created.fileSize,
            spaceSavedBytes: created.spaceSavedBytes ?? 0,
            compressionPercent: created.compressionPercent ?? 0,
            compressionMethod: created.compressionMethod,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to upload document.';
          failedMessages.push(`${job.file.name}: ${msg}`);
          progressMap.set(job.id, 0);
          recalcOverall();
          updateQueueItem(job.id, {
            status: 'error',
            percent: 0,
            message: 'Upload failed',
            error: msg,
          });
        }
      }
    };

    try {
      await Promise.all(Array.from({ length: workerCount }, () => worker()));
      if (failedMessages.length === 0) {
        const savedNote =
          totalSavedBytesInBatch > 0 ? ` Saved ${formatFileSize(totalSavedBytesInBatch)} via optimization.` : '';
        showToast(
          'success',
          successCount > 1 ? `${successCount} Documents Uploaded` : 'Document Uploaded',
          `${successCount} file(s) verified and stored permanently.${savedNote}`
        );
        setUploadOpen(false);
        setSelectedFiles([]);
        setUploadQueue([]);
        setUploadError(null);
      } else {
        setUploadError(failedMessages[0]);
        showToast(
          'error',
          successCount > 0 ? 'Partial Upload Completed' : 'Upload Failed',
          failedMessages[0]
        );
      }
    } finally {
      setUploading(false);
    }
  };

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (uploadQueue.length === 0 && selectedFiles.length > 0) {
      const nextQ = buildUploadQueueFromFiles(selectedFiles);
      setUploadQueue(nextQ);
      await runQueueUpload(nextQ);
    } else {
      await runQueueUpload(uploadQueue);
    }
  };

  const handlePreviewOptimization = async (docItem: ErpDocument) => {
    setBulkScanningIds((prev) => new Set(prev).add(docItem.id));
    setBulkPreviewErrors((prev) => {
      const next = { ...prev };
      delete next[docItem.id];
      return next;
    });
    try {
      const preview = await previewExistingDocumentOptimization(docItem);
      setBulkPreviews((prev) => ({ ...prev, [docItem.id]: preview }));
      if (preview.spaceSavedBytes > 0 && preview.integrityVerified) {
        setBulkSelectedIds((prev) => new Set(prev).add(docItem.id));
      }
    } catch (err) {
      setBulkPreviewErrors((prev) => ({
        ...prev,
        [docItem.id]: err instanceof Error ? err.message : 'Unable to inspect document.',
      }));
    } finally {
      setBulkScanningIds((prev) => {
        const next = new Set(prev);
        next.delete(docItem.id);
        return next;
      });
    }
  };

  const handleScanAllUnoptimized = async () => {
    const targets = unoptimizedExistingDocs.slice(0, 25);
    for (const d of targets) {
      if (!bulkPreviews[d.id]) {
        await handlePreviewOptimization(d);
      }
    }
  };

  const handleApplyBulkOptimization = async () => {
    if (!actorInfo || !isAdmin || bulkSelectedIds.size === 0) return;
    const selectedDocs = unoptimizedExistingDocs.filter((d) => bulkSelectedIds.has(d.id));
    if (selectedDocs.length === 0) return;

    setBulkApplying(true);
    setBulkApplyProgress({ done: 0, total: selectedDocs.length });
    let applied = 0;
    let savedBytes = 0;
    let firstErr: string | null = null;

    for (let i = 0; i < selectedDocs.length; i++) {
      const d = selectedDocs[i];
      try {
        const preview = bulkPreviews[d.id];
        const res = await optimizeExistingErpDocument(actorInfo, d, preview?.optimization);
        applied++;
        savedBytes += res.spaceSavedBytes || 0;
        setBulkSelectedIds((prev) => {
          const next = new Set(prev);
          next.delete(d.id);
          return next;
        });
      } catch (err) {
        if (!firstErr) {
          firstErr = `${d.originalFileName}: ${err instanceof Error ? err.message : 'Optimization failed'}`;
        }
      } finally {
        setBulkApplyProgress({ done: i + 1, total: selectedDocs.length });
      }
    }

    setBulkApplying(false);
    if (applied > 0) {
      showToast(
        'success',
        'Bulk Optimization Complete',
        `Optimized ${applied} document(s), saving ${formatFileSize(savedBytes)}. Original revisions preserved in history.`
      );
    }
    if (firstErr) {
      showToast('error', 'Some Optimizations Skipped', firstErr);
    }
  };

  const handleQuickReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = quickReplaceTarget;
    if (!file || !target || !actorInfo || !isAdmin) {
      if (quickReplaceInputRef.current) quickReplaceInputRef.current.value = '';
      return;
    }

    try {
      const created = await uploadErpDocument(actorInfo, {
        file,
        category: target.category,
        projectId: target.projectId,
        projectCode: target.projectCode,
        projectName: target.projectName,
        poNumber: target.poNumber,
        dnNumber: target.dnNumber,
        sirNumber: target.sirNumber,
        itemCode: target.itemCode,
        itemDescription: target.itemDescription,
        supplierName: target.supplierName,
        recordId: target.recordId,
        notes: `Replaced ${target.originalFileName} (v${target.version})`,
        allowReplace: true,
        attachmentMode: 'replace',
        replaceTargetDocId: target.id,
      });
      showToast(
        'success',
        'Attachment Replaced',
        `${created.originalFileName} uploaded as v${created.version}.`
      );
    } catch (err) {
      showToast('error', 'Replace Failed', err instanceof Error ? err.message : 'Could not replace attachment.');
    } finally {
      setQuickReplaceTarget(null);
      if (quickReplaceInputRef.current) quickReplaceInputRef.current.value = '';
    }
  };

  const openEditModal = (docItem: typeof enrichedDocs[number]) => {
    setEditTarget(docItem);
    setEditForm({
      category: docItem.category,
      poNumber: docItem.poNumber || docItem.resolvedPo || '',
      dnNumber: docItem.dnNumber || '',
      sirNumber: docItem.sirNumber || '',
      itemCode: docItem.itemCode || docItem.resolvedItemCode || '',
      itemDescription: docItem.itemDescription || docItem.resolvedItemDesc || '',
      supplierName: docItem.supplierName || docItem.resolvedSupplier || '',
      notes: docItem.notes || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorInfo || !isAdmin || !editTarget) return;
    setSavingEdit(true);
    try {
      await updateErpDocumentMetadata(actorInfo, editTarget, editForm);
      showToast('success', 'Document Metadata Updated', `${editTarget.originalFileName} details saved.`);
      setEditTarget(null);
    } catch (err) {
      showToast('error', 'Update Failed', err instanceof Error ? err.message : 'Could not update document metadata.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!actorInfo || !isAdmin || !deleteTarget) return;
    setDeleting(true);
    try {
      await deleteErpDocument(
        actorInfo,
        deleteTarget,
        `Deleted ${deleteTarget.originalFileName} (v${deleteTarget.version}) from Document Center`
      );
      showToast('success', 'Document Removed', `${deleteTarget.originalFileName} deleted.`);
      setDeleteTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Could not delete document.');
    } finally {
      setDeleting(false);
    }
  };

  const canDeleteDoc = isAdmin && canDeleteInModule('documents');

  return (
    <div className="space-y-5">
      <input
        ref={quickReplaceInputRef}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.doc,.docx"
        onChange={handleQuickReplaceFile}
        className="hidden"
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Current Docs</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">{summary.totalCurrent}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Purchase Orders</p>
          <p className="text-xl font-bold font-mono tabular-nums text-teal-800 mt-1">{summary.poDocs}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Delivery Notes</p>
          <p className="text-xl font-bold font-mono tabular-nums text-amber-800 mt-1">{summary.dnDocs}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">MTC Certificates</p>
          <p className="text-xl font-bold font-mono tabular-nums text-sky-800 mt-1">{summary.mtcDocs}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Supplier VAT Inv.</p>
          <p className="text-xl font-bold font-mono tabular-nums text-purple-800 mt-1">{summary.vatDocs}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Stock Issues (SIR)</p>
          <p className="text-xl font-bold font-mono tabular-nums text-indigo-800 mt-1">{summary.sirDocs}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Storage Used</p>
          <p className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
            {formatFileSize(storageSummary.totalActualStoredBytes)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3.5">
          <p className="text-[11px] text-slate-500">Space Saved</p>
          <p className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {formatFileSize(storageSummary.totalSpaceSavedBytes)}
            {storageSummary.overallSavingsPercent > 0 ? (
              <span className="text-xs font-semibold ml-1">(-{storageSummary.overallSavingsPercent}%)</span>
            ) : null}
          </p>
        </div>
      </div>

      {/* Sub-view Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl p-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveView('register')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
              activeView === 'register'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Document Register ({summary.totalVersions})
          </button>
          <button
            type="button"
            onClick={() => setActiveView('monitoring')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
              activeView === 'monitoring'
                ? 'bg-slate-900 text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            Storage Monitoring &amp; Quota
            {storageSummary.failedUploadsCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-rose-100 text-rose-800 rounded">
                {storageSummary.failedUploadsCount} failed
              </span>
            )}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={() => setActiveView('bulkOptimize')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg cursor-pointer ${
                activeView === 'bulkOptimize'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Bulk Optimization (Admin)
              {unoptimizedExistingDocs.length > 0 && (
                <span className="px-1.5 py-0.5 text-[10px] font-mono bg-amber-100 text-amber-800 rounded">
                  {unoptimizedExistingDocs.length}
                </span>
              )}
            </button>
          )}
        </div>
        {isOperator && (
          <button
            type="button"
            onClick={openUploadDialog}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Upload Document(s)
          </button>
        )}
      </div>

      {activeView === 'monitoring' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Original Upload Volume</p>
              <p className="text-lg font-bold font-mono text-slate-900 mt-1">
                {formatFileSize(storageSummary.totalOriginalBytes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Across {storageSummary.totalRecords} file version(s) ({storageSummary.currentRecords} active)
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Actual Storage Consumption</p>
              <p className="text-lg font-bold font-mono text-teal-800 mt-1">
                {formatFileSize(storageSummary.totalActualStoredBytes)}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Deduplicated saved: {formatFileSize(storageSummary.totalDeduplicatedSavedBytes)} ({storageSummary.deduplicatedRecords} linked)
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Average Compression Savings</p>
              <p className="text-lg font-bold font-mono text-emerald-700 mt-1">
                {storageSummary.overallSavingsPercent}% ({formatFileSize(storageSummary.totalSpaceSavedBytes)})
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {storageSummary.optimizedRecords} optimized · {storageSummary.signedSkippedRecords} signed PDFs preserved
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">Failed Uploads Logged</p>
              <p className={`text-lg font-bold font-mono mt-1 ${storageSummary.failedUploadsCount > 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                {storageSummary.failedUploadsCount}
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {browserQuota
                  ? `Browser cache: ${formatFileSize(browserQuota.usage)} / ${formatFileSize(browserQuota.quota)}`
                  : '25 MB max per upload · Firestore Cloud Store'}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Format Breakdown */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">Storage Breakdown by File Format</h3>
                <span className="text-[11px] text-slate-500">Live Firestore Metadata</span>
              </div>
              <div className="erp-table-scroll-compact erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">#</th>
                      <th className="px-3 py-2.5 font-semibold">Format</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Files</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Original</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Stored</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Saved</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {storageSummary.formatBreakdown.map((row, idx) => (
                      <tr key={row.bucket} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-500">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-3 py-2 font-medium text-slate-800">{row.label}</td>
                        <td className="px-3 py-2 text-right font-mono">{row.count}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-600">{formatFileSize(row.originalBytes)}</td>
                        <td className="px-3 py-2 text-right font-mono text-slate-900">{formatFileSize(row.actualBytes)}</td>
                        <td className="px-3 py-2 text-right font-mono text-emerald-700">
                          {formatFileSize(row.savedBytes)} ({row.compressionPercent}%)
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Project Breakdown */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">Project-Wise Storage Consumption</h3>
                <span className="text-[11px] text-slate-500">{storageSummary.projectBreakdown.length} project(s)</span>
              </div>
              <div className="erp-table-scroll-compact erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">#</th>
                      <th className="px-3 py-2.5 font-semibold">Project</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Docs</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Stored</th>
                      <th className="px-3 py-2.5 font-semibold text-right">Saved</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {storageSummary.projectBreakdown.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-3 py-6 text-center text-slate-500">
                          No stored documents in current scope.
                        </td>
                      </tr>
                    ) : (
                      storageSummary.projectBreakdown.map((proj, idx) => (
                        <tr key={proj.projectId} className="hover:bg-slate-50">
                          <td className="px-3 py-2 font-mono text-slate-500">{getSequentialSerialNumber(idx)}</td>
                          <td className="px-3 py-2">
                            <span className="font-mono font-semibold text-slate-900">{proj.projectCode}</span>
                            <span className="block text-[11px] text-slate-500 truncate max-w-[200px]">{proj.projectName}</span>
                          </td>
                          <td className="px-3 py-2 text-right font-mono">{proj.count}</td>
                          <td className="px-3 py-2 text-right font-mono">{formatFileSize(proj.actualBytes)}</td>
                          <td className="px-3 py-2 text-right font-mono text-emerald-700">
                            {formatFileSize(proj.savedBytes)} ({proj.compressionPercent}%)
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Failed Upload Logs */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">Recent Failed Upload &amp; Validation Events</h3>
              <span className="text-[11px] text-slate-500">Tracked via permanent Audit Logs</span>
            </div>
            <div className="erp-table-scroll-compact erp-scroll">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">#</th>
                    <th className="px-3 py-2.5 font-semibold">Timestamp</th>
                    <th className="px-3 py-2.5 font-semibold">Project</th>
                    <th className="px-3 py-2.5 font-semibold">User</th>
                    <th className="px-3 py-2.5 font-semibold">Document Reference</th>
                    <th className="px-3 py-2.5 font-semibold">Failure Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {storageSummary.recentFailedUploads.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                        No failed upload events recorded in current project scope.
                      </td>
                    </tr>
                  ) : (
                    storageSummary.recentFailedUploads.map((log, idx) => (
                      <tr key={log.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 font-mono text-slate-500">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
                          {log.timestamp ? formatDateTimeDMY(log.timestamp) : '—'}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold">{log.projectCode || '—'}</td>
                        <td className="px-3 py-2">{log.userName}</td>
                        <td className="px-3 py-2 font-mono truncate max-w-[200px]">{log.documentRef || log.recordId}</td>
                        <td className="px-3 py-2 text-rose-700">{log.reason}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeView === 'bulkOptimize' && isAdmin && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Admin Bulk Optimization for Existing Documents ({unoptimizedExistingDocs.length})
              </h3>
              <p className="text-xs text-slate-600">
                Safely preview projected compression savings, verify output integrity, and apply optimization without altering document IDs, project links, or deleting original revisions.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={bulkApplying || unoptimizedExistingDocs.length === 0}
                onClick={handleScanAllUnoptimized}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer disabled:opacity-50"
              >
                <Search className="w-3.5 h-3.5" />
                Preview Batch (up to 25)
              </button>
              <button
                type="button"
                disabled={bulkApplying || bulkSelectedIds.size === 0}
                onClick={handleApplyBulkOptimization}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {bulkApplying
                  ? `Optimizing ${bulkApplyProgress.done}/${bulkApplyProgress.total}...`
                  : `Apply Optimization (${bulkSelectedIds.size})`}
              </button>
            </div>
          </div>

          <div className="erp-table-scroll erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-2.5 w-8">Select</th>
                  <th className="px-3 py-2.5">S.No</th>
                  <th className="px-3 py-2.5">Project</th>
                  <th className="px-3 py-2.5">Document File</th>
                  <th className="px-3 py-2.5">Format</th>
                  <th className="px-3 py-2.5 text-right">Current Size</th>
                  <th className="px-3 py-2.5 text-right">Projected Size</th>
                  <th className="px-3 py-2.5 text-right">Projected Savings</th>
                  <th className="px-3 py-2.5">Integrity &amp; Method</th>
                  <th className="px-3 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {unoptimizedExistingDocs.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="px-4 py-10 text-center text-slate-500">
                      <ShieldCheck className="w-7 h-7 text-emerald-600 mx-auto mb-1.5" />
                      All active documents in scope are already optimized or tracked with compression metadata.
                    </td>
                  </tr>
                ) : (
                  unoptimizedExistingDocs.slice(0, 100).map((docItem, idx) => {
                    const preview = bulkPreviews[docItem.id];
                    const errMsg = bulkPreviewErrors[docItem.id];
                    const isScanning = bulkScanningIds.has(docItem.id);
                    const canSelect = Boolean(preview && preview.spaceSavedBytes > 0 && preview.integrityVerified);
                    const isChecked = bulkSelectedIds.has(docItem.id);
                    return (
                      <tr key={docItem.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5">
                          <input
                            type="checkbox"
                            disabled={!canSelect || bulkApplying}
                            checked={isChecked}
                            onChange={(e) => {
                              setBulkSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(docItem.id);
                                else next.delete(docItem.id);
                                return next;
                              });
                            }}
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono text-slate-500">{getSequentialSerialNumber(idx)}</td>
                        <td className="px-3 py-2.5 font-mono font-semibold">{docItem.projectCode}</td>
                        <td className="px-3 py-2.5">
                          <span className="font-medium text-slate-900">{docItem.originalFileName}</span>
                          <span className="block text-[11px] text-slate-500">
                            v{docItem.version} · {docItem.resolvedPo || docItem.dnNumber || docItem.sirNumber || 'No ref'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 font-mono">{getDocumentFormatLabel(docItem)}</td>
                        <td className="px-3 py-2.5 text-right font-mono">{formatFileSize(docItem.fileSize)}</td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {preview ? formatFileSize(preview.optimizedSize) : '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono">
                          {preview ? (
                            preview.spaceSavedBytes > 0 ? (
                              <span className="text-emerald-700 font-semibold">
                                -{formatFileSize(preview.spaceSavedBytes)} ({preview.compressionPercent}%)
                              </span>
                            ) : (
                              <span className="text-slate-500">Already compact (0%)</span>
                            )
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-[11px]">
                          {errMsg ? (
                            <span className="text-rose-700">{errMsg}</span>
                          ) : preview ? (
                            <span className={preview.integrityVerified ? 'text-emerald-800' : 'text-amber-800'}>
                              {preview.integrityVerified ? 'Integrity OK · ' : ''}
                              {preview.compressionMethod}
                            </span>
                          ) : (
                            <span className="text-slate-400">Not scanned yet</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={isScanning || bulkApplying}
                            onClick={() => handlePreviewOptimization(docItem)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer disabled:opacity-50"
                          >
                            {isScanning ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />}
                            {preview ? 'Re-scan' : 'Preview'}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {activeView === 'register' && (
      <>
      {/* Filter & Upload Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-3">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-[240px] max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Cross-search PO, DN, SIR, Item Code, Description, Supplier, Project, File..."
                className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value as 'ALL' | DocumentCategory);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by Document Type"
            >
              <option value="ALL">All Document Types</option>
              <option value="PURCHASE_ORDER">Purchase Orders (PO)</option>
              <option value="DELIVERY_NOTE">Delivery Notes (DN)</option>
              <option value="MTC">Material Test Certificates (MTC)</option>
              <option value="SUPPLIER_VAT_INVOICE">Supplier VAT Invoices</option>
              <option value="STOCK_ISSUE">Stock Issues (SIR)</option>
              <option value="OTHER">Other Documents</option>
            </select>

            <select
              value={projectFilter}
              disabled={selectedProjectId !== 'ALL'}
              onChange={(e) => {
                setProjectFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              aria-label="Filter by Project"
            >
              {canViewAllProjects && selectedProjectId === 'ALL' && <option value="ALL">All Projects</option>}
              {accessibleProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.projectCode} — {p.projectName}
                </option>
              ))}
            </select>

            <select
              value={supplierFilter}
              onChange={(e) => {
                setSupplierFilter(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by Supplier"
            >
              <option value="ALL">All Suppliers</option>
              {supplierOptions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>

            <select
              value={poStatusFilter}
              onChange={(e) => {
                setPoStatusFilter(e.target.value as 'ALL' | POStatus);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              aria-label="Filter by PO Status"
            >
              <option value="ALL">All PO Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Partially Received">Partially Received</option>
              <option value="Fully Received">Fully Received</option>
            </select>

            <div className="w-40">
              <DateInputDMY
                allowClear
                value={dateFrom}
                onChange={(val) => {
                  setDateFrom(val);
                  setPage(1);
                }}
                placeholder={`From: ${dateFormat}`}
                title={`Upload date from (${dateFormat})`}
                ariaLabel="Upload date from"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>
            <div className="w-40">
              <DateInputDMY
                allowClear
                value={dateTo}
                onChange={(val) => {
                  setDateTo(val);
                  setPage(1);
                }}
                placeholder={`To: ${dateFormat}`}
                title={`Upload date to (${dateFormat})`}
                ariaLabel="Upload date to"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              />
            </div>

            <label className="inline-flex items-center gap-2 px-3 py-2 text-xs text-slate-700 border border-slate-200 rounded-lg bg-slate-50 cursor-pointer">
              <input
                type="checkbox"
                checked={onlyCurrent}
                onChange={(e) => {
                  setOnlyCurrent(e.target.checked);
                  setPage(1);
                }}
                className="rounded border-slate-300 text-teal-700"
              />
              Current Only
            </label>
          </div>

          {isOperator && (
            <button
              type="button"
              onClick={openUploadDialog}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap self-start xl:self-auto"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Document(s)
            </button>
          )}
        </div>

        {/* Reference Lookup Row: PO, DN, SIR, Item Code / Description */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
          <input
            type="text"
            value={poRefFilter}
            onChange={(e) => {
              setPoRefFilter(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by PO No..."
            aria-label="Filter by PO Number"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <input
            type="text"
            value={dnRefFilter}
            onChange={(e) => {
              setDnRefFilter(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by DN No..."
            aria-label="Filter by DN Number"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <input
            type="text"
            value={sirRefFilter}
            onChange={(e) => {
              setSirRefFilter(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by SIR No..."
            aria-label="Filter by SIR Number"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg font-mono focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          <input
            type="text"
            value={itemRefFilter}
            onChange={(e) => {
              setItemRefFilter(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by Item Code or Description..."
            aria-label="Filter by Item Code or Description"
            className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-600"
          />
          {(searchQuery || poRefFilter || dnRefFilter || sirRefFilter || itemRefFilter || categoryFilter !== 'ALL' || supplierFilter !== 'ALL' || poStatusFilter !== 'ALL' || dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setPoRefFilter('');
                setDnRefFilter('');
                setSirRefFilter('');
                setItemRefFilter('');
                setCategoryFilter('ALL');
                setSupplierFilter('ALL');
                setPoStatusFilter('ALL');
                setDateFrom('');
                setDateTo('');
                setPage(1);
              }}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer"
            >
              Clear Search &amp; Filters
            </button>
          )}
        </div>

        {/* Cross-Entity Search Summary Bar */}
        {crossEntityMatches && (crossEntityMatches.totalPos > 0 || crossEntityMatches.totalDns > 0 || crossEntityMatches.totalSirs > 0) && (
          <div className="p-3 bg-teal-50/70 border border-teal-200 rounded-lg flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold text-teal-900">Linked ERP Records (Stock Update &amp; Stock Out):</span>
            {crossEntityMatches.pos.map((po) => (
              <button
                key={po.id}
                type="button"
                onClick={() => onNavigate?.('stockUpdate', { tab: 'register', searchQuery: po.poNumber })}
                className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-teal-200 rounded text-teal-900 hover:bg-teal-100 cursor-pointer"
              >
                <ClipboardList className="w-3 h-3" />
                <span className="font-mono font-semibold">{po.poNumber}</span>
                <span className="text-slate-500">({po.itemCode} · {po.poStatus})</span>
              </button>
            ))}
            {crossEntityMatches.dns.map((dn) => (
              <button
                key={dn.id}
                type="button"
                onClick={() => onNavigate?.('stockUpdate', { tab: 'receipts', searchQuery: dn.dnNumber })}
                className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-slate-300 rounded text-slate-800 hover:bg-slate-100 cursor-pointer"
              >
                <Truck className="w-3 h-3 text-teal-700" />
                <span className="font-mono font-semibold">{dn.dnNumber}</span>
                <span className="text-slate-500">(PO {dn.poNumber})</span>
              </button>
            ))}
            {crossEntityMatches.sirs.map((sir) => (
              <button
                key={sir.id}
                type="button"
                onClick={() => onNavigate?.('stockOut', { tab: 'issues', searchQuery: sir.sirNo })}
                className="inline-flex items-center gap-1 px-2 py-1 bg-white border border-indigo-200 rounded text-indigo-900 hover:bg-indigo-50 cursor-pointer"
              >
                <FileText className="w-3 h-3 text-indigo-700" />
                <span className="font-mono font-semibold">{sir.sirNo}</span>
                <span className="text-slate-500">(PO {sir.poNumber} · {sir.itemCode})</span>
              </button>
            ))}
          </div>
        )}

        <p className="text-[11px] text-slate-500">
          Smart Cross-Link Search: Searching or filtering by PO, DN, Item Code, Description, Supplier, or SIR automatically displays related Stock Update attachments (Purchase Orders, Delivery Notes, Material Test Certificates, Supplier VAT Invoices) and Stock Out (SIR) attachments.
        </p>
      </div>

      {/* 15-Column Document Center Register */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="erp-table-scroll erp-scroll">
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
              <tr>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Project Code</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Project Name</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Document Type</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">PO Number</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">DN Number</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">SIR Number</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Code</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Description</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Supplier Name</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Original File Name</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">File Format</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Upload Date</th>
                <th className="px-3 py-3 font-semibold whitespace-nowrap">Uploaded By</th>
                <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {pagedDocs.length === 0 ? (
                <tr>
                  <td colSpan={15} className="px-4 py-12 text-center text-slate-500">
                    <FolderOpen className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                    No documents found in Cloud Document Storage matching your filters.
                  </td>
                </tr>
              ) : (
                pagedDocs.map((docItem, idx) => {
                  const group = getVersionGroup(docItem);
                  const serialNo = getSequentialSerialNumber(idx, safePage, pageSize);
                  const formatLabel = getDocumentFormatLabel(docItem);
                  return (
                    <tr key={docItem.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {serialNo}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {docItem.projectCode}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 max-w-[180px] truncate" title={docItem.projectName}>
                        {docItem.projectName}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 text-[11px] font-medium border rounded-md ${getCategoryBadgeClasses(
                            docItem.category
                          )}`}
                        >
                          {formatCategoryLabel(docItem.category)}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-teal-800 whitespace-nowrap">
                        {docItem.resolvedPo || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-800 whitespace-nowrap">
                        {docItem.dnNumber || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-indigo-800 whitespace-nowrap">
                        {docItem.sirNumber || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {docItem.resolvedItemCode || '—'}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 max-w-[220px] truncate" title={docItem.resolvedItemDesc}>
                        {docItem.resolvedItemDesc || '—'}
                      </td>
                      <td className="px-3 py-2.5 max-w-[160px] truncate text-slate-700" title={docItem.resolvedSupplier}>
                        {docItem.resolvedSupplier || '—'}
                      </td>
                      <td className="px-3 py-2.5 max-w-[220px] font-medium text-slate-900">
                        <div className="flex items-center gap-1.5">
                          <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="truncate" title={docItem.originalFileName}>
                            {docItem.originalFileName}
                          </span>
                          <span className="text-[10px] font-mono text-slate-500 shrink-0">
                            v{docItem.version}
                            {docItem.isCurrent ? (
                              <CheckCircle2 className="w-3 h-3 text-emerald-700 inline ml-0.5" />
                            ) : (
                              <Clock className="w-3 h-3 text-slate-400 inline ml-0.5" />
                            )}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        <div>{formatLabel} · {formatFileSize(docItem.fileSize)}</div>
                        {docItem.compressionPercent && docItem.compressionPercent > 0 ? (
                          <span className="inline-block text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 rounded mt-0.5">
                            -{docItem.compressionPercent}% (orig {formatFileSize(docItem.originalFileSize || docItem.fileSize)})
                          </span>
                        ) : docItem.compressionStatus === 'SKIPPED_SIGNED' ? (
                          <span className="inline-block text-[10px] text-amber-800 bg-amber-50 border border-amber-200 px-1 rounded mt-0.5">
                            Signed PDF
                          </span>
                        ) : docItem.deduplicatedFromDocId ? (
                          <span className="inline-block text-[10px] text-teal-800 bg-teal-50 border border-teal-200 px-1 rounded mt-0.5">
                            Deduplicated
                          </span>
                        ) : !docItem.isOptimized ? (
                          <span className="inline-block text-[10px] text-slate-500">Legacy unoptimized</span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2.5 font-mono text-slate-600 whitespace-nowrap">
                        {formatDocDate(docItem)}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 whitespace-nowrap">
                        {docItem.uploadedByName}
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewState({
                                open: true,
                                title: `${formatCategoryLabel(docItem.category)} — ${
                                  docItem.resolvedPo || docItem.dnNumber || docItem.sirNumber || docItem.originalFileName
                                }`,
                                docs: group.length > 0 ? group : [docItem],
                                uploadContext: {
                                  category: docItem.category,
                                  projectId: docItem.projectId,
                                  projectCode: docItem.projectCode,
                                  projectName: docItem.projectName,
                                  poNumber: docItem.resolvedPo || docItem.poNumber,
                                  dnNumber: docItem.dnNumber,
                                  sirNumber: docItem.sirNumber,
                                  itemCode: docItem.resolvedItemCode,
                                  itemDescription: docItem.resolvedItemDesc,
                                  supplierName: docItem.resolvedSupplier,
                                  recordId: docItem.recordId,
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                            title="Preview & Version History"
                          >
                            <Eye className="w-3 h-3" />
                            Preview
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadErpDocumentFile(docItem, actorInfo, (msg) =>
                                showToast('error', 'Download Unavailable', msg)
                              )
                            }
                            className="p-1.5 text-slate-600 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            title="Download Original"
                          >
                            <Download className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              printErpDocumentFile(
                                docItem,
                                (msg) => showToast('error', 'Print Error', msg),
                                actorInfo
                              )
                            }
                            className="p-1.5 text-slate-600 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            title="Print Document"
                          >
                            <Printer className="w-3 h-3" />
                          </button>
                          {onNavigate && docItem.resolvedPo && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate('stockUpdate', {
                                  tab: 'register',
                                  searchQuery: docItem.resolvedPo,
                                })
                              }
                              className="p-1.5 text-teal-700 border border-teal-200 rounded hover:bg-teal-50 cursor-pointer"
                              title={`View Related PO (${docItem.resolvedPo})`}
                            >
                              <ClipboardList className="w-3 h-3" />
                            </button>
                          )}
                          {onNavigate && docItem.dnNumber && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate('stockUpdate', {
                                  tab: 'receipts',
                                  searchQuery: docItem.dnNumber,
                                })
                              }
                              className="p-1.5 text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              title={`View Related DN (${docItem.dnNumber})`}
                            >
                              <Truck className="w-3 h-3" />
                            </button>
                          )}
                          {onNavigate && docItem.sirNumber && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate('stockOut', {
                                  tab: 'issues',
                                  searchQuery: docItem.sirNumber,
                                })
                              }
                              className="p-1.5 text-indigo-700 border border-indigo-200 rounded hover:bg-indigo-50 cursor-pointer"
                              title={`View Related SIR (${docItem.sirNumber})`}
                            >
                              <FileText className="w-3 h-3" />
                            </button>
                          )}
                          {onNavigate && docItem.resolvedItemCode && (
                            <button
                              type="button"
                              onClick={() =>
                                onNavigate('inventoryList', {
                                  searchQuery: docItem.resolvedItemCode,
                                })
                              }
                              className="p-1.5 text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                              title={`View Related Material (${docItem.resolvedItemCode})`}
                            >
                              <Package className="w-3 h-3" />
                            </button>
                          )}
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(docItem)}
                                className="p-1.5 text-slate-600 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                                title="Edit Metadata (Admin)"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setQuickReplaceTarget(docItem);
                                  quickReplaceInputRef.current?.click();
                                }}
                                className="p-1.5 text-amber-700 border border-amber-200 rounded hover:bg-amber-50 cursor-pointer"
                                title="Replace Attachment (New Version)"
                              >
                                <RefreshCw className="w-3 h-3" />
                              </button>
                              {canDeleteDoc && (
                                <button
                                  type="button"
                                  onClick={() => setDeleteTarget(docItem)}
                                  className="p-1.5 text-rose-700 border border-rose-200 rounded hover:bg-rose-50 cursor-pointer"
                                  title="Delete Document (Admin)"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <Pagination
          currentPage={safePage}
          totalItems={filteredDocs.length}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(s) => {
            setPageSize(s);
            setPage(1);
          }}
        />
      </div>
      </>
      )}

      {/* Upload New Document(s) Modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Upload ERP Document(s) to Cloud Database"
        subtitle="Select one or multiple files. Documents are linked to your Project, PO/DN/SIR, and Material."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleUploadSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Project *</label>
              <select
                required
                disabled={selectedProjectId !== 'ALL'}
                value={formState.projectId}
                onChange={(e) => setFormState((s) => ({ ...s, projectId: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="">Select Project...</option>
                {accessibleProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} — {p.projectName}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 mb-1">Document Category *</label>
              <select
                value={formState.category}
                onChange={(e) =>
                  setFormState((s) => ({ ...s, category: e.target.value as DocumentCategory }))
                }
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="PURCHASE_ORDER">Purchase Order (PO)</option>
                <option value="DELIVERY_NOTE">Delivery Note (DN)</option>
                <option value="MTC">Material Test Certificate (MTC)</option>
                <option value="SUPPLIER_VAT_INVOICE">Supplier VAT Invoice</option>
                <option value="STOCK_ISSUE">Stock Issue Request (SIR)</option>
                <option value="OTHER">Other Project Document</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">PO Number</label>
              <input
                type="text"
                value={formState.poNumber}
                onChange={(e) => setFormState((s) => ({ ...s, poNumber: e.target.value }))}
                placeholder="e.g., PO-2026-001"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>

            {formState.category === 'DELIVERY_NOTE' ||
            formState.category === 'MTC' ||
            formState.category === 'SUPPLIER_VAT_INVOICE' ? (
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {formState.category === 'DELIVERY_NOTE' ? 'DN Number *' : 'DN Number (Optional)'}
                </label>
                <input
                  type="text"
                  required={formState.category === 'DELIVERY_NOTE'}
                  value={formState.dnNumber}
                  onChange={(e) => setFormState((s) => ({ ...s, dnNumber: e.target.value }))}
                  placeholder="e.g., DN-78451"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
            ) : formState.category === 'STOCK_ISSUE' ? (
              <div>
                <label className="block font-medium text-slate-700 mb-1">SIR Number *</label>
                <input
                  type="text"
                  required
                  value={formState.sirNumber}
                  onChange={(e) => setFormState((s) => ({ ...s, sirNumber: e.target.value }))}
                  placeholder="e.g., SIR-1042"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
                />
              </div>
            ) : (
              <div>
                <label className="block font-medium text-slate-700 mb-1">Supplier Name</label>
                <input
                  type="text"
                  value={formState.supplierName}
                  onChange={(e) => setFormState((s) => ({ ...s, supplierName: e.target.value }))}
                  placeholder="Supplier / Vendor name"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Item Code</label>
              <input
                type="text"
                value={formState.itemCode}
                onChange={(e) => setFormState((s) => ({ ...s, itemCode: e.target.value }))}
                placeholder="e.g., MAT-0001"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Item Description</label>
              <input
                type="text"
                value={formState.itemDescription}
                onChange={(e) => setFormState((s) => ({ ...s, itemDescription: e.target.value }))}
                placeholder="Material description"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {(formState.category === 'DELIVERY_NOTE' ||
            formState.category === 'STOCK_ISSUE' ||
            formState.category === 'MTC' ||
            formState.category === 'SUPPLIER_VAT_INVOICE') && (
            <div>
              <label className="block font-medium text-slate-700 mb-1">Supplier Name</label>
              <input
                type="text"
                value={formState.supplierName}
                onChange={(e) => setFormState((s) => ({ ...s, supplierName: e.target.value }))}
                placeholder="Supplier / Vendor name"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 mb-1">Notes / Description</label>
            <input
              type="text"
              value={formState.notes}
              onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
              placeholder="e.g., Signed original PO / Scanned delivery note"
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Select File(s) (PDF, JPG, JPEG, PNG, WEBP, XLS, XLSX, XLSM, DOC, DOCX — max 25 MB each) *
            </label>
            <input
              ref={fileRef}
              type="file"
              multiple
              required={selectedFiles.length === 0}
              accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                setSelectedFiles(picked);
                setUploadQueue(buildUploadQueueFromFiles(picked));
                setUploadError(null);
              }}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-slate-50 text-xs"
            />
            {uploadQueue.length > 0 && (
              <div className="mt-2 border border-slate-200 rounded-lg divide-y divide-slate-200 max-h-52 overflow-y-auto bg-slate-50">
                {uploadQueue.map((item) => (
                  <div key={item.id} className="p-2.5 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900 truncate">{item.file.name}</span>
                      <div className="flex items-center gap-2 shrink-0 font-mono">
                        <span>{formatFileSize(item.originalSize)}</span>
                        {item.optimizedSize !== undefined && (
                          <span className="text-teal-800 font-semibold">
                            → {formatFileSize(item.optimizedSize)}
                            {item.compressionPercent ? ` (-${item.compressionPercent}%)` : ''}
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                            item.status === 'done'
                              ? 'bg-emerald-100 text-emerald-800'
                              : item.status === 'error'
                              ? 'bg-rose-100 text-rose-800'
                              : item.status === 'processing'
                              ? 'bg-teal-100 text-teal-800'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {item.status === 'done'
                            ? 'Saved'
                            : item.status === 'error'
                            ? 'Failed'
                            : item.status === 'processing'
                            ? `${item.percent}%`
                            : 'Queued'}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-slate-600">
                      <span className="truncate">{item.error || item.message}</span>
                      {item.status === 'error' && !uploading && (
                        <button
                          type="button"
                          onClick={() => runQueueUpload(uploadQueue.map((q) => (q.id === item.id ? { ...q, status: 'pending' } : q)))}
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold text-white bg-rose-700 rounded hover:bg-rose-800 cursor-pointer shrink-0"
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          Retry
                        </button>
                      )}
                    </div>
                    {item.status === 'processing' && (
                      <div className="w-full bg-slate-200 rounded-full h-1 overflow-hidden">
                        <div className="bg-teal-700 h-full transition-all" style={{ width: `${item.percent}%` }} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {uploading && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-slate-600">
                <span>Compressing, verifying &amp; uploading permanently to Cloud Database...</span>
                <span className="font-mono font-semibold">{uploadProgress}%</span>
              </div>
              <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
                <div className="bg-teal-700 h-full transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          {uploadError && !uploading && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-rose-800 font-medium flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                {uploadError}
              </span>
              {uploadQueue.some((q) => q.status === 'error') && (
                <button
                  type="button"
                  onClick={() => runQueueUpload(uploadQueue)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 rounded-md hover:bg-rose-800 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry Failed Files
                </button>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={uploading || selectedFiles.length === 0}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {uploading
                ? `Uploading ${uploadProgress}%...`
                : selectedFiles.length > 1
                ? `Compress & Upload ${selectedFiles.length} Files`
                : 'Compress & Upload Document'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Admin Metadata Edit Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title="Edit Document Metadata (Admin)"
        subtitle={editTarget?.originalFileName}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveEdit} className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Document Category</label>
              <select
                value={editForm.category}
                onChange={(e) => setEditForm((f) => ({ ...f, category: e.target.value as DocumentCategory }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="PURCHASE_ORDER">Purchase Order (PO)</option>
                <option value="DELIVERY_NOTE">Delivery Note (DN)</option>
                <option value="MTC">Material Test Certificate (MTC)</option>
                <option value="SUPPLIER_VAT_INVOICE">Supplier VAT Invoice</option>
                <option value="STOCK_ISSUE">Stock Issue (SIR)</option>
                <option value="OTHER">Other Project Document</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">SIR Number</label>
              <input
                type="text"
                value={editForm.sirNumber}
                onChange={(e) => setEditForm((f) => ({ ...f, sirNumber: e.target.value }))}
                placeholder="e.g., SIR-1042"
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">PO Number</label>
              <input
                type="text"
                value={editForm.poNumber}
                onChange={(e) => setEditForm((f) => ({ ...f, poNumber: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">DN Number</label>
              <input
                type="text"
                value={editForm.dnNumber}
                onChange={(e) => setEditForm((f) => ({ ...f, dnNumber: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Item Code</label>
              <input
                type="text"
                value={editForm.itemCode}
                onChange={(e) => setEditForm((f) => ({ ...f, itemCode: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Supplier Name</label>
              <input
                type="text"
                value={editForm.supplierName}
                onChange={(e) => setEditForm((f) => ({ ...f, supplierName: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg"
              />
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Item Description</label>
            <input
              type="text"
              value={editForm.itemDescription}
              onChange={(e) => setEditForm((f) => ({ ...f, itemDescription: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              value={editForm.notes}
              onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
            <button
              type="button"
              onClick={() => setEditTarget(null)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingEdit}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {savingEdit ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
        title="Delete Document Attachment"
        message={`Permanently delete ${deleteTarget?.originalFileName} (v${deleteTarget?.version}) from Cloud Document Storage and Document Center?`}
        confirmLabel="Delete Document"
        danger
        loading={deleting}
      />

      {/* Preview & Version History Modal */}
      <DocumentPreviewModal
        open={previewState.open}
        onClose={() => setPreviewState((s) => ({ ...s, open: false }))}
        title={previewState.title}
        documents={previewState.docs}
        uploadContext={previewState.uploadContext}
      />
    </div>
  );
};
