import React, { useEffect, useMemo, useState } from 'react';
import {
  Plus,
  Search,
  RotateCcw,
  Printer,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Pencil,
  Paperclip,
  Trash2,
  Layers,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useErpData } from '../context/ErpDataContext';
import { useDateFormat } from '../context/DateFormatContext';
import { NavFilterState, ReturnCondition, StockIssue, StockReturn } from '../types/erp';
import {
  createMultiLineStockIssue,
  updateStockIssue,
  deleteStockIssue,
  createStockReturnRequest,
  processStockReturnDecision,
  deleteStockReturn,
  uploadErpDocument,
} from '../services/erpService';
import { cleanItemDescription, formatCurrency, formatDateDMY, formatQty, getTodayISO, round2 } from '../utils/formatters';
import { clampPageNumber, getSequentialSerialNumber } from '../utils/sequentialNumbering';
import { Modal } from '../components/ui/Modal';
import { ConfirmDialog } from '../components/ui/ConfirmDialog';
import { Pagination } from '../components/ui/Pagination';
import { PrintVoucherModal } from '../components/ui/PrintVoucherModal';
import { DocumentPreviewModal, formatFileSize } from '../components/ui/DocumentPreviewModal';
import { DateInputDMY } from '../components/ui/DateInputDMY';
import { useToast } from '../components/ui/Toast';

interface StockOutPageProps {
  initialFilter?: NavFilterState;
  filterKey?: number;
}

