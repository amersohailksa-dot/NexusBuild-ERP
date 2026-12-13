import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Upload,
  Clock,
  CheckCircle2,
  Trash2,
  Printer,
  Pencil,
  AlertTriangle,
  RefreshCw,
  Loader2,
  Plus,
  RotateCcw,
  FileSpreadsheet,
  Sparkles,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { unzipSync, strFromU8 } from 'fflate';
import { Modal } from './Modal';
import { applicationLogo, COMPANY_NAME } from '../../config/branding';
import { DocumentCategory, ErpDocument } from '../../types/erp';
import {
  ActorInfo,
  DocumentUploadProgressInfo,
  deleteErpDocument,
  logDocumentDownloadAudit,
  restoreErpDocumentRevision,
  updateErpDocumentMetadata,
  uploadErpDocument,
  validateAndFetchErpDocument,
} from '../../services/erpService';
import { useAuth } from '../../context/AuthContext';
import { useDateFormat } from '../../context/DateFormatContext';
import { useToast } from './Toast';
import { cleanItemDescription, formatDateTimeDMY } from '../../utils/formatters';

interface DocumentPreviewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  documents: ErpDocument[];
  allDocuments?: ErpDocument[];
  uploadContext?: {
    category: DocumentCategory;
    allowedUploadCategories?: DocumentCategory[];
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
}

