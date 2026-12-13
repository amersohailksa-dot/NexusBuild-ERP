import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  PackageCheck,
  Upload,
  Download,
  FileSpreadsheet,
  Pencil,
  Trash2,
  Printer,
  Clock,
  CheckCircle2,
  AlertCircle,
  Eye,
  Paperclip,
  Layers,
  ClipboardCheck,
  RotateCcw,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useDateFormat } from '../context/DateFormatContext';
import { DocumentCategory, NavFilterState, PurchaseOrderLine, StockItem, StockReceipt, POStatus } from '../types/erp';
import {
  ActorInfo,
  createPurchaseOrderAndOptionalReceipt,
  createMultiMaterialPurchaseOrder,
  receiveMaterialAgainstPO,
  releasePoSerialReservation,
  updatePurchaseOrderLine,
  updateStockReceipt,
  deletePurchaseOrderLine,
  deleteStockReceipt,
  createStockItem,
  updateStockItem,
  deleteStockItem,
  bulkImportStockUpdates,
  uploadErpDocument,
} from '../services/erpService';
import {
  cleanItemDescription,
  formatCurrency,
  formatDateDMY,
  formatQty,
  generateNextItemCode,
  getExpiryState,
  getTodayISO,
  round2,
} from '../utils/formatters';
import { downloadStockUpdateTemplate, parseSpreadsheetFile } from '../utils/excelExport';
import { filterMaterialsByProject } from '../utils/projectScope';
import { clampPageNumber, getSequentialSerialNumber } from '../utils/sequentialNumbering';
import {
  computeSequentialPoSerialBatch,
  getMaxActivePoSerial,
  parsePositivePoSerial,
  validateRequestedPoSerial,
} from '../utils/poSerial';
import {
  getConsolidatedGrnsForReceipt,
  groupReceiptsForConsolidatedGrn,
  normalizeConsolidatedGrnKey,
} from '../utils/grnGrouping';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Pagination } from '../components/ui/Pagination';
import { PrintVoucherModal } from '../components/ui/PrintVoucherModal';
import { ConsolidatedGrnPrintModal } from '../components/ui/ConsolidatedGrnPrintModal';
import { DocumentPreviewModal, formatFileSize } from '../components/ui/DocumentPreviewModal';
import { DateInputDMY } from '../components/ui/DateInputDMY';
import { useToast } from '../components/ui/Toast';

interface StockUpdatePageProps {
  initialFilter?: NavFilterState;
  filterKey?: number;
}