export const StockOutPage: React.FC<StockOutPageProps> = ({ initialFilter, filterKey }) => {
  const { profile, actorInfo, isAdmin, canAccessProject, canAddInModule, canEditInModule, canDeleteInModule, canManageInModule } = useAuth();
  const canIssueStock = canAddInModule('stockOut');
  const canEditStockOut = canEditInModule('stockOut');
  const canDeleteStockOut = canDeleteInModule('stockOut');
  const canApproveReturns = canManageInModule('stockOut');
  const {
    accessibleProjects,
    selectedProjectId,
    inventoryBalances,
    stockIssues,
    stockReturns,
    documents,
    effectiveSettings,
  } = useErpData();
  const { showToast } = useToast();
  useDateFormat();

  const [activeTab, setActiveTab] = useState<'issues' | 'returns'>('issues');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    if (!initialFilter) return;
    if (initialFilter.tab === 'issues' || initialFilter.tab === 'returns') {
      setActiveTab(initialFilter.tab);
      setPage(1);
    }
    if (initialFilter.searchQuery !== undefined) {
      setSearchQuery(initialFilter.searchQuery);
      setPage(1);
    }
  }, [initialFilter, filterKey]);

  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [editIssueTarget, setEditIssueTarget] = useState<StockIssue | null>(null);
  const [docTargetIssue, setDocTargetIssue] = useState<StockIssue | null>(null);
  const [returnTargetIssue, setReturnTargetIssue] = useState<StockIssue | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{
    ret: StockReturn;
    decision: 'Accepted' | 'Rejected';
  } | null>(null);
  const [printVoucherState, setPrintVoucherState] = useState<{
    focusIssue: StockIssue | null;
    lines: StockIssue[];
  } | null>(null);
  const [selectedIssueIds, setSelectedIssueIds] = useState<Set<string>>(() => new Set());
  const [deleteIssueTarget, setDeleteIssueTarget] = useState<StockIssue | null>(null);
  const [deleteReturnTarget, setDeleteReturnTarget] = useState<StockReturn | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState<string | null>(null);

  useEffect(() => {
    setPage(1);
    setIssueModalOpen(false);
    setEditIssueTarget(null);
    setDocTargetIssue(null);
    setReturnTargetIssue(null);
    setDecisionTarget(null);
    setPrintVoucherState(null);
    setSelectedIssueIds(new Set());
    setDeleteIssueTarget(null);
    setDeleteReturnTarget(null);
    setIssueHeader((prev) => ({
      ...prev,
      projectId: selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '',
    }));
    setIssueLines([createEmptyIssueLine()]);
  }, [selectedProjectId, accessibleProjects]);

  const scopedIssues = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stockIssues
      .filter((i) => {
        if (!canAccessProject(i.projectId)) return false;
        if (selectedProjectId !== 'ALL' && i.projectId !== selectedProjectId) return false;
        if (!q) return true;
        return (
          i.projectCode.toLowerCase().includes(q) ||
          i.sirNo.toLowerCase().includes(q) ||
          i.itemCode.toLowerCase().includes(q) ||
          cleanItemDescription(i.itemDescription).toLowerCase().includes(q) ||
          i.poNumber.toLowerCase().includes(q) ||
          i.issuedToLocation.toLowerCase().includes(q) ||
          i.requestedBy.toLowerCase().includes(q) ||
          formatDateDMY(i.issueDate, '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [stockIssues, selectedProjectId, searchQuery, profile]);

  const sirGroupMap = useMemo(() => {
    const map = new Map<string, StockIssue[]>();
    for (const iss of stockIssues) {
      if (!canAccessProject(iss.projectId)) continue;
      const key = `${iss.projectId}__${iss.sirNo.trim().toUpperCase()}`;
      const existing = map.get(key);
      if (existing) existing.push(iss);
      else map.set(key, [iss]);
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
    }
    return map;
  }, [stockIssues, profile]);

  const scopedReturns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return stockReturns
      .filter((r) => {
        if (!canAccessProject(r.projectId)) return false;
        if (selectedProjectId !== 'ALL' && r.projectId !== selectedProjectId) return false;
        if (!q) return true;
        return (
          r.projectCode.toLowerCase().includes(q) ||
          r.originalSirNo.toLowerCase().includes(q) ||
          r.itemCode.toLowerCase().includes(q) ||
          cleanItemDescription(r.itemDescription).toLowerCase().includes(q) ||
          r.poNumber.toLowerCase().includes(q) ||
          formatDateDMY(r.returnDate, '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(a.serialNo) - Number(b.serialNo));
  }, [stockReturns, selectedProjectId, searchQuery, profile]);

  const activeRows = activeTab === 'issues' ? scopedIssues : scopedReturns;
  const safePage = useMemo(
    () => clampPageNumber(page, activeRows.length, pageSize),
    [page, activeRows.length, pageSize]
  );
  const pagedRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return activeRows.slice(start, start + pageSize);
  }, [activeRows, safePage, pageSize]);

  const nextIssueSerial = useMemo(
    () => (stockIssues.length > 0 ? Math.max(...stockIssues.map((i) => i.serialNo)) + 1 : 1),
    [stockIssues]
  );
  const nextReturnSerial = useMemo(
    () => (stockReturns.length > 0 ? Math.max(...stockReturns.map((r) => r.serialNo)) + 1 : 1),
    [stockReturns]
  );

  // =========================================================================
  // MULTI-LINE STOCK OUT ISSUE FORM WITH ITEM LOOKUP & MULTI-PO SELECTION
  // =========================================================================
  interface IssueLineDraft {
    key: string;
    itemCode: string;
    balanceId: string;
    stockOutQty: string;
  }

  const createEmptyIssueLine = (): IssueLineDraft => ({
    key: `line_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    itemCode: '',
    balanceId: '',
    stockOutQty: '',
  });

  const [issueHeader, setIssueHeader] = useState({
    serialNo: nextIssueSerial,
    projectId: selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '',
    issueDate: getTodayISO(),
    sirNo: '',
    issuedToLocation: '',
    requestedBy: '',
    stockReturnNote: '',
  });
  const [issueLines, setIssueLines] = useState<IssueLineDraft[]>(() => [createEmptyIssueLine()]);
  const [issueAttachments, setIssueAttachments] = useState<File[]>([]);
  const [printAfterSubmit, setPrintAfterSubmit] = useState(false);

  const openIssueModal = () => {
    setIssueHeader({
      serialNo: nextIssueSerial,
      projectId: selectedProjectId !== 'ALL' ? selectedProjectId : accessibleProjects[0]?.id || '',
      issueDate: getTodayISO(),
      sirNo: '',
      issuedToLocation: '',
      requestedBy: '',
      stockReturnNote: '',
    });
    setIssueLines([createEmptyIssueLine()]);
    setIssueAttachments([]);
    setPrintAfterSubmit(false);
    setIssueModalOpen(true);
  };

  const addIssueLine = (count = 1) => {
    setIssueLines((prev) => {
      const additions = Array.from({ length: count }, () => createEmptyIssueLine());
      return [...prev, ...additions];
    });
  };

  const removeIssueLine = (key: string) => {
    setIssueLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  };

  // Balances in selected project with available qty > 0
  const projectAvailableBalances = useMemo(() => {
    return inventoryBalances.filter((b) => b.projectId === issueHeader.projectId && b.balanceQty > 0);
  }, [inventoryBalances, issueHeader.projectId]);

  const balanceById = useMemo(
    () => new Map(projectAvailableBalances.map((b) => [b.id, b])),
    [projectAvailableBalances]
  );

  // Unique Item Codes available in selected project
  const availableItemCodesInProject = useMemo(() => {
    const seen = new Map<string, string>();
    for (const b of projectAvailableBalances) {
      if (!seen.has(b.itemCode)) seen.set(b.itemCode, cleanItemDescription(b.itemDescription));
    }
    return Array.from(seen.entries()).map(([itemCode, itemDescription]) => ({ itemCode, itemDescription }));
  }, [projectAvailableBalances]);

  const handleLineItemCodeChange = (lineKey: string, val: string) => {
    const code = val.toUpperCase();
    const matches = projectAvailableBalances.filter((b) => b.itemCode.toUpperCase() === code.trim());
    setIssueLines((prev) =>
      prev.map((l) =>
        l.key !== lineKey
          ? l
          : {
              ...l,
              itemCode: code,
              balanceId: matches.length === 1 ? matches[0].id : '',
            }
      )
    );
  };

  const handleLineFieldChange = (lineKey: string, patch: Partial<IssueLineDraft>) => {
    setIssueLines((prev) => prev.map((l) => (l.key === lineKey ? { ...l, ...patch } : l)));
  };

  const totalQtyByBalanceInDraft = useMemo(() => {
    const totals = new Map<string, number>();
    for (const line of issueLines) {
      if (!line.balanceId) continue;
      const qty = round2(Number(line.stockOutQty) || 0);
      totals.set(line.balanceId, round2((totals.get(line.balanceId) || 0) + qty));
    }
    return totals;
  }, [issueLines]);

  const issueLinesSummary = useMemo(() => {
    let totalQty = 0;
    let totalAmount = 0;
    let hasValidationError = false;

    for (const line of issueLines) {
      const bal = line.balanceId ? balanceById.get(line.balanceId) : undefined;
      const qty = round2(Number(line.stockOutQty) || 0);
      if (!bal || qty <= 0) {
        hasValidationError = true;
        continue;
      }
      const combinedRequested = totalQtyByBalanceInDraft.get(bal.id) || qty;
      if (combinedRequested > bal.balanceQty) {
        hasValidationError = true;
      }
      totalQty = round2(totalQty + qty);
      totalAmount = round2(totalAmount + round2(qty * bal.unitPrice));
    }

    return {
      totalQty,
      totalAmount,
      hasValidationError,
    };
  }, [issueLines, balanceById, totalQtyByBalanceInDraft]);

  const handleIssueSubmit = async (e: React.FormEvent, shouldPrintAfter = printAfterSubmit) => {
    e.preventDefault();
    if (!profile) return;

    const project = accessibleProjects.find((p) => p.id === issueHeader.projectId);
    if (!project) {
      showToast('error', 'Project Required', 'Select a valid project.');
      return;
    }

    for (let idx = 0; idx < issueLines.length; idx++) {
      const line = issueLines[idx];
      const bal = line.balanceId ? balanceById.get(line.balanceId) : undefined;
      const qty = round2(Number(line.stockOutQty) || 0);
      if (!bal) {
        showToast(
          'error',
          `Line #${idx + 1}: Item & PO Required`,
          'Enter a valid Item Code and select a Purchase Order with available balance.'
        );
        return;
      }
      if (qty <= 0) {
        showToast('error', `Line #${idx + 1}: Invalid Quantity`, 'Stock Out Quantity must be greater than zero.');
        return;
      }
      const totalRequestedForBal = totalQtyByBalanceInDraft.get(bal.id) || qty;
      if (totalRequestedForBal > bal.balanceQty) {
        showToast(
          'error',
          'Insufficient Stock',
          `${bal.itemCode} (PO ${bal.poNumber}) total requested (${formatQty(totalRequestedForBal)}) exceeds available balance (${formatQty(bal.balanceQty)} ${bal.uom}).`
        );
        return;
      }
    }
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      const result = await createMultiLineStockIssue(
        actor,
        {
          startSerialNo: Number(issueHeader.serialNo) || nextIssueSerial,
          projectId: project.id,
          projectCode: project.projectCode,
          issueDate: issueHeader.issueDate,
          sirNo: issueHeader.sirNo,
          issuedToLocation: issueHeader.issuedToLocation,
          requestedBy: issueHeader.requestedBy,
          stockReturnNote: issueHeader.stockReturnNote,
        },
        issueLines.map((l) => ({
          balanceId: l.balanceId,
          stockOutQty: Number(l.stockOutQty) || 0,
        }))
      );

      let uploadWarning: string | null = null;
      let totalSavedBytes = 0;
      if (issueAttachments.length > 0 && result.createdIssues.length > 0) {
        const firstLine = result.createdIssues[0];
        const joinedItemCodes = Array.from(new Set(result.createdIssues.map((c) => c.itemCode))).join(', ');
        const joinedPoNumbers = Array.from(new Set(result.createdIssues.map((c) => c.poNumber))).join(', ');
        const joinedSuppliers = Array.from(new Set(result.createdIssues.map((c) => c.supplierName))).join(', ');
        try {
          for (let i = 0; i < issueAttachments.length; i++) {
            const file = issueAttachments[i];
            setUploadStatus(`Optimizing & uploading SIR file ${i + 1}/${issueAttachments.length}...`);
            const docRes = await uploadErpDocument(
              actor,
              {
                file,
                category: 'STOCK_ISSUE',
                projectId: project.id,
                projectCode: project.projectCode,
                projectName: project.projectName,
                itemCode: joinedItemCodes,
                itemDescription:
                  result.createdIssues.length > 1
                    ? `Multi-line SIR (${result.createdIssues.length} items): ${firstLine.itemDescription}`
                    : cleanItemDescription(firstLine.itemDescription),
                poNumber: joinedPoNumbers,
                sirNumber: issueHeader.sirNo,
                supplierName: joinedSuppliers,
                recordId: result.issueIds[0],
                notes: `SIR ${issueHeader.sirNo} issue voucher (${result.createdIssues.length} line${result.createdIssues.length === 1 ? '' : 's'})`,
                allowReplace: isAdmin,
                attachmentMode: 'additional',
              },
              undefined,
              (info) =>
                setUploadStatus(
                  `SIR file ${i + 1}/${issueAttachments.length}: ${info.message} (${info.percent}%)${
                    info.compressionPercent ? ` [-${info.compressionPercent}%]` : ''
                  }`
                )
            );
            totalSavedBytes += docRes.spaceSavedBytes || 0;
          }
        } catch (uploadErr) {
          uploadWarning = uploadErr instanceof Error ? uploadErr.message : 'Unable to upload SIR attachment.';
        }
      }

      if (uploadWarning) {
        showToast(
          'info',
          'Stock Out Saved — Attachment Warning',
          `SIR ${issueHeader.sirNo} (${result.issueIds.length} line${result.issueIds.length === 1 ? '' : 's'}) recorded, but attachment upload had an issue: ${uploadWarning}`
        );
      } else {
        const savedSuffix = totalSavedBytes > 0 ? ` Compressed SIR saved ${formatFileSize(totalSavedBytes)}.` : '';
        showToast(
          'success',
          'Stock Issue Confirmed',
          `SIR ${issueHeader.sirNo} issued ${result.issueIds.length} material line${result.issueIds.length === 1 ? '' : 's'}.${savedSuffix}`
        );
      }
      setIssueModalOpen(false);
      setPrintAfterSubmit(false);
      if (shouldPrintAfter && result.createdIssues.length > 0) {
        setPrintVoucherState({
          focusIssue: result.createdIssues[0],
          lines: result.createdIssues,
        });
      }
    } catch (err) {
      showToast('error', 'Issue Failed', err instanceof Error ? err.message : 'Unable to issue stock');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // EDIT STOCK OUT (TRANSACTIONAL REVERSAL + RE-APPLICATION)
  // =========================================================================
  const [editIssueForm, setEditIssueForm] = useState({
    issueDate: '',
    sirNo: '',
    stockOutQty: '',
    issuedToLocation: '',
    requestedBy: '',
    stockReturnNote: '',
    reason: '',
  });
  const [editIssueAttachments, setEditIssueAttachments] = useState<File[]>([]);

  const openEditIssueModal = (iss: StockIssue) => {
    setEditIssueTarget(iss);
    setEditIssueForm({
      issueDate: iss.issueDate,
      sirNo: iss.sirNo,
      stockOutQty: String(iss.stockOutQty),
      issuedToLocation: iss.issuedToLocation,
      requestedBy: iss.requestedBy,
      stockReturnNote: iss.stockReturnNote || '',
      reason: '',
    });
    setEditIssueAttachments([]);
  };

  const editIssueMaxAllowed = useMemo(() => {
    if (!editIssueTarget) return 0;
    const bal = inventoryBalances.find((b) => b.id === editIssueTarget.balanceId);
    return round2((bal?.balanceQty || 0) + editIssueTarget.stockOutQty);
  }, [editIssueTarget, inventoryBalances]);

  const handleEditIssueSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !editIssueTarget) return;
    setSubmitting(true);
    setUploadStatus(null);
    try {
      const actor = actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email };
      const projectName = accessibleProjects.find((p) => p.id === editIssueTarget.projectId)?.projectName;
      await updateStockIssue({
        actor,
        issue: editIssueTarget,
        issueDate: editIssueForm.issueDate,
        sirNo: editIssueForm.sirNo,
        stockOutQty: Number(editIssueForm.stockOutQty) || 0,
        issuedToLocation: editIssueForm.issuedToLocation,
        requestedBy: editIssueForm.requestedBy,
        stockReturnNote: editIssueForm.stockReturnNote,
        reason: editIssueForm.reason || 'Authorized Stock Out modification',
      });

      let uploadWarning: string | null = null;
      let totalSavedBytes = 0;
      if (editIssueAttachments.length > 0) {
        try {
          for (let i = 0; i < editIssueAttachments.length; i++) {
            const file = editIssueAttachments[i];
            setUploadStatus(`Optimizing & uploading SIR file ${i + 1}/${editIssueAttachments.length}...`);
            const docRes = await uploadErpDocument(
              actor,
              {
                file,
                category: 'STOCK_ISSUE',
                projectId: editIssueTarget.projectId,
                projectCode: editIssueTarget.projectCode,
                projectName,
                itemCode: editIssueTarget.itemCode,
                itemDescription: cleanItemDescription(editIssueTarget.itemDescription),
                poNumber: editIssueTarget.poNumber,
                sirNumber: editIssueForm.sirNo,
                supplierName: editIssueTarget.supplierName,
                recordId: editIssueTarget.id,
                notes: editIssueForm.reason || `SIR ${editIssueForm.sirNo} attachment`,
                allowReplace: isAdmin,
                attachmentMode: 'additional',
              },
              undefined,
              (info) =>
                setUploadStatus(
                  `SIR file ${i + 1}/${editIssueAttachments.length}: ${info.message} (${info.percent}%)${
                    info.compressionPercent ? ` [-${info.compressionPercent}%]` : ''
                  }`
                )
            );
            totalSavedBytes += docRes.spaceSavedBytes || 0;
          }
        } catch (uploadErr) {
          uploadWarning = uploadErr instanceof Error ? uploadErr.message : 'Unable to upload SIR attachment.';
        }
      }

      if (uploadWarning) {
        showToast(
          'info',
          'Stock Out Updated — Attachment Warning',
          `SIR ${editIssueForm.sirNo} updated, but attachment upload had an issue: ${uploadWarning}`
        );
      } else {
        const savedSuffix = totalSavedBytes > 0 ? ` Compressed SIR saved ${formatFileSize(totalSavedBytes)}.` : '';
        showToast('success', 'Stock Out Updated', `SIR ${editIssueForm.sirNo} updated and inventory recalculated.${savedSuffix}`);
      }
      setEditIssueTarget(null);
      setEditIssueAttachments([]);
    } catch (err) {
      showToast('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update stock out');
    } finally {
      setSubmitting(false);
      setUploadStatus(null);
    }
  };

  // =========================================================================
  // STOCK RETURN WORKFLOW
  // =========================================================================
  const [returnForm, setReturnForm] = useState({
    returnQty: '',
    returnDate: getTodayISO(),
    returnCondition: 'Good / Unused' as ReturnCondition,
    receivedBy: profile?.displayName || '',
    reason: '',
  });

  const openReturnModal = (issue: StockIssue) => {
    const remainingReturnable = round2(issue.stockOutQty - issue.returnedQty);
    setReturnTargetIssue(issue);
    setReturnForm({
      returnQty: String(remainingReturnable),
      returnDate: getTodayISO(),
      returnCondition: 'Good / Unused',
      receivedBy: profile?.displayName || '',
      reason: 'Unused site material returned to store',
    });
  };

  const handleReturnSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !returnTargetIssue) return;
    setSubmitting(true);
    try {
      await createStockReturnRequest({
        actor: actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        issue: returnTargetIssue,
        serialNo: nextReturnSerial,
        returnQty: Number(returnForm.returnQty) || 0,
        returnDate: returnForm.returnDate,
        returnCondition: returnForm.returnCondition,
        receivedBy: returnForm.receivedBy,
        reason: returnForm.reason,
      });
      showToast(
        'success',
        'Stock Return Logged',
        'Return request submitted for approval. Inventory increases once accepted.'
      );
      setReturnTargetIssue(null);
      setActiveTab('returns');
    } catch (err) {
      showToast('error', 'Return Failed', err instanceof Error ? err.message : 'Unable to log return');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReturnDecisionConfirm = async () => {
    if (!profile || !decisionTarget) return;
    setSubmitting(true);
    try {
      await processStockReturnDecision({
        actor: actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        stockReturn: decisionTarget.ret,
        decision: decisionTarget.decision,
        reason: `Return ${decisionTarget.decision} by ${profile.displayName}`,
      });
      showToast(
        'success',
        `Return ${decisionTarget.decision}`,
        decisionTarget.decision === 'Accepted'
          ? `Inventory balance increased by ${decisionTarget.ret.returnQty} ${decisionTarget.ret.uom}.`
          : 'Return rejected; inventory remains unchanged.'
      );
      setDecisionTarget(null);
    } catch (err) {
      showToast('error', 'Approval Failed', err instanceof Error ? err.message : 'Unable to process return');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteIssueConfirm = async () => {
    if (!profile || !deleteIssueTarget) return;
    setSubmitting(true);
    try {
      await deleteStockIssue(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deleteIssueTarget,
        `Deleted Stock Issue SIR ${deleteIssueTarget.sirNo}`
      );
      showToast('success', 'Stock Issue Deleted', `SIR ${deleteIssueTarget.sirNo} deleted and stock restored.`);
      setDeleteIssueTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete stock issue');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteReturnConfirm = async () => {
    if (!profile || !deleteReturnTarget) return;
    setSubmitting(true);
    try {
      await deleteStockReturn(
        actorInfo || { uid: profile.uid, displayName: profile.displayName, email: profile.email },
        deleteReturnTarget,
        `Deleted Stock Return for SIR ${deleteReturnTarget.originalSirNo}`
      );
      showToast('success', 'Stock Return Deleted', `Return record for SIR ${deleteReturnTarget.originalSirNo} deleted.`);
      setDeleteReturnTarget(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete stock return');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => {
              setActiveTab('issues');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'issues' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Stock Out Register ({scopedIssues.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('returns');
              setPage(1);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'returns' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Stock Returns &amp; Approvals ({scopedReturns.length})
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
              placeholder="Search SIR, item code, PO, location..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg w-60 focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>

          {activeTab === 'issues' && selectedIssueIds.size > 0 && (
            <button
              type="button"
              onClick={() => {
                const selectedLines = scopedIssues.filter((i) => selectedIssueIds.has(i.id));
                if (selectedLines.length > 0) {
                  setPrintVoucherState({ focusIssue: null, lines: selectedLines });
                }
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-teal-900 bg-teal-50 border border-teal-300 rounded-lg hover:bg-teal-100 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Combined SIR ({selectedIssueIds.size} Selected)
            </button>
          )}

          {canIssueStock && (
            <button
              type="button"
              onClick={openIssueModal}
              disabled={
                inventoryBalances.filter(
                  (b) =>
                    canAccessProject(b.projectId) &&
                    (selectedProjectId === 'ALL' || b.projectId === selectedProjectId) &&
                    b.balanceQty > 0
                ).length === 0
              }
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Issue Stock (Stock Out)
            </button>
          )}
        </div>
      </div>

      {/* TAB 1: STOCK OUT REGISTER */}
      {activeTab === 'issues' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="erp-table-scroll erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-3 text-center w-9">
                    <input
                      type="checkbox"
                      aria-label="Select all issues on current page"
                      checked={
                        (pagedRows as StockIssue[]).length > 0 &&
                        (pagedRows as StockIssue[]).every((i) => selectedIssueIds.has(i.id))
                      }
                      onChange={(e) => {
                        const pageItems = pagedRows as StockIssue[];
                        setSelectedIssueIds((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) {
                            pageItems.forEach((i) => next.add(i.id));
                          } else {
                            pageItems.forEach((i) => next.delete(i.id));
                          }
                          return next;
                        });
                      }}
                      className="rounded border-slate-500 text-teal-600 cursor-pointer"
                    />
                  </th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Serial No.</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Project Code</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Code</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Description</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Date of Issue</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">SIR-NO</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">PO NO</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">SUPPLIER</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">UOM</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">UNIT PRICE</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Stock Out Qty.</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Total Amount of Stock Out</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Issued to Location</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Requested by</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Stock Return Due to Not in Use</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap sticky right-0 z-30 bg-slate-900">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(pagedRows as StockIssue[]).length === 0 ? (
                  <tr>
                    <td colSpan={17} className="px-4 py-12 text-center text-slate-500">
                      No Stock Out issue records found. Confirm Stock IN receipts before issuing materials to site.
                    </td>
                  </tr>
                ) : (
                  (pagedRows as StockIssue[]).map((iss, idx) => {
                    const canReturnMore = iss.stockOutQty - iss.returnedQty > 0;
                    const sirKey = `${iss.projectId}__${iss.sirNo.trim().toUpperCase()}`;
                    const groupedSirLines = sirGroupMap.get(sirKey) || [iss];
                    const isChecked = selectedIssueIds.has(iss.id);
                    return (
                      <tr key={iss.id} className={isChecked ? 'bg-teal-50/40 hover:bg-teal-50/60' : 'hover:bg-slate-50'}>
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            aria-label={`Select SIR ${iss.sirNo} (${iss.itemCode})`}
                            checked={isChecked}
                            onChange={(e) => {
                              setSelectedIssueIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(iss.id);
                                else next.delete(iss.id);
                                return next;
                              });
                            }}
                            className="rounded border-slate-300 text-teal-700 cursor-pointer"
                          />
                        </td>
                        <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600">
                          {getSequentialSerialNumber(idx, safePage, pageSize)}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">{iss.projectCode}</td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{iss.itemCode}</td>
                        <td className="px-3 py-2.5 min-w-[220px] text-slate-900">{cleanItemDescription(iss.itemDescription)}</td>
                        <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatDateDMY(iss.issueDate)}</td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {iss.sirNo}
                          {groupedSirLines.length > 1 && (
                            <span className="ml-1.5 text-[10px] font-medium text-teal-700">
                              ({groupedSirLines.length}L)
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 font-mono whitespace-nowrap">{iss.poNumber}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{iss.supplierName}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{iss.uom}</td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatCurrency(iss.unitPrice, effectiveSettings.currencySymbol)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-slate-900">
                          {formatQty(iss.stockOutQty)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                          {formatCurrency(iss.totalAmount, effectiveSettings.currencySymbol)}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{iss.issuedToLocation}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap">{iss.requestedBy}</td>
                        <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">
                          {iss.returnedQty > 0 ? (
                            <span className="font-mono font-medium text-amber-800">
                              {formatQty(iss.returnedQty)} {iss.uom} returned
                            </span>
                          ) : (
                            iss.stockReturnNote || '0'
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap sticky right-0 bg-white border-l border-slate-100">
                          <div className="inline-flex items-center gap-1.5">
                            {canEditStockOut && (
                              <button
                                type="button"
                                onClick={() => openEditIssueModal(iss)}
                                className="p-1.5 text-slate-500 hover:text-teal-700 rounded hover:bg-slate-100 cursor-pointer"
                                title="Edit Stock Out (Admin)"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setDocTargetIssue(iss)}
                              className={`p-1.5 rounded hover:bg-slate-100 cursor-pointer ${
                                documents.some(
                                  (d) =>
                                    d.projectId === iss.projectId &&
                                    d.category === 'STOCK_ISSUE' &&
                                    ((d.sirNumber || '').toUpperCase() === iss.sirNo.toUpperCase() || d.recordId === iss.id)
                                )
                                  ? 'text-teal-700'
                                  : 'text-slate-400 hover:text-slate-700'
                              }`}
                              title="SIR Documents & Attachments"
                            >
                              <Paperclip className="w-3.5 h-3.5" />
                            </button>
                            {canIssueStock && canReturnMore && (
                              <button
                                type="button"
                                onClick={() => openReturnModal(iss)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Return
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPrintVoucherState({ focusIssue: iss, lines: groupedSirLines })}
                              title={
                                groupedSirLines.length > 1
                                  ? `Print combined SIR ${iss.sirNo} (${groupedSirLines.length} lines)`
                                  : `Print SIR ${iss.sirNo}`
                              }
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 border border-slate-300 rounded hover:bg-slate-100 cursor-pointer"
                            >
                              <Printer className="w-3 h-3" />
                              {groupedSirLines.length > 1 ? `SIR (${groupedSirLines.length})` : 'SIR'}
                            </button>
                            {canDeleteStockOut && (
                              <button
                                type="button"
                                onClick={() => setDeleteIssueTarget(iss)}
                                className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                                title="Delete Stock Out Record (Admin)"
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
            totalItems={scopedIssues.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* TAB 2: STOCK RETURNS & APPROVALS */}
      {activeTab === 'returns' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="erp-table-scroll erp-scroll">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-slate-900 text-slate-100 sticky top-0 z-20">
                <tr>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">S.No</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Project</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Code</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Item Description</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Original SIR-NO</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Return Date</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">PO No.</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Return Qty</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Return Value</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Condition</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Received By</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Approved By</th>
                  <th className="px-3 py-3 font-semibold whitespace-nowrap">Status</th>
                  <th className="px-3 py-3 font-semibold text-right whitespace-nowrap">Approval</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(pagedRows as StockReturn[]).length === 0 ? (
                  <tr>
                    <td colSpan={14} className="px-4 py-12 text-center text-slate-500">
                      No stock return records logged yet.
                    </td>
                  </tr>
                ) : (
                  (pagedRows as StockReturn[]).map((ret, idx) => (
                    <tr key={ret.id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-600">
                        {getSequentialSerialNumber(idx, safePage, pageSize)}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-medium text-slate-900 whitespace-nowrap">{ret.projectCode}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-teal-800 whitespace-nowrap">{ret.itemCode}</td>
                      <td className="px-3 py-2.5 max-w-[220px] truncate">{cleanItemDescription(ret.itemDescription)}</td>
                      <td className="px-3 py-2.5 font-mono font-semibold whitespace-nowrap">{ret.originalSirNo}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">{formatDateDMY(ret.returnDate)}</td>
                      <td className="px-3 py-2.5 font-mono whitespace-nowrap">{ret.poNumber}</td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold">
                        {formatQty(ret.returnQty)} {ret.uom}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                        {formatCurrency(ret.returnValue, effectiveSettings.currencySymbol)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{ret.returnCondition}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{ret.receivedBy}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{ret.approvedBy || '—'}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            ret.approvalStatus === 'Accepted'
                              ? 'text-emerald-700'
                              : ret.approvalStatus === 'Rejected'
                              ? 'text-rose-700'
                              : 'text-amber-700'
                          }`}
                        >
                          {ret.approvalStatus === 'Accepted' && <CheckCircle2 className="w-3.5 h-3.5" />}
                          {ret.approvalStatus === 'Rejected' && <XCircle className="w-3.5 h-3.5" />}
                          {ret.approvalStatus === 'Pending Approval' && <Clock className="w-3.5 h-3.5" />}
                          {ret.approvalStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {ret.approvalStatus === 'Pending Approval' ? (
                            canApproveReturns ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setDecisionTarget({ ret, decision: 'Accepted' })}
                                  className="px-2.5 py-1 text-[11px] font-medium text-white bg-emerald-700 rounded hover:bg-emerald-800 cursor-pointer"
                                >
                                  Accept
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDecisionTarget({ ret, decision: 'Rejected' })}
                                  className="px-2.5 py-1 text-[11px] font-medium text-rose-700 border border-rose-300 rounded hover:bg-rose-50 cursor-pointer"
                                >
                                  Reject
                                </button>
                              </>
                            ) : (
                              <span className="text-slate-400">Admin Approval Required</span>
                            )
                          ) : (
                            <span className="text-slate-400">Finalized</span>
                          )}
                          {canDeleteStockOut && (
                            <button
                              type="button"
                              onClick={() => setDeleteReturnTarget(ret)}
                              className="p-1.5 text-slate-500 hover:text-rose-700 rounded hover:bg-slate-100 cursor-pointer"
                              title="Delete Stock Return Record (Admin)"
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
            totalItems={scopedReturns.length}
            pageSize={pageSize}
            onPageChange={setPage}
            onPageSizeChange={(s) => {
              setPageSize(s);
              setPage(1);
            }}
          />
        </div>
      )}

      {/* MODAL: MULTI-LINE STOCK ISSUE (1 TO 10+ LINES UNDER SINGLE SIR) */}
      <Modal
        open={issueModalOpen}
        onClose={() => setIssueModalOpen(false)}
        title="Issue Material (Stock Out — Single or Multi-Line SIR)"
        subtitle="Add 1 to 10+ material line items under one SIR voucher. Enter Item Code to retrieve PO, Supplier, UOM, Unit Price, and available balance."
        maxWidthClass="max-w-5xl"
      >
        <form onSubmit={(e) => handleIssueSubmit(e, printAfterSubmit)} className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Starting Serial No. *</label>
              <input
                type="number"
                required
                min={1}
                value={issueHeader.serialNo}
                onChange={(e) => setIssueHeader({ ...issueHeader, serialNo: Number(e.target.value) })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project Code *</label>
              <select
                required
                disabled={selectedProjectId !== 'ALL'}
                value={issueHeader.projectId}
                onChange={(e) => {
                  setIssueHeader({ ...issueHeader, projectId: e.target.value });
                  setIssueLines([createEmptyIssueLine()]);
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
              <label className="block text-xs font-medium text-slate-700 mb-1">Date of Issue *</label>
              <DateInputDMY
                required
                value={issueHeader.issueDate}
                onChange={(val) => setIssueHeader({ ...issueHeader, issueDate: val })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">SIR-NO *</label>
              <input
                type="text"
                required
                value={issueHeader.sirNo}
                onChange={(e) => setIssueHeader({ ...issueHeader, sirNo: e.target.value })}
                placeholder="SIR-2026-002"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Issued to Location *</label>
              <input
                type="text"
                required
                value={issueHeader.issuedToLocation}
                onChange={(e) => setIssueHeader({ ...issueHeader, issuedToLocation: e.target.value })}
                placeholder="e.g., Tower A - Floor 4 Mechanical Room"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Requested by *</label>
              <input
                type="text"
                required
                value={issueHeader.requestedBy}
                onChange={(e) => setIssueHeader({ ...issueHeader, requestedBy: e.target.value })}
                placeholder="Site Engineer / Foreman name"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <datalist id="available-project-items">
            {availableItemCodesInProject.map((item) => (
              <option key={item.itemCode} value={item.itemCode}>
                {cleanItemDescription(item.itemDescription)}
              </option>
            ))}
          </datalist>

          {/* Dynamic Multi-Line Material Items */}
          <div className="space-y-2.5 border border-slate-200 rounded-xl p-3.5 bg-slate-50/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-700" />
                <h4 className="text-xs font-semibold text-slate-900">
                  SIR Material Line Items ({issueLines.length})
                </h4>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => addIssueLine(1)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Material Line
                </button>
                {issueLines.length < 10 && (
                  <button
                    type="button"
                    onClick={() => addIssueLine(5)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 cursor-pointer"
                  >
                    +5 Lines
                  </button>
                )}
              </div>
            </div>

            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1 erp-scroll">
              {issueLines.map((line, lineIdx) => {
                const code = line.itemCode.trim().toUpperCase();
                const matchingPos = code
                  ? projectAvailableBalances.filter((b) => b.itemCode.toUpperCase() === code)
                  : [];
                const lineBal = line.balanceId
                  ? matchingPos.find((b) => b.id === line.balanceId) || null
                  : matchingPos.length === 1
                  ? matchingPos[0]
                  : null;
                const qtyVal = round2(Number(line.stockOutQty) || 0);
                const combinedBalReq = lineBal ? totalQtyByBalanceInDraft.get(lineBal.id) || qtyVal : qtyVal;
                const lineExceeds = Boolean(lineBal && combinedBalReq > lineBal.balanceQty);
                const lineAmount = lineBal ? round2(qtyVal * lineBal.unitPrice) : 0;

                return (
                  <div
                    key={line.key}
                    className="p-3 bg-white border border-slate-200 rounded-lg space-y-2"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                      <div className="sm:col-span-1 flex items-center justify-between sm:block">
                        <span className="text-[11px] font-semibold text-slate-500 block mb-1">Line</span>
                        <div className="px-2 py-2 text-xs font-mono font-bold text-slate-700 bg-slate-50 border border-slate-200 rounded-md text-center">
                          {lineIdx + 1}
                        </div>
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">Item Code *</label>
                        <input
                          type="text"
                          required
                          list="available-project-items"
                          value={line.itemCode}
                          onChange={(e) => handleLineItemCodeChange(line.key, e.target.value)}
                          placeholder="e.g. MAT-0001"
                          className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md font-mono uppercase"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Purchase Order No. *
                        </label>
                        <select
                          required
                          value={lineBal?.id || ''}
                          onChange={(e) => handleLineFieldChange(line.key, { balanceId: e.target.value })}
                          disabled={matchingPos.length === 0}
                          className="w-full px-2.5 py-2 text-xs border border-slate-300 rounded-md bg-white font-mono disabled:bg-slate-100"
                        >
                          <option value="">
                            {matchingPos.length === 0 ? 'Enter Item Code in stock' : 'Select Purchase Order'}
                          </option>
                          {matchingPos.map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.poNumber} · Avail: {formatQty(b.balanceQty)} {b.uom} @{' '}
                              {formatCurrency(b.unitPrice, effectiveSettings.currencySymbol)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          Stock Out Qty {lineBal ? `(${lineBal.uom})` : ''} *
                        </label>
                        <input
                          type="number"
                          required
                          min={0.01}
                          step="0.01"
                          value={line.stockOutQty}
                          onChange={(e) => handleLineFieldChange(line.key, { stockOutQty: e.target.value })}
                          className={`w-full px-2.5 py-2 text-xs border rounded-md font-mono ${
                            lineExceeds ? 'border-rose-500 bg-rose-50' : 'border-slate-300'
                          }`}
                        />
                      </div>

                      <div className="sm:col-span-2 flex items-end justify-between gap-2">
                        <div className="flex-1 text-right">
                          <span className="block text-[10px] font-medium text-slate-500 mb-1">Line Amount</span>
                          <div className="px-2 py-2 text-xs font-mono font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-md tabular-nums truncate">
                            {formatCurrency(lineAmount, effectiveSettings.currencySymbol)}
                          </div>
                        </div>
                        {issueLines.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeIssueLine(line.key)}
                            className="p-2 text-slate-400 hover:text-rose-700 border border-slate-200 rounded-md hover:bg-rose-50 cursor-pointer"
                            title="Remove Line"
                            aria-label={`Remove line ${lineIdx + 1}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-100">
                      <span className="text-slate-700 truncate max-w-md">
                        {lineBal ? (
                          <>
                            <strong>{cleanItemDescription(lineBal.itemDescription)}</strong> · Supplier:{' '}
                            {lineBal.supplierName}
                          </>
                        ) : (
                          <span className="text-slate-400">Select an Item Code &amp; PO to auto-fill description and rate</span>
                        )}
                      </span>
                      {lineBal && (
                        <span
                          className={`font-mono font-semibold ${
                            lineExceeds ? 'text-rose-700' : 'text-teal-700'
                          }`}
                        >
                          {lineExceeds ? (
                            <span className="inline-flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" />
                              Total requested ({formatQty(combinedBalReq)}) exceeds Avail ({formatQty(lineBal.balanceQty)} {lineBal.uom})
                            </span>
                          ) : (
                            `Avail: ${formatQty(lineBal.balanceQty)} ${lineBal.uom} · After Issue: ${formatQty(
                              round2(lineBal.balanceQty - combinedBalReq)
                            )} ${lineBal.uom}`
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Remarks / Site Issue Notes</label>
              <input
                type="text"
                value={issueHeader.stockReturnNote}
                onChange={(e) => setIssueHeader({ ...issueHeader, stockReturnNote: e.target.value })}
                placeholder="Optional site issue note"
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Attach Signed SIR Document(s) (Optional, Multi-file)</label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setIssueAttachments(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {issueAttachments.length > 0 && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">
                  {issueAttachments.length} file(s) selected for upload
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-900 text-white rounded-lg text-xs">
            <div className="flex items-center gap-4">
              <span>
                Lines: <strong className="font-mono text-teal-300">{issueLines.length}</strong>
              </span>
              <span>
                Total Issue Qty: <strong className="font-mono text-teal-300 tabular-nums">{formatQty(issueLinesSummary.totalQty)}</strong>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span>Total Amount of Stock Out (Auto):</span>
              <span className="font-mono text-sm font-bold text-teal-400 tabular-nums">
                {formatCurrency(issueLinesSummary.totalAmount, effectiveSettings.currencySymbol)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setIssueModalOpen(false)}
              className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              onClick={() => setPrintAfterSubmit(false)}
              disabled={submitting || issueLinesSummary.hasValidationError}
              className="px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 cursor-pointer disabled:opacity-50"
            >
              {submitting && !printAfterSubmit
                ? uploadStatus || 'Confirming Issue...'
                : `Confirm Stock Out (${issueLines.length} Line${issueLines.length === 1 ? '' : 's'})`}
            </button>
            <button
              type="submit"
              onClick={() => setPrintAfterSubmit(true)}
              disabled={submitting || issueLinesSummary.hasValidationError}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              {submitting && printAfterSubmit
                ? uploadStatus || 'Confirming & Preparing Print...'
                : `Confirm & Print SIR (${issueLines.length} Line${issueLines.length === 1 ? '' : 's'})`}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: EDIT STOCK OUT TRANSACTION */}
      <Modal
        open={Boolean(editIssueTarget)}
        onClose={() => setEditIssueTarget(null)}
        title="Edit Stock Out Transaction"
        subtitle={
          editIssueTarget
            ? `${editIssueTarget.projectCode} · ${editIssueTarget.itemCode} (PO ${editIssueTarget.poNumber})`
            : ''
        }
        maxWidthClass="max-w-xl"
      >
        {editIssueTarget && (
          <form onSubmit={handleEditIssueSubmit} className="space-y-4">
            <div className="grid grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <div>
                <span className="text-slate-500 block">Original Issued</span>
                <span className="font-mono font-semibold">{formatQty(editIssueTarget.stockOutQty)} {editIssueTarget.uom}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Returned</span>
                <span className="font-mono font-semibold">{formatQty(editIssueTarget.returnedQty)} {editIssueTarget.uom}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Max Allowable Qty</span>
                <span className="font-mono font-bold text-teal-700">{formatQty(editIssueMaxAllowed)} {editIssueTarget.uom}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Date of Issue *</label>
                <DateInputDMY
                  required
                  value={editIssueForm.issueDate}
                  onChange={(val) => setEditIssueForm({ ...editIssueForm, issueDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">SIR-NO *</label>
                <input
                  type="text"
                  required
                  value={editIssueForm.sirNo}
                  onChange={(e) => setEditIssueForm({ ...editIssueForm, sirNo: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Stock Out Qty *</label>
                <input
                  type="number"
                  required
                  min={Math.max(0.01, editIssueTarget.returnedQty)}
                  max={editIssueMaxAllowed}
                  step="0.01"
                  value={editIssueForm.stockOutQty}
                  onChange={(e) => setEditIssueForm({ ...editIssueForm, stockOutQty: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Issued to Location *</label>
                <input
                  type="text"
                  required
                  value={editIssueForm.issuedToLocation}
                  onChange={(e) => setEditIssueForm({ ...editIssueForm, issuedToLocation: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Requested by *</label>
                <input
                  type="text"
                  required
                  value={editIssueForm.requestedBy}
                  onChange={(e) => setEditIssueForm({ ...editIssueForm, requestedBy: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Remarks</label>
                <input
                  type="text"
                  value={editIssueForm.stockReturnNote}
                  onChange={(e) => setEditIssueForm({ ...editIssueForm, stockReturnNote: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Edit *</label>
                <input
                  type="text"
                  required
                  value={editIssueForm.reason}
                  onChange={(e) => setEditIssueForm({ ...editIssueForm, reason: e.target.value })}
                  placeholder="Recorded in Audit Log"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Upload Additional SIR Document(s) (Keeps Existing Files)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.xlsx,.xlsm,.xls,.csv,.doc,.docx"
                onChange={(e) => setEditIssueAttachments(Array.from(e.target.files ?? []))}
                className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-slate-50"
              />
              {editIssueAttachments.length > 0 && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">
                  {editIssueAttachments.length} SIR file(s) selected
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditIssueTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
              >
                {submitting ? (uploadStatus || 'Updating...') : 'Save Revised Issue'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* MODAL: LOG STOCK RETURN */}
      <Modal
        open={Boolean(returnTargetIssue)}
        onClose={() => setReturnTargetIssue(null)}
        title="Return Unused Materials to Store"
        subtitle={
          returnTargetIssue
            ? `Original SIR: ${returnTargetIssue.sirNo} · ${returnTargetIssue.itemCode} — ${cleanItemDescription(returnTargetIssue.itemDescription)}`
            : ''
        }
        maxWidthClass="max-w-lg"
      >
        {returnTargetIssue && (
          <form onSubmit={handleReturnSubmit} className="space-y-4">
            <div className="grid grid-cols-3 gap-3 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <div>
                <span className="text-slate-500 block">Issued Qty</span>
                <span className="font-mono font-semibold">{formatQty(returnTargetIssue.stockOutQty)} {returnTargetIssue.uom}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Already Returned</span>
                <span className="font-mono font-semibold">{formatQty(returnTargetIssue.returnedQty)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Max Returnable</span>
                <span className="font-mono font-bold text-teal-700">
                  {formatQty(round2(returnTargetIssue.stockOutQty - returnTargetIssue.returnedQty))}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Return Quantity *</label>
                <input
                  type="number"
                  required
                  min={0.01}
                  max={round2(returnTargetIssue.stockOutQty - returnTargetIssue.returnedQty)}
                  step="0.01"
                  value={returnForm.returnQty}
                  onChange={(e) => setReturnForm({ ...returnForm, returnQty: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Return Date *</label>
                <DateInputDMY
                  required
                  value={returnForm.returnDate}
                  onChange={(val) => setReturnForm({ ...returnForm, returnDate: val })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Return Condition *</label>
                <select
                  required
                  value={returnForm.returnCondition}
                  onChange={(e) =>
                    setReturnForm({ ...returnForm, returnCondition: e.target.value as ReturnCondition })
                  }
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Good / Unused">Good / Unused</option>
                  <option value="Opened - Usable">Opened - Usable</option>
                  <option value="Damaged">Damaged</option>
                  <option value="Defective">Defective</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Received By *</label>
                <input
                  type="text"
                  required
                  value={returnForm.receivedBy}
                  onChange={(e) => setReturnForm({ ...returnForm, receivedBy: e.target.value })}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Reason / Inspection Notes</label>
              <input
                type="text"
                value={returnForm.reason}
                onChange={(e) => setReturnForm({ ...returnForm, reason: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setReturnTargetIssue(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-medium text-white bg-teal-700 rounded-lg hover:bg-teal-800 cursor-pointer disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : 'Submit Return Request'}
              </button>
            </div>
          </form>
        )}
      </Modal>

      {/* CONFIRM ACCEPT / REJECT RETURN */}
      <ConfirmDialog
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        onConfirm={handleReturnDecisionConfirm}
        title={decisionTarget?.decision === 'Accepted' ? 'Accept Stock Return' : 'Reject Stock Return'}
        message={
          decisionTarget?.decision === 'Accepted'
            ? `Accepting this return will immediately increase available inventory for ${decisionTarget.ret.itemCode} (PO ${decisionTarget.ret.poNumber}) by ${formatQty(decisionTarget.ret.returnQty)} ${decisionTarget.ret.uom}.`
            : `Rejecting this return will close the request without modifying available inventory.`
        }
        confirmLabel={decisionTarget?.decision === 'Accepted' ? 'Accept & Update Stock' : 'Reject Return'}
        danger={decisionTarget?.decision === 'Rejected'}
        loading={submitting}
      />

      {/* CONFIRM DELETE STOCK OUT ISSUE */}
      <ConfirmDialog
        open={Boolean(deleteIssueTarget)}
        onClose={() => setDeleteIssueTarget(null)}
        onConfirm={handleDeleteIssueConfirm}
        title="Delete Stock Out Issue Record"
        message={`Are you sure you want to delete SIR ${deleteIssueTarget?.sirNo} (${deleteIssueTarget?.itemCode}, ${formatQty(deleteIssueTarget?.stockOutQty || 0)} ${deleteIssueTarget?.uom || ''})? Available inventory balance will be restored automatically and logged in the Audit Trail.`}
        confirmLabel="Delete Stock Issue"
        danger
        loading={submitting}
      />

      {/* CONFIRM DELETE STOCK RETURN */}
      <ConfirmDialog
        open={Boolean(deleteReturnTarget)}
        onClose={() => setDeleteReturnTarget(null)}
        onConfirm={handleDeleteReturnConfirm}
        title="Delete Stock Return Record"
        message={`Are you sure you want to delete this return record for SIR ${deleteReturnTarget?.originalSirNo} (${deleteReturnTarget?.itemCode}, Status: ${deleteReturnTarget?.approvalStatus})? If it was Accepted, inventory balances will be reversed automatically.`}
        confirmLabel="Delete Return Record"
        danger
        loading={submitting}
      />

      {/* PRINT SIR VOUCHER (SINGLE OR MULTI-LINE) */}
      <PrintVoucherModal
        open={Boolean(printVoucherState)}
        onClose={() => setPrintVoucherState(null)}
        type="SIR"
        issue={printVoucherState?.focusIssue || null}
        issues={printVoucherState?.lines || null}
        settings={effectiveSettings}
      />

      {/* SIR DOCUMENT ATTACHMENT MODAL */}
      <DocumentPreviewModal
        open={Boolean(docTargetIssue)}
        onClose={() => setDocTargetIssue(null)}
        title={docTargetIssue ? `Stock Issue Documents — ${docTargetIssue.sirNo}` : 'SIR Documents'}
        documents={
          docTargetIssue
            ? documents.filter(
                (d) =>
                  d.projectId === docTargetIssue.projectId &&
                  d.category === 'STOCK_ISSUE' &&
                  ((d.sirNumber || '').toUpperCase() === docTargetIssue.sirNo.toUpperCase() ||
                    d.recordId === docTargetIssue.id)
              )
            : []
        }
        uploadContext={
          docTargetIssue
            ? {
                category: 'STOCK_ISSUE',
                projectId: docTargetIssue.projectId,
                projectCode: docTargetIssue.projectCode,
                projectName: accessibleProjects.find((p) => p.id === docTargetIssue.projectId)?.projectName,
                itemCode: docTargetIssue.itemCode,
                itemDescription: cleanItemDescription(docTargetIssue.itemDescription),
                poNumber: docTargetIssue.poNumber,
                sirNumber: docTargetIssue.sirNo,
                supplierName: docTargetIssue.supplierName,
                recordId: docTargetIssue.id,
              }
            : undefined
        }
      />
    </div>
  );
};
