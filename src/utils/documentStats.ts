import { AuditLog, ErpDocument } from '../types/erp';

export type DocumentFormatBucket = 'PDF' | 'WORD' | 'EXCEL' | 'IMAGE' | 'OTHER';

export interface FormatStorageStat {
  bucket: DocumentFormatBucket;
  label: string;
  count: number;
  currentCount: number;
  originalBytes: number;
  actualBytes: number;
  savedBytes: number;
  compressionPercent: number;
}

export interface ProjectStorageStat {
  projectId: string;
  projectCode: string;
  projectName: string;
  count: number;
  currentCount: number;
  originalBytes: number;
  actualBytes: number;
  savedBytes: number;
  compressionPercent: number;
}

export interface DocumentStorageSummary {
  totalRecords: number;
  currentRecords: number;
  historicalRecords: number;
  optimizedRecords: number;
  unoptimizedCurrentRecords: number;
  deduplicatedRecords: number;
  signedSkippedRecords: number;
  totalOriginalBytes: number;
  totalLogicalStoredBytes: number;
  totalActualStoredBytes: number;
  totalDeduplicatedSavedBytes: number;
  totalSpaceSavedBytes: number;
  overallSavingsPercent: number;
  formatBreakdown: FormatStorageStat[];
  projectBreakdown: ProjectStorageStat[];
  failedUploadsCount: number;
  recentFailedUploads: AuditLog[];
}

export function classifyDocumentFormatBucket(
  docItem: Pick<ErpDocument, 'originalFileName' | 'storedFileName' | 'fileType'>
): DocumentFormatBucket {
  const name = (docItem.storedFileName || docItem.originalFileName || '').toLowerCase();
  const mime = (docItem.fileType || '').toLowerCase();
  if (name.endsWith('.pdf') || mime.includes('pdf')) return 'PDF';
  if (
    name.endsWith('.docx') ||
    name.endsWith('.doc') ||
    mime.includes('wordprocessingml') ||
    mime.includes('msword')
  ) {
    return 'WORD';
  }
  if (
    name.endsWith('.xlsx') ||
    name.endsWith('.xlsm') ||
    name.endsWith('.xls') ||
    name.endsWith('.csv') ||
    mime.includes('spreadsheetml') ||
    mime.includes('ms-excel') ||
    mime.includes('csv')
  ) {
    return 'EXCEL';
  }
  if (
    /\.(png|jpe?g|webp|gif|bmp)$/i.test(name) ||
    mime.startsWith('image/')
  ) {
    return 'IMAGE';
  }
  return 'OTHER';
}

const BUCKET_LABELS: Record<DocumentFormatBucket, string> = {
  PDF: 'PDF Documents',
  WORD: 'Word (.doc / .docx)',
  EXCEL: 'Excel (.xls / .xlsx / .csv)',
  IMAGE: 'Images (JPG / PNG / WebP)',
  OTHER: 'Other Files',
};