export const StockUpdatePage: React.FC<StockUpdatePageProps> = ({ initialFilter, filterKey }) => {
  const { profile, actorInfo, isAdmin, isSuperAdmin, canAccessProject, canAddInModule, canEditInModule, canDeleteInModule } = useAuth();
  const canAddStockUpdate = canAddInModule('stockUpdate');
  const canEditStockUpdate = canEditInModule('stockUpdate');
  const canDeleteStockUpdate = canDeleteInModule('stockUpdate');
  const {
    accessibleProjects,
    selectedProjectId,
    stockItems,
    purchaseOrders,
    stockReceipts,
    inventoryBalances,
    documents,
    effectiveSettings,
  } = useErpData();
  const { showToast } = useToast();
  useDateFormat();

  const [activeTab, setActiveTab] = useState<'register' | 'receipts' | 'materials'>('register');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | POStatus>('ALL');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    if (!initialFilter) return;
    if (
      initialFilter.tab === 'register' ||
      initialFilter.tab === 'receipts' ||
      initialFilter.tab === 'materials'
    ) {
      setActiveTab(initialFilter.tab);
      setPage(1);
    }
    if (initialFilter.poStatus !== undefined) {
      setStatusFilter(initialFilter.poStatus);
      setPage(1);
    }
    if (initialFilter.searchQuery !== undefined) {
      setSearchQuery(initialFilter.searchQuery);
      setPage(1);
    }
  }, [initialFilter, filterKey]);

  // Modals
  const [createPoOpen, setCreatePoOpen] = useState(false);
  const [multiPoOpen, setMultiPoOpen] = useState(false);
  const [batchReceiveOpen, setBatchReceiveOpen] = useState(false);
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrderLine | null>(null);
  const [editPoTarget, setEditPoTarget] = useState<PurchaseOrderLine | null>(null);
  const [editReceiptTarget, setEditReceiptTarget] = useState<StockReceipt | null>(null);
  const [deletePoTarget, setDeletePoTarget] = useState<PurchaseOrderLine | null>(null);
  const [deleteReceiptTarget, setDeleteReceiptTarget] = useState<StockReceipt | null>(null);
  const [deleteMaterialTarget, setDeleteMaterialTarget] = useState<StockItem | null>(null);
  const [historyPoTarget, setHistoryPoTarget] = useState<PurchaseOrderLine | null>(null);
  const [docModalState, setDocModalState] = useState<{
    category: 'PURCHASE_ORDER' | 'DELIVERY_NOTE' | 'MTC' | 'SUPPLIER_VAT_INVOICE';
    includeDeliveryNotes?: boolean;
    allowedCategories?: ('PURCHASE_ORDER' | 'DELIVERY_NOTE' | 'MTC' | 'SUPPLIER_VAT_INVOICE')[];
    linkedReceiptIds?: string[];
    linkedDnNumbers?: string[];
    projectId: string;
    projectCode: string;
    projectName?: string;
    itemCode?: string;
    itemDescription?: string;
    poNumber?: string;
    dnNumber?: string;
    supplierName?: string;
    recordId?: string;
    title: string;
  } | null>(null);
  const [printReceipt, setPrintReceipt] = useState<StockReceipt | null>(null);
  const [consolidatedGrnTarget, setConsolidatedGrnTarget] = useState<{
    poNumber: string;
    dnNumber: string;
    receivedDate: string;
    projectCode: string;
    receipts: StockReceipt[];
  } | null>(null);
  const [selectedConsolidatedGrnKey, setSelectedConsolidatedGrnKey] = useState<string>('');
  const [importOpen, setImportOpen] = useState(false);
  const [materialModalOpen, setMaterialModalOpen] = useState(false);
  const [editMaterialTarget, setEditMaterialTarget] = useState<StockItem | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  // Scoped POs & Receipts (strictly numerical ascending serialNo)
  const scopedPOs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return purchaseOrders
      .filter((po) => {
        if (!canAccessProject(po.projectId)) return false;
        if (selectedProjectId !== 'ALL' && po.projectId !== selectedProjectId) return false;
        if (statusFilter !== 'ALL' && po.poStatus !== statusFilter) return false;
        if (!q) return true;
        return (
          po.projectCode.toLowerCase().includes(q) ||
          po.itemCode.toLowerCase().includes(q) ||
          cleanItemDescription(po.itemDescription).toLowerCase().includes(q) ||
          po.poNumber.toLowerCase().includes(q) ||
          po.msrNo.toLowerCase().includes(q) ||
          po.supplierName.toLowerCase().includes(q) ||
          (po.lastDnNumber || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [purchaseOrders, selectedProjectId, statusFilter, searchQuery, profile]);

  const scopedReceipts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stockReceipts
      .filter((r) => {
        if (!canAccessProject(r.projectId)) return false;
        if (selectedProjectId !== 'ALL' && r.projectId !== selectedProjectId) return false;
        if (!q) return true;
        return (
          r.projectCode.toLowerCase().includes(q) ||
          r.itemCode.toLowerCase().includes(q) ||
          cleanItemDescription(r.itemDescription).toLowerCase().includes(q) ||
          r.poNumber.toLowerCase().includes(q) ||
          r.dnNumber.toLowerCase().includes(q) ||
          r.supplierName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [stockReceipts, selectedProjectId, searchQuery, profile]);

  const consolidatedGrnGroups = useMemo(
    () => groupReceiptsForConsolidatedGrn(scopedReceipts),
    [scopedReceipts]
  );

  const consolidatedGrnCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of stockReceipts) {
      if (!canAccessProject(r.projectId)) continue;
      const po = (r.poNumber || '').trim();
      const dn = (r.dnNumber || '').trim();
      const dateStr = (r.receivedDate || '').trim();
      if (!po || !dn || !dateStr) continue;
      const key = normalizeConsolidatedGrnKey(r.projectId, po, dn, dateStr);
      map.set(key, (map.get(key) || 0) + 1);
    }
    return map;
  }, [stockReceipts, profile]);

  const activeConsolidatedGroup = useMemo(
    () =>
      consolidatedGrnGroups.find((g) => g.key === selectedConsolidatedGrnKey) ||
      consolidatedGrnGroups[0] ||
      null,
    [consolidatedGrnGroups, selectedConsolidatedGrnKey]
  );

  const openConsolidatedGrnForReceipt = (rec: StockReceipt) => {
    const matched = getConsolidatedGrnsForReceipt(stockReceipts, rec);
    if (matched.length === 0) return;
    setConsolidatedGrnTarget({
      poNumber: (rec.poNumber || '').trim() || matched[0].poNumber,
      dnNumber: (rec.dnNumber || '').trim() || matched[0].dnNumber || matched[0].txRef,
      receivedDate: (rec.receivedDate || '').trim() || matched[0].receivedDate,
      projectCode: rec.projectCode,
      receipts: matched,
    });
  };

  const scopedMaterials = useMemo(
    () =>
      filterMaterialsByProject({
        stockItems,
        selectedProjectId,
        purchaseOrders,
        stockReceipts,
        inventoryBalances,
      }),
    [stockItems, selectedProjectId, purchaseOrders, stockReceipts, inventoryBalances]
  );

  const filteredMaterials = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return scopedMaterials;
    return scopedMaterials.filter(
      (m) =>
        m.itemCode.toLowerCase().includes(q) ||
        cleanItemDescription(m.itemDescription).toLowerCase().includes(q) ||
        m.department.toLowerCase().includes(q) ||
        m.manufacturer.toLowerCase().includes(q)
    );
  }, [scopedMaterials, searchQuery]);

  const activeRows =
    activeTab === 'register' ? scopedPOs : activeTab === 'receipts' ? scopedReceipts : filteredMaterials;

  const safePage = useMemo(
    () => clampPageNumber(page, activeRows.length, pageSize),
    [page, activeRows.length, pageSize]
  );

  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return activeRows.slice(start, start + pageSize);
  }, [activeRows, safePage, pageSize]);

  // Active project serial helpers (strictly derived from live active PO records)
  const getProjectActiveSerials = (projectId: string): number[] =>
    purchaseOrders
      .filter((p) => p.projectId === projectId)
      .map((p) => Number(p.serialNo))
      .filter((n) => Number.isInteger(n) && n >= 1);

  const localMaxPoSerial = useMemo(() => {
    const scoped =
      selectedProjectId !== 'ALL'
        ? purchaseOrders.filter((p) => p.projectId === selectedProjectId)
        : purchaseOrders;
    return scoped.length > 0 ? Math.max(...scoped.map((p) => Number(p.serialNo) || 0)) : 0;
  }, [purchaseOrders, selectedProjectId]);
  const nextPoSerial = localMaxPoSerial + 1;
  const nextReceiptSerial = useMemo(
    () => (stockReceipts.length > 0 ? Math.max(...stockReceipts.map((r) => r.serialNo)) + 1 : 1),
    [stockReceipts]
  );

  // =========================================================================
  // CREATE PO / STOCK UPDATE FORM STATE & ATOMIC SERIAL RESERVATION
  // =========================================================================
  const defaultPrj =
    selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '';

  const [poSerialStatus, setPoSerialStatus] = useState<'idle' | 'reserving' | 'ready' | 'error'>('idle');
  const [poSerialLeaseId, setPoSerialLeaseId] = useState<string | null>(null);
  const [poSerialError, setPoSerialError] = useState<string | null>(null);
  const [suggestedPoSerial, setSuggestedPoSerial] = useState<number>(0);
  const [poSerialInput, setPoSerialInput] = useState<string>('');
  const createPoOpenRef = useRef(false);
  const poLeaseRef = useRef<string | null>(null);
  const poLeaseProjectRef = useRef<string>('');
  const poReserveReqSeqRef = useRef(0);
  const actorRef = useRef<{ uid: string; displayName: string; email: string } | null>(null);

  useEffect(() => {
    actorRef.current = profile
      ? actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email }
      : null;
  }, [profile, actorInfo]);

  useEffect(() => {
    createPoOpenRef.current = createPoOpen;
  }, [createPoOpen]);

  useEffect(() => {
    poLeaseRef.current = poSerialLeaseId;
  }, [poSerialLeaseId]);

  const [poForm, setPoForm] = useState({
    serialNo: 0,
    projectId: defaultPrj,
    itemCode: '',
    itemDescription: '',
    department: effectiveSettings.departments[0] || 'HVAC',
    manufacturer: effectiveSettings.manufacturers[0] || '',
    relevantSystem: '',
    msrNo: '',
    poDate: getTodayISO(),
    poNumber: '',
    supplierName: effectiveSettings.suppliers[0] || '',
    uom: effectiveSettings.uoms[0] || 'PCS',
    unitPrice: '',
    poOrderQty: '',
    vatRate: String(effectiveSettings.defaultVatPercent ?? 15),
    confirmReceiptNow: true,
    dnNumber: '',
    receivedDate: getTodayISO(),
    initialStockInQty: '',
    expiryDate: '',
    remarks: '',
    allowOverReceive: false,
  });
  const [poDocFiles, setPoDocFiles] = useState<File[]>([]);
  const [dnDocFiles, setDnDocFiles] = useState<File[]>([]);
  const [poMtcFiles, setPoMtcFiles] = useState<File[]>([]);
  const [poVatFiles, setPoVatFiles] = useState<File[]>([]);

  const uploadCategoryFiles = async (params: {
    actor: ActorInfo;
    files: File[];
    category: DocumentCategory;
    label: string;
    project: { id: string; projectCode: string; projectName?: string };
    itemCode?: string;
    itemDescription?: string;
    poNumber?: string;
    dnNumber?: string;
    supplierName?: string;
    recordId?: string;
    notes: string;
  }): Promise<number> => {
    let saved = 0;
    for (let i = 0; i < params.files.length; i++) {
      const file = params.files[i];
      setUploadStatus(`Optimizing & uploading ${params.label} file ${i + 1}/${params.files.length}...`);
      const docRes = await uploadErpDocument(
        params.actor,
        {
          file,
          category: params.category,
          projectId: params.project.id,
          projectCode: params.project.projectCode,
          projectName: params.project.projectName,
          itemCode: params.itemCode,
          itemDescription: params.itemDescription,
          poNumber: params.poNumber,
          dnNumber: params.dnNumber,
          supplierName: params.supplierName,
          recordId: params.recordId,
          notes: params.notes,
          allowReplace: isAdmin,
          attachmentMode: 'additional',
        },
        undefined,
        (info) =>
          setUploadStatus(
            `${params.label} file ${i + 1}/${params.files.length}: ${info.message} (${info.percent}%)${
              info.compressionPercent ? ` [-${info.compressionPercent}%]` : ''
            }`
          )
      );
      saved += docRes.spaceSavedBytes || 0;
    }
    return saved;
  };

  const releaseSinglePoLeaseIfAny = () => {
    const activeLease = poLeaseRef.current;
    const leaseProj = poLeaseProjectRef.current;
    if (!activeLease || !profile) return;
    poLeaseRef.current = null;
    poLeaseProjectRef.current = '';
    setPoSerialLeaseId(null);
    const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
    releasePoSerialReservation(actor, activeLease, leaseProj || undefined).catch(() => {});
  };

  const reserveSinglePoSerial = (targetProjectId?: string) => {
    if (!profile) return;
    const projId = (targetProjectId ?? poForm.projectId) || defaultPrj;
    releaseSinglePoLeaseIfAny();
    setPoSerialError(null);

    if (!projId) {
      setPoSerialStatus('ready');
      setSuggestedPoSerial(0);
      setPoSerialInput('');
      setPoForm((prev) => ({ ...prev, serialNo: 0 }));
      return;
    }

    const projectSerials = getProjectActiveSerials(projId);
    const nextSerial = getMaxActivePoSerial(projectSerials) + 1;
    poLeaseRef.current = null;
    poLeaseProjectRef.current = projId;
    setPoSerialLeaseId(null);
    setSuggestedPoSerial(nextSerial);
    setPoSerialInput(String(nextSerial));
    setPoForm((prev) => ({ ...prev, serialNo: nextSerial }));
    setPoSerialStatus('ready');
  };

  const closeCreatePoModal = () => {
    createPoOpenRef.current = false;
    poReserveReqSeqRef.current += 1;
    releaseSinglePoLeaseIfAny();
    setPoSerialStatus('idle');
    setPoSerialError(null);
    setSuggestedPoSerial(0);
    setPoSerialInput('');
    setCreatePoOpen(false);
  };

  const openCreatePoModal = () => {
    const targetProjId =
      selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '';
    const autoCode = generateNextItemCode(stockItems.map((i) => i.itemCode));
    setPoForm({
      serialNo: 0,
      projectId: targetProjId,
      itemCode: autoCode,
      itemDescription: '',
      department: effectiveSettings.departments[0] || 'HVAC',
      manufacturer: effectiveSettings.manufacturers[0] || '',
      relevantSystem: '',
      msrNo: '',
      poDate: getTodayISO(),
      poNumber: '',
      supplierName: effectiveSettings.suppliers[0] || '',
      uom: effectiveSettings.uoms[0] || 'PCS',
      unitPrice: '',
      poOrderQty: '',
      vatRate: String(effectiveSettings.defaultVatPercent ?? 15),
      confirmReceiptNow: true,
      dnNumber: '',
      receivedDate: getTodayISO(),
      initialStockInQty: '',
      expiryDate: '',
      remarks: '',
      allowOverReceive: false,
    });
    setPoDocFiles([]);
    setDnDocFiles([]);
    setPoMtcFiles([]);
    setPoVatFiles([]);
    createPoOpenRef.current = true;
    setCreatePoOpen(true);
    void reserveSinglePoSerial(targetProjId);
  };

  const singlePoSerialValidation = useMemo(() => {
    if (!poForm.projectId) {
      return { valid: false as const, error: 'Select a valid project.' };
    }
    return validateRequestedPoSerial({
      requestedSerial: poSerialInput,
      activeSerials: getProjectActiveSerials(poForm.projectId),
      otherActiveLeases: {},
    });
  }, [poSerialInput, poForm.projectId, purchaseOrders]);

  const resolveSupplierForItem = (itemCode: string, projectId?: string): string => {
    const code = itemCode.trim().toUpperCase();
    if (!code) return '';

    const sortPoNewest = (a: PurchaseOrderLine, b: PurchaseOrderLine) =>
      (b.poDate || '').localeCompare(a.poDate || '') || Number(b.serialNo) - Number(a.serialNo);
    const sortRecNewest = (a: StockReceipt, b: StockReceipt) =>
      (b.receivedDate || '').localeCompare(a.receivedDate || '') || Number(b.serialNo) - Number(a.serialNo);

    const poMatches = purchaseOrders
      .filter((po) => canAccessProject(po.projectId) && po.itemCode.trim().toUpperCase() === code && po.supplierName?.trim())
      .sort(sortPoNewest);
    if (projectId) {
      const sameProjPo = poMatches.find((po) => po.projectId === projectId);
      if (sameProjPo) return sameProjPo.supplierName.trim();
    }
    if (poMatches[0]) return poMatches[0].supplierName.trim();

    const recMatches = stockReceipts
      .filter((r) => canAccessProject(r.projectId) && r.itemCode.trim().toUpperCase() === code && r.supplierName?.trim())
      .sort(sortRecNewest);
    if (projectId) {
      const sameProjRec = recMatches.find((r) => r.projectId === projectId);
      if (sameProjRec) return sameProjRec.supplierName.trim();
    }
    if (recMatches[0]) return recMatches[0].supplierName.trim();

    const balMatches = inventoryBalances.filter(
      (b) => canAccessProject(b.projectId) && b.itemCode.trim().toUpperCase() === code && b.supplierName?.trim()
    );
    if (projectId) {
      const sameProjBal = balMatches.find((b) => b.projectId === projectId);
      if (sameProjBal) return sameProjBal.supplierName.trim();
    }
    if (balMatches[0]) return balMatches[0].supplierName.trim();

    return '';
  };

  const supplierOptions = useMemo(() => {
    const set = new Set<string>(effectiveSettings.suppliers.filter(Boolean));
    purchaseOrders.forEach((po) => {
      if (canAccessProject(po.projectId) && po.supplierName?.trim()) {
        set.add(po.supplierName.trim());
      }
    });
    stockReceipts.forEach((rec) => {
      if (canAccessProject(rec.projectId) && rec.supplierName?.trim()) {
        set.add(rec.supplierName.trim());
      }
    });
    return Array.from(set);
  }, [effectiveSettings.suppliers, purchaseOrders, stockReceipts, profile]);

  const masterItemSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const list: { itemCode: string; itemDescription: string }[] = [];
    scopedMaterials.forEach((m) => {
      const code = m.itemCode.trim().toUpperCase();
      if (code && !seen.has(code)) {
        seen.add(code);
        list.push({ itemCode: m.itemCode, itemDescription: cleanItemDescription(m.itemDescription) });
      }
    });
    scopedPOs.forEach((po) => {
      const code = po.itemCode.trim().toUpperCase();
      if (code && !seen.has(code)) {
        seen.add(code);
        list.push({ itemCode: po.itemCode, itemDescription: cleanItemDescription(po.itemDescription) });
      }
    });
    return list;
  }, [scopedMaterials, scopedPOs]);

  const handleSelectExistingItemForPO = (itemCode: string) => {
    const code = itemCode.trim().toUpperCase();
    const found = stockItems.find((i) => i.itemCode.trim().toUpperCase() === code);
    const matchedSupplier = resolveSupplierForItem(code, poForm.projectId);
    const fallbackPo =
      purchaseOrders.find((p) => canAccessProject(p.projectId) && p.projectId === poForm.projectId && p.itemCode.trim().toUpperCase() === code) ||
      purchaseOrders.find((p) => canAccessProject(p.projectId) && p.itemCode.trim().toUpperCase() === code);

    if (found) {
      setPoForm((prev) => ({
        ...prev,
        itemCode: found.itemCode,
        itemDescription: cleanItemDescription(found.itemDescription),
        department: found.department,
        manufacturer: found.manufacturer,
        relevantSystem: found.relevantSystem,
        uom: found.uom,
        supplierName: matchedSupplier || prev.supplierName,
      }));
    } else if (fallbackPo || matchedSupplier) {
      setPoForm((prev) => ({
        ...prev,
        itemCode,
        ...(fallbackPo
          ? {
              itemDescription: cleanItemDescription(fallbackPo.itemDescription),
              department: fallbackPo.department || prev.department,
              manufacturer: fallbackPo.manufacturer || prev.manufacturer,
              relevantSystem: fallbackPo.relevantSystem || prev.relevantSystem,
              uom: fallbackPo.uom || prev.uom,
            }
          : {}),
        supplierName: matchedSupplier || prev.supplierName,
      }));
    } else {
      setPoForm((prev) => ({ ...prev, itemCode }));
    }
  };

  const livePoCalc = useMemo(() => {
    const price = Number(poForm.unitPrice) || 0;
    const orderQty = Number(poForm.poOrderQty) || 0;
    const stockIn = poForm.confirmReceiptNow ? Number(poForm.initialStockInQty) || 0 : 0;
    const vatRate = Number(poForm.vatRate) || 0;
    const totalAmount = round2(price * orderQty);
    const vatAmount = round2(totalAmount * (vatRate / 100));
    const grandTotalAmount = round2(totalAmount + vatAmount);
    const remaining = round2(orderQty - stockIn);
    const status: POStatus =
      stockIn <= 0 ? 'Pending' : remaining <= 0 ? 'Fully Received' : 'Partially Received';
    return { totalAmount, vatAmount, grandTotalAmount, remaining, status };
  }, [poForm]);

  const handleCreatePoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (poSerialStatus === 'reserving' || poSerialStatus === 'error') {
      showToast('error', 'Serial No. Not Ready', 'Wait for PO Serial No. calculation or click Retry.');
      return;
    }
    if (!singlePoSerialValidation.valid) {
      showToast('error', 'Invalid PO Serial No.', singlePoSerialValidation.error);
      return;
    }
    const requestedSerial = singlePoSerialValidation.serialNo;
    const project = accessibleProjects.find((p) => p.id === poForm.projectId);
    if (!project) {
      showToast('error', 'Project Required', 'Select a valid project before saving.');
      return;
    }
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const cleanCode = poForm.itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      const existsInMaster = stockItems.some((i) => i.itemCode.toUpperCase() === cleanCode);
      if (!existsInMaster) {
        await createStockItem(
          actor,
          {
            projectId: project.id,
            itemCode: cleanCode,
            itemDescription: poForm.itemDescription.trim(),
            department: poForm.department,
            manufacturer: poForm.manufacturer,
            relevantSystem: poForm.relevantSystem.trim() || 'General MEP',
            uom: poForm.uom,
            defaultReorderLevel: 10,
          }
        );
      }

      const activeLeaseId = poLeaseRef.current || undefined;
      const projectSerials = getProjectActiveSerials(project.id);
      const res = await createPurchaseOrderAndOptionalReceipt(
        actor,
        {
          serialNo: requestedSerial,
          localMaxSerial: getMaxActivePoSerial(projectSerials),
          reservationLeaseId: activeLeaseId,
          projectId: project.id,
          projectCode: project.projectCode,
          itemCode: cleanCode,
          itemDescription: poForm.itemDescription,
          department: poForm.department,
          manufacturer: poForm.manufacturer,
          relevantSystem: poForm.relevantSystem || 'General MEP',
          msrNo: poForm.msrNo,
          poDate: poForm.poDate,
          poNumber: poForm.poNumber,
          supplierName: poForm.supplierName,
          uom: poForm.uom,
          unitPrice: Number(poForm.unitPrice) || 0,
          poOrderQty: Number(poForm.poOrderQty) || 0,
          vatRate: Number(poForm.vatRate) || 15,
          initialStockInQty: Number(poForm.initialStockInQty) || 0,
          dnNumber: poForm.dnNumber,
          receivedDate: poForm.receivedDate,
          expiryDate: poForm.expiryDate,
          remarks: poForm.remarks,
          confirmReceiptNow: poForm.confirmReceiptNow,
          allowOverReceive: isAdmin && poForm.allowOverReceive,
        },
        nextReceiptSerial
      );
      poLeaseRef.current = null;
      poLeaseProjectRef.current = '';
      setPoSerialLeaseId(null);
      setPoSerialStatus('idle');

      let uploadWarning: string | null = null;
      let totalSavedBytes = 0;
      try {
        if (poDocFiles.length > 0) {
          totalSavedBytes += await uploadCategoryFiles({
            actor,
            files: poDocFiles,
            category: 'PURCHASE_ORDER',
            label: 'PO',
            project,
            itemCode: cleanCode,
            itemDescription: cleanItemDescription(poForm.itemDescription),
            poNumber: poForm.poNumber,
            supplierName: poForm.supplierName,
            recordId: res.poLineId,
            notes: 'Original PO document',
          });
        }
        if (poForm.confirmReceiptNow && dnDocFiles.length > 0 && res.receiptId) {
          totalSavedBytes += await uploadCategoryFiles({
            actor,
            files: dnDocFiles,
            category: 'DELIVERY_NOTE',
            label: 'DN',
            project,
            itemCode: cleanCode,
            itemDescription: cleanItemDescription(poForm.itemDescription),
            poNumber: poForm.poNumber,
            dnNumber: poForm.dnNumber,
            supplierName: poForm.supplierName,
            recordId: res.receiptId,
            notes: 'Delivery Note attachment',
          });
        }
        if (poMtcFiles.length > 0) {
          totalSavedBytes += await uploadCategoryFiles({
            actor,
            files: poMtcFiles,
            category: 'MTC',
            label: 'MTC',
            project,
            itemCode: cleanCode,
            itemDescription: cleanItemDescription(poForm.itemDescription),
            poNumber: poForm.poNumber,
            dnNumber: poForm.confirmReceiptNow ? poForm.dnNumber : '',
            supplierName: poForm.supplierName,
            recordId: poForm.confirmReceiptNow && res.receiptId ? res.receiptId : res.poLineId,
            notes: 'Material Test Certificate (MTC)',
          });
        }
        if (poVatFiles.length > 0) {
          totalSavedBytes += await uploadCategoryFiles({
            actor,
            files: poVatFiles,
            category: 'SUPPLIER_VAT_INVOICE',
            label: 'VAT Invoice',
            project,
            itemCode: cleanCode,
            itemDescription: cleanItemDescription(poForm.itemDescription),
            poNumber: poForm.poNumber,
            dnNumber: poForm.confirmReceiptNow ? poForm.dnNumber : '',
            supplierName: poForm.supplierName,
            recordId: poForm.confirmReceiptNow && res.receiptId ? res.receiptId : res.poLineId,
            notes: 'Supplier VAT Invoice',
          });
        }
      } catch (uploadErr) {
        uploadWarning = uploadErr instanceof Error ? uploadErr.message : 'Unable to upload attachment.';
      }

      if (uploadWarning) {
        showToast(
          'info',
          'PO Saved — Attachment Warning',
          `${poForm.poNumber} (Serial #${res.assignedSerialNo}) was saved to Firestore, but attachment upload had an issue: ${uploadWarning}`
        );
      } else {
        const savedSuffix = totalSavedBytes > 0 ? ` Attachment compression saved ${formatFileSize(totalSavedBytes)}.` : '';
        showToast(
          'success',
          poForm.confirmReceiptNow ? 'PO & Stock IN Confirmed' : 'Purchase Order Logged',
          `${poForm.poNumber} saved with Serial No. ${res.assignedSerialNo} and inventory synchronized.${savedSuffix}`
        );
      }
      createPoOpenRef.current = false;
      setCreatePoOpen(false);
    } catch (err) {
      showToast('error', 'Save Failed', err instanceof Error ? err.message : 'Unable to save Purchase Order.');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // MULTI-MATERIAL PURCHASE ORDER BUILDER
  // =========================================================================
  interface MultiPoLineDraft {
    itemCode: string;
    itemDescription: string;
    department: string;
    manufacturer: string;
    relevantSystem: string;
    uom: string;
    unitPrice: string;
    poOrderQty: string;
    expiryDate: string;
    remarks: string;
  }

  const [multiPoHeader, setMultiPoHeader] = useState({
    projectId: defaultPrj,
    poNumber: '',
    poDate: getTodayISO(),
    msrNo: '',
    supplierName: effectiveSettings.suppliers[0] || '',
    vatRate: String(effectiveSettings.defaultVatPercent ?? 15),
    remarks: '',
  });
  const [multiPoSupplierTouched, setMultiPoSupplierTouched] = useState(false);
  const [multiPoLines, setMultiPoLines] = useState<MultiPoLineDraft[]>([]);
  const [multiPoDocFiles, setMultiPoDocFiles] = useState<File[]>([]);
  const [multiMtcFiles, setMultiMtcFiles] = useState<File[]>([]);
  const [multiVatFiles, setMultiVatFiles] = useState<File[]>([]);
  const [multiPoSerialStatus, setMultiPoSerialStatus] = useState<'idle' | 'reserving' | 'ready' | 'error'>('idle');
  const [multiPoSuggestedStart, setMultiPoSuggestedStart] = useState<number>(0);
  const [multiPoStartSerial, setMultiPoStartSerial] = useState<number>(0);
  const [multiPoStartSerialInput, setMultiPoStartSerialInput] = useState<string>('');
  const [multiPoSerialError, setMultiPoSerialError] = useState<string | null>(null);
  const multiPoOpenRef = useRef(false);
  const multiPoLeaseRef = useRef<string | null>(null);
  const multiPoLeaseProjectRef = useRef<string>('');
  const multiPoReserveReqSeqRef = useRef(0);

  useEffect(() => {
    multiPoOpenRef.current = multiPoOpen;
  }, [multiPoOpen]);

  const releaseMultiPoLeaseIfAny = () => {
    const activeLease = multiPoLeaseRef.current;
    const leaseProj = multiPoLeaseProjectRef.current;
    if (!activeLease || !profile) return;
    multiPoLeaseRef.current = null;
    multiPoLeaseProjectRef.current = '';
    const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
    releasePoSerialReservation(actor, activeLease, leaseProj || undefined).catch(() => {});
  };

  const reserveMultiPoSerial = (targetProjectId?: string) => {
    if (!profile) return;
    const projId = (targetProjectId ?? multiPoHeader.projectId) || defaultPrj;
    releaseMultiPoLeaseIfAny();
    setMultiPoSerialError(null);

    if (!projId) {
      setMultiPoSerialStatus('ready');
      setMultiPoSuggestedStart(0);
      setMultiPoStartSerial(0);
      setMultiPoStartSerialInput('');
      return;
    }

    const projectSerials = getProjectActiveSerials(projId);
    const nextStart = getMaxActivePoSerial(projectSerials) + 1;
    multiPoLeaseRef.current = null;
    multiPoLeaseProjectRef.current = projId;
    setMultiPoSuggestedStart(nextStart);
    setMultiPoStartSerial(nextStart);
    setMultiPoStartSerialInput(String(nextStart));
    setMultiPoSerialStatus('ready');
  };

  const closeMultiPoModal = () => {
    multiPoOpenRef.current = false;
    multiPoReserveReqSeqRef.current += 1;
    releaseMultiPoLeaseIfAny();
    setMultiPoSerialStatus('idle');
    setMultiPoSerialError(null);
    setMultiPoSuggestedStart(0);
    setMultiPoStartSerial(0);
    setMultiPoStartSerialInput('');
    setMultiPoOpen(false);
  };

  useEffect(() => {
    return () => {
      const singleLease = poLeaseRef.current;
      const singleProj = poLeaseProjectRef.current;
      const multiLease = multiPoLeaseRef.current;
      const multiProj = multiPoLeaseProjectRef.current;
      const actor = actorRef.current;
      if (actor) {
        if (singleLease) {
          poLeaseRef.current = null;
          poLeaseProjectRef.current = '';
          releasePoSerialReservation(actor, singleLease, singleProj || undefined).catch(() => {});
        }
        if (multiLease) {
          multiPoLeaseRef.current = null;
          multiPoLeaseProjectRef.current = '';
          releasePoSerialReservation(actor, multiLease, multiProj || undefined).catch(() => {});
        }
      }
    };
  }, []);

  useEffect(() => {
    const nextProjectId =
      selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '';
    const nextVat = String(effectiveSettings.defaultVatPercent ?? 15);
    setPage(1);
    closeCreatePoModal();
    closeMultiPoModal();
    setBatchReceiveOpen(false);
    setReceiveTarget(null);
    setEditPoTarget(null);
    setEditReceiptTarget(null);
    setDeletePoTarget(null);
    setDeleteReceiptTarget(null);
    setDeleteMaterialTarget(null);
    setHistoryPoTarget(null);
    setDocModalState(null);
    setPrintReceipt(null);
    setConsolidatedGrnTarget(null);
    setSelectedConsolidatedGrnKey('');
    setImportOpen(false);
    setMaterialModalOpen(false);
    setEditMaterialTarget(null);
    setPoForm((prev) => ({
      ...prev,
      projectId: nextProjectId,
      vatRate: nextVat,
    }));
    setMultiPoHeader((prev) => ({
      ...prev,
      projectId: nextProjectId,
      vatRate: nextVat,
    }));
  }, [selectedProjectId, accessibleProjects, effectiveSettings.defaultVatPercent]);

  const openMultiPoModal = () => {
    const targetProjId =
      selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '';
    const autoCode = generateNextItemCode(stockItems.map((i) => i.itemCode));
    setMultiPoHeader({
      projectId: targetProjId,
      poNumber: '',
      poDate: getTodayISO(),
      msrNo: '',
      supplierName: effectiveSettings.suppliers[0] || '',
      vatRate: String(effectiveSettings.defaultVatPercent ?? 15),
      remarks: '',
    });
    setMultiPoSupplierTouched(false);
    setMultiPoLines([
      {
        itemCode: autoCode,
        itemDescription: '',
        department: effectiveSettings.departments[0] || 'HVAC',
        manufacturer: effectiveSettings.manufacturers[0] || '',
        relevantSystem: 'General MEP',
        uom: effectiveSettings.uoms[0] || 'PCS',
        unitPrice: '',
        poOrderQty: '',
        expiryDate: '',
        remarks: '',
      },
    ]);
    setMultiPoDocFiles([]);
    setMultiMtcFiles([]);
    setMultiVatFiles([]);
    multiPoOpenRef.current = true;
    setMultiPoOpen(true);
    void reserveMultiPoSerial(targetProjId);
  };

  const multiPoBatchValidation = useMemo(() => {
    if (!multiPoHeader.projectId) {
      return { valid: false as const, error: 'Select a valid project.' };
    }
    const parsed = parsePositivePoSerial(multiPoStartSerialInput);
    if (parsed === null) {
      return {
        valid: false as const,
        error: 'Starting PO Serial No. must be a positive whole integer (1, 2, 3...).',
      };
    }
    return computeSequentialPoSerialBatch({
      startSerial: parsed,
      count: Math.max(1, multiPoLines.length),
      activeSerials: getProjectActiveSerials(multiPoHeader.projectId),
      otherActiveLeases: {},
    });
  }, [multiPoStartSerialInput, multiPoLines.length, multiPoHeader.projectId, purchaseOrders]);

  const addMultiPoLine = () => {
    const nextCode = generateNextItemCode([
      ...stockItems.map((i) => i.itemCode),
      ...multiPoLines.map((l) => l.itemCode),
    ]);
    setMultiPoLines((prev) => [
      ...prev,
      {
        itemCode: nextCode,
        itemDescription: '',
        department: effectiveSettings.departments[0] || 'HVAC',
        manufacturer: effectiveSettings.manufacturers[0] || '',
        relevantSystem: 'General MEP',
        uom: effectiveSettings.uoms[0] || 'PCS',
        unitPrice: '',
        poOrderQty: '',
        expiryDate: '',
        remarks: '',
      },
    ]);
  };

  const handleMultiPoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    if (multiPoSerialStatus === 'reserving' || multiPoSerialStatus === 'error') {
      showToast('error', 'Serial No. Not Ready', 'Wait for starting Serial No. calculation or click Retry.');
      return;
    }
    if (!multiPoBatchValidation.valid) {
      showToast('error', 'Invalid PO Serial Range', multiPoBatchValidation.error);
      return;
    }
    const chosenStartSerial = multiPoBatchValidation.serials[0];
    const project = accessibleProjects.find((p) => p.id === multiPoHeader.projectId);
    if (!project) {
      showToast('error', 'Project Required', 'Select a valid project.');
      return;
    }
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      for (const line of multiPoLines) {
        const cleanCode = line.itemCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '-');
        if (!stockItems.some((i) => i.itemCode.toUpperCase() === cleanCode)) {
          await createStockItem(actor, {
            projectId: project.id,
            itemCode: cleanCode,
            itemDescription: line.itemDescription.trim(),
            department: line.department,
            manufacturer: line.manufacturer,
            relevantSystem: line.relevantSystem.trim() || 'General MEP',
            uom: line.uom,
            defaultReorderLevel: 10,
          });
        }
      }

      const activeMultiLease = multiPoLeaseRef.current || undefined;
      const projectSerials = getProjectActiveSerials(project.id);
      const result = await createMultiMaterialPurchaseOrder({
        actor,
        projectId: project.id,
        projectCode: project.projectCode,
        poNumber: multiPoHeader.poNumber,
        poDate: multiPoHeader.poDate,
        msrNo: multiPoHeader.msrNo,
        supplierName: multiPoHeader.supplierName,
        vatRate: Number(multiPoHeader.vatRate) || 15,
        remarks: multiPoHeader.remarks,
        lines: multiPoLines.map((l) => ({
          itemCode: l.itemCode,
          itemDescription: l.itemDescription,
          department: l.department,
          manufacturer: l.manufacturer,
          relevantSystem: l.relevantSystem,
          uom: l.uom,
          unitPrice: Number(l.unitPrice) || 0,
          poOrderQty: Number(l.poOrderQty) || 0,
          expiryDate: l.expiryDate,
          remarks: l.remarks,
        })),
        startPoSerial: chosenStartSerial,
        reservationLeaseId: activeMultiLease,
        localMaxSerial: getMaxActivePoSerial(projectSerials),
        knownActiveSerials: projectSerials,
      });
      multiPoLeaseRef.current = null;
      multiPoLeaseProjectRef.current = '';
      setMultiPoSerialStatus('idle');

      let uploadWarning: string | null = null;
      let totalSavedBytes = 0;
      if (multiPoDocFiles.length > 0 || multiMtcFiles.length > 0 || multiVatFiles.length > 0) {
        const multiItemCodes = multiPoLines.map((l) => l.itemCode).join(', ');
        const multiItemDesc =
          multiPoLines.length === 1
            ? cleanItemDescription(multiPoLines[0].itemDescription)
            : `${multiPoLines.length} materials under PO ${multiPoHeader.poNumber}`;
        try {
          if (multiPoDocFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: multiPoDocFiles,
              category: 'PURCHASE_ORDER',
              label: 'PO',
              project,
              itemCode: multiItemCodes,
              itemDescription: multiItemDesc,
              poNumber: multiPoHeader.poNumber,
              supplierName: multiPoHeader.supplierName,
              recordId: result.poLineIds[0],
              notes: `PO ${multiPoHeader.poNumber} (${multiPoLines.length} items)`,
            });
          }
          if (multiMtcFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: multiMtcFiles,
              category: 'MTC',
              label: 'MTC',
              project,
              itemCode: multiItemCodes,
              itemDescription: multiItemDesc,
              poNumber: multiPoHeader.poNumber,
              supplierName: multiPoHeader.supplierName,
              recordId: result.poLineIds[0],
              notes: `Material Test Certificate — PO ${multiPoHeader.poNumber}`,
            });
          }
          if (multiVatFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: multiVatFiles,
              category: 'SUPPLIER_VAT_INVOICE',
              label: 'VAT Invoice',
              project,
              itemCode: multiItemCodes,
              itemDescription: multiItemDesc,
              poNumber: multiPoHeader.poNumber,
              supplierName: multiPoHeader.supplierName,
              recordId: result.poLineIds[0],
              notes: `Supplier VAT Invoice — PO ${multiPoHeader.poNumber}`,
            });
          }
        } catch (uploadErr) {
          uploadWarning = uploadErr instanceof Error ? uploadErr.message : 'Unable to upload attachment.';
        }
      }

      const serialLabel =
        result.assignedSerials.length > 1
          ? `Serials #${result.assignedSerials[0]}–#${result.assignedSerials[result.assignedSerials.length - 1]}`
          : `Serial #${result.assignedSerials[0] ?? multiPoStartSerial}`;

      if (uploadWarning) {
        showToast(
          'info',
          'Multi-Material PO Saved — Attachment Warning',
          `PO ${multiPoHeader.poNumber} (${serialLabel}) created, but attachment upload had an issue: ${uploadWarning}`
        );
      } else {
        const savedSuffix = totalSavedBytes > 0 ? ` Compressed attachments saved ${formatFileSize(totalSavedBytes)}.` : '';
        showToast(
          'success',
          'Multi-Material PO Created',
          `PO ${multiPoHeader.poNumber} (${serialLabel}) created with ${multiPoLines.length} material line(s).${savedSuffix}`
        );
      }
      multiPoOpenRef.current = false;
      setMultiPoOpen(false);
    } catch (err) {
      showToast('error', 'PO Creation Failed', err instanceof Error ? err.message : 'Unable to create PO');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // PO AUTO-RETRIEVAL BATCH DELIVERY RECEIVING
  // =========================================================================
  const openPoGroups = useMemo(() => {
    const map = new Map<string, { key: string; poNumber: string; projectId: string; projectCode: string; supplierName: string; lines: PurchaseOrderLine[] }>();
    for (const po of purchaseOrders) {
      if (!canAccessProject(po.projectId)) continue;
      if (selectedProjectId !== 'ALL' && po.projectId !== selectedProjectId) continue;
      if (po.poStatus === 'Fully Received' && !isAdmin) continue;
      const key = `${po.projectId}__${po.poNumber.toUpperCase()}`;
      const existing = map.get(key);
      if (existing) {
        existing.lines.push(po);
      } else {
        map.set(key, {
          key,
          poNumber: po.poNumber,
          projectId: po.projectId,
          projectCode: po.projectCode,
          supplierName: po.supplierName,
          lines: [po],
        });
      }
    }
    return Array.from(map.values());
  }, [purchaseOrders, selectedProjectId, profile, isAdmin]);

  const [batchReceivePoKey, setBatchReceivePoKey] = useState('');
  const [batchDnNumber, setBatchDnNumber] = useState('');
  const [batchReceivedDate, setBatchReceivedDate] = useState(getTodayISO());
  const [batchRemarks, setBatchRemarks] = useState('');
  const [batchLineQtys, setBatchLineQtys] = useState<Record<string, string>>({});
  const [batchDnFiles, setBatchDnFiles] = useState<File[]>([]);
  const [batchMtcFiles, setBatchMtcFiles] = useState<File[]>([]);
  const [batchVatFiles, setBatchVatFiles] = useState<File[]>([]);

  const selectedPoGroup = useMemo(
    () => openPoGroups.find((g) => g.key === batchReceivePoKey) || null,
    [openPoGroups, batchReceivePoKey]
  );

  const openBatchReceiveModal = () => {
    const first = openPoGroups[0] || null;
    setBatchReceivePoKey(first?.key || '');
    setBatchDnNumber('');
    setBatchReceivedDate(getTodayISO());
    setBatchRemarks('');
    setBatchDnFiles([]);
    setBatchMtcFiles([]);
    setBatchVatFiles([]);
    const initialQtys: Record<string, string> = {};
    if (first) {
      for (const l of first.lines) {
        initialQtys[l.id] = l.remainingPoQty > 0 ? String(l.remainingPoQty) : '0';
      }
    }
    setBatchLineQtys(initialQtys);
    setBatchReceiveOpen(true);
  };

  const handleBatchReceivePoChange = (key: string) => {
    setBatchReceivePoKey(key);
    const grp = openPoGroups.find((g) => g.key === key);
    const nextQtys: Record<string, string> = {};
    if (grp) {
      for (const l of grp.lines) {
        nextQtys[l.id] = l.remainingPoQty > 0 ? String(l.remainingPoQty) : '0';
      }
    }
    setBatchLineQtys(nextQtys);
  };

  const handleBatchReceiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !selectedPoGroup) return;
    const linesToReceive = selectedPoGroup.lines.filter((l) => (Number(batchLineQtys[l.id]) || 0) > 0);
    if (linesToReceive.length === 0) {
      showToast('error', 'Quantities Required', 'Enter a positive Stock IN quantity for at least one material.');
      return;
    }
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      const projectName = accessibleProjects.find((p) => p.id === selectedPoGroup.projectId)?.projectName;
      let recSerial = nextReceiptSerial;
      let firstRecId = '';
      for (const line of linesToReceive) {
        const qty = Number(batchLineQtys[line.id]) || 0;
        const recId = await receiveMaterialAgainstPO({
          actor,
          poLineId: line.id,
          dnNumber: batchDnNumber,
          receivedDate: batchReceivedDate,
          stockInQty: qty,
          remarks: batchRemarks,
          nextReceiptSerial: recSerial++,
          allowOverReceive: isAdmin,
        });
        if (!firstRecId) firstRecId = recId;
      }

      let uploadWarning: string | null = null;
      let totalSavedBytes = 0;
      if (batchDnFiles.length > 0 || batchMtcFiles.length > 0 || batchVatFiles.length > 0) {
        const batchProject = {
          id: selectedPoGroup.projectId,
          projectCode: selectedPoGroup.projectCode,
          projectName,
        };
        const batchItemCodes = linesToReceive.map((l) => l.itemCode).join(', ');
        const batchItemDesc =
          linesToReceive.length === 1
            ? cleanItemDescription(linesToReceive[0].itemDescription)
            : `${linesToReceive.length} materials delivered`;
        try {
          if (batchDnFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: batchDnFiles,
              category: 'DELIVERY_NOTE',
              label: 'DN',
              project: batchProject,
              itemCode: batchItemCodes,
              itemDescription: batchItemDesc,
              poNumber: selectedPoGroup.poNumber,
              dnNumber: batchDnNumber,
              supplierName: selectedPoGroup.supplierName,
              recordId: firstRecId,
              notes: `DN ${batchDnNumber} (${linesToReceive.length} items)`,
            });
          }
          if (batchMtcFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: batchMtcFiles,
              category: 'MTC',
              label: 'MTC',
              project: batchProject,
              itemCode: batchItemCodes,
              itemDescription: batchItemDesc,
              poNumber: selectedPoGroup.poNumber,
              dnNumber: batchDnNumber,
              supplierName: selectedPoGroup.supplierName,
              recordId: firstRecId,
              notes: `Material Test Certificate — DN ${batchDnNumber}`,
            });
          }
          if (batchVatFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: batchVatFiles,
              category: 'SUPPLIER_VAT_INVOICE',
              label: 'VAT Invoice',
              project: batchProject,
              itemCode: batchItemCodes,
              itemDescription: batchItemDesc,
              poNumber: selectedPoGroup.poNumber,
              dnNumber: batchDnNumber,
              supplierName: selectedPoGroup.supplierName,
              recordId: firstRecId,
              notes: `Supplier VAT Invoice — DN ${batchDnNumber}`,
            });
          }
        } catch (uploadErr) {
          uploadWarning = uploadErr instanceof Error ? uploadErr.message : 'Unable to upload attachment.';
        }
      }

      if (uploadWarning) {
        showToast(
          'info',
          'Delivery Saved — Attachment Warning',
          `DN ${batchDnNumber} received, but attachment upload had an issue: ${uploadWarning}`
        );
      } else {
        const savedSuffix = totalSavedBytes > 0 ? ` Compressed DN saved ${formatFileSize(totalSavedBytes)}.` : '';
        showToast(
          'success',
          'Material Receipt Confirmed',
          `DN ${batchDnNumber} received ${linesToReceive.length} item(s) for PO ${selectedPoGroup.poNumber}.${savedSuffix}`
        );
      }
      setBatchReceiveOpen(false);
    } catch (err) {
      showToast('error', 'Receipt Failed', err instanceof Error ? err.message : 'Unable to receive delivery');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // RECEIVE SUBSEQUENT DELIVERY AGAINST EXISTING PO (ROW-LEVEL)
  // =========================================================================
  const [receiveForm, setReceiveForm] = useState({
    dnNumber: '',
    receivedDate: getTodayISO(),
    stockInQty: '',
    expiryDate: '',
    remarks: '',
    allowOverReceive: false,
  });
  const [receiveDnFiles, setReceiveDnFiles] = useState<File[]>([]);
  const [receiveMtcFiles, setReceiveMtcFiles] = useState<File[]>([]);
  const [receiveVatFiles, setReceiveVatFiles] = useState<File[]>([]);

  const openReceiveModal = (po: PurchaseOrderLine) => {
    setReceiveTarget(po);
    setReceiveForm({
      dnNumber: '',
      receivedDate: getTodayISO(),
      stockInQty: po.remainingPoQty > 0 ? String(po.remainingPoQty) : '',
      expiryDate: po.expiryDate || '',
      remarks: '',
      allowOverReceive: false,
    });
    setReceiveDnFiles([]);
    setReceiveMtcFiles([]);
    setReceiveVatFiles([]);
  };

  const handleReceiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget || !profile) return;
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      const projectName = accessibleProjects.find((p) => p.id === receiveTarget.projectId)?.projectName;
      const recId = await receiveMaterialAgainstPO({
        actor,
        poLineId: receiveTarget.id,
        dnNumber: receiveForm.dnNumber,
        receivedDate: receiveForm.receivedDate,
        stockInQty: Number(receiveForm.stockInQty) || 0,
        expiryDate: receiveForm.expiryDate,
        remarks: receiveForm.remarks,
        nextReceiptSerial,
        allowOverReceive: isAdmin && receiveForm.allowOverReceive,
      });

      let uploadWarning: string | null = null;
      let totalSavedBytes = 0;
      if (receiveDnFiles.length > 0 || receiveMtcFiles.length > 0 || receiveVatFiles.length > 0) {
        const recProject = {
          id: receiveTarget.projectId,
          projectCode: receiveTarget.projectCode,
          projectName,
        };
        const cleanRecDesc = cleanItemDescription(receiveTarget.itemDescription);
        try {
          if (receiveDnFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: receiveDnFiles,
              category: 'DELIVERY_NOTE',
              label: 'DN',
              project: recProject,
              itemCode: receiveTarget.itemCode,
              itemDescription: cleanRecDesc,
              poNumber: receiveTarget.poNumber,
              dnNumber: receiveForm.dnNumber,
              supplierName: receiveTarget.supplierName,
              recordId: recId,
              notes: 'Delivery Note attachment',
            });
          }
          if (receiveMtcFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: receiveMtcFiles,
              category: 'MTC',
              label: 'MTC',
              project: recProject,
              itemCode: receiveTarget.itemCode,
              itemDescription: cleanRecDesc,
              poNumber: receiveTarget.poNumber,
              dnNumber: receiveForm.dnNumber,
              supplierName: receiveTarget.supplierName,
              recordId: recId,
              notes: 'Material Test Certificate (MTC)',
            });
          }
          if (receiveVatFiles.length > 0) {
            totalSavedBytes += await uploadCategoryFiles({
              actor,
              files: receiveVatFiles,
              category: 'SUPPLIER_VAT_INVOICE',
              label: 'VAT Invoice',
              project: recProject,
              itemCode: receiveTarget.itemCode,
              itemDescription: cleanRecDesc,
              poNumber: receiveTarget.poNumber,
              dnNumber: receiveForm.dnNumber,
              supplierName: receiveTarget.supplierName,
              recordId: recId,
              notes: 'Supplier VAT Invoice',
            });
          }
        } catch (uploadErr) {
          uploadWarning = uploadErr instanceof Error ? uploadErr.message : 'Unable to upload attachment.';
        }
      }

      if (uploadWarning) {
        showToast(
          'info',
          'Delivery Saved — Attachment Warning',
          `DN ${receiveForm.dnNumber} saved, but attachment upload had an issue: ${uploadWarning}`
        );
      } else {
        const savedSuffix = totalSavedBytes > 0 ? ` Compressed DN saved ${formatFileSize(totalSavedBytes)}.` : '';
        showToast(
          'success',
          'Delivery Confirmed & Stock Updated',
          `DN ${receiveForm.dnNumber} received against PO ${receiveTarget.poNumber}.${savedSuffix}`
        );
      }
      setReceiveTarget(null);
    } catch (err) {
      showToast('error', 'Receipt Failed', err instanceof Error ? err.message : 'Unable to receive material.');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // EDIT CONFIRMED RECEIPT (GRN)
  // =========================================================================
  const [editRecForm, setEditRecForm] = useState({
    dnNumber: '',
    receivedDate: '',
    stockInQty: '',
    expiryDate: '',
    remarks: '',
    reason: '',
  });

  const openEditReceiptModal = (rec: StockReceipt) => {
    setEditReceiptTarget(rec);
    setEditRecForm({
      dnNumber: rec.dnNumber,
      receivedDate: rec.receivedDate,
      stockInQty: String(rec.stockInQty),
      expiryDate: rec.expiryDate || '',
      remarks: rec.remarks || '',
      reason: '',
    });
  };

  const handleEditReceiptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editReceiptTarget || !profile) return;
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      await updateStockReceipt({
        actor,
        receipt: editReceiptTarget,
        dnNumber: editRecForm.dnNumber,
        receivedDate: editRecForm.receivedDate,
        stockInQty: Number(editRecForm.stockInQty) || 0,
        expiryDate: editRecForm.expiryDate,
        remarks: editRecForm.remarks,
        reason: editRecForm.reason || 'Modified delivery receipt',
        allowOverReceive: isAdmin,
      });
      showToast('success', 'Receipt Updated', `DN ${editRecForm.dnNumber} updated and inventory recalculated.`);
      setEditReceiptTarget(null);
    } catch (err) {
      showToast('error', 'Receipt Edit Failed', err instanceof Error ? err.message : 'Unable to update receipt');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // EDIT / DELETE PO (ALL STOCK UPDATE FIELDS)
  // =========================================================================
  const [editPoForm, setEditPoForm] = useState({
    projectId: '',
    serialNo: '',
    itemCode: '',
    itemDescription: '',
    department: '',
    manufacturer: '',
    relevantSystem: '',
    msrNo: '',
    poDate: '',
    poNumber: '',
    dnNumber: '',
    receivedDate: '',
    supplierName: '',
    uom: '',
    unitPrice: '',
    poOrderQty: '',
    stockInQty: '',
    totalAmount: '',
    vatRate: '',
    vatAmount: '',
    grandTotalAmount: '',
    expiryDate: '',
    remarks: '',
    reason: '',
  });

  const openEditPoModal = (po: PurchaseOrderLine) => {
    setEditPoTarget(po);
    setEditPoForm({
      projectId: po.projectId,
      serialNo: String(po.serialNo),
      itemCode: po.itemCode,
      itemDescription: cleanItemDescription(po.itemDescription),
      department: po.department,
      manufacturer: po.manufacturer,
      relevantSystem: po.relevantSystem,
      msrNo: po.msrNo,
      poDate: po.poDate,
      poNumber: po.poNumber,
      dnNumber: po.lastDnNumber || '',
      receivedDate: po.lastReceivedDate || '',
      supplierName: po.supplierName,
      uom: po.uom,
      unitPrice: String(po.unitPrice),
      poOrderQty: String(po.poOrderQty),
      stockInQty: String(po.totalReceivedQty),
      totalAmount: String(po.totalAmount),
      vatRate: String(po.vatRate),
      vatAmount: String(po.vatAmount),
      grandTotalAmount: String(po.grandTotalAmount),
      expiryDate: po.expiryDate || '',
      remarks: po.remarks || '',
      reason: '',
    });
  };

  const updateEditPoPriceQtyVat = (field: 'unitPrice' | 'poOrderQty' | 'vatRate', rawVal: string) => {
    setEditPoForm((prev) => {
      const next = { ...prev, [field]: rawVal };
      const unitP = Number(next.unitPrice) || 0;
      const qty = Number(next.poOrderQty) || 0;
      const vatPct = Number(next.vatRate) || 0;
      const tot = round2(Math.max(0, unitP * qty));
      const vatAmt = round2(tot * (Math.max(0, vatPct) / 100));
      const grand = round2(tot + vatAmt);
      return {
        ...next,
        totalAmount: String(tot),
        vatAmount: String(vatAmt),
        grandTotalAmount: String(grand),
      };
    });
  };

  const updateEditPoTotalAmount = (rawTotal: string) => {
    setEditPoForm((prev) => {
      const tot = Math.max(0, Number(rawTotal) || 0);
      const qty = Number(prev.poOrderQty) || 0;
      const vatPct = Math.max(0, Number(prev.vatRate) || 0);
      const nextUnitPrice = qty > 0 ? round2(tot / qty) : Number(prev.unitPrice) || 0;
      const vatAmt = round2(tot * (vatPct / 100));
      const grand = round2(tot + vatAmt);
      return {
        ...prev,
        totalAmount: rawTotal,
        unitPrice: qty > 0 ? String(nextUnitPrice) : prev.unitPrice,
        vatAmount: String(vatAmt),
        grandTotalAmount: String(grand),
      };
    });
  };

  const updateEditPoVatAmount = (rawVatAmt: string) => {
    setEditPoForm((prev) => {
      const vatAmt = Math.max(0, Number(rawVatAmt) || 0);
      const tot = Math.max(0, Number(prev.totalAmount) || 0);
      const nextVatRate = tot > 0 ? round2((vatAmt / tot) * 100) : Number(prev.vatRate) || 0;
      const grand = round2(tot + vatAmt);
      return {
        ...prev,
        vatAmount: rawVatAmt,
        vatRate: tot > 0 ? String(nextVatRate) : prev.vatRate,
        grandTotalAmount: String(grand),
      };
    });
  };

  const updateEditPoGrandTotal = (rawGrand: string) => {
    setEditPoForm((prev) => {
      const grand = Math.max(0, Number(rawGrand) || 0);
      const vatPct = Math.max(0, Number(prev.vatRate) || 0);
      const qty = Number(prev.poOrderQty) || 0;
      const divisor = 1 + vatPct / 100;
      const tot = divisor > 0 ? round2(grand / divisor) : grand;
      const vatAmt = round2(grand - tot);
      const nextUnitPrice = qty > 0 ? round2(tot / qty) : Number(prev.unitPrice) || 0;
      return {
        ...prev,
        grandTotalAmount: rawGrand,
        totalAmount: String(tot),
        vatAmount: String(vatAmt),
        unitPrice: qty > 0 ? String(nextUnitPrice) : prev.unitPrice,
      };
    });
  };

  const handleEditPoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editPoTarget || !profile) return;
    let resolvedSerial: number | undefined;
    if (isSuperAdmin) {
      const parsedSerial = parsePositivePoSerial(editPoForm.serialNo);
      if (parsedSerial === null) {
        showToast('error', 'Invalid PO Serial No.', 'PO Serial No. must be a positive whole integer (1, 2, 3...).');
        return;
      }
      resolvedSerial = parsedSerial;
    }

    const selectedProject = accessibleProjects.find((p) => p.id === editPoForm.projectId);
    const resolvedProjectId = isSuperAdmin ? selectedProject?.id || editPoForm.projectId || editPoTarget.projectId : editPoTarget.projectId;
    const resolvedProjectCode = isSuperAdmin ? selectedProject?.projectCode || editPoTarget.projectCode : editPoTarget.projectCode;

    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      await updatePurchaseOrderLine(actor, editPoTarget, {
        projectId: resolvedProjectId,
        projectCode: resolvedProjectCode,
        ...(resolvedSerial !== undefined ? { serialNo: resolvedSerial } : {}),
        itemCode: editPoForm.itemCode,
        itemDescription: editPoForm.itemDescription,
        department: editPoForm.department,
        manufacturer: editPoForm.manufacturer,
        relevantSystem: editPoForm.relevantSystem,
        msrNo: editPoForm.msrNo,
        poDate: editPoForm.poDate,
        poNumber: editPoForm.poNumber,
        dnNumber: editPoForm.dnNumber,
        receivedDate: editPoForm.receivedDate,
        supplierName: editPoForm.supplierName,
        uom: editPoForm.uom,
        unitPrice: Number(editPoForm.unitPrice) || 0,
        poOrderQty: Number(editPoForm.poOrderQty) || 0,
        stockInQty: Number(editPoForm.stockInQty) || 0,
        vatRate: Number(editPoForm.vatRate) || 0,
        totalAmount: Number(editPoForm.totalAmount),
        vatAmount: Number(editPoForm.vatAmount),
        grandTotalAmount: Number(editPoForm.grandTotalAmount),
        expiryDate: editPoForm.expiryDate,
        remarks: editPoForm.remarks,
        nextReceiptSerial,
        reason: editPoForm.reason || 'Authorized full Stock Update modification',
      });
      showToast(
        'success',
        'Stock Update Record Saved',
        `${editPoForm.poNumber} · ${editPoForm.itemCode} updated and synced across modules.`
      );
      setEditPoTarget(null);
    } catch (err) {
      showToast('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update stock item');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  const handleDeletePoConfirm = async () => {
    if (!deletePoTarget || !profile) return;
    setSubmitting(true);
    try {
      await deletePurchaseOrderLine(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deletePoTarget,
        'Removed Purchase Order line'
      );
      showToast('success', 'Purchase Order Deleted', `${deletePoTarget.poNumber} removed.`);
      setDeletePoTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Cannot delete PO');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReceiptConfirm = async () => {
    if (!deleteReceiptTarget || !profile) return;
    setSubmitting(true);
    try {
      await deleteStockReceipt(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deleteReceiptTarget,
        `Deleted GRN Delivery Receipt DN ${deleteReceiptTarget.dnNumber}`
      );
      showToast(
        'success',
        'Delivery Receipt Deleted',
        `DN ${deleteReceiptTarget.dnNumber} deleted and PO/Inventory quantities recalculated.`
      );
      setDeleteReceiptTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete receipt');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteMaterialConfirm = async () => {
    if (!deleteMaterialTarget || !profile) return;
    setSubmitting(true);
    try {
      await deleteStockItem(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deleteMaterialTarget,
        `Deleted Master Material ${deleteMaterialTarget.itemCode}`
      );
      showToast('success', 'Material Deleted', `${deleteMaterialTarget.itemCode} removed from Master Material Register.`);
      setDeleteMaterialTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete material');
    } finally {
      setSubmitting(false);
    }
  };

  // =========================================================================
  // MASTER MATERIAL REGISTER MODAL
  // =========================================================================
  const [matForm, setMatForm] = useState({
    itemCode: '',
    itemDescription: '',
    department: effectiveSettings.departments[0] || 'HVAC',
    manufacturer: effectiveSettings.manufacturers[0] || '',
    relevantSystem: '',
    uom: effectiveSettings.uoms[0] || 'PCS',
    defaultReorderLevel: '10',
  });

  const openNewMaterialModal = () => {
    setEditMaterialTarget(null);
    setMatForm({
      itemCode: generateNextItemCode(stockItems.map((i) => i.itemCode)),
      itemDescription: '',
      department: effectiveSettings.departments[0] || 'HVAC',
      manufacturer: effectiveSettings.manufacturers[0] || '',
      relevantSystem: '',
      uom: effectiveSettings.uoms[0] || 'PCS',
      defaultReorderLevel: '10',
    });
    setMaterialModalOpen(true);
  };

  const openEditMaterialModal = (item: StockItem) => {
    setEditMaterialTarget(item);
    setMatForm({
      itemCode: item.itemCode,
      itemDescription: cleanItemDescription(item.itemDescription),
      department: item.department,
      manufacturer: item.manufacturer,
      relevantSystem: item.relevantSystem,
      uom: item.uom,
      defaultReorderLevel: String(item.defaultReorderLevel),
    });
    setMaterialModalOpen(true);
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSubmitting(true);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      if (editMaterialTarget) {
        await updateStockItem(actor, editMaterialTarget, {
          ...matForm,
          defaultReorderLevel: Number(matForm.defaultReorderLevel) || 0,
        });
        showToast('success', 'Material Updated', `${matForm.itemCode} updated in Master Register.`);
      } else {
        await createStockItem(actor, {
          ...matForm,
          projectId: selectedProjectId !== 'ALL' ? selectedProjectId : undefined,
          defaultReorderLevel: Number(matForm.defaultReorderLevel) || 0,
        });
        showToast('success', 'Material Registered', `${matForm.itemCode} added to Master Register.`);
      }
      setMaterialModalOpen(false);
    } catch (err) {
      showToast('error', 'Material Save Failed', err instanceof Error ? err.message : 'Unable to save material');
    } finally {
      setSubmitting(false);
    }
  };

  // =========================================================================
  // BULK IMPORT HANDLER
  // =========================================================================
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importSummary, setImportSummary] = useState<string | null>(null);

  const handleBulkImport = async () => {
    if (!importFile || !profile) return;
    setSubmitting(true);
    setImportSummary(null);
    try {
      const rows = await parseSpreadsheetFile(importFile);
      if (rows.length === 0) {
        showToast('error', 'Empty Spreadsheet', 'No data rows found in the uploaded file.');
        setSubmitting(false);
        return;
      }
      const importProjects =
        selectedProjectId !== 'ALL'
          ? accessibleProjects.filter((p) => p.id === selectedProjectId)
          : accessibleProjects;
      const result = await bulkImportStockUpdates({
        actor: actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        rows,
        projects: importProjects,
        existingItems: stockItems,
        existingPOs: purchaseOrders,
        defaultVatPercent: effectiveSettings.defaultVatPercent,
        startPoSerial: nextPoSerial,
        startRecSerial: nextReceiptSerial,
      });
      setImportSummary(
        `Imported: ${result.imported} · Skipped Duplicates: ${result.skippedDuplicates} · Errors: ${result.errors.length}${
          result.errors.length > 0 ? '\n' + result.errors.slice(0, 5).join('\n') : ''
        }`
      );
      showToast('success', 'Bulk Import Completed', `${result.imported} records imported.`);
    } catch (err) {
      showToast('error', 'Import Failed', err instanceof Error ? err.message : 'Unable to parse spreadsheet');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => {
              setActiveTab('register');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'register' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            PO &amp; Stock Update Register ({scopedPOs.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('receipts');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'receipts' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Confirmed Deliveries / GRN ({scopedReceipts.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('materials');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'materials' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Master Material Register ({scopedMaterials.length})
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
              placeholder="Search PO, DN, MSR, item, supplier..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg w-56 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {activeTab === 'register' && (
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'ALL' | POStatus);
                setPage(1);
              }}
              className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-700"
              aria-label="Filter by PO Status"
            >
              <option value="ALL">All PO Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Partially Received">Partially Received</option>
              <option value="Fully Received">Fully Received</option>
            </select>
          )}

          {canAddStockUpdate && (
            <>
              <button
                type="button"
                onClick={() => {
                  setImportFile(null);
                  setImportSummary(null);
                  setImportOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Bulk Import
              </button>

              {activeTab === 'materials' ? (
                <button
                  type="button"
                  onClick={openNewMaterialModal}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Register Material
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={openBatchReceiveModal}
                    disabled={openPoGroups.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <ClipboardCheck className="w-4 h-4" />
                    Receive by PO
                  </button>
                  <button
                    type="button"
                    onClick={openMultiPoModal}
                    disabled={accessibleProjects.length === 0}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Layers className="w-4 h-4" />
                    Multi-Material PO
                  </button>
                  <button
                    type="button"
                    onClick={openCreatePoModal}
                    disabled={accessibleProjects.length === 0}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Plus className="w-4 h-4" />
                    New Stock Update / PO
                  </button>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {/* TAB 1: 24-COLUMN STOCK UPDATE TABLE */}
      {activeTab === 'register' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="erp-table-scroll erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Project Code</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Code</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Description</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Department</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Manufacturer</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Materials Relevant System</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">MSR.NO</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Purchase Order Date</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Purchase Order No.</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">DN Number</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Received Date</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Supplier Name</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">UOM</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Unit Price</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">PO Order Qty</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Stock IN Qty</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Remaining PO Qty</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Total Amount</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">VAT ({effectiveSettings.defaultVatPercent}%)</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Grand Total Amount</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">PO Status</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Product Expiry Date</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Remarks</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap sticky right-0 z-30 bg-slate-900">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(pagedRows as PurchaseOrderLine[]).length === 0 ? (
                  <tr>
                    <td colSpan={25} className="px-4 py-12 text-center text-slate-500">
                      {accessibleProjects.length === 0
                        ? 'Create a project in Settings first, then log your first Purchase Order or Stock IN.'
                        : 'No Stock Update / Purchase Order records match your filter.'}
                    </td>
                  </tr>
                ) : (
                  (pagedRows as PurchaseOrderLine[]).map((po, idx) => {
                    const expState = getExpiryState(po.expiryDate, effectiveSettings.expiryWarningDays || 30);
                    return (
                      <tr key={po.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2.5 font-mono font-semibold tabular-nums text-slate-700">
                          {getSequentialSerialNumber(idx, safePage, pageSize)}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">{po.projectCode}</td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{po.itemCode}</td>
                        <td className="px-3 py-2.5 min-w-[230px] font-medium text-slate-900">{cleanItemDescription(po.itemDescription)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{po.department}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{po.manufacturer}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{po.relevantSystem}</td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{po.msrNo}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatDateDMY(po.poDate)}</td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">{po.poNumber}</td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap text-slate-700">{po.lastDnNumber || '—'}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap text-slate-700">{formatDateDMY(po.lastReceivedDate)}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{po.supplierName}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{po.uom}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatCurrency(po.unitPrice, effectiveSettings.currencySymbol)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium">{formatQty(po.poOrderQty)}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-teal-700">
                          {formatQty(po.totalReceivedQty)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-medium text-slate-900">
                          {formatQty(po.remainingPoQty)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatCurrency(po.totalAmount, effectiveSettings.currencySymbol)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-600">
                          {formatCurrency(po.vatAmount, effectiveSettings.currencySymbol)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                          {formatCurrency(po.grandTotalAmount, effectiveSettings.currencySymbol)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              po.poStatus === 'Fully Received'
                                ? 'text-emerald-700'
                                : po.poStatus === 'Partially Received'
                                ? 'text-teal-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {po.poStatus === 'Fully Received' && <CheckCircle2 className="w-3.5 h-3.5" />}
                            {po.poStatus === 'Partially Received' && <Clock className="w-3.5 h-3.5" />}
                            {po.poStatus === 'Pending' && <AlertCircle className="w-3.5 h-3.5" />}
                            {po.poStatus}
                          </span>
                        </td>
                        <td
                          className={`px-3 py-2.5 font-mono tabular-nums whitespace-nowrap ${
                            expState === 'expired'
                              ? 'text-rose-700 font-semibold'
                              : expState === 'near'
                              ? 'text-amber-700 font-semibold'
                              : 'text-slate-600'
                          }`}
                        >
                          {formatDateDMY(po.expiryDate)}
                        </td>
                        <td className="px-3 py-2.5 max-w-[200px] truncate text-slate-600" title={po.remarks}>
                          {po.remarks || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap sticky right-0 bg-white border-l border-slate-100">
                          <div className="inline-flex items-center gap-1.5">
                            {canAddStockUpdate && (po.poStatus !== 'Fully Received' || isAdmin) && (
                              <button
                                type="button"
                                onClick={() => openReceiveModal(po)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-teal-700 text-white rounded hover:bg-teal-800 cursor-pointer"
                                title="Receive Delivery against PO"
                              >
                                <PackageCheck className="w-3 h-3" />
                                Receive
                              </button>
                            )}
                            {(() => {
                              const linkedReceipts = stockReceipts.filter((r) => r.poLineId === po.id);
                              const linkedRecIds = linkedReceipts.map((r) => r.id);
                              const linkedDns = Array.from(
                                new Set(
                                  [po.lastDnNumber || '', ...linkedReceipts.map((r) => r.dnNumber)]
                                    .map((s) => s.trim().toUpperCase())
                                    .filter(Boolean)
                                )
                              );
                              const poProjName = accessibleProjects.find((p) => p.id === po.projectId)?.projectName;
                              const poNumUpper = po.poNumber.toUpperCase();
                              const matchedDocs = documents.filter((d) => {
                                if (d.projectId !== po.projectId) return false;
                                if (d.category === 'PURCHASE_ORDER' || d.category === 'PO_DOCUMENT') {
                                  return (d.poNumber || '').toUpperCase() === poNumUpper || d.recordId === po.id;
                                }
                                if (
                                  d.category === 'DELIVERY_NOTE' ||
                                  d.category === 'MTC' ||
                                  d.category === 'SUPPLIER_VAT_INVOICE'
                                ) {
                                  return (
                                    (d.poNumber || '').toUpperCase() === poNumUpper ||
                                    d.recordId === po.id ||
                                    linkedRecIds.includes(d.recordId || '') ||
                                    (d.dnNumber ? linkedDns.includes(d.dnNumber.toUpperCase()) : false)
                                  );
                                }
                                return false;
                              });
                              const currentDocs = matchedDocs.filter((d) => d.isCurrent);
                              const mtcCount = currentDocs.filter((d) => d.category === 'MTC').length;
                              const vatCount = currentDocs.filter((d) => d.category === 'SUPPLIER_VAT_INVOICE').length;
                              const hasAttachedDocs = matchedDocs.length > 0;
                              const openPoModal = (
                                focusCat: 'PURCHASE_ORDER' | 'DELIVERY_NOTE' | 'MTC' | 'SUPPLIER_VAT_INVOICE',
                                titleText: string
                              ) =>
                                setDocModalState({
                                  category: focusCat,
                                  includeDeliveryNotes: true,
                                  allowedCategories: [
                                    'PURCHASE_ORDER',
                                    'DELIVERY_NOTE',
                                    'MTC',
                                    'SUPPLIER_VAT_INVOICE',
                                  ],
                                  linkedReceiptIds: linkedRecIds,
                                  linkedDnNumbers: linkedDns,
                                  projectId: po.projectId,
                                  projectCode: po.projectCode,
                                  projectName: poProjName,
                                  itemCode: po.itemCode,
                                  itemDescription: cleanItemDescription(po.itemDescription),
                                  poNumber: po.poNumber,
                                  dnNumber: po.lastDnNumber || linkedReceipts[0]?.dnNumber || '',
                                  supplierName: po.supplierName,
                                  recordId: po.id,
                                  title: titleText,
                                });
                              return (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPoModal(
                                        'PURCHASE_ORDER',
                                        `PO, DN, MTC & VAT Attachments — ${po.poNumber}`
                                      )
                                    }
                                    className={`p-1.5 rounded hover:bg-slate-100 cursor-pointer ${
                                      hasAttachedDocs ? 'text-teal-700' : 'text-slate-400 hover:text-slate-700'
                                    }`}
                                    title={`View / Manage Attachments (${matchedDocs.length} linked: PO, DN, MTC: ${mtcCount}, VAT Invoice: ${vatCount})`}
                                  >
                                    <Paperclip className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openPoModal('MTC', `Material Test Certificates (MTC) — ${po.poNumber}`)}
                                    className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded cursor-pointer ${
                                      mtcCount > 0
                                        ? 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
                                        : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700 hover:border-slate-300'
                                    }`}
                                    title={
                                      mtcCount > 0
                                        ? `${mtcCount} MTC document(s) attached — click to view or upload`
                                        : 'Upload Material Test Certificate (MTC)'
                                    }
                                  >
                                    MTC{mtcCount > 0 ? ` (${mtcCount})` : ''}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPoModal('SUPPLIER_VAT_INVOICE', `Supplier VAT Invoices — ${po.poNumber}`)
                                    }
                                    className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded cursor-pointer ${
                                      vatCount > 0
                                        ? 'bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100'
                                        : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700 hover:border-slate-300'
                                    }`}
                                    title={
                                      vatCount > 0
                                        ? `${vatCount} Supplier VAT Invoice(s) attached — click to view or upload`
                                        : 'Upload Supplier VAT Invoice'
                                    }
                                  >
                                    VAT{vatCount > 0 ? ` (${vatCount})` : ''}
                                  </button>
                                </>
                              );
                            })()}
                            <button
                              type="button"
                              onClick={() => setHistoryPoTarget(po)}
                              className="p-1.5 text-slate-500 hover:text-slate-900 rounded hover:bg-slate-100 cursor-pointer"
                              title="View Delivery Notes History"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {canEditStockUpdate && (
                              <button
                                type="button"
                                onClick={() => openEditPoModal(po)}
                                className="p-1.5 text-slate-500 hover:text-teal-700 rounded hover:bg-slate-100 cursor-pointer"
                                title="Edit PO Line (Admin)"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canDeleteStockUpdate && (
                              <button
                                type="button"
                                onClick={() => setDeletePoTarget(po)}
                                className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                                title={
                                  po.totalReceivedQty === 0
                                    ? 'Delete Pending PO (Admin)'
                                    : 'Delete PO Line (Remove GRN deliveries first)'
                                }
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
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
            totalItems={scopedPOs.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* TAB 2: CONFIRMED DELIVERIES (GRN LOG) */}
      {activeTab === 'receipts' && (
        <div className="space-y-3">
          {consolidatedGrnGroups.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-700 shrink-0">
                  <Layers className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Consolidated GRN Print (Same PO No. + DN No. + Date)
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Records sharing the same PO Number, DN Number, and Stock-in Date print as one single continuous GRN table with one signature section.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={activeConsolidatedGroup?.key || ''}
                  onChange={(e) => setSelectedConsolidatedGrnKey(e.target.value)}
                  aria-label="Select consolidated PO, DN, and Date group for GRN print"
                  className="px-3 py-2 text-xs font-medium border border-slate-300 rounded-lg bg-white text-slate-800 max-w-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                >
                  {consolidatedGrnGroups.map((g) => (
                    <option key={g.key} value={g.key}>
                      PO {g.poNumber} · DN {g.dnNumber} · {formatDateDMY(g.receivedDateDisplaySource)} · {g.projectCode} ({g.receipts.length} Item{g.receipts.length === 1 ? '' : 's'})
                    </option>
                  ))}
                </select>
                {activeConsolidatedGroup && (
                  <button
                    type="button"
                    onClick={() => openConsolidatedGrnForReceipt(activeConsolidatedGroup.receipts[0])}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer whitespace-nowrap shadow-xs"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    Print All GRNs ({activeConsolidatedGroup.receipts.length})
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="erp-table-scroll erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">S.No</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Project</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Code</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Description</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Tx Ref</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">PO No.</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">DN Number</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Received Date</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Stock IN Qty</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Remaining PO</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Batch Value</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Received By</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(pagedRows as StockReceipt[]).length === 0 ? (
                  <tr>
                    <td colSpan={13} className="px-4 py-12 text-center text-slate-500">
                      No confirmed material deliveries recorded yet.
                    </td>
                  </tr>
                ) : (
                  (pagedRows as StockReceipt[]).map((rec, idx) => (
                    <tr key={rec.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600">
                        {getSequentialSerialNumber(idx, safePage, pageSize)}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">{rec.projectCode}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{rec.itemCode}</td>
                      <td className="px-3 py-2.5 max-w-[240px] truncate">{cleanItemDescription(rec.itemDescription)}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-700 whitespace-nowrap">{rec.txRef}</td>
                      <td className="px-3 py-2.5 font-mono whitespace-nowrap">{rec.poNumber}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{rec.dnNumber}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatDateDMY(rec.receivedDate)}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-teal-700 whitespace-nowrap">
                        {formatQty(rec.stockInQty)} {rec.uom}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">{formatQty(rec.remainingPoQtyAfter)}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatCurrency(rec.stockInQty * rec.unitPrice, effectiveSettings.currencySymbol)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{rec.receivedByName}</td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {(() => {
                            const recProjName = accessibleProjects.find((p) => p.id === rec.projectId)?.projectName;
                            const recMatchedDocs = documents.filter((d) => {
                              if (d.projectId !== rec.projectId) return false;
                              if (
                                d.category !== 'DELIVERY_NOTE' &&
                                d.category !== 'MTC' &&
                                d.category !== 'SUPPLIER_VAT_INVOICE'
                              ) {
                                return false;
                              }
                              const matchDn = (d.dnNumber || '').toUpperCase() === rec.dnNumber.toUpperCase();
                              const matchRec = d.recordId === rec.id;
                              const matchPoForExtra =
                                (d.category === 'MTC' || d.category === 'SUPPLIER_VAT_INVOICE') &&
                                Boolean(rec.poNumber) &&
                                (d.poNumber || '').toUpperCase() === rec.poNumber.toUpperCase();
                              return matchDn || matchRec || matchPoForExtra;
                            });
                            const currentRecDocs = recMatchedDocs.filter((d) => d.isCurrent);
                            const recMtcCount = currentRecDocs.filter((d) => d.category === 'MTC').length;
                            const recVatCount = currentRecDocs.filter(
                              (d) => d.category === 'SUPPLIER_VAT_INVOICE'
                            ).length;
                            const openRecDocModal = (
                              focusCat: 'DELIVERY_NOTE' | 'MTC' | 'SUPPLIER_VAT_INVOICE',
                              titleText: string
                            ) =>
                              setDocModalState({
                                category: focusCat,
                                allowedCategories: ['DELIVERY_NOTE', 'MTC', 'SUPPLIER_VAT_INVOICE'],
                                linkedDnNumbers: rec.dnNumber ? [rec.dnNumber.toUpperCase()] : [],
                                linkedReceiptIds: [rec.id],
                                projectId: rec.projectId,
                                projectCode: rec.projectCode,
                                projectName: recProjName,
                                itemCode: rec.itemCode,
                                itemDescription: cleanItemDescription(rec.itemDescription),
                                poNumber: rec.poNumber,
                                dnNumber: rec.dnNumber,
                                supplierName: rec.supplierName,
                                recordId: rec.id,
                                title: titleText,
                              });
                            return (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openRecDocModal('DELIVERY_NOTE', `DN, MTC & VAT Attachments — ${rec.dnNumber}`)
                                  }
                                  className={`p-1.5 rounded hover:bg-slate-100 cursor-pointer ${
                                    recMatchedDocs.length > 0
                                      ? 'text-teal-700'
                                      : 'text-slate-400 hover:text-slate-700'
                                  }`}
                                  title={`DN, MTC (${recMtcCount}) & Supplier VAT Invoice (${recVatCount}) Attachments`}
                                >
                                  <Paperclip className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openRecDocModal('MTC', `Material Test Certificates (MTC) — DN ${rec.dnNumber}`)
                                  }
                                  className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded cursor-pointer ${
                                    recMtcCount > 0
                                      ? 'bg-sky-50 text-sky-800 border-sky-200 hover:bg-sky-100'
                                      : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700 hover:border-slate-300'
                                  }`}
                                  title="Material Test Certificate (MTC)"
                                >
                                  MTC{recMtcCount > 0 ? ` (${recMtcCount})` : ''}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openRecDocModal(
                                      'SUPPLIER_VAT_INVOICE',
                                      `Supplier VAT Invoices — DN ${rec.dnNumber}`
                                    )
                                  }
                                  className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded cursor-pointer ${
                                    recVatCount > 0
                                      ? 'bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100'
                                      : 'bg-white text-slate-400 border-slate-200 hover:text-slate-700 hover:border-slate-300'
                                  }`}
                                  title="Supplier VAT Invoice"
                                >
                                  VAT{recVatCount > 0 ? ` (${recVatCount})` : ''}
                                </button>
                              </>
                            );
                          })()}
                          {canEditStockUpdate && (
                            <button
                              type="button"
                              onClick={() => openEditReceiptModal(rec)}
                              className="p-1.5 text-slate-500 hover:text-teal-700 rounded hover:bg-slate-100 cursor-pointer"
                              title="Edit Confirmed Receipt (Admin)"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPrintReceipt(rec)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            Print GRN
                          </button>
                          {(() => {
                            const consKey = normalizeConsolidatedGrnKey(
                              rec.projectId,
                              rec.poNumber,
                              rec.dnNumber,
                              rec.receivedDate
                            );
                            const consCount = consolidatedGrnCountMap.get(consKey) || 1;
                            return (
                              <button
                                type="button"
                                onClick={() => openConsolidatedGrnForReceipt(rec)}
                                title={`Print consolidated GRN for PO ${rec.poNumber}, DN ${rec.dnNumber}, Date ${formatDateDMY(rec.receivedDate)}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer"
                              >
                                <Layers className="w-3 h-3" />
                                Print All GRNs{consCount > 1 ? ` (${consCount})` : ''}
                              </button>
                            );
                          })()}
                          {canDeleteStockUpdate && (
                            <button
                              type="button"
                              onClick={() => setDeleteReceiptTarget(rec)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                              title="Delete Delivery Receipt (Admin)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            totalItems={scopedReceipts.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
          </div>
        </div>
      )}

      {/* TAB 3: MASTER MATERIAL REGISTER */}
      {activeTab === 'materials' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="erp-table-scroll erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                <tr>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Item Code</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Item Description</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Department</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Manufacturer</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">Relevant System</th>
                  <th className="px-4 py-3 font-semibold whitespace-nowrap">UOM</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Default Re-Order</th>
                  <th className="px-4 py-3 font-semibold text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(pagedRows as StockItem[]).length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-12 text-center text-slate-500">
                      No materials registered yet.
                    </td>
                  </tr>
                ) : (
                  (pagedRows as StockItem[]).map((item, idx) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-mono tabular-nums text-slate-600">
                        {getSequentialSerialNumber(idx, safePage, pageSize)}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{item.itemCode}</td>
                      <td className="px-4 py-2.5 text-slate-900">{cleanItemDescription(item.itemDescription)}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{item.department}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{item.manufacturer}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{item.relevantSystem}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{item.uom}</td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatQty(item.defaultReorderLevel)}</td>
                      <td className="px-4 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {canEditStockUpdate && (
                            <button
                              type="button"
                              onClick={() => openEditMaterialModal(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                              Edit
                            </button>
                          )}
                          {canDeleteStockUpdate && (
                            <button
                              type="button"
                              onClick={() => setDeleteMaterialTarget(item)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                              title="Delete Master Material (Admin)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={safePage}
            totalItems={filteredMaterials.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* MODAL: NEW PURCHASE ORDER & INITIAL RECEIPT */}
      <Modal
        open={createPoOpen}
        onClose={closeCreatePoModal}
        title="New Stock Update / Purchase Order"
        subtitle="Enter Purchase Order details and optionally confirm initial Stock IN delivery"
        maxWidthClass="max-w-4xl"
      >
        <form onSubmit={handleCreatePoSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="flex items-center justify-between text-xs font-medium text-slate-700 mb-1">
                <span>PO Serial No. *</span>
                {poSerialStatus === 'ready' && suggestedPoSerial > 0 && (
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold text-teal-700">
                    <span>Auto: #{suggestedPoSerial} (Editable)</span>
                    {String(suggestedPoSerial) !== poSerialInput.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setPoSerialInput(String(suggestedPoSerial));
                          setPoForm((prev) => ({ ...prev, serialNo: suggestedPoSerial }));
                        }}
                        className="inline-flex items-center gap-0.5 text-blue-700 hover:underline cursor-pointer"
                        title={`Reset to suggested Serial No. ${suggestedPoSerial}`}
                      >
                        <RotateCcw className="w-2.5 h-2.5" />
                        Reset
                      </button>
                    )}
                  </span>
                )}
              </label>
              {poSerialStatus === 'reserving' ? (
                <div className="w-full px-3 py-2 text-xs border border-blue-200 bg-blue-50/70 text-blue-800 rounded-lg font-mono flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>Calculating next Serial No...</span>
                </div>
              ) : poSerialStatus === 'error' ? (
                <div className="space-y-1.5">
                  <div className="w-full px-3 py-2 text-xs border border-rose-300 bg-rose-50 text-rose-800 rounded-lg flex items-center justify-between gap-2">
                    <span className="truncate">{poSerialError || 'Failed to resolve Serial No.'}</span>
                    <button
                      type="button"
                      onClick={() => void reserveSinglePoSerial(poForm.projectId)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-rose-600 text-white rounded hover:bg-rose-700 cursor-pointer shrink-0"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  <input
                    type="number"
                    min={1}
                    step={1}
                    required
                    value={poSerialInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      setPoSerialInput(val);
                      const parsed = parsePositivePoSerial(val);
                      setPoForm((prev) => ({ ...prev, serialNo: parsed ?? 0 }));
                    }}
                    aria-label="PO Serial Number (Editable)"
                    placeholder="e.g., 26"
                    className={`w-full px-3 py-2 text-xs border rounded-lg font-mono font-bold bg-white text-slate-900 focus:outline-none focus:ring-2 ${
                      !singlePoSerialValidation.valid
                        ? 'border-rose-400 focus:ring-rose-500'
                        : 'border-slate-300 focus:ring-teal-600'
                    }`}
                  />
                  {!singlePoSerialValidation.valid && (
                    <p className="text-[11px] text-rose-600 font-medium leading-tight">
                      {singlePoSerialValidation.error}
                    </p>
                  )}
                </div>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project Code *</label>
              <select
                required
                disabled={selectedProjectId !== 'ALL'}
                value={poForm.projectId}
                onChange={(e) => {
                  const nextProjId = e.target.value;
                  const resolvedSup = resolveSupplierForItem(poForm.itemCode, nextProjId);
                  setPoForm((prev) => ({
                    ...prev,
                    projectId: nextProjId,
                    supplierName: resolvedSup || prev.supplierName,
                  }));
                  void reserveSinglePoSerial(nextProjId);
                }}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="">Select Project</option>
                {accessibleProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} — {p.projectName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Code (Auto or Existing) *</label>
              <input
                type="text"
                required
                list="master-item-codes"
                value={poForm.itemCode}
                onChange={(e) => handleSelectExistingItemForPO(e.target.value)}
                placeholder="MAT-0001"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono uppercase"
              />
              <datalist id="master-item-codes">
                {masterItemSuggestions.map((i) => (
                  <option key={i.itemCode} value={i.itemCode}>
                    {i.itemDescription}
                  </option>
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Description *</label>
              <input
                type="text"
                required
                value={poForm.itemDescription}
                onChange={(e) => setPoForm({ ...poForm, itemDescription: e.target.value })}
                placeholder="e.g., Copper Pipe Type L 28mm"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Materials Relevant System *</label>
              <input
                type="text"
                required
                value={poForm.relevantSystem}
                onChange={(e) => setPoForm({ ...poForm, relevantSystem: e.target.value })}
                placeholder="e.g., Chilled Water Piping"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department *</label>
              <select
                required
                value={poForm.department}
                onChange={(e) => setPoForm({ ...poForm, department: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {effectiveSettings.departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Manufacturer *</label>
              <input
                type="text"
                required
                list="mfg-list"
                value={poForm.manufacturer}
                onChange={(e) => setPoForm({ ...poForm, manufacturer: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <datalist id="mfg-list">
                {effectiveSettings.manufacturers.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Supplier Name *</label>
              <input
                type="text"
                required
                list="sup-list"
                value={poForm.supplierName}
                onChange={(e) => setPoForm({ ...poForm, supplierName: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <datalist id="sup-list">
                {supplierOptions.map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">MSR.NO *</label>
              <input
                type="text"
                required
                value={poForm.msrNo}
                onChange={(e) => setPoForm({ ...poForm, msrNo: e.target.value })}
                placeholder="MSR-2026-001"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Order No. *</label>
              <input
                type="text"
                required
                value={poForm.poNumber}
                onChange={(e) => {
                  const nextPoNo = e.target.value;
                  const cleanPoNo = nextPoNo.trim().toUpperCase();
                  const existingPo = cleanPoNo
                    ? purchaseOrders.find(
                        (p) =>
                          canAccessProject(p.projectId) &&
                          p.projectId === poForm.projectId &&
                          p.poNumber.trim().toUpperCase() === cleanPoNo
                      )
                    : undefined;
                  setPoForm((prev) => ({
                    ...prev,
                    poNumber: nextPoNo,
                    ...(existingPo?.supplierName?.trim()
                      ? { supplierName: existingPo.supplierName.trim() }
                      : {}),
                  }));
                }}
                placeholder="PO-2026-1001"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Order Date *</label>
              <DateInputDMY
                required
                value={poForm.poDate}
                onChange={(val) => setPoForm({ ...poForm, poDate: val })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">UOM *</label>
              <select
                required
                value={poForm.uom}
                onChange={(e) => setPoForm({ ...poForm, uom: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {effectiveSettings.uoms.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Unit Price ({effectiveSettings.currencySymbol}) *
              </label>
              <input
                type="number"
                required
                min={0}
                step="0.01"
                value={poForm.unitPrice}
                onChange={(e) => setPoForm({ ...poForm, unitPrice: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PO Order Quantity *</label>
              <input
                type="number"
                required
                min={0.01}
                step="0.01"
                value={poForm.poOrderQty}
                onChange={(e) => setPoForm({ ...poForm, poOrderQty: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">VAT %</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={poForm.vatRate}
                onChange={(e) => setPoForm({ ...poForm, vatRate: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Product Expiry Date</label>
              <DateInputDMY
                allowClear
                value={poForm.expiryDate}
                onChange={(val) => setPoForm({ ...poForm, expiryDate: val })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Delivery Confirmation Section */}
          <div className="border border-slate-200 rounded-lg p-4 bg-slate-50 space-y-3">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-900 cursor-pointer">
              <input
                type="checkbox"
                checked={poForm.confirmReceiptNow}
                onChange={(e) => setPoForm({ ...poForm, confirmReceiptNow: e.target.checked })}
                className="rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
              Confirm Material Receipt (Stock IN) Now
            </label>

            {poForm.confirmReceiptNow && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">DN Number *</label>
                  <input
                    type="text"
                    required
                    value={poForm.dnNumber}
                    onChange={(e) => setPoForm({ ...poForm, dnNumber: e.target.value })}
                    placeholder="DN-88412"
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Received Date *</label>
                  <DateInputDMY
                    required
                    value={poForm.receivedDate}
                    onChange={(val) => setPoForm({ ...poForm, receivedDate: val })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Stock IN Quantity *</label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="0.01"
                    value={poForm.initialStockInQty}
                    onChange={(e) => setPoForm({ ...poForm, initialStockInQty: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono bg-white"
                  />
                </div>
              </div>
            )}

            {isAdmin && poForm.confirmReceiptNow && Number(poForm.initialStockInQty) > Number(poForm.poOrderQty) && (
              <label className="inline-flex items-center gap-2 text-xs text-amber-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={poForm.allowOverReceive}
                  onChange={(e) => setPoForm({ ...poForm, allowOverReceive: e.target.checked })}
                />
                Authorize over-delivery receipt beyond PO Order Quantity (Admin Override)
              </label>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                value={poForm.remarks}
                onChange={(e) => setPoForm({ ...poForm, remarks: e.target.value })}
                placeholder="Delivery notes, inspection status, store location..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Original PO Document(s) (Optional, Multi-file)</label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setPoDocFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {poDocFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">{poDocFiles.length} PO file(s) selected</p>
              )}
            </div>
          </div>

          {poForm.confirmReceiptNow && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Delivery Note (DN) Attachment(s) (Optional, Multi-file)</label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setDnDocFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {dnDocFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">{dnDocFiles.length} DN file(s) selected</p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload MTC (Material Test Certificate) (Optional, Multi-file)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setPoMtcFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {poMtcFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-sky-700 font-medium">{poMtcFiles.length} MTC file(s) selected</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload Supplier VAT Invoice (Optional, Multi-file)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setPoVatFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {poVatFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-purple-700 font-medium">
                  {poVatFiles.length} VAT Invoice file(s) selected
                </p>
              )}
            </div>
          </div>

          {/* Live Financial & Status Preview */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 p-3.5 bg-slate-900 text-white rounded-lg text-xs">
            <div>
              <span className="text-slate-400 block">Total Amount</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatCurrency(livePoCalc.totalAmount, effectiveSettings.currencySymbol)}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">VAT ({poForm.vatRate || 0}%)</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatCurrency(livePoCalc.vatAmount, effectiveSettings.currencySymbol)}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Grand Total</span>
              <span className="font-mono font-bold text-teal-400 tabular-nums">
                {formatCurrency(livePoCalc.grandTotalAmount, effectiveSettings.currencySymbol)}
              </span>
            </div>
            <div>
              <span className="text-slate-400 block">Remaining PO Qty</span>
              <span className="font-mono font-semibold tabular-nums">{formatQty(livePoCalc.remaining)}</span>
            </div>
            <div>
              <span className="text-slate-400 block">Auto PO Status</span>
              <span className="font-semibold text-teal-300">{livePoCalc.status}</span>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeCreatePoModal}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                poSerialStatus === 'reserving' ||
                poSerialStatus === 'error' ||
                !singlePoSerialValidation.valid
              }
              className="px-5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (uploadStatus || 'Saving to Firestore...') : 'Confirm & Save Record'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: RECEIVE SUBSEQUENT DELIVERY AGAINST PO */}
      <Modal
        open={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title="Confirm Material Delivery Against PO"
        subtitle={
          receiveTarget
            ? `${receiveTarget.projectCode} · PO ${receiveTarget.poNumber} · ${receiveTarget.itemCode} — ${cleanItemDescription(receiveTarget.itemDescription)}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {receiveTarget && (
          <form onSubmit={handleReceiveSubmit} className="space-y-4">
            <div className="grid grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <div>
                <span className="text-slate-500 block">PO Order Qty</span>
                <span className="font-mono font-semibold">{formatQty(receiveTarget.poOrderQty)} {receiveTarget.uom}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Already Received</span>
                <span className="font-mono font-semibold text-teal-700">{formatQty(receiveTarget.totalReceivedQty)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Remaining PO Qty</span>
                <span className="font-mono font-bold text-slate-900">{formatQty(receiveTarget.remainingPoQty)}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">DN Number *</label>
                <input
                  type="text"
                  required
                  value={receiveForm.dnNumber}
                  onChange={(e) => setReceiveForm({ ...receiveForm, dnNumber: e.target.value })}
                  placeholder="DN-90211"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Received Date *</label>
                <DateInputDMY
                  required
                  value={receiveForm.receivedDate}
                  onChange={(val) => setReceiveForm({ ...receiveForm, receivedDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Stock IN Quantity ({receiveTarget.uom}) *
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={receiveForm.stockInQty}
                  onChange={(e) => setReceiveForm({ ...receiveForm, stockInQty: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date (Optional)</label>
                <DateInputDMY
                  allowClear
                  value={receiveForm.expiryDate}
                  onChange={(val) => setReceiveForm({ ...receiveForm, expiryDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Delivery Remarks</label>
                <input
                  type="text"
                  value={receiveForm.remarks}
                  onChange={(e) => setReceiveForm({ ...receiveForm, remarks: e.target.value })}
                  placeholder="Batch / inspection remarks"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Attach DN Document(s) (Optional, Multi-file)</label>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                  onChange={(e) => setReceiveDnFiles(Array.from(e.target.files ?? []))}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
                />
                {receiveDnFiles.length > 0 && (
                  <p className="mt-1 text-[11px] text-teal-700 font-medium">{receiveDnFiles.length} DN file(s) selected</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Upload MTC (Material Test Certificate) (Optional, Multi-file)
                </label>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                  onChange={(e) => setReceiveMtcFiles(Array.from(e.target.files ?? []))}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
                />
                {receiveMtcFiles.length > 0 && (
                  <p className="mt-1 text-[11px] text-sky-700 font-medium">{receiveMtcFiles.length} MTC file(s) selected</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Upload Supplier VAT Invoice (Optional, Multi-file)
                </label>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                  onChange={(e) => setReceiveVatFiles(Array.from(e.target.files ?? []))}
                  className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
                />
                {receiveVatFiles.length > 0 && (
                  <p className="mt-1 text-[11px] text-purple-700 font-medium">
                    {receiveVatFiles.length} VAT Invoice file(s) selected
                  </p>
                )}
              </div>
            </div>

            {isAdmin && Number(receiveForm.stockInQty) > receiveTarget.remainingPoQty && (
              <label className="inline-flex items-center gap-2 text-xs text-amber-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={receiveForm.allowOverReceive}
                  onChange={(e) => setReceiveForm({ ...receiveForm, allowOverReceive: e.target.checked })}
                />
                Authorize over-delivery beyond Remaining PO Qty ({formatQty(receiveTarget.remainingPoQty)})
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReceiveTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (uploadStatus || 'Confirming...') : 'Confirm Stock IN Receipt'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: DELIVERY HISTORY FOR PO */}
      <Modal
        open={Boolean(historyPoTarget)}
        onClose={() => setHistoryPoTarget(null)}
        title="Delivery Note History"
        subtitle={
          historyPoTarget
            ? `PO ${historyPoTarget.poNumber} · ${historyPoTarget.itemCode} — ${cleanItemDescription(historyPoTarget.itemDescription)}`
            : ''
        }
        maxWidthClass="max-w-2xl"
      >
        {historyPoTarget && (
          <div className="space-y-3">
            <div className="erp-table-scroll-compact erp-scroll border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-left border-collapse">
                <thead className="bg-slate-100 text-slate-700 border-b border-slate-200 sticky top-0 z-20">
                  <tr>
                    <th className="px-3 py-2 text-left">S.No</th>
                    <th className="px-3 py-2 text-left">DN Number</th>
                    <th className="px-3 py-2 text-left">Received Date</th>
                    <th className="px-3 py-2 text-right">Stock IN Qty</th>
                    <th className="px-3 py-2 text-left">Received By</th>
                    <th className="px-3 py-2 text-right">GRN</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stockReceipts.filter((r) => r.poLineId === historyPoTarget.id).length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                        No deliveries received against this PO yet.
                      </td>
                    </tr>
                  ) : (
                    stockReceipts
                      .filter((r) => r.poLineId === historyPoTarget.id)
                      .map((r, rIdx) => (
                        <tr key={r.id}>
                          <td className="px-3 py-2 font-mono tabular-nums text-slate-500">
                            {getSequentialSerialNumber(rIdx)}
                          </td>
                          <td className="px-3 py-2 font-mono font-medium">{r.dnNumber}</td>
                          <td className="px-3 py-2 font-mono tabular-nums">{formatDateDMY(r.receivedDate)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold text-teal-700">
                            {formatQty(r.stockInQty)} {r.uom}
                          </td>
                          <td className="px-3 py-2">{r.receivedByName}</td>
                          <td className="px-3 py-2 text-right whitespace-nowrap space-x-2">
                            <button
                              type="button"
                              onClick={() => {
                                setHistoryPoTarget(null);
                                setPrintReceipt(r);
                              }}
                              className="text-teal-700 hover:underline font-medium cursor-pointer"
                            >
                              Print
                            </button>
                            {(() => {
                              const consKey = normalizeConsolidatedGrnKey(
                                r.projectId,
                                r.poNumber,
                                r.dnNumber,
                                r.receivedDate
                              );
                              const consCount = consolidatedGrnCountMap.get(consKey) || 1;
                              if (consCount <= 1) return null;
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setHistoryPoTarget(null);
                                    openConsolidatedGrnForReceipt(r);
                                  }}
                                  className="text-indigo-700 hover:underline font-semibold cursor-pointer"
                                >
                                  Print All GRNs ({consCount})
                                </button>
                              );
                            })()}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>

      {/* MODAL: EDIT PO LINE (FULL 24-COLUMN STOCK UPDATE EDITOR) */}
      <Modal
        open={Boolean(editPoTarget)}
        onClose={() => setEditPoTarget(null)}
        title="Edit Stock Update / Purchase Order Line"
        subtitle={
          editPoTarget
            ? `${editPoTarget.projectCode} · PO ${editPoTarget.poNumber} · ${editPoTarget.itemCode}`
            : ''
        }
        maxWidthClass="max-w-3xl"
      >
        {editPoTarget && (
          <form onSubmit={handleEditPoSubmit} className="space-y-4">
            {isSuperAdmin && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Project *</label>
                  <select
                    required
                    value={editPoForm.projectId}
                    onChange={(e) => setEditPoForm({ ...editPoForm, projectId: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-medium"
                  >
                    {!accessibleProjects.some((p) => p.id === editPoTarget.projectId) && (
                      <option value={editPoTarget.projectId}>
                        {editPoTarget.projectCode} (Legacy / Reassign)
                      </option>
                    )}
                    {accessibleProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.projectCode} — {p.projectName}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">PO Serial No. *</label>
                  <input
                    type="number"
                    required
                    min={1}
                    step={1}
                    value={editPoForm.serialNo}
                    onChange={(e) => setEditPoForm({ ...editPoForm, serialNo: e.target.value })}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono font-semibold"
                  />
                </div>
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Item Code *</label>
                <input
                  type="text"
                  required
                  value={editPoForm.itemCode}
                  onChange={(e) => setEditPoForm({ ...editPoForm, itemCode: e.target.value.toUpperCase() })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-700 mb-1">Item Description *</label>
                <input
                  type="text"
                  required
                  value={editPoForm.itemDescription}
                  onChange={(e) => setEditPoForm({ ...editPoForm, itemDescription: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Department *</label>
                <select
                  required
                  value={editPoForm.department}
                  onChange={(e) => setEditPoForm({ ...editPoForm, department: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {Array.from(new Set([...effectiveSettings.departments, editPoForm.department].filter(Boolean))).map(
                    (d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Manufacturer *</label>
                <input
                  type="text"
                  required
                  list="edit-po-manufacturers"
                  value={editPoForm.manufacturer}
                  onChange={(e) => setEditPoForm({ ...editPoForm, manufacturer: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <datalist id="edit-po-manufacturers">
                  {effectiveSettings.manufacturers.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Materials Relevant System *</label>
                <input
                  type="text"
                  required
                  value={editPoForm.relevantSystem}
                  onChange={(e) => setEditPoForm({ ...editPoForm, relevantSystem: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">MSR Number *</label>
                <input
                  type="text"
                  required
                  value={editPoForm.msrNo}
                  onChange={(e) => setEditPoForm({ ...editPoForm, msrNo: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Purchase Order No. *</label>
                <input
                  type="text"
                  required
                  value={editPoForm.poNumber}
                  onChange={(e) => setEditPoForm({ ...editPoForm, poNumber: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">PO Date *</label>
                <DateInputDMY
                  required
                  value={editPoForm.poDate}
                  onChange={(val) => setEditPoForm({ ...editPoForm, poDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">UOM *</label>
                <select
                  required
                  value={editPoForm.uom}
                  onChange={(e) => setEditPoForm({ ...editPoForm, uom: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  {Array.from(new Set([...effectiveSettings.uoms, editPoForm.uom].filter(Boolean))).map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  DN Number {(Number(editPoForm.stockInQty) || 0) > 0 && editPoTarget.totalReceivedQty <= 0 ? '*' : ''}
                </label>
                <input
                  type="text"
                  required={(Number(editPoForm.stockInQty) || 0) > 0 && editPoTarget.totalReceivedQty <= 0}
                  value={editPoForm.dnNumber}
                  onChange={(e) => setEditPoForm({ ...editPoForm, dnNumber: e.target.value })}
                  placeholder="Delivery Note No."
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Received Date {(Number(editPoForm.stockInQty) || 0) > 0 && editPoTarget.totalReceivedQty <= 0 ? '*' : ''}
                </label>
                <DateInputDMY
                  allowClear
                  required={(Number(editPoForm.stockInQty) || 0) > 0 && editPoTarget.totalReceivedQty <= 0}
                  value={editPoForm.receivedDate}
                  onChange={(val) => setEditPoForm({ ...editPoForm, receivedDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Supplier Name *</label>
                <input
                  type="text"
                  required
                  list="edit-po-suppliers"
                  value={editPoForm.supplierName}
                  onChange={(e) => setEditPoForm({ ...editPoForm, supplierName: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
                <datalist id="edit-po-suppliers">
                  {supplierOptions.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Unit Price *</label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={editPoForm.unitPrice}
                  onChange={(e) => updateEditPoPriceQtyVat('unitPrice', e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">PO Order Qty *</label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={editPoForm.poOrderQty}
                  onChange={(e) => updateEditPoPriceQtyVat('poOrderQty', e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock IN Qty *</label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={editPoForm.stockInQty}
                  onChange={(e) => setEditPoForm({ ...editPoForm, stockInQty: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remaining PO Qty</label>
                <div className="w-full px-3 py-2 text-xs border border-slate-200 rounded-lg bg-slate-50 font-mono font-semibold text-slate-800">
                  {formatQty(round2((Number(editPoForm.poOrderQty) || 0) - (Number(editPoForm.stockInQty) || 0)))}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Total Amount *</label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={editPoForm.totalAmount}
                  onChange={(e) => updateEditPoTotalAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">VAT % *</label>
                <input
                  type="number"
                  required
                  min={0}
                  max={100}
                  step="0.01"
                  value={editPoForm.vatRate}
                  onChange={(e) => updateEditPoPriceQtyVat('vatRate', e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">VAT 15% Amount *</label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={editPoForm.vatAmount}
                  onChange={(e) => updateEditPoVatAmount(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Grand Total Amount *</label>
                <input
                  type="number"
                  required
                  min={0}
                  step="0.01"
                  value={editPoForm.grandTotalAmount}
                  onChange={(e) => updateEditPoGrandTotal(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono font-semibold"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Product Expiry Date</label>
                <DateInputDMY
                  allowClear
                  value={editPoForm.expiryDate}
                  onChange={(val) => setEditPoForm({ ...editPoForm, expiryDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={editPoForm.remarks}
                  onChange={(e) => setEditPoForm({ ...editPoForm, remarks: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Modification *</label>
                <input
                  type="text"
                  required
                  value={editPoForm.reason}
                  onChange={(e) => setEditPoForm({ ...editPoForm, reason: e.target.value })}
                  placeholder="Recorded in Audit Log"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditPoTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: MASTER MATERIAL REGISTER ADD/EDIT */}
      <Modal
        open={materialModalOpen}
        onClose={() => setMaterialModalOpen(false)}
        title={editMaterialTarget ? 'Edit Master Material' : 'Register New Material'}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveMaterial} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Item Code *</label>
              <input
                type="text"
                required
                disabled={Boolean(editMaterialTarget) && !isSuperAdmin}
                value={matForm.itemCode}
                onChange={(e) => setMatForm({ ...matForm, itemCode: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono disabled:bg-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">UOM *</label>
              <select
                required
                value={matForm.uom}
                onChange={(e) => setMatForm({ ...matForm, uom: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {effectiveSettings.uoms.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Item Description *</label>
            <input
              type="text"
              required
              value={matForm.itemDescription}
              onChange={(e) => setMatForm({ ...matForm, itemDescription: e.target.value })}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Department *</label>
              <select
                required
                value={matForm.department}
                onChange={(e) => setMatForm({ ...matForm, department: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
              >
                {effectiveSettings.departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Manufacturer *</label>
              <input
                type="text"
                required
                list="mat-mfg-list"
                value={matForm.manufacturer}
                onChange={(e) => setMatForm({ ...matForm, manufacturer: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
              <datalist id="mat-mfg-list">
                {effectiveSettings.manufacturers.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Relevant System *</label>
              <input
                type="text"
                required
                value={matForm.relevantSystem}
                onChange={(e) => setMatForm({ ...matForm, relevantSystem: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Re-Order Level</label>
              <input
                type="number"
                min={0}
                value={matForm.defaultReorderLevel}
                onChange={(e) => setMatForm({ ...matForm, defaultReorderLevel: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setMaterialModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Saving...' : 'Save Material'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: BULK EXCEL / CSV IMPORT */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Bulk Import Stock Updates (Excel / CSV)"
        subtitle="Upload an .xlsx or .csv spreadsheet matching the ERP template. Duplicate PO + Item rows are automatically skipped."
        maxWidthClass="max-w-lg"
      >
        <div className="space-y-4">
          <button
            type="button"
            onClick={downloadStockUpdateTemplate}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Download Excel Import Template (.xlsx)
          </button>

          <div className="border-2 border-dashed border-slate-300 rounded-xl p-6 text-center">
            <FileSpreadsheet className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => setImportFile(e.target.files?.[0] || null)}
              className="text-xs text-slate-600"
            />
          </div>

          {importSummary && (
            <pre className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs whitespace-pre-wrap font-mono text-slate-700">
              {importSummary}
            </pre>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleBulkImport}
              disabled={!importFile || submitting}
              className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? 'Importing...' : 'Run Import'}
            </button>
          </div>
        </div>
      </Modal>

      {/* DELETE CONFIRMATION */}
      <ConfirmDialog
        open={Boolean(deletePoTarget)}
        onClose={() => setDeletePoTarget(null)}
        onConfirm={handleDeletePoConfirm}
        title="Delete Purchase Order Line"
        message={`Are you sure you want to delete PO ${deletePoTarget?.poNumber} (${deletePoTarget?.itemCode})? This action is recorded in the Audit Log.`}
        confirmLabel="Delete PO"
        danger
        loading={submitting}
      />

      <ConfirmDialog
        open={Boolean(deleteReceiptTarget)}
        onClose={() => setDeleteReceiptTarget(null)}
        onConfirm={handleDeleteReceiptConfirm}
        title="Delete Delivery Receipt (GRN)"
        message={`Are you sure you want to delete GRN DN ${deleteReceiptTarget?.dnNumber} (${deleteReceiptTarget?.itemCode}, ${formatQty(deleteReceiptTarget?.stockInQty || 0)} ${deleteReceiptTarget?.uom || ''})? PO received quantities and available inventory balance will be recalculated automatically.`}
        confirmLabel="Delete Receipt"
        danger
        loading={submitting}
      />

      <ConfirmDialog
        open={Boolean(deleteMaterialTarget)}
        onClose={() => setDeleteMaterialTarget(null)}
        onConfirm={handleDeleteMaterialConfirm}
        title="Delete Master Material"
        message={`Are you sure you want to delete master material ${deleteMaterialTarget?.itemCode} (${cleanItemDescription(deleteMaterialTarget?.itemDescription)})? Materials referenced by active Purchase Orders cannot be deleted until those POs are removed.`}
        confirmLabel="Delete Material"
        danger
        loading={submitting}
      />

      {/* PRINT GRN VOUCHER */}
      <PrintVoucherModal
        open={Boolean(printReceipt)}
        onClose={() => setPrintReceipt(null)}
        type="GRN"
        receipt={printReceipt}
        settings={effectiveSettings}
      />

      {/* CONSOLIDATED PRINT ALL GRNs BY PO + DN + DATE */}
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

      {/* MODAL: MULTI-MATERIAL PURCHASE ORDER BUILDER */}
      <Modal
        open={multiPoOpen}
        onClose={closeMultiPoModal}
        title="Create Multi-Material Purchase Order"
        subtitle="Add multiple materials under one Purchase Order Number and optionally attach the original PO document"
        maxWidthClass="max-w-5xl"
      >
        <form onSubmit={handleMultiPoSubmit} className="space-y-4">
          <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="font-semibold text-slate-700" htmlFor="multi-po-start-serial">
                  Starting PO Serial No. *
                </label>
                {multiPoSerialStatus === 'reserving' ? (
                  <span className="inline-flex items-center gap-1.5 font-mono text-blue-700">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Calculating next Serial No...
                  </span>
                ) : multiPoSerialStatus === 'error' ? (
                  <span className="inline-flex items-center gap-2 text-rose-700 font-medium">
                    {multiPoSerialError || 'Serial calculation failed.'}
                    <button
                      type="button"
                      onClick={() => void reserveMultiPoSerial(multiPoHeader.projectId)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold bg-rose-600 text-white rounded hover:bg-rose-700 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Retry
                    </button>
                  </span>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      id="multi-po-start-serial"
                      type="number"
                      min={1}
                      step={1}
                      required
                      value={multiPoStartSerialInput}
                      onChange={(e) => {
                        const val = e.target.value;
                        setMultiPoStartSerialInput(val);
                        const parsed = parsePositivePoSerial(val);
                        setMultiPoStartSerial(parsed ?? 0);
                      }}
                      className={`w-28 px-2.5 py-1 text-xs border rounded-md font-mono font-bold bg-white text-slate-900 focus:outline-none focus:ring-2 ${
                        !multiPoBatchValidation.valid
                          ? 'border-rose-400 focus:ring-rose-500'
                          : 'border-slate-300 focus:ring-teal-600'
                      }`}
                    />
                    {multiPoBatchValidation.valid && (
                      <span className="font-mono font-semibold text-teal-800">
                        {multiPoBatchValidation.serials.length > 1
                          ? `Range: #${multiPoBatchValidation.serials[0]} – #${
                              multiPoBatchValidation.serials[multiPoBatchValidation.serials.length - 1]
                            } (${multiPoBatchValidation.serials.length} lines)`
                          : `Assigned: #${multiPoBatchValidation.serials[0]}`}
                      </span>
                    )}
                    {multiPoSuggestedStart > 0 && String(multiPoSuggestedStart) !== multiPoStartSerialInput.trim() && (
                      <button
                        type="button"
                        onClick={() => {
                          setMultiPoStartSerialInput(String(multiPoSuggestedStart));
                          setMultiPoStartSerial(multiPoSuggestedStart);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset to #{multiPoSuggestedStart}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <span className="text-[11px] text-slate-500">
                Editable · Duplicate-checked on save
              </span>
            </div>
            {multiPoSerialStatus === 'ready' && !multiPoBatchValidation.valid && (
              <p className="text-[11px] font-medium text-rose-600">{multiPoBatchValidation.error}</p>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project *</label>
              <select
                required
                disabled={selectedProjectId !== 'ALL'}
                value={multiPoHeader.projectId}
                onChange={(e) => {
                  const nextProjId = e.target.value;
                  setMultiPoHeader({ ...multiPoHeader, projectId: nextProjId });
                  void reserveMultiPoSerial(nextProjId);
                }}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg bg-white disabled:bg-slate-100"
              >
                <option value="">Select Project</option>
                {accessibleProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.projectCode} — {p.projectName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PO Number *</label>
              <input
                type="text"
                required
                value={multiPoHeader.poNumber}
                onChange={(e) => {
                  const nextPoNo = e.target.value;
                  const cleanPoNo = nextPoNo.trim().toUpperCase();
                  const existingPo = cleanPoNo
                    ? purchaseOrders.find(
                        (p) =>
                          canAccessProject(p.projectId) &&
                          p.projectId === multiPoHeader.projectId &&
                          p.poNumber.trim().toUpperCase() === cleanPoNo
                      )
                    : undefined;
                  setMultiPoHeader((prev) => ({
                    ...prev,
                    poNumber: nextPoNo,
                    ...(!multiPoSupplierTouched && existingPo?.supplierName?.trim()
                      ? { supplierName: existingPo.supplierName.trim() }
                      : {}),
                  }));
                }}
                placeholder="PO-2026-3001"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">PO Date *</label>
              <DateInputDMY
                required
                value={multiPoHeader.poDate}
                onChange={(val) => setMultiPoHeader({ ...multiPoHeader, poDate: val })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">MSR.NO *</label>
              <input
                type="text"
                required
                value={multiPoHeader.msrNo}
                onChange={(e) => setMultiPoHeader({ ...multiPoHeader, msrNo: e.target.value })}
                placeholder="MSR-2026-045"
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Supplier *</label>
              <input
                type="text"
                required
                list="sup-list"
                value={multiPoHeader.supplierName}
                onChange={(e) => {
                  setMultiPoSupplierTouched(true);
                  setMultiPoHeader({ ...multiPoHeader, supplierName: e.target.value });
                }}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">VAT %</label>
              <input
                type="number"
                min={0}
                max={100}
                step="0.01"
                value={multiPoHeader.vatRate}
                onChange={(e) => setMultiPoHeader({ ...multiPoHeader, vatRate: e.target.value })}
                className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Original PO Document(s) (Optional, Multi-file)</label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setMultiPoDocFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {multiPoDocFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">{multiPoDocFiles.length} PO file(s) selected</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload MTC (Material Test Certificate) (Optional, Multi-file)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setMultiMtcFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {multiMtcFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-sky-700 font-medium">{multiMtcFiles.length} MTC file(s) selected</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload Supplier VAT Invoice (Optional, Multi-file)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setMultiVatFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {multiVatFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-purple-700 font-medium">
                  {multiVatFiles.length} VAT Invoice file(s) selected
                </p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold text-slate-900">Material Line Items ({multiPoLines.length})</h4>
              <button
                type="button"
                onClick={addMultiPoLine}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Material Line
              </button>
            </div>

            <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
              {multiPoLines.map((line, idx) => (
                <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-lg grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Item Code *</label>
                    <input
                      type="text"
                      required
                      list="master-item-codes"
                      value={line.itemCode}
                      onChange={(e) => {
                        const val = e.target.value;
                        const code = val.trim().toUpperCase();
                        const found = stockItems.find((i) => i.itemCode.trim().toUpperCase() === code);
                        const matchedSupplier = resolveSupplierForItem(code, multiPoHeader.projectId);
                        const fallbackPo =
                          purchaseOrders.find(
                            (p) =>
                              canAccessProject(p.projectId) &&
                              p.projectId === multiPoHeader.projectId &&
                              p.itemCode.trim().toUpperCase() === code
                          ) || purchaseOrders.find((p) => canAccessProject(p.projectId) && p.itemCode.trim().toUpperCase() === code);
                        if (!multiPoSupplierTouched && matchedSupplier) {
                          setMultiPoHeader((prev) => ({ ...prev, supplierName: matchedSupplier }));
                        }
                        setMultiPoLines((prev) =>
                          prev.map((row, i) =>
                            i !== idx
                              ? row
                              : found
                              ? {
                                  ...row,
                                  itemCode: found.itemCode,
                                  itemDescription: cleanItemDescription(found.itemDescription),
                                  department: found.department,
                                  manufacturer: found.manufacturer,
                                  relevantSystem: found.relevantSystem,
                                  uom: found.uom,
                                }
                              : fallbackPo
                              ? {
                                  ...row,
                                  itemCode: fallbackPo.itemCode,
                                  itemDescription: cleanItemDescription(fallbackPo.itemDescription),
                                  department: fallbackPo.department || row.department,
                                  manufacturer: fallbackPo.manufacturer || row.manufacturer,
                                  relevantSystem: fallbackPo.relevantSystem || row.relevantSystem,
                                  uom: fallbackPo.uom || row.uom,
                                }
                              : { ...row, itemCode: val.toUpperCase() }
                          )
                        );
                      }}
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono uppercase"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Item Description *</label>
                    <input
                      type="text"
                      required
                      value={line.itemDescription}
                      onChange={(e) =>
                        setMultiPoLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, itemDescription: e.target.value } : row))
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Department *</label>
                    <select
                      value={line.department}
                      onChange={(e) =>
                        setMultiPoLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, department: e.target.value } : row))
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      {effectiveSettings.departments.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">UOM *</label>
                    <select
                      value={line.uom}
                      onChange={(e) =>
                        setMultiPoLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, uom: e.target.value } : row))
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    >
                      {effectiveSettings.uoms.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-end gap-1.5">
                    <div className="flex-1">
                      <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Manufacturer</label>
                      <input
                        type="text"
                        value={line.manufacturer}
                        onChange={(e) =>
                          setMultiPoLines((prev) =>
                            prev.map((row, i) => (i === idx ? { ...row, manufacturer: e.target.value } : row))
                          )
                        }
                        className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Unit Price *</label>
                    <input
                      type="number"
                      required
                      min={0}
                      step="0.01"
                      value={line.unitPrice}
                      onChange={(e) =>
                        setMultiPoLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, unitPrice: e.target.value } : row))
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">PO Qty *</label>
                    <input
                      type="number"
                      required
                      min={0.01}
                      step="0.01"
                      value={line.poOrderQty}
                      onChange={(e) =>
                        setMultiPoLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, poOrderQty: e.target.value } : row))
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 mb-0.5">Relevant System</label>
                    <input
                      type="text"
                      value={line.relevantSystem}
                      onChange={(e) =>
                        setMultiPoLines((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, relevantSystem: e.target.value } : row))
                        )
                      }
                      className="w-full px-2 py-1.5 text-xs border border-slate-300 rounded bg-white"
                    />
                  </div>
                  <div className="sm:col-span-2 flex items-end justify-between gap-2">
                    <div className="text-xs font-mono font-semibold text-slate-800 pb-1.5">
                      Line: {formatCurrency((Number(line.unitPrice) || 0) * (Number(line.poOrderQty) || 0), effectiveSettings.currencySymbol)}
                    </div>
                    {multiPoLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setMultiPoLines((prev) => prev.filter((_, i) => i !== idx))}
                        className="px-2.5 py-1.5 text-[11px] text-rose-700 border border-rose-200 rounded hover:bg-rose-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={closeMultiPoModal}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                submitting ||
                multiPoSerialStatus === 'reserving' ||
                multiPoSerialStatus === 'error' ||
                !multiPoBatchValidation.valid
              }
              className="px-5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (uploadStatus || 'Creating PO...') : `Create PO (${multiPoLines.length} Line${multiPoLines.length > 1 ? 's' : ''})`}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: PO AUTO-RETRIEVAL BATCH DELIVERY RECEIPT */}
      <Modal
        open={batchReceiveOpen}
        onClose={() => setBatchReceiveOpen(false)}
        title="Receive Material Delivery by PO"
        subtitle="Select a Purchase Order to auto-retrieve Supplier, Project, Materials, Quantities, and Unit Prices"
        maxWidthClass="max-w-4xl"
      >
        <form onSubmit={handleBatchReceiveSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-slate-700 mb-1">Select Purchase Order *</label>
              <select
                required
                value={batchReceivePoKey}
                onChange={(e) => handleBatchReceivePoChange(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white font-mono"
              >
                {openPoGroups.map((g) => (
                  <option key={g.key} value={g.key}>
                    {g.poNumber} ({g.projectCode}) — {g.lines.length} item(s)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">DN Number *</label>
              <input
                type="text"
                required
                value={batchDnNumber}
                onChange={(e) => setBatchDnNumber(e.target.value)}
                placeholder="DN-2026-901"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Received Date *</label>
              <DateInputDMY
                required
                value={batchReceivedDate}
                onChange={(val) => setBatchReceivedDate(val)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {selectedPoGroup && (
            <>
              <div className="grid grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div>
                  <span className="text-slate-500 block">Project Code (Auto)</span>
                  <span className="font-mono font-semibold text-slate-900">{selectedPoGroup.projectCode}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Supplier Name (Auto)</span>
                  <span className="font-semibold text-slate-900">{selectedPoGroup.supplierName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">PO Line Items</span>
                  <span className="font-mono font-semibold text-teal-700">{selectedPoGroup.lines.length} materials</span>
                </div>
              </div>

              <div className="border border-slate-200 rounded-lg erp-table-scroll-compact erp-scroll">
                <table className="w-full text-xs text-left border-collapse">
                  <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                    <tr>
                      <th className="px-3 py-2">S.No</th>
                      <th className="px-3 py-2">Item Code</th>
                      <th className="px-3 py-2">Description</th>
                      <th className="px-3 py-2 text-right">PO Qty</th>
                      <th className="px-3 py-2 text-right">Prev. Recvd</th>
                      <th className="px-3 py-2 text-right">Remaining</th>
                      <th className="px-3 py-2 text-right">Unit Price</th>
                      <th className="px-3 py-2 text-right">Receive Now Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {selectedPoGroup.lines.map((line, lIdx) => (
                      <tr key={line.id}>
                        <td className="px-3 py-2 font-mono tabular-nums text-slate-500">
                          {getSequentialSerialNumber(lIdx)}
                        </td>
                        <td className="px-3 py-2 font-mono font-semibold">{line.itemCode}</td>
                        <td className="px-3 py-2">{cleanItemDescription(line.itemDescription)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatQty(line.poOrderQty)} {line.uom}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums text-teal-700">{formatQty(line.totalReceivedQty)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums font-semibold">{formatQty(line.remainingPoQty)}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{formatCurrency(line.unitPrice, effectiveSettings.currencySymbol)}</td>
                        <td className="px-3 py-2 text-right">
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={batchLineQtys[line.id] ?? '0'}
                            onChange={(e) => setBatchLineQtys({ ...batchLineQtys, [line.id]: e.target.value })}
                            className="w-24 px-2 py-1 text-xs border border-slate-300 rounded font-mono text-right"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                value={batchRemarks}
                onChange={(e) => setBatchRemarks(e.target.value)}
                placeholder="Optional inspection/delivery note"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Attach Delivery Note Document(s) (Optional, Multi-file)</label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setBatchDnFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {batchDnFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">{batchDnFiles.length} DN file(s) selected</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload MTC (Material Test Certificate) (Optional, Multi-file)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setBatchMtcFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {batchMtcFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-sky-700 font-medium">{batchMtcFiles.length} MTC file(s) selected</p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload Supplier VAT Invoice (Optional, Multi-file)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setBatchVatFiles(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {batchVatFiles.length > 0 && (
                <p className="mt-1 text-[11px] text-purple-700 font-medium">
                  {batchVatFiles.length} VAT Invoice file(s) selected
                </p>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setBatchReceiveOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !selectedPoGroup}
              className="px-5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              {submitting ? (uploadStatus || 'Confirming Delivery...') : 'Confirm Material Receipt'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: EDIT CONFIRMED RECEIPT (GRN) */}
      <Modal
        open={Boolean(editReceiptTarget)}
        onClose={() => setEditReceiptTarget(null)}
        title="Edit Confirmed Material Receipt"
        subtitle={
          editReceiptTarget
            ? `${editReceiptTarget.projectCode} · PO ${editReceiptTarget.poNumber} · ${editReceiptTarget.itemCode}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {editReceiptTarget && (
          <form onSubmit={handleEditReceiptSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">DN Number *</label>
                <input
                  type="text"
                  required
                  value={editRecForm.dnNumber}
                  onChange={(e) => setEditRecForm({ ...editRecForm, dnNumber: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Received Date *</label>
                <DateInputDMY
                  required
                  value={editRecForm.receivedDate}
                  onChange={(val) => setEditRecForm({ ...editRecForm, receivedDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Stock IN Qty ({editReceiptTarget.uom}) *
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={editRecForm.stockInQty}
                  onChange={(e) => setEditRecForm({ ...editRecForm, stockInQty: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Expiry Date</label>
                <DateInputDMY
                  allowClear
                  value={editRecForm.expiryDate}
                  onChange={(val) => setEditRecForm({ ...editRecForm, expiryDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
              <input
                type="text"
                value={editRecForm.remarks}
                onChange={(e) => setEditRecForm({ ...editRecForm, remarks: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Modification *</label>
              <input
                type="text"
                required
                value={editRecForm.reason}
                onChange={(e) => setEditRecForm({ ...editRecForm, reason: e.target.value })}
                placeholder="Recorded in Audit Log"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditReceiptTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Revised Receipt'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* DOCUMENT PREVIEW & VERSION MODAL */}
      <DocumentPreviewModal
        open={Boolean(docModalState)}
        onClose={() => setDocModalState(null)}
        title={docModalState?.title || 'Document Preview'}
        documents={
          docModalState
            ? documents.filter((d) => {
                if (d.projectId !== docModalState.projectId) return false;
                const allowedCats =
                  docModalState.allowedCategories ||
                  (docModalState.includeDeliveryNotes
                    ? ['PURCHASE_ORDER', 'DELIVERY_NOTE', 'MTC', 'SUPPLIER_VAT_INVOICE']
                    : [docModalState.category]);
                const normalizedCat = d.category === 'PO_DOCUMENT' ? 'PURCHASE_ORDER' : d.category;
                if (!allowedCats.includes(normalizedCat as 'PURCHASE_ORDER' | 'DELIVERY_NOTE' | 'MTC' | 'SUPPLIER_VAT_INVOICE')) {
                  return false;
                }
                const poUpper = (docModalState.poNumber || '').toUpperCase();
                const dnUpper = (docModalState.dnNumber || '').toUpperCase();
                const matchPo = Boolean(poUpper && (d.poNumber || '').toUpperCase() === poUpper);
                const matchDirectDn = Boolean(dnUpper && (d.dnNumber || '').toUpperCase() === dnUpper);
                const matchRec =
                  Boolean(docModalState.recordId && d.recordId === docModalState.recordId) ||
                  Boolean(
                    docModalState.linkedReceiptIds &&
                      d.recordId &&
                      docModalState.linkedReceiptIds.includes(d.recordId)
                  );
                const matchLinkedDn = Boolean(
                  docModalState.linkedDnNumbers &&
                    d.dnNumber &&
                    docModalState.linkedDnNumbers.includes(d.dnNumber.toUpperCase())
                );
                if (normalizedCat === 'PURCHASE_ORDER') {
                  return matchPo || Boolean(docModalState.recordId && d.recordId === docModalState.recordId);
                }
                if (normalizedCat === 'DELIVERY_NOTE') {
                  return matchPo || matchDirectDn || matchRec || matchLinkedDn;
                }
                // MTC & SUPPLIER_VAT_INVOICE
                return matchPo || matchDirectDn || matchRec || matchLinkedDn;
              })
            : []
        }
        uploadContext={
          docModalState
            ? {
                category: docModalState.category,
                allowedUploadCategories:
                  docModalState.allowedCategories ||
                  (docModalState.includeDeliveryNotes
                    ? ['PURCHASE_ORDER', 'DELIVERY_NOTE', 'MTC', 'SUPPLIER_VAT_INVOICE']
                    : undefined),
                projectId: docModalState.projectId,
                projectCode: docModalState.projectCode,
                projectName: docModalState.projectName,
                itemCode: docModalState.itemCode,
                itemDescription: docModalState.itemDescription,
                poNumber: docModalState.poNumber,
                dnNumber: docModalState.dnNumber,
                supplierName: docModalState.supplierName,
                recordId: docModalState.recordId,
              }
            : undefined
        }
      />
    </div>
  );
};