function getCategoryBadgeInfo(cat: DocumentCategory): { label: string; cls: string } {
  switch (cat) {
    case 'PURCHASE_ORDER':
    case 'PO_DOCUMENT':
      return { label: 'PO', cls: 'bg-teal-50 text-teal-800 border-teal-200' };
    case 'DELIVERY_NOTE':
      return { label: 'DN', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'STOCK_ISSUE':
      return { label: 'SIR', cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' };
    case 'MTC':
      return { label: 'MTC', cls: 'bg-sky-50 text-sky-800 border-sky-200' };
    case 'SUPPLIER_VAT_INVOICE':
      return { label: 'VAT Inv', cls: 'bg-purple-50 text-purple-800 border-purple-200' };
    default:
      return { label: 'Doc', cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

function getCategoryOptionLabel(cat: DocumentCategory): string {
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

export function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDocDate(docItem: ErpDocument): string {
  if (!docItem.uploadedAt) return 'Just now';
  return formatDateTimeDMY(docItem.uploadedAt, '—');
}

export function getDocumentFormatLabel(docItem: Pick<ErpDocument, 'originalFileName' | 'fileType'>): string {
  const ext = (docItem.originalFileName.split('.').pop() || '').toUpperCase();
  if (ext) return ext;
  const ft = (docItem.fileType || '').toLowerCase();
  if (ft.includes('pdf')) return 'PDF';
  if (ft.includes('png')) return 'PNG';
  if (ft.includes('jpeg') || ft.includes('jpg')) return 'JPG';
  if (ft.includes('spreadsheet') || ft.includes('excel')) return 'XLSX';
  if (ft.includes('word')) return 'DOCX';
  return 'FILE';
}

interface ParsedWordBlock {
  kind: 'heading' | 'paragraph' | 'table';
  text?: string;
  rows?: string[][];
}

function parseDocxXmlToBlocks(bytes: Uint8Array): ParsedWordBlock[] {
  const entries = unzipSync(bytes, {
    filter: (f) => f.name === 'word/document.xml',
  });
  const docXmlBytes = entries['word/document.xml'];
  if (!docXmlBytes) {
    throw new Error('word/document.xml missing inside DOCX archive.');
  }
  const xmlText = strFromU8(docXmlBytes);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  if (xmlDoc.querySelector('parsererror')) {
    throw new Error('Unable to parse Word document XML.');
  }

  const blocks: ParsedWordBlock[] = [];
  const body = xmlDoc.getElementsByTagName('w:body')[0] || xmlDoc.documentElement;
  const extractParaText = (pEl: Element): string => {
    const texts: string[] = [];
    const tNodes = pEl.getElementsByTagName('w:t');
    for (let i = 0; i < tNodes.length; i++) {
      texts.push(tNodes[i].textContent || '');
    }
    return texts.join('').trim();
  };

  for (let i = 0; i < body.children.length; i++) {
    const child = body.children[i];
    const tag = child.tagName || child.nodeName;
    if (tag === 'w:p' || tag.endsWith(':p')) {
      const text = extractParaText(child);
      if (!text) continue;
      const pStyleEl = child.getElementsByTagName('w:pStyle')[0];
      const styleVal = pStyleEl?.getAttribute('w:val') || '';
      const isHeading = /heading|title/i.test(styleVal);
      blocks.push({ kind: isHeading ? 'heading' : 'paragraph', text });
    } else if (tag === 'w:tbl' || tag.endsWith(':tbl')) {
      const rows: string[][] = [];
      const trs = child.getElementsByTagName('w:tr');
      for (let r = 0; r < trs.length && r < 150; r++) {
        const rowCells: string[] = [];
        const tcs = trs[r].getElementsByTagName('w:tc');
        for (let c = 0; c < tcs.length && c < 25; c++) {
          const ps = tcs[c].getElementsByTagName('w:p');
          const cellParts: string[] = [];
          for (let p = 0; p < ps.length; p++) {
            const pt = extractParaText(ps[p]);
            if (pt) cellParts.push(pt);
          }
          rowCells.push(cellParts.join(' '));
        }
        if (rowCells.some((cell) => cell.length > 0)) {
          rows.push(rowCells);
        }
      }
      if (rows.length > 0) {
        blocks.push({ kind: 'table', rows });
      }
    }
    if (blocks.length >= 250) break;
  }
  return blocks;
}

export async function downloadErpDocumentFile(
  docItem: ErpDocument,
  actor?: ActorInfo | null,
  onError?: (msg: string) => void
): Promise<void> {
  try {
    const validated = await validateAndFetchErpDocument(docItem);
    if (!validated.blob || validated.blob.size <= 0 || validated.size <= 0) {
      URL.revokeObjectURL(validated.objectUrl);
      throw new Error(`Document "${docItem.originalFileName}" returned empty or corrupted bytes.`);
    }
    const link = document.createElement('a');
    link.href = validated.objectUrl;
    link.download = docItem.storedFileName || docItem.originalFileName || 'document';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(validated.objectUrl), 15000);
    if (actor) {
      await logDocumentDownloadAudit(actor, docItem, 'DOWNLOAD');
    }
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : `Unable to download "${docItem.originalFileName}" from Cloud Document Storage.`;
    if (onError) {
      onError(msg);
    } else {
      console.error('Document download error:', msg);
    }
  }
}

async function loadLogoDataUrl(): Promise<string> {
  try {
    const res = await fetch(applicationLogo);
    if (!res.ok) return `${window.location.origin}${applicationLogo}`;
    const blob = await res.blob();
    return await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () =>
        resolve(typeof reader.result === 'string' ? reader.result : `${window.location.origin}${applicationLogo}`);
      reader.onerror = () => resolve(`${window.location.origin}${applicationLogo}`);
      reader.readAsDataURL(blob);
    });
  } catch {
    return `${window.location.origin}${applicationLogo}`;
  }
}

export async function printErpDocumentFile(
  docItem: ErpDocument,
  onError?: (msg: string) => void,
  actor?: ActorInfo | null
): Promise<void> {
  const isImg =
    docItem.fileType.toLowerCase().startsWith('image/') ||
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(docItem.originalFileName);
  const isPdfDoc =
    docItem.fileType.toLowerCase().includes('pdf') ||
    docItem.originalFileName.toLowerCase().endsWith('.pdf');
  const isSirDoc = docItem.category === 'STOCK_ISSUE';

  try {
    const [validated, logoSrc] = await Promise.all([
      validateAndFetchErpDocument(docItem),
      loadLogoDataUrl(),
    ]);
    const mediaUrl = validated.objectUrl;

    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const frameDoc = iframe.contentWindow?.document;
    if (!frameDoc) {
      iframe.remove();
      URL.revokeObjectURL(mediaUrl);
      onError?.('Unable to initialize print frame.');
      return;
    }

    const esc = (s: string) =>
      String(s || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const docTypeLabel = isSirDoc
      ? 'STOCK ISSUE REQUEST (SIR)'
      : docItem.category === 'DELIVERY_NOTE'
      ? 'DELIVERY NOTE (DN)'
      : docItem.category === 'PURCHASE_ORDER' || docItem.category === 'PO_DOCUMENT'
      ? 'PURCHASE ORDER (PO)'
      : docItem.category === 'MTC'
      ? 'MATERIAL TEST CERTIFICATE (MTC)'
      : docItem.category === 'SUPPLIER_VAT_INVOICE'
      ? 'SUPPLIER VAT INVOICE'
      : 'ERP DOCUMENT ATTACHMENT';

    const refLabel =
      docItem.sirNumber || docItem.dnNumber || docItem.poNumber || 'Attachment';

    const bodyContent = isImg
      ? `<div class="media-wrap"><img src="${esc(mediaUrl)}" alt="${esc(docItem.originalFileName)}" onload="setTimeout(() => { window.focus(); window.print(); }, 250);" /></div>`
      : isPdfDoc
      ? `<div class="notice">PDF Document: ${esc(docItem.originalFileName)}</div><iframe src="${esc(mediaUrl)}" style="width:100%;height:84vh;border:0;" onload="setTimeout(() => { window.focus(); window.print(); }, 400);"></iframe>`
      : `<div class="summary-card">
           <h2>${esc(COMPANY_NAME)} — ${esc(docTypeLabel)}</h2>
           <p><strong>Document ID:</strong> ${esc(docItem.documentId || docItem.id)}</p>
           <p><strong>File Name:</strong> ${esc(docItem.originalFileName)} (${esc(getDocumentFormatLabel(docItem))})</p>
           <p><strong>Project:</strong> ${esc(docItem.projectCode)} ${docItem.projectName ? `— ${esc(docItem.projectName)}` : ''}</p>
           <p><strong>PO Number:</strong> ${esc(docItem.poNumber || '—')}</p>
           <p><strong>DN Number:</strong> ${esc(docItem.dnNumber || '—')}</p>
           <p><strong>SIR Number:</strong> ${esc(docItem.sirNumber || '—')}</p>
           <p><strong>Item Code:</strong> ${esc(docItem.itemCode || '—')}</p>
           <p><strong>Description:</strong> ${esc(cleanItemDescription(docItem.itemDescription) || '—')}</p>
           <p><strong>Supplier:</strong> ${esc(docItem.supplierName || '—')}</p>
           <p><strong>Version:</strong> v${docItem.version} · Uploaded by ${esc(docItem.uploadedByName)}</p>
           <p class="muted">Verified in Cloud Document Storage (${esc(formatFileSize(validated.size))}). Use "Download Original" to open spreadsheet or Word files directly in Microsoft Office.</p>
         </div>`;

    frameDoc.open();
    frameDoc.write(`<!doctype html><html><head><title>${esc(docItem.originalFileName)}</title>
      <style>
        body { font-family: system-ui, -apple-system, sans-serif; margin: 18px; color: #0f172a; }
        .header { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 14px; font-size: 12px; color: #334155; }
        .brand { display: flex; align-items: center; gap: 12px; }
        .brand img { height: 50px; width: auto; max-width: 170px; object-fit: contain; }
        .brand-title { font-size: 14px; font-weight: 700; color: #0f172a; }
        .brand-sub { font-size: 11px; color: #475569; margin-top: 2px; }
        .doc-meta { text-align: right; }
        .doc-meta .kind { font-weight: 700; color: #0f766e; font-size: 12px; }
        .media-wrap { text-align: center; }
        .media-wrap img { max-width: 100%; max-height: 85vh; object-fit: contain; }
        .summary-card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 20px; font-size: 13px; line-height: 1.6; }
        .notice { font-size: 11px; color: #475569; margin-bottom: 8px; }
        .muted { color: #64748b; margin-top: 12px; font-size: 12px; }
      </style></head><body>
      <div class="header">
        <div class="brand">
          <img src="${esc(logoSrc)}" alt="${esc(COMPANY_NAME)}" />
          <div>
            <div class="brand-title">${esc(COMPANY_NAME)}</div>
            <div class="brand-sub">Project: ${esc(docItem.projectCode)}${docItem.projectName ? ` — ${esc(docItem.projectName)}` : ''}</div>
          </div>
        </div>
        <div class="doc-meta">
          <div class="kind">${esc(docTypeLabel)}</div>
          <div>Ref: ${esc(refLabel)} · ${esc(docItem.originalFileName)}</div>
        </div>
      </div>
      ${bodyContent}
      </body></html>`);
    frameDoc.close();

    if (!isImg && !isPdfDoc) {
      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      }, 250);
    }

    if (actor) {
      await logDocumentDownloadAudit(actor, docItem, 'PRINT');
    }

    setTimeout(() => {
      try {
        iframe.remove();
        URL.revokeObjectURL(mediaUrl);
      } catch {
        // ignore cleanup error
      }
    }, 60000);
  } catch (err) {
    onError?.(
      err instanceof Error
        ? err.message
        : 'Browser print frame could not be prepared. Download the file to print.'
    );
  }
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  open,
  onClose,
  title,
  documents,
  uploadContext,
}) => {
  const { actorInfo, isOperator, isAdmin, canDeleteInModule } = useAuth();
  const { showToast } = useToast();
  useDateFormat();
  const addInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);

  const [sessionAddedDocs, setSessionAddedDocs] = useState<ErpDocument[]>([]);
  const [sessionUpdatedDocs, setSessionUpdatedDocs] = useState<Record<string, ErpDocument>>({});
  const [sessionArchivedIds, setSessionArchivedIds] = useState<Set<string>>(new Set());
  const [sessionDeletedIds, setSessionDeletedIds] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSessionAddedDocs([]);
    setSessionUpdatedDocs({});
    setSessionArchivedIds(new Set());
    setSessionDeletedIds(new Set());
  }, [open, documents]);

  const sortedDocs = useMemo(() => {
    const mergedMap = new Map<string, ErpDocument>();
    for (const d of documents) {
      if (!sessionDeletedIds.has(d.id)) {
        const updated = sessionUpdatedDocs[d.id] || d;
        mergedMap.set(d.id, sessionArchivedIds.has(d.id) ? { ...updated, isCurrent: false } : updated);
      }
    }
    for (const d of sessionAddedDocs) {
      if (!sessionDeletedIds.has(d.id)) {
        const updated = sessionUpdatedDocs[d.id] || d;
        mergedMap.set(d.id, sessionArchivedIds.has(d.id) ? { ...updated, isCurrent: false } : updated);
      }
    }
    return Array.from(mergedMap.values()).sort((a, b) => {
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return (b.version || 1) - (a.version || 1);
    });
  }, [documents, sessionAddedDocs, sessionUpdatedDocs, sessionArchivedIds, sessionDeletedIds]);

  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [categoryViewFilter, setCategoryViewFilter] = useState<'ALL' | DocumentCategory>('ALL');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadStatusInfo, setUploadStatusInfo] = useState<DocumentUploadProgressInfo | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [activeSheetName, setActiveSheetName] = useState<string>('');
  const [notes, setNotes] = useState('');
  const [uploadCategory, setUploadCategory] = useState<DocumentCategory>(
    uploadContext?.category || 'PURCHASE_ORDER'
  );
  const [dnNumberInput, setDnNumberInput] = useState(uploadContext?.dnNumber || '');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [failedUploadJob, setFailedUploadJob] = useState<{
    mode: 'additional' | 'replace';
    files: File[];
    replaceDoc?: ErpDocument;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      setUploadError(null);
      setFailedUploadJob(null);
      setUploadStatusInfo(null);
      setCategoryViewFilter('ALL');
      return;
    }
    setUploadCategory(uploadContext?.category || 'PURCHASE_ORDER');
    setDnNumberInput(uploadContext?.dnNumber || '');
    setCategoryViewFilter('ALL');
    setUploadError(null);
    setFailedUploadJob(null);
    setUploadStatusInfo(null);
  }, [open, uploadContext?.category, uploadContext?.dnNumber, uploadContext?.recordId]);

  // Verified Storage Preview state
  const [previewState, setPreviewState] = useState<{
    status: 'idle' | 'loading' | 'ready' | 'error';
    objectUrl: string | null;
    bytes: Uint8Array | null;
    errorMessage: string | null;
  }>({ status: 'idle', objectUrl: null, bytes: null, errorMessage: null });
  const [reloadTick, setReloadTick] = useState(0);

  // Admin-only Metadata Edit state
  const [editingMeta, setEditingMeta] = useState(false);
  const [savingMeta, setSavingMeta] = useState(false);
  const [metaForm, setMetaForm] = useState({
    category: 'PURCHASE_ORDER' as DocumentCategory,
    poNumber: '',
    dnNumber: '',
    sirNumber: '',
    itemCode: '',
    itemDescription: '',
    supplierName: '',
    notes: '',
  });

  const visibleDocs = useMemo(() => {
    if (categoryViewFilter === 'ALL') return sortedDocs;
    if (categoryViewFilter === 'PURCHASE_ORDER') {
      return sortedDocs.filter((d) => d.category === 'PURCHASE_ORDER' || d.category === 'PO_DOCUMENT');
    }
    return sortedDocs.filter((d) => d.category === categoryViewFilter);
  }, [sortedDocs, categoryViewFilter]);

  const activeDoc = useMemo(() => {
    if (selectedDocId) {
      const found = visibleDocs.find((d) => d.id === selectedDocId);
      if (found) return found;
    }
    return visibleDocs.find((d) => d.isCurrent) || visibleDocs[0] || null;
  }, [visibleDocs, selectedDocId]);

  useEffect(() => {
    if (!open || !activeDoc) {
      setPreviewState({ status: 'idle', objectUrl: null, bytes: null, errorMessage: null });
      return;
    }

    let cancelled = false;
    let activeObjectUrl: string | null = null;

    setPreviewState({ status: 'loading', objectUrl: null, bytes: null, errorMessage: null });
    setActiveSheetName('');

    validateAndFetchErpDocument(activeDoc)
      .then((validated) => {
        if (cancelled) {
          URL.revokeObjectURL(validated.objectUrl);
          return;
        }
        activeObjectUrl = validated.objectUrl;
        setPreviewState({
          status: 'ready',
          objectUrl: validated.objectUrl,
          bytes: validated.bytes,
          errorMessage: null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        setPreviewState({
          status: 'error',
          objectUrl: null,
          bytes: null,
          errorMessage:
            err instanceof Error
              ? err.message
              : 'Could not verify or load this document from Cloud Document Storage.',
        });
      });

    return () => {
      cancelled = true;
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [open, activeDoc?.id, activeDoc?.storagePath, reloadTick]);

  const canAttachAdditional = Boolean(uploadContext && isOperator);
  const canReplaceHere = Boolean(isAdmin && activeDoc);
  const canDeleteHere = isAdmin && canDeleteInModule('documents');

  const runAdditionalUpload = async (files: File[]) => {
    if (files.length === 0 || !actorInfo || !uploadContext) return;
    const effectiveCategory =
      uploadContext.allowedUploadCategories && uploadContext.allowedUploadCategories.length > 0
        ? uploadCategory
        : uploadContext.category;

    setUploading(true);
    setProgress(2);
    setUploadStatusInfo(null);
    setUploadError(null);
    setFailedUploadJob(null);

    const remainingFiles: File[] = [];
    let lastCreated: ErpDocument | null = null;
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const created = await uploadErpDocument(
            actorInfo,
            {
              file,
              category: effectiveCategory,
              projectId: uploadContext.projectId,
              projectCode: uploadContext.projectCode,
              projectName: uploadContext.projectName,
              poNumber: uploadContext.poNumber,
              dnNumber:
                effectiveCategory === 'DELIVERY_NOTE' ||
                effectiveCategory === 'MTC' ||
                effectiveCategory === 'SUPPLIER_VAT_INVOICE'
                  ? dnNumberInput.trim() || uploadContext.dnNumber
                  : uploadContext.dnNumber,
              sirNumber: uploadContext.sirNumber,
              itemCode: uploadContext.itemCode,
              itemDescription: cleanItemDescription(uploadContext.itemDescription),
              supplierName: uploadContext.supplierName,
              recordId: uploadContext.recordId,
              notes,
              allowReplace: isAdmin,
              attachmentMode: 'additional',
            },
            (pct) => {
              const overall = Math.round(((i + pct / 100) / files.length) * 100);
              setProgress(overall);
            },
            (info) => {
              const overall = Math.round(((i + info.percent / 100) / files.length) * 100);
              setUploadStatusInfo({ ...info, percent: overall });
            }
          );
          lastCreated = created;
          setSessionAddedDocs((prev) => [created, ...prev]);
        } catch (fileErr) {
          remainingFiles.push(...files.slice(i));
          throw fileErr;
        }
      }
      if (lastCreated) {
        if (categoryViewFilter !== 'ALL' && categoryViewFilter !== effectiveCategory) {
          setCategoryViewFilter('ALL');
        }
        setSelectedDocId(lastCreated.id);
      }
      setNotes('');
      setFailedUploadJob(null);
      setUploadError(null);
      const savedPctText =
        lastCreated?.compressionPercent && lastCreated.compressionPercent > 0
          ? ` (compressed ${lastCreated.compressionPercent}%)`
          : '';
      showToast(
        'success',
        files.length > 1 ? `${files.length} Attachments Uploaded` : 'Document Uploaded',
        files.length > 1
          ? `All ${files.length} optimized files stored permanently in Cloud Database.`
          : `${files[0].name} saved permanently${savedPctText}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not upload document.';
      setUploadError(msg);
      setFailedUploadJob({
        mode: 'additional',
        files: remainingFiles.length > 0 ? remainingFiles : files,
      });
      showToast('error', 'Upload Failed', msg);
    } finally {
      setUploading(false);
      setProgress(0);
      setUploadStatusInfo(null);
      if (addInputRef.current) addInputRef.current.value = '';
    }
  };

  const handleUploadAdditionalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files: File[] = Array.from(e.target.files ?? []);
    await runAdditionalUpload(files);
  };

  const runReplaceUpload = async (file: File, targetDoc: ErpDocument) => {
    if (!file || !actorInfo || !targetDoc) return;
    if (!isAdmin) {
      showToast('error', 'Admin Permission Required', 'Only Administrators can replace existing attachments.');
      return;
    }

    setUploading(true);
    setProgress(2);
    setUploadStatusInfo(null);
    setUploadError(null);
    setFailedUploadJob(null);
    try {
      const ctx = uploadContext;
      const created = await uploadErpDocument(
        actorInfo,
        {
          file,
          category: targetDoc.category,
          projectId: targetDoc.projectId,
          projectCode: targetDoc.projectCode,
          projectName: ctx?.projectName || targetDoc.projectName,
          poNumber: targetDoc.poNumber || ctx?.poNumber,
          dnNumber: targetDoc.dnNumber || ctx?.dnNumber,
          sirNumber: targetDoc.sirNumber || ctx?.sirNumber,
          itemCode: targetDoc.itemCode || ctx?.itemCode,
          itemDescription: cleanItemDescription(targetDoc.itemDescription || ctx?.itemDescription),
          supplierName: targetDoc.supplierName || ctx?.supplierName,
          recordId: targetDoc.recordId || ctx?.recordId,
          notes: notes || `Replacement for ${targetDoc.originalFileName}`,
          allowReplace: true,
          attachmentMode: 'replace',
          replaceTargetDocId: targetDoc.id,
        },
        setProgress,
        setUploadStatusInfo
      );
      setSessionArchivedIds((prev) => new Set(prev).add(targetDoc.id));
      setSessionAddedDocs((prev) => [created, ...prev]);
      setSelectedDocId(created.id);
      setNotes('');
      setFailedUploadJob(null);
      setUploadError(null);
      showToast(
        'success',
        'Attachment Replaced',
        `${file.name} uploaded as v${created.version}${created.compressionPercent ? ` (-${created.compressionPercent}% size)` : ''}. Previous version retained in history.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not replace attachment.';
      setUploadError(msg);
      setFailedUploadJob({ mode: 'replace', files: [file], replaceDoc: targetDoc });
      showToast('error', 'Replace Failed', msg);
    } finally {
      setUploading(false);
      setProgress(0);
      setUploadStatusInfo(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  };

  const handleReplaceSelectedFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeDoc) return;
    await runReplaceUpload(file, activeDoc);
  };

  const handleRetryFailedUpload = async () => {
    if (!failedUploadJob || uploading) return;
    if (failedUploadJob.mode === 'replace' && failedUploadJob.replaceDoc && failedUploadJob.files[0]) {
      await runReplaceUpload(failedUploadJob.files[0], failedUploadJob.replaceDoc);
    } else {
      await runAdditionalUpload(failedUploadJob.files);
    }
  };

  const handleDelete = async (docItem: ErpDocument) => {
    if (!actorInfo || !canDeleteHere) return;
    try {
      await deleteErpDocument(actorInfo, docItem, 'Deleted document attachment from ERP');
      setSessionDeletedIds((prev) => new Set(prev).add(docItem.id));
      showToast('success', 'Document Deleted', `${docItem.originalFileName} removed.`);
      if (selectedDocId === docItem.id) setSelectedDocId(null);
    } catch (err) {
      showToast('error', 'Delete Failed', err instanceof Error ? err.message : 'Unable to delete document.');
    }
  };

  const startEditMeta = (docItem: ErpDocument) => {
    setMetaForm({
      category: docItem.category,
      poNumber: docItem.poNumber || '',
      dnNumber: docItem.dnNumber || '',
      sirNumber: docItem.sirNumber || '',
      itemCode: docItem.itemCode || '',
      itemDescription: cleanItemDescription(docItem.itemDescription || ''),
      supplierName: docItem.supplierName || '',
      notes: docItem.notes || '',
    });
    setEditingMeta(true);
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!actorInfo || !isAdmin || !activeDoc) return;
    setSavingMeta(true);
    try {
      await updateErpDocumentMetadata(actorInfo, activeDoc, metaForm);
      setSessionUpdatedDocs((prev) => ({
        ...prev,
        [activeDoc.id]: {
          ...activeDoc,
          category: metaForm.category,
          poNumber: metaForm.poNumber.trim(),
          dnNumber: metaForm.dnNumber.trim(),
          sirNumber: metaForm.sirNumber.trim(),
          itemCode: metaForm.itemCode.trim(),
          itemDescription: cleanItemDescription(metaForm.itemDescription),
          supplierName: metaForm.supplierName.trim(),
          notes: metaForm.notes.trim(),
        },
      }));
      showToast('success', 'Document Updated', 'Attachment metadata updated and synced.');
      setEditingMeta(false);
    } catch (err) {
      showToast('error', 'Update Failed', err instanceof Error ? err.message : 'Unable to update metadata.');
    } finally {
      setSavingMeta(false);
    }
  };

  const handleRestoreRevision = async (rev: ErpDocument) => {
    if (!actorInfo || !isAdmin) return;
    setRestoringId(rev.id);
    const revisionPeers = sortedDocs.filter((item) =>
      rev.documentId
        ? item.documentId === rev.documentId
        : item.id === rev.id || item.previousDocId === rev.id || item.id === rev.previousDocId
    );
    const peerGroup = revisionPeers.length > 0 ? revisionPeers : [rev];
    try {
      await restoreErpDocumentRevision(actorInfo, rev, peerGroup);
      setSessionUpdatedDocs((prev) => {
        const next = { ...prev };
        for (const item of peerGroup) {
          next[item.id] = { ...item, isCurrent: item.id === rev.id };
        }
        return next;
      });
      setSessionArchivedIds((prev) => {
        const next = new Set(prev);
        next.delete(rev.id);
        for (const item of peerGroup) {
          if (item.id !== rev.id) next.add(item.id);
        }
        return next;
      });
      setSelectedDocId(rev.id);
      showToast('success', 'Revision Restored', `Restored v${rev.version} (${rev.originalFileName}) as current version.`);
    } catch (err) {
      showToast('error', 'Restore Failed', err instanceof Error ? err.message : 'Unable to restore version.');
    } finally {
      setRestoringId(null);
    }
  };

  const isPdf = Boolean(
    activeDoc &&
      (activeDoc.fileType.toLowerCase().includes('pdf') ||
        (activeDoc.storedFileName || activeDoc.originalFileName).toLowerCase().endsWith('.pdf'))
  );
  const isImage = Boolean(
    activeDoc &&
      (activeDoc.fileType.toLowerCase().startsWith('image/') ||
        /\.(png|jpe?g|webp|gif|bmp)$/i.test(activeDoc.storedFileName || activeDoc.originalFileName))
  );
  const isExcel = Boolean(
    activeDoc &&
      (/\.(xlsx|xlsm|xls|csv)$/i.test(activeDoc.storedFileName || activeDoc.originalFileName) ||
        activeDoc.fileType.toLowerCase().includes('spreadsheet') ||
        activeDoc.fileType.toLowerCase().includes('ms-excel') ||
        activeDoc.fileType.toLowerCase().includes('csv'))
  );
  const isDocx = Boolean(
    activeDoc &&
      ((activeDoc.storedFileName || activeDoc.originalFileName).toLowerCase().endsWith('.docx') ||
        activeDoc.fileType.toLowerCase().includes('wordprocessingml'))
  );

  const excelPreview = useMemo(() => {
    if (!isExcel || previewState.status !== 'ready' || !previewState.bytes) return null;
    try {
      const wb = XLSX.read(previewState.bytes, { type: 'array' });
      const sheetNames = wb.SheetNames || [];
      if (sheetNames.length === 0) return { error: 'Workbook contains no sheets.', sheetNames: [] as string[], rows: [] as string[][], totalRows: 0 };
      const chosenSheet = sheetNames.includes(activeSheetName) ? activeSheetName : sheetNames[0];
      const ws = wb.Sheets[chosenSheet];
      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: '' }) || [];
      const maxRows = 200;
      const maxCols = 30;
      const sliced = rawRows.slice(0, maxRows).map((r) =>
        (Array.isArray(r) ? r : []).slice(0, maxCols).map((cell) => String(cell ?? ''))
      );
      return {
        sheetNames,
        activeSheet: chosenSheet,
        rows: sliced,
        totalRows: rawRows.length,
        error: null,
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'Could not parse Excel workbook for preview.',
        sheetNames: [] as string[],
        rows: [] as string[][],
        totalRows: 0,
      };
    }
  }, [isExcel, previewState.status, previewState.bytes, activeSheetName]);

  const docxPreview = useMemo(() => {
    if (!isDocx || previewState.status !== 'ready' || !previewState.bytes) return null;
    try {
      return { blocks: parseDocxXmlToBlocks(previewState.bytes), error: null };
    } catch (err) {
      return {
        blocks: [] as ParsedWordBlock[],
        error: err instanceof Error ? err.message : 'Unable to parse DOCX preview.',
      };
    }
  }, [isDocx, previewState.status, previewState.bytes]);

  return (
    <Modal
      open={open}
      onClose={() => {
        setEditingMeta(false);
        onClose();
      }}
      title={title}
      subtitle={
        activeDoc
          ? `${activeDoc.projectCode} · ${activeDoc.poNumber || activeDoc.dnNumber || activeDoc.sirNumber || 'Attachment'} · Version ${activeDoc.version}`
          : 'Upload or view attached ERP documents stored permanently in Cloud Document Storage'
      }
      maxWidthClass="max-w-5xl"
    >
      <div className="space-y-4">
        {/* Upload / Replace Toolbar */}
        {(canAttachAdditional || canReplaceHere) && (
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg flex flex-col gap-2.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-800">
                {sortedDocs.length > 0
                  ? 'Attach Additional Document(s) or Replace Selected Version'
                  : 'Attach Original Document(s)'}
              </p>
              <span className="text-[11px] text-slate-500">
                PDF, JPG, JPEG, PNG, XLS, XLSX, DOC, DOCX · Multiple files supported
              </span>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              {uploadContext?.allowedUploadCategories && uploadContext.allowedUploadCategories.length > 1 && (
                <select
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as DocumentCategory)}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white font-medium"
                  aria-label="Attachment Type"
                >
                  {uploadContext.allowedUploadCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {getCategoryOptionLabel(cat)}
                    </option>
                  ))}
                </select>
              )}
              {(uploadCategory === 'DELIVERY_NOTE' ||
                uploadCategory === 'MTC' ||
                uploadCategory === 'SUPPLIER_VAT_INVOICE') &&
                (uploadContext?.allowedUploadCategories?.includes(uploadCategory) ||
                  uploadContext?.category === uploadCategory) && (
                  <input
                    type="text"
                    value={dnNumberInput}
                    onChange={(e) => setDnNumberInput(e.target.value)}
                    placeholder={uploadCategory === 'DELIVERY_NOTE' ? 'DN Number' : 'DN Number (Opt)'}
                    className="w-full sm:w-36 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white font-mono"
                  />
                )}
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional note (e.g., Signed PO copy, Delivery Note, Rev 2)..."
                className="flex-1 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md bg-white"
              />
              {canAttachAdditional && (
                <>
                  <input
                    ref={addInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.doc,.docx"
                    onChange={handleUploadAdditionalFiles}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => addInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-teal-700 rounded-md hover:bg-teal-800 cursor-pointer whitespace-nowrap disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {uploading
                      ? `Uploading ${progress}%...`
                      : sortedDocs.length > 0
                      ? 'Attach File(s)'
                      : 'Select & Upload File(s)'}
                  </button>
                </>
              )}
              {canReplaceHere && activeDoc && (
                <>
                  <input
                    ref={replaceInputRef}
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp,.xlsx,.xls,.csv,.doc,.docx"
                    onChange={handleReplaceSelectedFile}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => replaceInputRef.current?.click()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap disabled:opacity-50"
                    title="Replace the currently selected attachment with a new version"
                  >
                    <Upload className="w-3.5 h-3.5 text-teal-700" />
                    Replace Selected (v{(activeDoc.version || 1) + 1})
                  </button>
                </>
              )}
            </div>
            {uploading && (
              <div className="space-y-1.5 pt-1">
                <div className="flex flex-wrap justify-between items-center gap-2 text-[11px] text-slate-700">
                  <span className="font-medium">
                    {uploadStatusInfo?.message || 'Optimizing & uploading to Cloud Database...'}
                  </span>
                  <span className="font-mono font-semibold text-teal-800">{progress}%</span>
                </div>
                <div className="w-full bg-slate-200 rounded-full h-1.5 overflow-hidden">
                  <div className="bg-teal-700 h-full transition-all" style={{ width: `${progress}%` }} />
                </div>
                {uploadStatusInfo?.originalSize !== undefined && uploadStatusInfo?.optimizedSize !== undefined && (
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 bg-white border border-slate-200 rounded px-2.5 py-1.5">
                    <span>Original: <strong className="font-mono">{formatFileSize(uploadStatusInfo.originalSize)}</strong></span>
                    <span>Optimized: <strong className="font-mono text-teal-800">{formatFileSize(uploadStatusInfo.optimizedSize)}</strong></span>
                    <span>Saved: <strong className="font-mono text-emerald-700">{formatFileSize(uploadStatusInfo.spaceSavedBytes || 0)} ({uploadStatusInfo.compressionPercent || 0}%)</strong></span>
                  </div>
                )}
              </div>
            )}
            {uploadError && !uploading && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-md flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-rose-800 font-medium">{uploadError}</span>
                {failedUploadJob && (
                  <button
                    type="button"
                    onClick={handleRetryFailedUpload}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-rose-700 rounded hover:bg-rose-800 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry Upload
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {sortedDocs.length > 0 && !isAdmin && isOperator && (
          <div className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-slate-600">
            Document replacement, metadata editing, and deletion are restricted to Administrators. You can attach additional supporting files, preview, download, and print below.
          </div>
        )}

        {sortedDocs.length > 0 && (uploadContext?.allowedUploadCategories?.length || 0) > 1 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryViewFilter('ALL')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border cursor-pointer ${
                categoryViewFilter === 'ALL'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
              }`}
            >
              All ({sortedDocs.length})
            </button>
            {(uploadContext?.allowedUploadCategories || []).map((cat) => {
              const count = sortedDocs.filter((d) =>
                cat === 'PURCHASE_ORDER'
                  ? d.category === 'PURCHASE_ORDER' || d.category === 'PO_DOCUMENT'
                  : d.category === cat
              ).length;
              const badge = getCategoryBadgeInfo(cat);
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryViewFilter(cat)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md border cursor-pointer ${
                    categoryViewFilter === cat
                      ? 'bg-teal-700 text-white border-teal-700'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {badge.label} ({count})
                </button>
              );
            })}
          </div>
        )}

        {visibleDocs.length === 0 ? (
          <div className="border border-dashed border-slate-300 rounded-xl p-10 text-center text-xs text-slate-500 space-y-2">
            <FileText className="w-8 h-8 text-slate-300 mx-auto" />
            <p className="font-medium text-slate-700">
              {sortedDocs.length > 0
                ? `No ${getCategoryOptionLabel(categoryViewFilter as DocumentCategory)} attachments in this category yet.`
                : 'No document attached yet.'}
            </p>
            <p>Supported formats: PDF, Excel (.xlsx/.xlsm/.xls), Word (.doc/.docx), and Images (JPG, JPEG, PNG, WEBP) · Max 25 MB.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Preview Panel */}
            <div className="lg:col-span-2 border border-slate-200 rounded-xl overflow-hidden bg-slate-50 flex flex-col">
              {activeDoc && (
                <>
                  <div className="px-4 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-semibold text-slate-900 truncate">{activeDoc.originalFileName}</span>
                        {activeDoc.compressionPercent && activeDoc.compressionPercent > 0 ? (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded">
                            <Sparkles className="w-2.5 h-2.5" />
                            -{activeDoc.compressionPercent}% saved
                          </span>
                        ) : activeDoc.compressionStatus === 'SKIPPED_SIGNED' ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-amber-50 text-amber-800 border border-amber-200 rounded">
                            Signed PDF Preserved
                          </span>
                        ) : activeDoc.deduplicatedFromDocId ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold bg-teal-50 text-teal-800 border border-teal-200 rounded">
                            Deduplicated
                          </span>
                        ) : null}
                      </div>
                      <span className="text-[11px] text-slate-500 block">
                        {getDocumentFormatLabel(activeDoc)} · v{activeDoc.version} ·{' '}
                        {activeDoc.originalFileSize && activeDoc.originalFileSize !== activeDoc.fileSize
                          ? `${formatFileSize(activeDoc.originalFileSize)} → ${formatFileSize(activeDoc.fileSize)}`
                          : formatFileSize(activeDoc.fileSize)}{' '}
                        · Uploaded by {activeDoc.uploadedByName}
                        {activeDoc.compressionMethod ? ` · ${activeDoc.compressionMethod}` : ''}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => (editingMeta ? setEditingMeta(false) : startEditMeta(activeDoc))}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit Info
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          printErpDocumentFile(
                            activeDoc,
                            (msg) => showToast('error', 'Print Unavailable', msg),
                            actorInfo
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                      >
                        <Printer className="w-3 h-3" />
                        Print
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadErpDocumentFile(activeDoc, actorInfo, (msg) =>
                            showToast('error', 'Download Unavailable', msg)
                          )
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-medium text-white bg-slate-900 rounded hover:bg-slate-800 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        Download Original
                      </button>
                    </div>
                  </div>

                  {activeDoc.category === 'STOCK_ISSUE' && (
                    <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={applicationLogo}
                          alt={COMPANY_NAME}
                          className="h-9 w-auto object-contain"
                        />
                        <div className="text-[11px]">
                          <span className="font-bold text-slate-900 block">{COMPANY_NAME}</span>
                          <span className="text-slate-500">Official SIR Document Header · SIR {activeDoc.sirNumber || '—'}</span>
                        </div>
                      </div>
                      <span className="text-[10px] font-mono font-semibold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
                        SIR LOGO VERIFIED
                      </span>
                    </div>
                  )}

                  {editingMeta && isAdmin && (
                    <form onSubmit={handleSaveMeta} className="p-3.5 bg-amber-50/60 border-b border-amber-200 space-y-2.5 text-xs">
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        <select
                          value={metaForm.category}
                          onChange={(e) => setMetaForm((m) => ({ ...m, category: e.target.value as DocumentCategory }))}
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                          aria-label="Document Category"
                        >
                          <option value="PURCHASE_ORDER">Purchase Order (PO)</option>
                          <option value="DELIVERY_NOTE">Delivery Note (DN)</option>
                          <option value="MTC">Material Test Certificate (MTC)</option>
                          <option value="SUPPLIER_VAT_INVOICE">Supplier VAT Invoice</option>
                          <option value="STOCK_ISSUE">Stock Issue (SIR)</option>
                          <option value="OTHER">Other Document</option>
                        </select>
                        <input
                          type="text"
                          value={metaForm.poNumber}
                          onChange={(e) => setMetaForm((m) => ({ ...m, poNumber: e.target.value }))}
                          placeholder="PO Number"
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono"
                        />
                        <input
                          type="text"
                          value={metaForm.dnNumber}
                          onChange={(e) => setMetaForm((m) => ({ ...m, dnNumber: e.target.value }))}
                          placeholder="DN Number"
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono"
                        />
                        <input
                          type="text"
                          value={metaForm.sirNumber}
                          onChange={(e) => setMetaForm((m) => ({ ...m, sirNumber: e.target.value }))}
                          placeholder="SIR Number"
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono"
                        />
                        <input
                          type="text"
                          value={metaForm.itemCode}
                          onChange={(e) => setMetaForm((m) => ({ ...m, itemCode: e.target.value }))}
                          placeholder="Item Code"
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white font-mono"
                        />
                        <input
                          type="text"
                          value={metaForm.supplierName}
                          onChange={(e) => setMetaForm((m) => ({ ...m, supplierName: e.target.value }))}
                          placeholder="Supplier Name"
                          className="px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        />
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={metaForm.itemDescription}
                          onChange={(e) => setMetaForm((m) => ({ ...m, itemDescription: e.target.value }))}
                          placeholder="Item Description"
                          className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        />
                        <input
                          type="text"
                          value={metaForm.notes}
                          onChange={(e) => setMetaForm((m) => ({ ...m, notes: e.target.value }))}
                          placeholder="Notes"
                          className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                        />
                        <button
                          type="submit"
                          disabled={savingMeta}
                          className="px-3 py-1.5 font-medium text-white bg-teal-700 rounded hover:bg-teal-800 cursor-pointer disabled:opacity-50"
                        >
                          {savingMeta ? 'Saving...' : 'Save'}
                        </button>
                      </div>
                    </form>
                  )}

                  <div className="h-[440px] flex flex-col items-center justify-center bg-slate-100 overflow-auto relative">
                    {previewState.status === 'loading' ? (
                      <div className="text-center p-6 space-y-2 text-xs text-slate-600">
                        <Loader2 className="w-7 h-7 text-teal-700 animate-spin mx-auto" />
                        <p className="font-medium text-slate-800">Loading document from Cloud Storage...</p>
                        <p className="text-[11px] text-slate-500">{activeDoc.originalFileName}</p>
                      </div>
                    ) : previewState.status === 'error' ? (
                      <div className="text-center p-6 space-y-3 text-xs text-slate-700 max-w-md">
                        <AlertTriangle className="w-8 h-8 text-rose-600 mx-auto" />
                        <p className="font-semibold text-slate-900">Document Verification Failed</p>
                        <p className="text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                          {previewState.errorMessage}
                        </p>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setReloadTick((t) => t + 1)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
                          >
                            <RefreshCw className="w-3 h-3" />
                            Retry Verification
                          </button>
                          {canReplaceHere && (
                            <button
                              type="button"
                              onClick={() => replaceInputRef.current?.click()}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-teal-700 rounded-md hover:bg-teal-800 cursor-pointer"
                            >
                              <Upload className="w-3 h-3" />
                              Upload Replacement File
                            </button>
                          )}
                          {canDeleteHere && (
                            <button
                              type="button"
                              onClick={() => handleDelete(activeDoc)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-rose-700 bg-white border border-rose-200 rounded-md hover:bg-rose-50 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                              Delete Broken Record
                            </button>
                          )}
                        </div>
                      </div>
                    ) : isPdf && previewState.objectUrl ? (
                      <iframe
                        key={`${activeDoc.id}-${reloadTick}`}
                        src={previewState.objectUrl}
                        title={activeDoc.originalFileName}
                        className="w-full h-full border-0"
                      />
                    ) : isImage && previewState.objectUrl ? (
                      <img
                        key={`${activeDoc.id}-${reloadTick}`}
                        src={previewState.objectUrl}
                        alt={activeDoc.originalFileName}
                        className="max-w-full max-h-full object-contain p-2"
                      />
                    ) : isExcel && excelPreview ? (
                      excelPreview.error ? (
                        <div className="text-center p-6 space-y-2 text-xs text-slate-600 max-w-md">
                          <FileSpreadsheet className="w-9 h-9 text-amber-600 mx-auto" />
                          <p className="font-semibold text-slate-800">{excelPreview.error}</p>
                          <p>Use &ldquo;Download Original&rdquo; to open directly in Microsoft Excel.</p>
                        </div>
                      ) : (
                        <div className="w-full h-full flex flex-col bg-white">
                          <div className="px-3 py-2 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <FileSpreadsheet className="w-3.5 h-3.5 text-teal-700" />
                              {excelPreview.sheetNames.map((name) => {
                                const isActiveSheet = name === excelPreview.activeSheet;
                                return (
                                  <button
                                    key={name}
                                    type="button"
                                    onClick={() => setActiveSheetName(name)}
                                    className={`px-2 py-0.5 rounded border text-[11px] font-medium cursor-pointer ${
                                      isActiveSheet
                                        ? 'bg-teal-700 text-white border-teal-700'
                                        : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                    }`}
                                  >
                                    {name}
                                  </button>
                                );
                              })}
                            </div>
                            <span className="text-slate-500">
                              Showing {excelPreview.rows.length} of {excelPreview.totalRows} row(s)
                            </span>
                          </div>
                          <div className="flex-1 overflow-auto erp-scroll p-2">
                            <table className="w-full border-collapse text-[11px] font-mono">
                              <tbody>
                                {excelPreview.rows.map((row, rIdx) => (
                                  <tr
                                    key={rIdx}
                                    className={rIdx === 0 ? 'bg-slate-900 text-white font-semibold' : 'even:bg-slate-50'}
                                  >
                                    <td className="border border-slate-200 px-2 py-1 text-slate-400 bg-slate-50 select-none text-right">
                                      {rIdx + 1}
                                    </td>
                                    {row.map((cell, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className="border border-slate-200 px-2 py-1 whitespace-nowrap max-w-[260px] truncate"
                                        title={cell}
                                      >
                                        {cell}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )
                    ) : isDocx && docxPreview ? (
                      docxPreview.error ? (
                        <div className="text-center p-6 space-y-2 text-xs text-slate-600 max-w-md">
                          <FileText className="w-9 h-9 text-amber-600 mx-auto" />
                          <p className="font-semibold text-slate-800">{docxPreview.error}</p>
                          <p>Use &ldquo;Download Original&rdquo; to open directly in Microsoft Word.</p>
                        </div>
                      ) : (
                        <div className="w-full h-full overflow-y-auto bg-white p-5 space-y-3 text-xs text-slate-800">
                          <div className="pb-2 border-b border-slate-200 flex items-center justify-between text-[11px] text-slate-500">
                            <span>Word Document Text &amp; Table Preview</span>
                            <span>Download Original for full editable layout</span>
                          </div>
                          {docxPreview.blocks.length === 0 ? (
                            <p className="text-slate-500 italic">No readable text paragraphs found in this document.</p>
                          ) : (
                            docxPreview.blocks.map((blk, bIdx) =>
                              blk.kind === 'heading' ? (
                                <h4 key={bIdx} className="text-sm font-bold text-slate-900 pt-1">
                                  {blk.text}
                                </h4>
                              ) : blk.kind === 'paragraph' ? (
                                <p key={bIdx} className="leading-relaxed text-slate-700 whitespace-pre-wrap">
                                  {blk.text}
                                </p>
                              ) : (
                                <div key={bIdx} className="overflow-x-auto border border-slate-200 rounded">
                                  <table className="w-full border-collapse text-[11px]">
                                    <tbody>
                                      {(blk.rows || []).map((row, rIdx) => (
                                        <tr key={rIdx} className={rIdx === 0 ? 'bg-slate-100 font-semibold' : 'border-t border-slate-200'}>
                                          {row.map((cell, cIdx) => (
                                            <td key={cIdx} className="px-2 py-1.5 border-r last:border-r-0 border-slate-200 align-top">
                                              {cell}
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )
                            )
                          )}
                        </div>
                      )
                    ) : (
                      <div className="text-center p-6 space-y-3 text-xs text-slate-600 max-w-md">
                        <FileText className="w-10 h-10 text-teal-700 mx-auto" />
                        <p className="font-semibold text-slate-800">
                          File Verified in Cloud Storage ({getDocumentFormatLabel(activeDoc)} · {formatFileSize(activeDoc.fileSize)})
                        </p>
                        <p>
                          Legacy binary formats (.doc / .xls) are preserved intact. Click &ldquo;Download Original&rdquo; above to open{' '}
                          <span className="font-medium text-slate-900">{activeDoc.originalFileName}</span> in Microsoft Office, or &ldquo;Print&rdquo; for the formatted slip.
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>

            {/* Attachments & Version History Sidebar */}
            <div className="border border-slate-200 rounded-xl bg-white overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center gap-2">
                <Clock className="w-3.5 h-3.5 text-teal-700" />
                <h4 className="text-xs font-semibold text-slate-900">
                  Attachments &amp; Versions ({visibleDocs.length})
                </h4>
              </div>
              <div className="divide-y divide-slate-100 overflow-y-auto max-h-[440px]">
                {visibleDocs.map((d) => {
                  const isSelected = activeDoc?.id === d.id;
                  return (
                    <div
                      key={d.id}
                      className={`p-3 text-xs transition-colors ${
                        isSelected ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedDocId(d.id)}
                          className="text-left flex-1 min-w-0 cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono font-bold text-slate-900">v{d.version}</span>
                            {(() => {
                              const badge = getCategoryBadgeInfo(d.category);
                              return (
                                <span className={`px-1.5 py-0.5 text-[10px] font-semibold border rounded ${badge.cls}`}>
                                  {badge.label}
                                </span>
                              );
                            })()}
                            {d.isCurrent && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-emerald-700">
                                <CheckCircle2 className="w-3 h-3" /> Current
                              </span>
                            )}
                            {d.compressionPercent && d.compressionPercent > 0 ? (
                              <span className="text-[10px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200 px-1 rounded">
                                -{d.compressionPercent}%
                              </span>
                            ) : null}
                          </div>
                          <p className="font-medium text-slate-800 truncate mt-0.5">{d.originalFileName}</p>
                          {(d.dnNumber || d.poNumber) && (
                            <p className="text-[11px] font-mono text-slate-600 truncate">
                              {d.poNumber ? `PO: ${d.poNumber}` : ''}
                              {d.poNumber && d.dnNumber ? ' · ' : ''}
                              {d.dnNumber ? `DN: ${d.dnNumber}` : ''}
                            </p>
                          )}
                          <p className="text-[11px] text-slate-500 mt-0.5">
                            {formatDocDate(d)} ·{' '}
                            {d.originalFileSize && d.originalFileSize !== d.fileSize
                              ? `${formatFileSize(d.originalFileSize)} → ${formatFileSize(d.fileSize)}`
                              : formatFileSize(d.fileSize)}
                          </p>
                          <p className="text-[11px] text-slate-500">By: {d.uploadedByName}</p>
                          {d.notes && <p className="text-[11px] text-slate-700 mt-1 italic">{d.notes}</p>}
                        </button>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          {isAdmin && !d.isCurrent && (
                            <button
                              type="button"
                              disabled={restoringId === d.id}
                              onClick={() => handleRestoreRevision(d)}
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-teal-800 bg-teal-50 border border-teal-200 rounded hover:bg-teal-100 cursor-pointer disabled:opacity-50"
                              title="Restore this version as Current"
                            >
                              <RotateCcw className="w-2.5 h-2.5" />
                              {restoringId === d.id ? '...' : 'Restore'}
                            </button>
                          )}
                          {canDeleteHere && (
                            <button
                              type="button"
                              onClick={() => handleDelete(d)}
                              className="p-1 text-slate-400 hover:text-rose-700 cursor-pointer"
                              title="Delete Attachment"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