export function computeDocumentStorageSummary(
  docs: ErpDocument[],
  auditLogs: AuditLog[],
  selectedProjectId: string,
  projectNameById?: Map<string, string>
): DocumentStorageSummary {
  const scopedDocs =
    selectedProjectId && selectedProjectId !== 'ALL'
      ? docs.filter((d) => d.projectId === selectedProjectId)
      : docs;

  const seenPhysicalStorageKeys = new Set<string>();
  const bucketMap = new Map<DocumentFormatBucket, FormatStorageStat>();
  (['PDF', 'WORD', 'EXCEL', 'IMAGE', 'OTHER'] as DocumentFormatBucket[]).forEach((bucket) => {
    bucketMap.set(bucket, {
      bucket,
      label: BUCKET_LABELS[bucket],
      count: 0,
      currentCount: 0,
      originalBytes: 0,
      actualBytes: 0,
      savedBytes: 0,
      compressionPercent: 0,
    });
  });

  const projectMap = new Map<string, ProjectStorageStat>();

  let currentRecords = 0;
  let optimizedRecords = 0;
  let unoptimizedCurrentRecords = 0;
  let deduplicatedRecords = 0;
  let signedSkippedRecords = 0;
  let totalOriginalBytes = 0;
  let totalLogicalStoredBytes = 0;
  let totalActualStoredBytes = 0;

  for (const d of scopedDocs) {
    const origBytes = Math.max(0, Number(d.originalFileSize ?? d.fileSize) || 0);
    const storedBytes = Math.max(0, Number(d.compressedFileSize ?? d.fileSize) || 0);
    const storageKey = d.storagePath || d.storageFileId || d.id;
    const isDuplicateBlob = Boolean(d.deduplicatedFromDocId) || seenPhysicalStorageKeys.has(storageKey);
    const physicalBytes = isDuplicateBlob ? 0 : storedBytes;
    if (!isDuplicateBlob) {
      seenPhysicalStorageKeys.add(storageKey);
    }

    if (d.isCurrent) {
      currentRecords++;
      if (!d.isOptimized) {
        unoptimizedCurrentRecords++;
      }
    }
    if (d.isOptimized) optimizedRecords++;
    if (d.deduplicatedFromDocId) deduplicatedRecords++;
    if (d.compressionStatus === 'SKIPPED_SIGNED') signedSkippedRecords++;

    totalOriginalBytes += origBytes;
    totalLogicalStoredBytes += storedBytes;
    totalActualStoredBytes += physicalBytes;

    const bucket = classifyDocumentFormatBucket(d);
    const bStat = bucketMap.get(bucket)!;
    bStat.count++;
    if (d.isCurrent) bStat.currentCount++;
    bStat.originalBytes += origBytes;
    bStat.actualBytes += physicalBytes;

    let pStat = projectMap.get(d.projectId);
    if (!pStat) {
      pStat = {
        projectId: d.projectId,
        projectCode: d.projectCode || d.projectId,
        projectName: d.projectName || projectNameById?.get(d.projectId) || d.projectCode || d.projectId,
        count: 0,
        currentCount: 0,
        originalBytes: 0,
        actualBytes: 0,
        savedBytes: 0,
        compressionPercent: 0,
      };
      projectMap.set(d.projectId, pStat);
    }
    pStat.count++;
    if (d.isCurrent) pStat.currentCount++;
    pStat.originalBytes += origBytes;
    pStat.actualBytes += physicalBytes;
  }

  const formatBreakdown = Array.from(bucketMap.values()).map((stat) => {
    const savedBytes = Math.max(0, stat.originalBytes - stat.actualBytes);
    const pct =
      stat.originalBytes > 0 ? Math.round((savedBytes / stat.originalBytes) * 1000) / 10 : 0;
    return { ...stat, savedBytes, compressionPercent: pct };
  });

  const projectBreakdown = Array.from(projectMap.values())
    .map((stat) => {
      const savedBytes = Math.max(0, stat.originalBytes - stat.actualBytes);
      const pct =
        stat.originalBytes > 0 ? Math.round((savedBytes / stat.originalBytes) * 1000) / 10 : 0;
      return { ...stat, savedBytes, compressionPercent: pct };
    })
    .sort((a, b) => b.actualBytes - a.actualBytes);

  const totalSpaceSavedBytes = Math.max(0, totalOriginalBytes - totalActualStoredBytes);
  const totalDeduplicatedSavedBytes = Math.max(0, totalLogicalStoredBytes - totalActualStoredBytes);
  const overallSavingsPercent =
    totalOriginalBytes > 0
      ? Math.round((totalSpaceSavedBytes / totalOriginalBytes) * 1000) / 10
      : 0;

  const failedUploads = auditLogs.filter((a) => {
    if (a.action !== 'DOCUMENT UPLOAD FAILED') return false;
    if (selectedProjectId && selectedProjectId !== 'ALL') {
      return a.projectId === selectedProjectId;
    }
    return true;
  });

  return {
    totalRecords: scopedDocs.length,
    currentRecords,
    historicalRecords: Math.max(0, scopedDocs.length - currentRecords),
    optimizedRecords,
    unoptimizedCurrentRecords,
    deduplicatedRecords,
    signedSkippedRecords,
    totalOriginalBytes,
    totalLogicalStoredBytes,
    totalActualStoredBytes,
    totalDeduplicatedSavedBytes,
    totalSpaceSavedBytes,
    overallSavingsPercent,
    formatBreakdown,
    projectBreakdown,
    failedUploadsCount: failedUploads.length,
    recentFailedUploads: failedUploads.slice(0, 15),
  };
}
